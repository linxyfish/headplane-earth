import * as v from "valibot";

import { authContext, requestApiContext } from "~/server/context";
import { isDataWithApiError } from "~/server/headscale/api/error-client";
import { ActionError, createAction } from "~/server/web/actions";
import { ownsHeadscaleUser } from "~/server/web/headscale-identity";
import { Capabilities } from "~/server/web/roles";
import { list, ok } from "~/utils/form";
import { requestLocale } from "~/utils/i18n";

const id = v.pipe(v.string(), v.minLength(1));
const keyFields = { key_id: id, user_id: v.optional(v.string(), "") };
const switchValue = v.pipe(
  v.optional(v.string(), ""),
  v.transform((value) => value === "on"),
);

// The form submits the raw value of the number input, so anything that isn't
// a plain integer (locale grouping, unit suffixes) is malformed. Parsing it
// leniently gives an Invalid Date or, for dot-grouping locales, a silently
// truncated expiry.
const expiryDays = v.pipe(
  v.string(),
  v.trim(),
  v.regex(/^\d+$/, "Enter a whole number of days."),
  v.transform(Number),
  v.minValue(1, "Enter at least 1 day."),
  v.maxValue(365_000, "Enter at most 365,000 days."),
);

export const authKeysAction = createAction({
  async setup({ request, context }) {
    const auth = context.get(authContext);
    const { principal, api } = await context.get(requestApiContext)(request);
    const canGenerateAny = auth.can(principal, Capabilities.generate_authkeys);
    const canGenerateOwn = auth.can(principal, Capabilities.generate_own_authkeys);
    if (!canGenerateAny && !canGenerateOwn) {
      throw new ActionError("You don't have permission to manage auth keys.", 403);
    }

    async function requireOwnUser(userId: string) {
      if (canGenerateAny) {
        return;
      }

      const [user] = await api.users.list({ id: userId });
      if (!user || !ownsHeadscaleUser(principal, user)) {
        throw new ActionError("You can only manage your own auth keys.", 403);
      }
    }

    const zh = requestLocale(request) === "zh-CN";
    // Always check the stored owner. On modern servers a user filter alone
    // does not restrict the list, and a tag-only key has no user to check.
    async function requireKey({ key_id, user_id }: { key_id: string; user_id: string }) {
      if (!user_id && !canGenerateAny) {
        throw new ActionError(
          zh ? "只能管理自己的认证密钥。" : "You can only manage your own auth keys.",
          403,
        );
      }
      if (user_id) await requireOwnUser(user_id);
      const keys = user_id
        ? await api.preAuthKeys.listForUser(user_id)
        : await api.preAuthKeys.listAll?.();
      const key = keys?.find((item) => item.id === key_id && (item.user?.id ?? "") === user_id);
      if (!key) {
        throw new ActionError(
          zh ? "此认证密钥已不存在，请刷新列表。" : "This auth key no longer exists.",
          404,
        );
      }
      if (!canGenerateAny && key.aclTags.length > 0) {
        throw new ActionError(
          zh ? "没有管理带标签密钥的权限。" : "You cannot manage tagged keys.",
          403,
        );
      }
      return key;
    }

    return { principal, api, canGenerateAny, requireOwnUser, requireKey, zh };
  },
  intents: {
    create: {
      fields: {
        user_id: v.optional(v.string()),
        tags: list(),
        expiry: expiryDays,
        reusable: switchValue,
        ephemeral: switchValue,
      },
      async handler(input, { api, canGenerateAny, requireOwnUser }) {
        const tags = input.tags.map((tag) => tag.trim()).filter((tag) => tag !== "");
        const user = input.user_id || null;
        if (!user && tags.length === 0) {
          throw new ActionError("Choose a user or add at least one tag.");
        }

        if (!user && !canGenerateAny) {
          throw new ActionError("You can only manage your own auth keys.", 403);
        }

        // A tag would grant the machine that tag's access in the policy.
        if (tags.length > 0 && !canGenerateAny) {
          throw new ActionError("You don't have permission to add tags to auth keys.", 403);
        }

        if (user) {
          await requireOwnUser(user);
        }

        const expiration = new Date();
        expiration.setDate(expiration.getDate() + input.expiry);

        const key = await api.preAuthKeys.create({
          user,
          ephemeral: input.ephemeral,
          reusable: input.reusable,
          expiration,
          aclTags: tags.length > 0 ? tags : null,
        });

        return ok(undefined, { key: key.key });
      },
    },
    expire: {
      fields: keyFields,
      async handler(input, { api, requireKey, zh }) {
        await api.preAuthKeys.expire(await requireKey(input));
        return ok(zh ? "认证密钥已设为过期" : "Auth key expired");
      },
    },
    delete: {
      fields: keyFields,
      async handler(input, { api, requireKey, zh }) {
        const key = await requireKey(input);
        if (!api.preAuthKeys.delete) {
          throw new ActionError(
            zh
              ? "此版本的 Headscale 不支持删除认证密钥。"
              : "This Headscale version cannot delete auth keys.",
          );
        }
        await api.preAuthKeys.delete(key.id);
        return ok(zh ? "认证密钥已删除" : "Auth key deleted");
      },
    },
    update: {
      fields: {
        ...keyFields,
        edit_version: id,
        description: v.pipe(v.string(), v.trim(), v.maxLength(255)),
        tags: list(),
        expiry_mode: v.picklist(["keep", "days", "never"]),
        expiry: v.optional(expiryDays),
        reusable: switchValue,
        ephemeral: switchValue,
      },
      async handler(input, { api, canGenerateAny, requireKey, zh }) {
        const key = await requireKey(input);
        if (!key.editVersion) {
          throw new ActionError(
            zh
              ? "请先升级 Headscale 服务端以支持编辑密钥。"
              : "Upgrade Headscale to edit auth keys.",
          );
        }
        const conflict = new ActionError(
          zh
            ? "密钥已变更或失效，请刷新列表后重试。"
            : "The key has changed or is no longer active. Refresh and try again.",
          409,
        );
        if (
          key.editVersion !== input.edit_version ||
          (key.used && !key.reusable) ||
          (key.expiration !== null && Date.parse(key.expiration) <= Date.now())
        ) {
          throw conflict;
        }
        const tags = input.tags.map((tag) => tag.trim());
        if (!canGenerateAny && (tags.length > 0 || input.expiry_mode === "never")) {
          throw new ActionError(
            zh ? "没有添加标签或设置永不过期的权限。" : "You cannot add tags or disable expiry.",
            403,
          );
        }
        if (
          (!key.user && !tags.length) ||
          tags.some((tag) => !/^tag:[a-z][a-z0-9.-]*$/.test(tag))
        ) {
          throw new ActionError(
            zh ? "请输入有效标签，例如 tag:server。" : "Enter a valid tag such as tag:server.",
          );
        }
        let expiration = key.expiration;
        if (input.expiry_mode === "never") expiration = null;
        if (input.expiry_mode === "days") {
          if (!input.expiry)
            throw new ActionError(zh ? "请填写有效期。" : "Enter a lifetime in days.");
          const date = new Date();
          date.setDate(date.getDate() + input.expiry);
          expiration = date.toISOString();
        }
        try {
          await api.preAuthKeys.update({
            id: key.id,
            editVersion: key.editVersion,
            description: input.description,
            reusable: input.reusable,
            ephemeral: input.ephemeral,
            aclTags: tags,
            expiration,
          });
        } catch (error) {
          if (isDataWithApiError(error)) {
            if (error.data.statusCode === 409) throw conflict;
            if (
              error.data.statusCode === 400 &&
              tags.length &&
              zh &&
              /tag/i.test(String(error.data.data?.message))
            ) {
              throw new ActionError(
                "请检查标签名称，并确认访问控制策略已在 tagOwners 中定义这些标签。",
              );
            }
          }
          throw error;
        }
        return ok(zh ? "认证密钥已更新" : "Auth key updated");
      },
    },
  },
});
