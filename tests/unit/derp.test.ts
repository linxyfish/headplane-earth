import { expect, test } from "vitest";

import { parseDerpReports } from "~/server/headscale/api/resources/derp-latency";
import { parsePeerPing } from "~/server/headscale/api/resources/nodes";
import { coordinates, machineConnectivity, regionSamples } from "~/utils/derp";
import {
  mapPoint,
  cameraCenter,
  visiblePoint,
  projection,
  parsePin,
  recent,
} from "~/utils/derp-globe";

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

test("connectivity preserves false, falls back per field and keeps unknown distinct", () => {
  const nodeKey = "nodekey:" + "b".repeat(64);
  const { reports, regions } = parseDerpReports({
    regions: [
      {
        id: 999,
        code: "tx-sh",
        name: "上海",
        latitude: 0,
        longitude: 0,
        servers: 1,
        noMeasure: false,
      },
    ],
    nodes: [
      {
        nodeKey,
        homeDerp: 999,
        netInfo: {
          WorkingUDP: true,
          WorkingIPv6: false,
          MappingVariesByDestIP: false,
          UPnP: null,
          PCP: "false",
          PMP: false,
        },
      },
    ],
  });
  const report = reports[nodeKey];
  const agent = {
    HomeDERP: 7,
    RelayCode: "tok",
    NetInfo: { WorkingIPv6: true, HairPinning: false, UPnP: true },
  };
  const result = machineConnectivity(report, regions, agent);
  expect(result.netInfo).toEqual({
    WorkingUDP: true,
    WorkingIPv6: false,
    MappingVariesByDestIP: false,
    HairPinning: false,
    UPnP: true,
    PMP: false,
  });
  expect(result.relay).toBe("上海 (tx-sh · 999)");
  expect(machineConnectivity(report, regions).netInfo?.WorkingUDP).toBe(true);
  expect(machineConnectivity(undefined, [], agent).netInfo?.WorkingIPv6).toBe(true);
  expect(machineConnectivity(undefined, [], agent).relay).toBe("tok (7)");
  expect(machineConnectivity(undefined, []).netInfo?.WorkingUDP).toBeUndefined();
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

test("IP locations survive the report parser but cannot replace supplied coordinates", () => {
  const nodeKey = "nodekey:" + "a".repeat(64);
  const estimate = {
    source: "ip",
    latitude: 22.32,
    longitude: 114.17,
    city: "Hong Kong",
    country: "HK",
  };
  const { reports, regions } = parseDerpReports({
    nodes: [{ nodeKey, homeDerp: 999, location: estimate }],
    regions: [
      {
        id: 999,
        code: "myderp",
        name: "Private",
        servers: 1,
        noMeasure: false,
        latitude: 0,
        longitude: 0,
        location: estimate,
      },
    ],
  });
  expect(mapPoint(0, 0, regions[0].location)).toEqual({
    point: [114.17, 22.32],
    estimate: "Hong Kong, HK",
  });
  expect(mapPoint(35, 139, reports[nodeKey].location)).toEqual({ point: [139, 35] });
  expect(mapPoint(undefined, undefined, reports[nodeKey].location)).toEqual({
    point: [114.17, 22.32],
    estimate: "Hong Kong, HK",
  });
  expect(
    mapPoint(undefined, undefined, { source: "ip", latitude: 100, longitude: 1 }).point,
  ).toBeUndefined();
});

test("missing or invalid coordinates are not placed on the equator", () => {
  expect(coordinates(0, 0)).toBeUndefined();
  expect(coordinates(92, 10)).toBeUndefined();
  expect(coordinates(0, 15)).toEqual({ lat: 0, lon: 15 });
});

test("missing or far-side locations stay off the map and nearby cities keep their coordinates", () => {
  const view = projection([0, 0]);
  expect(visiblePoint(view, undefined)).toBeUndefined();
  expect(visiblePoint(view, [170, 10])).toBeUndefined();
  for (const loc of [
    [10, 10],
    [10.01, 10],
    [10, 10],
  ] as [number, number][]) {
    const point = visiblePoint(view, loc)!;
    const [lon, lat] = view.invert!(point)!;
    expect(lon).toBeCloseTo(loc[0], 6);
    expect(lat).toBeCloseTo(loc[1], 6);
  }
});

test("a transpacific path focuses the short arc across the date line", () => {
  const a: [number, number] = [139.65, 35.6764],
    b: [number, number] = [-122.416, 37.7775];
  const center = cameraCenter(a, b);
  expect(Math.abs(center[0])).toBeGreaterThan(150);
  const view = projection(center);
  expect(visiblePoint(view, a)![0]).toBeLessThan(visiblePoint(view, b)![0]);
});

test("manual positions never coerce blank or invalid inputs to zero", () => {
  expect(parsePin("", "121")).toBeUndefined();
  expect(parsePin("-90.1", "121")).toBeUndefined();
  expect(parsePin("31.2", "121.5")).toEqual([121.5, 31.2]);
});

test("stale or undated connection evidence is never live", () => {
  const now = Date.parse("2026-12-15T00:03:00Z");
  expect(recent(undefined, now)).toBe(false);
  expect(recent("2026-12-15T00:00:00Z", now)).toBe(false);
  expect(recent("2026-12-15T00:02:50Z", now)).toBe(true);
});

test("peer probes reject reversed pairs, unknown path names and invalid latencies", () => {
  const reply = {
    sourceId: "1",
    targetId: "2",
    path: "direct",
    latencyMs: 19,
    measuredAt: "2026-12-15T00:00:00Z",
  };
  expect(() => parsePeerPing(reply, "2", "1")).toThrow();
  for (const bad of [{ path: "udp" }, { latencyMs: 0 }, { measuredAt: "" }])
    expect(() => parsePeerPing({ ...reply, ...bad }, "1", "2")).toThrow();
  expect(parsePeerPing({ ...reply, path: "peer-relay" }, "1", "2").path).toBe("peer-relay");
});

test("derp reports preserve peerRelay and peerRelayAuthorized flags and fall back cleanly", () => {
  const keyA = "nodekey:" + "1".repeat(64);
  const keyB = "nodekey:" + "2".repeat(64);
  const { reports } = parseDerpReports({
    regions: [],
    nodes: [
      { nodeKey: keyA, homeDerp: 1, peerRelay: true, peerRelayAuthorized: true },
      { nodeKey: keyB, homeDerp: 1, peerRelay: "invalid", peerRelayAuthorized: false },
    ],
  });
  expect(reports[keyA].peerRelay).toBe(true);
  expect(reports[keyA].peerRelayAuthorized).toBe(true);
  expect(reports[keyB].peerRelay).toBeUndefined();
  expect(reports[keyB].peerRelayAuthorized).toBe(false);
});
