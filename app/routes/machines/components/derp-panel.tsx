import { Activity, ArrowRight, Check, Star } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useFetcher } from "react-router";

import Button from "~/components/button";
import Link from "~/components/link";
import { regionSamples, timing, type DerpRegion, type DerpSnapshot } from "~/utils/derp";
import { mapPoint } from "~/utils/derp-globe";
import type { ActionResult } from "~/utils/form";
import { useTranslation } from "~/utils/i18n";
import type { PopulatedNode } from "~/utils/node-info";
import type { TrafficSnapshot } from "~/utils/traffic";

import Connections from "./connections";
import Globe, { type Place, type MapLink } from "./globe";
import Traffic from "./traffic";

interface Props {
  traffic: TrafficSnapshot;
  nodes: PopulatedNode[];
  reportRegions?: DerpRegion[];
  peerPing: boolean;
  reportsUnavailable: boolean;
  test: ReturnType<typeof useLatencyTest>;
  agent?: { derp?: DerpSnapshot; embeddedDerpId?: number; nodeKey?: string };
  writable: boolean;
}

export function useLatencyTest(
  writable: boolean,
  agentKey: string | undefined,
  nodes: PopulatedNode[],
) {
  const [tab, setTab] = useState(0);
  const [from, setFrom] = useState<string>();
  const [target, setTarget] = useState<string>();
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);
  const [results, setResults] = useState<
    Record<string, { result: ActionResult; received: number }>
  >({});
  const keys = useMemo(() => new Map(nodes.map((n) => [n.id, n.nodeKey])), [nodes]);
  function pairKey(id: string, remote?: string) {
    const destination = keys.get(id);
    const origin = remote ? keys.get(remote) : agentKey;
    return origin + "/" + destination;
  }
  function resultFor(key: string) {
    const entry = results[key];
    return entry && now - entry.received < 120_000 ? entry.result : undefined;
  }
  const [pending, setPending] = useState<string>();
  function canTest(node: PopulatedNode) {
    return writable && !!agentKey && node.online && !node.expired && node.nodeKey !== agentKey;
  }
  const fetcher = useFetcher<ActionResult>();
  const [source, setSource] = useState<string>();
  const [testedSource, setTestedSource] = useState<string>();
  const [focus, setFocus] = useState<number>();
  const busy = fetcher.state !== "idle";
  // Only associate data with a pair after the router has started its submission.
  const submission = fetcher.formData;
  const submittedKey =
    submission && submission.get("intent") !== "netcheck"
      ? pairKey(
          String(submission.get("node_id") ?? submission.get("target_id")),
          submission.get("source_id")?.toString(),
        )
      : undefined;
  useEffect(() => {
    if (busy) {
      if (submittedKey) setPending(submittedKey);
      return;
    }
    if (!pending || !fetcher.data) return;
    const result = fetcher.data;
    const received = Date.now();
    setResults((old) => ({
      ...Object.fromEntries(Object.entries(old).filter(([, v]) => received - v.received < 120_000)),
      [pending]: { result, received },
    }));
    setNow(Date.now());
    setPending(undefined);
  }, [busy, pending, fetcher.data, submittedKey]);
  const response = !busy && testedSource ? fetcher.data : undefined;
  function changeSource(value: string) {
    setTestedSource(undefined);
    setSource(value);
    setFocus(undefined);
  }
  function run(id: string, remote?: string) {
    if (busy) return;
    const form = new FormData();
    if (id === "probe") {
      changeSource(id);
      setTab(2);
      form.set("intent", "netcheck");
    } else {
      setTab(1);
      setTarget(id);
      setFrom(remote);
      if (remote) {
        form.set("intent", "peerPing");
        form.set("source_id", remote);
        form.set("target_id", id);
      } else {
        form.set("intent", "peerLatency");
        form.set("node_id", id);
      }
    }
    setTestedSource(remote ? undefined : id);
    void fetcher.submit(form, { method: "post", action: "/machines" });
  }
  return {
    tab,
    setTab,
    from,
    setFrom,
    target,
    setTarget,
    now,
    resultFor,
    pairKey,
    pending: submittedKey ?? pending,
    source,
    testedSource,
    focus,
    setFocus,
    busy,
    response,
    changeSource,
    run,
    canTest,
  };
}

export default function DerpPanel({
  traffic,
  nodes,
  agent,
  writable,
  test,
  reportRegions,
  reportsUnavailable,
  peerPing,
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
  const reportsById = new Map(reportRegions?.map((r) => [r.id, r]));
  const regions =
    probe && map?.regions.length
      ? map.regions.map((r) => {
          const report = reportsById.get(r.id);
          return report?.code === r.code ? { ...r, location: report.location } : r;
        })
      : reportRegions?.length
        ? reportRegions
        : map?.regions;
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
  const response = probe && testedSource === selectedSource ? test.response : undefined;
  const error = response?.ok === false ? response.errors.form : undefined;
  const canTestPeer = device && test.canTest(device);
  const timestamp = probe ? map?.testedAt : device?.derpReport?.receivedAt;
  const ready = Boolean(map?.regions.length);
  const sourceName = probe
    ? t("Agent test", "Agent 主动测速")
    : (device?.givenName ?? selectedSource);

  const local = nodes.find((n) => n.nodeKey === agent?.nodeKey);
  const devices: Place[] = nodes.map((n) => ({
    id: n.nodeKey,
    kind: "device",
    name: n.givenName,
    ...mapPoint(
      n.hostInfo?.Location?.Latitude,
      n.hostInfo?.Location?.Longitude,
      n.derpReport?.location,
    ),
  }));
  const relays: Place[] = rows.map((row) => ({
    id: "derp:" + row.id + ":" + (row.region?.code ?? ""),
    kind: "region",
    name: row.region?.name || "DERP " + row.id,
    ...mapPoint(row.region?.latitude, row.region?.longitude, row.region?.location),
    home: row.home,
    description: timing(row.ms),
  }));
  const start = probe ? local?.nodeKey : device?.nodeKey;
  const end = relays[rows.indexOf(selected)]?.id;
  const links: MapLink[] =
    start && end && selected?.ms ? [{ from: start, to: end, type: "sample" }] : [];
  return (
    <section
      className="border-line bg-surface mb-6 min-w-0 overflow-hidden rounded-lg border"
      aria-label={t("Network paths", "网络路径")}
    >
      <div className="border-line flex flex-wrap gap-5 border-b px-4 lg:px-6">
        {[
          t("Traffic paths", "流量路径"),
          t("Active probe", "主动探测"),
          t("DERP latency", "DERP 延迟"),
        ].map((text, i) => (
          <button
            key={text}
            type="button"
            aria-pressed={test.tab === i}
            className="text-muted focus-ring aria-pressed:text-accent aria-pressed:border-accent min-h-11 border-b-2 border-transparent text-sm font-semibold"
            onClick={() => test.setTab(i)}
          >
            {text}
          </button>
        ))}
      </div>
      <div className="grid min-w-0 md:grid-cols-[40%_minmax(0,1fr)]">
        {test.tab === 0 ? (
          <Traffic
            snapshot={traffic}
            test={test}
            writable={writable}
            peerPing={peerPing}
            nodes={nodes}
            devices={devices}
            agentKey={agent?.nodeKey}
            now={test.now}
            regions={reportRegions ?? map?.regions ?? []}
          />
        ) : test.tab === 1 ? (
          <Connections
            {...{ nodes, devices, local, test, writable, peerPing, regions: regions ?? [] }}
          />
        ) : (
          <>
            <Globe
              places={[...devices.filter((d) => d.id === start), ...relays]}
              origin={start}
              focus={end}
              links={links}
              onSelect={(id) => {
                const index = relays.findIndex((p) => p.id === id);
                if (index >= 0) setFocus(rows[index].id);
              }}
            />
            <div className="flex min-w-0 flex-col justify-center gap-3 p-4 lg:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">{t("Relay regions", "中转区域")}</h2>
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
                          {agent && (
                            <option value="probe">{t("Agent test", "Agent 主动测速")}</option>
                          )}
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
                          : t("Test to Agent", "检测本机直连")}
                      </Button>
                    )}
                    {timestamp && (
                      <time
                        dateTime={timestamp}
                        className="text-muted text-xs"
                        suppressHydrationWarning
                      >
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
                          ? t(
                              "Agent unavailable. Check its status.",
                              "Agent 不可用，请检查运行状态。",
                            )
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
                    <div
                      key={selectedSource}
                      className="border-line max-h-56 overflow-y-auto border-y"
                    >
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
                                row === selected
                                  ? "bg-accent size-2.5 shrink-0 rounded-full"
                                  : "bg-accent size-2 shrink-0 rounded-full"
                              }
                            />
                          )}
                          <span className="hidden w-14 shrink-0 truncate font-mono text-xs uppercase sm:inline">
                            {row.region?.code || "#" + row.id}
                          </span>
                          <span className="min-w-0 truncate">
                            {row.region?.name || "DERP " + row.id}
                          </span>
                          {row === embedded && !row.home && (
                            <span className="text-muted shrink-0 text-xs">
                              {t("Embedded", "内置")}
                            </span>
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
                            {row.region?.noMeasure && !row.ms
                              ? t("Excluded", "免测")
                              : timing(row.ms)}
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
          </>
        )}
      </div>
    </section>
  );
}
