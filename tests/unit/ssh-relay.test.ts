import { expect, test } from "vitest";

import { relayPlan } from "~/routes/ssh/relay";

test("relay plans preserve different NAT ports and bracketed IPv6", () => {
  expect(relayPlan(true, "40000", "192.0.2.1:443, [2001:db8::1]:40000")).toEqual({
    command:
      "tailscale set --relay-server-port=40000 --relay-server-static-endpoints='192.0.2.1:443,[2001:db8::1]:40000'",
  });
  expect(relayPlan(false, "40000", "192.0.2.1:443")).toEqual({
    command: "tailscale set --relay-server-port= --relay-server-static-endpoints=",
  });
});

test.each(["", "0", "65536", "08", "1e3", "80 --ssh", "80\nexit"])(
  "rejects invalid port %j",
  (port) => {
    expect(relayPlan(true, port, "")).toEqual({ error: "port" });
  },
);

test.each([
  "example.org:80",
  "[192.0.2.1]:80",
  "2001:db8::1:42",
  "192.0.2.1:65536",
  "192.0.2.1:80,",
  "192.0.2.1:80; id",
  "$(id):80",
  "[::1]:80\n--ssh",
])("rejects invalid endpoint %j", (endpoint) => {
  expect(relayPlan(true, "40000", endpoint)).toEqual({ error: "endpoints" });
});
