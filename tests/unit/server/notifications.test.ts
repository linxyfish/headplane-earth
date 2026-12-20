import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-sqlite";
import { migrate } from "drizzle-orm/node-sqlite/migrator";
import { describe, expect, test } from "vitest";

import { notificationDestinations, notificationTemplates } from "~/server/db/schema";
import { createNotificationMonitor, trackChanges } from "~/server/notifications/monitor";
import {
  decryptNotificationSecret,
  encryptNotificationSecret,
  maskNotificationSecret,
  ensureNotificationTemplates,
} from "~/server/notifications/notification";
import {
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
test("opposite probe directions share a baseline across empty batches, ignoring older and unknown samples", () => {
  const track = trackChanges();
  const nodes = [router, nas];
  expect(track(nodes, sample("direct", 0), now)).toEqual([]);
  expect(track(nodes, empty, now + 60000)).toEqual([]);
  expect(track(nodes, sample("unknown", 70000), now + 70000)).toEqual([]);
  expect(track(nodes, sample("derp", 90000, true), now + 90000)).toMatchObject([
    {
      event: "connection.changed",
      before: "direct",
      after: "derp",
      source: { givenName: "nas" },
      target: { givenName: "router" },
    },
  ]);
  expect(track(nodes, sample("direct", 85000), now + 91000)).toEqual([]);
  expect(track(nodes, sample("peer", 93000), now + 93000)).toMatchObject([
    { before: "derp", after: "peer" },
  ]);
  track([router], empty, now + 94000);
  expect(track(nodes, sample("direct", 95000), now + 95000)).toEqual([]);
});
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
  } finally {
    await monitor.dispose();
    db.$client.close();
  }
});
