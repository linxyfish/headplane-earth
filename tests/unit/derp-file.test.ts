import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { test, expect } from "vitest";
import { parseDocument } from "yaml";

import {
  addRegionFile,
  fileRevision,
  OFFICIAL_DERP_URL,
  officialDerpState,
  setOfficialDerpSource,
  type FileConfig,
} from "~/server/headscale/derp-file";
import { checkedRelay } from "~/utils/derp-policy";

import { tempFile } from "../support/temp";

const original =
  "# keep this comment\npolicy: {mode: file}\nderp:\n  paths: [/etc/headscale/first.yaml]\n";
async function fixture() {
  const path = await tempFile("config.yaml", original);
  const document = parseDocument(original);
  const config: FileConfig = {
    path,
    access: "rw",
    config: document.toJSON(),
    document,
    writeQueue: Promise.resolve(),
  };
  const current = await fileRevision(config);
  const map = join(dirname(path), "headplane-derp-900.yaml");
  const input = {
    region: 900,
    yaml: "regions: {}",
    revision: current!.revision,
    restart: async () => true,
    visible: async () => true,
  };
  return { config, path, input, map };
}
test("rollback restores original bytes and removes only the new file when the map was not loaded", async () => {
  const { config, path, input, map } = await fixture();
  let restarts = 0;
  await expect(
    addRegionFile(config, {
      ...input,
      restart: async () => {
        restarts++;
        return true;
      },
      visible: async () => false,
    }),
  ).rejects.toMatchObject({ status: 502 });
  expect(restarts).toBe(2);
  expect(await readFile(path, "utf8")).toBe(original);
  await expect(readFile(map)).rejects.toMatchObject({ code: "ENOENT" });
  await addRegionFile(config, input);
  const result = await readFile(path, "utf8");
  expect(result).toContain("# keep this comment");
  expect(parseDocument(result).toJSON().derp.paths).toEqual(["/etc/headscale/first.yaml", map]);
});
test("file publication never overwrites an existing region file or a newer config", async () => {
  const { config, path, input, map } = await fixture();
  await writeFile(map, "operator data");
  await expect(addRegionFile(config, input)).rejects.toMatchObject({ status: 409 });
  expect(await readFile(map, "utf8")).toBe("operator data");
  await writeFile(path, original + "# newer");
  await expect(addRegionFile(config, { ...input, region: 901 })).rejects.toMatchObject({
    status: 409,
  });
  expect(await readFile(path, "utf8")).toBe(original + "# newer");
});
test("a stale, future or skipped check does not authorize publication", () => {
  const ok = { status: "ok" };
  const result = { dns: ok, https: ok, stun: ok, tls: ok };
  const row = { checked: 100, result };
  expect(checkedRelay(row, 100)).toBe(true);
  expect(checkedRelay(row, 99)).toBe(false);
  expect(checkedRelay(row, 900100)).toBe(false);
  expect(checkedRelay({ ...row, result: { ...result, https: { status: "skipped" } } }, 120)).toBe(
    false,
  );
});

async function officialFixture(yamlText: string, access: FileConfig["access"] = "rw") {
  const path = await tempFile("config.yaml", yamlText);
  const document = parseDocument(yamlText);
  const config: FileConfig = {
    path,
    access,
    config: document.toJSON(),
    document,
    writeQueue: Promise.resolve(),
  };
  return { config, path };
}

test("official DERP toggle preserves comments and custom URLs in database or file policy mode", async () => {
  const initial = [
    "# keep comment",
    "policy: {mode: database}",
    "derp:",
    "  urls:",
    `    - ${OFFICIAL_DERP_URL}`,
    "    - https://custom.example.com/derp.json",
    "",
  ].join("\n");
  const { config, path } = await officialFixture(initial);
  const before = await officialDerpState(config);
  expect(before).toMatchObject({
    enabled: true,
    customUrls: 1,
    writable: true,
    reason: null,
  });

  await setOfficialDerpSource(config, {
    enabled: false,
    revision: before.revision!,
    hasPolicyRegions: false,
    restart: async () => true,
  });
  const afterOffText = await readFile(path, "utf8");
  expect(afterOffText).toContain("# keep comment");
  expect(parseDocument(afterOffText).toJSON().derp.urls).toEqual([
    "https://custom.example.com/derp.json",
  ]);

  const offState = await officialDerpState(config);
  expect(offState).toMatchObject({ enabled: false, customUrls: 1, writable: true });

  await setOfficialDerpSource(config, {
    enabled: true,
    revision: offState.revision!,
    hasPolicyRegions: false,
  });
  const afterOnText = await readFile(path, "utf8");
  expect(afterOnText).toContain("# keep comment");
  expect(parseDocument(afterOnText).toJSON().derp.urls).toEqual([
    OFFICIAL_DERP_URL,
    "https://custom.example.com/derp.json",
  ]);
});

test("official DERP defaults to enabled when omitted or null, refuses disabling without a fallback, and rolls back on restart failure", async () => {
  const omitted = "# top\nserver_url: https://hs.example.com\nderp:\n  urls:\n";
  const { config, path } = await officialFixture(omitted);
  const state = await officialDerpState(config);
  expect(state).toMatchObject({
    enabled: true,
    customUrls: 0,
    hasPaths: false,
    hasEmbedded: false,
    writable: true,
  });

  await expect(
    setOfficialDerpSource(config, {
      enabled: false,
      revision: state.revision!,
      hasPolicyRegions: false,
      restart: async () => true,
    }),
  ).rejects.toMatchObject({ status: 400 });
  expect(await readFile(path, "utf8")).toBe(omitted);

  let restarts = 0;
  await expect(
    setOfficialDerpSource(config, {
      enabled: false,
      revision: state.revision!,
      hasPolicyRegions: true,
      restart: async () => {
        restarts++;
        return restarts > 1;
      },
    }),
  ).rejects.toMatchObject({ status: 502 });
  expect(restarts).toBe(2);
  expect(await readFile(path, "utf8")).toBe(omitted);

  await setOfficialDerpSource(config, {
    enabled: false,
    revision: state.revision!,
    hasPolicyRegions: true,
    restart: async () => true,
  });
  expect(parseDocument(await readFile(path, "utf8")).toJSON().derp.urls).toEqual([]);
});

test("official DERP detects embedded fallback, read-only, external edits and malformed derp.urls", async () => {
  const embeddedOn = await officialFixture(
    "derp:\n  server:\n    enabled: true\n    region_id: 999\n",
  );
  expect(await officialDerpState(embeddedOn.config)).toMatchObject({
    enabled: true,
    hasEmbedded: true,
    writable: true,
  });

  const embeddedHidden = await officialFixture(
    "derp:\n  server:\n    enabled: true\n    add_region_to_map: false\n",
  );
  expect(await officialDerpState(embeddedHidden.config)).toMatchObject({
    hasEmbedded: false,
  });

  const ro = await officialFixture("derp:\n  urls: []\n", "ro");
  expect(await officialDerpState(ro.config)).toMatchObject({
    enabled: false,
    writable: false,
    reason: "readonly",
  });

  const ext = await officialFixture("derp:\n  urls: []\n");
  const beforeExt = await officialDerpState(ext.config);
  await writeFile(ext.path, "derp:\n  urls: []\n# edited\n");
  await expect(
    setOfficialDerpSource(ext.config, {
      enabled: true,
      revision: beforeExt.revision!,
      hasPolicyRegions: false,
    }),
  ).rejects.toMatchObject({ status: 409 });
  await writeFile(ext.path, "derp:\n  urls: []\nlog:\n  level: debug\n");
  expect(await officialDerpState(ext.config)).toMatchObject({
    writable: false,
    reason: "changed",
  });

  const malformed = await officialFixture("derp:\n  urls: https://not-a-list.example\n");
  expect(await officialDerpState(malformed.config)).toMatchObject({
    enabled: null,
    writable: false,
    reason: "malformed",
  });
});
