import { writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { describe, expect, test } from "vitest";

import { alignOriginScheme, composeListener } from "../../../runtime/http";
import { tempDir } from "../../support/temp";

test("Browser SSH negotiates gzip and only pins the current build's assets", async () => {
  const root = await tempDir();
  const file = join(root, "hp_ssh.wasm");
  const body = "browser WASM".repeat(100);
  const gzip = gzipSync(body);
  await writeFile(file, body);
  await writeFile(join(root, "wasm_exec.js"), "helper");
  await using server = createServer(
    composeListener({
      basename: "/panel",
      staticRoot: root,
      sshAssets: { "hp_ssh.wasm": "abc", "wasm_exec.js": "def", "regular.ttf": "ghi" },
      requestListener: (_, res) => res.writeHead(404).end(),
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error("Missing port");
  const url = "http://127.0.0.1:" + addr.port + "/panel/";
  const wasm = url + "hp_ssh.wasm?v=abc";
  const fallback = await fetch(wasm);
  expect(await fallback.text()).toBe(body);
  await writeFile(file + ".abc.gz", gzip);
  const compressed = await fetch(wasm, { headers: { "Accept-Encoding": "br, gzip" } });
  expect(compressed.headers.get("content-encoding")).toBe("gzip");
  expect(compressed.headers.get("content-length")).toBe(String(gzip.length));
  expect(compressed.headers.get("content-type")).toBe("application/wasm");
  expect(compressed.headers.get("cache-control")).toContain("immutable");
  expect(await compressed.text()).toBe(body);
  const plain = await fetch(wasm, {
    method: "HEAD",
    headers: { "Accept-Encoding": "gzip;q=0, *" },
  });
  expect(plain.headers.get("vary")).toBe("Accept-Encoding");
  expect(plain.headers.get("content-encoding")).toBeNull();
  expect(plain.headers.get("content-length")).toBe(String(body.length));
  const cached = await fetch(wasm, {
    headers: { "If-Modified-Since": compressed.headers.get("last-modified")! },
  });
  expect(cached.status).toBe(304);
  expect(cached.headers.get("vary")).toBe("Accept-Encoding");
  await writeFile(join(root, "regular.ttf"), body);
  await writeFile(join(root, "regular.ttf.ghi.gz"), gzip);
  const font = await fetch(url + "regular.ttf?v=ghi");
  expect(font.headers.get("content-encoding")).toBe("gzip");
  expect(font.headers.get("content-type")).toBe("font/ttf");
  expect(await font.text()).toBe(body);
  for (const [name, version] of [
    ["hp_ssh.wasm", "abc"],
    ["wasm_exec.js", "def"],
    ["regular.ttf", "ghi"],
  ]) {
    const current = await fetch(url + name + "?v=" + version, { method: "HEAD" });
    expect(current.headers.get("cache-control")).toContain("immutable");
    for (const suffix of ["", "?v=old"]) {
      const old = await fetch(url + name + suffix, { method: "HEAD" });
      expect(old.headers.get("cache-control")).not.toContain("immutable");
    }
  }
});

function request(headers: Record<string, string>, encrypted = false) {
  return { headers, socket: encrypted ? { encrypted } : {} } as unknown as IncomingMessage;
}

describe("alignOriginScheme", () => {
  test("rewrites https origin to http behind a TLS-terminating proxy", () => {
    const req = request({ host: "hp.example.com", origin: "https://hp.example.com" });
    alignOriginScheme(req);
    expect(req.headers.origin).toBe("http://hp.example.com");
  });

  test("rewrites http origin to https on a TLS socket", () => {
    const req = request(
      { host: "hp.example.com:3000", origin: "http://hp.example.com:3000" },
      true,
    );
    alignOriginScheme(req);
    expect(req.headers.origin).toBe("https://hp.example.com:3000");
  });

  test("matches hosts case-insensitively", () => {
    const req = request({ host: "HP.example.com", origin: "https://hp.example.com" });
    alignOriginScheme(req);
    expect(req.headers.origin).toBe("http://hp.example.com");
  });

  test("leaves cross-host origins alone", () => {
    const req = request({ host: "hp.example.com", origin: "https://evil.example.com" });
    alignOriginScheme(req);
    expect(req.headers.origin).toBe("https://evil.example.com");
  });

  test("leaves a different port alone", () => {
    const req = request({ host: "hp.example.com:3000", origin: "https://hp.example.com" });
    alignOriginScheme(req);
    expect(req.headers.origin).toBe("https://hp.example.com");
  });

  test("ignores missing, null, and invalid origins", () => {
    for (const origin of [undefined, "null", "not a url"]) {
      const headers: Record<string, string> = { host: "hp.example.com" };
      if (origin) headers.origin = origin;

      const req = request(headers);
      alignOriginScheme(req);
      expect(req.headers.origin).toBe(origin);
    }
  });
});
