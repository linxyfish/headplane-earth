import { describe, expect, test } from "vitest";

import { buildMikroTikScript } from "~/utils/mikrotik";

const options = {
  key: "hskey-auth-mock_ABC-123",
  server: "https://[fd00::1]:8443/headscale",
  usePublicImage: true,
};

describe("MikroTik enrollment", () => {
  test.each([true, false])(
    "checks the native Tailscale client before exposing the key (public=%s)",
    (usePublicImage) => {
      const script = buildMikroTikScript({ ...options, usePublicImage });
      expect(script).not.toMatch(
        /remote-image="[^"]*headscale:latest|\sentrypoint=|\/container\/config\/set/,
      );
      expect(script).toContain('remote-image="tailscale/tailscale:v1.104.1"');
      expect(script).toContain(
        usePublicImage ? '"https://registry-1.docker.io"' : '"https://docker-hk.aab.icu"',
      );
      expect(script.indexOf("file=$hpArchive")).toBeGreaterThan(0);
      expect(script.split(options.key)).toHaveLength(2);
      expect(script).toContain('key=TS_AUTHKEY value="hskey-auth-mock_ABC-123"');
      expect(script).toContain('value="--login-server=https://[fd00::1]:8443/headscale"');
      const beforeKey = script.slice(0, script.indexOf(options.key));
      expect(beforeKey).toContain("image-id");
      expect(beforeKey).toContain("default-cmd");
      expect(beforeKey).not.toContain("/container/start");
      expect(script.indexOf("tailscale status --json")).toBeGreaterThan(
        script.indexOf("/container/start"),
      );
      expect(script).toContain('->"BackendState"');
    },
  );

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

  test("standalone imports request a secret only for a fresh install and never overwrite it during migration", () => {
    const script = buildMikroTikScript({ ...options, key: null });
    expect(script).toContain('[:terminal ask prompt="Headscale auth key: " sensitive]');
    expect(script).toContain("key=TS_AUTHKEY value=$hpKey");
    expect(script).not.toMatch(/\/container\/(?:remove|envs\/(?:remove|set))/);
    const beforeRename = script.slice(0, script.indexOf("name=hp-old-headscale"));
    expect(beforeRename).toContain('stopped and default-entrypoint="/ko-app/headscale"');
    expect(beforeRename).toContain("/container/get $hpClient image-id");
    expect(beforeRename).toContain(
      'key="TS_EXTRA_ARGS" and value="--login-server=' + options.server + '"',
    );
  });

  test("keeps the UDP source port before masquerade without opening a public listener on the router", () => {
    const script = buildMikroTikScript(options);
    expect(script).toContain('key=TS_TAILSCALED_EXTRA_ARGS value="--port=41641"');
    expect(script).toMatch(
      /nat\/add chain=srcnat src-address=172\.31\.255\.2\/32 protocol=udp src-port=41641 action=masquerade to-ports=41641 .*place-before=/,
    );
    expect(script).toContain('port=41641 and proto=udp and container!="hp-tailscale"');
    expect(script).not.toContain("nat/add chain=dstnat");
    expect(script).not.toContain("/ip/firewall/connection/remove");
    expect(script.indexOf('key=TS_TAILSCALED_EXTRA_ARGS value="--port=41641"')).toBeLessThan(
      script.indexOf("/container/start"),
    );
  });

  test("limits inbound forwarding to one peer and WAN and checks for conflicts before creating resources", () => {
    const script = buildMikroTikScript({
      ...options,
      direct: { wan: "pppoe-out1", peer: "203.0.113.10" },
    });
    const inbound = script.split("\r\n").filter((line) => line.includes("nat/add chain=dstnat"));
    expect(inbound).toHaveLength(1);
    expect(inbound[0]).toContain(
      'in-interface="pppoe-out1" dst-address-type=local src-address=203.0.113.10/32 protocol=udp dst-port=41641',
    );
    expect(inbound[0]).toContain("action=dst-nat to-addresses=172.31.255.2 to-ports=41641");
    expect(script.slice(0, script.indexOf("/interface/veth/add"))).toContain("listen-port=41641");
    expect(script).toContain("out-interface=hp-veth action=accept");
    expect(script).not.toContain("/ip/firewall/filter/");
  });

  test.each([
    { wan: "ether1", peer: "0.0.0.0/0" },
    { wan: "ether1", peer: "999.0.0.1" },
    { wan: "ether1", peer: "203.0.113.10\\n:put 1" },
    { wan: 'ether1\\"; :put 1', peer: "203.0.113.10" },
    { wan: "$iface", peer: "203.0.113.10" },
  ])("refuses unsafe direct connection settings %j", (direct) => {
    expect(() => buildMikroTikScript({ ...options, direct })).toThrow("Invalid MikroTik");
  });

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
