import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import * as v from "valibot";

import { appConfigContext, authContext, dbContext } from "~/server/context";
import { notificationDestinations, notificationTemplates } from "~/server/db/schema";
import {
  encryptNotificationSecret,
  sendNotification,
  type NotificationDb,
} from "~/server/notifications/notification";
import { ActionError, createAction } from "~/server/web/actions";
import { Capabilities } from "~/server/web/roles";
import { ok } from "~/utils/form";
import {
  events,
  notificationTime,
  parseBarkUrl,
  sampleVariables,
  renderNotificationTemplate,
  validateNotificationTemplate,
  type NotificationEvent,
} from "~/utils/notification-templates";

const id = v.optional(v.string());
const enabled = v.optional(v.string());
const optionalText = v.optional(v.string());
const provider = v.picklist(["bank", "tg", "bark"]);
function isEnabled(value: string | undefined) {
  return value === "on" || value === "true";
}
function urlValue(value: string | undefined, label: string) {
  if (!value) throw new ActionError(label + "不能为空。");
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new ActionError(label + "必须是有效的 URL。");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
    throw new ActionError(label + "只支持 HTTP 或 HTTPS。");
  if (parsed.username || parsed.password || parsed.hash)
    throw new ActionError("请移除 Webhook 地址中的账号、密码和片段。");
  if (parsed.hostname === "api.day.app")
    throw new ActionError("请改选 Bark 渠道，把推送地址填入设备密钥框。");
  return parsed.toString();
}

function requireUnboundTemplate(db: NotificationDb, templateId: string) {
  const bound = db
    .select({ settings: notificationDestinations.settings })
    .from(notificationDestinations)
    .all()
    .some(({ settings }) => Object.values(settings.subscriptions ?? {}).includes(templateId));
  if (bound)
    throw new ActionError(
      "该模板已用于自动通知。请先为相关事件选择其他模板或「不发送」，并保存自动通知。",
      409,
    );
}

export const notificationAction = createAction({
  capability: Capabilities.configure_iam,
  async setup({ request, context }) {
    const principal = await context.get(authContext).require(request);
    return { principal, db: context.get(dbContext), config: context.get(appConfigContext) };
  },
  intents: {
    save_destination: {
      fields: {
        id,
        name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
        type: provider,
        enabled,
        endpoint: optionalText,
        target: optionalText,
        secret: optionalText,
        group: optionalText,
        ttl: optionalText,
      },
      async handler(input, { db, config }) {
        const existing = input.id
          ? db
              .select()
              .from(notificationDestinations)
              .where(eq(notificationDestinations.id, input.id))
              .get()
          : undefined;
        if (input.id && !existing) throw new ActionError("通知对象不存在，请刷新页面后重试。", 404);
        const previous = existing?.settings ?? {};
        const bark = input.type === "bark";
        const credential = input.secret?.trim();
        const imported = bark && credential ? parseBarkUrl(credential) : undefined;
        const secret = imported?.key ?? credential;
        if (bark && secret && !/^[A-Za-z0-9_-]+$/.test(secret))
          throw new ActionError("请填写 Bark 设备密钥或 https://api.day.app/ 开头的推送地址。");
        const group = bark
          ? input.group?.trim() || imported?.group?.trim() || undefined
          : undefined;
        const ttl = bark ? input.ttl?.trim() || imported?.ttl?.trim() || undefined : undefined;
        if (ttl && (!/^\d+$/.test(ttl) || !Number.isSafeInteger(Number(ttl)) || Number(ttl) < 1))
          throw new ActionError("Bark 保存时长应为正整数秒，留空使用 App 默认值。");
        const settings = {
          group,
          ttl: ttl ? Number(ttl) : undefined,
          endpoint:
            input.type === "bank"
              ? urlValue(input.endpoint?.trim(), "bank Webhook 地址")
              : undefined,
          target: input.type === "tg" ? input.target?.trim() : undefined,
          secret: secret
            ? encryptNotificationSecret(secret, config.server.cookie_secret)
            : existing?.type === input.type
              ? previous.secret
              : undefined,
        };
        const changed =
          existing?.type !== input.type ||
          previous.endpoint !== settings.endpoint ||
          previous.target !== settings.target ||
          settings.secret !== previous.secret;
        if (
          existing?.type === "bank" &&
          previous.secret &&
          previous.endpoint !== settings.endpoint &&
          input.type === "bank" &&
          !input.secret?.trim()
        )
          throw new ActionError("更换 Webhook 地址时，请重新填写凭据。");
        if (
          input.type === "tg" &&
          input.secret?.trim() &&
          !/^\d+:[A-Za-z0-9_-]+$/.test(input.secret.trim())
        )
          throw new ActionError("请检查 Bot Token 格式。");
        if (bark && !settings.secret) throw new ActionError("Bark 需要设备密钥。");
        if (input.type === "tg" && !settings.secret) throw new ActionError("TG 需要 Bot Token。");
        if (input.type === "tg" && !settings.target) throw new ActionError("TG 需要 Chat ID。");
        const now = new Date();
        const values = {
          name: input.name,
          type: input.type,
          enabled: isEnabled(input.enabled),
          settings: changed ? settings : { ...previous, ...settings },
          updatedAt: now,
        };
        if (existing)
          db.update(notificationDestinations)
            .set(values)
            .where(eq(notificationDestinations.id, existing.id))
            .run();
        else
          db.insert(notificationDestinations)
            .values({ ...values, id: randomUUID(), createdAt: now })
            .run();
        return ok(changed ? "已保存，请发送测试消息后再设置自动通知。" : "通知对象已保存。", {
          id: existing?.id ?? "new",
        });
      },
    },
    subscribe: {
      fields: {
        id: v.pipe(v.string(), v.minLength(1)),
        "machine.offline": v.string(),
        "machine.online": v.string(),
        "connection.changed": v.string(),
        path_batch_minutes: optionalText,
        path_only_downgrade: enabled,
        quiet_start: optionalText,
        quiet_end: optionalText,
      },
      async handler(input, { db }) {
        const dest = db
          .select()
          .from(notificationDestinations)
          .where(eq(notificationDestinations.id, input.id))
          .get();
        if (!dest?.settings.tested) throw new ActionError("请先成功发送测试消息。", 409);
        const batchMinutes = input.path_batch_minutes?.trim();
        if (batchMinutes && (!/^\d+$/.test(batchMinutes) || Number(batchMinutes) < 1 || Number(batchMinutes) > 60))
          throw new ActionError("连接变化汇总周期应为 1 到 60 分钟。");
        const quietStart = input.quiet_start?.trim();
        const quietEnd = input.quiet_end?.trim();
        const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
        if ((quietStart && !quietEnd) || (!quietStart && quietEnd) || (quietStart && !clock.test(quietStart)) || (quietEnd && !clock.test(quietEnd)))
          throw new ActionError("免打扰时段请填写完整的 HH:mm 时间。");
        if (quietStart && quietEnd && quietStart === quietEnd)
          throw new ActionError("免打扰开始和结束时间不能相同。");
        const subscriptions: Partial<Record<NotificationEvent, string>> = {};
        for (const event of events) {
          const selected = input[event];
          if (!selected) continue;
          const template = db
            .select()
            .from(notificationTemplates)
            .where(eq(notificationTemplates.id, selected))
            .get();
          if (!template || template.event !== event)
            throw new ActionError("模板与事件不匹配，请重新选择。");
          subscriptions[event] = selected;
        }
        db.update(notificationDestinations)
          .set({
            settings: {
              ...dest.settings,
              subscriptions,
              pathBatchMinutes: batchMinutes ? Number(batchMinutes) : undefined,
              pathOnlyDowngrade: isEnabled(input.path_only_downgrade),
              quietHours: quietStart && quietEnd ? { start: quietStart, end: quietEnd } : undefined,
            },
            updatedAt: new Date(),
          })
          .where(eq(notificationDestinations.id, dest.id))
          .run();
        return ok("自动通知设置已保存。");
      },
    },
    delete_destination: {
      fields: { id: v.pipe(v.string(), v.minLength(1)) },
      async handler(input, { db }) {
        const result = db
          .delete(notificationDestinations)
          .where(eq(notificationDestinations.id, input.id))
          .run();
        if (result.changes === 0) throw new ActionError("通知对象不存在，请刷新页面后重试。", 404);
        return ok("通知对象已删除。");
      },
    },
    save_template: {
      fields: {
        id,
        name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
        event: v.pipe(
          v.string(),
          v.trim(),
          v.minLength(1),
          v.maxLength(80),
          v.regex(/^[a-z][a-z0-9_.-]*$/),
        ),
        title: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200)),
        body: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(4000)),
        enabled,
      },
      async handler(input, { db }) {
        const unknown = validateNotificationTemplate(input.title, input.body, input.event);
        if (unknown.length) throw new ActionError("模板变量不支持：" + unknown.join(", "));
        const existing = input.id
          ? db
              .select()
              .from(notificationTemplates)
              .where(eq(notificationTemplates.id, input.id))
              .get()
          : undefined;
        if (input.id && !existing) throw new ActionError("通知模板不存在，请刷新页面后重试。", 404);
        if (existing && existing.event !== input.event) requireUnboundTemplate(db, existing.id);
        const templateId = existing?.id ?? randomUUID();
        const now = new Date();
        const values = {
          name: input.name,
          event: input.event,
          title: input.title,
          body: input.body,
          enabled: isEnabled(input.enabled),
          updatedAt: now,
        };
        if (existing)
          db.update(notificationTemplates)
            .set(values)
            .where(eq(notificationTemplates.id, existing.id))
            .run();
        else
          db.insert(notificationTemplates)
            .values({ ...values, id: templateId, createdAt: now })
            .run();
        return ok("通知模板已保存。", { id: templateId });
      },
    },
    delete_template: {
      fields: { id: v.pipe(v.string(), v.minLength(1)) },
      async handler(input, { db }) {
        if (input.id.startsWith("default-"))
          throw new ActionError("默认模板不能删除，可以直接编辑。");
        requireUnboundTemplate(db, input.id);
        const result = db
          .delete(notificationTemplates)
          .where(eq(notificationTemplates.id, input.id))
          .run();
        if (result.changes === 0) throw new ActionError("通知模板不存在，请刷新页面后重试。", 404);
        return ok("通知模板已删除。");
      },
    },
    send_test: {
      fields: {
        destination_id: v.pipe(v.string(), v.minLength(1)),
        template_id: v.pipe(v.string(), v.minLength(1)),
      },
      async handler(input, { db, config }) {
        const destination = db
          .select()
          .from(notificationDestinations)
          .where(eq(notificationDestinations.id, input.destination_id))
          .get();
        const template = db
          .select()
          .from(notificationTemplates)
          .where(eq(notificationTemplates.id, input.template_id))
          .get();
        if (!destination) throw new ActionError("通知对象不存在，请刷新页面后重试。", 404);
        if (!template) throw new ActionError("通知模板不存在，请刷新页面后重试。", 404);
        try {
          const vars = sampleVariables(
            template.event,
            destination.type,
            config.headscale.public_url ?? config.headscale.url,
            notificationTime(),
          );
          await sendNotification(
            { type: destination.type, settings: destination.settings },
            {
              event: "test",
              title: "[测试] " + renderNotificationTemplate(template.title, vars),
              body: renderNotificationTemplate(template.body, vars),
            },
            config.server.cookie_secret,
          );
        } catch {
          throw new ActionError("发送失败，请检查凭据、目标和网络连接。", 502);
        }
        const result = db
          .update(notificationDestinations)
          .set({ settings: { ...destination.settings, tested: true } })
          .where(
            and(
              eq(notificationDestinations.id, destination.id),
              eq(notificationDestinations.settings, destination.settings),
            ),
          )
          .run();
        if (!result.changes) throw new ActionError("发送期间配置已更改，请重新测试。", 409);
        return ok("服务已接受测试消息，请在接收端确认后选择自动通知。写入设置后生效。");
      },
    },
  },
});
