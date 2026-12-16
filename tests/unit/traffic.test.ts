import { expect, test } from "vitest";

import { parseDerpReports } from "~/server/headscale/api/resources/derp-latency";
import { activeTraffic, trafficSnapshot } from "~/utils/traffic";
const now = Date.parse("2026-12-16T01:00:00Z");
const sourceKey = "nodekey:" + "a".repeat(64),
  targetKey = "nodekey:" + "b".repeat(64);
const nodes = [sourceKey, targetKey].map((nodeKey, i) => ({
  nodeKey,
  givenName: "n" + i,
  id: String(i),
  online: true,
  expired: false,
}));
const row = {
  sourceKey,
  targetKey,
  regionId: 999,
  bytes: 500,
  observedAt: new Date(now - 1000).toISOString(),
};
test("old servers, bad traffic or missing keys do not imply direct traffic or break region data", () => {
  const base = { nodes: [], regions: [], peerPing: true };
  expect(parseDerpReports(base).forwarded).toBeUndefined();
  const reports = parseDerpReports({ ...base, forwarded: [row, { ...row, bytes: -1 }] });
  expect(reports.peerPing).toBe(true);
  expect(reports.forwarded).toEqual([row]);
  expect(trafficSnapshot(nodes.slice(1), reports.forwarded).rows).toEqual([]);
});
test("keep relay evidence separate from later client samples, expire and reject future data", () => {
  const snap = trafficSnapshot(nodes, [row], {
    listening: true,
    traffic: [{ ...row, path: "direct", observedAt: new Date(now).toISOString() }],
  });
  expect(activeTraffic(snap, now).map((r) => r.path)).toEqual(["direct", "derp"]);
  expect(activeTraffic(snap, now + 60000)).toEqual([]);
  expect(activeTraffic(snap, now - 10000)).toEqual([]);
  expect(trafficSnapshot([{ ...nodes[0], expired: true }, nodes[1]], [row]).rows).toEqual([]);
});
