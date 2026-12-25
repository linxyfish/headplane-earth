import { readFile } from "node:fs/promises";

import { expect, test, vi } from "vitest";
import { parse } from "yaml";

import { loader, action } from "~/routes/derp/management";
import { action as progress } from "~/routes/derp/progress";
import { derpDeployments } from "~/server/db/schema";

import { HARNESS_LABEL } from "../../harness/headscale";
import { createTailnet } from "../../harness/tailnet";
import { statusOf } from "../../support/app";

const form = {
  intent: "create",
  region: "900",
  hostname: "relay.example.com",
  port: "443",
  stunPort: "3478",
  canPort80: "true",
};
const policy = '// retained\n{"acls":[]}';

test.runIf(process.env.HP_TEST_DIY_IMAGE).each(["database", "file", "no ACL path"])(
  "publish the exact checked deployment once through %s",
  async (mode) => {
    const file = mode !== "database";
    const empty = mode === "no ACL path";
    await using net = await createTailnet({
      diyImage: process.env.HP_TEST_DIY_IMAGE,
      ...(empty
        ? { headscaleConfig: { policy: { mode: "file", path: "" } } }
        : file
          ? { policyFile: policy }
          : {}),
    });
    if (!file) await net.api.policy.set(policy);
    const app = await net.headplane({
      config: {
        headscale: { derp_map_dir: "/etc/headscale" },
        integration: { docker: { enabled: true, container_label: HARNESS_LABEL + "=" + net.id } },
      },
    });
    const { cookie: as } = await app.signIn("network_admin");
    const auditor = (await app.signIn("auditor")).cookie;
    const load = async () =>
      (await app.call(loader, "/derp", { as })) as Awaited<ReturnType<typeof loader>>;
    const platform = empty ? "mikrotik" : "linux";
    const port = empty ? 8443 : 443;
    const id = `900:relay.example.com:${port}:3479`;
    const checked = Date.now();
    const valid = { status: "ok" as const, detail: "正常", detailEn: "OK" };
    const result = { dns: valid, tls: valid, https: valid, stun: valid };
    const db = app.ctx.db;
    await db.insert(derpDeployments).values({
      id,
      hostname: form.hostname,
      region: 900,
      port,
      platform,
      protocol: empty ? "https" : "http",
      stunPort: 3479,
      updated: checked,
    });
    const page = await load();
    const input = {
      intent: "publishChecked",
      id,
      checked: String(checked),
      revision: page.publishRevision,
      mode: page.publishMode!,
    };
    const publish = (extra: Record<string, string> = {}, cookie = as) =>
      app.call(action, "/derp", { as: cookie, form: { ...input, ...extra } });
    expect(page.publishMode).toBe(file ? "file" : "policy");
    expect(statusOf(await publish())).toBe(409);
    await db
      .update(derpDeployments)
      .set({ checked, result: { ...result, stun: { ...valid, status: "warning" } } });
    expect(statusOf(await publish())).toBe(409);
    await db.update(derpDeployments).set({ checked, result });
    expect(statusOf(await publish({}, auditor))).toBe(403);
    expect(statusOf(await publish({ revision: "stale" }))).toBe(409);
    expect(statusOf(await publish({ checked: "1234" }))).toBe(409);
    expect(
      await publish({ hostname: "other.example.com", port: "9433", platform: "mikrotik" }),
    ).toMatchObject({
      ok: true,
    });
    const after = await load();
    expect(after.observed).toContainEqual(
      expect.objectContaining({ id: 900, code: empty ? "mt-900" : "linux-900", servers: 1 }),
    );
    expect(statusOf(await publish({ revision: after.publishRevision }))).not.toBe(200);
    const text = empty ? "" : (await net.api.policy.get()).policy;
    if (file) {
      if (!empty) expect(text).toBe(policy);
      const path = net.server.configPath;
      const config = parse(await readFile(path, "utf8"));
      expect(config.derp.paths).toEqual(["/etc/headscale/headplane-derp-900.yaml"]);
      const map = parse(
        await readFile(path.replace(/config.yaml$/, "headplane-derp-900.yaml"), "utf8"),
      );
      expect(map.regions[900].regionname).toBe(empty ? "MikroTik 900" : "Linux 900");
      expect(map.regions[900].nodes[0]).toMatchObject({
        hostname: form.hostname,
        derpport: port,
        stunport: 3479,
        canport80: false,
      });
    } else {
      expect(text).toContain("// retained");
      expect(after.regions).toContainEqual(
        expect.objectContaining({
          hostname: form.hostname,
          port,
          stunPort: 3479,
          canPort80: false,
        }),
      );
    }
  },
);

test("file policies remain available for export but reject writes", async () => {
  await using net = await createTailnet({ policyFile: policy });
  const app = await net.headplane();
  const { cookie: as } = await app.signIn("owner");
  const page = (await app.call(loader, "/derp", { as })) as Awaited<ReturnType<typeof loader>>;
  expect(page).toMatchObject({ url: expect.any(String), writable: false });
  expect(
    statusOf(await app.call(action, "/derp", { as, form: { ...form, revision: page.revision } })),
  ).toBe(403);
  expect((await net.api.policy.get()).policy).toBe(policy);
});

test("track an unpublished relay on a file policy without exposing or replaying its progress secret", async () => {
  await using net = await createTailnet({ policyFile: policy });
  const app = await net.headplane();
  const { cookie: as } = await app.signIn("network_admin");
  const auditor = (await app.signIn("auditor")).cookie;
  const token = "a".repeat(64);
  const track = { ...form, intent: "track", token, protocol: "http" };
  const load = async () =>
    (await app.call(loader, "/derp", { as: auditor })) as Awaited<ReturnType<typeof loader>>;
  const send = (stage: string, secret = token) =>
    app.call(progress, "/api/derp-progress", {
      form: {},
      headers: { authorization: "Bearer " + secret, "x-derp-stage": stage },
    });
  expect(statusOf(await app.call(action, "/derp", { as: auditor, form: track }))).toBe(403);
  expect(
    statusOf(await app.call(action, "/derp", { as, form: { ...track, hostname: "127.0.0.1" } })),
  ).toBe(400);
  expect(await app.call(action, "/derp", { as, form: track })).toMatchObject({ ok: true });
  const page = await load();
  expect(page.deployments).toMatchObject([
    { region: 900, hostname: form.hostname, stage: 0, platform: "mikrotik", protocol: "http" },
  ]);
  expect(JSON.stringify(page)).not.toContain(token);
  expect(page.deployments[0]).not.toHaveProperty("tokenHash");
  expect(statusOf(await send("1", "b".repeat(64)))).toBe(403);
  const clock = vi.spyOn(Date, "now").mockReturnValue(page.deployments[0].expires! + 1);
  try {
    expect(statusOf(await send("2"))).toBe(403);
  } finally {
    clock.mockRestore();
  }
  expect(statusOf(await send("2"))).toBe(204);
  expect(statusOf(await send("1"))).toBe(403);
  expect(statusOf(await send("3-failed"))).toBe(204);
  expect(statusOf(await send("5"))).toBe(403);
  expect((await load()).deployments).toMatchObject([{ stage: 3, failed: true }]);
  expect(
    await app.call(action, "/derp", { as, form: { ...form, intent: "track", protocol: "https" } }),
  ).toMatchObject({ ok: true });
  expect((await load()).deployments).toMatchObject([
    { protocol: "https", stage: 0, failed: false, expires: null },
  ]);
  const linux = { ...form, intent: "track", protocol: "https", platform: "linux" };
  expect(
    statusOf(await app.call(action, "/derp", { as, form: { ...linux, platform: "other" } })),
  ).toBe(400);
  expect(statusOf(await app.call(action, "/derp", { as, form: { ...linux, token } }))).toBe(400);
  expect(
    await app.call(action, "/derp", { as, form: { ...track, protocol: "https" } }),
  ).toMatchObject({ ok: true });
  expect(await app.call(action, "/derp", { as, form: linux })).toMatchObject({ ok: true });
  expect((await load()).deployments).toMatchObject([
    { platform: "linux", expires: null, stage: 0 },
  ]);
  expect(statusOf(await send("1"))).toBe(403);
  expect(
    await app.call(action, "/derp", { as, form: { ...form, intent: "forget" } }),
  ).toMatchObject({ ok: true });
  expect((await load()).deployments).toHaveLength(0);
  expect((await net.api.policy.get()).policy).toBe(policy);
});

test.runIf(process.env.HP_TEST_DIY_IMAGE)(
  "only network writers can edit an existing policy and stale forms never replace ACL changes",
  async () => {
    await using net = await createTailnet({ diyImage: process.env.HP_TEST_DIY_IMAGE });
    const app = await net.headplane();
    const { cookie: as } = await app.signIn("network_admin");
    const load = async () =>
      (await app.call(loader, "/derp", { as })) as Awaited<ReturnType<typeof loader>>;
    const save = async (revision: string, extra: Record<string, string> = {}) =>
      app.call(action, "/derp", { as, form: { ...form, revision, ...extra } });
    expect((await load()).writable).toBe(false);
    expect(statusOf(await save(""))).toBe(403);
    await net.api.policy.set(policy);
    const page = await load();
    expect(page).toMatchObject({ writable: true });
    const auditor = (await app.signIn("auditor")).cookie;
    expect(await app.call(loader, "/derp", { as: auditor })).toMatchObject({ writable: false });
    expect(
      statusOf(
        await app.call(action, "/derp", {
          as: auditor,
          form: { ...form, revision: page.revision },
        }),
      ),
    ).toBe(403);
    expect(statusOf(await save(page.revision, { region: "999" }))).toBe(400);
    expect(statusOf(await save(page.revision, { port: "65536" }))).toBe(400);
    expect(await save(page.revision)).toMatchObject({ ok: true });
    const created = await load();
    expect(created.regions).toContainEqual(
      expect.objectContaining({ id: 900, editable: true, hostname: form.hostname }),
    );
    expect(await save(created.revision, { intent: "update", port: "8443" })).toMatchObject({
      ok: true,
    });
    const changed = await net.api.policy.get();
    expect(changed.policy).toContain("// retained");
    expect(changed.policy).toContain("8443");
    const stale = await load();
    const replacement = "// newer\n" + changed.policy;
    await net.api.policy.set(replacement);
    expect(statusOf(await save(stale.revision, { intent: "remove" }))).toBe(409);
    expect((await net.api.policy.get()).policy).toBe(replacement);
    expect(await save((await load()).revision, { intent: "remove" })).toMatchObject({ ok: true });
    expect((await net.api.policy.get()).policy).not.toContain(form.hostname);
  },
);

test("toggle the official DERP source in Headscale config with fallback and permission checks", async () => {
  await using net = await createTailnet({
    policyFile: policy,
    headscaleConfig: {
      derp: {
        server: { enabled: false },
        urls: ["https://controlplane.tailscale.com/derpmap/default"],
        paths: [],
        auto_update_enabled: false,
      },
    },
  });
  const app = await net.headplane();
  const { cookie: as } = await app.signIn("network_admin");
  const auditor = (await app.signIn("auditor")).cookie;
  const load = async (cookie = as) =>
    (await app.call(loader, "/derp", { as: cookie })) as Awaited<ReturnType<typeof loader>>;

  const initial = await load();
  expect(initial.officialSource).toMatchObject({
    enabled: true,
    canToggle: true,
    canDisable: false,
    reason: null,
  });
  expect((await load(auditor)).officialSource).toMatchObject({
    enabled: true,
    canToggle: false,
    reason: "permission",
  });

  expect(
    statusOf(
      await app.call(action, "/derp", {
        as: auditor,
        form: {
          intent: "toggleOfficialSource",
          enabled: "false",
          revision: initial.officialSource.revision,
        },
      }),
    ),
  ).toBe(403);

  // Without any custom or embedded DERP source, disabling is refused.
  expect(
    statusOf(
      await app.call(action, "/derp", {
        as,
        form: {
          intent: "toggleOfficialSource",
          enabled: "false",
          revision: initial.officialSource.revision,
        },
      }),
    ),
  ).toBe(400);

  // With an embedded DERP region configured, disabling writes derp.urls: [] and re-enabling restores it.
  await using withFallback = await createTailnet({
    policyFile: policy,
    headscaleConfig: {
      derp: {
        server: {
          enabled: true,
          region_id: 999,
          stun_listen_addr: "0.0.0.0:3478",
          private_key_path: "/var/lib/headscale/derp_server_private.key",
        },
        urls: ["https://controlplane.tailscale.com/derpmap/default"],
        paths: [],
        auto_update_enabled: false,
      },
    },
  });
  const fallbackApp = await withFallback.headplane();
  const writer = (await fallbackApp.signIn("network_admin")).cookie;
  const loadFallback = async () =>
    (await fallbackApp.call(loader, "/derp", { as: writer })) as Awaited<ReturnType<typeof loader>>;

  const ready = await loadFallback();
  expect(ready.officialSource).toMatchObject({
    enabled: true,
    canToggle: true,
    canDisable: true,
  });
  expect(
    await fallbackApp.call(action, "/derp", {
      as: writer,
      form: {
        intent: "toggleOfficialSource",
        enabled: "false",
        revision: ready.officialSource.revision,
      },
    }),
  ).toMatchObject({ ok: true });
  expect(parse(await readFile(withFallback.server.configPath, "utf8")).derp.urls).toEqual([]);

  const disabled = await loadFallback();
  expect(disabled.officialSource.enabled).toBe(false);
  expect(
    await fallbackApp.call(action, "/derp", {
      as: writer,
      form: {
        intent: "toggleOfficialSource",
        enabled: "true",
        revision: disabled.officialSource.revision,
      },
    }),
  ).toMatchObject({ ok: true });
  expect(parse(await readFile(withFallback.server.configPath, "utf8")).derp.urls).toEqual([
    "https://controlplane.tailscale.com/derpmap/default",
  ]);
});
