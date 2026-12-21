import { expect, test, vi } from "vitest";

import { action, loader } from "~/routes/settings/notifications/overview";
import { notificationDestinations } from "~/server/db/schema";
import { createNotificationMonitor } from "~/server/notifications/monitor";

import { createTailnet } from "../../harness/tailnet";
import { statusOf } from "../../support/app";

test("only a tested destination receives the selected offline and recovery messages", async () => {
  await using network = await createTailnet();
  const app = await network.headplane();
  const as = (await app.signIn("owner")).cookie;
  const path = "/settings/notifications";
  const submit = (form: Record<string, string>) => app.call(action, path, { as, form });
  const device = await network.node({ name: "router", user: "alice@" });
  const secret = "123456:notification-test";
  const settings = {
    intent: "save_destination",
    name: "Test chat",
    type: "tg",
    target: "-42",
    enabled: "on",
  };
  expect(await submit({ ...settings, secret })).toMatchObject({ ok: true });
  const row = app.ctx.db.select().from(notificationDestinations).get()!;
  const id = row.id;
  const data = JSON.stringify(await app.call(loader, path, { as }));
  expect(data).not.toContain(secret);
  expect(data).not.toContain(row.settings.secret!);
  const subscription = {
    intent: "subscribe",
    id,
    "machine.offline": "default-machine-offline",
    "machine.online": "default-machine-online",
    "connection.changed": "",
  };
  const check = {
    intent: "send_test",
    destination_id: id,
    template_id: "default-connection-changed",
  };
  const messages: string[] = [];
  let accept = false;
  const original = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: RequestInfo | URL, options?: RequestInit) => {
    if (!String(url).startsWith("https://api.telegram.org/")) return original(url, options);
    const body = JSON.parse(String(options?.body));
    messages.push(body.text);
    return Response.json({ ok: accept });
  });
  try {
    expect(statusOf(await submit(check))).toBe(502);
    expect(statusOf(await submit(subscription))).toBe(409);
    accept = true;
    expect(await submit(check)).toMatchObject({ ok: true });
    expect(messages[1]).toMatch(/测试[\s\S]*router[\s\S]*nas[\s\S]*direct[\s\S]*derp/);
    expect(
      statusOf(await submit({ ...subscription, "machine.online": "default-machine-offline" })),
    ).toBe(400);
    expect(await submit(subscription)).toMatchObject({ ok: true });
    const template = {
      intent: "save_template",
      event: "machine.offline",
      name: "Short alert",
      title: "{{machine}} offline",
      body: "{{previous_status}} → {{current_status}}",
      enabled: "on",
    };
    const saved = await submit(template);
    expect(saved).toMatchObject({ ok: true });
    const templateId = (saved as { data: { id: string } }).data.id;
    expect(await submit({ ...subscription, "machine.offline": templateId })).toMatchObject({
      ok: true,
    });
    expect(statusOf(await submit({ ...template, id: templateId, event: "machine.online" }))).toBe(
      409,
    );
    expect(statusOf(await submit({ intent: "delete_template", id: templateId }))).toBe(409);
    expect(await submit(subscription)).toMatchObject({ ok: true });
    expect(await submit({ intent: "delete_template", id: templateId })).toMatchObject({ ok: true });
    const monitor = createNotificationMonitor({
      db: app.ctx.db,
      readNodes: network.api.nodes.list,
      probes: app.ctx.probes.snapshot,
      encryptionSecret: app.ctx.config.server.cookie_secret,
      headscaleUrl: network.server.url,
    });
    await monitor.poll();
    expect(messages).toHaveLength(2);
    await device.down();
    await monitor.poll();
    await monitor.poll();
    expect(messages[2]).toContain("设备离线：router");
    await device.up();
    await monitor.poll();
    await monitor.dispose();
    expect(messages[3]).toContain("设备恢复在线：router");
    expect(messages).toHaveLength(4);
    expect(await submit({ ...settings, id, target: "-43" })).toMatchObject({ ok: true });
    expect(statusOf(await submit(subscription))).toBe(409);
    expect(await app.call(loader, path, { as })).toMatchObject({
      destinations: [{ tested: false, subscriptions: {} }],
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

test("Bark imports a sample URL privately and tests the API result before enabling subscriptions", async () => {
  await using network = await createTailnet();
  const app = await network.headplane();
  const as = (await app.signIn("owner")).cookie;
  const path = "/settings/notifications";
  const submit = (form: Record<string, string>) => app.call(action, path, { as, form });
  const save = { intent: "save_destination", name: "iPhone", type: "bark", enabled: "on" };
  const key = "mock-device-key";
  const url = "https://api.day.app/" + key + "/title/body?group=example&ttl=600";
  expect(
    statusOf(await submit({ ...save, secret: url.replace("api.day.app", "other.example") })),
  ).toBe(400);
  expect(statusOf(await submit({ ...save, secret: key, ttl: "-1" }))).toBe(400);
  expect(await submit({ ...save, secret: url })).toMatchObject({ ok: true });
  const row = app.ctx.db.select().from(notificationDestinations).get()!;
  const id = row.id;
  const data = await app.call(loader, path, { as });
  expect(data).toMatchObject({
    destinations: [{ type: "bark", group: "example", ttl: 600, tested: false }],
  });
  expect(JSON.stringify(data)).not.toContain(key);
  expect(JSON.stringify(data)).not.toContain(row.settings.secret!);
  expect(JSON.stringify(row)).not.toContain(key);
  const testMessage = {
    intent: "send_test",
    destination_id: id,
    template_id: "default-connection-changed",
  };
  const subscribe = {
    intent: "subscribe",
    id,
    "machine.offline": "default-machine-offline",
    "machine.online": "",
    "connection.changed": "",
  };
  const device = await network.node({ name: "bark-router", user: "alice@" });
  const original = globalThis.fetch;
  let code = 400;
  const messages: RequestInit[] = [];
  vi.stubGlobal("fetch", async (address: RequestInfo | URL, options: RequestInit) => {
    if (String(address).startsWith(network.server.url)) return original(address, options);
    expect(String(address)).toBe("https://api.day.app/push");
    messages.push(options);
    return Response.json({ code });
  });
  try {
    expect(statusOf(await submit(testMessage))).toBe(502);
    expect(statusOf(await submit(subscribe))).toBe(409);
    code = 200;
    expect(await submit(testMessage)).toMatchObject({ ok: true });
    expect(messages[1]).toMatchObject({ method: "POST", redirect: "error" });
    expect(JSON.parse(String(messages[1].body))).toEqual({
      device_key: key,
      group: "example",
      ttl: 600,
      title: expect.stringContaining("[测试]"),
      body: expect.stringContaining("direct → derp"),
    });
    expect(await submit(subscribe)).toMatchObject({ ok: true });
    expect(await submit({ ...save, id, group: "运维 & 家庭", ttl: "" })).toMatchObject({
      ok: true,
    });
    expect(await app.call(loader, path, { as })).toMatchObject({
      destinations: [
        { tested: true, subscriptions: { "machine.offline": "default-machine-offline" } },
      ],
    });
    expect(await submit(testMessage)).toMatchObject({ ok: true });
    const payload = JSON.parse(String(messages[2].body));
    expect(payload.group).toBe("运维 & 家庭");
    expect(payload).not.toHaveProperty("ttl");
    const monitor = createNotificationMonitor({
      db: app.ctx.db,
      readNodes: network.api.nodes.list,
      probes: app.ctx.probes.snapshot,
      encryptionSecret: app.ctx.config.server.cookie_secret,
      headscaleUrl: network.server.url,
    });
    try {
      await monitor.poll();
      await device.down();
      await monitor.poll();
      await monitor.poll();
      expect(messages).toHaveLength(4);
      expect(JSON.parse(String(messages[3].body))).toMatchObject({
        device_key: key,
        title: "设备离线：bark-router",
        body: expect.stringContaining("online → offline"),
        group: "运维 & 家庭",
      });
    } finally {
      await monitor.dispose();
    }
    expect(await submit({ ...save, id, secret: "new-test-key" })).toMatchObject({ ok: true });
    expect(statusOf(await submit(subscribe))).toBe(409);
  } finally {
    vi.unstubAllGlobals();
  }
});
