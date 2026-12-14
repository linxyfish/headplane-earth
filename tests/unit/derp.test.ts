import { expect, test } from "vitest";

import { parseDerpReports } from "~/server/headscale/api/resources/derp-latency";
import { coordinates, regionSamples } from "~/utils/derp";
import { globeMarkers, projection } from "~/utils/derp-globe";

test("home relay is independent of fastest relay and preserves both IP families", () => {
  const rows = regionSamples([], {
    HomeDERP: 903,
    NetInfo: {
      PreferredDERP: 1,
      DERPLatency: {
        "1-v4": 0.03,
        "1-v6": 0.012,
        "2-v4": 0.005,
        "0-v6": 2,
        "3": -1,
        "4": Infinity,
        "7-v8": 0.2,
      },
    },
  });
  expect(rows).toEqual([
    { id: 2, home: false, v4: 5, ms: 5 },
    { id: 1, home: false, v4: 30, v6: 12, ms: 12 },
    { id: 903, home: true },
  ]);
});

test("an agent test never fills missing results with a peer report", () => {
  const peer = { NetInfo: { PreferredDERP: 7, DERPLatency: { "7-v4": 0.01 } } };
  expect(regionSamples([], peer, { 8: 0.08 })).toEqual([{ id: 8, home: false, ms: 80 }]);
  expect(regionSamples([], peer, {})).toEqual([]);
  expect(regionSamples([], peer)[0].home).toBe(true);
});

test("Headscale reports replace stale Agent samples and keep the current home separate from the fastest region", () => {
  const nodeKey = "nodekey:" + "a".repeat(64);
  const receivedAt = "2026-12-12T13:03:15.123456789Z";
  const { reports } = parseDerpReports({
    regions: [],
    nodes: [{ nodeKey, homeDerp: 7, receivedAt, latency: { "7-v6": 0.05, "9-v4": 0.012 } }],
  });
  const host = { HomeDERP: 1, NetInfo: { DERPLatency: { "7-v4": 0.001, "1-v6": 0.01 } } };
  expect(reports[nodeKey].receivedAt).toEqual(receivedAt);
  expect(regionSamples([], host, undefined, reports[nodeKey])).toEqual([
    { id: 9, home: false, ms: 12, v4: 12 },
    { id: 7, home: true, ms: 50, v6: 50 },
  ]);
  expect(regionSamples([], host, undefined, { homeDerp: 7 })).toEqual([{ id: 7, home: true }]);
  expect(regionSamples([], host, {}, reports[nodeKey])).toEqual([]);
});

test("malformed timestamps and invalid relay timings cannot enter the live report cache", () => {
  const node = { nodeKey: "nodekey:" + "f".repeat(64), homeDerp: 0 };
  for (const fields of [
    { receivedAt: "yesterday" },
    { latency: { "12-v4": -1 } },
    { latency: { "12-v6": "0.2" } },
  ]) {
    expect(() => parseDerpReports({ regions: [], nodes: [{ ...node, ...fields }] })).toThrow();
  }
});

test("missing or invalid coordinates are not placed on the equator", () => {
  expect(coordinates(0, 0)).toBeUndefined();
  expect(coordinates(92, 10)).toBeUndefined();
  expect(coordinates(0, 15)).toEqual({ lat: 0, lon: 15 });
});

test("the test source and private relays remain distinct without coordinates or measurements", () => {
  const rows = regionSamples([], { HomeDERP: 999, NetInfo: { DERPLatency: { "4-v4": 0.023 } } });
  const { source, relays } = globeMarkers(projection(0, 0), rows);
  expect(relays.map((marker) => marker.row.id)).toEqual([4, 999]);
  const points = [source, ...relays];
  expect(points.every((point) => point.schematic)).toBe(true);
  expect(new Set(points.map((point) => [point.x, point.y].join())).size).toBe(3);
});

test("co-located and far-side relays stay accessible without moving a visible relay", () => {
  const region = {
    code: "test",
    name: "Test",
    latitude: 10,
    longitude: 10,
    servers: 1,
    noMeasure: false,
  };
  const rows = regionSamples([
    { ...region, id: 1 },
    { ...region, id: 2 },
    { ...region, id: 3, longitude: 170 },
  ]);
  const project = projection(0, 0);
  const location = coordinates(10, 10);
  const { source, relays, agentPoint } = globeMarkers(project, rows, location, { location });
  expect(relays[0]).toMatchObject({ ...project(10, 10), schematic: false });
  expect(relays[2]).toMatchObject({ schematic: true, row: { id: 3 } });
  expect(agentPoint?.schematic).toBe(true);
  const points = [source, ...relays, agentPoint!];
  for (const [i, point] of points.entries()) {
    for (const other of points.slice(i + 1)) {
      expect(Math.hypot(point.x - other.x, point.y - other.y)).toBeGreaterThanOrEqual(20);
    }
  }
});
