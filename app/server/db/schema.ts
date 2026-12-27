import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { HostInfo } from "~/types";

import type { ProbeResult } from "../derp-probe";

export const derpDeployments = sqliteTable("derp_deployments", {
  id: text("id").primaryKey(),
  region: integer("region").notNull(),
  hostname: text("hostname").notNull(),
  port: integer("port").notNull(),
  stunPort: integer("stun_port").notNull(),
  platform: text("platform", { enum: ["mikrotik", "linux"] }).notNull().default("mikrotik"),
  protocol: text("protocol", { enum: ["https", "http"] })
    .notNull()
    .default("https"),
  tokenHash: text("token_hash").unique(),
  expires: integer("expires"),
  stage: integer("stage").notNull().default(0),
  failed: integer("failed", { mode: "boolean" }).notNull().default(false),
  updated: integer("updated").notNull(),
  checked: integer("checked"),
  result: text("result", { mode: "json" }).$type<ProbeResult>(),
});

export const directUdpOverrides = sqliteTable("direct_udp_overrides", {
  machineKey: text("machine_key").primaryKey(),
  updatedAt: integer("updated_at").notNull(),
});

export const hostInfo = sqliteTable("host_info", {
  host_id: text("host_id").primaryKey(),
  payload: text("payload", { mode: "json" }).$type<HostInfo>(),
  updated_at: integer("updated_at", { mode: "timestamp" }).$default(() => new Date()),
});

export type HostInfoRecord = typeof hostInfo.$inferSelect;
export type HostInfoInsert = typeof hostInfo.$inferInsert;

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  sub: text("sub").notNull().unique(),
  name: text("name"),
  email: text("email"),
  picture: text("picture"),
  role: text("role").notNull().default("member"),
  headscale_user_id: text("headscale_user_id").unique(),
  created_at: integer("created_at", { mode: "timestamp" }).$default(() => new Date()),
  updated_at: integer("updated_at", { mode: "timestamp" }).$default(() => new Date()),
  last_login_at: integer("last_login_at", { mode: "timestamp" }),

  // Deprecated: kept for migration compatibility, will be removed in 1.0
  caps: integer("caps").notNull().default(0),
});

export type HeadplaneUser = typeof users.$inferSelect;
export type HeadplaneUserInsert = typeof users.$inferInsert;

export const authSessions = sqliteTable("auth_sessions", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(), // 'oidc' | 'api_key' | 'password' (proxy and JWT are request-scoped)
  user_id: text("user_id"),
  api_key_hash: text("api_key_hash"),
  api_key_display: text("api_key_display"),
  oidc_id_token: text("oidc_id_token"),
  expires_at: integer("expires_at", { mode: "timestamp" }).notNull(),
  created_at: integer("created_at", { mode: "timestamp" }).$default(() => new Date()),
});

export type AuthSessionRecord = typeof authSessions.$inferSelect;
export type AuthSessionInsert = typeof authSessions.$inferInsert;

export type NotificationDestinationType = NotificationDestination["type"];

export const notificationDestinations = sqliteTable("notification_destinations", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  type: text("type", { enum: ["bank", "tg", "bark"] }).notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  settings: text("settings", { mode: "json" })
    .$type<{
      endpoint?: string;
      target?: string;
      group?: string;
      ttl?: number;
      secret?: string;
      tested?: boolean;
      pathBatchMinutes?: number;
      pathOnlyDowngrade?: boolean;
      quietHours?: { start: string; end: string };
      subscriptions?: Partial<
        Record<import("~/utils/notification-templates").NotificationEvent, string>
      >;
    }>()
    .notNull(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export type NotificationDestination = typeof notificationDestinations.$inferSelect;
export type NotificationDestinationInsert = typeof notificationDestinations.$inferInsert;

export const notificationTemplates = sqliteTable("notification_templates", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  event: text("event").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export type NotificationTemplate = typeof notificationTemplates.$inferSelect;
export type NotificationTemplateInsert = typeof notificationTemplates.$inferInsert;
