import { createSocket } from "node:dgram";
import { once } from "node:events";

import { afterEach, describe, expect, test, vi } from "vitest";

import { testedVersions } from "../../harness/versions";
import { createHarness, waitForSync } from "./harness";

async function bindUdpPort(port = 0) {
  await using socket = createSocket("udp4");
  socket.bind(port);
  await once(socket, "listening");
  return socket.address().port;
}

for (const version of testedVersions()) {
  // The agent needs tag-only keys, which arrived in 0.28.
  describe.skipIf(version === "0.27.1")(`agent lifecycle on Headscale ${version}`, () => {
    let harness: Awaited<ReturnType<typeof createHarness>> | undefined;

    afterEach(async () => {
      await harness?.dispose();
      harness = undefined;
    });

    test("first run registers one node with one auth key", async () => {
      harness = await createHarness(version);

      const agent = await harness.startAgent();
      await waitForSync(agent);

      await harness.expectSettled(agent, 1);
    });

    test("a concurrent DERP test cannot take the sync response or overwrite machine data", async () => {
      harness = await createHarness(version);
      const agent = await harness.startAgent();
      await waitForSync(agent);
      const key = agent.agentNodeKey()!;
      const before = await agent.lookup([key]);
      const test = agent.measureDerp();
      expect(await agent.measureDerp()).toBe("busy");
      // A network with blocked outbound probes can legitimately have no RTT.
      const result = await test;
      expect(["ok", "failed"]).toContain(result);
      if (result === "ok") {
        const snapshot = agent.derp()!;
        expect(Object.values(snapshot.latency!).some((seconds) => seconds > 0)).toBe(true);
      }
      expect(await agent.lookup([key])).toEqual(before);
      await agent.triggerSync();
      expect(agent.lastSync().consecutiveErrors).toBe(0);
      expect(agent.lastSync().syncedKeys).toContain(key);
    });

    test("restart reuses the node and its configured UDP port without a new auth key", async () => {
      const udpPort = await bindUdpPort();
      harness = await createHarness(version, { udpPort });

      let agent = await harness.startAgent();
      await waitForSync(agent);
      const node = await harness.expectSettled(agent, 1);
      await expect(bindUdpPort(udpPort)).rejects.toMatchObject({ code: "EADDRINUSE" });
      await harness.stopAgent();
      await bindUdpPort(udpPort);

      agent = await harness.startAgent();
      await waitForSync(agent);
      await expect(bindUdpPort(udpPort)).rejects.toMatchObject({ code: "EADDRINUSE" });

      const after = await harness.expectSettled(agent, 1);
      expect(after.id).toBe(node.id);
      expect(after.nodeKey).toBe(node.nodeKey);
    });

    test("repeated restarts keep a single node and auth key", async () => {
      harness = await createHarness(version);

      let agent = await harness.startAgent();
      await waitForSync(agent);
      const node = await harness.expectSettled(agent, 1);

      for (let i = 0; i < 5; i++) {
        await harness.stopAgent();
        agent = await harness.startAgent();
        await waitForSync(agent);
      }

      const after = await harness.expectSettled(agent, 1);
      expect(after.id).toBe(node.id);
    });

    test("restart re-registers when the node was deleted while stopped", async () => {
      harness = await createHarness(version);

      let agent = await harness.startAgent();
      await waitForSync(agent);
      const node = await harness.expectSettled(agent, 1);
      await harness.stopAgent();
      await harness.api.nodes.delete(node.id);

      agent = await harness.startAgent();
      await waitForSync(agent);

      const after = await harness.expectSettled(agent, 2);
      expect(after.id).not.toBe(node.id);
    });

    test("a running agent re-registers when its node is deleted", async () => {
      harness = await createHarness(version);

      const agent = await harness.startAgent();
      await waitForSync(agent);
      const node = await harness.expectSettled(agent, 1);
      await harness.api.nodes.delete(node.id);

      // tsnet keeps its node key when it re-registers.
      await agent.triggerSync();
      await vi.waitFor(
        async () => {
          const ids = (await harness!.nodes()).map((n) => n.id);
          expect(ids).toHaveLength(1);
          expect(ids[0]).not.toBe(node.id);
        },
        { timeout: 60_000, interval: 250 },
      );

      const after = await harness.expectSettled(agent, 2);
      expect(after.id).not.toBe(node.id);
    });
  });
}
