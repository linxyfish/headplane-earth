import { createHash } from "node:crypto";
import { constants, open, readFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { applyEdits, findNodeAtLocation, getNodeValue, modify } from "jsonc-parser";
import * as v from "valibot";
import { parseDocument } from "yaml";

import { DerpPolicyError, readDerpPolicy, validDerpHost, type Region } from "~/utils/derp-policy";
import { validRegion } from "~/utils/mikrotik-deployment";

import type { FileConfig } from "./derp-file";

export interface ImportInput {
  policy: ReturnType<typeof readDerpPolicy>;
  remoteDir?: string;
  reported: Region[];
  supportsScores: boolean;
}

const id = v.pipe(v.number(), v.integer(), v.minValue(900), v.maxValue(999));
const name = v.pipe(v.string(), v.nonEmpty());
const port = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(65535));
const node = v.strictObject({
  Name: name,
  RegionID: id,
  HostName: name,
  DERPPort: v.optional(port),
  STUNPort: v.optional(v.union([port, v.literal(-1)])),
  IPv4: v.optional(v.string()),
  IPv6: v.optional(v.string()),
  STUNOnly: v.optional(v.boolean()),
  CanPort80: v.optional(v.boolean()),
  CertName: v.optional(v.string()),
  InsecureForTests: v.optional(v.literal(false)),
});
const region = v.strictObject({
  RegionID: id,
  RegionCode: name,
  RegionName: name,
  Latitude: v.optional(v.number()),
  Longitude: v.optional(v.number()),
  Avoid: v.optional(v.boolean()),
  NoMeasureNoHome: v.optional(v.boolean()),
  Nodes: v.pipe(v.array(node), v.nonEmpty()),
});
const map = v.strictObject({
  Regions: v.optional(v.record(v.string(), region), {}),
  HomeParams: v.optional(
    v.strictObject({
      RegionScore: v.record(v.string(), v.pipe(v.number(), v.finite(), v.gtValue(0))),
    }),
  ),
});
const names = new Map(
  [
    ...Object.keys(node.entries),
    ...Object.keys(region.entries),
    "Regions",
    "HomeParams",
    "RegionScore",
  ].map((key) => [key.toLowerCase(), key]),
);

// Headscale YAML uses lowercase field names, policy JSON uses Go field names.
function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize);
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = Object.create(null);
  for (const [key, val] of Object.entries(value)) {
    const field = names.get(key.toLowerCase()) ?? key;
    if (Object.hasOwn(out, field) || (!names.has(key.toLowerCase()) && !validRegion(key)))
      throw new DerpPolicyError("Unknown or duplicate DERP field.");
    out[field] = normalize(val);
  }
  return out;
}

async function readMap(path: string) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024) throw new Error();
    const raw = await handle.readFile("utf8");
    const doc = parseDocument(raw);
    if (doc.errors.length || doc.warnings.length) throw new Error();
    return { raw, data: v.parse(map, normalize(doc.toJS({ maxAliasCount: 0 }))) };
  } finally {
    await handle.close();
  }
}

// The server resolves configured siblings of the mounted config. No request
// parameter can select a path. Keep the files intact as a rollback source.
export async function previewDerpImport(config: FileConfig, input: ImportInput) {
  if (!config.path || config.access === "no" || !config.document) return null;
  const { policy, reported, remoteDir, supportsScores } = input;
  const dir = dirname(config.path);
  const paths = config.document.getIn(["derp", "paths"], true);
  if (!paths) return null;
  const raw = await readFile(config.path, "utf8");
  const doc = parseDocument(raw);
  if (doc.errors.length || !isDeepStrictEqual(doc.toJSON(), config.config))
    throw new DerpPolicyError("Configuration changed. Reload Headplane before importing.");
  const sources = doc.toJSON().derp.paths;
  if (!Array.isArray(sources) || sources.length > 100)
    throw new DerpPolicyError("Invalid derp.paths.");
  const hash = createHash("sha256").update(policy.text).update("\0").update(raw);
  const files: string[] = [];
  const regions: number[] = [];
  const scores: Record<string, number> = {};
  const seen = new Set<string>();
  const seenScores = new Set<string>();
  const endpoints: Record<string, string[]> = {};
  const used = [...reported, ...policy.regions];
  let next = policy.text;
  function insert(path: string[], value: unknown) {
    next = applyEdits(next, modify(next, path, value, { getInsertionIndex: () => 0 }));
  }
  for (const source of sources) {
    if (
      typeof source !== "string" ||
      !/\.ya?ml$/i.test(source) ||
      (isAbsolute(source)
        ? join(remoteDir ?? dir, basename(source)) !== source
        : basename(source) !== source)
    )
      throw new DerpPolicyError("Mount DERP YAML files next to the Headscale configuration.");
    const file = basename(source);
    const { raw: text, data } = await readMap(join(dir, file)).catch(() => {
      throw new DerpPolicyError(
        "Cannot safely read DERP YAML. Check mounted files and supported fields.",
      );
    });
    hash.update("\0").update(text);
    files.push(file);
    for (const [key, r] of Object.entries(data.Regions)) {
      if (
        seen.has(key) ||
        String(r.RegionID) !== key ||
        r.Nodes.some(
          (n) =>
            n.RegionID !== r.RegionID ||
            !validDerpHost(n.HostName, policy.server) ||
            n.DERPPort === 80,
        ) ||
        r.Nodes.every((n) => n.STUNOnly)
      )
        throw new DerpPolicyError("Invalid or duplicate relay region #" + key);
      seen.add(key);
      const existing = policy.entries && findNodeAtLocation(policy.entries, [key]);
      if (existing && isDeepStrictEqual(JSON.parse(JSON.stringify(getNodeValue(existing))), r))
        continue;
      const matching = reported.find((item) => item.id === r.RegionID);
      if (
        existing ||
        policy.omit ||
        !matching ||
        matching.source === "embedded" ||
        matching.code !== r.RegionCode ||
        matching.servers !== r.Nodes.length ||
        used.some(
          (item) =>
            item.id !== r.RegionID && item.code.toLowerCase() === r.RegionCode.toLowerCase(),
        ) ||
        r.Nodes.some((n) => policy.hosts.has(n.HostName))
      )
        throw new DerpPolicyError("Conflicting or inactive DERP region #" + key);
      endpoints[key] = r.Nodes.map(
        (n) =>
          n.Name +
          " · " +
          n.HostName +
          (n.STUNOnly ? " · STUN" : ":" + (n.DERPPort || 443)) +
          (n.STUNPort === -1 ? "" : " · UDP " + (n.STUNPort || 3478)),
      );
      regions.push(r.RegionID);
      insert(["derpMap", "Regions", key], r);
    }
    for (const [key, value] of Object.entries(data.HomeParams?.RegionScore ?? {})) {
      if (!supportsScores) continue;
      if (seenScores.has(key)) throw new DerpPolicyError("Duplicate DERP score #" + key);
      seenScores.add(key);
      if (policy.scores[key] === value) continue;
      if (policy.scores[key] !== undefined || !reported.some((r) => r.id === Number(key)))
        throw new DerpPolicyError("Conflicting or inactive DERP score #" + key);
      scores[key] = value;
      insert(["derpRegionScores", key], value);
    }
  }
  if (next === policy.text) return null;
  readDerpPolicy(next, policy.server);
  return { next, regions, endpoints, scores, files, revision: hash.update(next).digest("hex") };
}
