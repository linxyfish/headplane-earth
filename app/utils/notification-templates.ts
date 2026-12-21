// A copied Bark URL is input only. Neither the URL nor its example title/body is stored.
export function parseBarkUrl(value: string) {
  if (!URL.canParse(value)) return;
  const url = new URL(value);
  if (url.origin !== "https://api.day.app" || url.username || url.password || url.hash) return;
  const key = url.pathname.split("/")[1];
  if (!key || key === "push" || !/^[A-Za-z0-9_-]+$/.test(key)) return;
  return { key, group: url.searchParams.get("group"), ttl: url.searchParams.get("ttl") };
}

export const events = ["machine.offline", "machine.online", "connection.changed"] as const;
export type NotificationEvent = (typeof events)[number];
export function automatic(event: string): event is NotificationEvent {
  return events.some((value) => value === event);
}
export const defaultNotificationTemplates = [
  {
    id: "default-test",
    name: "测试消息",
    event: "test",
    title: "Headplane 测试通知",
    body: "事件：{{event}}\n状态：{{status}}\n消息：{{message}}\n时间：{{time}}\n发送对象：{{provider}}",
    enabled: true,
  },
  {
    id: "default-machine-status",
    name: "设备状态变化",
    event: "machine.status",
    title: "设备状态变化：{{machine}}",
    body: "设备：{{machine}}\n地址：{{machine_ip}}\n状态：{{status}}\n时间：{{time}}\n详情：{{message}}",
    enabled: true,
  },
  {
    id: "default-machine-offline",
    name: "设备离线",
    event: "machine.offline",
    title: "设备离线：{{machine}}",
    body: "地址：{{machine_ip}}\n状态：{{previous_status}} → {{current_status}}\n时间：{{time}}",
    enabled: true,
  },
  {
    id: "default-machine-online",
    name: "设备恢复在线",
    event: "machine.online",
    title: "设备恢复在线：{{machine}}",
    body: "地址：{{machine_ip}}\n状态：{{previous_status}} → {{current_status}}\n时间：{{time}}",
    enabled: true,
  },
  {
    id: "default-connection-changed",
    name: "连接方式变化",
    event: "connection.changed",
    title: "连接方式变化（{{change_count}} 条）",
    body: "变化明细：\n{{change_summary}}\n时间：{{time}}",
    enabled: true,
  },
] as const;

export const notificationVariables = [
  "event",
  "status",
  "message",
  "time",
  "provider",
  "machine",
  "machine_ip",
  "headscale_url",
  "previous_status",
  "current_status",
  "previous_path",
  "current_path",
  "derp_name",
  "change_count",
  "change_summary",
  "path",
  "target_machine",
  "target_ip",
] as const;
export type NotificationVariables = Record<(typeof notificationVariables)[number], string>;
export type DeviceLabel = { givenName: string; name: string; id: string; ipAddresses: string[] };
export type Change =
  | { event: "machine.online" | "machine.offline"; source: DeviceLabel }
  | {
      event: "connection.changed";
      source: DeviceLabel;
      target: DeviceLabel;
      before: string;
      after: string;
      derpName?: string;
    };

function label(device: DeviceLabel) {
  return device.givenName || device.name || device.id;
}

export function formatPathChange(change: Extract<Change, { event: "connection.changed" }>) {
  const relay = change.derpName ? " (" + change.derpName + ")" : "";
  return (
    label(change.source) +
    " → " +
    label(change.target) +
    ": " +
    change.before +
    " → " +
    change.after +
    relay
  );
}

export function eventVariables(
  change: Change,
  provider: string,
  url: string,
  time: string,
): NotificationVariables {
  const path = change.event === "connection.changed" ? change : undefined;
  const online = change.event === "machine.online";
  const status = path ? "changed" : online ? "online" : "offline";
  return {
    event: change.event,
    provider,
    time,
    status,
    headscale_url: url,
    message: path ? "设备连接路径已变化。" : online ? "设备已恢复在线。" : "设备已离线。",
    machine: label(change.source),
    machine_ip: change.source.ipAddresses[0] ?? "",
    previous_status: path ? "" : online ? "offline" : "online",
    current_status: path ? "" : status,
    target_machine: path ? label(path.target) : "",
    target_ip: path?.target.ipAddresses[0] ?? "",
    previous_path: path?.before ?? "",
    current_path: path?.after ?? "",
    derp_name: path ? (path.derpName ?? "—") : "",
    change_count: path ? "1" : "",
    change_summary: path ? formatPathChange(path) : "",
    path: path?.after ?? "",
  };
}

export function sampleVariables(
  event: string,
  provider: string,
  url: string,
  time: string,
): NotificationVariables {
  const source = { id: "1", name: "router", givenName: "router", ipAddresses: ["100.64.0.10"] };
  const target = { id: "2", name: "nas", givenName: "nas", ipAddresses: ["100.64.0.11"] };
  if (event === "connection.changed")
    return eventVariables(
      { event, source, target, before: "direct", after: "derp", derpName: "上海" },
      provider,
      url,
      time,
    );
  const sample = eventVariables(
    { event: event === "machine.online" ? event : "machine.offline", source },
    provider,
    url,
    time,
  );
  if (automatic(event) || event === "machine.status") return { ...sample, event };
  return {
    ...sample,
    event,
    status: "ok",
    previous_status: "",
    current_status: "",
    message: "这是一条来自 Headplane 的测试消息。",
  };
}

const placeholder = /\{\{\s*([a-z_]+)\s*\}\}/g;
export function validateNotificationTemplate(title: string, body: string, event?: string) {
  const invalid = new Set<string>();
  for (const text of [title, body]) {
    const rest = text.replace(placeholder, (_, name: string) => {
      const allowed = notificationVariables.some((key) => key === name);
      const pathOnly = [
        "target_machine",
        "target_ip",
        "previous_path",
        "current_path",
        "derp_name",
        "change_count",
        "change_summary",
        "path",
      ].includes(name);
      const stateOnly = ["previous_status", "current_status"].includes(name);
      if (
        !allowed ||
        (event && automatic(event) && (event === "connection.changed" ? stateOnly : pathOnly))
      )
        invalid.add(name);
      return "";
    });
    if (rest.includes("{{") || rest.includes("}}")) invalid.add("模板变量格式错误");
  }
  return [...invalid];
}
export function renderNotificationTemplate(text: string, variables: NotificationVariables) {
  return text.replace(placeholder, (full, name: string) =>
    Object.hasOwn(variables, name) ? variables[name as keyof NotificationVariables] : full,
  );
}
export function notificationTime() {
  return new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
}
