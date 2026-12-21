import {
  relayArguments,
  relayRegistry,
  relayRepository,
  validHostname,
  validProxyPort,
  validRegion,
  validRelayPorts,
  validRelayServer,
  type RelayOptions,
} from "./mikrotik-deployment";

type LinuxRelayOptions = Pick<
  RelayOptions,
  "hostname" | "region" | "port" | "stunPort" | "protocol" | "proxyPort"
> & { server: string };

export const linuxRegistry = new URL(relayRegistry).host;
export const linuxImage = linuxRegistry + "/" + relayRepository;

export function validLinuxOrigin(origin: string, port: string) {
  return validProxyPort(origin) && origin !== port;
}

export function buildLinuxScript({
  server,
  hostname,
  region,
  port = "443",
  stunPort = "3478",
  protocol = "https",
  proxyPort = "8080",
}: LinuxRelayOptions) {
  const http = protocol === "http";
  if (
    (!http && protocol !== "https") ||
    (http && !validLinuxOrigin(proxyPort, port)) ||
    !validRelayServer(server) ||
    !validHostname(hostname, server) ||
    !validRegion(region) ||
    !validRelayPorts(port, stunPort)
  )
    throw new Error("Invalid Linux DERP parameters");

  const automatic = !http && port === "443";
  const ports = [
    http ? "127.0.0.1:" + proxyPort + ":8080" : port + ":443",
    stunPort + ":3478/udp",
    ...(automatic ? ["80:80"] : []),
  ];
  // All interpolated arguments are validated above, including the HTTPS URL path.
  const args = relayArguments(server, hostname, protocol, port);
  const certCheck =
    !http && !automatic
      ? `
for ext in crt key; do
  file="$state/certs/${hostname}.$ext"
  if [[ ! -s "$file" ]]; then
    echo "Missing certificate or key at $file" >&2
    exit 1
  fi
done
`
      : "";
  return `#!/usr/bin/env bash
set -euo pipefail
umask 077

# Headplane Linux DERP ${region} - ${hostname} (public HTTPS ${port}, STUN UDP ${stunPort})
${http ? "# Terminate TLS on the host and forward HTTP/1.1 Upgrade to 127.0.0.1:" + proxyPort : automatic ? "# Allow TCP 80 and 443 for automatic certificates." : "# Install the full certificate chain and private key before starting."}
name='headplane-derper-${region}'
state='/var/lib/headplane-derp/${region}'
image='${linuxImage}'

docker info >/dev/null
if docker container inspect "$name" >/dev/null 2>&1; then
  echo "Container $name already exists. Inspect it before reinstalling." >&2
  exit 1
fi
mkdir -p "$state/certs"
${certCheck}
docker run --detach --name "$name" --restart unless-stopped \\
${ports.map((value) => "  --publish '" + value + "' \\").join("\n")}
  --volume "$state:/data" \\
  "$image" \\
${args.map((value) => "  '" + value + "'").join(" \\\n")}

if [[ $(docker inspect --format '{{.State.Status}}' "$name") != running ]]; then
  docker logs --tail 30 "$name" >&2
  exit 1
fi
echo "Check docker logs $name, then run public HTTPS and STUN checks in Headplane before publishing."
`;
}
