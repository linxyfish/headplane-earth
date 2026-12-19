import dgram from "node:dgram";
import { Resolver } from "node:dns/promises";
import https from "node:https";

import { afterEach, expect, it, vi } from "vitest";

import { probeDerp, stunMapping } from "~/server/derp-probe";

const target = { hostname: "relay.example.org", port: 443, stunPort: 3478 };

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("rejects invalid targets before DNS", async () => {
  const dns = vi.spyOn(Resolver.prototype, "resolve4").mockResolvedValue([]);
  vi.spyOn(Resolver.prototype, "resolve6").mockResolvedValue([]);
  for (const partial of [
    { hostname: "127.0.0.1" },
    { hostname: "example.org\r\nX: a" },
    { port: 0 },
    { stunPort: 65536 },
  ]) {
    expect((await probeDerp({ ...target, ...partial })).dns.status).toBe("error");
  }
  expect(dns).not.toHaveBeenCalled();
});

it("blocks every connection if any A or AAAA record is unsafe or the answer is oversized", async () => {
  const v4 = vi.spyOn(Resolver.prototype, "resolve4");
  const v6 = vi.spyOn(Resolver.prototype, "resolve6");
  const tcp = vi.spyOn(https, "request").mockImplementation(() => {
    throw new Error("unexpected TCP");
  });
  const udp = vi.spyOn(dgram, "createSocket").mockImplementation(() => {
    throw new Error("unexpected UDP");
  });
  for (const ip of [
    "0.0.0.0",
    "10.2.3.4",
    "100.100.100.100",
    "127.0.0.1",
    "169.254.169.254",
    "168.63.129.16",
    "172.31.255.255",
    "192.168.0.1",
    "192.0.2.5",
    "198.19.1.1",
    "203.0.113.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "64:ff9b::a00:1",
    "fd7a:115c:a1e0::1",
    "fe80::1",
    "ff02::1",
    "2001::1",
    "2001:db8::1",
    "2002:c0a8::1",
    "3fff::1",
  ]) {
    v4.mockResolvedValue(ip.includes(":") ? ["8.8.8.8"] : ["8.8.8.8", ip]);
    v6.mockResolvedValue(ip.includes(":") ? [ip] : []);
    const result = await probeDerp(target);
    expect(result, ip).toMatchObject({
      dns: { status: "error" },
      tls: { status: "skipped" },
      https: { status: "skipped" },
      stun: { status: "skipped" },
    });
    expect(JSON.stringify(result)).not.toContain(ip);
  }
  v4.mockResolvedValue(Array(33).fill("8.8.8.8"));
  v6.mockResolvedValue([]);
  expect((await probeDerp(target)).dns.status).toBe("error");
  expect(tcp).not.toHaveBeenCalled();
  expect(udp).not.toHaveBeenCalled();
});

it("fails closed on a partial DNS timeout and cancels outstanding queries without disclosing errors", async () => {
  vi.useFakeTimers();
  vi.spyOn(Resolver.prototype, "resolve4").mockResolvedValue(["8.8.8.8"]);
  const pending = new Promise<never>((_, reject) => {
    vi.spyOn(Resolver.prototype, "cancel").mockImplementation(() =>
      reject(new Error("timeout 10.0.0.1")),
    );
  });
  vi.spyOn(Resolver.prototype, "resolve6").mockReturnValue(pending);
  const result = probeDerp(target);
  await vi.advanceTimersByTimeAsync(2500);
  expect((await result).dns.status).toBe("error");
  expect(JSON.stringify(await result)).not.toContain("10.0.0.1");
});

const tx = Buffer.from("b7e7a701bc34d686fa87dfae", "hex");
function response(attributes: string) {
  const packet = Buffer.from("010100002112a442" + tx.toString("hex") + attributes, "hex");
  packet.writeUInt16BE(packet.length - 20, 2);
  return packet;
}

it("decodes XOR IPv4 and IPv6, preferring them to a plain MAPPED-ADDRESS", () => {
  const plain = "00010008000112340a000001";
  const xor4 = "0020000800013336291aac4a";
  // RFC 5769 section 2.3 maps to 2001:db8::/32, which is not a public address.
  const xor6 = "002000140002a1470113a9faa5d3f179bc25f4b5bed2b9d9";
  expect(stunMapping(response(plain), tx)).toBe("private");
  expect(stunMapping(response(plain + xor4), tx)).toBe("public");
  expect(stunMapping(response(xor6), tx)).toBe("private");
  expect(stunMapping(response(xor6.replace("0113a9fa", "0712e342")), tx)).toBe("public");
});

it("checks the embedded IPv4 address in IPv4-mapped IPv6 STUN replies", () => {
  // XOR-MAPPED-ADDRESS with ::ffff:8.8.8.8 and ::ffff:172.31.255.5.
  const prefix = "00200014000233362112a442b7e7a701bc342979";
  expect(stunMapping(response(prefix + "f28fd7a6"), tx)).toBe("public");
  expect(stunMapping(response(prefix + "569820ab"), tx)).toBe("private");
  const plain = "000100140002123400000000000000000000ffff";
  expect(stunMapping(response(plain + "08080808"), tx)).toBe("public");
  expect(stunMapping(response(plain + "7f000001"), tx)).toBe("private");
  expect(stunMapping(response(plain + "c0000201"), tx)).toBe("private");
});

it("rejects bad transaction IDs, headers, zero ports, malformed attributes and oversized replies", () => {
  const valid = response("0020000800013336291aac4a");
  for (const offset of [0, 2, 4, 8, 23, 25]) {
    const broken = Buffer.from(valid);
    broken[offset] ^= 1;
    expect(stunMapping(broken, tx)).toBeUndefined();
  }
  for (const attributes of [
    "",
    "0020000800012112291aac4a",
    "0001000800011000080808080001",
    "0001000800011000080808088028000400000000",
    "000100080001100008080808" + "00000000".repeat(400),
  ]) {
    expect(stunMapping(response(attributes), tx)).toBeUndefined();
  }
});
