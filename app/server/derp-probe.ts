import { randomBytes } from "node:crypto";
import dgram from "node:dgram";
import { Resolver } from "node:dns/promises";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import type { TLSSocket } from "node:tls";
import { crc32 } from "node:zlib";

import { validHostname } from "~/utils/mikrotik-deployment";

interface Target {
  hostname: string;
  port: number;
  stunPort: number;
}
interface Check {
  status: "ok" | "error" | "warning" | "skipped";
  detail: string;
  detailEn: string;
  ms?: number;
}
export type ProbeResult = Record<"dns" | "tls" | "https" | "stun", Check>;

function timed(start: number, status: Check["status"], detail: string, detailEn: string): Check {
  return { status, detail, detailEn, ms: Math.round(performance.now() - start) };
}

// IPv6 must be global unicast, excluding special-purpose and transition networks.
// IPv4-mapped IPv6 and NAT64 must not bypass IPv4 checks.
const excluded = new BlockList();
for (const cidr of [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.88.99.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/3",
  "168.63.129.16/32", // Azure platform virtual IP
  "2001::/23",
  "2001:db8::/32",
  "2002::/16",
  "3ffe::/16",
  "3fff::/20",
]) {
  const [network, prefix] = cidr.split("/");
  excluded.addSubnet(network, Number(prefix), isIP(network) === 4 ? "ipv4" : "ipv6");
}
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

function isPublic(address: string) {
  if (isIP(address) === 4) return !excluded.check(address, "ipv4");
  return (
    isIP(address) === 6 &&
    !address.includes("%") &&
    globalV6.check(address, "ipv6") &&
    !excluded.check(address, "ipv6")
  );
}

function noData(error: NodeJS.ErrnoException): string[] {
  if (error.code === "ENODATA") return [];
  throw error;
}

async function resolveTarget(hostname: string) {
  const resolver = new Resolver({ tries: 1, timeout: 2500 });
  const timer = setTimeout(() => resolver.cancel(), 2500);
  try {
    const [v4, v6] = await Promise.all([
      resolver.resolve4(hostname).catch(noData),
      resolver.resolve6(hostname).catch(noData),
    ]);
    return [...v4, ...v6];
  } finally {
    clearTimeout(timer);
    resolver.cancel();
  }
}

export async function probeDerp({ hostname, port, stunPort }: Target): Promise<ProbeResult> {
  const start = performance.now();
  function failed(detail: string, detailEn: string): ProbeResult {
    const skipped: Check = {
      status: "skipped",
      detail: "未取得安全的公网地址",
      detailEn: "No safe public address available.",
    };
    return {
      dns: timed(start, "error", detail, detailEn),
      tls: skipped,
      https: skipped,
      stun: skipped,
    };
  }
  if (
    typeof hostname !== "string" ||
    hostname.length > 253 ||
    !/^[A-Za-z0-9.-]+$/.test(hostname) ||
    !validHostname(hostname.toLowerCase(), "") ||
    ![port, stunPort].every((value) => Number.isInteger(value) && value > 0 && value <= 65535)
  ) {
    return failed("请检查公网域名和端口", "Check the domain name and ports.");
  }
  let addresses: string[];
  try {
    addresses = await resolveTarget(hostname);
  } catch {
    return failed(
      "DNS 解析失败或超时，请检查 A 和 AAAA 记录及解析器",
      "DNS failed or timed out. Check A and AAAA records and the resolver.",
    );
  }
  if (!addresses.length || addresses.length > 32 || !addresses.every(isPublic)) {
    return failed(
      "仅允许 1 至 32 个公网单播地址，请检查全部 A 和 AAAA 记录",
      "Check all A and AAAA records. Only 1–32 public unicast addresses are allowed.",
    );
  }

  // Pin both protocols to one validated address. Never re-resolve on connect.
  const ip = addresses[0];
  const dns = timed(
    start,
    "ok",
    "公网解析成功，使用 IPv" + isIP(ip),
    "Public DNS verified. Using IPv" + isIP(ip) + ".",
  );
  const [web, stun] = await Promise.all([probeHttps(ip, hostname, port), probeStun(ip, stunPort)]);
  return { dns, ...web, stun };
}

function probeHttps(ip: string, hostname: string, port: number) {
  let start = performance.now();
  let tls: Check | undefined;
  return new Promise<Pick<ProbeResult, "tls" | "https">>((resolve) => {
    // A fresh TLS session with the original SNI and Host. Never follow redirects.
    const request = https.request({
      hostname: ip,
      port,
      servername: hostname,
      rejectUnauthorized: true,
      agent: false,
      method: "GET",
      path: "/derp/probe",
      maxHeaderSize: 8192,
      headers: { Host: port === 443 ? hostname : hostname + ":" + port, Connection: "close" },
    });
    const timer = setTimeout(() => {
      if (tls)
        finish(
          "error",
          "HTTPS 超时，请检查反向代理和 DERP 服务",
          "HTTPS timed out. Check the proxy and DERP service.",
        );
      else
        finish(
          "error",
          "TLS 连接超时，请检查 TCP 端口和防火墙",
          "TLS timed out. Check the TCP port and firewall.",
        );
    }, 4500);
    let finished = false;
    function finish(status: Check["status"], detail: string, detailEn: string) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      const check = timed(start, status, detail, detailEn);
      resolve(
        tls
          ? { tls, https: check }
          : {
              tls: check,
              https: { status: "skipped", detail: "TLS 未通过", detailEn: "TLS failed." },
            },
      );
      request.destroy();
    }
    request.once("socket", (socket) => {
      const secure = socket as TLSSocket;
      secure.once("secureConnect", () => {
        const expiry = secure.getPeerX509Certificate()?.validToDate;
        if (!secure.authorized || !expiry) {
          finish(
            "error",
            "证书无效，请检查域名和证书链",
            "Check the certificate chain and domain.",
          );
          return;
        }
        const date = expiry.toISOString().slice(0, 10) + " UTC";
        tls =
          expiry.getTime() - Date.now() < 7 * 86400000
            ? timed(
                start,
                "warning",
                "证书即将到期，请在此日期前续签 " + date,
                "Certificate expires soon. Renew before " + date,
              )
            : timed(start, "ok", "证书有效至 " + date, "Certificate valid until " + date);
        start = performance.now();
      });
    });
    request.on("error", (error: NodeJS.ErrnoException) => {
      if (tls)
        finish("error", "HTTPS 请求失败，请检查反向代理", "HTTPS failed. Check the reverse proxy.");
      else if (error.code === "CERT_HAS_EXPIRED")
        finish("error", "证书已过期，请续签", "Renew the expired certificate.");
      else if (error.code === "ERR_TLS_CERT_ALTNAME_INVALID")
        finish(
          "error",
          "证书域名不匹配，请检查 SNI 和证书",
          "Certificate name mismatch. Check SNI and the certificate.",
        );
      else
        finish(
          "error",
          "TLS 连接失败，请检查 TCP 端口、证书链和信任根",
          "TLS failed. Check the TCP port, certificate chain and trusted roots.",
        );
    });
    request.once("information", () =>
      finish(
        "error",
        "意外的中间响应，请检查反向代理",
        "Unexpected interim response. Check the proxy.",
      ),
    );
    request.once("response", (response) => {
      const mismatch = () =>
        finish(
          "error",
          "响应不符，请检查 /derp/probe 反代，需空正文及 Access-Control-Allow-Origin: *",
          "Check /derp/probe forwarding. Expected an empty body and Access-Control-Allow-Origin: *.",
        );
      response.on("error", mismatch);
      if (response.statusCode !== 200) {
        const status = "HTTP " + response.statusCode;
        finish(
          "error",
          status + "，请检查路径并关闭重定向",
          status + ". Check the path and disable redirects.",
        );
        return;
      }
      // Tailscale derpserver.ProbeHandler: GET returns 200, wildcard CORS and no body.
      if (
        response.headers["access-control-allow-origin"] !== "*" ||
        (response.headers["content-length"] !== undefined &&
          response.headers["content-length"] !== "0")
      ) {
        mismatch();
        return;
      }
      response.once("data", mismatch);
      response.once("end", () => finish("ok", "DERP 探测响应正常", "DERP probe passed."));
    });
    request.end();
  });
}

function fingerprint(data: Buffer) {
  return (crc32(data) ^ 0x5354554e) >>> 0;
}

function bindingRequest() {
  // Tailscale's stun.ParseBindingRequest requires SOFTWARE=tailnode and a final FINGERPRINT.
  const packet = Buffer.alloc(40);
  packet.writeUInt16BE(1);
  packet.writeUInt16BE(20, 2);
  packet.writeUInt32BE(0x2112a442, 4);
  randomBytes(12).copy(packet, 8);
  packet.writeUInt16BE(0x8022, 20);
  packet.writeUInt16BE(8, 22);
  packet.write("tailnode", 24);
  packet.writeUInt16BE(0x8028, 32);
  packet.writeUInt16BE(4, 34);
  packet.writeUInt32BE(fingerprint(packet.subarray(0, 32)), 36);
  return packet;
}

export function stunMapping(packet: Buffer, tx: Buffer) {
  if (
    packet.length < 20 ||
    packet.length > 1500 ||
    packet.readUInt16BE() !== 0x0101 ||
    packet.readUInt16BE(2) !== packet.length - 20 ||
    packet.readUInt32BE(4) !== 0x2112a442 ||
    !packet.subarray(8, 20).equals(tx)
  )
    return;

  let mapped: string | undefined;
  let xorMapped: string | undefined;
  for (let offset = 20; offset < packet.length;) {
    if (offset + 4 > packet.length) return;
    const type = packet.readUInt16BE(offset);
    const length = packet.readUInt16BE(offset + 2);
    const start = offset + 4;
    offset = start + ((length + 3) & ~3);
    if (offset > packet.length) return;
    if (
      type === 0x8028 &&
      (length !== 4 ||
        offset !== packet.length ||
        packet.readUInt32BE(start) !== fingerprint(packet.subarray(0, start - 4)))
    )
      return;
    if (type !== 1 && type !== 0x0020 && type !== 0x8020) continue;
    const family = packet[start + 1];
    if (!((family === 1 && length === 8) || (family === 2 && length === 20))) return;
    const xor = type !== 1;
    if ((packet.readUInt16BE(start + 2) ^ (xor ? 0x2112 : 0)) === 0) return;
    const bytes = Buffer.from(packet.subarray(start + 4, start + length));
    if (xor) {
      // The mask is the cookie followed by the transaction ID for IPv6.
      for (let i = 0; i < bytes.length; i++) bytes[i] ^= packet[4 + i];
    }
    // Dual-stack STUN servers can encode an IPv4 peer as ::ffff:a.b.c.d.
    const mappedV4 =
      family === 2 && bytes.readBigUInt64BE(0) === 0n && bytes.readUInt32BE(8) === 0xffff;
    const address =
      family === 1 || mappedV4
        ? bytes.subarray(-4).join(".")
        : bytes.toString("hex").match(/.{4}/g)!.join(":");
    if (xor) xorMapped ??= address;
    else mapped ??= address;
  }
  const address = xorMapped ?? mapped;
  if (address) return isPublic(address) ? "public" : "private";
}

async function probeStun(ip: string, port: number): Promise<Check> {
  const start = performance.now();
  const failure = () =>
    timed(
      start,
      "error",
      "STUN 连接失败，请检查 UDP 端口和防火墙",
      "STUN failed. Check the UDP port and firewall.",
    );
  try {
    const packet = bindingRequest();
    const socket = dgram.createSocket(isIP(ip) === 4 ? "udp4" : "udp6");
    try {
      return await new Promise<Check>((resolve) => {
        const timer = setTimeout(
          () =>
            finish(
              timed(
                start,
                "error",
                "STUN 超时，请检查 UDP 转发和防火墙",
                "STUN timed out. Check UDP forwarding and the firewall.",
              ),
            ),
          3500,
        );
        function finish(check: Check) {
          clearTimeout(timer);
          resolve(check);
        }
        socket.on("error", () => finish(failure()));
        socket.once("message", (response) => {
          const mapping = stunMapping(response, packet.subarray(8, 20));
          if (mapping === "public")
            finish(timed(start, "ok", "STUN 返回公网映射", "STUN returned a public mapping."));
          else if (mapping === "private")
            finish(
              timed(
                start,
                "warning",
                "STUN 返回私网或保留地址，请检查源 NAT 和 UDP 代理",
                "Non-public STUN mapping. Check SNAT and UDP proxies.",
              ),
            );
          else
            finish(
              timed(
                start,
                "error",
                "STUN 响应无效，请检查 UDP 服务",
                "Invalid STUN reply. Check the UDP service.",
              ),
            );
        });
        // Connected UDP filters datagrams from other peers in the kernel.
        // Node also calls a connect callback on failure. Send only on the success event.
        socket.once("connect", () => socket.send(packet));
        socket.connect(port, ip);
      });
    } finally {
      socket.close();
    }
  } catch {
    return failure();
  }
}
