import { Activity, ArrowRight } from "lucide-react";

import Button from "~/components/button";
import { timing, type DerpRegion } from "~/utils/derp";
import { mapPoint, recent } from "~/utils/derp-globe";
import { useTranslation } from "~/utils/i18n";
import type { PopulatedNode } from "~/utils/node-info";

import type { useLatencyTest } from "./derp-panel";
import Globe, { type MapLink, type Place } from "./globe";

interface Props {
  nodes: PopulatedNode[];
  devices: Place[];
  local?: PopulatedNode;
  regions: DerpRegion[];
  test: ReturnType<typeof useLatencyTest>;
  writable: boolean;
  peerPing: boolean;
}
function online(n: PopulatedNode) {
  return n.online && !n.expired;
}
export default function Connections({
  nodes,
  devices,
  local,
  regions,
  test,
  writable,
  peerPing,
}: Props) {
  const { t, locale } = useTranslation();
  const source = nodes.find((n) => n.id === test.from) ?? local ?? nodes.find(online) ?? nodes[0];
  const targets = nodes.filter((n) => n !== source);
  const selected = targets.find((n) => n.id === test.target) ?? targets.find(online) ?? targets[0];
  const links: MapLink[] = [];
  const relays = new Map<string, Place>();
  const isLocal = source === local && !!local;
  const permitted = isLocal || peerPing;
  function errorLabel(code?: string) {
    switch (code) {
      case "Agent busy":
        return t("Agent busy · retry in 10s", "Agent 正忙，10 秒后重试");
      case "Source busy":
        return t("Retry in 2s", "请在 2 秒后重试");
      case "Path forbidden":
        return t("Blocked by policy", "策略不允许");
      case "Machine unavailable":
        return t("Machine unavailable", "节点不可用");
      case "Agent unavailable":
      case "Probe unavailable":
        return t("Probe unavailable", "探测服务不可用");
      default:
        return t("No reply · unknown", "无回复 · 未知");
    }
  }
  function name(n: PopulatedNode) {
    return n === local ? t("Local Agent · ", "本机 Agent · ") + n.givenName : n.givenName;
  }
  const rows = targets.map((n) => {
    const key = test.pairKey(n.id, isLocal ? undefined : source.id);
    const testing = test.pending === key;
    const result = test.resultFor(key);
    const reply =
      result?.ok &&
      result.data?.nodeId === n.id &&
      (isLocal ? !result.data.sourceId : result.data.sourceId === source.id)
        ? result.data
        : undefined;
    const observed = isLocal && !result && n.hostInfo?.AgentPath ? n.hostInfo : undefined;
    const at = reply?.measuredAt ?? observed?.AgentObservedAt;
    const available = online(source) && online(n);
    const fresh = recent(at, test.now);
    const path = available && fresh && !testing ? (reply?.path ?? observed?.AgentPath) : undefined;
    const relay = regions.find((r) => r.id === Number(reply?.regionId));
    const direct = path === "direct",
      relayed = path === "derp" || path === "peer";
    const label = !available
      ? t("Offline", "离线")
      : testing
        ? t("Testing…", "探测中…")
        : result && !result.ok
          ? errorLabel(result.errors.form)
          : direct
            ? t("Direct UDP", "直连成功")
            : path === "derp"
              ? "DERP · " + (relay?.name || reply?.regionId || t("Relayed", "经中继"))
              : path === "peer"
                ? t("Peer relay", "节点中继")
                : path === "unknown"
                  ? t("Unknown path", "路径未知")
                  : at && !fresh
                    ? t("Expired", "观测已过期")
                    : t("Not tested", "未探测");
    if (path === "direct" || path === "peer" || path === "derp") {
      let via: string | undefined;
      if (path === "derp" && reply?.regionId) {
        via = "derp:" + reply.regionId + ":" + (relay?.code ?? "");
        relays.set(via, {
          id: via,
          name: relay?.name || "DERP " + reply.regionId,
          kind: "region",
          ...mapPoint(relay?.latitude, relay?.longitude, relay?.location),
        });
      }
      links.push({ from: source.nodeKey, to: n.nodeKey, type: path, via });
    }
    return {
      n,
      label,
      at,
      testing,
      direct,
      relayed,
      available,
      ms: reply && path ? timing(Number(reply.ms)) : undefined,
      passive: !!observed,
    };
  });
  return (
    <>
      <Globe
        places={[...devices, ...relays.values()]}
        origin={source?.nodeKey}
        focus={selected?.nodeKey}
        links={links}
        onSelect={(id) => {
          const n = targets.find((n) => n.nodeKey === id);
          if (n) test.setTarget(n.id);
        }}
      />
      <div className="flex min-w-0 flex-col justify-center gap-4 p-4 lg:p-6">
        <h2 className="text-lg font-semibold">{t("UDP path check", "UDP 打洞检测")}</h2>
        {source && (
          <label className="text-muted flex flex-wrap items-center gap-2 text-sm">
            {t("From", "发起节点")}
            <select
              className="text-fg border-line-strong bg-surface focus-ring h-10 max-w-full min-w-0 rounded-md border px-2"
              disabled={test.busy}
              value={source.id}
              onChange={(e) => {
                test.setFrom(e.target.value);
                test.setTarget(undefined);
              }}
            >
              {nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {name(n)}
                  {online(n) ? "" : t(" · Offline", " · 离线")}
                </option>
              ))}
            </select>
          </label>
        )}
        {!local && (
          <p className="text-muted text-sm">
            {t("No local Agent connected.", "本机 Agent 尚未连接。")}
          </p>
        )}
        {!permitted && (
          <p className="text-warn text-sm">
            {t(
              "Remote tests require Headscale with peer ping support.",
              "节点间探测需要支持该接口的 Headscale 定制版。",
            )}
          </p>
        )}
        {selected && (
          <div className="flex items-center gap-2 text-sm font-medium">
            <span className="min-w-0 truncate">{source.givenName}</span>
            <ArrowRight className="text-muted size-4 shrink-0" />
            <span className="min-w-0 truncate">{selected.givenName}</span>
          </div>
        )}
        <div className="border-line max-h-72 overflow-y-auto border-y" aria-live="polite">
          {!rows.length && (
            <p className="text-muted py-4 text-sm">
              {t("Two machines are needed.", "至少需要两个节点。")}
            </p>
          )}
          {rows.map(({ n, label, at, testing, direct, relayed, available, ms, passive }) => (
            <div
              key={n.nodeKey}
              data-active={n === selected}
              className="border-line data-[active=true]:bg-accent-subtle flex items-center gap-2 border-b px-2 last:border-0"
            >
              <button
                type="button"
                className="focus-ring flex min-h-16 min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-left text-sm"
                onClick={() => test.setTarget(n.id)}
                aria-pressed={n === selected}
              >
                <span className="min-w-0 truncate font-medium">{name(n)}</span>
                <span className="flex min-w-0 flex-col gap-1 tabular-nums sm:text-right">
                  <span
                    className={
                      direct
                        ? "font-medium text-green-800 dark:text-green-300"
                        : relayed
                          ? "text-warn"
                          : "text-muted"
                    }
                  >
                    {label}
                    {ms && " · " + ms}
                  </span>
                  {at && available && !testing && (
                    <span className="text-muted text-xs">
                      {passive ? t("Observed ", "被动观测 ") : t("Tested ", "实测 ")}
                      {new Date(at).toLocaleTimeString(locale)}
                    </span>
                  )}
                </span>
              </button>
              {writable && permitted && (
                <Button
                  disabled={test.busy || !available}
                  pending={testing}
                  onClick={() => test.run(n.id, isLocal ? undefined : source.id)}
                  aria-label={t("Probe ", "探测 ") + n.givenName}
                  type="button"
                >
                  {!testing && <Activity className="size-4" />}
                  {t("Test", "探测")}
                </Button>
              )}
            </div>
          ))}
        </div>
        <p className="text-muted text-xs leading-relaxed">
          {t(
            "Local means the Agent host. Solid green shows direct UDP. Dashed amber shows a relay. Results expire in two minutes. A timeout leaves the path unknown.",
            "本机指 Agent 所在主机。绿实线表示 UDP 直连，橙虚线表示本次经中继、未观察到直连。结果保留 2 分钟，超时无法判断。",
          )}
        </p>
      </div>
    </>
  );
}
