import log from "~/utils/log";
import type { ProbeSnapshot } from "~/utils/traffic";

import type { AgentManager } from "../hp-agent";
import type { HeadscaleClient } from "./api";
import { isConnectionError } from "./api/error-client";

/**
 * Defines a resource that can be fetched and polled by the live store.
 */
export interface ResourceDefinition<T> {
  /**
   * A unique key to identify the resource
   */
  readonly key: string;

  /**
   * How often to poll for changes (in milliseconds)
   */
  readonly pollInterval: number;

  /**
   * A callback to fire to get the latest data for this resource
   */
  readonly fetch: (client: HeadscaleClient) => Promise<T>;
}

/**
 * Helper function to define a resource with proper typing to be used
 * as a keying input for the live store.
 * @param key A unique key to identify the resource
 * @param config The resource configuration
 */
export function defineResource<T>(
  key: string,
  config: Omit<ResourceDefinition<T>, "key">,
): ResourceDefinition<T> {
  return { key, ...config };
}

export const nodesResource = defineResource("nodes", {
  pollInterval: 5_000,
  fetch: (api) => api.nodes.list(),
});

export const derpResource = defineResource("derp", {
  pollInterval: 15_000,
  fetch: (api) => api.derpReports(),
});

export function probeResource(probes?: { snapshot(): ProbeSnapshot }) {
  return defineResource("probes", {
    pollInterval: 5000,
    fetch: async () => probes?.snapshot(),
  });
}
export function trafficResource(agent?: AgentManager) {
  return defineResource("traffic", {
    pollInterval: 5000,
    fetch: async () => (await agent?.traffic()) ?? null,
  });
}
export const usersResource = defineResource("users", {
  pollInterval: 15_000,
  fetch: (api) => api.users.list(),
});

interface Snapshot<T> {
  data: T;
  version: string;
  fetchedAt: number;
}

type ChangeListener = (resourceKey: string, version: string) => void;

// Pseudo-resource whose version changes whenever Headscale goes down or comes
// back, so open pages reload without waiting for a data change.
export const HEALTH_KEY = "health";

export interface LiveStore {
  get<T>(resource: ResourceDefinition<T>, apiClient: HeadscaleClient): Promise<Snapshot<T>>;
  refresh<T>(resource: ResourceDefinition<T>, apiClient: HeadscaleClient): Promise<void>;
  notifyMachineSettings(): void;
  getVersions(): Record<string, string>;
  subscribe(listener: ChangeListener): () => void;
  dispose(): void;
}

export function createLiveStore(resources: ResourceDefinition<unknown>[]): LiveStore {
  const snapshots = new Map<string, Snapshot<unknown>>();
  const serializedCache = new Map<string, string>();
  const listeners = new Set<ChangeListener>();
  const intervals = new Map<string, ReturnType<typeof setInterval>>();
  let storedApiClient: HeadscaleClient | undefined;
  let versionCounter = 0;
  let isReachable = true;
  let healthVersion = String(++versionCounter);

  function notifyListeners(resourceKey: string, version: string) {
    for (const listener of listeners) {
      listener(resourceKey, version);
    }
  }

  function setReachable(next: boolean) {
    if (next === isReachable) {
      return;
    }

    isReachable = next;
    healthVersion = String(++versionCounter);
    log.info("api", "Live store: Headscale is %s", next ? "reachable again" : "unreachable");
    notifyListeners(HEALTH_KEY, healthVersion);
  }

  async function fetchResource(
    resource: ResourceDefinition<unknown>,
    apiClient: HeadscaleClient,
  ): Promise<void> {
    let data: unknown;
    try {
      data = await resource.fetch(apiClient);
    } catch (error) {
      // Thrown API failures carry the connection error in `data`.
      if (typeof error === "object" && error !== null && "data" in error) {
        if (isConnectionError(error.data)) {
          setReachable(false);
        }
      }

      throw error;
    }

    // Neither optional reports nor local Agent samples establish Headscale reachability.
    if (resource !== derpResource && resource.key !== "traffic" && resource.key !== "probes")
      setReachable(true);
    const json = JSON.stringify(data);
    const previousJson = serializedCache.get(resource.key);

    if (previousJson === json) {
      log.debug("api", "Live store: %s unchanged", resource.key);
      return;
    }

    const version = String(++versionCounter);
    serializedCache.set(resource.key, json);

    const snapshot: Snapshot<unknown> = {
      data,
      version,
      fetchedAt: Date.now(),
    };

    snapshots.set(resource.key, snapshot);
    log.debug("api", "Live store: %s updated (v%s)", resource.key, version);

    if (previousJson !== undefined) {
      notifyListeners(resource.key, version);
    }
  }

  function ensurePolling(resource: ResourceDefinition<unknown>) {
    if (intervals.has(resource.key)) {
      return;
    }

    const interval = setInterval(async () => {
      if (!storedApiClient) {
        return;
      }

      try {
        await fetchResource(resource, storedApiClient);
      } catch (error) {
        log.error("api", "Live store: failed to poll %s", resource.key, error);
      }
    }, resource.pollInterval);

    intervals.set(resource.key, interval);
    log.debug(
      "api",
      "Live store: started polling %s every %dms",
      resource.key,
      resource.pollInterval,
    );
  }

  function findResource(key: string): ResourceDefinition<unknown> | undefined {
    return resources.find((r) => r.key === key);
  }

  return {
    async get<T>(
      resource: ResourceDefinition<T>,
      apiClient: HeadscaleClient,
    ): Promise<Snapshot<T>> {
      storedApiClient = apiClient;
      const def = findResource(resource.key);
      if (!def) {
        throw new Error(`LiveStore: unknown resource "${resource.key}"`);
      }

      // Poll even if this first fetch fails, so a cold start with Headscale
      // down still notices when it comes back.
      ensurePolling(def);
      if (!snapshots.has(resource.key)) {
        await fetchResource(def, apiClient);
      }

      return snapshots.get(resource.key) as Snapshot<T>;
    },

    async refresh<T>(resource: ResourceDefinition<T>, apiClient: HeadscaleClient): Promise<void> {
      storedApiClient = apiClient;
      const def = findResource(resource.key);
      if (!def) {
        throw new Error(`LiveStore: unknown resource "${resource.key}"`);
      }

      await fetchResource(def, apiClient);
    },

    // Local SSH observations change without changing the Headscale node snapshot.
    notifyMachineSettings() {
      notifyListeners("machine-settings", String(++versionCounter));
    },

    getVersions(): Record<string, string> {
      const versions: Record<string, string> = { [HEALTH_KEY]: healthVersion };
      for (const [key, snapshot] of snapshots) {
        versions[key] = snapshot.version;
      }
      return versions;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    dispose() {
      for (const interval of intervals.values()) {
        clearInterval(interval);
      }
      intervals.clear();
      snapshots.clear();
      serializedCache.clear();
      listeners.clear();
      storedApiClient = undefined;
    },
  };
}
