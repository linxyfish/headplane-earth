import * as v from "valibot";

const ip = v.pipe(v.string(), v.ip());

function validPort(port: string) {
  return /^[1-9][0-9]{0,4}$/.test(port) && Number(port) <= 65535;
}

function validEndpoint(value: string) {
  const match = /^(?:([0-9.]+)|\[([0-9a-fA-F:.]+)\]):([0-9]+)$/.exec(value);
  if (!match || !validPort(match[3])) return false;
  const address = match[1] ?? match[2];
  return Boolean(match[1] || address.includes(":")) && v.is(ip, address);
}

// Only literal addresses and decimal ports can reach the remote shell.
// Quote the list so bracketed IPv6 addresses can't trigger shell globbing.
export function relayPlan(enabled: boolean, port: string, endpoints: string) {
  if (!enabled) {
    return {
      command: "tailscale set --relay-server-port= --relay-server-static-endpoints=",
    } as const;
  }
  if (!validPort(port)) return { error: "port" } as const;
  const values = endpoints.trim() ? endpoints.split(",").map((item) => item.trim()) : [];
  if (values.length > 16 || !values.every(validEndpoint)) return { error: "endpoints" } as const;
  return {
    command:
      "tailscale set --relay-server-port=" +
      port +
      " --relay-server-static-endpoints='" +
      values.join(",") +
      "'",
  } as const;
}

export type DirectUdpAction = "disable" | "enable" | "status";

export const DIRECT_UDP_DROPIN =
  "/etc/systemd/system/tailscaled.service.d/headplane-no-direct-udp.conf";

const RUNTIME_DISABLED = "Runtime: TS_DEBUG_NEVER_DIRECT_UDP=true (direct UDP disabled)";
const RUNTIME_ALLOWED = "Runtime: default (direct UDP allowed)";

// The drop-in may be stale or overridden. Only trust the final runtime result.
export function directUdpDisabled(
  action: DirectUdpAction,
  code: number | undefined,
  output: string,
) {
  if (code !== 0) return undefined;
  if (action !== "status") return action === "disable";
  // Browser SSH's termWriter emits LF followed by CR for each newline.
  const result = output.trimEnd().split(/[\r\n]+/).at(-1);
  if (result === RUNTIME_DISABLED) return true;
  if (result === RUNTIME_ALLOWED) return false;
  return undefined;
}

const RESTART_TAILSCALED = [
  "if command -v systemd-run >/dev/null 2>&1; then",
  '  systemd-run --no-block --collect sh -c "sleep 1; exec systemctl restart tailscaled" >/dev/null',
  "else",
  '  nohup sh -c "sleep 1; systemctl restart --no-block tailscaled" </dev/null >/dev/null 2>&1 &',
  "fi",
].join("\n");

// Static shell scripts only: no user input is interpolated into the command.
export function directUdpPlan(action: DirectUdpAction) {
  if (action === "status") {
    return {
      command: [
        "sh -u -c '",
        `f="${DIRECT_UDP_DROPIN}"`,
        'if [ -f "$f" ]; then',
        '  echo "Drop-in: present ($f)"',
        '  cat "$f"',
        "  echo",
        "else",
        '  echo "Drop-in: not configured"',
        "fi",
        "pid=$(systemctl show -p MainPID --value tailscaled.service 2>/dev/null || true)",
        'if [ -n "$pid" ] && [ "$pid" != "0" ] && [ -r "/proc/$pid/environ" ]; then',
        '  grep -zEx "TS_DEBUG_NEVER_DIRECT_UDP=(1|t|T|true|True|TRUE)" "/proc/$pid/environ" >/dev/null',
        "  case $? in",
        `    0) echo "${RUNTIME_DISABLED}"; exit 0 ;;`,
        `    1) echo "${RUNTIME_ALLOWED}"; exit 0 ;;`,
        "  esac",
        "fi",
        'echo "Runtime: unavailable (connect as root to inspect tailscaled)"',
        "'",
      ].join("\n"),
    } as const;
  }

  const guards = [
    '[ "$(id -u)" -eq 0 ] || { echo "Root privileges required (connect as root)." >&2; exit 1; }',
    'command -v systemctl >/dev/null 2>&1 || { echo "systemctl not found; systemd is required." >&2; exit 1; }',
    'systemctl cat tailscaled.service >/dev/null 2>&1 || { echo "tailscaled.service not found." >&2; exit 1; }',
  ];

  if (action === "disable") {
    return {
      command: [
        "sh -eu -c '",
        ...guards,
        "mkdir -p /etc/systemd/system/tailscaled.service.d",
        `printf "[Service]\\nEnvironment=\\"TS_DEBUG_NEVER_DIRECT_UDP=true\\"\\n" > "${DIRECT_UDP_DROPIN}"`,
        "systemctl daemon-reload",
        `echo "Wrote ${DIRECT_UDP_DROPIN}"`,
        'echo "Scheduling tailscaled restart in 1s..."',
        RESTART_TAILSCALED,
        "'",
      ].join("\n"),
    } as const;
  }

  return {
    command: [
      "sh -eu -c '",
      ...guards,
      `rm -f "${DIRECT_UDP_DROPIN}"`,
      "rmdir /etc/systemd/system/tailscaled.service.d 2>/dev/null || true",
      "systemctl daemon-reload",
      `echo "Removed ${DIRECT_UDP_DROPIN}"`,
      'echo "Scheduling tailscaled restart in 1s..."',
      RESTART_TAILSCALED,
      "'",
    ].join("\n"),
  } as const;
}
