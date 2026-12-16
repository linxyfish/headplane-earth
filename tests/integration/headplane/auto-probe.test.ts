import { expect, test } from "vitest";

import { loader as detail } from "~/routes/machines/machine";
import { loader as machines } from "~/routes/machines/overview";

import { createTailnet } from "../../harness/tailnet";
import { waitFor } from "../../harness/wait";

test.runIf(process.env.HP_TEST_DIY_IMAGE)(
  "probe peers without a browser or Agent and show paths separately from bytes",
  async () => {
    await using net = await createTailnet({ diyImage: process.env.HP_TEST_DIY_IMAGE });
    const a = await net.node({ name: "home", user: "alice@" });
    await net.node({ name: "phone", user: "alice@", forceDerp: true });
    const app = await net.headplane({ config: { headscale: { auto_probe: true } } });
    await waitFor("online peers with relay connections", async () => {
      const reports = await net.api.derpReports();
      expect(typeof reports).toBe("object");
      if (typeof reports === "string") throw new Error(reports);
      const online = (await net.api.nodes.list()).filter(
        (n) => n.online && reports.reports[n.nodeKey]?.homeDerp === 999,
      );
      expect(online).toHaveLength(2);
    });
    app.ctx.startServices();
    await waitFor(
      "background peer measurement",
      async () => {
        expect(app.ctx.probes.snapshot()).toMatchObject({
          status: "running",
          rows: [{ probeMs: expect.any(Number) }],
        });
      },
      { timeout: 48000 },
    );
    const { cookie: as } = await app.signIn("owner");
    const page = (await app.call(machines, "/machines", { as })) as Awaited<
      ReturnType<typeof machines>
    >;
    const measured = page.traffic.rows.find((r) => r.probeMs !== undefined);
    expect(measured?.probeMs).toBeGreaterThan(0);
    expect(measured?.bytes).toBeUndefined();
    expect(measured?.path).toBe("derp");
    expect(measured?.regionId).toBe(999);
    const device = (await app.call(detail, `/machines/${a.id}`, {
      as,
      params: { id: a.id },
    })) as Awaited<ReturnType<typeof detail>>;
    expect(device.traffic.rows).toContainEqual(measured);
    let changed = false;
    const unsubscribe = app.ctx.hsLive.subscribe((resource) => {
      if (resource === "probes") changed = true;
    });
    try {
      await waitFor(
        "live update on the next timer tick",
        async () => {
          expect(changed).toBe(true);
          const update = (await app.call(machines, "/machines", { as })) as Awaited<
            ReturnType<typeof machines>
          >;
          const probes = update.traffic.rows.filter((r) => r.probeMs !== undefined);
          expect(probes).toHaveLength(1);
          expect(probes[0].sourceKey).toBe(measured?.targetKey);
          expect(probes[0].observedAt).not.toBe(measured?.observedAt);
        },
        { timeout: 50000 },
      );
    } finally {
      unsubscribe();
    }
  },
);
