import { execFileSync } from "node:child_process";
import dgram from "node:dgram";
import { Resolver } from "node:dns/promises";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import https from "node:https";
import { BlockList, type AddressInfo } from "node:net";
import { join } from "node:path";
import { crc32 } from "node:zlib";

import { expect, it, vi } from "vitest";

import { probeDerp } from "~/server/derp-probe";

import { tempDir } from "../support/temp";

it("pins HTTPS and STUN to one address, validates TLS and rejects proxy pages and redirects", async () => {
  const hostname = "relay.example.org";
  const local = "127.0.0.1";
  const ip = "8.8.8.8";
  const dir = await tempDir();
  const keyPath = join(dir, "key.pem");
  const certPath = join(dir, "cert.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-days",
      "30",
      "-subj",
      "/CN=" + hostname,
      "-addext",
      "subjectAltName=DNS:" + hostname,
      "-keyout",
      keyPath,
      "-out",
      certPath,
    ],
    { stdio: "ignore" },
  );
  const cert = await readFile(certPath);
  const web = https.createServer({ key: await readFile(keyPath), cert });
  const udp = dgram.createSocket("udp4");
  try {
    web.listen(0, local);
    udp.bind(0, local);
    await Promise.all([once(web, "listening"), once(udp, "listening")]);
    const port = (web.address() as AddressInfo).port;
    const target = { hostname, port, stunPort: udp.address().port };
    const lookups = vi.spyOn(Resolver.prototype, "resolve4").mockResolvedValue([ip]);
    vi.spyOn(Resolver.prototype, "resolve6").mockRejectedValue({ code: "ENODATA" });
    // Redirect only the dial destination at the transport boundary. TLS still
    // verifies the requested hostname and the chain against the test CA.
    const request = https.request;
    const transport: { request(options: https.RequestOptions): ReturnType<typeof request> } = https;
    const tcp = vi.spyOn(transport, "request").mockImplementation((options) => {
      expect(options.hostname).toBe(ip);
      expect(options.servername).toBe(mode === "mismatch" ? "other.example.org" : hostname);
      return request({ ...options, hostname: local, ca: cert });
    });
    const socket: { connect(port: number, address: string, callback?: () => void): void } =
      dgram.Socket.prototype;
    const connect = socket.connect;
    const datagrams = vi.spyOn(socket, "connect").mockImplementation(function (
      this: dgram.Socket,
      destination,
      address,
      callback,
    ) {
      expect(address).toBe(ip);
      return connect.call(this, destination, local, callback);
    });
    const requests: string[] = [];
    let mode = "valid";
    web.on("request", (req, res) => {
      requests.push([req.method, req.url, req.headers.host].join(" "));
      if (mode === "timeout") return;
      if (mode === "redirect") res.writeHead(302, { Location: "https://10.0.0.1/" });
      else if (mode !== "missing") res.setHeader("Access-Control-Allow-Origin", "*");
      if (mode === "oversized") res.setHeader("X-Large", "a".repeat(9000));
      if (mode === "page") res.write("<html>private proxy page</html>");
      res.end();
    });
    const packets: Buffer[] = [];
    udp.on("message", (packet, peer) => {
      packets.push(packet);
      if (mode === "timeout") return;
      const mapping = mode === "private" ? "2b12a443" : "291aac4a";
      const response = Buffer.from(
        "0101000c2112a442" + packet.subarray(8, 20).toString("hex") + "0020000800013336" + mapping,
        "hex",
      );
      udp.send(response, peer.port, peer.address);
    });
    const result = await probeDerp(target);
    expect(result).toMatchObject({
      dns: { status: "ok" },
      tls: { status: "ok" },
      https: { status: "ok" },
      stun: { status: "ok" },
    });
    expect(requests).toEqual(["GET /derp/probe " + hostname + ":" + port]);
    expect(lookups).toHaveBeenCalledTimes(1);
    expect(datagrams).toHaveBeenCalledTimes(1);
    const packet = packets[0];
    expect(packet.subarray(0, 8).toString("hex")).toBe("000100142112a442");
    expect(packet.subarray(20, 36).toString("hex")).toBe("802200087461696c6e6f646580280004");
    expect(packet.readUInt32BE(36)).toBe((crc32(packet.subarray(0, 32)) ^ 0x5354554e) >>> 0);
    mode = "private";
    const warning = await probeDerp(target);
    expect(warning.stun.status).toBe("warning");
    expect(JSON.stringify(warning)).not.toContain("10.0.0.1");
    expect(packets[1].subarray(8, 20)).not.toEqual(packet.subarray(8, 20));
    for (mode of ["missing", "page", "redirect"]) {
      const rejected = await probeDerp(target);
      expect(rejected.https.status, mode).toBe("error");
      expect(JSON.stringify(rejected)).not.toMatch(/10\.0\.0\.1|private proxy page/);
    }
    expect(tcp).toHaveBeenCalledTimes(5);
    tcp.mockImplementationOnce((options) => {
      return request({ ...options, hostname: local });
    });
    expect(await probeDerp(target)).toMatchObject({
      tls: { status: "error" },
      https: { status: "skipped" },
      stun: { status: "ok" },
    });
    mode = "mismatch";
    const mismatch = await probeDerp({ ...target, hostname: "other.example.org" });
    expect(mismatch.tls.status).toBe("error");
    expect(mismatch.tls.detail).toContain("域名不匹配");
    expect(mismatch.https.status).toBe("skipped");
    expect(requests).toHaveLength(5);
    mode = "oversized";
    expect((await probeDerp(target)).https.status).toBe("error");
    // Exercise an asynchronous UDP connect failure without sending anything.
    const sendBlockList = new BlockList();
    sendBlockList.addAddress(local);
    const createSocket = dgram.createSocket;
    vi.spyOn(dgram, "createSocket").mockImplementationOnce(() =>
      createSocket({ type: "udp4", sendBlockList }),
    );
    mode = "valid";
    expect((await probeDerp(target)).stun.status).toBe("error");
    mode = "timeout";
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const received = Promise.all([once(web, "request"), once(udp, "message")]);
    const pending = probeDerp(target);
    await received;
    await vi.advanceTimersByTimeAsync(4500);
    const timeout = await pending;
    expect(timeout.tls.status).toBe("ok");
    expect(timeout.https.detail).toContain("超时");
    expect(timeout.stun.detail).toContain("超时");
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
    web.closeAllConnections();
    web.close();
    udp.close();
  }
});
