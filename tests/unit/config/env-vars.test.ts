import { beforeEach, describe, expect, test } from "vitest";

import { ConfigError } from "~/server/config/error";
import { loadConfig, loadConfigEnv } from "~/server/config/load";

import { tempFile } from "../../support/temp";

const envVarSnapshot = { ...process.env };
describe("Configuration environment variable handling", () => {
  beforeEach(() => {
    process.env = { ...envVarSnapshot };
  });

  test("the local .env supplies the password without exporting it to child processes", async () => {
    const path = await tempFile(
      ".env",
      'PASSWORD="001 # 密码"\nHEADPLANE_HEADSCALE__API_KEY=local-key\n',
    );
    const configPath = await tempFile(
      "config.yaml",
      "server:\n  cookie_secret: thirtytwo-character-cookiesecret\nheadscale:\n  url: http://localhost:8080\n",
    );
    delete process.env.HEADPLANE_PASSWORD;
    delete process.env.HEADPLANE_SERVER__PASSWORD;
    delete process.env.HEADPLANE_HEADSCALE__API_KEY;
    const config = await loadConfig(configPath, path);
    expect(config.server.password).toBe("001 # 密码");
    expect(config.headscale.api_key).toBe("local-key");
    expect(process.env.HEADPLANE_PASSWORD).toBeUndefined();
    process.env.HEADPLANE_PASSWORD = "explicit password";
    expect((await loadConfig(configPath, path)).server.password).toBe("explicit password");
  });

  test("password SSH honors explicit identity overrides and rejects invalid IDs", async () => {
    const configPath = await tempFile(
      "config.yaml",
      "server:\n  cookie_secret: thirtytwo-character-cookiesecret\nheadscale:\n  url: http://localhost:8080\n  api_key: generated\n",
    );
    const env = await tempFile(".env", "PASSWORD=test\nHEADPLANE_SERVER__PASSWORD_SSH_USER_ID=42");
    delete process.env.HEADPLANE_SERVER__PASSWORD_SSH_USER_ID;
    expect((await loadConfig(configPath, env)).server.password_ssh_user_id).toBe(42);
    process.env.HEADPLANE_SERVER__PASSWORD_SSH_USER_ID = "51";
    expect((await loadConfig(configPath, env)).server.password_ssh_user_id).toBe(51);
    for (const id of ["-1", "0", "1.5", "9007199254740992", "alice"]) {
      process.env.HEADPLANE_SERVER__PASSWORD_SSH_USER_ID = id;
      await expect(loadConfig(configPath, env)).rejects.toThrow(/password_ssh_user_id/);
    }
  });

  test("an empty local password fails closed and a generated server key takes priority", async () => {
    const configPath = await tempFile(
      "config.yaml",
      "server:\n  cookie_secret: thirtytwo-character-cookiesecret\nheadscale:\n  url: http://localhost:8080\n  api_key: generated\n",
    );
    const path = await tempFile(
      ".env",
      "HEADPLANE_PASSWORD=123456\nHEADPLANE_HEADSCALE__API_KEY=other",
    );
    const config = await loadConfig(configPath, path);
    expect(config.server.password).toBe("123456");
    expect(config.headscale.api_key).toBe("generated");
    await expect(loadConfig(configPath, await tempFile(".env", "PASSWORD="))).rejects.toThrow(
      /server.password must be/,
    );
  });

  test("should correctly parse different types from env vars", async () => {
    process.env.HEADPLANE_HEADSCALE__URL = "http://localhost:8080";
    process.env.HEADPLANE_OIDC__CLIENT_ID = "my-client-id";
    process.env.HEADPLANE_SERVER__PORT = "8000";
    process.env.HEADPLANE_INTEGRATION__AGENT__ENABLED = "true";

    const config = await loadConfigEnv();
    expect(config?.headscale?.url).toBe("http://localhost:8080");
    expect(config?.oidc?.client_id).toBe("my-client-id");
    expect(config?.server?.port).toBe(8000);
    expect(config?.integration?.agent?.enabled).toBe(true);
  });

  test("an explicit zero overrides a fixed agent UDP port", async () => {
    const path = await tempFile(
      "config.yaml",
      "server:\n  cookie_secret: thirtytwo-character-cookiesecret\nheadscale:\n  url: http://localhost:8080\nintegration:\n  agent:\n    enabled: true\n    udp_port: 52232\n",
    );
    process.env.HEADPLANE_INTEGRATION__AGENT__UDP_PORT = "0";
    expect((await loadConfig(path)).integration?.agent?.udp_port).toBe(0);
  });

  test("should not load env vars without the HEADPLANE_ prefix", async () => {
    process.env.HEADPLANE_HEADSCALE__URL = "http://localhost:8080";
    process.env.OTHER_PREFIX_OIDC__CLIENT_ID = "should-not-be-loaded";

    const config = await loadConfigEnv();
    expect(config?.headscale?.url).toBe("http://localhost:8080");
    expect(config?.oidc?.client_id).toBeUndefined();
  });

  test("should correctly get a finalized config from env vars", async () => {
    process.env.HEADPLANE_HEADSCALE__URL = "http://localhost:8080";
    process.env.HEADPLANE_SERVER__COOKIE_SECRET = "thirtytwo-character-cookiesecret";

    const config = await loadConfig("./non-existent-path.yaml");
    expect(config.headscale.url).toBe("http://localhost:8080");
    expect(config.server.cookie_secret).toBe("thirtytwo-character-cookiesecret");
  });

  test("should throw error for missing required fields", async () => {
    process.env.HEADPLANE_SERVER__PORT = "8000";

    await expect(loadConfig("./non-existent-path.yaml")).rejects.toEqual(
      expect.objectContaining(ConfigError.from("INVALID_REQUIRED_FIELDS", { messages: [] })),
    );
  });

  test("oidc.enabled can be set via HEADPLANE_OIDC__ENABLED env var", async () => {
    process.env.HEADPLANE_OIDC__ENABLED = "true";
    process.env.HEADPLANE_OIDC__ISSUER = "https://accounts.google.com";
    process.env.HEADPLANE_OIDC__CLIENT_ID = "my-client-id";

    const config = await loadConfigEnv();
    expect(config?.oidc?.enabled).toBe(true);
    expect(config?.oidc?.issuer).toBe("https://accounts.google.com");
  });

  test("oidc.enabled=false can be set via env var", async () => {
    process.env.HEADPLANE_OIDC__ENABLED = "false";
    process.env.HEADPLANE_OIDC__ISSUER = "https://accounts.google.com";
    process.env.HEADPLANE_OIDC__CLIENT_ID = "my-client-id";

    const config = await loadConfigEnv();
    expect(config?.oidc?.enabled).toBe(false);
  });

  test("oidc.enabled=false via env var preserves full OIDC config", async () => {
    process.env.HEADPLANE_HEADSCALE__URL = "http://localhost:8080";
    process.env.HEADPLANE_SERVER__COOKIE_SECRET = "thirtytwo-character-cookiesecret";
    process.env.HEADPLANE_OIDC__ENABLED = "false";
    process.env.HEADPLANE_OIDC__ISSUER = "https://accounts.google.com";
    process.env.HEADPLANE_OIDC__CLIENT_ID = "my-client-id";
    process.env.HEADPLANE_OIDC__CLIENT_SECRET = "my-client-secret";
    process.env.HEADPLANE_OIDC__HEADSCALE_API_KEY = "my-api-key";

    const config = await loadConfig("./non-existent-path.yaml");
    expect(config.oidc).toBeDefined();
    expect(config.oidc?.enabled).toBe(false);
    expect(config.oidc?.issuer).toBe("https://accounts.google.com");
    expect(config.oidc?.client_id).toBe("my-client-id");
  });

  test("HEADPLANE_PASSWORD and HEADPLANE_SERVER__PASSWORD load plain passwords without type coercion", async () => {
    process.env.HEADPLANE_HEADSCALE__URL = "http://localhost:8080";
    process.env.HEADPLANE_HEADSCALE__API_KEY = "hs-server-key";
    process.env.HEADPLANE_SERVER__COOKIE_SECRET = "thirtytwo-character-cookiesecret";
    process.env.HEADPLANE_PASSWORD = "123456";

    const numeric = await loadConfig("./non-existent-path.yaml");
    expect(numeric.server.password).toBe("123456");

    process.env.HEADPLANE_SERVER__PASSWORD = "true";
    const precedence = await loadConfig("./non-existent-path.yaml");
    expect(precedence.server.password).toBe("true");
  });
});
