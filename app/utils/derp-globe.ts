import { coordinates, type RegionSample } from "./derp";

const rad = Math.PI / 180;
export const radius = 124;
// Orthographic projection. The selected region is always on the visible hemisphere.
export function projection(center: number, tilt: number) {
  const cos = Math.cos(tilt * rad),
    sin = Math.sin(tilt * rad);
  return (latitude: number, longitude: number) => {
    const lat = latitude * rad,
      lon = (longitude - center) * rad;
    const z = Math.cos(lat) * Math.cos(lon);
    if (sin * Math.sin(lat) + cos * z < 0) return;
    return {
      x: Math.round(200 + radius * Math.cos(lat) * Math.sin(lon)),
      y: Math.round(145 - radius * (cos * Math.sin(lat) - sin * z)),
    };
  };
}

export function position(row?: RegionSample) {
  return coordinates(row?.region?.latitude, row?.region?.longitude);
}

interface Point {
  x: number;
  y: number;
}

export function globeMarkers(
  project: ReturnType<typeof projection>,
  rows: RegionSample[],
  location?: ReturnType<typeof coordinates>,
  agent?: { location?: ReturnType<typeof coordinates> },
) {
  // Reserve visible coordinates first. Separate nearby targets so each stays hoverable.
  const occupied: Point[] = [];
  const available = ({ x, y }: Point) =>
    occupied.every((other) => Math.hypot(other.x - x, other.y - y) >= 24);
  function nearestSlot(point: Point) {
    if (available(point)) return point;
    // Search concentric rings up to the globe's diameter.
    for (let ring = 1; ring <= 10; ring++) {
      for (let i = 0; i < ring * 6; i++) {
        const angle = (i * Math.PI) / (3 * ring);
        const x = point.x + Math.cos(angle) * ring * 26;
        const y = point.y + Math.sin(angle) * ring * 26;
        if (Math.hypot(x - 200, y - 145) <= radius && available({ x, y })) return { x, y };
      }
    }
    return point;
  }
  function place(point: Point, schematic: boolean) {
    const slot = nearestSlot(point);
    occupied.push(slot);
    return { ...slot, schematic: schematic || slot !== point };
  }

  const projected = rows.map((row) => {
    const loc = position(row);
    const point = loc && project(loc.lat, loc.lon);
    return point && place(point, false);
  });
  const origin = location && project(location.lat, location.lon);
  const source = place(origin ?? { x: 130, y: 185 }, !origin);
  // No coordinates or on the far side. These are display slots, never geographic data.
  const count = projected.filter((point) => !point).length;
  let slot = 0;
  const relays = rows.map((row, i) => {
    let point = projected[i];
    if (!point) {
      const angle = (2 * Math.PI * slot++) / count - Math.PI / 6;
      point = place({ x: 200 + 88 * Math.cos(angle), y: 145 + 88 * Math.sin(angle) }, true);
    }
    return { row, ...point };
  });
  const loc = agent?.location;
  const destination = loc && project(loc.lat, loc.lon);
  const agentPoint = agent && place(destination ?? { x: 270, y: 185 }, !destination);
  return { source, relays, agentPoint };
}
