import { expect, test, vi } from "vitest";

import { action, loader } from "~/routes/auth/login/page";

import { createTestApp, statusOf } from "../../support/app";

const HEADSCALE = { url: "http://127.0.0.1:1", apiKey: "unused" };

function ssoOnly(endpoints: boolean, configuredPassword?: string) {
  const idp = "http://127.0.0.1:1";
  return createTestApp({
    headscale: HEADSCALE,
    config: {
      server: {
        base_url: "http://headplane.test",
        ...(configuredPassword && { password: configuredPassword }),
      },
      oidc: {
        issuer: idp,
        client_id: "headplane",
        client_secret: "unused",
        disable_api_key_login: true,
        // Set endpoints skip discovery, so SSO is ready without a provider.
        ...(endpoints && {
          authorization_endpoint: `${idp}/auth`,
          token_endpoint: `${idp}/token`,
          jwks_endpoint: `${idp}/keys`,
        }),
      },
    },
  });
}

test("an API key is refused when only SSO is allowed", async () => {
  await using app = await ssoOnly(true);

  expect(await app.call(action, "/login", { form: { api_key: "hskey-api-anything" } })).toEqual({
    success: false,
    message: "Signing in with an API key is turned off. Continue with SSO.",
  });
});

test("an API key is still checked while SSO is unreachable", async () => {
  await using app = await ssoOnly(false);

  // Gets as far as asking Headscale, which isn't running either.
  expect(await app.call(action, "/login", { form: { api_key: "hskey-api-anything" } })).toEqual({
    success: false,
    message: "Couldn't check the API key. See the server logs.",
  });
});

const password = "correct horse battery staple";

test("password mode never takes an API key, even during an SSO outage", async () => {
  await using app = await ssoOnly(false, password);
  const page = await app.call(loader, "/login");
  expect(page).toMatchObject({ isPasswordLoginEnabled: true, isApiKeyLoginEnabled: false });
  expect(JSON.stringify(page)).not.toContain(password);
  expect(statusOf(await app.call(action, "/login", { form: { api_key: HEADSCALE.apiKey } }))).toBe(
    403,
  );
  expect(
    statusOf(await app.call(action, "/login", { form: { api_key: HEADSCALE.apiKey, password } })),
  ).toBe(403);
  expect(
    statusOf(await app.call(action, "/login", { form: { password: [password, password] } })),
  ).toBe(400);
  expect(statusOf(await app.call(action, "/login", { form: { password } }))).toBe(302);
});

test("SSO-only mode also refuses a direct password submission while SSO is ready", async () => {
  await using app = await ssoOnly(true, password);
  expect(statusOf(await app.call(action, "/login", { form: { password } }))).toBe(403);
});

test("password retries ignore spoofed forwarding headers and recover after one minute", async () => {
  await using app = await createTestApp({
    headscale: HEADSCALE,
    config: { server: { password } },
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    for (let i = 1; i <= 5; i++) {
      const result = await app.call(action, "/login", {
        form: { password: "wrong" },
        headers: { "X-Forwarded-For": "192.0.2." + i },
      });
      expect(statusOf(result)).toBe(401);
    }
    const submit = () => app.call(action, "/login", { form: { password } });
    expect(statusOf(await submit())).toBe(429);
    vi.advanceTimersByTime(60_000);
    expect(statusOf(await submit())).toBe(302);
  } finally {
    vi.useRealTimers();
  }
});
