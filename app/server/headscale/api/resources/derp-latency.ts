import * as v from "valibot";

import log from "~/utils/log";
import { parseForwarded } from "~/utils/traffic";

import { isDataWithApiError } from "../error-client";
import type { Transport } from "../transport";

// A malformed optional position must not discard the entire latency map.
const location = v.optional(
  v.fallback(
    v.optional(
      v.object({
        latitude: v.pipe(v.number(), v.finite(), v.minValue(-90), v.maxValue(90)),
        longitude: v.pipe(v.number(), v.finite(), v.minValue(-180), v.maxValue(180)),
        source: v.picklist(["reported", "ip"]),
        city: v.optional(v.string()),
        country: v.optional(v.string()),
      }),
    ),
    undefined,
  ),
);

// Keep valid checks and timings even if another check is missing or malformed.
const check = v.optional(v.fallback(v.optional(v.boolean()), undefined));
const netInfo = v.optional(
  v.fallback(
    v.optional(
      v.object({
        MappingVariesByDestIP: check,
        HairPinning: check,
        WorkingIPv6: check,
        WorkingUDP: check,
        UPnP: check,
        PCP: check,
        PMP: check,
      }),
    ),
    undefined,
  ),
);

const report = v.object({
  netInfo,
  location,
  nodeKey: v.pipe(v.string(), v.regex(/^nodekey:[a-f0-9]{64}$/)),
  homeDerp: v.pipe(v.number(), v.integer(), v.minValue(0)),
  peerRelay: check,
  peerRelayAuthorized: check,
  latency: v.optional(
    v.record(
      v.pipe(v.string(), v.regex(/^[1-9][0-9]*-v[46]$/)),
      v.pipe(v.number(), v.finite(), v.gtValue(0)),
    ),
  ),
  receivedAt: v.optional(v.pipe(v.string(), v.isoTimestamp())),
});

const response = v.object({
  supportsDerpPreferences: v.optional(v.boolean()),
  forwarded: v.optional(v.unknown()),
  peerPing: v.optional(v.boolean(), false),
  nodes: v.array(report),
  regions: v.array(
    v.object({
      location,
      id: v.pipe(v.number(), v.integer(), v.minValue(1)),
      code: v.string(),
      name: v.string(),
      latitude: v.number(),
      longitude: v.number(),
      servers: v.number(),
      noMeasure: v.boolean(),
      canPrefer: v.optional(v.boolean()),
    }),
  ),
});

export function parseDerpReports(input: unknown) {
  const { nodes, regions, peerPing, forwarded, supportsDerpPreferences } = v.parse(response, input);
  return {
    ...(supportsDerpPreferences ? { supportsDerpPreferences } : {}),
    forwarded: parseForwarded(forwarded),
    peerPing,
    regions,
    reports: Object.fromEntries(nodes.map(({ nodeKey, ...data }) => [nodeKey, data])),
  };
}

export type DerpReports = ReturnType<typeof parseDerpReports> | "unsupported" | "unavailable";

// Scope extension detection to this Headscale server, across request clients.
export function createDerpReader(transport: Transport) {
  let retryAt = 0;
  return async (apiKey: string): Promise<DerpReports> => {
    if (Date.now() < retryAt) return "unsupported";
    try {
      const body = await transport.request<unknown>({
        method: "GET",
        path: "v1/derp-latency",
        apiKey,
        signal: AbortSignal.timeout(3000),
      });
      return parseDerpReports(body);
    } catch (error) {
      if (isDataWithApiError(error) && [404, 405, 501].includes(error.data.statusCode)) {
        retryAt = Date.now() + 300_000;
        return "unsupported";
      }
      log.debug(
        "api",
        "DERP reports unavailable (%s)",
        isDataWithApiError(error) ? error.data.statusCode : "request or response error",
      );
      return "unavailable";
    }
  };
}
