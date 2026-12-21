import * as v from "valibot";

const key = v.pipe(v.string(), v.regex(/^nodekey:[a-f0-9]{64}$/));
const fields = {
  sourceKey: key,
  targetKey: key,
  bytes: v.pipe(v.number(), v.safeInteger(), v.gtValue(0)),
  observedAt: v.pipe(v.string(), v.isoTimestamp()),
};
const forwarded = v.object({
  ...fields,
  regionId: v.pipe(v.number(), v.safeInteger(), v.gtValue(0)),
});
const sample = v.object({
  ...fields,
  path: v.picklist(["direct", "derp", "peer", "unknown"]),
  relayCode: v.optional(v.pipe(v.string(), v.regex(/^[a-zA-Z0-9_.-]{1,64}$/))),
});
export const agentSnapshot = v.object({
  listening: v.optional(v.boolean(), false),
  traffic: v.array(sample),
});
export type AgentTraffic = v.InferOutput<typeof agentSnapshot>;
type Forward = v.InferOutput<typeof forwarded>;
export function parseForwarded(value: unknown) {
  if (!Array.isArray(value)) return;
  return value.flatMap((item) => {
    const r = v.safeParse(forwarded, item);
    return r.success ? [r.output] : [];
  });
}
interface Device {
  nodeKey: string;
  id: string;
  givenName: string;
  online: boolean;
  expired: boolean;
}
type ByteRow = v.InferOutput<typeof sample> & { regionId?: number; probeMs?: never };
export type ProbeRow = Omit<ByteRow, "bytes" | "probeMs"> & {
  probeMs: number;
  derpName?: string;
  bytes?: never;
};
export type ProbeSnapshot = {
  status:
    | "off"
    | "no-key"
    | "pending"
    | "unsupported"
    | "unavailable"
    | "running"
    | "waiting"
    | "no-results";
  rows: ProbeRow[];
};
export type TrafficRow = ByteRow | ProbeRow;
export function forwardedBytes(rows: TrafficRow[]) {
  return rows.reduce((total, r) => total + (r.regionId && r.bytes !== undefined ? r.bytes : 0), 0);
}
export function trafficSnapshot(
  nodes: Device[],
  relay?: Forward[],
  agent?: AgentTraffic,
  probes?: ProbeSnapshot,
  agentKey?: string,
) {
  const allowed = new Set(nodes.filter((n) => n.online && !n.expired).map((n) => n.nodeKey));
  const rows: TrafficRow[] = [
    ...(agent?.traffic ?? []),
    ...(probes?.rows ?? []),
    ...(relay ?? []).map((r) => ({ ...r, path: "derp" as const })),
  ];
  return {
    embedded: relay !== undefined,
    autoProbe: probes?.status ?? "off",
    agentOffline: !!agentKey && !allowed.has(agentKey),
    agent: !!agent,
    listening: !!agent?.listening,
    rows: rows.filter(
      (r) => r.sourceKey !== r.targetKey && allowed.has(r.sourceKey) && allowed.has(r.targetKey),
    ),
  };
}
export type TrafficSnapshot = ReturnType<typeof trafficSnapshot>;
export function activeTraffic(snap: TrafficSnapshot, now: number) {
  return snap.rows
    .filter((r) => {
      const age = now - Date.parse(r.observedAt);
      return age >= -5000 && age < 60000;
    })
    .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
}
