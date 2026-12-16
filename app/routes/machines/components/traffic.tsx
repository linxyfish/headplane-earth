import { ArrowRight, ArrowLeftRight, Radio } from "lucide-react";
import { useEffect, useState } from "react";

import Button from "~/components/button";
import { timing, type DerpRegion } from "~/utils/derp";
import { recent, mapPoint } from "~/utils/derp-globe";
import { useTranslation } from "~/utils/i18n";
import { activeTraffic, type TrafficSnapshot, type TrafficRow } from "~/utils/traffic";

import type { useLatencyTest } from "./derp-panel";
import Globe, { type MapLink, type Place } from "./globe";

type Device = { nodeKey: string; givenName: string };
interface Props {
  snapshot: TrafficSnapshot;
  nodes: Device[];
  regions: DerpRegion[];
  agentKey?: string;
}
function formatBytes(n: number) {
  if (!n) return "0 B";
  const i = Math.min(4, Math.floor(Math.log2(n) / 10));
  return (n / 1024 ** i).toFixed(i === 0 ? 0 : 1) + " " + ["B", "KiB", "MiB", "GiB", "TiB"][i];
}
function regionOf(row: TrafficRow, regions: DerpRegion[]) {
  if (row.path !== "derp") return;
  return regions.find((r) => (row.regionId ? r.id === row.regionId : r.code === row.relayCode));
}
function rowID(r: TrafficRow) {
  return [r.sourceKey, r.targetKey, r.regionId ?? "sample"].join("/");
}
function TrafficList({
  rows,
  nodes,
  regions,
  agentKey,
  focus,
  select,
  test,
}: {
  test?: ReturnType<typeof useLatencyTest>;
  rows: TrafficRow[];
  focus?: string;
  select?: (id: string) => void;
} & Omit<Props, "snapshot">) {
  const { t, locale } = useTranslation();
  const names = new Map(nodes.map((n) => [n.nodeKey, n.givenName]));
  return (
    <div className="border-line max-h-80 overflow-y-auto border-y">
      {!rows.length && (
        <p className="text-muted py-6 text-center text-sm">
          {t("No recent traffic observed. Path unknown.", "暂无近期流量观测，路径未知。")}
        </p>
      )}
      {rows.map((r) => {
        const verified = !!r.regionId;
        const probe = test?.resultFor(r.sourceKey + "/" + r.targetKey);
        const rtt =
          probe?.ok &&
          probe.data &&
          recent(probe.data.measuredAt, test?.now ?? 0) &&
          Number(probe.data.ms) > 0
            ? timing(Number(probe.data.ms))
            : undefined;
        const region = regionOf(r, regions);
        const name = region?.name || r.relayCode || r.regionId;
        const label =
          r.path === "derp"
            ? ["DERP", name].filter(Boolean).join(" · ")
            : r.path === "direct"
              ? t("Direct UDP", "UDP 直连")
              : r.path === "peer"
                ? t("Peer relay", "节点中继")
                : t("Unknown", "路径未知");
        const color =
          r.path === "direct"
            ? "text-green-800 dark:text-green-300"
            : r.path === "derp"
              ? "text-amber-800 dark:text-amber-300"
              : r.path === "peer"
                ? "text-purple-800 dark:text-purple-300"
                : "text-muted";
        const Icon = verified ? ArrowRight : ArrowLeftRight;
        const source = verified
          ? t("DERP forwarded · 60 s", "中继转发 · 60 秒")
          : r.sourceKey === agentKey
            ? t("Agent sample", "Agent 采样")
            : t("Client sample", "客户端采样");
        const info = (
          <>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="flex flex-wrap items-center gap-x-2 font-medium [overflow-wrap:anywhere]">
                <span>{names.get(r.sourceKey)}</span>
                <Icon
                  className="text-muted size-4 shrink-0"
                  aria-label={verified ? t("to", "到") : t("and", "与")}
                />
                <span>{names.get(r.targetKey)}</span>
              </span>
              <span className="text-muted text-xs">
                {source} · {formatBytes(r.bytes)}
                {rtt && " · " + t("Probe RTT ", "探测延迟 ") + rtt}
              </span>
            </span>
            <span className="flex max-w-[48%] flex-col gap-1 text-right [overflow-wrap:anywhere]">
              <span className={"font-semibold " + color}>{label}</span>
              <time className="text-muted text-xs tabular-nums" dateTime={r.observedAt}>
                {new Date(r.observedAt).toLocaleTimeString(locale, { hour12: false })}
              </time>
            </span>
          </>
        );
        const id = rowID(r);
        const style =
          "border-line flex w-full items-center justify-between gap-3 border-b px-3 py-3 text-left text-sm last:border-0";
        return select ? (
          <button
            type="button"
            key={id}
            aria-pressed={focus === id}
            className={style + " focus-ring hover:bg-accent-subtle aria-pressed:bg-accent-subtle"}
            onClick={() => select(id)}
          >
            {info}
          </button>
        ) : (
          <div key={id} className={style}>
            {info}
          </div>
        );
      })}
    </div>
  );
}
function Coverage({ snapshot: s }: { snapshot: TrafficSnapshot }) {
  const { t } = useTranslation();
  return (
    <div className="text-muted space-y-1 text-xs leading-relaxed">
      <p>
        {[
          s.embedded
            ? t("Embedded DERP enabled", "已接入内置 DERP")
            : t("No embedded DERP data", "未接入内置 DERP"),
          s.agent ? t("Agent connected", "Agent 已连接") : t("Agent unavailable", "Agent 未接入"),
          s.listening
            ? t("Client reports enabled", "可接收客户端上报")
            : t("Client receiver unavailable", "客户端上报未启用"),
        ].join(" · ")}
      </p>
      <p>
        {t(
          "Arrows show forwarded bytes. Two-way samples show the latest change in both counters and the path at sample time. Do not add them together.",
          "单箭头表示实际转发量。双箭头表示最近一次收发增量和采样时的路径，两类数据可能重叠。",
        )}
      </p>
    </div>
  );
}
export function DeviceTraffic(props: Props) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="min-w-0 space-y-3">
      <TrafficList {...props} rows={activeTraffic(props.snapshot, now)} />
      <Coverage snapshot={props.snapshot} />
    </div>
  );
}
export default function Traffic({
  devices,
  now,
  test,
  writable,
  peerPing,
  ...props
}: Omit<Props, "nodes"> & {
  nodes: (Device & { id: string })[];
  devices: Place[];
  now: number;
  test: ReturnType<typeof useLatencyTest>;
  writable: boolean;
  peerPing: boolean;
}) {
  const { t } = useTranslation();
  const { snapshot, nodes, regions } = props;
  const [filter, setFilter] = useState("");
  const [choice, setChoice] = useState("");
  const rows = activeTraffic(snapshot, now).filter(
    (r) => !filter || r.sourceKey === filter || r.targetKey === filter,
  );
  const selected = rows.find((r) => rowID(r) === choice) ?? rows[0];
  const source = nodes.find((n) => n.nodeKey === selected?.sourceKey);
  const target = nodes.find((n) => n.nodeKey === selected?.targetKey);
  const local = source?.nodeKey === props.agentKey;
  const relays = new Map<string, Place>();
  const links: MapLink[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const region = regionOf(r, regions);
    const via = region ? "derp:" + region.id + ":" + region.code : undefined;
    if (region && via)
      relays.set(via, {
        id: via,
        name: region.name || region.code,
        kind: "region",
        ...mapPoint(region.latitude, region.longitude, region.location),
      });
    const key = [r.sourceKey, r.targetKey].sort().join("/") + "/" + r.path + "/" + via;
    if (!seen.has(key)) {
      seen.add(key);
      links.push({ from: r.sourceKey, to: r.targetKey, type: r.path, via });
    }
  }
  const total = rows.reduce((n, r) => n + (r.regionId ? r.bytes : 0), 0);
  return (
    <>
      <Globe
        places={[...devices, ...relays.values()]}
        origin={selected?.sourceKey ?? filter}
        focus={selected?.targetKey}
        links={links}
        onSelect={(id) => {
          if (nodes.some((n) => n.nodeKey === id)) {
            setFilter(id);
            setChoice("");
          }
        }}
      />
      <div className="flex min-w-0 flex-col justify-center gap-4 p-4 lg:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Radio className="text-accent size-5" />
            {t("Last 60 seconds", "最近 60 秒")}
          </h2>
          <select
            aria-label={t("Filter by machine", "按设备筛选")}
            className="text-fg border-line-strong bg-surface focus-ring h-11 max-w-full min-w-0 rounded-md border px-3 text-sm"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setChoice("");
            }}
          >
            <option value="">{t("All machines", "全部设备")}</option>
            {nodes.map((n) => (
              <option key={n.nodeKey} value={n.nodeKey}>
                {n.givenName}
              </option>
            ))}
          </select>
        </div>
        {snapshot.embedded && (
          <p className="text-muted text-sm">
            {t("Embedded DERP forwarded", "内置 DERP 转发量")}{" "}
            <strong className="text-fg tabular-nums">{formatBytes(total)}</strong>
          </p>
        )}
        <TrafficList
          {...props}
          rows={rows}
          focus={selected && rowID(selected)}
          test={test}
          select={setChoice}
        />
        {source && target && writable && (local || peerPing) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="text-muted min-w-0 [overflow-wrap:anywhere]">
              {source.givenName} → {target.givenName}
            </span>
            <Button
              className="min-h-11"
              type="button"
              disabled={test.busy}
              onClick={() => test.run(target.id, local ? undefined : source.id)}
            >
              {t("Probe selected pair", "探测所选连接")}
            </Button>
          </div>
        )}
        <Coverage snapshot={snapshot} />
        <p className="text-muted text-xs leading-relaxed">
          {t(
            "For paths between other devices, run hp-paths on one endpoint. Use the probe tab for a separate latency test.",
            "要查看其他设备间的直连，在任意一端运行 hp-paths。测延迟请切换到「主动探测」。",
          )}
        </p>
      </div>
    </>
  );
}
