import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-sqlite";
import { migrate } from "drizzle-orm/node-sqlite/migrator";
import { describe, expect, test, vi } from "vitest";

import { notificationDestinations, notificationTemplates } from "~/server/db/schema";
import {
  coalescePathChanges,
  createNotificationMonitor,
  isQuietHours,
  trackChanges,
} from "~/server/notifications/monitor";
import {
  decryptNotificationSecret,
  encryptNotificationSecret,
  maskNotificationSecret,
  ensureNotificationTemplates,
} from "~/server/notifications/notification";
import {
  eventVariables,
  renderNotificationTemplate,
  sampleVariables,
  validateNotificationTemplate,
} from "~/utils/notification-templates";

describe("notification templates and secrets", () => {
  test("renders supported variables and keeps unknown placeholders visible", () => {
    const rendered = renderNotificationTemplate("{{event}} / {{missing}}", {
      event: "machine.status",
      status: "offline",
      message: "lost contact",
      time: "2026/12/20 16:05",
      provider: "tg",
      machine: "router",
      machine_ip: "100.64.0.2",
      headscale_url: "https://hs.example.com",
      previous_status: "online",
      current_status: "offline",
      previous_path: "direct",
      current_path: "derp",
      derp_name: "Shanghai",
      change_count: "1",
      change_summary: "router → peer: direct → derp (Shanghai)",
      path: "derp",
      target_machine: "peer",
      target_ip: "100.64.0.3",
    });
    expect(rendered).toBe("machine.status / {{missing}}");
  });

  test("rejects unknown variables", () => {
    expect(validateNotificationTemplate("{{event}}", "{{machine}} {{not_allowed}}")).toEqual([
      "not_allowed",
    ]);
  });

  test("encrypts secrets and only exposes a masked suffix", () => {
    const encrypted = encryptNotificationSecret("bot-token-1234", "cookie-secret");
    expect(encrypted).not.toContain("bot-token-1234");
    expect(decryptNotificationSecret(encrypted, "cookie-secret")).toBe("bot-token-1234");
    expect(maskNotificationSecret(encrypted)).toMatch(/^••••/);
  });
});
const router = {
  id: "1",
  nodeKey: "a",
  givenName: "router",
  name: "gateway",
  ipAddresses: ["100.64.0.1"],
  online: true,
  expiry: "0001-01-01T00:00:00Z",
};
const nas = { ...router, id: "2", nodeKey: "b", givenName: "nas", ipAddresses: ["100.64.0.2"] };
const now = Date.now();
const sample = (path: "direct" | "derp" | "unknown" | "peer", offset: number, reverse = false) => ({
  status: "running" as const,
  rows: [
    {
      sourceKey: reverse ? "b" : "a",
      targetKey: reverse ? "a" : "b",
      path,
      probeMs: 8,
      observedAt: new Date(now + offset).toISOString(),
    },
  ],
});
const empty = { status: "off" as const, rows: [] };

test("device status ignores first sight, expiry and removal, and survives node key changes", () => {
  const track = trackChanges();
  expect(track([router, nas], empty)).toEqual([]);
  const offline = { ...router, nodeKey: "c", online: false };
  expect(track([offline], empty)).toMatchObject([
    { event: "machine.offline", source: { givenName: "router" } },
  ]);
  expect(track([offline], empty)).toEqual([]);
  expect(track([router], empty)).toMatchObject([{ event: "machine.online" }]);
  expect(track([{ ...offline, expiry: "2020-01-01T00:00:00Z" }], empty)).toEqual([]);
  expect(track([router], empty)).toEqual([]);
});
test("opposite probe directions share a stable baseline across empty batches", () => {
  const track = trackChanges();
  const nodes = [router, nas];
  expect(track(nodes, sample("direct", 0), now)).toEqual([]);
  expect(track(nodes, empty, now + 60000)).toEqual([]);
  expect(track(nodes, sample("unknown", 70000), now + 70000)).toEqual([]);
  expect(track(nodes, sample("derp", 90000, true), now + 90000)).toEqual([]);
  expect(track(nodes, sample("derp", 91000, true), now + 91000)).toMatchObject([
    {
      event: "connection.changed",
      before: "direct",
      after: "derp",
      source: { givenName: "nas" },
      target: { givenName: "router" },
    },
  ]);
  expect(track(nodes, sample("direct", 92000), now + 92000)).toEqual([]);
  expect(track(nodes, sample("derp", 93000), now + 93000)).toEqual([]);
  expect(track(nodes, sample("peer", 94000), now + 94000)).toEqual([]);
  expect(track(nodes, sample("peer", 95000), now + 95000)).toMatchObject([
    { before: "derp", after: "peer" },
  ]);
  track([router], empty, now + 96000);
  expect(track(nodes, sample("direct", 97000), now + 97000)).toEqual([]);
});
test("path alerts identify the relay on entry and exit, even when the probe reverses", () => {
  const track = trackChanges();
  const nodes = [router, nas];
  const relay = sample("derp", 1000);
  const named = { ...relay, rows: [{ ...relay.rows[0], regionId: 900, derpName: "Shanghai" }] };
  const name = (change: Parameters<typeof eventVariables>[0]) =>
    eventVariables(change, "tg", "https://example.org", "12:00").derp_name;
  track(nodes, sample("direct", 0), now);
  expect(track(nodes, named, now + 1000)).toEqual([]);
  expect(
    name(
      track(
        nodes,
        { ...named, rows: [{ ...named.rows[0], observedAt: new Date(now + 2000).toISOString() }] },
        now + 2000,
      )[0],
    ),
  ).toBe("Shanghai");
  expect(track(nodes, sample("direct", 3000, true), now + 3000)).toEqual([]);
  expect(name(track(nodes, sample("direct", 4000, true), now + 4000)[0])).toBe("Shanghai");
  expect(track(nodes, sample("peer", 5000), now + 5000)).toEqual([]);
  expect(name(track(nodes, sample("peer", 6000), now + 6000)[0])).toBe("—");
  const unknown = sample("derp", 7000);
  expect(
    track(nodes, { ...unknown, rows: [{ ...unknown.rows[0], regionId: 777 }] }, now + 7000),
  ).toEqual([]);
  const confirmedUnknown = {
    ...unknown,
    rows: [{ ...unknown.rows[0], regionId: 777, observedAt: new Date(now + 8000).toISOString() }],
  };
  expect(name(track(nodes, confirmedUnknown, now + 8000)[0])).toBe("DERP #777");
  expect(validateNotificationTemplate("{{derp_name}}", "x", "machine.online")).toContain(
    "derp_name",
  );
});

test("folds reverse probes into the same pair and drops intermediate DERP names", () => {
  const first = {
    event: "connection.changed" as const,
    source: router,
    target: nas,
    before: "direct",
    after: "derp",
    derpName: "Shanghai",
  };
  const back = { ...first, source: nas, target: router, before: "derp", after: "direct" };
  expect(coalescePathChanges([first, back])).toEqual([]);
  const merged = coalescePathChanges([first, { ...back, after: "peer" }]);
  expect(merged).toMatchObject([{ before: "direct", after: "peer", derpName: undefined }]);
  expect(merged[0]).toMatchObject({ source: router, target: nas });
});

test("quiet hours use Asia/Shanghai and support overnight windows", () => {
  const midnightThirty = Date.parse("2026-12-20T16:30:00.000Z");
  const morning = Date.parse("2026-12-21T01:00:00.000Z");
  expect(isQuietHours(midnightThirty, { start: "23:00", end: "08:00" })).toBe(true);
  expect(isQuietHours(morning, { start: "23:00", end: "08:00" })).toBe(false);
});

function digestFixture() {
  const db = drizzle(":memory:");
  migrate(db, { migrationsFolder: "./drizzle" });
  ensureNotificationTemplates(db);
  const stamp = new Date(now);
  const destination = {
    id: "digest",
    name: "Digest",
    type: "tg" as const,
    createdAt: stamp,
    updatedAt: stamp,
    settings: {
      tested: true,
      target: "original",
      subscriptions: {
        "connection.changed": "default-connection-changed",
        "machine.offline": "default-machine-offline",
        "machine.online": "default-machine-online",
      },
    },
  };
  db.insert(notificationDestinations).values(destination).run();
  const phone = { ...router, id: "3", nodeKey: "c", givenName: "phone" };
  const sent: { target?: string; event: string; title: string; body: string }[] = [];
  let nodes = [router, nas, phone];
  let snapshot = sample("direct", 0);
  vi.useFakeTimers({ now });
  const monitor = createNotificationMonitor({
    db,
    encryptionSecret: "unused",
    headscaleUrl: "https://example.org",
    readNodes: async () => nodes,
    probes: () => snapshot,
    send: async (dest, message) => {
      sent.push({ target: dest.settings.target, ...message });
    },
  });
  return {
    db,
    destination,
    sent,
    async poll(ms: number, path?: "direct" | "derp" | "peer", peer = "b", online = true) {
      vi.setSystemTime(now + ms);
      nodes = [router, { ...nas, online }, phone];
      const row = sample(path ?? "unknown", ms).rows[0];
      snapshot = { status: "running", rows: path ? [{ ...row, targetKey: peer }] : [] };
      await monitor.poll();
    },
    async [Symbol.asyncDispose]() {
      vi.useRealTimers();
      await monitor.dispose();
      db.$client.close();
    },
  };
}

test("supports a 30-minute downgrade-only window and cancels recovered changes", async () => {
  await using fixture = digestFixture();
  const { poll, sent, db, destination } = fixture;
  db.update(notificationDestinations)
    .set({
      settings: { ...destination.settings, pathBatchMinutes: 30, pathOnlyDowngrade: true },
    })
    .where(eq(notificationDestinations.id, destination.id))
    .run();
  await poll(0, "direct");
  await poll(30_000, "derp");
  await poll(60_000, "derp");
  await poll(90_000, "direct");
  await poll(120_000, "direct");
  await poll(1_920_000);
  expect(sent).toEqual([]);
  await poll(1_950_000, "derp");
  await poll(1_980_000, "derp");
  await poll(3_779_999);
  expect(sent).toEqual([]);
  await poll(3_780_000);
  expect(sent).toMatchObject([{ title: "连接方式变化（1 条）" }]);
});

test("sends one digest five minutes after confirmation even on an empty poll", async () => {
  await using fixture = digestFixture();
  const { poll, sent, db, destination } = fixture;
  await poll(0, "direct");
  await poll(30_000, "derp");
  await poll(60_000, "derp");
  db.insert(notificationDestinations)
    .values({ ...destination, id: "late", settings: { ...destination.settings, target: "late" } })
    .run();
  await poll(90_000, "direct", "c");
  await poll(120_000, "peer", "c");
  await poll(150_000, "peer", "c");
  await poll(359_999);
  expect(sent).toEqual([]);
  await poll(360_000);
  expect(sent).toMatchObject([{ target: "original", title: "连接方式变化（2 条）" }]);
  expect(sent[0].body).toContain("router → nas: direct → derp");
  expect(sent[0].body).toContain("router → phone: direct → peer");
  await poll(450_000);
  await poll(750_000);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toMatchObject({ target: "late", title: "连接方式变化（1 条）" });
  expect(sent[1].body).not.toContain("nas");
});

test("discards recovered paths and stale digests while device status alerts stay immediate", async () => {
  await using fixture = digestFixture();
  const { poll, sent } = fixture;
  await poll(0, "direct");
  await poll(30_000, "derp");
  await poll(60_000, "derp");
  await poll(90_000, "direct");
  await poll(120_000, "direct");
  await poll(360_000);
  expect(sent).toEqual([]);
  await poll(390_000, "derp");
  await poll(420_000, "derp");
  await poll(425_000, undefined, "b", false);
  expect(sent).toMatchObject([{ event: "machine.offline" }]);
  await poll(430_000);
  expect(sent[1].event).toBe("machine.online");
  await poll(720_000);
  expect(sent).toHaveLength(2);
});

test("keeps each pair in one delivery for existing single-pair templates", async () => {
  await using fixture = digestFixture();
  const { poll, sent, db } = fixture;
  db.update(notificationTemplates)
    .set({
      title: "{{machine}} / {{target_machine}}",
      body: "{{previous_path}} to {{current_path}}",
    })
    .where(eq(notificationTemplates.id, "default-connection-changed"))
    .run();
  await poll(0, "direct");
  await poll(30_000, "derp");
  await poll(60_000, "derp");
  await poll(90_000, "direct", "c");
  await poll(120_000, "peer", "c");
  await poll(150_000, "peer", "c");
  await poll(360_000);
  expect(sent).toMatchObject([
    {
      title: "router / nas",
      body: "direct to derp\n\nrouter / phone\ndirect to peer",
    },
  ]);
});

test("equivalent settings with a different key order keep a pending digest", async () => {
  await using fixture = digestFixture();
  const { poll, sent, db, destination } = fixture;
  await poll(0, "direct");
  await poll(30_000, "derp");
  await poll(60_000, "derp");
  db.update(notificationDestinations)
    .set({
      settings: {
        subscriptions: destination.settings.subscriptions,
        target: destination.settings.target,
        tested: destination.settings.tested,
      },
    })
    .where(eq(notificationDestinations.id, destination.id))
    .run();
  await poll(360_000);
  expect(sent).toMatchObject([{ title: "连接方式变化（1 条）" }]);
});

test("a changed recipient never inherits a pending digest", async () => {
  await using fixture = digestFixture();
  const { poll, sent, db, destination } = fixture;
  await poll(0, "direct");
  await poll(30_000, "derp");
  await poll(60_000, "derp");
  db.update(notificationDestinations)
    .set({ settings: { ...destination.settings, target: "replacement" } })
    .run();
  await poll(360_000);
  expect(sent).toEqual([]);
});

test.each([true, false])(
  "upgrades a stock path template with DERP line %s and preserves edits",
  (withDerp) => {
    const db = drizzle(":memory:");
    migrate(db, { migrationsFolder: "./drizzle" });
    const id = "default-connection-changed";
    const stamp = new Date();
    db.insert(notificationTemplates)
      .values({
        id,
        name: "Path",
        event: "connection.changed",
        title: withDerp ? "连接方式变化：{{machine}} → {{target_machine}}" : "Path",
        body:
          "地址：{{machine_ip}} → {{target_ip}}\n路径：{{previous_path}} → {{current_path}}\n" +
          (withDerp ? "DERP 中转：{{derp_name}}\n" : "") +
          "时间：{{time}}",
        createdAt: stamp,
        updatedAt: stamp,
      })
      .run();
    const body = () =>
      db.select().from(notificationTemplates).where(eq(notificationTemplates.id, id)).get()!.body;
    ensureNotificationTemplates(db);
    const saved = db
      .select()
      .from(notificationTemplates)
      .where(eq(notificationTemplates.id, id))
      .get()!;
    expect(saved.title).toBe(withDerp ? "连接方式变化（{{change_count}} 条）" : "Path");
    const preview = sampleVariables("connection.changed", "tg", "https://example.org", "12:00");
    expect(renderNotificationTemplate(body(), preview)).toContain(
      "router → nas: direct → derp (上海)",
    );
    db.update(notificationTemplates)
      .set({ body: "custom" })
      .where(eq(notificationTemplates.id, id))
      .run();
    ensureNotificationTemplates(db);
    expect(body()).toBe("custom");
    db.$client.close();
  },
);

test("sample content follows the selected event and flags invalid fields", () => {
  const preview = (event: string) => sampleVariables(event, "tg", "https://example.org", "12:00");
  expect(
    renderNotificationTemplate(
      "{{previous_status}} → {{current_status}}",
      preview("machine.online"),
    ),
  ).toBe("offline → online");
  expect(
    renderNotificationTemplate(
      "{{machine}} → {{target_machine}} / {{previous_path}} → {{current_path}}",
      preview("connection.changed"),
    ),
  ).toBe("router → nas / direct → derp");
  expect(
    validateNotificationTemplate("{{previous_path}}", "{{machine.ip}}", "machine.offline"),
  ).toContain("previous_path");
  expect(validateNotificationTemplate("{{machine.ip}}", "x")).not.toEqual([]);
});
test("dispatch honors verified opt-in, selected template, pause, failed polls and shutdown", async () => {
  const db = drizzle(":memory:");
  migrate(db, { migrationsFolder: "./drizzle" });
  ensureNotificationTemplates(db);
  const stamp = new Date();
  const id = "custom";
  db.insert(notificationTemplates)
    .values({
      id,
      event: "machine.offline",
      title: "{{machine}} {{status}}",
      name: "Custom",
      body: "{{previous_status}} → {{current_status}}",
      createdAt: stamp,
      updatedAt: stamp,
    })
    .run();
  ensureNotificationTemplates(db);
  for (const [name, settings] of Object.entries({
    verified: { tested: true, subscriptions: { "machine.offline": id } },
    untested: { subscriptions: { "machine.offline": id } },
    unbound: { tested: true },
  })) {
    db.insert(notificationDestinations)
      .values({ id: name, name, settings, type: "tg", createdAt: stamp, updatedAt: stamp })
      .run();
  }
  let online = true,
    fail = false;
  const sent: string[] = [];
  const monitor = createNotificationMonitor({
    db,
    encryptionSecret: "unused",
    headscaleUrl: "https://example.org",
    readNodes: async () => {
      if (fail) throw new Error();
      return [{ ...router, online }];
    },
    probes: () => empty,
    send: async (_, msg) => {
      sent.push(msg.title + " / " + msg.body);
    },
  });
  await monitor.poll();
  fail = true;
  await monitor.poll();
  fail = false;
  online = false;
  await monitor.poll();
  await monitor.poll();
  online = true;
  await monitor.poll();
  db.update(notificationTemplates)
    .set({ enabled: false })
    .where(eq(notificationTemplates.id, id))
    .run();
  online = false;
  await monitor.poll();
  db.update(notificationTemplates)
    .set({ enabled: true })
    .where(eq(notificationTemplates.id, id))
    .run();
  db.update(notificationDestinations)
    .set({ enabled: false })
    .where(eq(notificationDestinations.id, "verified"))
    .run();
  online = true;
  await monitor.poll();
  online = false;
  await monitor.poll();
  await monitor.dispose();
  await monitor.poll();
  expect(sent).toEqual(["router offline / online → offline"]);
  db.$client.close();
});

test("a failed delivery does not stop the queue and pending messages use the latest saved template", async () => {
  const db = drizzle(":memory:");
  migrate(db, { migrationsFolder: "./drizzle" });
  ensureNotificationTemplates(db);
  const stamp = new Date();
  const id = "default-machine-offline";
  db.insert(notificationDestinations)
    .values({
      id: "alerts",
      name: "Alerts",
      type: "tg",
      createdAt: stamp,
      updatedAt: stamp,
      settings: { tested: true, subscriptions: { "machine.offline": id } },
    })
    .run();
  let online = true;
  let failedAttempts = 0;
  const sent: string[] = [];
  const monitor = createNotificationMonitor({
    db,
    encryptionSecret: "unused",
    headscaleUrl: "https://example.org",
    readNodes: async () => [
      { ...router, online },
      { ...nas, online },
    ],
    probes: () => empty,
    send: async (_, message) => {
      if (message.title.includes("router")) {
        failedAttempts++;
        db.update(notificationTemplates)
          .set({ title: "Alert: {{machine}}" })
          .where(eq(notificationTemplates.id, id))
          .run();
        throw new Error("Temporary delivery failure");
      }
      sent.push(message.title);
    },
  });
  try {
    await monitor.poll();
    online = false;
    await monitor.poll();
      expect(sent).toEqual(["Alert: nas"]);
    expect(failedAttempts).toBe(2);
  } finally {
    await monitor.dispose();
    db.$client.close();
  }
});
