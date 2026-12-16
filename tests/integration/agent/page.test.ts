import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { action as testLatency, loader as machines } from "~/routes/machines/overview";
import { action, loader } from "~/routes/settings/agent";
import { regionSamples } from "~/utils/derp";

import { type StartedHeadscale, startHeadscale } from "../../harness/headscale";
import { createTailnet } from "../../harness/tailnet";
import { testedVersions } from "../../harness/versions";
import { waitFor } from "../../harness/wait";
import { createTestApp, type TestApp } from "../../support/app";
import { tempDir } from "../../support/temp";
import { workerBinary } from "./harness";

describe.for(testedVersions())("the agent page on Headscale %s", (version) => {
  let headscale: StartedHeadscale;
  let app: TestApp;
  let owner: string;
  let workDir: string;

  beforeAll(async () => {
    // Use the harness's embedded DERP instead of fetching a public map during setup.
    headscale = await startHeadscale({ version, tls: true, id: `agent-page-${process.pid}` });
    workDir = await mkdtemp(join(tmpdir(), "hp-agent-page-"));
    app = await createTestApp({
      headscale: { url: headscale.url, apiKey: headscale.apiKey },
      config: {
        headscale: { tls_cert_path: headscale.certPath },
        integration: {
          agent: {
            enabled: true,
            executable_path: workerBinary,
            work_dir: workDir,
            tailscale_netns: false,
          },
        },
      },
    });
    owner = (await app.signIn("owner")).cookie;
  });

  afterAll(async () => {
    await app?.dispose();
    await headscale?.stop();
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  test.runIf(version === "0.27.1")("explains the agent needs a newer Headscale", async () => {
    expect(await app.call(loader, "/settings/agent", { as: owner })).toEqual({
      enabled: false,
      reason: "Agent requires Headscale 0.28 or newer",
    });
  });

  test.runIf(version !== "0.27.1")("shows the agent's own machine once it syncs", async () => {
    const page = await waitFor("the agent's machine on the page", async () => {
      const data = (await app.call(loader, "/settings/agent", { as: owner })) as {
        self?: { name: string; isOnline: boolean; version?: string };
      };
      expect(data.self?.isOnline).toBe(true);
      return data;
    });

    expect(page).toMatchObject({
      enabled: true,
      consecutiveErrors: 0,
      machineCount: 0,
      missing: [],
      self: { name: "headplane-agent" },
      syncedAt: expect.any(String),
    });

    const synced = await app.call(action, "/settings/agent", { as: owner, form: {} });
    expect(synced).toMatchObject({ success: true });
  });
});

test.runIf(process.env.HP_TEST_DIY_IMAGE)(
  "Traffic binds the reporting peer to its tailnet identity and records actual DERP bytes separately",
  async () => {
    await using net = await createTailnet({ diyImage: process.env.HP_TEST_DIY_IMAGE });
    const source = await net.node({ name: "reporter", user: "alice@" });
    const target = await net.node({ name: "other", user: "alice@", forceDerp: true });
    const app = await net.headplane({
      config: {
        integration: {
          agent: {
            enabled: true,
            executable_path: workerBinary,
            work_dir: await tempDir(),
            tailscale_netns: false,
          },
        },
      },
    });
    const { cookie: as } = await app.signIn("owner");
    const read = async () =>
      (await app.call(machines, "/machines", { as })) as Awaited<ReturnType<typeof machines>>;
    const page = await waitFor("agent receiver", async () => {
      const p = await read();
      expect(p.traffic.listening).toBe(true);
      return p;
    });
    const self = page.nodes.find((n) => n.nodeKey === page.agent?.nodeKey)!;
    const from = page.nodes.find((n) => n.id === source.id)!;
    const to = page.nodes.find((n) => n.id === target.id)!;
    const ip = self.ipAddresses.find((i) => i.includes("."))!;
    await target.tailscale([
      "ping",
      "--tsmp",
      "--c=1",
      "--timeout=8s",
      from.ipAddresses.find((i) => i.includes("."))!,
    ]);
    await source.tailscale(["ping", "--c=5", "--timeout=3s", ip]);
    const post = async (data: Record<string, unknown>) => {
      const body = JSON.stringify([data]);
      const req = [
        "POST /v1/paths HTTP/1.1",
        "Host: agent",
        "Connection: close",
        "Content-Type: application/json",
        "Content-Length: " + body.length,
        "",
        body,
      ].join("\r\n");
      return source.exec([
        "sh",
        "-c",
        'mkfifo /tmp/http-$$; exec 3<>/tmp/http-$$; printf %s "$1" >&3; timeout 12 tailscale nc "$2" 52319 <&3',
        "sh",
        req,
        ip,
      ]);
    };
    const sample = { targetKey: to.nodeKey, bytes: 500, path: "direct" };
    expect(await post({ ...sample, sourceKey: self.nodeKey })).toContain("400 Bad Request");
    expect(await post(sample)).toContain("204 No Content");
    await waitFor("agent sample and embedded relay evidence", async () => {
      const { traffic } = await read();
      expect(traffic.rows).toContainEqual(
        expect.objectContaining({ ...sample, sourceKey: from.nodeKey }),
      );
      expect(traffic.rows).toContainEqual(
        expect.objectContaining({
          sourceKey: to.nodeKey,
          targetKey: from.nodeKey,
          path: "derp",
          regionId: 999,
          bytes: expect.any(Number),
        }),
      );
    });
  },
);

describe.for(testedVersions())("embedded DERP on Headscale %s", (version) => {
  test.skipIf(version === "0.27.1")(
    "Machines separates peer timing from the embedded relay report",
    async () => {
      await using tailnet = await createTailnet({
        version,
        diyImage: process.env.HP_TEST_DIY_IMAGE,
      });
      await tailnet.node({ name: "laptop", user: "alice@" });
      const app = await tailnet.headplane({
        config: {
          integration: {
            agent: {
              enabled: true,
              executable_path: workerBinary,
              work_dir: await tempDir(),
              tailscale_netns: false,
            },
          },
        },
      });
      const { cookie } = await app.signIn("owner");
      const page = await waitFor("the laptop's report", async () => {
        const data = (await app.call(machines, "/machines", { as: cookie })) as Awaited<
          ReturnType<typeof machines>
        >;
        expect(
          data.populatedNodes.find((node) => node.givenName === "laptop")?.hostInfo,
        ).toBeTruthy();
        return data;
      });
      const laptop = page.populatedNodes.find((node) => node.givenName === "laptop")!;
      const rows = regionSamples(page.agent?.derp?.regions ?? [], laptop.hostInfo);
      const embedded = rows.find((row) => row.id === page.agent?.embeddedDerpId);
      expect(embedded?.region?.code).toBe("headscale");
      const form = { intent: "peerLatency", node_id: laptop.id };
      const result = await app.call(testLatency, "/machines", { as: cookie, form });
      expect(result).toMatchObject({
        ok: true,
        data: { nodeId: laptop.id, path: expect.stringMatching(/^(direct|derp|peer)$/) },
      });
      expect(Number((result as { data: { ms: string } }).data.ms)).toBeGreaterThan(0);
      const again = await app.call(testLatency, "/machines", {
        as: cookie,
        form: { intent: "netcheck" },
      });
      expect(again).toMatchObject({ init: { status: 429 } });
    },
  );
});
