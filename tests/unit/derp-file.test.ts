import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { test, expect } from "vitest";
import { parseDocument } from "yaml";

import { addRegionFile, fileRevision, type FileConfig } from "~/server/headscale/derp-file";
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
