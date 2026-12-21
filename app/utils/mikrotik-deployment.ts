import {
  buildMikroTikScript,
  selectStorage,
  validPeer,
  validServer,
  validWan,
  type MikroTikOptions,
} from "./mikrotik";

export const relayRegistry = "https://docker.aab.icu";
export const relayRepository = "derper:v1.102.5";

export type RelayProtocol = "https" | "http";
export type RelayPlatform = "mikrotik" | "linux";

export interface RelayOptions {
  // Only the origin changes. The public DERP endpoint always speaks TLS.
  protocol?: RelayProtocol;
  platform?: RelayPlatform;
  proxyIp?: string;
  proxyPort?: string;
  proxyInterface?: string;
  offline?: boolean;
  port?: string;
  stunPort?: string;
  hostname: string;
  wan: string;
  region: string;
}

export type Deployment =
  | ({ mode: "node" } & MikroTikOptions)
  | { mode: "derp"; server: string; relay: RelayOptions }
  | ({ mode: "hybrid"; relay: RelayOptions } & MikroTikOptions);

// Keep the admission URL a single argument even after RouterOS parses cmd.
export function validRelayServer(server: string) {
  return validServer(server) && server.startsWith("https://") && new URL(server).port !== "0";
}

export function validHostname(host: string, server: string) {
  return (
    host.length <= 253 &&
    host !== "derp.tailscale.com" &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) &&
    (!validServer(server) || new URL(server).hostname.replace(/\.$/, "") !== host)
  );
}

export function validRegion(id: string) {
  return /^[1-9]\d{0,4}$/.test(id) && Number(id) <= 65535;
}

export function validPort(value: string) {
  return /^[1-9]\d{0,4}$/.test(value) && Number(value) <= 65535;
}

export function validRelayPorts(port: string, stunPort: string, hybrid = false) {
  return (
    validPort(port) && port !== "80" && validPort(stunPort) && !(hybrid && stunPort === "41641")
  );
}

export function validProxyPort(value: string) {
  return validPort(value) && value !== "80" && value !== "443";
}

export function relayRegion(id: string | number, platform: RelayPlatform = "mikrotik") {
  return platform === "linux"
    ? { code: "linux-" + id, name: "Linux " + id }
    : { code: "mt-" + id, name: "MikroTik " + id };
}

export function buildRelayMap({
  hostname,
  region,
  port = "443",
  stunPort = "3478",
  protocol = "https",
  platform = "mikrotik",
}: RelayOptions) {
  if (!validRelayPorts(port, stunPort)) throw new Error("Invalid DERP ports");
  if (!validHostname(hostname, "") || !validRegion(region)) throw new Error("Invalid DERP region");
  const { code, name } = relayRegion(region, platform);
  return `regions:
  ${region}:
    regionid: ${region}
    regioncode: ${code}
    regionname: ${name}
    nodes:
      - name: ${region}a
        regionid: ${region}
        hostname: "${hostname}"
        derpport: ${port}
        stunport: ${stunPort}
        canport80: ${protocol === "https" && port === "443"}
`;
}

// Config digests of the single-platform archives built by scripts/build-derper-images.py.
const images = [
  ["arm64", "arm64", "2f02637af0919a0b072a2ae17588d5e5d65da9056cac88f256fadf71583ae2a8"],
  ["x86_64", "amd64", "88b275e10c3e0aa8890727c6e1d0acc776800b2b234034212ac499c4d1ba3d3b"],
  ["arm", "arm", "cb32688f3de312114a73875f3b9b42a846aab1d1b0382ca6d1f2315154c92b1a"],
  ["x86", "386", "e04676524c33db7e82c8f7cba4d586013d5d8e0fff422408ee6c3f8cc4281450"],
];
// RouterOS uses one global registry for all containers. Let the operator
// switch it after node enrollment without reading or overwriting credentials.
function relaySource(offline: boolean, hybrid: boolean) {
  const platform = `    :local hpRelayCPU [/system/resource/get architecture-name]
    :local hpRelayID ""${offline ? '\n    :local hpRelayFile ""' : ""}
${images.map(([cpu, arch, id]) => `    :if ($hpRelayCPU = "${cpu}") do={ :set hpRelayID "${id}"${offline ? `; :set hpRelayFile "derper-${arch}.tar"` : ""} }`).join("\n")}
    :if ($hpRelayID = "") do={ :error "Unsupported DERP architecture" }`;
  if (offline) {
    return {
      preflight: `${platform}
    :if ([:len [/file/find where name=$hpRelayFile]] != 1) do={ :error ("Upload " . $hpRelayFile . " to Files") }`,
      beforeInstall: "",
      source: "file=$hpRelayFile",
    };
  }
  const mismatch = `([:tostr [/container/config/get registry-url]] != "${relayRegistry}" && [:tostr [/container/config/get registry-url]] != "${relayRegistry}/")`;
  const check = `    :if ${mismatch} do={ :error "Set Container Config registry URL to ${relayRegistry} and configure pull credentials. No relay installed." }`;
  return {
    preflight: hybrid ? platform : `${platform}\n${check}`,
    beforeInstall: hybrid
      ? `    :if ${mismatch} do={
        :put "Node online. In another window set Container Config to ${relayRegistry} with read-only credentials."
        :local hpContinue [:terminal ask prompt="Press Enter after switching registry (do not enter credentials here): "]
    }
${check}
`
      : "",
    source: `remote-image="${relayRepository}" check-certificate=yes`,
  };
}

// Both images use /derper as their entrypoint. Public ports are mapped on the host.
export function relayArguments(
  server: string,
  hostname: string,
  protocol: RelayProtocol,
  port: string,
) {
  const http = protocol === "http";
  const automatic = !http && port === "443";
  return [
    "-hostname=" + hostname,
    ...(http
      ? []
      : ["-certmode=" + (automatic ? "letsencrypt" : "manual"), "-certdir=/data/certs"]),
    "-c=/data/derper.key",
    http ? "-a=:8080" : "-a=:443",
    automatic ? "-http-port=80" : "-http-port=-1",
    "-stun-port=3478",
    "-verify-client-url=" + server.replace(/\/+$/, "") + "/verify",
    "-verify-client-url-fail-open=false",
  ];
}

export interface InstallProgress {
  url: string;
  token: string;
}

export function buildDeployment(options: Deployment, progress?: InstallProgress) {
  if (options.mode === "node") return buildMikroTikScript(options);
  const {
    server,
    relay: {
      hostname,
      wan,
      region,
      port = "443",
      stunPort = "3478",
      protocol = "https",
      proxyIp = "",
      proxyPort = "",
      proxyInterface,
    },
  } = options;
  const http = protocol === "http";
  const originInterface = proxyInterface || wan;
  if (
    (protocol !== "https" && protocol !== "http") ||
    (http && (!validPeer(proxyIp) || !validProxyPort(proxyPort) || !validWan(originInterface))) ||
    !validRelayServer(server) ||
    !validHostname(hostname, server) ||
    !validRegion(region) ||
    !validRelayPorts(port, stunPort, options.mode === "hybrid") ||
    !validWan(wan)
  ) {
    throw new Error("Invalid MikroTik relay parameters");
  }
  // Enclose both installers in one block. A failed preflight or login stops the import.
  const client =
    options.mode === "hybrid" ? buildMikroTikScript(options).replaceAll("\r\n", "\n") : "";
  if (
    progress &&
    (options.mode !== "derp" ||
      !validRelayServer(progress.url) ||
      !/^[a-f0-9]{64}$/.test(progress.token))
  )
    throw new Error("Invalid progress destination");
  // Best-effort only. Import failures still reach the terminal, never the HTTP payload.
  const start = progress
    ? `    :local hpStage 1
    :local hpReport do={
        :do {
            /tool/fetch url="${progress.url}" http-method=post http-header-field="Authorization: Bearer ${progress.token},X-Derp-Stage: $1" http-max-redirect-count=0 check-certificate=yes duration=3s output=none
        } on-error={ :put "Headplane progress unavailable. Continuing installation." }
    }
    :onerror hpReason in={
    $hpReport $hpStage
`
    : "";
  const stage = (value: number) =>
    progress ? `    :set hpStage ${value}\n    $hpReport $hpStage\n` : "";
  const end = progress
    ? `    } do={
        $hpReport ($hpStage . "-failed")
        :error $hpReason
    }
`
    : "";
  const image = relaySource(options.relay.offline === true, options.mode === "hybrid");
  const automatic = !http && port === "443";
  const ports = [
    http ? ["tcp", proxyPort, "8080"] : ["tcp", port, "443"],
    ["udp", stunPort, "3478"],
  ];
  if (automatic) ports.push(["tcp", "80", "80"]);
  const storageCheck =
    automatic || http
      ? '    :if ([:len [/file/find where name=$hpRelayRoot or name=$hpRelayState]] > 0) do={ :error "Existing DERP data on disk" }'
      : `    :local hpCertBase ($hpRelayState . "/certs/${hostname}")
    :local hpCert ($hpCertBase . ".crt")
    :local hpPrivate ($hpCertBase . ".key")
    :local hpIdentity ($hpRelayState . "/derper.key")
    :if ([:len [/file/find where name=$hpRelayRoot or name=$hpIdentity]] > 0) do={ :error "Existing DERP data on disk" }
    :if ([:len [/file/find where name=$hpCert]] != 1 || [:len [/file/find where name=$hpPrivate]] != 1) do={ :error ("Upload TLS chain and private key: " . $hpCert . " and " . $hpPrivate) }`;
  const args = relayArguments(server, hostname, protocol, port).join(" ");
  const rules = ports.map(([proto, incoming, target]) => {
    const restricted = http && proto === "tcp";
    const source = restricted ? ` src-address=${proxyIp}/32` : "";
    return `    /ip/firewall/nat/add chain=dstnat in-interface="${restricted ? originInterface : wan}" dst-address-type=local${source} protocol=${proto} dst-port=${incoming} action=dst-nat to-addresses=172.31.255.6 to-ports=${target} comment="hp-derper"`;
  });
  return `# Headplane - RouterOS 7.24+ - DERP ${region}${progress || (options.mode === "hybrid" && options.key !== null) ? " - contains a secret. Delete after import." : ""}
{
${start}${image.preflight}${
    http && originInterface !== wan
      ? `
    :if ([:len [/interface/find where name="${originInterface}"]] != 1) do={ :error "DERP proxy interface not found" }`
      : ""
  }
    :if ([:len [/interface/find where name="${wan}"]] != 1) do={ :error "DERP WAN interface not found" }
    :if ([:len [/container/find where name="hp-derper"]] > 0 || [:len [/interface/find where name="hp-derp-veth"]] > 0 || [:len [/container/mounts/find where list="hp-derp"]] > 0 || [:len [/ip/firewall/nat/find where comment="hp-derper"]] > 0) do={ :error "Review existing hp-derper resources before importing" }
    :foreach hpAddress in=[/ip/address/find] do={
        :local hpCIDR [/ip/address/get $hpAddress address]
        :local hpNetwork ([/ip/address/get $hpAddress network] . [:pick $hpCIDR [:find $hpCIDR "/"] [:len $hpCIDR]])
        :if (172.31.255.5 in $hpNetwork || 172.31.255.6 in $hpNetwork) do={ :error "DERP network 172.31.255.4/30 overlaps an existing address" }
    }
    :if ([:len [/interface/wireguard/find where listen-port=${stunPort}]] > 0) do={ :error "UDP ${stunPort} already in use" }
${ports.map(([proto, port]) => `    :if ([:len [/ip/service/find where port=${port} and proto=${proto} and !disabled]] > 0 || [:len [/ip/firewall/nat/find where chain=dstnat and protocol=${proto} and dst-port="${port}" and !disabled]] > 0) do={ :error "DERP ${proto} ${port} conflicts with a service or NAT rule" }`).join("\n")}
    :local hpRelayRoot ""
    :local hpRelayState ""
    :if (true) do={
${selectStorage(128)}
            ${client ? ':if ([:len [/container/find where name="hp-tailscale"]] = 0 && $hpBest < (384 * 1024 * 1024)) do={ :error "Insufficient space for both containers" }' : ""}
            :set hpRelayRoot ($hpPrefix . "hp-derp-root")
            :set hpRelayState ($hpPrefix . "hp-derp-state")
    }
${storageCheck}
${client}${image.beforeInstall}${stage(2)}    /interface/veth/add name=hp-derp-veth address=172.31.255.6/30 gateway=172.31.255.5
    /container/add name=hp-derper interface=hp-derp-veth root-dir=$hpRelayRoot ${image.source} start-on-boot=no logging=yes cmd="${args}"
    :local hpRelayWait 0
    :while ([:len [/container/find where name="hp-derper" and stopped]] = 0) do={
        :if ($hpRelayWait >= 300) do={ :error "DERP image not ready. Check /container/print, logs, registry credentials and disk space" }
        :delay 2s
        :set hpRelayWait ($hpRelayWait + 1)
    }
    :local hpRelay [/container/find where name="hp-derper"]
    :if ([/container/get $hpRelay image-id] != $hpRelayID || [/container/get $hpRelay default-entrypoint] != "/derper") do={ :error "Unexpected derper image. Not starting." }
${stage(3)}    /ip/address/add address=172.31.255.5/30 interface=hp-derp-veth comment="hp-derper"
    /ip/firewall/nat/add chain=srcnat src-address=172.31.255.6/32 action=masquerade comment="hp-derper"
    /container/mounts/add list=hp-derp src=$hpRelayState dst=/data
    /container/set $hpRelay mountlists=hp-derp
    /container/start $hpRelay
    :delay 5s
    :if ([:len [/container/find where name="hp-derper" and running]] != 1) do={ :error "DERP failed to start. Check container logs." }
    /container/set $hpRelay start-on-boot=yes
${stage(4)}${rules.join("\n")}
${stage(5)}${end}    :put "DERP process running. Test HTTPS and STUN from outside, then add region ${region} to Headscale."
}
`.replaceAll("\n", "\r\n");
}
