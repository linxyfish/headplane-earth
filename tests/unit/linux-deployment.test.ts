import { execFileSync } from "node:child_process";

import { expect, test } from "vitest";
import { parse } from "yaml";

import { changeDerpPolicy, readDerpPolicy } from "~/utils/derp-policy";
import { buildLinuxScript } from "~/utils/linux-deployment";
import { buildRelayMap } from "~/utils/mikrotik-deployment";

const base = {
  server: "https://control.example.com/hs/",
  hostname: "relay.example.org",
  region: "901",
};

// Capture the argv Bash would pass to Docker, without contacting a daemon or writing host state.
function run(script: string, exists = false) {
  return execFileSync(
    "bash",
    [
      "-c",
      `
    mkdir() { :; }
    docker() {
      case "$1" in
        info) return 0 ;;
        container) return ${exists ? 0 : 1} ;;
        run) printf '%s\\n' "$@" ;;
        inspect) echo running ;;
        *) exit 99 ;;
      esac
    }
    ${script}
  `,
    ],
    { encoding: "utf8", stdio: "pipe" },
  ).split("\n");
}

test("Linux HTTPS exposes ACME and STUN, persists identity and verifies against the Headscale prefix", () => {
  const script = buildLinuxScript(base);
  expect(run(script)).toEqual(
    expect.arrayContaining([
      "443:443",
      "80:80",
      "3478:3478/udp",
      "-certmode=letsencrypt",
      "-http-port=80",
      "/var/lib/headplane-derp/901:/data",
      "-c=/data/derper.key",
      "-verify-client-url=https://control.example.com/hs/verify",
      "-verify-client-url-fail-open=false",
      "docker.aab.icu/derper:v1.102.5",
    ]),
  );
  expect(() => run(script, true)).toThrow(/already exists/);
});

test("Linux custom TLS requires certificates and leaves public 80 and 443 free", () => {
  const script = buildLinuxScript({ ...base, port: "8443" });
  expect(() => run(script.replace("/var/lib/headplane-derp/901", "/dev/null"))).toThrow(
    /Missing certificate/,
  );
  expect(script).toContain("8443:443");
  expect(script).toContain("-certmode=manual");
  expect(script).not.toMatch(/'80:80'|'443:443'/);
});

test("HTTP stays on loopback while the Linux region advertises the public proxy and STUN ports", () => {
  const options = {
    ...base,
    protocol: "http",
    platform: "linux",
    port: "9443",
    proxyPort: "8989",
    stunPort: "3479",
  } as const;
  const args = run(buildLinuxScript(options));
  expect(args.filter((v) => v.includes(":8080"))).toEqual(["127.0.0.1:8989:8080", "-a=:8080"]);
  expect(args).toContain("3479:3478/udp");
  expect(args.join(" ")).not.toMatch(/9443:|certmode|80:80/);
  const region = parse(buildRelayMap({ ...options, wan: "" })).regions[901];
  expect(region).toMatchObject({
    regioncode: "linux-901",
    regionname: "Linux 901",
    nodes: [{ canport80: false, derpport: 9443, stunport: 3479 }],
  });
  const input = {
    ...options,
    intent: "create",
    port: 9443,
    stunPort: 3479,
    canPort80: false,
  } as const;
  const policy = readDerpPolicy("{}", base.server);
  const created = readDerpPolicy(changeDerpPolicy(policy, input, []), base.server).regions[0];
  expect(created).toMatchObject({
    code: region.regioncode,
    name: region.regionname,
    port: 9443,
    stunPort: 3479,
  });
  expect(() =>
    changeDerpPolicy(policy, input, [{ ...created, id: 902, code: "LINUX-901" }]),
  ).toThrow(/already in use/);
});

test("Linux rejects invalid and conflicting ports, unsafe hostnames and insecure verification URLs", () => {
  for (const bad of [
    { server: "http://hs.example.org" },
    { server: "https://hs.example.org/$(id)" },
    { hostname: "control.example.com" },
    { hostname: "relay.example.org'" },
    { region: "0" },
    { port: "80" },
    { stunPort: "65536" },
    { proxyPort: "443" },
    { proxyPort: "8080", port: "8080" },
    { proxyPort: "8080;id" },
  ]) {
    expect(() => buildLinuxScript({ ...base, protocol: "http", ...bad })).toThrow();
  }
});
