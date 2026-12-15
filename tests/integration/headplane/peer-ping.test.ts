import { expect, test } from "vitest";

import { loader as machineLoader } from "~/routes/machines/machine";
import { action, loader } from "~/routes/machines/overview";

import { createTailnet } from "../../harness/tailnet";
import { waitFor } from "../../harness/wait";

test.runIf(process.env.HP_TEST_DIY_IMAGE)(
  "a remote machine probes a different peer without an Agent and retains its own DERP report",
  async () => {
    await using net = await createTailnet({ diyImage: process.env.HP_TEST_DIY_IMAGE });
    await net.node({ name: "first", user: "alice@" });
    await net.node({ name: "second", user: "alice@" });
    const app = await net.headplane();
    const { cookie: as } = await app.signIn("owner");
    const page = await waitFor("two online nodes", async () => {
      const p = (await app.call(loader, "/machines", { as })) as Awaited<ReturnType<typeof loader>>;
      expect(p.peerPing).toBe(true);
      expect(p.nodes.filter((n) => n.online)).toHaveLength(2);
      // A new control stream can be online before the peer has DERP or endpoints.
      for (const node of p.populatedNodes) {
        expect(node.derpReport?.homeDerp).toBe(999);
        expect(node.derpReport?.latency?.["999-v4"]).toBeGreaterThan(0);
      }
      return p;
    });
    const [a, b] = page.nodes;
    const machine = await app.call(machineLoader, `/machines/${a.id}`, {
      as,
      params: { id: a.id },
    });
    expect(machine).toMatchObject({
      connectivity: {
        netInfo: { WorkingUDP: true },
        relay: expect.stringContaining("999"),
      },
    });
    const form = { intent: "peerPing", source_id: a.id, target_id: b.id };
    const self = await app.call(action, "/machines", { as, form: { ...form, target_id: a.id } });
    expect(self).toMatchObject({ init: { status: 400 } });
    const result = await app.call(action, "/machines", { as, form });
    expect(result).toMatchObject({
      ok: true,
      data: {
        nodeId: b.id,
        sourceId: a.id,
        path: expect.stringMatching(/^(direct|derp|peer)$/),
        measuredAt: expect.any(String),
      },
    });
    expect(Number((result as { data: { ms: string } }).data.ms)).toBeGreaterThan(0);
  },
);

// No clients join this network. The IP is a local database lookup key only.
test.runIf(process.env.HP_TEST_DIY_IMAGE)(
  "a private DERP without coordinates gets a city estimate without exposing its address",
  async () => {
    await using net = await createTailnet({
      diyImage: process.env.HP_TEST_DIY_IMAGE,
      headscaleConfig: {
        derp: {
          server: {
            enabled: true,
            region_code: "private",
            region_id: 999,
            region_name: "Custom",
            ipv4: "8.8.8.8",
            stun_listen_addr: "0.0.0.0:3478",
            private_key_path: "/var/lib/headscale/derp_server_private.key",
          },
          urls: [],
          paths: [],
        },
      },
    });
    const app = await net.headplane();
    const { cookie: as } = await app.signIn("owner");
    const page = (await app.call(loader, "/machines", { as })) as Awaited<
      ReturnType<typeof loader>
    >;
    const region = page.reportRegions?.find((r) => r.id === 999);
    expect(region?.location).toMatchObject({
      source: "ip",
      latitude: expect.any(Number),
      longitude: expect.any(Number),
    });
    expect(JSON.stringify(region)).not.toContain("8.8.8.8");
  },
);
