import { Activity, ArrowRight, Check } from "lucide-react";
import { useState } from "react";
import { useFetcher } from "react-router";

import Button from "~/components/button";
import Link from "~/components/link";
import { coordinates, regionSamples, timing, type DerpSnapshot } from "~/utils/derp";
import type { ActionResult } from "~/utils/form";
import { useTranslation } from "~/utils/i18n";
import type { PopulatedNode } from "~/utils/node-info";
import { formatTimeDelta } from "~/utils/time";

import Globe from "./globe";

interface Props {
  nodes: PopulatedNode[];
  agent?: { derp?: DerpSnapshot; nodeKey?: string };
  writable: boolean;
}

export default function DerpPanel({ nodes, agent, writable }: Props) {
  const { t, locale } = useTranslation();
  const fetcher = useFetcher<ActionResult>();
  const [source, setSource] = useState<string>();
  const [focus, setFocus] = useState<number>();
  const map = agent?.derp;
  const first =
    nodes.find((n) => n.online && n.hostInfo?.NetInfo?.DERPLatency) ??
    nodes.find(
      (n) => n.hostInfo?.HomeDERP || n.hostInfo?.RelayCode || n.hostInfo?.NetInfo?.PreferredDERP,
    );
  const selectedSource =
    (source === "probe" || nodes.some((node) => node.id === source) ? source : undefined) ??
    (map?.testedAt ? "probe" : (first?.id ?? "probe"));
  const probe = selectedSource === "probe";
  const device = nodes.find((n) => n.id === selectedSource);
  const info = device?.hostInfo;
  const rows = regionSamples(map?.regions ?? [], info, probe ? (map?.latency ?? {}) : undefined);
  const selected = rows.find((row) => row.id === focus) ?? rows.find((row) => row.home) ?? rows[0];
  const measured = rows.filter((row) => row.ms !== undefined);
  const location = probe
    ? nodes.find((n) => n.nodeKey === agent?.nodeKey)?.hostInfo?.Location
    : info?.Location;
  const busy = fetcher.state !== "idle";
  const error = !busy && fetcher.data?.ok === false ? fetcher.data.errors.form : undefined;
  const timestamp = probe ? map?.testedAt : undefined;
  const path = device?.online && !device.expired && info?.AgentPath;
  const connection =
    path === "direct"
      ? t("Direct to Agent", "与 Agent 直连")
      : path === "peer"
        ? t("Peer relay to Agent", "与 Agent 通过对等节点中继")
        : path === "derp"
          ? t("DERP to Agent", "与 Agent 通过 DERP 中继")
          : undefined;
  const ready = Boolean(map?.regions.length);
  const sourceName = probe
    ? t("Agent test", "Agent 主动测速")
    : (device?.givenName ?? selectedSource);
  const changeSource = (value: string) => {
    setSource(value);
    setFocus(undefined);
  };
  return (
    <section
      className="border-line bg-surface mb-6 grid min-w-0 overflow-hidden rounded-lg border md:grid-cols-[38%_minmax(0,1fr)]"
      aria-label={t("DERP latency", "DERP 延迟")}
    >
      <Globe
        sourceName={sourceName}
        rows={rows}
        selected={selected}
        source={coordinates(location?.Latitude, location?.Longitude)}
      />
      <div className="flex min-w-0 flex-col justify-center gap-3 p-4 lg:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{t("DERP latency", "DERP 中继延迟")}</h2>
          {ready && writable && (
            <fetcher.Form method="post" action="/machines" onSubmit={() => changeSource("probe")}>
              <Button
                type="submit"
                name="intent"
                value="netcheck"
                variant="primary"
                pending={busy}
                disabled={busy}
              >
                <Activity className="size-4" />
                {busy ? t("Testing…", "测速中…") : t("Test from Agent", "从 Agent 测速")}
              </Button>
            </fetcher.Form>
          )}
        </div>
        {!agent ? (
          <p className="text-muted text-sm">
            {t(
              "Enable the Headplane Agent to see machine reports and test relay latency.",
              "启用 Headplane Agent 后，即可查看设备上报的延迟并对中继区域测速。",
            )}{" "}
            <Link styled to="/settings/agent">
              {t("Agent settings", "Agent 设置")}
            </Link>
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label htmlFor="derp-source" className="text-muted">
                {t("Source", "数据来源")}
              </label>
              <select
                id="derp-source"
                className="border-line-strong bg-surface focus-ring max-w-full min-w-0 rounded-md border px-2 py-1.5"
                value={selectedSource}
                onChange={(e) => changeSource(e.target.value)}
              >
                <option value="probe">{t("Agent test", "Agent 主动测速")}</option>
                {nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.givenName} ·{" "}
                    {n.online && !n.expired ? t("Reported", "设备上报") : t("Offline", "离线")}
                  </option>
                ))}
              </select>
              {timestamp && (
                <span className="text-muted text-xs" suppressHydrationWarning>
                  {t("Tested ", "测速于 ")}
                  {formatTimeDelta(new Date(timestamp), locale)}
                </span>
              )}
            </div>
            {error && probe && (
              <p role="alert" className="text-bad text-sm">
                {error === "Agent busy"
                  ? t("Agent busy. Retry in 10 seconds.", "Agent 正忙，请在 10 秒后重试。")
                  : error === "Agent unavailable"
                    ? t("Agent unavailable. Check its status.", "Agent 不可用，请检查运行状态。")
                    : t(
                        "No response. Check relay connectivity.",
                        "本次测速无响应，请检查中继连通性。",
                      )}
              </p>
            )}
            {!ready && (
              <p className="text-muted text-sm">
                {t(
                  "No DERP map yet. Check the Agent version and sync status.",
                  "尚未获取 DERP 地图，请检查 Agent 版本和同步状态。",
                )}
              </p>
            )}
            {connection && (
              <p className="text-muted text-xs">
                {t("Last observed", "最近观测")} · {connection}
              </p>
            )}
            {selected && (
              <div className="flex flex-wrap items-center gap-2 text-sm" aria-live="polite">
                <span className="max-w-48 truncate font-medium">{sourceName}</span>
                <ArrowRight className="text-muted size-4" />
                {selected.home && <span className="text-accent text-xs">{t("Home", "首选")}</span>}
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
              <div className="border-line max-h-36 overflow-y-auto border-y">
                {rows.map((row, index) => (
                  <button
                    type="button"
                    key={row.id}
                    onClick={() => setFocus(row.id)}
                    aria-pressed={row === selected}
                    className="hover:bg-hover aria-pressed:bg-accent-subtle focus-ring flex min-h-11 w-full items-center gap-2 rounded-sm px-2 text-left text-sm tabular-nums"
                  >
                    <span className="bg-ok size-2 shrink-0 rounded-full" />
                    <span className="w-12 shrink-0 truncate font-mono text-xs uppercase">
                      {row.region?.code || "#" + row.id}
                    </span>
                    <span className="min-w-0 truncate">{row.region?.name || "DERP " + row.id}</span>
                    {row.home && (
                      <span className="text-accent shrink-0 text-xs">{t("Home", "首选")}</span>
                    )}
                    {index === 0 && row.ms !== undefined && (
                      <span className="text-ok shrink-0 text-xs">{t("Fastest", "最快")}</span>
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
