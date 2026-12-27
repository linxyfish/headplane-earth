import { redirect } from "react-router";
import * as v from "valibot";

import {
  agentsContext,
  authContext,
  dbContext,
  headscaleContext,
  headscaleLiveStoreContext,
  requestApiContext,
} from "~/server/context";
import { recordDirectUdp } from "~/server/db/direct-udp";
import { isDataWithApiError } from "~/server/headscale/api/error-client";
import { nodesResource } from "~/server/headscale/live-store";
import { ActionError, createAction } from "~/server/web/actions";
import { Capabilities } from "~/server/web/roles";
import { invalid, list, ok } from "~/utils/form";
import { isNoExpiry } from "~/utils/node-info";
import { normalizeRegistrationKey } from "~/utils/register-key";

import { machineName } from "./schemas";

const nodeId = v.pipe(v.string(), v.minLength(1));
const probeId = v.pipe(v.string(), v.regex(/^[1-9]\d{0,19}$/));
const toggle = v.picklist(["true", "false"]);

export const machineAction = createAction({
  async setup({ request, context }) {
    const { principal, api } = await context.get(requestApiContext)(request);
    const auth = context.get(authContext);
    const liveStore = context.get(headscaleLiveStoreContext);
    const { capabilities } = context.get(headscaleContext);

    // Owners may rename, expire and delete; everything else needs write_machines.
    async function requireNode(id: string) {
      const node = await api.nodes.get(id).catch((error: unknown) => {
        if (isDataWithApiError(error) && error.data.statusCode === 404) {
          throw new ActionError("This machine no longer exists.", 404);
        }

        throw error;
      });

      if (auth.nodeAccess(principal, node) === "none") {
        throw new ActionError("You don't have permission to manage this machine.", 403);
      }

      return node;
    }

    return {
      agents: context.get(agentsContext),
      principal,
      api,
      capabilities,
      requireNode,
      saveDirectUdp(machineKey: string, disabled: boolean) {
        recordDirectUdp(context.get(dbContext), machineKey, disabled);
        liveStore.notifyMachineSettings();
      },
      refresh: () => liveStore.refresh(nodesResource, api),
    };
  },
  intents: {
    recordDirectUdp: {
      capability: Capabilities.write_machines,
      fields: {
        node_id: probeId,
        machine_key: v.pipe(v.string(), v.minLength(1)),
        disabled: toggle,
      },
      async handler(input, { requireNode, saveDirectUdp }) {
        const node = await requireNode(input.node_id);
        if (input.machine_key !== node.machineKey) {
          throw new ActionError("The SSH target has changed. Check the machine again.", 409);
        }
        saveDirectUdp(node.machineKey, input.disabled === "true");
        return ok();
      },
    },
    peerPing: {
      capability: Capabilities.write_machines,
      fields: { source_id: probeId, target_id: probeId },
      async handler({ source_id, target_id }, { api, requireNode }) {
        if (source_id === target_id) throw new ActionError("Choose two different machines");
        const pair = await Promise.all([requireNode(source_id), requireNode(target_id)]);
        if (
          pair.some(
            (n) => !n.online || (!isNoExpiry(n.expiry) && Date.parse(n.expiry!) <= Date.now()),
          )
        )
          throw new ActionError("Machine unavailable", 409);
        try {
          const result = await api.nodes.ping(source_id, target_id);
          return ok(undefined, {
            sourceId: result.sourceId,
            nodeId: result.targetId,
            ms: String(result.latencyMs),
            path: result.path === "peer-relay" ? "peer" : result.path,
            regionId: String(result.derpRegionId ?? ""),
            measuredAt: result.measuredAt,
          });
        } catch (error) {
          if (isDataWithApiError(error)) {
            switch (error.data.statusCode) {
              case 403:
                throw new ActionError("Path forbidden", 403);
              case 429:
                throw new ActionError("Source busy", 429);
              case 400:
              case 409:
                throw new ActionError("Machine unavailable", 409);
              case 404:
              case 405:
              case 501:
                throw new ActionError("Probe unavailable", 503);
            }
          }
          throw new ActionError("No peer response", 503);
        }
      },
    },
    peerLatency: {
      capability: Capabilities.write_machines,
      fields: { node_id: probeId },
      async handler({ node_id }, { agents, requireNode }) {
        if (agents.state !== "enabled") throw new ActionError("Agent unavailable");
        const node = await requireNode(node_id);
        const expired = !isNoExpiry(node.expiry) && new Date(node.expiry!).getTime() < Date.now();
        if (!node.online || expired || node.nodeKey === agents.value.agentNodeKey()) {
          throw new ActionError("Machine unavailable");
        }
        const result = await agents.value.measurePeer(node.nodeKey);
        if (result === "busy") throw new ActionError("Agent busy", 429);
        if (result === "unavailable") throw new ActionError("Agent unavailable");
        if (result === "failed") throw new ActionError("No peer response", 503);
        return ok(undefined, {
          nodeId: node.id,
          measuredAt: result.measuredAt ?? new Date().toISOString(),
          ms: String(result.ms),
          path: result.path,
          regionId: String(result.regionId ?? ""),
        });
      },
    },
    netcheck: {
      capability: Capabilities.write_machines,
      fields: {},
      async handler(_, { agents }) {
        if (agents.state !== "enabled") throw new ActionError("Agent unavailable");
        const status = await agents.value.measureDerp();
        if (status === "busy") throw new ActionError("Agent busy", 429);
        if (status === "unavailable") throw new ActionError("Agent unavailable");
        if (status === "failed") throw new ActionError("No DERP response", 503);
        return ok();
      },
    },
    register: {
      capability: Capabilities.write_machines,
      fields: {
        register_key: v.pipe(v.string(), v.minLength(1, "Paste the machine key.")),
        user: v.pipe(v.string(), v.minLength(1, "Choose an owner.")),
      },
      async handler(input, { api, refresh }) {
        const registrationKey = normalizeRegistrationKey(input.register_key);
        if (!registrationKey) {
          return invalid({
            register_key:
              "Paste the registration URL or full hskey-authreq-... key from tailscale up.",
          });
        }

        const node = await api.nodes.register(input.user, registrationKey);
        await refresh();
        return redirect(`/machines/${node.id}`);
      },
    },
    rename: {
      fields: { node_id: nodeId, name: machineName },
      async handler(input, { api, requireNode, refresh }) {
        const node = await requireNode(input.node_id);
        await api.nodes.rename(node.id, input.name);
        await refresh();
        return ok("Machine renamed");
      },
    },
    delete: {
      fields: { node_id: nodeId },
      async handler(input, { api, requireNode, refresh }) {
        const node = await requireNode(input.node_id);
        await api.nodes.delete(node.id);
        await refresh();
        return redirect("/machines");
      },
    },
    expire: {
      fields: { node_id: nodeId },
      async handler(input, { api, requireNode, refresh }) {
        const node = await requireNode(input.node_id);
        await api.nodes.expire(node.id);
        await refresh();
        return ok("Machine expired");
      },
    },
    toggle_expiry: {
      capability: Capabilities.write_machines,
      fields: { node_id: nodeId, disable_expiry: toggle },
      async handler(input, { api, capabilities, requireNode, refresh }) {
        const node = await requireNode(input.node_id);
        const disableExpiry = input.disable_expiry === "true";

        // Older versions take this as a request to expire the machine now.
        if (disableExpiry && !capabilities.keyExpiryCanBeDisabled) {
          throw new ActionError("Turning off key expiry needs Headscale 0.29 or newer.");
        }

        await api.nodes.toggleExpiry(node.id, disableExpiry);
        await refresh();
        return ok(disableExpiry ? "Key expiry disabled" : "Key expiry enabled");
      },
    },
    update_tags: {
      capability: Capabilities.write_machines,
      fields: { node_id: nodeId, tags: list() },
      async handler(input, { api, requireNode, refresh }) {
        const node = await requireNode(input.node_id);
        const tags = input.tags.map((tag) => tag.trim()).filter((tag) => tag !== "");
        await api.nodes.setTags(node.id, tags);
        await refresh();
        return ok("Tags updated");
      },
    },
    update_routes: {
      capability: Capabilities.write_machines,
      fields: { node_id: nodeId, routes: list(), enabled: toggle },
      async handler(input, { api, requireNode, refresh }) {
        const node = await requireNode(input.node_id);
        const routes = input.routes.map((route) => route.trim()).filter((route) => route !== "");
        const approved =
          input.enabled === "true"
            ? [...new Set([...node.approvedRoutes, ...routes])]
            : node.approvedRoutes.filter((route) => !routes.includes(route));

        await api.nodes.approveRoutes(node.id, approved);
        await refresh();
        return ok("Routes updated");
      },
    },
    reassign: {
      capability: Capabilities.write_machines,
      fields: {
        node_id: nodeId,
        user_id: v.pipe(v.string(), v.minLength(1, "Choose an owner.")),
      },
      async handler(input, { api, requireNode, refresh }) {
        const node = await requireNode(input.node_id);
        if (!api.nodes.reassignUser) {
          throw new ActionError(
            "Changing a machine's owner isn't supported on this Headscale version.",
          );
        }

        await api.nodes.reassignUser(node.id, input.user_id);
        await refresh();
        return ok("Owner changed");
      },
    },
  },
});
