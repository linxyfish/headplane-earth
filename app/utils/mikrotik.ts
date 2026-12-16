export const privateImage = "docker-hk.aab.icu/headscale:latest";
export const publicImage = "registry-1.docker.io/tailscale/tailscale:v1.104.1";

export interface MikroTikOptions {
  key: string;
  server: string;
  usePublicImage: boolean;
}

// Only emit single, literal arguments. RouterOS expands $ inside double quotes,
// then containerboot splits TS_EXTRA_ARGS into command-line arguments.
export function validServer(server: string) {
  if (!/^https?:\/\/[a-zA-Z0-9.:[\]_-]+(?:\/[a-zA-Z0-9._~%/-]*)?$/.test(server)) return false;
  return URL.canParse(server);
}

export function buildMikroTikScript({ key, server, usePublicImage }: MikroTikOptions) {
  if (!validServer(server) || !/^[a-zA-Z0-9_-]+$/.test(key)) {
    throw new Error("Invalid MikroTik registration parameters");
  }

  // RouterOS uses a global registry and credentials, even for unrelated containers.
  // Refuse to pull from a different host or send existing credentials elsewhere.
  const image = usePublicImage ? publicImage : privateImage;
  const [registry, ...path] = image.split("/");
  const registryCheck = usePublicImage
    ? '($hpRegistry != "" && $hpRegistry != "https://registry-1.docker.io" && $hpRegistry != "https://docker.io")'
    : '($hpRegistry != "https://' + registry + '")';

  return `# Headplane - RouterOS 7.24+ - contains a secret. Delete after import.
# Image: ${image}
{
    :local hpRegistry [:tostr [/container/config/get registry-url]]
    :if ${registryCheck} do={ :error "Check /container/config registry-url and credentials for ${registry}" }
    # Read the actual mount point, which may differ from the disk slot or label.
    :local hpPrefix ""
    :local hpBest 0
    :local hpMinFree (${usePublicImage ? 128 : 384} * 1024 * 1024)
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
    :if ($hpBest < $hpMinFree) do={ :error "Not enough free space for the container. Attach a larger writable disk." }
    :local hpRoot ($hpPrefix . "hp-ts-root")
    :local hpState ($hpPrefix . "hp-ts-state")
    :put ("Container: " . $hpRoot . " | State: " . $hpState)
    :if ([:len [/container/find where name="hp-tailscale"]] > 0) do={ :error "hp-tailscale already exists" }
    :if ([:len [/interface/find where name="hp-veth"]] > 0) do={ :error "hp-veth already exists" }
    :if ([:len [/container/envs/find where list="hp-ts"]] > 0) do={ :error "hp-ts environment already exists" }
    :if ([:len [/container/mounts/find where list="hp-ts"]] > 0) do={ :error "hp-ts mount already exists" }
    :if ([:len [/file/find where name=$hpState or name=$hpRoot]] > 0) do={ :error "Existing hp-ts data on disk" }
    :foreach hpAddr in=[/ip/address/find] do={
        :local hpAddrStr [/ip/address/get $hpAddr address]
        :local hpNet ([/ip/address/get $hpAddr network] . [:pick $hpAddrStr [:find $hpAddrStr "/"] [:len $hpAddrStr]])
        :if (172.31.255.1 in $hpNet || 172.31.255.2 in $hpNet) do={ :error "172.31.255.0/30 overlaps an existing address" }
    }
    /interface/veth/add name=hp-veth address=172.31.255.2/30 gateway=172.31.255.1
    /ip/address/add address=172.31.255.1/30 interface=hp-veth comment="hp-tailscale"
    /ip/firewall/nat/add chain=srcnat src-address=172.31.255.2/32 action=masquerade comment="hp-tailscale"
    /container/mounts/add list=hp-ts src=$hpState dst=/var/lib/tailscale
    /container/envs/add list=hp-ts key=TS_USERSPACE value="true"
    /container/envs/add list=hp-ts key=TS_STATE_DIR value="/var/lib/tailscale"
    /container/envs/add list=hp-ts key=TS_AUTH_ONCE value="true"
    /container/envs/add list=hp-ts key=TS_EXTRA_ARGS value="--login-server=${server}"
    /container/add name=hp-tailscale hostname=mikrotik remote-image="${path.join("/")}" check-certificate=yes interface=hp-veth root-dir=$hpRoot envlists=hp-ts mountlists=hp-ts entrypoint="/usr/local/bin/containerboot" logging=no
    :local hpWait 0
    :while ([:len [/container/find where name="hp-tailscale" and stopped]] = 0) do={
        :if ($hpWait >= 300) do={ :error "Image not ready. Check /container/print and registry credentials" }
        :delay 2s
        :set hpWait ($hpWait + 1)
    }
    /container/envs/add list=hp-ts key=TS_AUTHKEY value="${key}"
    /container/set hp-tailscale start-on-boot=yes
    /container/start hp-tailscale
    :put "Startup requested. Verify the new device in Headplane, then delete the RSC file."
}
`.replaceAll("\n", "\r\n");
}
