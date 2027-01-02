import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { parse } from "jsonc-parser";
import { expect, test, vi } from "vitest";

import { loader, action } from "~/routes/derp/management";

import { createTailnet } from "../../harness/tailnet";
import { statusOf } from "../../support/app";

const region = `regions:
  900:
    regionid: 900
    regioncode: sh-test
    regionname: Shanghai
    nodes:
      - name: 900a
        regionid: 900
        hostname: sh.example.com
        ipv6: none
        derpport: 443
        stunport: 3478
        canport80: true
      - name: 900b
        regionid: 900
        hostname: sh.example.com
        ipv4: none
        ipv6: "2001:db8::1"
        stunport: 3478
        stunonly: true
`;
const scores = "homeparams:\n  regionscore:\n    900: 0.5\n    901: 0.5\n    999: 2.0\n";
const hk = {
  RegionID: 901,
  RegionCode: "hk-test",
  RegionName: "Hong Kong",
  Nodes: [
    { Name: "901a", RegionID: 901, HostName: "hk.example.com", DERPPort: 443, STUNPort: 3478 },
  ],
};
const original =
  "// keep this ACL\n" + JSON.stringify({ acls: [], derpMap: { Regions: { 901: hk } } });

test.runIf(process.env.HP_TEST_DERP_IMAGE)(
  "import local relays once, prefer a region for one live node and return to weighted automatic",
  async () => {
    await using net = await createTailnet({
      diyImage: process.env.HP_TEST_DERP_IMAGE,
      policy: original,
      derpFiles: { "derp-900.yaml": region, "scores.yaml": scores },
    });
    const app = await net.headplane({ config: { headscale: { derp_map_dir: "/etc/headscale" } } });
    const as = (await app.signIn("network_admin")).cookie;
    const reader = (await app.signIn("auditor")).cookie;
    const load = async () =>
      (await app.call(loader, "/derp", { as })) as Awaited<ReturnType<typeof loader>>;
    const submit = (form: Record<string, string>, cookie = as) =>
      app.call(action, "/derp", { as: cookie, form });
    const before = await load();
    expect(before.supportsPreferences).toBe(true);
    expect(before.importError).toBeNull();
    expect(before.importPlan).toMatchObject({
      regions: [900],
      scores: { 900: 0.5, 901: 0.5, 999: 2 },
    });
    expect(before.importPlan).not.toHaveProperty("next");
    expect(before.importPlan?.endpoints[900]).toHaveLength(2);
    expect(
      before.observed
        .filter((r) => r.canPrefer)
        .map((r) => r.id)
        .sort(),
    ).toEqual([900, 901, 999]);
    const request = { intent: "importDerp", revision: before.importPlan!.revision };
    expect(statusOf(await submit(request, reader))).toBe(403);
    const path = join(dirname(net.server.configPath), "scores.yaml");
    await writeFile(path, scores + "# changed after preview\n");
    expect(statusOf(await submit(request))).toBe(409);
    expect((await net.api.policy.get()).policy).toBe(original);
    await writeFile(path, scores);
    expect(await submit(request)).toMatchObject({ ok: true });
    const written = (await net.api.policy.get()).policy;
    expect(written).toContain("// keep this ACL");
    const policy = parse(written);
    expect(policy.derpMap.Regions[901]).toEqual(hk);
    expect(policy.derpMap.Regions[900].Nodes).toMatchObject([
      { Name: "900a", CanPort80: true },
      { Name: "900b", STUNOnly: true, IPv6: "2001:db8::1" },
    ]);
    expect(policy.derpRegionScores).toEqual({ 900: 0.5, 901: 0.5, 999: 2 });
    expect(await readFile(path, "utf8")).toBe(scores);
    expect((await load()).importPlan).toBeNull();
    expect(statusOf(await submit(request))).toBe(409);
    const first = await net.node({ name: "first", user: "alice@" });
    const second = await net.node({ name: "second", user: "alice@" });
    const map = async (n: typeof first) => JSON.parse(await n.tailscale(["debug", "derp-map"]));
    const page = await load();
    expect(page.devices).toContainEqual(
      expect.objectContaining({ id: String(first.id), preference: null }),
    );
    const pref = {
      intent: "preferDerp",
      node: String(first.id),
      region: "901",
      revision: page.revision,
    };
    expect(statusOf(await submit(pref, reader))).toBe(403);
    expect(statusOf(await submit({ ...pref, region: "907" }))).toBe(409);
    expect(statusOf(await submit({ ...pref, node: "999999" }))).toBe(409);
    expect(await submit(pref)).toMatchObject({ ok: true });
    await vi.waitFor(
      async () => expect((await map(first)).HomeParams.RegionScore[901]).toBeLessThan(0.02),
      { timeout: 12000 },
    );
    expect((await map(second)).HomeParams.RegionScore).toEqual({ 900: 0.5, 901: 0.5, 999: 2 });
    const edited = await load();
    expect(edited.devices.find((n) => n.id === String(first.id))?.preference).toBe(901);
    expect(statusOf(await submit({ ...pref, region: "auto" }))).toBe(409);
    expect(await submit({ ...pref, region: "auto", revision: edited.revision })).toMatchObject({
      ok: true,
    });
    await vi.waitFor(
      async () =>
        expect((await map(first)).HomeParams.RegionScore).toEqual({ 900: 0.5, 901: 0.5, 999: 2 }),
      { timeout: 12000 },
    );
    expect(
      parse((await net.api.policy.get()).policy).derpNodePreferences?.[first.id],
    ).toBeUndefined();
  },
);
