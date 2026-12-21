import type { Machine } from "~/types";
import log from "~/utils/log";
import { isNoExpiry } from "~/utils/node-info";
import type { ProbeSnapshot, ProbeRow } from "~/utils/traffic";

import type { HeadscaleClient } from "./api";
import { isDataWithApiError } from "./api/error-client";

type Device = Pick<Machine, "id" | "nodeKey" | "online" | "expiry">;
const intervalMs = 30_000;
const maxParallel = 4;

// Walk successive distances around a ring. For even sizes only half of the
// opposite pairs are needed. No quadratic list or duplicate source in a batch.
export function planProbes(nodes: Device[], cursor: number, reverse = false) {
  const online = nodes
    .filter(
      (n) => n.online && n.nodeKey && (isNoExpiry(n.expiry) || Date.parse(n.expiry!) > Date.now()),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
  const n = online.length;
  const pairs: [Device, Device][] = [];
  if (n < 2) return { pairs, next: 0, online };
  const count = (n * (n - 1)) / 2;
  if (cursor >= count) cursor = 0;
  const distance = Math.floor(cursor / n) + 1;
  const end = Math.min(count, cursor + maxParallel, distance * n);
  for (; cursor < end; cursor++) {
    const a = online[cursor % n];
    const b = online[(cursor + distance) % n];
    pairs.push(reverse ? [b, a] : [a, b]);
  }
  return { pairs, next: cursor >= count ? 0 : cursor, online };
}

export function startProbeTimer(round: () => Promise<void>) {
  let running = false;
  async function tick() {
    if (running) return;
    running = true;
    try {
      await round();
    } finally {
      running = false;
    }
  }
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref?.();
  void tick();
  return () => clearInterval(timer);
}

export function createAutoProbes(enabled: boolean, api?: HeadscaleClient) {
  const rows = new Map<string, ProbeRow>();
  let status: ProbeSnapshot["status"] = !enabled ? "off" : !api ? "no-key" : "pending";
  let cursor = 0,
    reverse = false;
  let stopTimer: (() => void) | undefined;
  const shutdown = new AbortController();
  const { signal } = shutdown;
  function prune(allowed?: Set<string>) {
    for (const [key, row] of rows) {
      if (
        Date.now() - Date.parse(row.observedAt) >= 60_000 ||
        (allowed && (!allowed.has(row.sourceKey) || !allowed.has(row.targetKey)))
      )
        rows.delete(key);
    }
  }
  async function round() {
    if (!api || signal.aborted) return;
    try {
      const report = await api.derpReports();
      if (signal.aborted) return;
      if (typeof report === "string" || !report.peerPing) {
        status = report === "unavailable" ? "unavailable" : "unsupported";
        rows.clear();
        return;
      }
      const nodes = await api.nodes.list(AbortSignal.any([signal, AbortSignal.timeout(5000)]));
      if (signal.aborted) return;
      const batch = planProbes(nodes, cursor, reverse);
      prune(new Set(batch.online.map((n) => n.nodeKey)));
      cursor = batch.next;
      if (!cursor && batch.pairs.length) reverse = !reverse;
      status = batch.pairs.length ? "running" : "waiting";
      await Promise.all(
        batch.pairs.map(async ([a, b]) => {
          const key = [a.nodeKey, b.nodeKey].sort().join("/");
          try {
            const p = await api.nodes.ping(a.id, b.id, signal);
            if (signal.aborted) return;
            const region = report.regions.find((r) => r.id === p.derpRegionId);
            rows.set(key, {
              sourceKey: a.nodeKey,
              targetKey: b.nodeKey,
              probeMs: p.latencyMs,
              path: p.path === "peer-relay" ? "peer" : p.path,
              regionId: p.derpRegionId,
              derpName: region?.name.trim() || region?.code.trim(),
              observedAt: p.measuredAt,
            });
          } catch (error) {
            if (signal.aborted) return;
            const code = isDataWithApiError(error) ? error.data.statusCode : undefined;
            if (code === 403 || code === 404 || code === 409) rows.delete(key);
            log.debug(
              "api",
              "Scheduled peer probe %s to %s failed (%s)",
              a.id,
              b.id,
              code ?? "no result",
            );
          }
        }),
      );
      if (!signal.aborted && batch.pairs.length && !rows.size) status = "no-results";
    } catch {
      if (!signal.aborted) {
        status = "unavailable";
        log.debug("api", "Could not refresh nodes for scheduled probes");
      }
    }
  }
  return {
    start() {
      if (!enabled || !api || stopTimer || signal.aborted) return;
      log.info("api", "Scheduled peer probes enabled every 30 seconds");
      stopTimer = startProbeTimer(round);
    },
    snapshot(): ProbeSnapshot {
      prune();
      return { status, rows: [...rows.values()] };
    },
    dispose() {
      stopTimer?.();
      shutdown.abort();
      rows.clear();
    },
  };
}
