const repository = "tailscale/tailscale:v1.104.1";
export const privateImage = `docker-hk.aab.icu/${repository}`;
export const publicImage = `registry-1.docker.io/${repository}`;

// RouterOS image-id is the OCI config digest, not the index or layer digest.
// Update these alongside the tag. Index sha256:87c55d6be56ad85b3d8bceca5f87f73de288c609131460dd1be1874c250cc41d.
const clients = [
  ["x86_64", "amd64", "7f6fc04f2deab0d0c309f29d7d27517579ebb7047ad23907d9fa2797fa7227df"],
  ["x86", "386", "aea4692d70a0b183be7ed9804c143ff5608d2ed5103b7e625f67b3387d2d8caf"],
  ["arm64", "arm64", "97ca02ae61be2ac9abab0af278572023f29058418f333ebbe5cd66c874c504b1"],
  ["arm", "arm", "24268f0888d2dcfd58dd466c758b6fa52a8519db25bfa59aaae2ed3ade75b06d"],
];

export interface MikroTikOptions {
  // A standalone installer asks in the RouterOS terminal instead of embedding a key.
  key: string | null;
  server: string;
  usePublicImage: boolean;
  direct?: { wan: string; peer: string };
}

export function validWan(wan: string) {
  return (
    /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,62}$/.test(wan) && wan !== "hp-veth" && wan !== "hp-derp-veth"
  );
}

export function validPeer(peer: string) {
  const parts = peer.split(".");
  if (parts.length !== 4 || parts.some((s) => !/^(0|[1-9]\d{0,2})$/.test(s) || Number(s) > 255))
    return false;
  const first = Number(parts[0]);
  return first > 0 && first !== 127 && first < 224;
}

// Only emit single, literal arguments. RouterOS expands $ inside double quotes,
// then containerboot splits TS_EXTRA_ARGS into command-line arguments.
export function validServer(server: string) {
  if (!/^https?:\/\/[a-zA-Z0-9.:[\]_-]+(?:\/[a-zA-Z0-9._~%/-]*)?$/.test(server)) return false;
  return URL.canParse(server);
}

export function buildMikroTikScript({ key, server, usePublicImage, direct }: MikroTikOptions) {
  if (
    !validServer(server) ||
    (key !== null && !/^[a-zA-Z0-9_-]+$/.test(key)) ||
    (direct && (!validWan(direct.wan) || !validPeer(direct.peer)))
  ) {
    throw new Error("Invalid MikroTik registration parameters");
  }

  const prompt =
    key === null
      ? `            :set hpKey [:terminal ask prompt="Headscale auth key: " sensitive]
            :if ([:len $hpKey] = 0 || $hpKey ~ "[^A-Za-z0-9_-]") do={ :error "Missing or invalid auth key" }
`
      : "";
  return `# Headplane - RouterOS 7.24+ - ${key === null ? "interactive installer" : "contains a secret. Delete after import."}
{
${clientPlatform()}
    :local hpClient [/container/find where name="hp-tailscale"]
    :local hpExisting ([:len $hpClient] > 0)
    :if ($hpExisting) do={
        :if ([:tostr [/container/get $hpClient interface]] != "hp-veth" || [:tostr [/container/get $hpClient envlists]] != "hp-ts" || [:tostr [/container/get $hpClient mountlists]] != "hp-ts") do={ :error "Unrecognized hp-tailscale. No changes made." }
        :if ([:len [/container/envs/find where list="hp-ts" and key="TS_EXTRA_ARGS" and value="--login-server=${server}"]] != 1) do={ :error "Headscale URL differs. No changes made." }
    }
${checkPorts(direct)}
    :local hpRunning ($hpExisting && [:len [/container/find where name="hp-tailscale" and running and image-id=$hpID]] = 1)
    :if ($hpRunning) do={
        :put "Existing client. Keeping its registration and state."
    } else={
${clientSource(usePublicImage)}
        :local hpName "hp-tailscale"
        :local hpRoot ""
        :local hpState ""
        :local hpKey ""
        :if ($hpExisting) do={
            # Only migrate the stopped server image from the old installer.
            :if ([:len [/container/find where name="hp-tailscale" and stopped and default-entrypoint="/ko-app/headscale" and default-cmd="serve" and tag="docker-hk.aab.icu/headscale:latest"]] != 1 || [:tostr [/container/get $hpClient entrypoint]] != "/usr/local/bin/containerboot") do={ :error "Existing container is not the stopped legacy server. No changes made." }
            :if ([:len [/container/find where name="hp-old-headscale" or name="hp-ts-check"]] > 0 || [:len [/container/envs/find where list="hp-ts" and key="TS_AUTHKEY"]] != 1 || [:len [/container/mounts/find where list="hp-ts" and dst="/var/lib/tailscale"]] != 1) do={ :error "Check previous migration, state mount and key." }
            :local hpOldRoot [:tostr [/container/get $hpClient root-dir]]
            :if ([:pick $hpOldRoot 0 1] = "/") do={ :set hpOldRoot [:pick $hpOldRoot 1 [:len $hpOldRoot]] }
            :local hpSuffix ([:len $hpOldRoot] - [:len "hp-ts-root"])
            :if ($hpSuffix < 0 || [:pick $hpOldRoot $hpSuffix [:len $hpOldRoot]] != "hp-ts-root") do={ :error "Unexpected legacy root" }
            :set hpRoot ([:pick $hpOldRoot 0 $hpSuffix] . "hp-ts-client")
            :if ([:len [/file/find where name=$hpRoot]] > 0) do={ :error "Existing client data on disk" }
            :set hpName "hp-ts-check"
            :put "Migrating stopped server. Reusing the existing key and state."
        } else={
${freshStorage()}
${prompt}            /interface/veth/add name=hp-veth address=172.31.255.2/30 gateway=172.31.255.1
        }
${installClient()}
        :if ($hpExisting) do={
            /container/set hp-tailscale start-on-boot=no name=hp-old-headscale envlists="" mountlists=""
            /container/set $hpClient name=hp-tailscale
        } else={
            /ip/address/add address=172.31.255.1/30 interface=hp-veth comment="hp-tailscale"
            /ip/firewall/nat/add chain=srcnat src-address=172.31.255.2/32 action=masquerade comment="hp-tailscale"
            /container/mounts/add list=hp-ts src=$hpState dst=/var/lib/tailscale
            /container/envs/add list=hp-ts key=TS_USERSPACE value="true"
            /container/envs/add list=hp-ts key=TS_STATE_DIR value="/var/lib/tailscale"
            /container/envs/add list=hp-ts key=TS_AUTH_ONCE value="true"
            /container/envs/add list=hp-ts key=TS_EXTRA_ARGS value="--login-server=${server}"
            /container/envs/add list=hp-ts key=TS_AUTHKEY value=${key === null ? "$hpKey" : `"${key}"`}
        }
        /container/set $hpClient envlists=hp-ts mountlists=hp-ts start-on-boot=yes
    }
${configurePorts(direct)}
    :if (!$hpRunning || $hpNeedPort) do={ /container/start $hpClient }
${checkLogin()}
}
`.replaceAll("\n", "\r\n");
}

// Only the client's WireGuard socket needs a stable source port. A specific
// peer may also initiate a connection before the client creates a NAT binding.
function checkPorts(direct: MikroTikOptions["direct"]) {
  const inbound = direct
    ? `
    :if ([:len [/interface/find where name="${direct.wan}"]] != 1) do={ :error "WAN interface not found" }
    :local hpIn [/ip/firewall/nat/find where comment="hp-ts-direct-in"]
    :local hpPeer [/ip/firewall/nat/find where comment="hp-ts-direct-peer"]
    :if ([:len $hpIn] > 1 || [:len $hpIn] != [:len [/ip/firewall/nat/find where comment="hp-ts-direct-in" and chain=dstnat and in-interface="${direct.wan}" and dst-address-type="local" and src-address=${direct.peer} and protocol=udp and dst-port="41641" and action=dst-nat and to-addresses="172.31.255.2" and to-ports="41641" and !disabled]]) do={ :error "Review existing hp-ts-direct-in rule" }
    :if ([:len $hpPeer] > 1 || [:len $hpPeer] != [:len [/ip/firewall/nat/find where comment="hp-ts-direct-peer" and chain=srcnat and src-address=${direct.peer} and dst-address=172.31.255.2 and protocol=udp and dst-port="41641" and out-interface="hp-veth" and action=accept and !disabled]]) do={ :error "Review existing hp-ts-direct-peer rule" }`
    : "";
  return `    :if ($hpExisting && ([:len [/interface/veth/find where name="hp-veth" and address="172.31.255.2/30"]] != 1 || [:len [/ip/address/find where interface="hp-veth" and address="172.31.255.1/30"]] != 1)) do={ :error "Unexpected hp-veth network" }
    :local hpArgs [/container/envs/find where list="hp-ts" and key="TS_TAILSCALED_EXTRA_ARGS"]
    :local hpNeedPort ([:len $hpArgs] = 0)
    :if (!$hpNeedPort && ([:len $hpArgs] != 1 || [:len [/container/envs/find where list="hp-ts" and key="TS_TAILSCALED_EXTRA_ARGS" and value="--port=41641"]] != 1)) do={ :error "Existing tailscaled flags. Check UDP port manually." }
    :if ([:len [/interface/wireguard/find where listen-port=41641]] > 0 || [:len [/ip/service/find where port=41641 and proto=udp and container!="hp-tailscale"]] > 0 || [:len [/ip/firewall/nat/find where chain=dstnat and protocol=udp and dst-port="41641" and comment!="hp-ts-direct-in" and !disabled]] > 0) do={ :error "UDP 41641 is already in use" }
    :local hpOut [/ip/firewall/nat/find where comment="hp-ts-direct-out"]
    :if ([:len $hpOut] > 1 || [:len $hpOut] != [:len [/ip/firewall/nat/find where comment="hp-ts-direct-out" and chain=srcnat and src-address=172.31.255.2 and protocol=udp and src-port="41641" and action=masquerade and to-ports="41641" and !disabled]]) do={ :error "Review existing hp-ts-direct-out rule" }${inbound}`;
}

function configurePorts(direct: MikroTikOptions["direct"]) {
  const inbound = direct
    ? `
    :if ([:len $hpPeer] = 0) do={
        /ip/firewall/nat/add chain=srcnat src-address=${direct.peer}/32 dst-address=172.31.255.2/32 protocol=udp dst-port=41641 out-interface=hp-veth action=accept comment="hp-ts-direct-peer" place-before=[:pick [/ip/firewall/nat/find where chain=srcnat and action=masquerade] 0]
    }
    :if ([:len $hpIn] = 0) do={
        /ip/firewall/nat/add chain=dstnat in-interface="${direct.wan}" dst-address-type=local src-address=${direct.peer}/32 protocol=udp dst-port=41641 action=dst-nat to-addresses=172.31.255.2 to-ports=41641 comment="hp-ts-direct-in"
    }`
    : "";
  return `    :if ([:len $hpOut] = 0) do={
        :local hpFirst [:pick [/ip/firewall/nat/find where chain=srcnat and action=masquerade] 0]
        :if ([:len [:tostr $hpFirst]] = 0) do={ :error "Missing client masquerade rule" }
        /ip/firewall/nat/add chain=srcnat src-address=172.31.255.2/32 protocol=udp src-port=41641 action=masquerade to-ports=41641 comment="hp-ts-direct-out" place-before=$hpFirst
    }${inbound}
    :if ($hpNeedPort) do={
        /container/envs/add list=hp-ts key=TS_TAILSCALED_EXTRA_ARGS value="--port=41641"
        :if ($hpRunning) do={
            /container/stop $hpClient
            :local hpStop 0
            :while ([:len [/container/find where name="hp-tailscale" and stopped]] = 0) do={
                :if ($hpStop >= 20) do={ :error "Check hp-tailscale before restarting it" }
                :delay 1s
                :set hpStop ($hpStop + 1)
            }
        }
    }`;
}

export function selectStorage(minMiB: number) {
  return `            # Read the actual mount point, which may differ from the disk slot or label.
            :local hpPrefix ""
            :local hpBest 0
            :local hpMinFree (${minMiB} * 1024 * 1024)
            :foreach hpDisk in=[/disk/find where mounted and !mount-read-only] do={
                :local hpType [/disk/get $hpDisk type]
                :local hpMount [:tostr [/disk/get $hpDisk mount-point]]
                :local hpFree [/disk/get $hpDisk free]
                :if (($hpType = "hardware" || $hpType = "partition" || $hpType = "raid" || $hpType = "crypted") && [:len $hpMount] > 0 && $hpFree > $hpBest) do={
                    :set hpBest $hpFree
                    :set hpPrefix ($hpMount . "/")
                }
            }
            # With a flash disk the bare Files root is volatile. Otherwise use Files directly.
            :if ($hpPrefix = "") do={
                :set hpBest [/system/resource/get free-hdd-space]
                :if ([:len [/file/find where name="flash" and type="disk"]] > 0) do={ :set hpPrefix "flash/" }
            }
            :if ($hpBest < $hpMinFree) do={ :error "Not enough free space for the container. Attach a larger writable disk." }`;
}

function freshStorage() {
  return `${selectStorage(256)}
            :set hpRoot ($hpPrefix . "hp-ts-root")
            :set hpState ($hpPrefix . "hp-ts-state")
            :put ("Container: " . $hpRoot . " | State: " . $hpState)
            :if ([:len [/interface/find where name="hp-veth"]] > 0) do={ :error "hp-veth already exists" }
            :if ([:len [/container/envs/find where list="hp-ts"]] > 0) do={ :error "hp-ts environment already exists" }
            :if ([:len [/container/mounts/find where list="hp-ts"]] > 0) do={ :error "hp-ts mount already exists" }
            :if ([:len [/file/find where name=$hpState or name=$hpRoot]] > 0) do={ :error "Existing hp-ts data on disk" }
            :foreach hpAddr in=[/ip/address/find] do={
                :local hpAddrStr [/ip/address/get $hpAddr address]
                :local hpNet ([/ip/address/get $hpAddr network] . [:pick $hpAddrStr [:find $hpAddrStr "/"] [:len $hpAddrStr]])
                :if (172.31.255.1 in $hpNet || 172.31.255.2 in $hpNet) do={ :error "172.31.255.0/30 overlaps an existing address" }
            }`;
}

function clientPlatform() {
  return `    :local hpCPU [/system/resource/get architecture-name]
    :local hpArch ""
    :local hpID ""
${clients.map(([cpu, arch, id]) => `    :if ($hpCPU = "${cpu}") do={ :set hpArch "${arch}"; :set hpID "${id}" }`).join("\n")}
    :if ($hpID = "") do={ :error ("Unsupported CPU: " . $hpCPU) }`;
}

// An offline archive takes priority. Never change the global registry or send
// existing credentials to another host. A mirror must serve the same image.
function clientSource(usePublicImage: boolean) {
  const image = usePublicImage ? publicImage : privateImage;
  const registry = image.split("/")[0];
  const registryCheck = usePublicImage
    ? '($hpRegistry != "" && $hpRegistry != "https://registry-1.docker.io" && $hpRegistry != "https://docker.io")'
    : `($hpRegistry != "https://${registry}")`;
  return `        # Image: ${image}
        :local hpArchive ("tailscale-" . $hpArch . ".tar")
        :local hpOffline ([:len [/file/find where name=$hpArchive]] > 0)
        :if (!$hpOffline) do={
            :local hpRegistry [:tostr [/container/config/get registry-url]]
            :if ${registryCheck} do={ :error ("Expected ${registry}. Upload " . $hpArchive . " to Files for offline installation.") }
        }`;
}

function installClient() {
  const common = `name=$hpName hostname=mikrotik interface=hp-veth root-dir=$hpRoot logging=no start-on-boot=no`;
  return `        :if ($hpOffline) do={
            /container/add ${common} file=$hpArchive
        } else={
            /container/add ${common} remote-image="${repository}" check-certificate=yes
        }
        :local hpWait 0
        :while ([:len [/container/find where name=$hpName and stopped]] = 0) do={
            :if ($hpWait >= 300) do={ :error "Image not ready. Check /container/print and registry credentials." }
            :delay 2s
            :set hpWait ($hpWait + 1)
        }
        :set hpClient [/container/find where name=$hpName]
        :if ([/container/get $hpClient image-id] != $hpID || [/container/get $hpClient default-cmd] != "/usr/local/bin/containerboot") do={ :error "Unexpected Tailscale image or startup command. Credentials were not attached." }`;
}

function checkLogin() {
  return `    :local hpOnline false
    :local hpTries 0
    :while (!$hpOnline && $hpTries < 30) do={
        :delay 2s
        :set hpTries ($hpTries + 1)
        :if ([:len [/container/find where name="hp-tailscale" and stopped]] > 0) do={ :error "Tailscale exited. Check /container/print detail before retrying." }
        :onerror hpErr in={
            :local hpStatus [:deserialize from=json value=[/container/shell $hpClient cmd="tailscale status --json --peers=false" as-value]]
            :if (($hpStatus->"BackendState") = "Running" && ($hpStatus->"Self"->"Online") = true) do={
                :set hpOnline true
                :put ("Headscale online: " . ($hpStatus->"TailscaleIPs"->0))
            }
        } do={ :put "Waiting for tailscaled..." }
    }
    :if (!$hpOnline) do={ :error "Login not confirmed. Check the key, server URL, DNS and tailscale status." }
    :put "Verify mikrotik in Headplane and delete the RSC file."`;
}
