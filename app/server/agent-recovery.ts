import type { Machine } from "~/types";
import { isNoExpiry } from "~/utils/node-info";

export const AGENT_CHECK_MS = 15_000;
const OFFLINE_MS = 90_000;
const COOLDOWN_MS = 5 * 60_000;

type Status = Pick<Machine, "nodeKey" | "online" | "expiry">;

export function createAgentRecovery() {
  let offlineSince: number | undefined;
  let lastCheck = 0;
  let retryAfter = 0;

  function reset() {
    offlineSince = undefined;
  }

  return {
    reset,
    observe(node: Status | undefined, key: string) {
      if (
        !node ||
        node.nodeKey !== key ||
        node.online !== false ||
        (!isNoExpiry(node.expiry) && !(Date.parse(node.expiry!) > Date.now()))
      ) {
        reset();
        return false;
      }

      // A suspended process can't confirm connectivity during the missing samples.
      const now = performance.now();
      if (offlineSince === undefined || now - lastCheck > 2 * AGENT_CHECK_MS) offlineSince = now;
      lastCheck = now;
      return now - offlineSince >= OFFLINE_MS && now >= retryAfter;
    },
    restarting() {
      reset();
      retryAfter = performance.now() + COOLDOWN_MS;
    },
  };
}
