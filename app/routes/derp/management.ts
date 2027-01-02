import { createHash } from "node:crypto";

import { and, desc, eq } from "drizzle-orm";
import type { RouterContextProvider } from "react-router";
import * as v from "valibot";

import {
  agentsContext,
  appConfigContext,
  authContext,
  dbContext,
  derpWriteContext,
  headscaleConfigContext,
  headscaleContext,
  integrationContext,
  requestApiContext,
} from "~/server/context";
import { derpDeployments as table } from "~/server/db/schema";
import { probeDerp } from "~/server/derp-probe";
import type { HeadscaleClient } from "~/server/headscale/api";
import { gte } from "~/server/headscale/api/server-version";
import { derpResource } from "~/server/headscale/live-store";
import { ActionError, createAction } from "~/server/web/actions";
import { Capabilities } from "~/server/web/roles";
import {
  changeDerpPolicy,
  checkedRelay,
  DerpPolicyError,
  readDerpPolicy,
  setDerpPreference,
  validDerpHost,
  type Change,
  type Region,
} from "~/utils/derp-policy";
import { ok } from "~/utils/form";
import { buildRelayMap, relayRegion } from "~/utils/mikrotik-deployment";

import type { Route } from "./+types/overview";

const read = Capabilities.read_network | Capabilities.read_policy;
const write = read | Capabilities.write_network | Capabilities.write_policy;

async function snapshot(context: Readonly<RouterContextProvider>, api: HeadscaleClient) {
  const config = context.get(appConfigContext).headscale;
  const url = config.public_url ?? config.url;
  const agent = context.get(agentsContext);
  const embedded = context.get(headscaleConfigContext).getEmbeddedDerpRegionId();
  // Read the current map before the policy so a stale polling cache can't hide collisions.
  const report = await derpResource.fetch(api);
  const live =
    typeof report === "string"
      ? agent.state === "enabled"
        ? agent.value.derp()?.regions
        : undefined
      : report.regions;
  // Keep observed map membership separate from synthetic embedded and policy rows.
  const source = typeof report !== "string" ? "headscale" : live ? "agent" : report;
  const samples = new Map<number, { count: number; latest: number }>();
  if (typeof report !== "string") {
    for (const device of Object.values(report.reports)) {
      const seen = new Set(
        Object.keys(device.latency ?? {}).map((key) => Number(key.split("-")[0])),
      );
      for (const id of seen) {
        const previous = samples.get(id);
        samples.set(id, {
          count: (previous?.count ?? 0) + 1,
          latest: Math.max(previous?.latest ?? 0, Date.parse(device.receivedAt ?? "") || 0),
        });
      }
    }
  }
  const reported: Region[] = (live ?? []).map(({ id, code, name, servers }) => ({
    id,
    code,
    name,
    servers,
    source: id === embedded ? "embedded" : "reported",
    editable: false,
  }));
  if (embedded && !reported.some((r) => r.id === embedded)) {
    reported.push({
      id: embedded,
      code: "",
      name: "Headscale",
      servers: 1,
      source: "embedded",
      editable: false,
    });
  }
  const current = await api.policy.get().catch(() => null);
  let policy: ReturnType<typeof readDerpPolicy> | undefined;
  let reason: string | null = null;
  try {
    if (!current?.policy?.trim())
      throw new DerpPolicyError(
        "An existing ACL policy is required. Check the Headscale policy API.",
      );
    policy = readDerpPolicy(current.policy, url);
    if (!current.updatedAt || !Number.isFinite(current.updatedAt.getTime()))
      reason = "The ACL policy is read-only.";
    else if (
      !policy.hasMap &&
      !gte(context.get(headscaleContext).version, "0.30.0") &&
      typeof report === "string"
    )
      reason = "This Headscale version does not support derpMap policies.";
    else if (!live)
      reason = "The current DERP map is unavailable. Region conflicts cannot be checked.";
    else if (new Set(reported.map((r) => r.id)).size !== reported.length)
      reason = "The reported DERP map has duplicate region IDs.";
  } catch (error) {
    if (!(error instanceof DerpPolicyError)) throw error;
    reason = error.message;
  }
  const revision = policy ? createHash("sha256").update(policy.text).digest("hex") : "";
  const eligible = new Set(
    typeof report === "string"
      ? []
      : report.regions.filter((r) => r.canPrefer && !r.noMeasure && r.servers > 0).map((r) => r.id),
  );
  const observed = (live ?? []).map(({ id, code, servers, noMeasure }) => ({
    id,
    code,
    servers,
    noMeasure,
    canPrefer: eligible.has(id),
    sample: samples.get(id),
  }));
  const hs = context.get(headscaleConfigContext);
  const officialSource = await hs.getOfficialDerpState();
  const canDisableOfficialSource =
    officialSource.hasEmbedded ||
    officialSource.hasPaths ||
    officialSource.customUrls > 0 ||
    (policy?.active ?? 0) > 0;
  const files =
    source === "headscale" &&
    new Set(reported.map((r) => r.id)).size === reported.length &&
    (!current?.policy?.trim() ? hs.noPolicyFile() || current !== null : policy && !policy.omit) &&
    (!current?.updatedAt || !Number.isFinite(current.updatedAt.getTime())) &&
    (await hs.derpRevision(config.derp_map_dir));
  const publishMode = !reason
    ? ("policy" as const)
    : files && context.get(integrationContext)
      ? ("file" as const)
      : null;
  const publishRevision = files
    ? createHash("sha256")
        .update(files + revision)
        .digest("hex")
    : revision;
  return {
    url,
    policy,
    reported,
    revision,
    reason,
    source,
    observed,
    report: typeof report === "string" ? null : report,
    supportsPreferences: typeof report !== "string" && report.supportsDerpPreferences === true,
    files,
    publishMode,
    publishRevision,
    officialSource,
    canDisableOfficialSource,
  };
}

async function preview(
  context: Readonly<RouterContextProvider>,
  state: Awaited<ReturnType<typeof snapshot>>,
) {
  if (!state.policy || state.reason || !state.report) return null;
  return context.get(headscaleConfigContext).previewDerpImport({
    policy: state.policy,
    reported: state.reported,
    supportsScores: state.supportsPreferences,
    remoteDir: context.get(appConfigContext).headscale.derp_map_dir,
  });
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const auth = context.get(authContext);
  const principal = await auth.requireCapability(request, read);
  const { api } = await context.get(requestApiContext)(request);
  const state = await snapshot(context, api);
  const reason = auth.can(principal, write)
    ? state.reason
    : "You need network and policy write access to edit regions.";
  const machines =
    state.supportsPreferences && auth.can(principal, Capabilities.read_machines)
      ? await api.nodes.list()
      : [];
  const devices = machines.map((machine) => ({
    id: String(machine.id),
    name: machine.givenName || machine.name,
    address: machine.ipAddresses?.[0],
    online: machine.online,
    home: state.report?.reports[machine.nodeKey]?.homeDerp || null,
    preference: state.policy?.preferences[machine.id] ?? null,
  }));
  let importError: string | null = null;
  const plan = reason
    ? null
    : await preview(context, state).catch((error) => {
        importError =
          error instanceof DerpPolicyError ? error.message : "Failed to read mounted DERP files.";
        return null;
      });
  const merged = new Map(state.reported.map((r) => [r.id, r]));
  for (const region of state.policy?.regions ?? []) {
    const editable = !reason && region.editable && merged.get(region.id)?.source !== "embedded";
    merged.set(region.id, { ...region, editable });
  }
  const canWrite = auth.can(principal, write);
  return {
    url: state.url,
    canCheck: canWrite,
    devices,
    supportsPreferences: state.supportsPreferences,
    scores: state.policy?.scores ?? {},
    importError: importError as string | null,
    importPlan: plan
      ? {
          revision: plan.revision,
          files: plan.files,
          regions: plan.regions,
          endpoints: plan.endpoints,
          scores: plan.scores,
        }
      : null,
    source: state.source,
    publishMode: canWrite ? state.publishMode : null,
    publishRevision: state.publishRevision,
    hasIntegration: !!context.get(integrationContext),
    officialSource: {
      enabled: state.officialSource.enabled,
      customUrls: state.officialSource.customUrls,
      canToggle: canWrite && state.officialSource.writable && !!state.officialSource.revision,
      canDisable: state.canDisableOfficialSource,
      revision: canWrite ? (state.officialSource.revision ?? "") : "",
      reason: !canWrite ? ("permission" as const) : state.officialSource.reason,
      policyOmitsDefaults: state.policy?.omit === true,
      autoRestart: !!context.get(integrationContext),
    },
    observed: state.observed,
    refreshed: Date.now(),
    deployments: (
      await context.get(dbContext).select().from(table).orderBy(desc(table.updated))
    ).map(({ tokenHash: _secret, ...record }) => record),
    writable: !reason,
    revision: state.revision,
    regions: [...merged.values()].sort((a, b) => a.id - b.id),
    reason,
  };
}

const target = {
  revision: v.string(),
  region: v.pipe(v.string(), v.regex(/^9\d{2}$/, "Use a region ID from 900 to 999.")),
};
const port = v.pipe(
  v.string(),
  v.regex(/^[1-9]\d{0,4}$/, "Enter a port from 1 to 65535."),
  v.transform(Number),
  v.maxValue(65535),
);
const platformField = v.picklist(["mikrotik", "linux"]);
const fields = {
  ...target,
  platform: v.optional(platformField),
  hostname: v.string(),
  port: v.pipe(
    port,
    v.check((value) => value !== 80, "Port 80 cannot be used for DERP TLS."),
  ),
  stunPort: port,
  canPort80: v.pipe(
    v.picklist(["true", "false"]),
    v.transform((value) => value === "true"),
  ),
};

// The policy API has no conditional PUT. Reject overlapping edits on this server
// and check the whole document again immediately before writing.
async function save(
  context: Readonly<RouterContextProvider>,
  api: HeadscaleClient,
  change:
    | (Change & { revision: string })
    | { intent: "importDerp"; revision: string }
    | { intent: "preferDerp"; revision: string; node: string; region: string }
    | {
        intent: "publishChecked";
        id: string;
        checked: string;
        revision: string;
        mode: "file" | "policy";
      },
) {
  const writeState = context.get(derpWriteContext);
  if (writeState.pending)
    throw new ActionError("Another DERP update is in progress. Reload and retry.", 409);
  writeState.pending = true;
  try {
    const state = await snapshot(context, api);
    const { policy, revision, reason, reported } = state;
    if (change.intent === "publishChecked") {
      if (state.publishMode !== change.mode || state.publishRevision !== change.revision)
        throw new ActionError("Publication settings changed. Refresh before retrying.", 409);
      const row = context.get(dbContext).select().from(table).where(eq(table.id, change.id)).get();
      if (
        !row ||
        writeState.probing ||
        String(row.checked) !== change.checked ||
        !checkedRelay(row, Date.now())
      )
        throw new ActionError("Run all four public checks again before publishing.", 409);
      const { region, hostname, port, stunPort, protocol } = row;
      const create = {
        intent: "create" as const,
        region: String(region),
        hostname,
        port,
        stunPort,
        canPort80: protocol === "https" && port === 443,
        platform: row.platform,
        revision,
      };
      if (change.mode === "file") {
        const integration = context.get(integrationContext);
        if (!state.files || !integration)
          throw new ActionError("File publishing is unavailable.", 403);
        // Apply the same host, reserved ID and code checks without writing the ACL.
        changeDerpPolicy(policy ?? readDerpPolicy("{}", state.url), create, reported);
        const yaml = buildRelayMap({
          region: String(region),
          hostname,
          port: String(port),
          stunPort: String(stunPort),
          wan: "",
          protocol,
          platform: create.platform,
        });
        await context.get(headscaleConfigContext).addRegionFile({
          region,
          yaml,
          revision: state.files,
          remoteDir: context.get(appConfigContext).headscale.derp_map_dir,
          restart: () => integration.onConfigChange(context.get(headscaleContext)),
          visible: async () => {
            const report = await derpResource.fetch(api);
            return (
              typeof report !== "string" &&
              report.regions.some(
                (r) =>
                  r.id === region &&
                  r.code === relayRegion(region, row.platform).code &&
                  r.servers === 1,
              )
            );
          },
        });
        return ok("DERP Map updated");
      }
      change = create;
    }
    if (!policy || reason) throw new ActionError(reason ?? "Policy unavailable.", 403);
    let next: string;
    if (change.intent === "importDerp") {
      const plan = await preview(context, state);
      if (!plan || plan.revision !== change.revision)
        throw new ActionError("DERP files or policy changed. Refresh and review the import.", 409);
      next = plan.next;
    } else {
      if (revision !== change.revision)
        throw new ActionError("The policy changed. Reload and retry.", 409);
      if (change.intent === "preferDerp") {
        if (!state.supportsPreferences)
          throw new ActionError("Upgrade Headscale for device preferences.", 403);
        const nodeId = change.node;
        const region = change.region === "auto" ? null : Number(change.region);
        if (region !== null && !state.observed.some((r) => r.id === region && r.canPrefer))
          throw new ActionError("Choose a measurable DERP region.", 409);
        if (!(await api.nodes.list()).some((n) => String(n.id) === nodeId))
          throw new ActionError("Device no longer exists.", 409);
        next = setDerpPreference(policy, nodeId, region);
      } else next = changeDerpPolicy(policy, change, reported);
    }
    if ((await api.policy.get()).policy !== policy.text)
      throw new ActionError("The policy changed. Reload and retry.", 409);
    // A policy write can precede propagation. The page shows map membership separately.
    if (next === policy.text) throw new ActionError("No changes to save.");
    await api.policy.set(next);
    return ok("DERP policy updated");
  } catch (error) {
    if (error instanceof DerpPolicyError) throw new ActionError(error.message);
    throw error;
  } finally {
    writeState.pending = false;
  }
}

const endpoint = {
  region: v.pipe(v.string(), v.regex(/^[1-9]\d{0,4}$/), v.transform(Number), v.maxValue(65535)),
  hostname: v.string(),
  port: fields.port,
  stunPort: port,
};

type Endpoint = v.InferOutput<v.ObjectSchema<typeof endpoint, undefined>>;

async function record(
  context: Readonly<RouterContextProvider>,
  input: Endpoint & {
    token?: string;
    protocol?: "http" | "https";
    platform?: typeof table.$inferSelect.platform;
  },
  intent: "track" | "check" | "forget",
) {
  const { hostname, region, port, stunPort, token, protocol, platform } = input;
  if (token && platform === "linux")
    throw new ActionError("Only RouterOS installers can report progress.");
  const id = [region, hostname, port, stunPort].join(":");
  const db = context.get(dbContext);
  if (context.get(derpWriteContext).pending)
    throw new ActionError("Another DERP update is in progress. Reload and retry.", 409);
  if (intent === "forget") {
    await db.delete(table).where(eq(table.id, id));
    return ok();
  }
  const config = context.get(appConfigContext).headscale;
  if (!validDerpHost(hostname, config.public_url ?? config.url))
    throw new ActionError("Use a dedicated public DERP hostname.");
  const state = context.get(derpWriteContext);
  const now = Date.now();
  if (intent === "check" && (state.probing || state.nextProbe > now))
    throw new ActionError("A check is running or was just requested. Retry in 10 seconds.", 429);
  const tokenHash = token ? createHash("sha256").update(token).digest("hex") : null;
  const install = tokenHash
    ? { tokenHash, expires: now + 3600000, stage: 0, failed: false, result: null, checked: null }
    : {};
  try {
    db.transaction((tx) => {
      const rows = tx
        .select({ id: table.id, protocol: table.protocol, platform: table.platform })
        .from(table)
        .all();
      const current = rows.find((row) => row.id === id);
      if (rows.length >= 100 && !current)
        throw new ActionError("Remove an old deployment before adding another.");
      const changed =
        current &&
        ((protocol && current.protocol !== protocol) ||
          (platform && current.platform !== platform));
      const reset = changed
        ? { checked: null, result: null, tokenHash: null, expires: null, stage: 0, failed: false }
        : {};
      tx.insert(table)
        .values({
          id,
          hostname,
          region,
          port,
          stunPort,
          protocol,
          platform,
          updated: now,
          ...install,
        })
        .onConflictDoUpdate({
          target: table.id,
          set: {
            updated: now,
            ...(protocol ? { protocol } : {}),
            ...(platform ? { platform } : {}),
            ...reset,
            ...install,
            ...(intent === "check" ? { checked: null, result: null } : {}),
          },
        })
        .run();
    });
  } catch (error) {
    if (error instanceof ActionError) throw error;
    throw new ActionError("Could not save this deployment. Retry with a new script.", 409);
  }
  if (intent === "track") return ok();
  state.nextProbe = now + 10000;
  state.probing = true;
  try {
    const result = await probeDerp({ hostname, port, stunPort });
    const checked = Date.now();
    // A newer check, fresh installer or removal supersedes an in-flight result.
    const saved = await db
      .update(table)
      .set({ checked, result })
      .where(and(eq(table.id, id), eq(table.updated, now)))
      .returning({ id: table.id });
    if (!saved.length)
      throw new ActionError("Deployment changed during the check. Please retry.", 409);
    return ok();
  } catch (error) {
    if (error instanceof ActionError) throw error;
    throw new ActionError("The relay check was interrupted. Please retry.", 503);
  } finally {
    state.probing = false;
  }
}

async function toggleOfficialSource(
  context: Readonly<RouterContextProvider>,
  api: HeadscaleClient,
  enabled: boolean,
  revision: string,
) {
  const writeState = context.get(derpWriteContext);
  if (writeState.pending)
    throw new ActionError("Another DERP update is in progress. Reload and retry.", 409);
  writeState.pending = true;
  try {
    const state = await snapshot(context, api);
    if (!state.officialSource.writable) {
      if (state.officialSource.reason === "changed")
        throw new ActionError("Configuration changed. Refresh before updating.", 409);
      if (state.officialSource.reason === "malformed")
        throw new ActionError("Headscale derp.urls configuration format is unsupported.", 400);
      throw new ActionError("The Headscale configuration is read-only.", 403);
    }
    const integration = context.get(integrationContext);
    const { restarted } = await context.get(headscaleConfigContext).setOfficialDerpSource({
      enabled,
      revision,
      hasPolicyRegions: (state.policy?.active ?? 0) > 0,
      restart: integration
        ? () => integration.onConfigChange(context.get(headscaleContext))
        : undefined,
    });
    if (restarted) {
      await derpResource.fetch(api).catch(() => undefined);
      return ok(enabled ? "Official DERP source enabled" : "Official DERP source disabled");
    }
    return ok(
      enabled
        ? "Official DERP source enabled. Restart Headscale to apply."
        : "Official DERP source disabled. Restart Headscale to apply.",
    );
  } finally {
    writeState.pending = false;
  }
}

export const action = createAction({
  capability: write,
  async setup({ request, context }) {
    const { principal, api } = await context.get(requestApiContext)(request);
    return { principal, api, context };
  },
  intents: {
    importDerp: {
      fields: { revision: v.string() },
      handler: (input, { context, api }) => save(context, api, { ...input, intent: "importDerp" }),
    },
    preferDerp: {
      capability: Capabilities.read_machines,
      fields: {
        revision: v.string(),
        node: v.pipe(v.string(), v.regex(/^[1-9]\d{0,19}$/)),
        region: v.pipe(v.string(), v.regex(/^(auto|[1-9]\d{0,4})$/)),
      },
      handler: (input, { context, api }) => save(context, api, { ...input, intent: "preferDerp" }),
    },
    toggleOfficialSource: {
      fields: {
        enabled: v.pipe(
          v.picklist(["true", "false"]),
          v.transform((value) => value === "true"),
        ),
        revision: v.string(),
      },
      handler: (input, { context, api }) =>
        toggleOfficialSource(context, api, input.enabled, input.revision),
    },
    publishChecked: {
      fields: {
        id: v.string(),
        checked: v.string(),
        revision: v.string(),
        mode: v.picklist(["file", "policy"]),
      },
      handler: (input, { context, api }) =>
        save(context, api, { ...input, intent: "publishChecked" }),
    },
    track: {
      fields: {
        ...endpoint,
        platform: v.optional(platformField, "mikrotik"),
        protocol: v.optional(v.picklist(["http", "https"])),
        token: v.optional(v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/))),
      },
      handler: (input, { context }) => record(context, input, "track"),
    },
    check: {
      fields: { ...endpoint, platform: v.optional(platformField) },
      handler: (input, { context }) => record(context, input, "check"),
    },
    forget: { fields: endpoint, handler: (input, { context }) => record(context, input, "forget") },
    create: {
      fields,
      handler: (input, { context, api }) => save(context, api, { ...input, intent: "create" }),
    },
    update: {
      fields,
      handler: (input, { context, api }) => save(context, api, { ...input, intent: "update" }),
    },
    remove: {
      fields: target,
      handler: (input, { context, api }) => save(context, api, { ...input, intent: "remove" }),
    },
  },
});
