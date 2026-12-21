import { asc } from "drizzle-orm";
import { Bell, FileText, Pencil, Plus, Send, Smartphone, Webhook, X } from "lucide-react";
import { useCallback, useState, useEffect, type ReactElement, type ReactNode } from "react";
import { useFetcher } from "react-router";

import Button from "~/components/button";
import Callout from "~/components/callout";
import { Dialog, DialogClose, DialogTitle } from "~/components/dialog";
import { controlClass } from "~/components/field";
import Input from "~/components/input";
import PageHeader from "~/components/page-header";
import { appConfigContext, authContext, dbContext, headscaleApiKeyContext } from "~/server/context";
import { notificationDestinations, notificationTemplates } from "~/server/db/schema";
import { Capabilities } from "~/server/web/roles";
import cn from "~/utils/cn";
import type { ActionResult } from "~/utils/form";
import { useTranslation } from "~/utils/i18n";
import {
  automatic,
  defaultNotificationTemplates,
  events,
  notificationTime,
  parseBarkUrl,
  notificationVariables,
  renderNotificationTemplate,
  sampleVariables,
  validateNotificationTemplate,
} from "~/utils/notification-templates";

import type { Route } from "./+types/overview";
import { notificationAction } from "./actions";

export async function loader({ request, context }: Route.LoaderArgs) {
  await context.get(authContext).requireCapability(request, Capabilities.configure_iam);
  const db = context.get(dbContext);
  const config = context.get(appConfigContext).headscale;
  const destinations = db
    .select()
    .from(notificationDestinations)
    .orderBy(asc(notificationDestinations.createdAt))
    .all()
    .map(({ id, type, name, enabled, settings }) => ({
      id,
      type,
      name,
      enabled,
      endpoint: settings.endpoint,
      target: settings.target,
      group: settings.group,
      ttl: settings.ttl,
      hasSecret: !!settings.secret,
      tested: !!settings.tested,
      pathBatchMinutes: settings.pathBatchMinutes ?? 5,
      pathOnlyDowngrade: !!settings.pathOnlyDowngrade,
      quietHours: settings.quietHours,
      subscriptions: settings.subscriptions ?? {},
    }));
  const templates = db
    .select()
    .from(notificationTemplates)
    .orderBy(asc(notificationTemplates.createdAt))
    .all();
  return {
    destinations,
    templates,
    api: !!context.get(headscaleApiKeyContext),
    probe: config.auto_probe === true,
    time: notificationTime(),
  };
}
export const action = notificationAction;
type Data = Route.ComponentProps["loaderData"];
type Destination = Data["destinations"][number];
type Template = Data["templates"][number];
const selectClass = cn(controlClass, "min-h-11 min-w-0 px-2");
const field = "flex min-w-0 flex-col gap-1.5 text-sm font-medium";
const check = "flex min-h-11 items-center gap-2 text-sm";
function useEventLabel() {
  const { t } = useTranslation();
  const labels: Record<string, string> = {
    "machine.offline": t("Machine offline", "设备离线"),
    "machine.online": t("Back online", "设备恢复在线"),
    "connection.changed": t("Path changes (5 min)", "连接方式变化（5 分钟汇总）"),
    "machine.status": t("Machine status", "设备状态变化"),
    test: t("Test message", "测试消息"),
  };
  return (event: string) => labels[event] ?? event;
}
function Feedback({ result }: { result?: ActionResult }) {
  if (!result) return null;
  return (
    <p
      className={result.ok ? "text-accent text-sm" : "text-bad text-sm"}
      role={result.ok ? "status" : "alert"}
    >
      {result.ok ? result.message : Object.values(result.errors).join(" · ")}
    </p>
  );
}
function Remove({ id, kind }: { id: string; kind: "template" | "destination" }) {
  const { t } = useTranslation();
  const remove = useFetcher<ActionResult>();
  return (
    <remove.Form
      method="post"
      onSubmit={(e) => {
        if (!window.confirm(t("Delete this item?", "确定删除此项？"))) e.preventDefault();
      }}
    >
      <input type="hidden" name="id" value={id} />
      <Button
        className="min-h-11"
        pending={remove.state !== "idle"}
        name="intent"
        value={"delete_" + kind}
        type="submit"
        variant="ghost"
      >
        {t("Delete", "删除")}
      </Button>
      <Feedback result={remove.data} />
    </remove.Form>
  );
}
export default function Page({ loaderData: data }: Route.ComponentProps) {
  const { t } = useTranslation();
  const label = useEventLabel();
  const addDestination = t("Add destination", "新增通知对象");
  const addTemplate = t("New template", "新增模板");
  const edit = t("Edit", "编辑");
  const subscriptions = t("Subscriptions", "自动通知");
  return (
    <>
      <PageHeader
        isSubpage
        title={t("Notifications", "通知")}
        description={t(
          "Save a destination, send a test, then choose a template for each event.",
          "保存通知对象并发送测试消息。确认收到后，为每个事件选择模板。",
        )}
      />
      {!data.api ? (
        <Callout className="mb-5" variant="warning">
          {t(
            "Set headscale.api_key in Headplane for automatic notifications. Testing is still available.",
            "自动通知需要在 Headplane 配置 headscale.api_key。仍可手动测试。",
          )}
        </Callout>
      ) : !data.probe ? (
        <Callout className="mb-5">
          {t(
            "For path changes, enable headscale.auto_probe on a server with peer ping support. Offline and recovery alerts work independently.",
            "连接方式变化需要服务端支持节点间探测，并在 Headplane 开启 headscale.auto_probe。离线和恢复通知可独立使用。",
          )}
        </Callout>
      ) : null}
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold">{t("Destinations", "通知对象")}</h3>
          <SettingsDialog
            title={addDestination}
            trigger={
              <Button className="min-h-11" variant="primary">
                <Plus className="size-4" />
                {addDestination}
              </Button>
            }
          >
            {(close) => <DestinationEditor close={close} />}
          </SettingsDialog>
        </div>
        {!data.destinations.length && (
          <p className="border-line text-muted rounded-lg border border-dashed p-5 text-sm">
            {t(
              "Add a Telegram, Bark or bank Webhook destination to start testing.",
              "添加 Telegram、Bark 或 bank Webhook 通知对象后，即可测试消息。",
            )}
          </p>
        )}
        <div className={cards}>
          {data.destinations.map((dest) => {
            const Icon = dest.type === "tg" ? Send : dest.type === "bark" ? Smartphone : Webhook;
            const subscribed = events.filter((event) => dest.subscriptions[event]);
            return (
              <article key={dest.id} className={card}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="font-semibold wrap-anywhere">{dest.name}</h4>
                    <p className="text-muted mt-1 flex items-center gap-1.5 text-sm">
                      <Icon className="size-4" />
                      {channel(dest.type)}
                    </p>
                  </div>
                  <Status enabled={dest.enabled} tested={dest.tested} />
                </div>
                <p className="text-muted text-sm wrap-anywhere">
                  {subscribed.length
                    ? subscribed.map(label).join(t(", ", "、"))
                    : dest.tested
                      ? t("No events selected", "尚未订阅事件")
                      : t("Test to enable subscriptions", "测试通过后可设置自动通知")}
                </p>
                <div className={actions}>
                  <SettingsDialog
                    title={t("Edit destination", "编辑通知对象")}
                    trigger={
                      <Button className="min-h-11" variant="ghost">
                        <Pencil className="size-4" />
                        {edit}
                      </Button>
                    }
                  >
                    {(close) => <DestinationEditor destination={dest} close={close} />}
                  </SettingsDialog>
                  {dest.tested && (
                    <SettingsDialog
                      title={subscriptions + " · " + dest.name}
                      trigger={
                        <Button className="min-h-11" variant="ghost">
                          <Bell className="size-4" />
                          {subscriptions}
                        </Button>
                      }
                    >
                      {(close) => (
                        <Subscriptions
                          destination={dest}
                          templates={data.templates}
                          close={close}
                        />
                      )}
                    </SettingsDialog>
                  )}
                  <TestDialog data={data} destination={dest} />
                </div>
              </article>
            );
          })}
        </div>
      </section>
      <section className="mt-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold">{t("Message templates", "消息模板")}</h3>
          <SettingsDialog
            title={addTemplate}
            trigger={
              <Button className="min-h-11">
                <Plus className="size-4" />
                {addTemplate}
              </Button>
            }
          >
            {(close) => <TemplateEditor data={data} close={close} />}
          </SettingsDialog>
        </div>
        <div className={cards}>
          {data.templates.map((item) => (
            <article key={item.id} className={card}>
              <div className="flex items-start justify-between gap-2">
                <h4 className="font-semibold wrap-anywhere">{item.name}</h4>
                <Status enabled={item.enabled} />
              </div>
              <p className="text-muted flex items-start gap-1.5 text-sm wrap-anywhere">
                <FileText className="mt-0.5 size-4 shrink-0" />
                {automatic(item.event)
                  ? label(item.event) + " · " + item.event
                  : t("Manual test", "手动测试") + " · " + item.event}
              </p>
              <div className={actions}>
                <SettingsDialog
                  title={t("Edit template", "编辑模板")}
                  trigger={
                    <Button className="min-h-11" variant="ghost">
                      <Pencil className="size-4" />
                      {edit}
                    </Button>
                  }
                >
                  {(close) => <TemplateEditor item={item} data={data} close={close} />}
                </SettingsDialog>
                <TestDialog data={data} template={item} />
              </div>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}

const cards = "grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))]";
const card = "border-line bg-surface flex min-w-0 flex-col gap-3 rounded-lg border p-4";
const actions = "border-line mt-auto flex flex-wrap items-center gap-1 border-t pt-3";
function channel(type: Destination["type"]) {
  return type === "tg" ? "Telegram" : type === "bark" ? "Bark" : "bank (Webhook)";
}

function Status({ enabled, tested }: { enabled: boolean; tested?: boolean }) {
  const { t } = useTranslation();
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-sm">
      <span
        className={cn(
          "size-2 rounded-full",
          !enabled ? "bg-faint" : tested === false ? "bg-warn" : "bg-ok",
        )}
      />
      {!enabled
        ? t("Paused", "已暂停")
        : tested === undefined
          ? t("Enabled", "已启用")
          : tested
            ? t("Test accepted", "测试已通过")
            : t("Test required", "待测试")}
    </span>
  );
}

function SettingsDialog({
  title,
  trigger,
  children,
}: {
  title: string;
  trigger: ReactElement;
  children: (close: (message?: string) => void) => ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string>();
  const close = useCallback((message?: string) => {
    setNotice(message);
    setOpen(false);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(undefined), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next) setNotice(undefined);
          setOpen(next);
        }}
        trigger={trigger}
        className="max-w-2xl min-w-0 overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3">
          <DialogTitle className="wrap-anywhere">{title}</DialogTitle>
          <DialogClose
            render={
              <Button variant="icon" className="size-11" aria-label={t("Close", "关闭")}>
                <X className="size-5" />
              </Button>
            }
          />
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-1 pb-1 [&_input:not([type=checkbox])]:min-h-11">
          {children(close)}
        </div>
      </Dialog>
      {notice && (
        <p className="text-muted order-last basis-full text-sm wrap-anywhere" role="status">
          {notice}
        </p>
      )}
    </>
  );
}

function useSave(close: (message?: string) => void) {
  const save = useFetcher<ActionResult>();
  useEffect(() => {
    if (save.state === "idle" && save.data?.ok) {
      close(save.data.message);
    }
  }, [save.state, save.data, close]);
  return save;
}

function BarkFields({ destination, saved }: { destination?: Destination; saved?: ActionResult }) {
  const { t } = useTranslation();
  const [secret, setSecret] = useState("");
  const [group, setGroup] = useState(destination?.group ?? "");
  const [ttl, setTtl] = useState(String(destination?.ttl ?? ""));
  useEffect(() => {
    if (saved?.ok) setSecret("");
  }, [saved]);
  return (
    <>
      <Input
        name="secret"
        type="password"
        autoComplete="new-password"
        label={t("Bark device key or push URL", "Bark 设备密钥或推送地址")}
        description={
          destination?.hasSecret
            ? t(
                "Leave blank to keep the key. A new key requires a new test and subscriptions.",
                "留空保留已保存的密钥。更换密钥后需要重新测试并订阅。",
              )
            : t(
                "Paste the HTTPS URL from api.day.app to import the key, group and TTL. Templates supply the title and message.",
                "粘贴 api.day.app 的完整推送地址，可提取密钥、分组和保存时长。标题和正文使用所选模板。",
              )
        }
        required={!destination?.hasSecret}
        value={secret}
        onChange={setSecret}
        onPaste={(e) => {
          const imported = parseBarkUrl(e.clipboardData.getData("text").trim());
          if (!imported) return;
          e.preventDefault();
          setSecret(imported.key);
          if (imported.group !== null) setGroup(imported.group);
          if (imported.ttl !== null) setTtl(imported.ttl);
        }}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          name="group"
          label={t("Group", "通知分组")}
          placeholder="Headscale"
          value={group}
          onChange={setGroup}
        />
        <Input
          name="ttl"
          label={t("History TTL (seconds)", "历史记录保存时长（秒）")}
          inputMode="numeric"
          pattern="[0-9]+"
          placeholder="600"
          value={ttl}
          onChange={setTtl}
          description={t(
            "Applies only to archived messages. Leave blank for the app default.",
            "仅对已存入历史记录的消息生效。留空使用 App 默认值。",
          )}
        />
      </div>
    </>
  );
}
function DestinationEditor({
  destination: d,
  close,
}: {
  destination?: Destination;
  close: (message?: string) => void;
}) {
  const { t } = useTranslation();
  const save = useSave(close);
  const [type, setType] = useState(d?.type ?? "tg");
  const tg = type === "tg";
  return (
    <div className="space-y-2 pb-4">
      <save.Form method="post" className="space-y-4">
        <input type="hidden" name="intent" value="save_destination" />
        {d && <input type="hidden" name="id" value={d.id} />}
        <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
          <Input
            name="name"
            label={t("Name", "名称")}
            required
            maxLength={80}
            defaultValue={d?.name}
            placeholder={t("On-call team", "运维群")}
          />
          <label className={field}>
            {t("Channel", "通知渠道")}
            <select
              className={selectClass}
              name="type"
              value={type}
              onChange={(e) => {
                const value = e.target.value;
                if (value === "tg" || value === "bark" || value === "bank") setType(value);
              }}
            >
              <option value="tg">Telegram (TG)</option>
              <option value="bark">Bark (iOS)</option>
              <option value="bank">bank (Webhook)</option>
            </select>
          </label>
        </div>
        {type === "bark" ? (
          <BarkFields destination={d?.type === "bark" ? d : undefined} saved={save.data} />
        ) : (
          <>
            {tg ? (
              <Input key="tg" name="target" label="Chat ID" required defaultValue={d?.target} />
            ) : (
              <Input
                key="bank"
                name="endpoint"
                label="Webhook URL"
                required
                type="url"
                defaultValue={d?.endpoint}
              />
            )}
            <Input
              key={type + String(d?.tested) + String(save.data?.ok)}
              name="secret"
              type="password"
              autoComplete="new-password"
              label={tg ? "Bot Token" : "Bearer Token"}
              required={tg && !(d?.type === type && d.hasSecret)}
              description={
                d?.type === type && d.hasSecret
                  ? t(
                      "Leave blank to keep the stored credential.",
                      "凭据已保存，留空可保留原值。更换接收目标或凭据后需重新测试并订阅。 ",
                    )
                  : undefined
              }
            />
          </>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className={check}>
            <input type="checkbox" name="enabled" defaultChecked={d?.enabled ?? true} />
            {t("Enable destination", "启用此通知对象")}
          </label>
          <Button
            className="min-h-11"
            variant="primary"
            type="submit"
            pending={save.state !== "idle"}
          >
            {t("Save destination", "保存对象")}
          </Button>
        </div>
        <Feedback result={save.data} />
      </save.Form>
      {d && <Remove id={d.id} kind="destination" />}
    </div>
  );
}
function TemplateEditor({
  item,
  data,
  close,
}: {
  item?: Template;
  data: Data;
  close: (message?: string) => void;
}) {
  const boundTo = data.destinations
    .filter((dest) => item && Object.values(dest.subscriptions).includes(item.id))
    .map((dest) => dest.name);
  const { t } = useTranslation();
  const label = useEventLabel();
  const save = useSave(close);
  const [event, setEvent] = useState(item?.event ?? "machine.offline");
  const example = defaultNotificationTemplates.find((template) => template.event === event);
  const [title, setTitle] = useState(item?.title ?? example?.title ?? "");
  const [body, setBody] = useState(item?.body ?? example?.body ?? "");
  const matchesExample = title === example?.title && body === example?.body;
  function changeEvent(value: string) {
    const next = defaultNotificationTemplates.find((template) => template.event === value);
    if (!item && matchesExample && next) {
      setTitle(next.title);
      setBody(next.body);
    }
    setEvent(value);
  }
  const [chosenProvider, setPreviewProvider] = useState<Destination["type"]>();
  const previewProvider = chosenProvider ?? data.destinations[0]?.type ?? "tg";
  const vars = sampleVariables(event, previewProvider, "https://headscale.example.com", data.time);
  const invalid = validateNotificationTemplate(title, body, event);

  return (
    <div className="space-y-2">
      <save.Form method="post" className="space-y-4">
        <input name="intent" type="hidden" value="save_template" />
        {item && <input type="hidden" name="id" value={item.id} />}
        <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
          <Input
            name="name"
            label={t("Template name", "模板名称")}
            defaultValue={item?.name}
            maxLength={80}
            required
          />
          <label className={field}>
            {t("Event", "触发事件")}
            <select
              name="event"
              disabled={boundTo.length > 0}
              className={selectClass}
              value={event}
              onChange={(e) => changeEvent(e.target.value)}
            >
              {[...events, "test"].map((value) => (
                <option key={value} value={value}>
                  {label(value)} · {value}
                </option>
              ))}
              {item && !automatic(item.event) && item.event !== "test" && (
                <option value={item.event}>{item.event}</option>
              )}
            </select>
          </label>
        </div>
        {boundTo.length > 0 && (
          <>
            <input type="hidden" name="event" value={event} />
            <p className="text-muted text-sm wrap-anywhere">
              {t("Used by ", "使用此模板的通知对象有 ")}
              {boundTo.join(t(", ", "、"))}
              {t(
                ". Remove these subscriptions before changing the event or deleting the template.",
                "。更改事件或删除模板前，请先解除这些绑定。",
              )}
            </p>
          </>
        )}
        <p className="text-muted text-sm">
          {!automatic(event)
            ? t("Manual tests only.", "此模板仅用于手动测试。")
            : event === "connection.changed"
              ? t(
                  "Path changes use the destination summary window. Use {{change_count}} for the number of pairs and {{change_summary}} for all changes. {{derp_name}} refers to the first pair.",
                  "连接变化按通知对象的汇总周期发送。{{change_count}} 是设备对数量，{{change_summary}} 列出各对设备的路径变化和 DERP 名称。{{derp_name}} 仅对应第一对。",
                )
              : t(
                  "Headscale must report a status change. The first observation sets the baseline.",
                  "首次读取只记录状态。之后，Headscale 报告设备状态变化时才会发送通知。",
                )}
        </p>
        {example && !matchesExample && (
          <Button
            type="button"
            className="min-h-11"
            onClick={() => {
              if (
                !window.confirm(
                  t(
                    "Replace the title and message with this example?",
                    "用当前事件的示例替换标题和正文？保存模板后才会生效。",
                  ),
                )
              )
                return;
              setTitle(example.title);
              setBody(example.body);
            }}
          >
            {t("Use event example", "填入事件示例")}
          </Button>
        )}
        <Input
          name="title"
          label={t("Title", "消息标题")}
          value={title}
          onChange={setTitle}
          maxLength={200}
          required
        />
        <label className={field}>
          {t("Message", "消息正文")}
          <textarea
            className={cn(controlClass, "h-40 resize-y p-3 font-normal")}
            name="body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={4000}
            required
          />
        </label>
        <p className="text-muted text-sm">
          {t(
            "Use plain text in both fields. For example, {{machine}} becomes the machine name. Time is shown in Asia/Shanghai.",
            "标题和正文都用纯文本。用双花括号插入变量，例如 {{machine}} 会替换为设备名，{{time}} 显示北京时间。",
          )}
        </p>
        <div className="text-muted flex flex-wrap gap-x-3 gap-y-1 text-sm wrap-anywhere">
          {t("Variables", "可用变量")}
          {notificationVariables
            .filter((name) => vars[name])
            .map((name) => (
              <code key={name}>{"{{" + name + "}}"}</code>
            ))}
        </div>
        {invalid.length > 0 && (
          <p role="alert" className="text-bad text-sm wrap-anywhere">
            {t("Check variables", "请检查变量")} {invalid.join(", ")}
          </p>
        )}
        <div className="bg-subtle rounded-md p-4 text-sm wrap-anywhere" aria-live="polite">
          <label className="text-muted mb-2 flex flex-wrap items-center justify-between gap-2">
            {t("Preview channel · Sample data", "预览渠道 · 示例数据")}
            <select
              className={cn(selectClass, "w-auto")}
              value={previewProvider}
              onChange={(e) => {
                const value = e.target.value;
                if (value === "tg" || value === "bark" || value === "bank")
                  setPreviewProvider(value);
              }}
            >
              <option value="tg">Telegram</option>
              <option value="bark">Bark</option>
              <option value="bank">bank (Webhook)</option>
            </select>
          </label>
          <p className="font-semibold">{renderNotificationTemplate(title, vars)}</p>
          <p className="mt-2 whitespace-pre-wrap">{renderNotificationTemplate(body, vars)}</p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className={check}>
            <input type="checkbox" name="enabled" defaultChecked={item?.enabled ?? true} />
            {t("Enable template", "启用此模板")}
          </label>
          <Button
            type="submit"
            className="min-h-11"
            variant="primary"
            pending={save.state !== "idle"}
            disabled={invalid.length > 0}
          >
            {t("Save template", "保存模板")}
          </Button>
        </div>
        <Feedback result={save.data} />
        {automatic(event) && !boundTo.length && (
          <p className="text-muted text-sm">
            {t(
              "After saving, select this template for the matching event on a tested destination and save subscriptions.",
              "保存后，回到已通过测试的通知对象，在「自动通知」中为对应事件选择此模板，再点「保存自动通知」。",
            )}
          </p>
        )}
      </save.Form>
      {item && !boundTo.length && !item.id.startsWith("default-") && (
        <Remove kind="template" id={item.id} />
      )}
    </div>
  );
}
function TestDialog({
  data,
  destination,
  template,
}: {
  data: Data;
  destination?: Destination;
  template?: Template;
}) {
  const { t } = useTranslation();
  return (
    <SettingsDialog
      title={t("Test notification", "测试通知")}
      trigger={
        <Button className="ml-auto min-h-11">
          <Send className="size-4" />
          {t("Test", "测试")}
        </Button>
      }
    >
      {() => (
        <TestMessage
          data={data}
          initialDestination={destination?.id}
          initialTemplate={template?.id}
        />
      )}
    </SettingsDialog>
  );
}

function TestMessage({
  data,
  initialDestination,
  initialTemplate,
}: {
  data: Data;
  initialDestination?: string;
  initialTemplate?: string;
}) {
  const { t } = useTranslation();
  const [destinationId, setDestination] = useState(initialDestination ?? data.destinations[0]?.id);
  const [templateId, setTemplate] = useState(initialTemplate ?? "default-test");
  const dest = data.destinations.find((d) => d.id === destinationId);
  const template = data.templates.find((item) => item.id === templateId);
  const vars =
    template &&
    sampleVariables(template.event, dest?.type ?? "tg", "https://headscale.example.com", data.time);
  return (
    <div className="space-y-4">
      <label className={field}>
        {t("Destination", "通知对象")}
        <select
          className={selectClass}
          value={destinationId ?? ""}
          onChange={(e) => setDestination(e.target.value)}
          disabled={!data.destinations.length}
        >
          {!dest && <option value="">{t("Add a destination first", "请先添加通知对象")}</option>}
          {data.destinations.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name} · {channel(d.type)}
            </option>
          ))}
        </select>
      </label>
      <label className={field}>
        {t("Test template", "测试模板")}
        <select
          className={selectClass}
          value={templateId}
          onChange={(e) => setTemplate(e.target.value)}
        >
          {data.templates.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} · {item.event}
            </option>
          ))}
        </select>
      </label>
      {template && vars && (
        <div
          className="bg-subtle space-y-2 rounded-md p-4 text-sm wrap-anywhere"
          aria-live="polite"
        >
          <p className="text-muted">{t("Preview · Sample data", "消息预览 · 示例数据")}</p>
          <p className="font-semibold">[测试] {renderNotificationTemplate(template.title, vars)}</p>
          <p className="whitespace-pre-wrap">{renderNotificationTemplate(template.body, vars)}</p>
        </div>
      )}
      {dest && template && (
        <SendTest key={dest.id + ":" + template.id} destination={dest} template={template} />
      )}
    </div>
  );
}

function SendTest({ destination, template }: { destination: Destination; template: Template }) {
  const { t } = useTranslation();
  const test = useFetcher<ActionResult>();
  return (
    <test.Form method="post" className="space-y-3">
      <input name="intent" type="hidden" value="send_test" />
      <input name="destination_id" type="hidden" value={destination.id} />
      <input name="template_id" type="hidden" value={template.id} />
      <Feedback result={test.state === "idle" ? test.data : undefined} />
      <Button
        className="ml-auto flex min-h-11"
        variant="primary"
        type="submit"
        pending={test.state !== "idle"}
      >
        {t("Send test message", "发送测试消息")}
      </Button>
    </test.Form>
  );
}

function Subscriptions({
  destination: d,
  templates,
  close,
}: {
  destination: Destination;
  templates: Template[];
  close: (message?: string) => void;
}) {
  const { t } = useTranslation();
  const label = useEventLabel();
  const subscribe = useSave(close);
  return (
    <subscribe.Form method="post" className="space-y-3">
      <input name="intent" type="hidden" value="subscribe" />
      <input name="id" type="hidden" value={d.id} />
      <fieldset className="min-w-0 space-y-3">
        <legend className="text-sm font-semibold">
          {t("Automatic notifications for all machines", "自动通知 · 全部设备")}
        </legend>
        {events.map((event) => (
          <label
            key={event}
            className="grid min-w-0 items-center gap-2 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]"
          >
            {label(event)}
            <select
              key={d.subscriptions[event] ?? ""}
              name={event}
              className={selectClass}
              defaultValue={d.subscriptions[event] ?? ""}
            >
              <option value="">{t("Do not send", "不发送")}</option>
              {templates
                .filter((item) => item.event === event)
                .map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.name}
                    {!item.enabled ? t(" (paused)", "（已暂停）") : null}
                  </option>
                ))}
            </select>
          </label>
        ))}
      </fieldset>
      <fieldset className="bg-subtle min-w-0 space-y-3 rounded-md p-3">
        <legend className="text-sm font-semibold">
          {t("Path change policy", "连接变化策略")}
        </legend>
        <label className={field}>
          {t("Summary window", "汇总周期")}
          <select
            name="path_batch_minutes"
            className={selectClass}
            defaultValue={String(d.pathBatchMinutes ?? 5)}
          >
            {[5, 10, 30, 60].map((minutes) => (
              <option value={minutes} key={minutes}>
                {t(`${minutes} minutes`, `${minutes} 分钟`)}
              </option>
            ))}
          </select>
        </label>
        <label className={check}>
          <input
            type="checkbox"
            name="path_only_downgrade"
            defaultChecked={d.pathOnlyDowngrade}
          />
          {t("Only report direct paths changing to a relay", "仅通知直连降级为中继")}
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={field}>
            {t("Quiet hours start", "免打扰开始")}
            <input
              className={selectClass}
              type="time"
              name="quiet_start"
              defaultValue={d.quietHours?.start ?? ""}
            />
          </label>
          <label className={field}>
            {t("Quiet hours end", "免打扰结束")}
            <input
              className={selectClass}
              type="time"
              name="quiet_end"
              defaultValue={d.quietHours?.end ?? ""}
            />
          </label>
        </div>
        <p className="text-muted text-sm">
          {t(
            "Quiet hours apply to path summaries in Asia/Shanghai. Offline and recovery alerts stay immediate.",
            "免打扰按 Asia/Shanghai 生效，仅影响路径汇总。设备离线和恢复在线仍立即通知。",
          )}
        </p>
      </fieldset>
      <Button
        className="min-h-11"
        variant="primary"
        type="submit"
        pending={subscribe.state !== "idle"}
      >
        {t("Save subscriptions", "保存自动通知")}
      </Button>
      <Feedback result={subscribe.data} />
    </subscribe.Form>
  );
}
