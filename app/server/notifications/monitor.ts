import { eq } from "drizzle-orm";

import type { Machine } from "~/types";
import log from "~/utils/log";
import { isNoExpiry } from "~/utils/node-info";
import {
  eventVariables,
  notificationTime,
  renderNotificationTemplate,
  type Change,
} from "~/utils/notification-templates";
import type { ProbeSnapshot } from "~/utils/traffic";

import {
  notificationDestinations as destinations,
  notificationTemplates as templates,
} from "../db/schema";
import { sendNotification, type NotificationDb } from "./notification";

type Device = Pick<
  Machine,
  "id" | "name" | "givenName" | "ipAddresses" | "nodeKey" | "expiry" | "online"
>;

export function trackChanges() {
  let states = new Map<string, boolean>();
  const paths = new Map<string, { source: string; target: string; at: number; path: string }>();
  return (devices: Device[], snapshot: ProbeSnapshot, now = Date.now()) => {
    const changes: Change[] = [];
    const online = new Map<string, Device>();
    const next = new Map<string, boolean>();
    for (const source of devices) {
      if (!isNoExpiry(source.expiry) && !(Date.parse(source.expiry!) > now)) continue;
      if (typeof source.online !== "boolean") continue;
      if (source.online && source.nodeKey) online.set(source.nodeKey, source);
      next.set(source.id, source.online);
      if (states.has(source.id) && states.get(source.id) !== source.online) {
        changes.push({ event: source.online ? "machine.online" : "machine.offline", source });
      }
    }
    states = next;
    // The scheduler rotates through batches and reverses direction on every sweep.
    for (const [key, p] of paths) {
      if (!online.has(p.source) || !online.has(p.target) || now - p.at > 3600000) paths.delete(key);
    }
    for (const row of snapshot.rows) {
      const source = online.get(row.sourceKey),
        target = online.get(row.targetKey);
      const at = Date.parse(row.observedAt);
      if (
        !source ||
        !target ||
        source === target ||
        row.path === "unknown" ||
        !Number.isFinite(at) ||
        now - at >= 60000 ||
        at > now + 5000
      )
        continue;
      const key = [source.nodeKey, target.nodeKey].sort().join("/");
      const last = paths.get(key);
      if (last && last.at >= at) continue;
      paths.set(key, { source: source.nodeKey, target: target.nodeKey, at, path: row.path });
      if (last && last.path !== row.path)
        changes.push({
          event: "connection.changed",
          source,
          target,
          before: last.path,
          after: row.path,
        });
    }
    return changes;
  };
}

interface Options {
  db: NotificationDb;
  readNodes: (signal: AbortSignal) => Promise<Device[]>;
  probes: () => ProbeSnapshot;
  encryptionSecret: string;
  headscaleUrl: string;
  send?: typeof sendNotification;
}
export function createNotificationMonitor({
  db,
  readNodes,
  probes,
  encryptionSecret,
  headscaleUrl,
  send = sendNotification,
}: Options) {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setInterval> | undefined;
  let track = trackChanges();
  let polling = false;
  let deliveries = Promise.resolve();
  function active() {
    return db
      .select()
      .from(destinations)
      .where(eq(destinations.enabled, true))
      .all()
      .filter((d) => d.settings.tested && Object.keys(d.settings.subscriptions ?? {}).length);
  }
  async function poll() {
    if (polling || signal.aborted) return;
    polling = true;
    try {
      if (!active().length) {
        track = trackChanges();
        return;
      }
      const machines = await readNodes(AbortSignal.any([signal, AbortSignal.timeout(5000)]));
      if (signal.aborted) return;
      const changes = track(machines, probes());
      if (!changes.length) return;
      const time = notificationTime();
      const enabled = db.select().from(templates).where(eq(templates.enabled, true)).all();
      const recipients = active();
      for (const change of changes) {
        for (const dest of recipients) {
          const id = dest.settings.subscriptions?.[change.event];
          if (!id) continue;
          if (!enabled.some((t) => t.id === id && t.event === change.event)) continue;
          deliveries = deliveries
            .then(async () => {
              if (signal.aborted) return;
              const current = db
                .select()
                .from(destinations)
                .where(eq(destinations.id, dest.id))
                .get();
              if (
                !current?.enabled ||
                current.type !== dest.type ||
                JSON.stringify(current.settings) !== JSON.stringify(dest.settings)
              )
                return;
              const selected = db.select().from(templates).where(eq(templates.id, id)).get();
              if (!selected?.enabled || selected.event !== change.event) return;
              const vars = eventVariables(change, current.type, headscaleUrl, time);
              const message = {
                event: change.event,
                title: renderNotificationTemplate(selected.title, vars),
                body: renderNotificationTemplate(selected.body, vars),
              };
              await send(current, message, encryptionSecret, signal);
            })
            .catch(() => {
              if (!signal.aborted)
                log.warn(
                  "server",
                  "Notification delivery failed (%s, %s)",
                  change.event,
                  dest.type,
                );
            });
        }
      }
      return deliveries;
    } catch {
      if (!signal.aborted) log.warn("server", "Notification poll failed. Keeping previous state.");
    } finally {
      polling = false;
    }
  }
  return {
    poll,
    start() {
      if (timer || signal.aborted) return;
      timer = setInterval(() => void poll(), 5000);
      timer.unref();
      void poll();
    },
    dispose() {
      clearInterval(timer);
      controller.abort();
      return deliveries;
    },
  };
}
