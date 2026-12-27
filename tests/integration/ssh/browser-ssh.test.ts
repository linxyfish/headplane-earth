import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";

import { action as machineAction, loader as machineLoader } from "~/routes/machines/machine";
import { loader } from "~/routes/ssh/page";
import { directUdpDisabled, relayPlan } from "~/routes/ssh/relay";

import { startBrowser } from "../../harness/browser-ssh";
import { createTailnet, type Tailnet } from "../../harness/tailnet";
import { testedVersions } from "../../harness/versions";
import { waitFor } from "../../harness/wait";
import { statusOf, type TestApp } from "../../support/app";
import { tempDir } from "../../support/temp";

const POLICY = {
  tagOwners: { "tag:vault": ["alice@"] },
  acls: [{ action: "accept", src: ["*"], dst: ["*:*"] }],
  ssh: [
    { action: "accept", src: ["autogroup:member"], dst: ["autogroup:self"], users: ["root"] },
    { action: "check", src: ["autogroup:member"], dst: ["tag:vault"], users: ["root"] },
  ],
};

// The command echoes back as typed, so only running it prints the answer.
const COMMAND = "echo hp-$((6*7))\nexit\n";

for (const version of testedVersions()) {
  // Browser SSH needs the agent, which needs Headscale 0.28.
  describe.skipIf(version === "0.27.1")(`Browser SSH on Headscale ${version}`, () => {
    let tailnet: Tailnet;
    let app: TestApp;
    let browser: Awaited<ReturnType<typeof startBrowser>>;
    let cookie: string;

    beforeAll(async () => {
      tailnet = await createTailnet({ version, policy: POLICY });
      const alice = await tailnet.user("alice@");
      app = await tailnet.headplane({
        config: {
          server: { password: "test-password", password_ssh_user_id: Number(alice.id) },
          headscale: { public_url: tailnet.server.controlUrl },
          integration: {
            agent: {
              enabled: true,
              cache_ttl: 1000,
              executable_path: inject("sshAgentPath"),
              work_dir: await tempDir(),
            },
          },
        },
      });

      const signedIn = await app.signIn("owner");
      await app.ctx.auth.linkHeadscaleUser(signedIn.userId, alice.id);
      cookie = signedIn.cookie;

      browser = await startBrowser(
        { id: tailnet.id, network: tailnet.network, caCert: tailnet.server.caCert! },
        inject("sshWasmDir"),
      );
    });

    afterAll(async () => {
      await browser?.stop();
      await tailnet?.dispose();
    });

    // What the page's loader hands the browser for a session.
    async function sessionFor(machine: string, user: string, as = cookie, search = "") {
      const result = await app.call(loader, `/ssh/${machine}`, {
        as,
        params: { id: machine },
        search: `?user=${user}${search}`,
      });

      expect(statusOf(result)).toBe(200);
      const { node } = result as { node: NonNullable<Awaited<ReturnType<typeof loader>>["node"]> };
      return {
        controlURL: node.controlURL,
        authKey: node.preAuthKey,
        hostname: node.ephemeralHostname,
        host: node.ipAddress,
        jump: node.jump,
        user,
        input: COMMAND,
      };
    }

    test("a missing or deleted password identity and a viewer cannot get a configuration key", async () => {
      const login = await app.ctx.auth.signInWithPassword(app.request("/login"), "test-password");
      if (!login.ok) throw new Error(login.error);
      await tailnet.node({ name: "guarded", user: "alice@", ssh: true });
      const request = (as: string) =>
        app.call(loader, "/ssh/guarded", {
          as,
          params: { id: "guarded" },
          search: "?user=root&configure=relay",
        });
      const as = login.value.split(";")[0];
      const before = await tailnet.api.preAuthKeys.listAll!();
      const original = app.ctx.config.server.password_ssh_user_id;
      try {
        delete app.ctx.config.server.password_ssh_user_id;
        expect(statusOf(await request(as))).toBe(403);
        app.ctx.config.server.password_ssh_user_id = 999999;
        expect(statusOf(await request(as))).toBe(404);
      } finally {
        app.ctx.config.server.password_ssh_user_id = original;
      }
      const viewer = await app.signIn("viewer");
      expect(statusOf(await request(viewer.cookie))).toBe(403);
      expect(await tailnet.api.preAuthKeys.listAll!()).toHaveLength(before.length);
    });

    test("password sessions join only as the configured Headscale user", async () => {
      const login = await app.ctx.auth.signInWithPassword(app.request("/login"), "test-password");
      if (!login.ok) throw new Error(login.error);
      const as = login.value.split(";")[0];
      await tailnet.node({ name: "admin-target", user: "alice@", ssh: true });
      const session = await sessionFor("admin-target", "root", as, "&headscaleUserId=999");
      expect((await browser.ssh(session)).output).toContain("hp-42");
      const joined = (await tailnet.api.nodes.list()).find((n) => n.name === session.hostname);
      expect(joined?.user?.name).toBe("alice@");
    });

    test("password SSH applies and removes Peer Relay settings and distinguishes a failed command", async () => {
      const login = await app.ctx.auth.signInWithPassword(app.request("/login"), "test-password");
      if (!login.ok) throw new Error(login.error);
      const as = login.value.split(";")[0];
      const target = await tailnet.node({ name: "relay", user: "alice@", ssh: true });
      async function execute(command: string) {
        const session = await sessionFor("relay", "root", as, "&configure=relay");
        return browser.ssh({ ...session, command });
      }
      const plan = relayPlan(true, "40000", "192.0.2.1:41000");
      const disable = relayPlan(false, "", "");
      if (!plan.command || !disable.command) throw new Error("Invalid relay plan");
      const applied = await execute(plan.command);
      expect(applied.exitCode, JSON.stringify(applied)).toBe(0);
      const prefs = async () => JSON.parse(await target.tailscale(["debug", "prefs"]));
      expect((await prefs()).RelayServerPort).toBe(40000);
      expect((await prefs()).RelayServerStaticEndpoints).toEqual(["192.0.2.1:41000"]);
      expect((await execute(disable.command)).exitCode).toBe(0);
      expect((await prefs()).RelayServerPort).toBeUndefined();
      expect((await prefs()).RelayServerStaticEndpoints).toBeUndefined();
      expect((await execute("exit 17")).exitCode).toBe(17);
    });

    test("Browser SSH preserves direct UDP status through terminal line endings and badge updates", async () => {
      const target = await tailnet.node({ name: "udp-status", user: "alice@", ssh: true });
      const machine = await target.machine();
      // Replay systemd output over the real WASM transport. The test node runs without systemd.
      for (const [line, expected] of [
        ["Runtime: TS_DEBUG_NEVER_DIRECT_UDP=true (direct UDP disabled)", true],
        ["Runtime: default (direct UDP allowed)", false],
      ] as const) {
        const session = await sessionFor("udp-status", "root", cookie, "&configure=direct");
        const result = await browser.ssh({
          ...session,
          command: `printf '%s\\n' '[Service]' 'Environment="TS_DEBUG_NEVER_DIRECT_UDP=true"' '' '${line}'`,
        });
        const disabled = directUdpDisabled("status", result.exitCode, result.output);
        expect(disabled).toBe(expected);
        const saved = await app.call(machineAction, "/machines", {
          as: cookie,
          form: {
            intent: "recordDirectUdp",
            node_id: machine.id,
            machine_key: machine.machineKey,
            disabled: String(disabled),
          },
        });
        expect(statusOf(saved)).toBe(200);
        const detail = await app.call(machineLoader, `/machines/${machine.id}`, {
          as: cookie,
          params: { id: machine.id },
        });
        expect(detail).toMatchObject({
          node: { directUdpDisabledAt: expected ? expect.any(Number) : undefined },
        });
      }
    });

    test("rejects invalid jump requests before issuing a key", async () => {
      const target = await tailnet.node({ name: "guard-jump", user: "alice@", ssh: true });
      const before = await tailnet.api.preAuthKeys.listAll!();
      for (const suffix of [
        "jump=missing&jumpUser=root",
        "jump=" + target.id + "&jumpUser=root",
        "jumpUser=root",
        "jump=",
        "jump=missing&jumpUser=root&configure=relay",
      ]) {
        const result = await app.call(loader, "/ssh/guard-jump", {
          as: cookie,
          params: { id: "guard-jump" },
          search: "?user=root&" + suffix,
        });
        expect(statusOf(result)).toBe(400);
      }
      expect(await tailnet.api.preAuthKeys.listAll!()).toHaveLength(before.length);
    });

    test("forwards only through the selected SSH host and pins the target key", async () => {
      const jump = await tailnet.node({ name: "jump", user: "alice@", ssh: true, kernelTun: true });
      const target = await tailnet.node({ name: "destination", user: "alice@", ssh: true });
      await waitFor("agent to report both SSH hosts", async () => {
        const prompt = await app.call(loader, "/ssh/destination", {
          as: cookie,
          params: { id: "destination" },
        });
        expect(prompt).toMatchObject({
          sshReported: true,
          jumpHosts: expect.arrayContaining([expect.objectContaining({ id: jump.id })]),
        });
        expect(prompt).not.toMatchObject({
          jumpHosts: expect.arrayContaining([expect.objectContaining({ id: target.id })]),
        });
      });
      const unavailable = await tailnet.node({ name: "without-ssh", user: "alice@" });
      const before = await tailnet.api.preAuthKeys.listAll!();
      const request = await app.call(loader, "/ssh/destination", {
        as: cookie,
        params: { id: "destination" },
        search: "?user=root&jump=" + unavailable.id + "&jumpUser=root",
      });
      expect(statusOf(request)).toBe(409);
      expect(await tailnet.api.preAuthKeys.listAll!()).toHaveLength(before.length);
      const via = (user: string) =>
        sessionFor("destination", "root", cookie, "&jump=" + jump.id + "&jumpUser=" + user);
      const session = await via("root");
      expect(session.jump?.hostname).toBe("jump");
      const result = await browser.ssh({
        ...session,
        input: 'hostname\necho "$SSH_CLIENT"\n' + COMMAND,
      });
      expect(result.output, JSON.stringify(result.events)).toContain("hp-42");
      expect(result.output).toContain("destination");
      expect(result.output).toContain(session.jump!.ipAddress);
      const mismatch = await via("root");
      mismatch.jump!.targetHostKeys = ["invalid"];
      const rejected = await browser.ssh(mismatch);
      expect(rejected.events).toContainEqual(
        expect.stringContaining("target SSH host key mismatch"),
      );
      expect(rejected.output).not.toContain("hp-42");
      const denied = await browser.ssh(await via("nobody"));
      expect(denied.events).toContainEqual(expect.stringContaining("SSH jump Error"));
      expect(denied.output).not.toContain("hp-42");
    });

    test("a session runs commands on the machine", async () => {
      await tailnet.node({ name: "server", user: "alice@", ssh: true });

      const result = await browser.ssh(await sessionFor("server", "root"));
      expect(result.error).toBeUndefined();
      expect(result.output).toContain("hp-42");
    });

    test("joins as a temporary machine of the signed-in person", async () => {
      await tailnet.node({ name: "joined", user: "alice@", ssh: true });
      const session = await sessionFor("joined", "root");
      await browser.ssh(session);

      const machine = (await tailnet.api.nodes.list()).find((n) => n.name === session.hostname);
      expect(machine?.user?.name).toBe("alice@");
      expect(machine?.preAuthKey?.ephemeral).toBe(true);
    });

    test("a user the SSH rules don't allow ends the session with the reason", async () => {
      await tailnet.node({ name: "locked", user: "alice@", ssh: true });

      const result = await browser.ssh({ ...(await sessionFor("locked", "nobody")) });
      expect(result.error).toBeUndefined();
      expect(result.events).toContainEqual(expect.stringMatching(/error SSH Connection Error: /));
    });

    // 0.28 treats check rules as accept.
    test.runIf(version !== "0.28.0")(
      "a check rule shows its sign-in link, then opens once approved",
      async () => {
        await tailnet.node({ name: "vault", tags: ["tag:vault"], ssh: true });
        const session = await sessionFor("vault", "root");
        const done = browser.ssh(session);

        const url = await waitFor("the sign-in link in the terminal", async () => {
          const match = (await browser.output(session.hostname)).match(
            /To authenticate, visit: (\S+)/,
          );
          if (!match) throw new Error("not shown yet");
          return match[1];
        });

        await tailnet.api.auth.approve(url.split("/").pop()!);
        const result = await done;
        expect(result.error).toBeUndefined();
        expect(result.output).toContain("hp-42");
      },
    );

    test.for([
      { name: "a machine that doesn't exist", machine: "missing", status: 404 },
      { name: "a machine that isn't connected", machine: "offline", status: 200 },
    ])("doesn't hand out an auth key for $name", async ({ machine, status }) => {
      if (machine === "offline") {
        const node = await tailnet.node({ name: "offline", user: "alice@", ssh: true });
        await node.down();
      }

      const before = await tailnet.api.preAuthKeys.listAll!();
      const result = await app.call(loader, `/ssh/${machine}`, {
        as: cookie,
        params: { id: machine },
        search: "?user=root",
      });

      expect(statusOf(result)).toBe(status);
      expect(await tailnet.api.preAuthKeys.listAll!()).toHaveLength(before.length);
    });
  });
}
