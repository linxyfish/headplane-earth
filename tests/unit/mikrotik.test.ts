import { load } from "js-yaml";
import { describe, expect, test } from "vitest";

import { buildMikroTikScript } from "~/utils/mikrotik";
import { buildDeployment, buildRelayMap } from "~/utils/mikrotik-deployment";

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

const relay = { hostname: "relay.example.org", region: "901", wan: "ether2" };

test("installer progress is opt-in, HTTPS-only and does not forward error text", () => {
  const deployment = { mode: "derp" as const, relay, server: options.server };
  const progress = { url: "https://hp.example.org/admin/api/derp-progress", token: "a".repeat(64) };
  expect(buildDeployment(deployment)).not.toContain("/tool/fetch");
  const script = buildDeployment(deployment, progress);
  expect(script).toContain("http-max-redirect-count=0 check-certificate=yes");
  expect(script).toContain('($hpStage . "-failed")');
  expect(script).not.toMatch(/fetch .*hpReason/);
  expect(script.indexOf(":set hpStage 5")).toBeGreaterThan(script.lastIndexOf("chain=dstnat"));
  for (const url of ["http://example.org", "https://example.org/$secret"])
    expect(() => buildDeployment(deployment, { ...progress, url })).toThrow();
});

describe("MikroTik deployments", () => {
  test("keeps the existing node installer unchanged and never enrolls a relay-only host", () => {
    expect(buildDeployment({ ...options, mode: "node" })).toBe(buildMikroTikScript(options));
    const script = buildDeployment({ ...options, mode: "derp", relay });
    expect(script).not.toContain(options.key);
    expect(script).not.toMatch(
      /TS_AUTHKEY|hp-ts|hp-tailscale|terminal ask|41641|\/ip\/service\/set|\/ip\/firewall\/filter/,
    );
    expect(script).toContain(
      "-verify-client-url=https://[fd00::1]:8443/headscale/verify -verify-client-url-fail-open=false",
    );
    expect(script).toContain("-certdir=/data/certs -c=/data/derper.key");
    expect(script).toContain("src=$hpRelayState dst=/data");
    expect(script).toContain("-hostname=relay.example.org");
    const rules = script.split("\r\n").filter((line) => line.includes("nat/add chain=dstnat"));
    expect(rules).toHaveLength(3);
    for (const [proto, port] of [
      ["tcp", 80],
      ["tcp", 443],
      ["udp", 3478],
    ]) {
      expect(rules).toContainEqual(
        expect.stringContaining(
          `in-interface="ether2" dst-address-type=local protocol=${proto} dst-port=${port} action=dst-nat to-addresses=172.31.255.6 to-ports=${port}`,
        ),
      );
    }
    expect(script.indexOf("Unexpected derper image")).toBeLessThan(
      script.indexOf("/container/start"),
    );
    expect(script.indexOf("DERP failed to start")).toBeLessThan(
      script.indexOf("nat/add chain=dstnat"),
    );
  });
  test("checks relay conflicts before enrolling and keeps direct UDP and credentials on the client only", () => {
    const script = buildDeployment({
      ...options,
      mode: "hybrid",
      relay,
      direct: { wan: "ether1", peer: "203.0.113.10" },
    });
    expect(script).not.toMatch(/\r\r|(?<!\r)\n/);
    const before = script.slice(0, script.indexOf("/interface/veth/add"));
    expect(before).toContain("DERP tcp 443 conflicts");
    expect(before).toContain("hp-derp-state");
    expect(before).not.toContain("hpRelayFile");
    expect(script.split(options.key)).toHaveLength(2);
    expect(script).toContain(
      'in-interface="ether1" dst-address-type=local src-address=203.0.113.10/32',
    );
    const start = script.indexOf("/interface/veth/add name=hp-derp-veth");
    expect(start).toBeGreaterThan(script.indexOf("Login not confirmed"));
    expect(script.slice(start)).not.toMatch(/envlists|TS_AUTHKEY|hp-ts-state|hp-veth/);
    const standalone = buildDeployment({ ...options, mode: "hybrid", key: null, relay });
    expect(standalone.split(':terminal ask prompt="Headscale auth key: "')).toHaveLength(2);
  });
  test("pulls only the verified registry tag and fails on the wrong registry before making changes", () => {
    const script = buildDeployment({ mode: "derp", server: options.server, relay });
    const firstWrite = script.indexOf("/interface/veth/add");
    expect(script.slice(0, firstWrite)).toContain("/container/config/get registry-url");
    expect(script.slice(0, firstWrite)).toContain('!= "https://docker.aab.icu"');
    expect(script).toContain('remote-image="derper:v1.102.5" check-certificate=yes');
    expect(script).not.toMatch(
      /hpRelayFile|derper-.*[.]tar|:terminal ask|config\/set|password|username/,
    );
    expect(script).toContain("image-id] != $hpRelayID");
    expect(script).toContain('default-entrypoint] != "/derper"');
  });
  test.each([true, false])(
    "hybrid checks the relay registry after the client registry (public=%s)",
    (usePublicImage) => {
      const script = buildDeployment({ ...options, mode: "hybrid", usePublicImage, relay });
      const switchAt = script.indexOf("Press Enter after switching registry");
      expect(switchAt).toBeGreaterThan(script.indexOf("Login not confirmed"));
      expect(script.slice(0, switchAt)).toContain(
        usePublicImage ? "https://registry-1.docker.io" : "https://docker-hk.aab.icu",
      );
      expect(
        script.slice(switchAt, script.indexOf("/interface/veth/add name=hp-derp-veth")),
      ).toContain('!= "https://docker.aab.icu"');
      expect(script.slice(switchAt)).toContain(
        'remote-image="derper:v1.102.5" check-certificate=yes',
      );
      expect(script).not.toContain("/container/config/set");
    },
  );
  test.each(["derp", "hybrid"] as const)(
    "%s can still install the relay entirely from an archive",
    (mode) => {
      const script = buildDeployment({ ...options, mode, relay: { ...relay, offline: true } });
      expect(script.slice(0, script.indexOf("/interface/veth/add"))).toContain("name=$hpRelayFile");
      expect(script).toContain("file=$hpRelayFile");
      for (const arch of ["amd64", "arm64", "arm", "386"])
        expect(script).toContain("derper-" + arch + ".tar");
      expect(script).not.toMatch(/docker[.]aab[.]icu|remote-image="derper|switching registry/);
      expect(script).toContain("image-id] != $hpRelayID");
    },
  );
  test.each(["derp", "hybrid"] as const)(
    "%s keeps web ports free and checks manual certificates before deployment",
    (mode) => {
      const custom = { ...relay, port: "8443", stunPort: "3479" };
      const script = buildDeployment({ ...options, mode, relay: custom });
      const before = script.slice(0, script.indexOf("/interface/veth/add"));
      expect(before).toContain("/certs/relay.example.org");
      expect(before).toContain("name=$hpIdentity");
      expect(before).toContain("listen-port=3479");
      expect(before).not.toMatch(/port="?(80|443)\b/);
      expect(script).toContain("-certmode=manual");
      expect(script).toContain("-a=:443 -http-port=-1 -stun-port=3478");
      const rules = script.split("\r\n").filter((line) => line.includes("nat/add chain=dstnat"));
      expect(rules).toHaveLength(2);
      expect(rules[0]).toContain(
        "protocol=tcp dst-port=8443 action=dst-nat to-addresses=172.31.255.6 to-ports=443",
      );
      expect(rules[1]).toContain(
        "protocol=udp dst-port=3479 action=dst-nat to-addresses=172.31.255.6 to-ports=3478",
      );
      expect(load(buildRelayMap(custom))).toMatchObject({
        regions: { 901: { nodes: [{ derpport: 8443, stunport: 3479, canport80: false }] } },
      });
    },
  );
  const proxy = { ...relay, protocol: "http" as const, proxyIp: "10.0.4.8", proxyPort: "8443" };
  test.each(["derp", "hybrid"] as const)(
    "%s restricts HTTP to the proxy and keeps public TLS separate",
    (mode) => {
      const script = buildDeployment({ ...options, mode, relay: proxy });
      expect(script).toContain("-a=:8080 -http-port=-1 -stun-port=3478");
      expect(script).toContain(
        "-verify-client-url=https://[fd00::1]:8443/headscale/verify -verify-client-url-fail-open=false",
      );
      expect(script).not.toMatch(/-certmode|certdir|hpCert|DERP tcp (80|443) conflicts/);
      expect(script).toContain("DERP tcp 8443 conflicts");
      const rules = script
        .split("\r\n")
        .filter((s) => s.includes("nat/add chain=dstnat") && s.includes('comment="hp-derper"'));
      expect(rules).toHaveLength(2);
      expect(rules[0]).toContain(
        'in-interface="ether2" dst-address-type=local src-address=10.0.4.8/32 protocol=tcp dst-port=8443 action=dst-nat to-addresses=172.31.255.6 to-ports=8080',
      );
      expect(rules[1]).not.toContain("src-address=");
      expect(rules[1]).toContain("protocol=udp dst-port=3478");
      expect(load(buildRelayMap(proxy))).toMatchObject({
        regions: { 901: { nodes: [{ derpport: 443, canport80: false }] } },
      });
    },
  );
  test("HTTP supports independent public, proxy and STUN ports with a local image", () => {
    const custom = { ...proxy, offline: true, port: "9443", proxyPort: "8888", stunPort: "3479" };
    const script = buildDeployment({ ...options, mode: "derp", relay: custom });
    expect(script).toContain("file=$hpRelayFile");
    expect(script).toContain("dst-port=8888 action=dst-nat");
    expect(script).toContain("dst-port=3479 action=dst-nat");
    expect(script).not.toContain("dst-port=9443");
    expect(load(buildRelayMap(custom))).toMatchObject({
      regions: { 901: { nodes: [{ derpport: 9443, stunport: 3479, canport80: false }] } },
    });
  });
  test.each([
    { proxyIp: "" },
    { proxyIp: "0.0.0.0/0" },
    { proxyIp: "10.0.4.8;:put 1" },
    { proxyIp: "127.0.0.1" },
    { proxyPort: "0" },
    { proxyPort: "65536" },
    { proxyPort: '80"' },
    { proxyPort: "443" },
  ])("rejects unsafe HTTP forwarding %j", (bad) => {
    expect(() =>
      buildDeployment({ ...options, mode: "derp", relay: { ...proxy, ...bad } }),
    ).toThrow();
  });
  test("a LAN proxy can use its own interface while STUN stays on the WAN", () => {
    const script = buildDeployment({
      ...options,
      mode: "derp",
      relay: { ...proxy, proxyInterface: "bridge" },
    });
    expect(script).toContain(
      'in-interface="bridge" dst-address-type=local src-address=10.0.4.8/32',
    );
    expect(script).toContain('in-interface="ether2" dst-address-type=local protocol=udp');
    expect(() =>
      buildDeployment({ ...options, mode: "derp", relay: { ...proxy, proxyInterface: 'bad"' } }),
    ).toThrow();
  });
  test("blocks a shared WireGuard and STUN listener on hybrid routers", () => {
    expect(() =>
      buildDeployment({ ...options, mode: "hybrid", relay: { ...relay, stunPort: "41641" } }),
    ).toThrow();
  });
  test("generates a standalone YAML region with numeric IDs, matching DNS and ports", () => {
    expect(load(buildRelayMap(relay))).toEqual({
      regions: {
        901: {
          regionid: 901,
          regioncode: "mt-901",
          regionname: "MikroTik 901",
          nodes: [
            {
              name: "901a",
              regionid: 901,
              hostname: relay.hostname,
              derpport: 443,
              stunport: 3478,
              canport80: true,
            },
          ],
        },
      },
    });
  });
  test.each([
    { hostname: "example.org/ --dev" },
    { hostname: "example.org\n:put 1" },
    { hostname: "a..com" },
    { hostname: "127.0.0.1" },
    { hostname: "-a.net" },
    { hostname: "$host.net" },
    { port: "0" },
    { port: "80" },
    { port: "08443" },
    { port: "65536" },
    { port: "8443;:put 1" },
    { stunPort: "abc" },
    { stunPort: "" },
    { region: "0900" },
    { region: "0" },
    { region: "65536" },
    { region: "900\nfoo: 1" },
  ])("rejects invalid relay data in both exports %j", (bad) => {
    const unsafe = { ...relay, ...bad };
    expect(() => buildDeployment({ ...options, mode: "derp", relay: unsafe })).toThrow();
    expect(() => buildRelayMap(unsafe)).toThrow();
  });
  test.each([
    "http://headscale.example.org",
    "https://relay.example.org/",
    "https://host.invalid/ --dev",
    "https://user:password@hs.local",
  ])("rejects unsafe verification URL %s", (server) => {
    expect(() => buildDeployment({ mode: "derp", server, relay })).toThrow();
  });
  test.each(["hp-derp-veth", "hp-veth", "ether1; :put 1", "$wan", ""])(
    "rejects an unsafe relay interface %s",
    (wan) => {
      expect(() =>
        buildDeployment({ ...options, mode: "hybrid", relay: { ...relay, wan } }),
      ).toThrow();
    },
  );
});
