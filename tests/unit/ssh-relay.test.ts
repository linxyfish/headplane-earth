import { execFileSync } from "node:child_process";

import { expect, test } from "vitest";

import { DIRECT_UDP_DROPIN, directUdpPlan, directUdpDisabled, relayPlan } from "~/routes/ssh/relay";

import { tempFile } from "../support/temp";

test("relay plans preserve different NAT ports and bracketed IPv6", () => {
  expect(relayPlan(true, "40000", "192.0.2.1:443, [2001:db8::1]:40000")).toEqual({
    command:
      "tailscale set --relay-server-port=40000 --relay-server-static-endpoints='192.0.2.1:443,[2001:db8::1]:40000'",
  });
  expect(relayPlan(false, "40000", "192.0.2.1:443")).toEqual({
    command: "tailscale set --relay-server-port= --relay-server-static-endpoints=",
  });
});

test.each(["", "0", "65536", "08", "1e3", "80 --ssh", "80\nexit"])(
  "rejects invalid port %j",
  (port) => {
    expect(relayPlan(true, port, "")).toEqual({ error: "port" });
  },
);

test.each([
  "example.org:80",
  "[192.0.2.1]:80",
  "2001:db8::1:42",
  "192.0.2.1:65536",
  "192.0.2.1:80,",
  "192.0.2.1:80; id",
  "$(id):80",
  "[::1]:80\n--ssh",
])("rejects invalid endpoint %j", (endpoint) => {
  expect(relayPlan(true, "40000", endpoint)).toEqual({ error: "endpoints" });
});

test("direct UDP plans manage systemd drop-in safely and support status checks", () => {
  const disable = directUdpPlan("disable").command;
  expect(disable).toContain(DIRECT_UDP_DROPIN);
  expect(disable).toContain("TS_DEBUG_NEVER_DIRECT_UDP=true");
  expect(disable).toContain("systemctl daemon-reload");
  expect(disable).toContain("systemd-run --no-block --collect");
  expect(disable).toContain("id -u");

  const enable = directUdpPlan("enable").command;
  expect(enable).toContain(`rm -f "${DIRECT_UDP_DROPIN}"`);
  expect(enable).toContain("systemctl daemon-reload");
  expect(enable).toContain("systemd-run --no-block --collect");

  const status = directUdpPlan("status").command;
  expect(status).toContain(DIRECT_UDP_DROPIN);
  expect(status).toContain("TS_DEBUG_NEVER_DIRECT_UDP=true");
  expect(status).not.toContain("systemctl restart");

  for (const command of [disable, enable, status]) {
    expect(() => execFileSync("sh", ["-n", "-c", command])).not.toThrow();
  }
});

test("only successful SSH changes or a conclusive check update the direct UDP badge", () => {
  expect(directUdpDisabled("disable", 0, "")).toBe(true);
  expect(directUdpDisabled("enable", 0, "")).toBe(false);
  expect(directUdpDisabled("disable", 1, "")).toBeUndefined();
  expect(directUdpDisabled("enable", undefined, "")).toBeUndefined();
  expect(directUdpDisabled("status", 0, "Runtime: unavailable")).toBeUndefined();
  expect(directUdpDisabled("status", 0, "Drop-in: not configured")).toBeUndefined();
});

test.each(["\n\r", "\r\n", "\r", "\n"])(
  "reads the final SSH runtime result with %j line endings",
  (eol) => {
    const prefix = [
      "Drop-in: present (" + DIRECT_UDP_DROPIN + ")",
      "[Service]",
      'Environment="TS_DEBUG_NEVER_DIRECT_UDP=true"',
      "",
    ].join(eol);
    const check = (last: string) => directUdpDisabled("status", 0, prefix + eol + last + eol);
    expect(check("Runtime: TS_DEBUG_NEVER_DIRECT_UDP=true (direct UDP disabled)")).toBe(true);
    expect(check("Runtime: default (direct UDP allowed)")).toBe(false);
    expect(check("Runtime: unavailable (connect as root to inspect tailscaled)")).toBeUndefined();
  },
);

test.runIf(process.platform === "linux")(
  "status reads the running process even when the drop-in disagrees",
  async () => {
    const file = await tempFile("override.conf", 'Environment="TS_DEBUG_NEVER_DIRECT_UDP=true"');
    const command = directUdpPlan("status")
      .command.replace(DIRECT_UDP_DROPIN, file)
      .replace("sh -u -c '", () => "sh -u -c 'systemctl() { echo $$; }\n");
    for (const value of ["1", "true", "false", "0", ""]) {
      const output = execFileSync("sh", ["-c", command], {
        encoding: "utf8",
        env: { PATH: process.env.PATH, TS_DEBUG_NEVER_DIRECT_UDP: value },
      });
      expect(directUdpDisabled("status", 0, output)).toBe(["1", "true"].includes(value));
      expect(directUdpDisabled("status", 1, output)).toBeUndefined();
    }
  },
);
