import {
  buildMikroTikScript,
  selectStorage,
  validServer,
  validWan,
  type MikroTikOptions,
} from "./mikrotik";

export const relayRegistry = "https://docker.aab.icu";
export const relayRepository = "derper:v1.102.5";

export interface RelayOptions {
  offline?: boolean;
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

export function buildRelayMap({ hostname, region }: RelayOptions) {
  if (!validHostname(hostname, "") || !validRegion(region)) throw new Error("Invalid DERP region");
  return `regions:
  ${region}:
    regionid: ${region}
    regioncode: mt-${region}
    regionname: MikroTik ${region}
    nodes:
      - name: ${region}a
        regionid: ${region}
        hostname: "${hostname}"
        derpport: 443
        stunport: 3478
        canport80: true
`;
}

// Config digests of the single-platform archives built by scripts/build-derper-images.py.
const images = [
  ["arm64", "arm64", "2f02637af0919a0b072a2ae17588d5e5d65da9056cac88f256fadf71583ae2a8"],
  ["x86_64", "amd64", "88b275e10c3e0aa8890727c6e1d0acc776800b2b234034212ac499c4d1ba3d3b"],
  ["arm", "arm", "cb32688f3de312114a73875f3b9b42a846aab1d1b0382ca6d1f2315154c92b1a"],
  ["x86", "386", "e04676524c33db7e82c8f7cba4d586013d5d8e0fff422408ee6c3f8cc4281450"],
];
const ports = [
  ["tcp", 443],
  ["tcp", 80],
  ["udp", 3478],
] as const;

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

export function buildDeployment(options: Deployment) {
  if (options.mode === "node") return buildMikroTikScript(options);
  const {
    server,
    relay: { hostname, wan, region },
  } = options;
  if (
    !validRelayServer(server) ||
    !validHostname(hostname, server) ||
    !validRegion(region) ||
    !validWan(wan)
  ) {
    throw new Error("Invalid MikroTik relay parameters");
  }
  // Enclose both installers in one block. A failed preflight or login stops the import.
  const client =
    options.mode === "hybrid" ? buildMikroTikScript(options).replaceAll("\r\n", "\n") : "";
  const image = relaySource(options.relay.offline === true, options.mode === "hybrid");
  const verify = server.replace(/\/+$/, "") + "/verify";
  const args = `-hostname=${hostname} -certmode=letsencrypt -certdir=/data/certs -c=/data/derper.key -a=:443 -http-port=80 -stun-port=3478 -verify-client-url=${verify} -verify-client-url-fail-open=false`;
  return `# Headplane - RouterOS 7.24+ - DERP ${region}${options.mode === "hybrid" && options.key !== null ? " - contains a secret. Delete after import." : ""}
{
${image.preflight}
    :if ([:len [/interface/find where name="${wan}"]] != 1) do={ :error "DERP WAN interface not found" }
    :if ([:len [/container/find where name="hp-derper"]] > 0 || [:len [/interface/find where name="hp-derp-veth"]] > 0 || [:len [/container/mounts/find where list="hp-derp"]] > 0 || [:len [/ip/firewall/nat/find where comment="hp-derper"]] > 0) do={ :error "Review existing hp-derper resources before importing" }
    :foreach hpAddress in=[/ip/address/find] do={
        :local hpCIDR [/ip/address/get $hpAddress address]
        :local hpNetwork ([/ip/address/get $hpAddress network] . [:pick $hpCIDR [:find $hpCIDR "/"] [:len $hpCIDR]])
        :if (172.31.255.5 in $hpNetwork || 172.31.255.6 in $hpNetwork) do={ :error "DERP network 172.31.255.4/30 overlaps an existing address" }
    }
    :if ([:len [/interface/wireguard/find where listen-port=3478]] > 0) do={ :error "UDP 3478 already in use" }
${ports.map(([proto, port]) => `    :if ([:len [/ip/service/find where port=${port} and proto=${proto} and !disabled]] > 0 || [:len [/ip/firewall/nat/find where chain=dstnat and protocol=${proto} and dst-port="${port}" and !disabled]] > 0) do={ :error "DERP ${proto} ${port} conflicts with a service or NAT rule" }`).join("\n")}
    :local hpRelayRoot ""
    :local hpRelayState ""
    :if (true) do={
${selectStorage(128)}
            ${client ? ':if ([:len [/container/find where name="hp-tailscale"]] = 0 && $hpBest < (384 * 1024 * 1024)) do={ :error "Insufficient space for both containers" }' : ""}
            :set hpRelayRoot ($hpPrefix . "hp-derp-root")
            :set hpRelayState ($hpPrefix . "hp-derp-state")
            :if ([:len [/file/find where name=$hpRelayRoot or name=$hpRelayState]] > 0) do={ :error "Existing DERP data on disk" }
    }
${client}${image.beforeInstall}    /interface/veth/add name=hp-derp-veth address=172.31.255.6/30 gateway=172.31.255.5
    /container/add name=hp-derper interface=hp-derp-veth root-dir=$hpRelayRoot ${image.source} start-on-boot=no logging=yes cmd="${args}"
    :local hpRelayWait 0
    :while ([:len [/container/find where name="hp-derper" and stopped]] = 0) do={
        :if ($hpRelayWait >= 300) do={ :error "DERP image not ready. Check /container/print, logs, registry credentials and disk space" }
        :delay 2s
        :set hpRelayWait ($hpRelayWait + 1)
    }
    :local hpRelay [/container/find where name="hp-derper"]
    :if ([/container/get $hpRelay image-id] != $hpRelayID || [/container/get $hpRelay default-entrypoint] != "/derper") do={ :error "Unexpected derper image. Not starting." }
    /ip/address/add address=172.31.255.5/30 interface=hp-derp-veth comment="hp-derper"
    /ip/firewall/nat/add chain=srcnat src-address=172.31.255.6/32 action=masquerade comment="hp-derper"
    /container/mounts/add list=hp-derp src=$hpRelayState dst=/data
    /container/set $hpRelay mountlists=hp-derp
    /container/start $hpRelay
    :delay 5s
    :if ([:len [/container/find where name="hp-derper" and running]] != 1) do={ :error "DERP failed to start. Check container logs." }
    /container/set $hpRelay start-on-boot=yes
${ports.map(([proto, port]) => `    /ip/firewall/nat/add chain=dstnat in-interface="${wan}" dst-address-type=local protocol=${proto} dst-port=${port} action=dst-nat to-addresses=172.31.255.6 to-ports=${port} comment="hp-derper"`).join("\n")}
    :put "DERP process running. Test HTTPS and STUN from outside, then add region ${region} to Headscale."
}
`.replaceAll("\n", "\r\n");
}
