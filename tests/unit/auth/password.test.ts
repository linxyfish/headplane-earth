import { createCookie } from "react-router";
import { afterEach, expect, test, vi } from "vitest";

import { authSessions } from "~/server/db/schema";
import { createAuthService } from "~/server/web/auth";
import { Capabilities } from "~/server/web/roles";

import { createTestAuth } from "./create-auth";

const password = " 中文 test phrase 1234 ";

function services() {
  const { db } = createTestAuth();
  const build = (configuredPassword?: string) =>
    createAuthService({
      secret: "same-cookie-secret-across-restarts",
      headscaleApiKey: "server-only-key",
      password: configuredPassword,
      db,
      cookie: { name: "hp", path: "/admin", secure: true, maxAge: 90 },
    });
  return { db, build, auth: build(password) };
}

function request(cookie = "") {
  return new Request("https://example.test/admin/login", { headers: { cookie } });
}

afterEach(() => {
  vi.useRealTimers();
});

test("only a signed, opaque password session reaches the server key and logout revokes it", async () => {
  const { auth, db } = services();
  expect(await auth.signInWithPassword(request(), password.trim())).toEqual({
    ok: false,
    error: "invalid",
  });
  expect(await db.select().from(authSessions)).toHaveLength(0);
  const result = await auth.signInWithPassword(request(), password);
  if (!result.ok) throw new Error(result.error);
  expect(result.value).toContain("HttpOnly");
  expect(result.value).toContain("Secure");
  expect(result.value).toContain("SameSite=Lax");
  expect(result.value).toContain("Max-Age=90");
  const cookie = result.value.split(";")[0];
  const raw = await createCookie("hp").parse(cookie);
  const [encoded] = raw.split(".");
  const principal = await auth.requireCapability(request(cookie), Capabilities.write_machines);
  expect(principal.kind).toBe("password");
  expect(JSON.parse(Buffer.from(encoded, "base64url").toString())).toEqual({
    sid: principal.sessionId,
  });
  expect(auth.getHeadscaleApiKey(principal)).toBe("server-only-key");
  expect(JSON.stringify(principal)).not.toContain("server-only-key");
  expect(JSON.stringify(principal)).not.toContain(password);
  const tampered = await createCookie("hp").serialize(raw + "x");
  await expect(auth.require(request(tampered))).rejects.toThrow(/signature/);
  const cleared = await auth.destroySession(request(cookie));
  expect(cleared).toContain("Max-Age=0");
  await expect(auth.require(request(cookie))).rejects.toThrow(/not found/);
});

test("a mode change rejects old API cookies, and password rotation and expiry invalidate sessions", async () => {
  const { auth, build } = services();
  const legacy = build();
  const old = await legacy.createApiKeySession("legacy-key", "old", 60_000);
  await expect(auth.require(request(old))).rejects.toThrow();
  await expect(auth.createApiKeySession("legacy-key", "old", 60_000)).rejects.toThrow(/disabled/);
  const result = await auth.signInWithPassword(request(), password);
  if (!result.ok) throw new Error(result.error);
  const cookie = result.value.split(";")[0];
  await expect(legacy.require(request(cookie))).rejects.toThrow();
  const rotated = build("rotated-password-value");
  await expect(rotated.require(request(cookie))).rejects.toThrow();
  await expect(build(password).require(request(cookie))).resolves.toMatchObject({
    kind: "password",
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.advanceTimersByTime(90_000);
  await expect(auth.require(request(cookie))).rejects.toThrow(/expired/);
});
