import { geoGraticule10, geoPath } from "d3-geo";
import { ChevronLeft, ChevronRight, LocateFixed, MapPin, Minus, Plus, X } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { feature } from "topojson-client";
import atlas from "world-atlas/land-50m.json";

import Button from "~/components/button";
import {
  cameraCenter,
  location,
  parsePin,
  projection,
  radius,
  visiblePoint,
  type Position,
} from "~/utils/derp-globe";
import { useTranslation } from "~/utils/i18n";

// Natural Earth 1:50m land, bundled locally. No device data leaves the browser.
const world = atlas as unknown as Parameters<typeof feature>[0];
const land = feature(world, world.objects.land);
const grid = geoGraticule10();
export interface Place {
  id: string;
  name: string;
  point?: Position;
  estimate?: string;
  kind: "device" | "region";
  home?: boolean;
  description?: string;
}
export interface MapLink {
  from: string;
  to: string;
  type: "direct" | "derp" | "peer" | "sample" | "unknown";
  via?: string;
}
interface Props {
  places: Place[];
  origin?: string;
  focus?: string;
  links: MapLink[];
  onSelect: (id: string) => void;
}

function coordinateLabel([lon, lat]: Position) {
  return (
    Math.abs(lat).toFixed(2) +
    "° " +
    (lat < 0 ? "S" : "N") +
    "  ·  " +
    Math.abs(lon).toFixed(2) +
    "° " +
    (lon < 0 ? "W" : "E")
  );
}

// Keep precise coordinates on this browser. Scope pins to a machine key or region identity.
function usePins() {
  const [pins, setPins] = useState<Record<string, Position>>({});
  const [failed, setFailed] = useState(false);
  const key = "hp.globe.v1";
  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
      const valid: Record<string, Position> = {};
      if (saved && typeof saved === "object")
        for (const [id, point] of Object.entries(saved)) {
          if (Array.isArray(point) && location(point[1], point[0]))
            valid[id] = [point[0], point[1]];
        }
      setPins(valid);
    } catch {
      setFailed(true);
    }
  }, []);
  function save(id: string, point?: Position) {
    const next = { ...pins };
    if (point) next[id] = point;
    else delete next[id];
    setPins(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  return { pins, save, failed };
}

const control =
  "focus-ring hover:bg-surface inline-flex size-11 items-center justify-center rounded-md disabled:opacity-40";
export default function Globe({ places, origin, focus, links, onSelect }: Props) {
  const { t } = useTranslation();
  const { pins, save, failed } = usePins();
  const [edit, setEdit] = useState<string>();
  const [error, setError] = useState(false);
  const [camera, setCamera] = useState<{ key: string; center: Position; zoom: number }>();
  const clip = useId();
  const points = new Map(places.map((p) => [p.id, pins[p.id] ?? p.point]));
  const selected = places.find((p) => p.id === focus);
  const current = places.find((p) => p.id === edit);
  const target = (focus && points.get(focus)) || undefined;
  const source = (origin && points.get(origin)) || undefined;
  const key = JSON.stringify([origin, focus, source, target]);
  const auto = cameraCenter(source, target);
  const { center, zoom } = camera?.key === key ? camera : { center: auto, zoom: 1 };
  const [lon, lat] = center;
  const { view, path, coast, lines } = useMemo(() => {
    const view = projection([lon, lat], zoom);
    const path = geoPath(view).digits(1);
    return { view, path, coast: path(land) ?? "", lines: path(grid) ?? "" };
  }, [lon, lat, zoom]);
  const visible = places
    .flatMap((place) => {
      const point = visiblePoint(view, points.get(place.id));
      return point ? [{ place, point }] : [];
    })
    .sort((a, b) => Number(a.place.id === focus) - Number(b.place.id === focus));
  const labels = visible
    .filter(({ place }) => place.id === focus || place.id === origin)
    .sort((a, b) => a.point[1] - b.point[1]);
  const missing = places.filter((p) => !points.get(p.id));
  function originLabel(p: Place) {
    if (pins[p.id]) return t("Manual", "手动标注");
    if (p.estimate !== undefined)
      return [t("IP estimate", "IP 估算"), p.estimate].filter(Boolean).join(" · ");
    return p.kind === "region" ? t("Region center", "区域中心") : t("Reported", "设备上报");
  }
  const estimated = places.filter((p) => !pins[p.id] && p.estimate !== undefined);
  const label = (p: Place) =>
    [p.name, p.description, points.get(p.id) && coordinateLabel(points.get(p.id)!), originLabel(p)]
      .filter(Boolean)
      .join(" · ");
  const actions = [
    [
      ChevronLeft,
      t("Rotate west", "向西旋转"),
      () => setCamera({ key, center: [lon - 45, lat], zoom }),
      false,
    ],
    [
      ChevronRight,
      t("Rotate east", "向东旋转"),
      () => setCamera({ key, center: [lon + 45, lat], zoom }),
      false,
    ],
    [Minus, t("Zoom out", "缩小"), () => setCamera({ key, center, zoom: zoom / 2 }), zoom === 1],
    [
      Plus,
      t("Zoom in", "放大"),
      () => setCamera({ key, center: zoom === 1 ? (target ?? center) : center, zoom: zoom * 2 }),
      zoom >= 16,
    ],
    [LocateFixed, t("Reset view", "恢复视角"), () => setCamera(undefined), false],
  ] as const;
  return (
    <div className="bg-accent-subtle relative flex min-w-0 flex-col items-center justify-center gap-2 px-3 py-4">
      <div className="text-muted flex w-full flex-wrap items-center justify-between gap-2 px-1 text-xs">
        <span>
          {t("In view", "视野内")} {visible.length} / {places.length}
        </span>
        <button
          type="button"
          className="focus-ring text-accent hover:bg-surface flex min-h-11 items-center gap-1 rounded-md px-2 font-medium"
          disabled={!places.length}
          onClick={() => {
            setEdit(missing[0]?.id ?? focus ?? places[0]?.id);
            setError(false);
          }}
        >
          <MapPin className="size-4" />
          {t("Locations", "标注位置")}
          {missing.length > 0 && " · " + missing.length + t(" missing", " 个待定位")}
        </button>
      </div>
      <svg
        viewBox="0 0 360 312"
        className="block w-full max-w-[420px]"
        aria-label={t("Network geography", "网络节点地理分布")}
      >
        <defs>
          <clipPath id={clip}>
            <circle cx="180" cy="156" r={radius} />
          </clipPath>
        </defs>
        <circle
          cx="180"
          cy="156"
          r={radius + 6}
          stroke="var(--hp-accent)"
          strokeOpacity=".18"
          fill="none"
        />
        <circle
          cx="180"
          cy="156"
          r={radius}
          fill="var(--hp-surface)"
          stroke="var(--hp-accent)"
          strokeOpacity=".5"
        />
        <g clipPath={`url(#${clip})`}>
          <path
            d={coast}
            fill="var(--hp-accent)"
            fillOpacity=".26"
            stroke="var(--hp-accent)"
            strokeOpacity=".6"
            strokeWidth=".55"
          />
          <path d={lines} stroke="var(--hp-accent)" opacity=".18" strokeWidth=".55" fill="none" />
          {links.map((link) => {
            const a = points.get(link.from),
              b = points.get(link.to),
              via = link.via ? points.get(link.via) : undefined;
            if (!a || !b || (link.via && !via)) return null;
            const d = path({ type: "LineString", coordinates: via ? [a, via, b] : [a, b] });
            if (!d) return null;
            const color =
              link.type === "direct"
                ? "var(--hp-ok)"
                : link.type === "sample"
                  ? "var(--hp-accent)"
                  : link.type === "peer"
                    ? "#9333ea"
                    : link.type === "unknown"
                      ? "var(--hp-muted)"
                      : "var(--hp-warn)";
            return (
              <path
                key={[link.from, link.to, link.type, link.via].join("/")}
                d={d}
                stroke={color}
                fill="none"
                strokeWidth={link.to === focus ? 2.6 : 1.6}
                strokeDasharray={link.type === "direct" || link.type === "peer" ? undefined : "5 3"}
              />
            );
          })}
        </g>
        {visible.map(({ place: p, point: [x, y] }) => {
          const active = p.id === focus,
            start = p.id === origin;
          const color = start
            ? "var(--hp-ink)"
            : p.home
              ? "var(--hp-warn)"
              : p.kind === "device"
                ? "var(--hp-ok)"
                : "var(--hp-accent)";
          const r = active || start ? 5 : 3;
          return (
            <g
              key={p.id}
              transform={`translate(${x},${y})`}
              className="group cursor-pointer focus-visible:outline-none"
              tabIndex={0}
              role="button"
              aria-label={label(p)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(p.id);
                }
              }}
              onClick={(event) => {
                // Touch circles overlap in dense regions. Pick the closest real coordinate.
                const matrix = event.currentTarget.ownerSVGElement?.getScreenCTM();
                if (!matrix || !event.detail) {
                  onSelect(p.id);
                  return;
                }
                const cursor = new DOMPoint(event.clientX, event.clientY).matrixTransform(
                  matrix.inverse(),
                );
                let best = p,
                  distance = Infinity;
                for (const { place, point } of visible) {
                  const delta = Math.hypot(point[0] - cursor.x, point[1] - cursor.y);
                  if (delta < distance) {
                    best = place;
                    distance = delta;
                  }
                }
                onSelect(best.id);
              }}
            >
              <title>{label(p)}</title>
              <circle r={19} fill="transparent" />
              <circle
                r={r + 4}
                fill="none"
                stroke={color}
                opacity={active ? 1 : 0}
                className="group-hover:opacity-100 group-focus-visible:opacity-100"
                strokeWidth="1.5"
              />
              {p.kind === "device" ? (
                <rect
                  x={-r}
                  y={-r}
                  width={r * 2}
                  height={r * 2}
                  rx="1.5"
                  stroke="var(--hp-surface)"
                  strokeWidth="1.2"
                  fill={color}
                />
              ) : (
                <circle r={r} fill={color} stroke="var(--hp-surface)" strokeWidth="1.2" />
              )}
            </g>
          );
        })}
        {labels.map(({ place, point: [x, y] }, index) => {
          const text =
            Array.from(place.name).length > 14
              ? Array.from(place.name).slice(0, 13).join("") + "…"
              : place.name;
          const above = index === 0 && y > 30;
          const labelY = above ? y - 14 : y + 23;
          const edgePair =
            labels.length === 2 && (labels[0].point[1] <= 30 || labels[1].point[1] > 284);
          return (
            <text
              key={place.id}
              x={Math.min(260, Math.max(100, x))}
              y={
                edgePair && index === 1
                  ? Math.min(304, Math.max(labels[0].point[1] + 42, labelY))
                  : Math.min(284, labelY)
              }
              textAnchor="middle"
              fill="var(--hp-fg)"
              stroke="var(--hp-surface)"
              strokeWidth="4"
              paintOrder="stroke"
              fontSize="12"
              fontWeight="600"
              pointerEvents="none"
            >
              {text}
            </text>
          );
        })}
      </svg>
      <div className="text-fg flex gap-1">
        {actions.map(([Icon, title, fn, disabled]) => (
          <button
            className={control}
            key={title}
            type="button"
            title={title}
            aria-label={title}
            onClick={fn}
            disabled={disabled}
          >
            <Icon className="size-4" />
          </button>
        ))}
      </div>
      {selected && (
        <div className="w-full text-center text-xs" aria-live="polite">
          <p className="truncate font-medium">
            {selected.name} {selected.description}
          </p>
          <p className="text-muted mt-1 tabular-nums">
            {target
              ? coordinateLabel(target) + " · " + originLabel(selected)
              : t("No coordinates · not mapped", "暂无坐标，未在球面标点")}
          </p>
        </div>
      )}
      {estimated.length > 0 && (
        <div className="text-muted max-w-full text-center text-xs leading-relaxed">
          {estimated
            .filter((p) => p.id === origin && p.id !== focus)
            .map((p) => (
              <p className="wrap-anywhere" key={p.id}>
                {p.name} · {originLabel(p)}
              </p>
            ))}
          {t("IP estimates reflect network exits.", "IP 估算仅代表网络出口附近区域。")}{" "}
          <a
            className="text-accent underline underline-offset-2"
            rel="noopener noreferrer"
            target="_blank"
            href="https://db-ip.com/"
          >
            IP Geolocation by DB-IP
          </a>
        </div>
      )}
      {failed && (
        <p role="alert" className="text-bad text-xs">
          {t("Browser storage unavailable", "无法在此浏览器保存标注")}
        </p>
      )}
      {current && (
        <form
          key={current.id}
          className="bg-raised border-line shadow-overlay absolute inset-x-3 top-3 z-10 grid gap-3 rounded-lg border p-4 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const point = parsePin(String(form.get("lat") ?? ""), String(form.get("lon") ?? ""));
            if (!point) {
              setError(true);
              return;
            }
            save(current.id, point);
            setEdit(undefined);
            onSelect(current.id);
          }}
        >
          <div className="flex items-center justify-between">
            <strong>{t("Mark location", "标注位置")}</strong>
            <button
              type="button"
              className={control}
              aria-label={t("Close", "关闭")}
              onClick={() => setEdit(undefined)}
            >
              <X className="size-4" />
            </button>
          </div>
          <select
            className="bg-surface border-line-strong w-full min-w-0 rounded-md border p-2"
            value={current.id}
            aria-label={t("Place", "节点或区域")}
            onChange={(e) => {
              setEdit(e.target.value);
              setError(false);
            }}
          >
            {places.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {points.get(p.id) ? originLabel(p) : t("Missing", "待定位")}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-2">
            {(["lat", "lon"] as const).map((field, i) => (
              <label key={field}>
                {i ? t("Longitude", "经度") : t("Latitude", "纬度")}
                <input
                  className="bg-surface border-line-strong mt-1 w-full rounded-md border p-2"
                  name={field}
                  type="number"
                  step="any"
                  required
                  min={i ? -180 : -90}
                  max={i ? 180 : 90}
                  defaultValue={points.get(current.id)?.[1 - i]}
                />
              </label>
            ))}
          </div>
          <p className="text-muted text-xs leading-relaxed">
            {t(
              "Use WGS84 decimal degrees. South and west are negative. Saved only in this browser.",
              "使用 WGS84 十进制度，南纬、西经填负数。仅保存到此浏览器。",
            )}
          </p>
          {error && (
            <span role="alert">{t("Invalid or missing coordinates", "坐标无效或缺失")}</span>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {pins[current.id] && (
              <Button
                type="button"
                onClick={() => {
                  save(current.id);
                  setEdit(undefined);
                }}
              >
                {t("Clear pin", "清除标注")}
              </Button>
            )}
            <Button type="submit" variant="primary">
              {t("Save", "保存位置")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
