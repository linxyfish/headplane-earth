import { Popover } from "@base-ui/react/popover";
import { Star } from "lucide-react";
import { useMemo, type ReactNode } from "react";

import land from "~/assets/land.json";
import { type coordinates, type RegionSample, timing } from "~/utils/derp";
import { globeMarkers, position, projection, radius } from "~/utils/derp-globe";
import { useTranslation } from "~/utils/i18n";

// Natural Earth 1:110m land, stored as horizontal runs at two-degree intervals.
function drawEarth(project: ReturnType<typeof projection>) {
  let dots = "",
    grid = "";
  for (const [lat, ...runs] of land) {
    for (let i = 0; i < runs.length; i += 2) {
      for (let lon = runs[i]; lon <= runs[i + 1]; lon += 2) {
        const p = project(lat, lon);
        if (p) dots += "M" + p.x + " " + p.y + "h.1";
      }
    }
  }
  function line(point: (i: number) => ReturnType<typeof project>) {
    let move = true;
    for (let i = -180; i <= 180; i += 3) {
      const p = point(i);
      if (p) grid += (move ? "M" : "L") + p.x + " " + p.y;
      move = !p;
    }
  }
  for (let lat = -60; lat <= 60; lat += 30) line((lon) => project(lat, lon));
  for (let lon = -180; lon < 180; lon += 30)
    line((lat) => (Math.abs(lat) <= 90 ? project(lat, lon) : undefined));
  return { dots, grid };
}

function Marker({
  point,
  label,
  active,
  home,
  children,
}: {
  point: { x: number; y: number; schematic: boolean };
  label: string;
  active: boolean;
  home?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Popover.Root>
      <Popover.Trigger
        openOnHover
        delay={0}
        closeDelay={100}
        aria-label={label}
        className="group focus-ring absolute flex size-6 -translate-1/2 cursor-pointer items-center justify-center rounded-full hover:z-10 focus-visible:z-10"
        style={{ left: point.x / 4 + "%", top: point.y / 3 + "%" }}
      >
        {home ? (
          <Star
            aria-hidden
            className="text-warn bg-warn-subtle size-5 rounded-full fill-current p-0.5 ring-2 ring-current"
          />
        ) : (
          <span
            className={
              active
                ? "border-surface size-4 rounded-full border-2 bg-current ring-4 ring-current/25 group-hover:ring-current/50"
                : "border-surface size-3 rounded-full border-2 bg-current ring-1 ring-current/60 group-hover:ring-4"
            }
          />
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" sideOffset={4} collisionPadding={8} className="z-50">
          <Popover.Popup
            aria-label={label}
            className="bg-raised text-fg border-overlay shadow-overlay w-60 max-w-[calc(100vw-1rem)] rounded-lg p-3 text-sm outline-hidden"
          >
            {children}
            {point.schematic && (
              <p className="text-muted mt-2 text-xs">{t("Schematic position", "示意位置")}</p>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

export default function Globe({
  rows,
  selected,
  embedded,
  agentTest,
  source,
  sourceName,
}: {
  rows: RegionSample[];
  selected?: RegionSample;
  embedded?: RegionSample;
  agentTest?: { ms: number; location?: ReturnType<typeof coordinates> };
  source?: ReturnType<typeof coordinates>;
  sourceName: string;
}) {
  const { t } = useTranslation();
  const target = position(selected);
  const center = (target?.lon ?? 120) - 20;
  const tilt = (target?.lat ?? 30) * 0.65;
  const project = useMemo(() => projection(center, tilt), [center, tilt]);
  const { dots, grid } = useMemo(() => drawEarth(project), [project]);
  const { source: start, relays, agentPoint } = globeMarkers(project, rows, source, agentTest);
  const highlight = agentPoint ?? relays.find(({ row }) => row === embedded);
  const home = relays.find((point) => point.row.home);
  const comparison = relays.find(
    (point) => point.row === selected && point !== highlight && point !== home,
  );
  const paths = [
    { end: comparison, ms: selected?.ms },
    { end: highlight, ms: agentTest?.ms ?? embedded?.ms },
    { end: home !== highlight ? home : undefined, ms: home?.row.ms },
  ];
  const showSource = rows.length > 0 || !!agentPoint;
  const relayLabel = t("Relay", "中转节点");
  const testLabel = t("Test source", "测速节点");
  const name = (row: RegionSample) => {
    const region = row.region?.name || "DERP " + row.id;
    return (
      region +
      (row === embedded ? t(" (embedded)", "（内置）") : "") +
      (row.home ? t(" · Home DERP", " · 首选 DERP") : "")
    );
  };
  const latency = (row: RegionSample) =>
    row.ms !== undefined
      ? timing(row.ms)
      : row.region?.noMeasure
        ? t("Excluded", "免测")
        : t("No sample", "暂无数据");
  return (
    <div className="bg-accent-subtle flex min-h-48 flex-col items-center justify-center py-3">
      <div className="relative w-full max-w-[430px]">
        <svg
          className="block w-full"
          viewBox="0 0 400 300"
          role="img"
          aria-label={t("DERP regions on the globe", "DERP 区域分布地球仪")}
        >
          <circle
            cx="200"
            cy="145"
            r="132"
            stroke="var(--hp-accent)"
            strokeOpacity=".14"
            fill="none"
          />
          <circle
            cx="200"
            cy="145"
            r={radius}
            fill="var(--hp-surface)"
            stroke="var(--hp-accent)"
            strokeOpacity=".32"
          />
          <path d={grid} stroke="var(--hp-accent)" opacity=".14" strokeWidth=".7" fill="none" />
          <path
            d={dots}
            stroke="var(--hp-accent)"
            strokeWidth="2.5"
            strokeLinecap="round"
            opacity=".52"
          />
          {paths.map(
            ({ end, ms }) =>
              end && (
                <path
                  key={end === highlight ? "highlight" : end === home ? "home" : "comparison"}
                  d={`M${start.x} ${start.y} Q${(start.x + end.x) / 2} ${Math.max(0, Math.min(start.y, end.y) - 82)} ${end.x} ${end.y}`}
                  stroke={
                    end === highlight
                      ? "var(--hp-probe)"
                      : end === home
                        ? "var(--hp-warn)"
                        : "var(--hp-ok)"
                  }
                  strokeWidth={end === highlight ? 3 : 2}
                  strokeLinecap="round"
                  fill="none"
                  strokeDasharray={
                    start.schematic || end.schematic || ms === undefined ? "5 4" : undefined
                  }
                />
              ),
          )}
        </svg>
        {showSource && (
          <div className="text-(--hp-probe)">
            <Marker point={start} active label={testLabel + " · " + sourceName}>
              <p className="mb-2 font-semibold wrap-anywhere">{sourceName}</p>
              {agentTest && <p className="mb-2">Agent · {timing(agentTest.ms)}</p>}
              <ul className="max-h-[min(40vh,16rem)] space-y-1.5 overflow-y-auto overscroll-contain tabular-nums">
                {rows.map((row) => (
                  <li key={row.id} className="flex justify-between gap-3">
                    <span className="wrap-anywhere">{name(row)}</span>
                    <strong className="shrink-0">{latency(row)}</strong>
                  </li>
                ))}
              </ul>
            </Marker>
          </div>
        )}
        {agentPoint && agentTest && (
          <div className="text-accent">
            <Marker point={agentPoint} active label={"Agent · " + timing(agentTest.ms)}>
              <p className="text-muted mb-1 text-xs wrap-anywhere">{sourceName} ↔ Agent</p>
              <strong className="text-lg tabular-nums">{timing(agentTest.ms)}</strong>
            </Marker>
          </div>
        )}
        <div className="text-ok">
          {relays.map((point) => {
            const { row } = point;
            return (
              <Marker
                key={row.id}
                point={point}
                home={row.home}
                active={row === selected || point === highlight}
                label={[relayLabel, name(row), latency(row)].join(" · ")}
              >
                <p className="text-muted mb-1 text-xs wrap-anywhere">
                  {sourceName} → {name(row)}
                </p>
                <strong className="text-lg tabular-nums">{latency(row)}</strong>
                {row.v4 !== undefined && <p>IPv4 {timing(row.v4)}</p>}
                {row.v6 !== undefined && <p>IPv6 {timing(row.v6)}</p>}
              </Marker>
            );
          })}
        </div>
      </div>
      {(embedded || agentTest) && (
        <div
          className="mb-2 flex flex-wrap items-center justify-center gap-2 px-2 text-sm"
          aria-live="polite"
        >
          <span className="h-0.5 w-5 rounded-full bg-(--hp-probe)" />
          <span>{agentTest ? "Agent" : t("Headscale DERP", "Headscale 内置 DERP")}</span>
          <strong className="tabular-nums">
            {agentTest ? timing(agentTest.ms) : latency(embedded!)}
          </strong>
        </div>
      )}
      {showSource && (
        <div className="text-muted flex flex-wrap items-center justify-center gap-x-4 gap-y-1 px-2 text-xs">
          {home && (
            <span className="text-fg flex items-center gap-1.5 font-medium">
              <Star className="text-warn size-3.5 fill-current" aria-hidden />
              {t("Home DERP", "首选 DERP")} · {home.row.region?.code.toUpperCase() || home.row.id}
            </span>
          )}
          {agentTest && (
            <span className="flex items-center gap-1.5">
              <span className="bg-accent size-2.5 rounded-full" />
              Agent
            </span>
          )}
          <span className="flex items-center gap-1.5">
            <span className="bg-ok size-2.5 rounded-full" />
            {relayLabel}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-(--hp-probe)" />
            {testLabel}
          </span>
          {(start.schematic || agentPoint?.schematic || relays.some((p) => p.schematic)) && (
            <span>{t("Includes schematic positions", "含示意位置")}</span>
          )}
        </div>
      )}
    </div>
  );
}
