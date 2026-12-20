import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";

import { defaultNotificationTemplates } from "~/utils/notification-templates";

import { notificationTemplates, type NotificationDestination } from "../db/schema";
export type NotificationDb = NodeSQLiteDatabase;
export type NotificationType = NotificationDestination["type"];
const cipher = "aes-256-gcm";
function keyFromSecret(secret: string) {
  return createHash("sha256").update(secret).digest();
}

export function encryptNotificationSecret(value: string, secret: string) {
  const iv = randomBytes(12);
  const encrypted = createCipheriv(cipher, keyFromSecret(secret), iv);
  const content = Buffer.concat([encrypted.update(value, "utf8"), encrypted.final()]);
  return (
    "v1:" +
    iv.toString("base64url") +
    ":" +
    encrypted.getAuthTag().toString("base64url") +
    ":" +
    content.toString("base64url")
  );
}

export function decryptNotificationSecret(value: string, secret: string) {
  if (!value) return "";
  if (!value.startsWith("v1:")) throw new Error("Invalid saved credential");
  const [, ivValue, tagValue, contentValue] = value.split(":");
  if (!ivValue || !tagValue || !contentValue)
    throw new Error("The saved notification secret is invalid.");
  const decipher = createDecipheriv(
    cipher,
    keyFromSecret(secret),
    Buffer.from(ivValue, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tagValue, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(contentValue, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

export function maskNotificationSecret(value: string | null | undefined) {
  return value ? "••••" + value.slice(-4) : "未设置";
}
export function ensureNotificationTemplates(db: NotificationDb) {
  const now = new Date();
  db.insert(notificationTemplates)
    .values(defaultNotificationTemplates.map((t) => ({ ...t, createdAt: now, updatedAt: now })))
    .onConflictDoNothing()
    .run();
}
export async function sendNotification(
  destination: { type: NotificationType; settings: NotificationDestination["settings"] },
  message: { title: string; body: string; event: string },
  encryptionSecret: string,
  signal?: AbortSignal,
) {
  const secret = decryptNotificationSecret(destination.settings.secret ?? "", encryptionSecret);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    let url: string;
    let payload: Record<string, unknown>;
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (destination.type === "tg") {
      if (!secret) throw new Error("TG 还没有配置 Bot Token。");
      if (!destination.settings.target) throw new Error("TG 还没有配置 Chat ID。");
      url = "https://api.telegram.org/bot" + secret + "/sendMessage";
      payload = {
        chat_id: destination.settings.target,
        text: message.title + "\n\n" + message.body,
        disable_web_page_preview: true,
      };
    } else if (destination.type === "bark") {
      if (!secret) throw new Error("Bark 还没有配置设备密钥。");
      url = "https://api.day.app/push";
      payload = {
        device_key: secret,
        title: message.title,
        body: message.body,
        group: destination.settings.group,
        ttl: destination.settings.ttl,
      };
    } else {
      if (!destination.settings.endpoint) throw new Error("bank 还没有配置 Webhook 地址。");
      url = destination.settings.endpoint;
      payload = {
        source: "headplane",
        event: message.event,
        title: message.title,
        content: message.body,
        timestamp: new Date().toISOString(),
      };
      if (secret) headers.authorization = "Bearer " + secret;
    }
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
    });
    if (!response.ok || destination.type === "bank") {
      await response.body?.cancel();
      if (!response.ok) throw new Error("Notification service rejected delivery");
      return;
    }
    const result: unknown = await response.json();
    if (destination.type === "bark") {
      if (!result || typeof result !== "object" || !("code" in result) || result.code !== 200)
        throw new Error("Bark rejected delivery");
      return;
    }
    if (!result || typeof result !== "object" || !("ok" in result) || result.ok !== true)
      throw new Error("Telegram rejected delivery");
  } finally {
    clearTimeout(timeout);
  }
}
