import {
  applyEdits,
  createScanner,
  findNodeAtLocation,
  getNodeValue,
  modify,
  type Node,
  type ParseError,
  parseTree,
  SyntaxKind,
} from "jsonc-parser";
import * as v from "valibot";

import { relayRegion, validHostname, type RelayPlatform } from "./mikrotik-deployment";

export class DerpPolicyError extends Error {}

// Only an all-green result for this exact deployment can use the shortcut.
export function checkedRelay(
  row: {
    checked: number | null;
    result: Record<"dns" | "tls" | "https" | "stun", { status: string }> | null;
  },
  now: number,
) {
  return (
    row.checked !== null &&
    now >= row.checked &&
    now - row.checked < 15 * 60_000 &&
    (["dns", "tls", "https", "stun"] as const).every((key) => row.result?.[key]?.status === "ok")
  );
}

export interface Region {
  id: number;
  code: string;
  name: string;
  servers: number;
  source: "policy" | "reported" | "embedded";
  editable: boolean;
  hostname?: string;
  port?: number;
  stunPort?: number;
  canPort80?: boolean;
}

interface Endpoint {
  hostname: string;
  port: number;
  stunPort: number;
  canPort80: boolean;
}

export type Change = { region: string } & (
  | { intent: "remove" }
  | ({ intent: "create" | "update" } & Endpoint & { platform?: RelayPlatform })
);

export function validDerpHost(host: string, server: string) {
  return validHostname(host, server) && !/(^|\.)tailscale\.com$/i.test(host);
}

const port = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(65535));
const relay = v.object({
  RegionID: v.number(),
  HostName: v.string(),
  DERPPort: v.optional(port, 0),
  STUNPort: v.optional(port, 0),
  CanPort80: v.optional(v.boolean(), false),
  STUNOnly: v.optional(v.literal(false)),
  IPv4: v.optional(v.literal("")),
  IPv6: v.optional(v.literal("")),
  CertName: v.optional(v.literal("")),
  InsecureForTests: v.optional(v.literal(false)),
});

// Headscale decodes struct keys case-insensitively, while JSONC paths are exact.
// Never append a second spelling or select one of two matching properties.
function checkObject(node: Node, fields: string[]) {
  if (node.type !== "object") throw new DerpPolicyError("Expected a policy object.");
  const seen = new Set<string>();
  for (const property of node.children ?? []) {
    const key: string = property.children![0].value;
    const lower = key.toLowerCase();
    const canonical = fields.find((field) => field.toLowerCase() === lower);
    if (seen.has(lower) || (canonical && canonical !== key)) {
      throw new DerpPolicyError("Ambiguous policy keys. Resolve them in the ACL editor first.");
    }
    seen.add(lower);
  }
}

export function readDerpPolicy(text: string, server: string) {
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, { allowTrailingComma: true });
  if (!root || errors.length)
    throw new DerpPolicyError("An existing valid ACL policy is required.");
  checkObject(root, ["derpMap", "derpNodePreferences", "derpRegionScores"]);
  function numericMap(field: string, preference: boolean) {
    const node = findNodeAtLocation(root!, [field]);
    const result: Record<string, number> = {};
    if (!node) return result;
    checkObject(node, []);
    for (const property of node.children ?? []) {
      const [key, value] = property.children!;
      if (
        !/^[1-9]\d*$/.test(key.value) ||
        value.type !== "number" ||
        !Number.isFinite(value.value) ||
        value.value <= 0 ||
        (preference && (!Number.isInteger(value.value) || value.value > 65535))
      )
        throw new DerpPolicyError("Invalid " + field + " in the policy.");
      result[key.value] = value.value;
    }
    return result;
  }
  const preferences = numericMap("derpNodePreferences", true);
  const scores = numericMap("derpRegionScores", false);
  const map = findNodeAtLocation(root, ["derpMap"]);
  if (map) checkObject(map, ["Regions", "OmitDefaultRegions"]);
  const omit = map && findNodeAtLocation(map, ["OmitDefaultRegions"]);
  if (omit && omit.type !== "boolean") throw new DerpPolicyError("Invalid OmitDefaultRegions.");
  const entries = map && findNodeAtLocation(map, ["Regions"]);
  if (entries) checkObject(entries, []);
  const regions: Region[] = [];
  const hosts = new Map<string, number>();
  let active = 0;
  for (const property of entries?.children ?? []) {
    const [key, value] = property.children!;
    const id = Number(key.value);
    if (!Number.isSafeInteger(id) || id < 1 || String(id) !== key.value) {
      throw new DerpPolicyError("Invalid DERP region ID in the policy.");
    }
    // A null entry suppresses a configured region and still reserves its ID.
    if (value.type === "null") {
      regions.push({
        id,
        code: "",
        name: "Disabled",
        servers: 0,
        source: "policy",
        editable: false,
      });
      continue;
    }
    active++;
    checkObject(value, ["RegionID", "RegionCode", "RegionName", "Nodes"]);
    const nodes = findNodeAtLocation(value, ["Nodes"]);
    if (nodes?.type !== "array") throw new DerpPolicyError("Invalid DERP nodes in the policy.");
    const { RegionID, RegionCode, RegionName, Nodes } = getNodeValue(value);
    const region: Region = {
      id,
      code: typeof RegionCode === "string" ? RegionCode : "",
      name: typeof RegionName === "string" ? RegionName : String(id),
      servers: Nodes.length,
      source: "policy",
      editable: false,
    };
    regions.push(region);
    for (const node of nodes.children ?? []) {
      checkObject(node, [
        "RegionID",
        "HostName",
        "DERPPort",
        "STUNPort",
        "CanPort80",
        "STUNOnly",
        "IPv4",
        "IPv6",
        "CertName",
        "InsecureForTests",
      ]);
      const host = findNodeAtLocation(node, ["HostName"])?.value;
      if (typeof host === "string") {
        const normalized = host.toLowerCase().replace(/\.$/, "");
        hosts.set(normalized, hosts.has(normalized) ? -1 : id);
      }
    }
    if (id < 900 || id > 999 || id !== RegionID || Nodes.length !== 1) continue;
    const parsed = v.safeParse(relay, Nodes[0]);
    if (!parsed.success || parsed.output.RegionID !== id) continue;
    const node = parsed.output;
    if (node.DERPPort === 80 || !validDerpHost(node.HostName, server)) continue;
    region.editable = true;
    region.hostname = node.HostName;
    region.port = node.DERPPort || 443;
    region.stunPort = node.STUNPort || 3478;
    region.canPort80 = node.CanPort80;
  }
  return {
    text,
    server,
    regions,
    hosts,
    entries,
    active,
    omit: omit?.value === true,
    hasMap: !!map,
    preferences,
    scores,
  };
}

// jsonc-parser's default removal also consumes intervening comments and can leave
// a dangling comma when deleting the only member. Remove just the two tokens.
function removeEntry(text: string, entries: Node, key: string) {
  const property = findNodeAtLocation(entries, [key])!.parent!;
  const scanner = createScanner(text, true);
  scanner.setPosition(property.offset + property.length);
  const edits = [{ offset: property.offset, length: property.length, content: "" }];
  if (scanner.scan() === SyntaxKind.CommaToken) {
    edits.push({ offset: scanner.getTokenOffset(), length: 1, content: "" });
  } else {
    const index = entries.children!.indexOf(property);
    if (index > 0) {
      const previous = entries.children![index - 1];
      scanner.setPosition(previous.offset + previous.length);
      if (scanner.scan() !== SyntaxKind.CommaToken)
        throw new DerpPolicyError("Missing region separator.");
      edits.push({ offset: scanner.getTokenOffset(), length: 1, content: "" });
    }
  }
  return applyEdits(text, edits);
}

export function setDerpPreference(
  policy: ReturnType<typeof readDerpPolicy>,
  id: string,
  region: number | null,
) {
  const path = ["derpNodePreferences", id];
  if (region === null) {
    if (!policy.preferences[id]) return policy.text;
    const entries = findNodeAtLocation(parseTree(policy.text, [], { allowTrailingComma: true })!, [
      path[0],
    ])!;
    return removeEntry(policy.text, entries, id);
  }
  return applyEdits(policy.text, modify(policy.text, path, region, { getInsertionIndex: () => 0 }));
}

export function changeDerpPolicy(
  policy: ReturnType<typeof readDerpPolicy>,
  change: Change,
  reported: Region[],
) {
  const { text, regions, entries, hosts, server } = policy;
  const id = Number(change.region);
  if (!/^9\d{2}$/.test(change.region))
    throw new DerpPolicyError("Use a region ID from 900 to 999.");
  const existing = regions.find((r) => r.id === id);
  const { code, name } = relayRegion(id, change.intent === "create" ? change.platform : undefined);
  if (change.intent === "create") {
    if ([...reported, ...regions].some((r) => r.id === id || r.code.toLowerCase() === code)) {
      throw new DerpPolicyError("This region ID or code is already in use.");
    }
  } else if (!existing?.editable || reported.some((r) => r.id === id && r.source === "embedded")) {
    throw new DerpPolicyError("Only a single-node policy region can be edited or removed.");
  }
  if (change.intent === "remove") {
    if (Object.values(policy.preferences).includes(id))
      throw new DerpPolicyError("Reset device preferences for this region before removing it.");
    if (policy.omit && policy.active === 1)
      throw new DerpPolicyError("Keep at least one region when default regions are omitted.");
    return removeEntry(text, entries!, change.region);
  }
  if (!validDerpHost(change.hostname, server))
    throw new DerpPolicyError("Use a dedicated DERP hostname outside tailscale.com.");
  if (hosts.has(change.hostname) && hosts.get(change.hostname) !== id)
    throw new DerpPolicyError("This DERP hostname is already in use.");
  const path = ["derpMap", "Regions", change.region];
  const endpoint = {
    HostName: change.hostname,
    DERPPort: change.port,
    STUNPort: change.stunPort,
    CanPort80: change.canPort80,
  };
  // Insert first so that comments following existing values stay with them.
  const options = { getInsertionIndex: () => 0 };
  if (change.intent === "create") {
    const value = {
      RegionID: id,
      RegionCode: code,
      RegionName: name,
      Nodes: [{ Name: id + "a", RegionID: id, ...endpoint }],
    };
    return applyEdits(text, modify(text, path, value, options));
  }
  let result = text;
  for (const [key, value] of Object.entries(endpoint)) {
    result = applyEdits(result, modify(result, [...path, "Nodes", 0, key], value, options));
  }
  return result;
}
