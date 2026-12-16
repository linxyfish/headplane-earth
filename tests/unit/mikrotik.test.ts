import { describe, expect, test } from "vitest";

import { buildMikroTikScript } from "~/utils/mikrotik";

const options = {
  key: "hskey-auth-mock_ABC-123",
  server: "https://[fd00::1]:8443/headscale",
  usePublicImage: false,
};

describe("MikroTik enrollment", () => {
  test("keeps the key in one environment entry and separates the private registry from the repository", () => {
    const script = buildMikroTikScript(options);
    expect(script.split(options.key)).toHaveLength(2);
    expect(script).toContain('key=TS_AUTHKEY value="hskey-auth-mock_ABC-123"');
    expect(script).toContain('value="--login-server=https://[fd00::1]:8443/headscale"');
    expect(script).toContain('"https://docker-hk.aab.icu"');
    expect(script).toContain('remote-image="headscale:latest"');
    expect(script).not.toContain("/container/config/set");
  });

  test("uses Docker Hub without carrying over the private host", () => {
    const script = buildMikroTikScript({ ...options, usePublicImage: true });
    expect(script).not.toContain("docker-hk.aab.icu");
    expect(script).toContain('remote-image="tailscale/tailscale:');
  });

  test.each([true, false])(
    "uses the same detected disk for state, root and conflict checks (public=%s)",
    (usePublicImage) => {
      const script = buildMikroTikScript({ ...options, usePublicImage });
      expect(script).not.toContain("usb1-part1");
      expect(script).toContain("/disk/get $hpDisk mount-point");
      expect(script).toContain('hpRoot ($hpPrefix . "hp-ts-root")');
      expect(script).toContain('hpState ($hpPrefix . "hp-ts-state")');
      expect(script).toContain("root-dir=$hpRoot");
      expect(script).toContain("src=$hpState");
      const checks = script.slice(0, script.indexOf("/interface/veth/add"));
      expect(checks).toContain("name=$hpState or name=$hpRoot");
      expect(checks).toContain("/system/resource/get free-hdd-space");
      expect(checks).toContain('hpPrefix "flash/"');
    },
  );

  test.each([
    { key: "hskey-auth-redacted-***" },
    { key: "abc\n:put 1" },
    { key: "" },
    { server: "https://example.org/$secret" },
    { server: "https://example.org/ --advertise-exit-node" },
    { server: "https://user:password@example.org" },
    { server: "https://example.org:70000" },
    { server: "ftp://example.org" },
  ])("refuses unsafe or unusable script input %j", (unsafe) => {
    expect(() => buildMikroTikScript({ ...options, ...unsafe })).toThrow("Invalid MikroTik");
  });
});
