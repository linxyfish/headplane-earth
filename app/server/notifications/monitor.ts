import { eq } from "drizzle-orm";

import type { Machine } from "~/types";
import log from "~/utils/log";
import { isNoExpiry } from "~/utils/node-info";
import {
  eventVariables,
  formatPathChange,
  notificationTime,
  renderNotificationTemplate,
  type Change,
} from "~/utils/notification-templates";
import type { ProbeSnapshot } from "~/utils/traffic";

import {
  notificationDestinations as destinations,
  notificationTemplates as templates,
  type NotificationDestination,
} from "../db/schema";
import { sendNotification, type NotificationDb } from "./notification";

type Device = Pick<
  Machine,
  "id" | "name" | "givenName" | "ipAddresses" | "nodeKey" | "expiry" | "online"
>;

const pathConfirmations = 2;
const defaultPathNotificationBatchMs = 5 * 60_000;

type PathChange = Extract<Change, { event: "connection.changed" }>;
type QuietHours = NonNullable<NotificationDestination["settings"]["quietHours"]>;

function pathNotificationBatchMs(settings: NotificationDestination["settings"]) {
  const minutes = settings.pathBatchMinutes;
  return typeof minutes === "number" && Number.isInteger(minutes) && minutes >= 1 && minutes <= 60
    ? minutes * 60_000
    : defaultPathNotificationBatchMs;
}

function isPathDowngrade(change: PathChange) {
  return change.before === "direct" && change.after !== "direct";
}

export function isQuietHours(now: number, quietHours?: QuietHours) {
  if (!quietHours?.start || !quietHours.end) return false;
  const match = (value: string) => {
    const result = /^(\d{2}):(\d{2})$/.exec(value);
    if (!result) return;
    const hour = Number(result[1]);
    const minute = Number(result[2]);
    if (hour > 23 || minute > 59) return;
    return hour * 60 + minute;
  };
  const start = match(quietHours.start);
  const end = match(quietHours.end);
  if (start === undefined || end === undefined || start === end) return false;
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(now));
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(parts.find((part) => part.type === "minute")?.value);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return false;
  const current = hour * 60 + minute;
  return start < end ? current >= start && current < end : current >= start || current < end;
}

function pathChangeKey(change: PathChange) {
  return [change.source.id, change.target.id].sort().join("/");
}

export function coalescePathChanges(changes: PathChange[]) {
  const merged = new Map<string, PathChange>();
  for (const change of changes) {
    const key = pathChangeKey(change);
    const previous = merged.get(key);
    if (!previous) {
      merged.set(key, change);
      continue;
    }
    const current = {
      ...change,
      source: previous.source,
      target: previous.target,
      before: previous.before,
      derpName:
        change.after === "derp"
          ? change.derpName
          : previous.before === "derp"
            ? previous.derpName
            : undefined,
    };
    if (current.before === current.after) merged.delete(key);
    else merged.set(key, current);
  }
  return [...merged.values()];
}

interface PathBatch {
  destination: NotificationDestination;
  startedAt: number;
  durationMs: number;
  changes: PathChange[];
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, stableValue(item)]),
    );
  }
  return value;
}

function sameDestination(a: NotificationDestination, b: NotificationDestination) {
  return a.type === b.type && JSON.stringify(stableValue(a.settings)) === JSON.stringify(stableValue(b.settings));
}

function renderMessage(
  template: { title: string; body: string },
  change: Change,
  paths: PathChange[],
  provider: string,
  url: string,
  time: string,
) {
  const vars = eventVariables(change, provider, url, time);
  const digest = change.event === "connection.changed" && paths.length > 1;
  const text = template.title + "\n" + template.body;
  const summary = /{{\s*change_summary\s*}}/.test(text);
  if (digest) {
    vars.change_count = String(paths.length);
    if (summary) vars.change_summary = paths.map(formatPathChange).join("\n");
  }
  const title = renderNotificationTemplate(template.title, vars);
  let body = renderNotificationTemplate(template.body, vars);
  // Preserve the fields chosen by old single-pair templates in one delivery.
  if (
    digest &&
    !summary &&
    /{{\s*(machine|machine_ip|target_machine|target_ip|previous_path|current_path|path|derp_name)\s*}}/.test(
      text,
    )
  ) {
    for (const pair of paths.slice(1)) {
      const item = eventVariables(pair, provider, url, time);
      item.change_count = vars.change_count;
      body += "\n\n" + renderNotificationTemplate(text, item);
    }
  }
  return { event: change.event, title, body };
}

interface PathState {
  source: string;
  target: string;
  at: number;
  path: string;
  derpName?: string;
}

interface PendingPath extends PathState {
  confirmations: number;
}

export function trackChanges() {
  let states = new Map<string, boolean>();
  const paths = new Map<string, PathState>();
  const pending = new Map<string, PendingPath>();
  const seen = new Map<string, number>();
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
      if (!online.has(p.source) || !online.has(p.target) || now - p.at > 3600000) {
        paths.delete(key);
        pending.delete(key);
        seen.delete(key);
      }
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
      if ((seen.get(key) ?? -Infinity) >= at) continue;
      seen.set(key, at);
      const last = paths.get(key);
      const derpName =
        row.path === "derp"
          ? row.derpName || row.relayCode || (row.regionId ? "DERP #" + row.regionId : "未知")
          : undefined;
      if (!last || last.path === row.path) {
        paths.set(key, {
          source: source.nodeKey,
          target: target.nodeKey,
          at,
          path: row.path,
          derpName,
        });
        pending.delete(key);
        continue;
      }
      const previous = pending.get(key);
      const current: PendingPath = {
        source: source.nodeKey,
        target: target.nodeKey,
        at,
        path: row.path,
        derpName,
        confirmations: previous?.path === row.path ? previous.confirmations + 1 : 1,
      };
      if (current.confirmations < pathConfirmations) {
        pending.set(key, current);
        continue;
      }
      pending.delete(key);
      paths.set(key, current);
      changes.push({
        event: "connection.changed",
        source,
        target,
        before: last.path,
        after: row.path,
        derpName: derpName ?? last.derpName,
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
  let currentPoll: Promise<void> | undefined;
  const deliveries = new Map<string, Promise<void>>();
  let batches = new Map<string, PathBatch>();
  function queueDelivery(
    destinationId: string,
    event: string,
    type: string,
    task: () => Promise<void>,
  ) {
    const previous = deliveries.get(destinationId) ?? Promise.resolve();
    let next: Promise<void>;
    next = previous
      .then(task)
      .catch(() => {
        if (!signal.aborted) log.warn("server", "Notification delivery failed (%s, %s)", event, type);
      })
      .finally(() => {
        if (deliveries.get(destinationId) === next) deliveries.delete(destinationId);
      });
    deliveries.set(destinationId, next);
  }
  function waitForDeliveries() {
    return Promise.all(deliveries.values());
  }
  function active() {
    return db
      .select()
      .from(destinations)
      .where(eq(destinations.enabled, true))
      .all()
      .filter((d) => d.settings.tested && Object.keys(d.settings.subscriptions ?? {}).length);
  }
  async function pollOnce() {
    if (polling || signal.aborted) return;
    polling = true;
    try {
      const activeDestinations = active();
      if (!activeDestinations.length) {
        track = trackChanges();
        batches.clear();
        return;
      }
      const machines = await readNodes(AbortSignal.any([signal, AbortSignal.timeout(5000)]));
      if (signal.aborted) return;
      const enabled = new Map(
        db
          .select()
          .from(templates)
          .where(eq(templates.enabled, true))
          .all()
          .map((t) => [t.id, t.event]),
      );
      const now = Date.now();
      const changes = track(machines, probes(), now);
      const immediate = changes.filter((change) => change.event !== "connection.changed");
      const pathChanges = changes.filter(
        (change): change is PathChange => change.event === "connection.changed",
      );
      if (!changes.length && !batches.size) return;
      const online = new Set(
        machines
          .filter(
            (m) => m.online && m.nodeKey && (isNoExpiry(m.expiry) || Date.parse(m.expiry!) > now),
          )
          .map((m) => m.id),
      );
      const time = notificationTime();
      // Rebuild only for destinations still subscribed to an enabled path template.
      const previous = batches;
      batches = new Map();
      for (const dest of activeDestinations) {
        const deliverChanges: Change[] = [...immediate];
        let digest: PathChange[] = [];
        const templateId = dest.settings.subscriptions?.["connection.changed"];
        if (templateId && enabled.get(templateId) === "connection.changed") {
          const batch = previous.get(dest.id);
          const pending =
            batch && sameDestination(batch.destination, dest)
              ? batch.changes.filter((c) => online.has(c.source.id) && online.has(c.target.id))
              : [];
          const coalesced = coalescePathChanges([...pending, ...pathChanges]);
          const merged = dest.settings.pathOnlyDowngrade
            ? coalesced.filter(isPathDowngrade)
            : coalesced;
          const startedAt = batch && pending.length ? batch.startedAt : now;
          const durationMs =
            batch && pending.length ? batch.durationMs : pathNotificationBatchMs(dest.settings);
          if (
            merged.length &&
            now - startedAt >= durationMs &&
            !isQuietHours(now, dest.settings.quietHours)
          ) {
            digest = merged;
            deliverChanges.push(merged[0]);
          } else if (merged.length) {
            batches.set(dest.id, { destination: dest, startedAt, durationMs, changes: merged });
          }
        }
        for (const change of deliverChanges) {
          const id = dest.settings.subscriptions?.[change.event];
          if (!id || enabled.get(id) !== change.event) continue;
          queueDelivery(dest.id, change.event, dest.type, async () => {
            for (let attempt = 0; attempt < 2; attempt++) {
              try {
                if (signal.aborted) return;
                const current = db
                  .select()
                  .from(destinations)
                  .where(eq(destinations.id, dest.id))
                  .get();
                if (!current?.enabled || !sameDestination(current, dest)) return;
                const selected = db.select().from(templates).where(eq(templates.id, id)).get();
                if (!selected?.enabled || selected.event !== change.event) return;
                const message = renderMessage(
                  selected,
                  change,
                  digest,
                  current.type,
                  headscaleUrl,
                  time,
                );
                await send(current, message, encryptionSecret, signal);
                return;
              } catch (error) {
                if (attempt === 1) throw error;
              }
            }
          });
        }
      }
      await waitForDeliveries();
    } catch {
      if (!signal.aborted) log.warn("server", "Notification poll failed. Keeping previous state.");
    } finally {
      polling = false;
    }
  }
  async function poll() {
    if (polling || signal.aborted) return;
    const run = pollOnce();
    currentPoll = run;
    try {
      await run;
    } finally {
      if (currentPoll === run) currentPoll = undefined;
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
    async dispose() {
      clearInterval(timer);
      batches.clear();
      controller.abort();
      await Promise.all([currentPoll, waitForDeliveries()]);
    },
  };
}
