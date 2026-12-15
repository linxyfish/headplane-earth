import { geoDistance, geoInterpolate, geoOrthographic } from "d3-geo";

import { coordinates, type MapLocation } from "./derp";

// GeoJSON and D3 both use [longitude, latitude]. Convert once at the boundary.
export type Position = [number, number];
export function location(lat?: number, lon?: number): Position | undefined {
  const point = coordinates(lat, lon);
  if (point) return [point.lon, point.lat];
}
// The browser's manual pin is applied last in Globe, above all automatic data.
export function mapPoint(
  lat?: number,
  lon?: number,
  report?: MapLocation,
): { point?: Position; estimate?: string } {
  const supplied = location(lat, lon);
  if (supplied) return { point: supplied };
  const point = location(report?.latitude, report?.longitude);
  if (!point || report?.source !== "ip") return { point };
  return { point, estimate: [report.city, report.country].filter(Boolean).join(", ") };
}

export function parsePin(lat: string, lon: string) {
  if (!lat.trim() || !lon.trim()) return;
  return location(Number(lat), Number(lon));
}
export const radius = 143;
export function projection(center: Position, zoom = 1) {
  return geoOrthographic()
    .translate([180, 156])
    .rotate([-center[0], -center[1]])
    .scale(radius * zoom)
    .precision(0.35)
    .clipAngle(90);
}
export function cameraCenter(a?: Position, b?: Position): Position {
  if (a && b && geoDistance(a, b) < Math.PI - 1e-6) return geoInterpolate(a, b)(0.5);
  return b ?? a ?? [115, 28];
}
export function visiblePoint(view: ReturnType<typeof projection>, loc?: Position) {
  if (!loc) return;
  const [x, y] = view.translate();
  // A projection invoked as a function bypasses D3's normal hemisphere clipping.
  if (geoDistance(view.invert!([x, y])!, loc) > Math.PI / 2) return;
  const point = view(loc);
  if (point && Math.hypot(point[0] - x, point[1] - y) <= radius + 1e-6) return point;
}

export function recent(time: string | undefined, now: number) {
  const age = now - Date.parse(time ?? "");
  return age >= -5000 && age < 120_000;
}
