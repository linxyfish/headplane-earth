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
