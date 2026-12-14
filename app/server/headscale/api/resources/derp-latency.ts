import * as v from "valibot";

import log from "~/utils/log";

import { isDataWithApiError } from "../error-client";
import type { Transport } from "../transport";

const report = v.object({
  nodeKey: v.pipe(v.string(), v.regex(/^nodekey:[a-f0-9]{64}$/)),
  homeDerp: v.pipe(v.number(), v.integer(), v.minValue(0)),
  latency: v.optional(
    v.record(
      v.pipe(v.string(), v.regex(/^[1-9][0-9]*-v[46]$/)),
      v.pipe(v.number(), v.finite(), v.gtValue(0)),
    ),
  ),
  receivedAt: v.optional(v.pipe(v.string(), v.isoTimestamp())),
});

const response = v.object({
  nodes: v.array(report),
  regions: v.array(
    v.object({
      id: v.pipe(v.number(), v.integer(), v.minValue(1)),
      code: v.string(),
      name: v.string(),
      latitude: v.number(),
      longitude: v.number(),
      servers: v.number(),
      noMeasure: v.boolean(),
    }),
  ),
});

export function parseDerpReports(input: unknown) {
  const { nodes, regions } = v.parse(response, input);
  return {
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
