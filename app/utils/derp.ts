import type { HostInfo } from "~/types";

export interface MapLocation {
  latitude: number;
  longitude: number;
  source: "ip" | "reported";
  city?: string;
  country?: string;
}

export interface DerpRegion {
  location?: MapLocation;
  id: number;
  code: string;
  name: string;
  latitude: number;
  longitude: number;
  servers: number;
  noMeasure: boolean;
}
export interface DerpMap {
  regions: DerpRegion[];
  latency?: Record<number, number>;
}
export interface DerpSnapshot extends DerpMap {
  testedAt?: string;
}
export interface DeviceReport {
  location?: MapLocation;
  homeDerp: number;
  latency?: Record<string, number>;
  receivedAt?: string;
}

export interface RegionSample {
  id: number;
  region?: DerpRegion;
  home: boolean;
  ms?: number;
  v4?: number;
  v6?: number;
}

// Tailscale reports fastest recent STUN timings in seconds, per address family.
// HomeDERP describes relay selection, not the fastest measurement or a traffic trace.
export function regionSamples(
  regions: DerpRegion[],
  host?: HostInfo,
  probe?: DerpMap["latency"],
  report?: DeviceReport,
) {
  const samples = new Map<number, RegionSample>();
  const home = probe
    ? undefined
    : report
      ? report.homeDerp
      : host?.HomeDERP ||
        host?.NetInfo?.PreferredDERP ||
        (host?.RelayCode ? regions.find((r) => r.code === host.RelayCode)?.id : undefined);
  function sample(id: number) {
    const row: RegionSample = samples.get(id) ?? { id, home: id === home };
    samples.set(id, row);
    return row;
  }
  for (const region of regions) sample(region.id).region = region;
  if (home && Number.isSafeInteger(home) && home > 0) sample(home);
  // A fresh report replaces the entire sample set, including missing families.
  const latency = report ? report.latency : host?.NetInfo?.DERPLatency;
  for (const [key, seconds] of Object.entries(probe ?? latency ?? {})) {
    const match = /^([1-9]\d*)(?:-(v4|v6))?$/.exec(key);
    if (
      !match ||
      !Number.isSafeInteger(Number(match[1])) ||
      !Number.isFinite(seconds) ||
      seconds <= 0
    )
      continue;
    const row = sample(Number(match[1]));
    const ms = seconds * 1000;
    if (match[2] === "v4") row.v4 = ms;
    if (match[2] === "v6") row.v6 = ms;
    row.ms = Math.min(row.ms ?? Infinity, ms);
  }
  return [...samples.values()].sort(
    (a, b) =>
      (a.ms ?? Infinity) - (b.ms ?? Infinity) || Number(b.home) - Number(a.home) || a.id - b.id,
  );
}

export function timing(value?: number) {
  return value === undefined ? "—" : value < 0.1 ? "<0.1 ms" : value.toFixed(1) + " ms";
}

export function coordinates(lat?: number, lon?: number) {
  if (
    lat === undefined ||
    lon === undefined ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180 ||
    (!lat && !lon)
  )
    return;
  return { lat, lon };
}
