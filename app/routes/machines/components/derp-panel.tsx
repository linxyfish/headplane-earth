import { Activity, ArrowRight, Check, Star } from "lucide-react";
import { useState } from "react";
import { useFetcher } from "react-router";

import Button from "~/components/button";
import Link from "~/components/link";
import {
  coordinates,
  regionSamples,
  timing,
  type DerpRegion,
  type DerpSnapshot,
} from "~/utils/derp";
import type { ActionResult } from "~/utils/form";
import { useTranslation } from "~/utils/i18n";
import type { PopulatedNode } from "~/utils/node-info";

import Globe from "./globe";

interface Props {
  nodes: PopulatedNode[];
  reportRegions?: DerpRegion[];
  reportsUnavailable: boolean;
  test: ReturnType<typeof useLatencyTest>;
  agent?: { derp?: DerpSnapshot; embeddedDerpId?: number; nodeKey?: string };
  writable: boolean;
}

export function useLatencyTest(writable: boolean, agentKey?: string) {
  function canTest(node: PopulatedNode) {
    return writable && !!agentKey && node.online && !node.expired && node.nodeKey !== agentKey;
  }
  const fetcher = useFetcher<ActionResult>();
  const [source, setSource] = useState<string>();
  const [testedSource, setTestedSource] = useState<string>();
  const [focus, setFocus] = useState<number>();
  const busy = fetcher.state !== "idle";
  const response = !busy && testedSource ? fetcher.data : undefined;
  function changeSource(value: string) {
    setTestedSource(undefined);
    setSource(value);
    setFocus(undefined);
  }
  function run(id: string) {
    if (busy) return;
    changeSource(id);
    setTestedSource(id);
    const form = new FormData();
    form.set("intent", id === "probe" ? "netcheck" : "peerLatency");
    if (id !== "probe") form.set("node_id", id);
    void fetcher.submit(form, { method: "post", action: "/machines" });
  }
  return { source, testedSource, focus, setFocus, busy, response, changeSource, run, canTest };
}

export default function DerpPanel({
  nodes,
  agent,
  writable,
  test,
  reportRegions,
  reportsUnavailable,
}: Props) {
  const { t, locale } = useTranslation();
  const { source, testedSource, focus, setFocus, busy, changeSource } = test;
  const map = agent?.derp;
  const first =
    nodes.find(
      (n) => n.online && !n.expired && n.derpReport?.latency && n.nodeKey !== agent?.nodeKey,
    ) ??
    nodes.find((n) => n.online && (n.derpReport?.latency || n.hostInfo?.NetInfo?.DERPLatency)) ??
    nodes.find((n) => n.derpReport?.homeDerp) ??
    nodes.find(
      (n) => n.hostInfo?.HomeDERP || n.hostInfo?.RelayCode || n.hostInfo?.NetInfo?.PreferredDERP,
    );
  const selectedSource =
    (source === "probe" || nodes.some((node) => node.id === source) ? source : undefined) ??
    (map?.testedAt && !reportRegions ? "probe" : first?.id) ??
    (reportRegions ? nodes[0]?.id : undefined) ??
    "probe";
  const probe = selectedSource === "probe";
  const device = nodes.find((n) => n.id === selectedSource);
  const info = device?.hostInfo;
  const regions = probe && agent ? map?.regions : (reportRegions ?? map?.regions);
  const rows = regionSamples(
    regions ?? [],
    info,
    probe ? (map?.latency ?? {}) : undefined,
    device?.derpReport,
  );
  const home = rows.find((row) => row.home);
  const displayRows = home ? [home, ...rows.filter((r) => r !== home)] : rows;
  const embedded = rows.find((row) => row.id === agent?.embeddedDerpId);
  const selected = rows.find((row) => row.id === focus) ?? home ?? embedded ?? rows[0];
  const measured = rows.filter((row) => row.ms !== undefined);
  const agentLocation = nodes.find((n) => n.nodeKey === agent?.nodeKey)?.hostInfo?.Location;
  const location = probe ? agentLocation : info?.Location;
  const response = testedSource === selectedSource ? test.response : undefined;
  const error = response?.ok === false ? response.errors.form : undefined;
  const peer =
    device?.online && !device.expired && response?.ok && response.data?.nodeId === selectedSource
      ? response.data
      : undefined;
  const relay = rows.find((row) => row.id === Number(peer?.regionId));
  const canTestPeer = device && test.canTest(device);
  const timestamp = probe ? map?.testedAt : device?.derpReport?.receivedAt;
  const path = device?.online && !device.expired && (peer?.path ?? info?.AgentPath);
  const connection =
    path === "direct"
      ? t("Direct to Agent", "与 Agent 直连")
      : path === "peer"
        ? t("Peer relay to Agent", "与 Agent 通过对等节点中继")
        : path === "derp"
          ? t("DERP to Agent", "与 Agent 通过 DERP 中继")
          : peer
            ? t("Path unknown", "路径未知")
            : undefined;
  const ready = Boolean(map?.regions.length);
  const sourceName = probe
    ? t("Agent test", "Agent 主动测速")
    : (device?.givenName ?? selectedSource);

  return (
    <section
      className="border-line bg-surface mb-6 grid min-w-0 overflow-hidden rounded-lg border md:grid-cols-[38%_minmax(0,1fr)]"
      aria-label={t("Network latency", "网络延迟")}
    >
      <Globe
        sourceName={sourceName}
        rows={rows}
        selected={selected}
        embedded={embedded}
        agentTest={
          peer && {
            ms: Number(peer.ms),
            location: coordinates(agentLocation?.Latitude, agentLocation?.Longitude),
          }
        }
        source={coordinates(location?.Latitude, location?.Longitude)}
      />
      <div className="flex min-w-0 flex-col justify-center gap-3 p-4 lg:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{t("Network latency", "网络延迟")}</h2>
          {ready && writable && (
            <Button
              type="button"
              onClick={() => test.run("probe")}
              variant="primary"
              pending={busy && testedSource === "probe"}
              disabled={busy}
            >
              <Activity className="size-4" />
              {busy && testedSource === "probe"
                ? t("Testing…", "测速中…")
                : t("Test relays", "测中继延迟")}
            </Button>
          )}
        </div>
        {!agent && !reportRegions ? (
          <p className="text-muted text-sm">
            {reportsUnavailable
              ? t(
                  "Device reports are temporarily unavailable.",
                  "暂时无法获取设备报告，请检查 Headscale 管理接口。",
                )
              : t(
                  "This server has no DERP reports API. Enable the Agent for active tests.",
                  "此服务器未提供 DERP 上报接口。启用 Agent 可进行主动测速。",
                )}{" "}
            <Link styled to="/settings/agent">
              {t("Agent settings", "Agent 设置")}
            </Link>
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {!agent && nodes.length === 0 && (
                <span className="text-muted">{t("No machines yet.", "暂无设备。")}</span>
              )}
              {(agent || nodes.length > 0) && (
                <>
                  <label htmlFor="derp-source" className="text-muted">
                    {t("Source", "数据来源")}
                  </label>
                  <select
                    id="derp-source"
                    className="border-line-strong bg-surface focus-ring max-w-full min-w-0 rounded-md border px-2 py-1.5"
                    disabled={busy}
                    value={selectedSource}
                    onChange={(e) => changeSource(e.target.value)}
                  >
                    {agent && <option value="probe">{t("Agent test", "Agent 主动测速")}</option>}
                    {nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.givenName} ·{" "}
                        {!n.online || n.expired
                          ? t("Offline", "离线")
                          : n.derpReport?.latency || n.hostInfo?.NetInfo?.DERPLatency
                            ? t("Reported", "设备上报")
                            : t("No sample", "暂无样本")}
                      </option>
                    ))}
                  </select>
                </>
              )}
              {canTestPeer && (
                <Button
                  type="button"
                  onClick={() => test.run(selectedSource)}
                  disabled={busy}
                  pending={busy && testedSource === selectedSource}
                >
                  <Activity className="size-4" />
                  {busy && testedSource === selectedSource
                    ? t("Testing…", "测速中…")
                    : t("Test to Agent", "节点测速 · 到 Agent")}
                </Button>
              )}
              {timestamp && (
                <time dateTime={timestamp} className="text-muted text-xs" suppressHydrationWarning>
                  {probe ? t("Tested ", "测速于 ") : t("Received ", "报告接收于 ")}
                  {new Date(timestamp).toLocaleString(locale)}
                </time>
              )}
            </div>
            {error && (
              <p role="alert" className="text-bad text-sm">
                {error === "Agent busy"
                  ? t("Agent busy. Retry in 10 seconds.", "Agent 正忙，请在 10 秒后重试。")
                  : error === "Agent unavailable"
                    ? t("Agent unavailable. Check its status.", "Agent 不可用，请检查运行状态。")
                    : !probe
                      ? t(
                          "No reply. Check the device and Agent connection.",
                          "未收到回复，请检查设备与 Agent 的连接。",
                        )
                      : t(
                          "No response. Check relay connectivity.",
                          "本次测速无响应，请检查中继连通性。",
                        )}
              </p>
            )}
            {reportsUnavailable && !probe && (
              <p className="text-warn text-sm" role="status">
                {t("Device reports are temporarily unavailable.", "暂时无法获取设备报告。")}
              </p>
            )}
            {!ready && (!reportRegions || (probe && agent)) && (
              <p className="text-muted text-sm">
                {t(
                  "No DERP map yet. Check the Agent version and sync status.",
                  "尚未获取 DERP 地图，请检查 Agent 版本和同步状态。",
                )}
              </p>
            )}
            {probe && ready && !embedded && !peer && (
              <p className="text-muted text-xs">
                {t(
                  "No matching embedded Headscale DERP region.",
                  "未匹配到 Headscale 内置 DERP 区域。",
                )}
              </p>
            )}
            {connection && (
              <div
                className={
                  peer
                    ? "bg-accent-subtle text-accent flex flex-wrap items-center gap-2 rounded-md px-3 py-2 text-sm"
                    : "text-muted flex flex-wrap items-center gap-2 text-xs"
                }
                aria-live="polite"
              >
                {peer ? (
                  <>
                    <span className="max-w-48 truncate font-medium">{sourceName}</span>
                    <Activity className="size-4" />
                    <strong className="text-lg tabular-nums">{timing(Number(peer.ms))}</strong>
                  </>
                ) : (
                  <span className="text-muted text-xs">{t("Last observed", "最近观测")}</span>
                )}
                <span>{connection}</span>
                {peer?.regionId && (
                  <span className="text-muted">
                    {relay?.region?.name || "DERP " + peer.regionId}
                  </span>
                )}
              </div>
            )}
            {selected && (
              <div className="flex flex-wrap items-center gap-2 text-sm" aria-live="polite">
                <span className="max-w-48 truncate font-medium">{sourceName}</span>
                <ArrowRight className="text-muted size-4" />
                {selected.home && (
                  <span className="text-warn text-xs font-semibold">
                    {t("Home DERP", "首选 DERP")}
                  </span>
                )}
                <span className="min-w-0 truncate">
                  {selected.region?.name || "DERP " + selected.id}
                </span>
                <strong className="tabular-nums">{timing(selected.ms)}</strong>
                {selected.region && (
                  <span className="text-muted text-xs">
                    {selected.region.servers} {t("servers", "台服务器")}
                  </span>
                )}
                {selected.v4 !== undefined && (
                  <span className="text-muted text-xs">IPv4 {timing(selected.v4)}</span>
                )}
                {selected.v6 !== undefined && (
                  <span className="text-muted text-xs">IPv6 {timing(selected.v6)}</span>
                )}
              </div>
            )}
            {rows.length > 0 && (
              <div key={selectedSource} className="border-line max-h-40 overflow-y-auto border-y">
                {displayRows.map((row) => (
                  <button
                    type="button"
                    key={row.id}
                    onClick={() => setFocus(row.id)}
                    aria-pressed={row === selected}
                    data-home={row.home}
                    className="hover:bg-hover aria-pressed:bg-accent-subtle data-[home=true]:bg-warn-subtle data-[home=true]:border-warn focus-ring flex min-h-11 w-full items-center gap-2 rounded-sm border-l-2 border-transparent px-2 text-left text-sm tabular-nums"
                  >
                    {row.home ? (
                      <Star aria-hidden className="text-warn size-4 shrink-0 fill-current" />
                    ) : (
                      <span
                        className={
                          row === embedded && !peer
                            ? "size-2 shrink-0 rounded-full bg-(--hp-probe)"
                            : "bg-ok size-2 shrink-0 rounded-full"
                        }
                      />
                    )}
                    <span className="hidden w-12 shrink-0 truncate font-mono text-xs uppercase sm:inline">
                      {row.region?.code || "#" + row.id}
                    </span>
                    <span className="min-w-0 truncate">{row.region?.name || "DERP " + row.id}</span>
                    {row === embedded && !row.home && (
                      <span className="text-muted shrink-0 text-xs">{t("Embedded", "内置")}</span>
                    )}
                    {row.home && (
                      <span className="text-fg shrink-0 text-xs font-semibold">
                        {t("Home", "首选")}
                      </span>
                    )}
                    {row === measured[0] && (
                      <span className="shrink-0 text-xs font-medium text-green-800 dark:text-green-300">
                        {t("Fastest", "最快")}
                      </span>
                    )}
                    <span className="ml-auto shrink-0">
                      {row.region?.noMeasure && !row.ms ? t("Excluded", "免测") : timing(row.ms)}
                    </span>
                    {row === selected ? (
                      <Check className="text-accent size-3.5 shrink-0" />
                    ) : (
                      <span className="size-3.5 shrink-0" />
                    )}
                  </button>
                ))}
              </div>
            )}
            <p className="text-muted text-xs leading-relaxed">
              {probe
                ? measured.length
                  ? t(
                      "Round trip from the Agent. A dash means no sample.",
                      "Agent 到各区域的往返延迟，横线表示暂无样本。",
                    )
                  : t(
                      "Tests run on the Agent. Select a machine to view its own report.",
                      "主动测速从 Agent 发起，选择设备可查看该设备的上报数据。",
                    )
                : measured.length
                  ? t(
                      "Last reported minimum. Home indicates preference, not active traffic.",
                      "显示设备最近上报的最低延迟。首选区域不代表流量正经该区域转发。",
                    )
                  : t("No latency reported by this device.", "此设备暂无延迟上报。")}
              {measured.length > 0 && (
                <span className="ml-2 whitespace-nowrap">
                  {t("Samples", "已测")} {measured.length}/{rows.length}
                </span>
              )}
            </p>
          </>
        )}
      </div>
    </section>
  );
}
