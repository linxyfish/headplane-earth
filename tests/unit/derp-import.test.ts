import { symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { parse } from "jsonc-parser";
import { expect, test } from "vitest";
import { parseDocument } from "yaml";

import { previewDerpImport } from "~/server/headscale/derp-import";
import { readDerpPolicy, setDerpPreference } from "~/utils/derp-policy";

import { tempDir } from "../support/temp";

const policy = readDerpPolicy('// keep\n{"acls":[],}', "https://control.example.com");
const source = {
  regions: {
    900: {
      regionid: 900,
      regionname: "Shanghai",
      regioncode: "sh",
      nodes: [{ regionid: 900, name: "900a", hostname: "sh.example.com" }],
    },
  },
  homeparams: { regionscore: { 900: 0.5 } },
};
async function fixture(file = "region.yaml") {
  const dir = await tempDir();
  const path = join(dir, "config.yaml");
  const config = { derp: { paths: [file] } };
  const raw = JSON.stringify(config);
  await writeFile(path, raw);
  const state = {
    document: parseDocument(raw),
    path,
    config,
    access: "ro" as const,
    writeQueue: Promise.resolve(),
  };
  const reported = [
    {
      id: 900,
      name: "Shanghai",
      code: "sh",
      editable: false,
      servers: 1,
      source: "reported" as const,
    },
  ];
  const preview = (p = policy, supportsScores = true) =>
    previewDerpImport(state, { policy: p, reported, supportsScores });
  return { preview, dir };
}

test("rejects traversals, symlinks, unhandled node fields and case aliases", async () => {
  await expect((await fixture("../region.yaml")).preview()).rejects.toThrow("Mount");
  const { dir, preview } = await fixture();
  const file = join(dir, "region.yaml");
  for (const extra of [{ unknown: true }, { RegionID: 900 }, { insecurefortests: true }]) {
    const copy = structuredClone(source);
    Object.assign(copy.regions[900].nodes[0], extra);
    await writeFile(file, JSON.stringify(copy));
    await expect(preview()).rejects.toThrow("safely");
  }
  const other = await fixture("link.yaml");
  await writeFile(file, JSON.stringify(source));
  await symlink(file, join(other.dir, "link.yaml"));
  await expect(other.preview()).rejects.toThrow("safely");
});

test("old servers import regions only, conflicting policy entries remain protected", async () => {
  const { dir, preview } = await fixture();
  await writeFile(join(dir, "region.yaml"), JSON.stringify(source));
  const plan = await preview(policy, false);
  expect(plan?.scores).toEqual({});
  expect(plan?.next).toContain("// keep");
  const next = readDerpPolicy(plan!.next, policy.server);
  expect(next.regions[0]?.hostname).toBe("sh.example.com");
  expect(await preview(next, false)).toBeNull();
  expect(await preview(next)).toMatchObject({ regions: [], scores: { 900: 0.5 } });
  await expect(
    preview(readDerpPolicy(plan!.next.replace("sh.example.com", "new.example.com"), policy.server)),
  ).rejects.toThrow("Conflicting");
});

test("automatic removes only the requested preference and preserves comments", () => {
  const p = readDerpPolicy(
    '{"derpNodePreferences":{"1":900, // keep\n"2":901,},"acls":[]}',
    policy.server,
  );
  const restored = setDerpPreference(p, "1", null);
  expect(restored).toContain("// keep");
  expect(parse(restored, [], { allowTrailingComma: true }).derpNodePreferences).toEqual({ 2: 901 });
  expect(() => readDerpPolicy('{"derpnodepreferences":{}}', policy.server)).toThrow("Ambiguous");
});
