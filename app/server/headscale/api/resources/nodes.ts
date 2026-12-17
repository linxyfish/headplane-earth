import * as v from "valibot";

import type { Machine } from "~/types";

import type { Capabilities } from "../capabilities";
import type { Transport } from "../transport";

interface RawMachine extends Omit<Machine, "tags"> {
  tags?: string[];
  forcedTags?: string[];
  validTags?: string[];
  invalidTags?: string[];
}

// When enabling expiry we set it to 180 days, following Tailscale.
export const KEY_EXPIRY_DAYS = 180;

export function parsePeerPing(input: unknown, sourceId: string, targetId: string) {
  return v.parse(
    v.object({
      sourceId: v.literal(sourceId),
      targetId: v.literal(targetId),
      path: v.picklist(["direct", "derp", "peer-relay", "unknown"]),
      latencyMs: v.pipe(v.number(), v.finite(), v.gtValue(0)),
      derpRegionId: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
      measuredAt: v.pipe(v.string(), v.isoTimestamp()),
    }),
    input,
  );
}

export interface NodeApi {
  ping(
    sourceId: string,
    targetId: string,
    signal?: AbortSignal,
  ): Promise<ReturnType<typeof parsePeerPing>>;
  list(signal?: AbortSignal): Promise<Machine[]>;
  get(id: string, signal?: AbortSignal): Promise<Machine>;
  delete(id: string): Promise<void>;
  register(user: string, key: string): Promise<Machine>;
  approveRoutes(id: string, routes: string[]): Promise<void>;
  expire(id: string): Promise<void>;
  rename(id: string, newName: string): Promise<void>;
  setTags(id: string, tags: string[]): Promise<void>;
  toggleExpiry(nodeId: string, disableExpiry: boolean): Promise<void>;
  /**
   * Reassign a node to a different user. Only present when
   * `capabilities.nodeOwnerIsImmutable` is false (Headscale < 0.28).
   */
  reassignUser?: (id: string, user: string) => Promise<void>;
}

export function makeNodeApi(
  transport: Transport,
  capabilities: Capabilities,
  apiKey: string,
): NodeApi {
  function normalize(raw: RawMachine): Machine {
    if (capabilities.nodeTagsAreFlat) {
      return { ...raw, tags: raw.tags ?? [] } as Machine;
    }
    const tags = Array.from(new Set([...(raw.forcedTags ?? []), ...(raw.validTags ?? [])]));
    return { ...raw, tags } as Machine;
  }

  const api: NodeApi = {
    async ping(sourceId, targetId, signal) {
      const timeout = AbortSignal.timeout(16_000);
      const result = await transport.request<unknown>({
        method: "POST",
        path: `v1/node/${encodeURIComponent(sourceId)}/ping/${encodeURIComponent(targetId)}`,
        apiKey,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      return parsePeerPing(result, sourceId, targetId);
    },
    list: async (signal) => {
      const { nodes } = await transport.request<{ nodes: RawMachine[] }>({
        method: "GET",
        path: "v1/node",
        signal,
        apiKey,
      });
      return nodes.map(normalize);
    },
    get: async (id, signal) => {
      const { node } = await transport.request<{ node: RawMachine }>({
        method: "GET",
        path: `v1/node/${id}`,
        signal,
        apiKey,
      });
      return normalize(node);
    },
    delete: async (id) => {
      await transport.request({ method: "DELETE", path: `v1/node/${id}`, apiKey });
    },
    register: async (user, key) => {
      // Headscale's node registration endpoint expects the key as both the
      // query string and body input. Pre 0.29 also expects the raw ID, 0.29+
      // expects the full `hskey-authreq-<id>` pattern.
      const registerKey = capabilities.registerKeyIncludesAuthReqPrefix
        ? key
        : key.replace(/^hskey-authreq-/, "");

      const qp = new URLSearchParams();
      qp.append("user", user);
      qp.append("key", registerKey);

      const { node } = await transport.request<{ node: RawMachine }>({
        method: "POST",
        path: `v1/node/register?${qp.toString()}`,
        apiKey,
        body: { user, key: registerKey },
      });

      return normalize(node);
    },
    approveRoutes: async (id, routes) => {
      await transport.request({
        method: "POST",
        path: `v1/node/${id}/approve_routes`,
        apiKey,
        body: { routes },
      });
    },
    expire: async (id) => {
      await transport.request({ method: "POST", path: `v1/node/${id}/expire`, apiKey });
    },
    rename: async (id, newName) => {
      await transport.request({
        method: "POST",
        path: `v1/node/${id}/rename/${encodeURIComponent(newName)}`,
        apiKey,
      });
    },
    setTags: async (id, tags) => {
      await transport.request({
        method: "POST",
        path: `v1/node/${id}/tags`,
        apiKey,
        body: { tags },
      });
    },
    toggleExpiry: async (nodeId, disableExpiry) => {
      const expiry = new Date(Date.now() + KEY_EXPIRY_DAYS * 86_400_000).toISOString();
      const query = disableExpiry ? "disableExpiry=true" : `expiry=${encodeURIComponent(expiry)}`;

      await transport.request({
        method: "POST",
        path: `v1/node/${nodeId}/expire?${query}`,
        apiKey,
      });
    },
  };

  if (!capabilities.nodeOwnerIsImmutable) {
    api.reassignUser = async (id, user) => {
      await transport.request({
        method: "POST",
        path: `v1/node/${id}/user`,
        apiKey,
        body: { user },
      });
    };
  }

  return api;
}
