import { expect, test } from "vitest";

import {
  readDerpPolicy,
  changeDerpPolicy,
  DerpPolicyError,
  validDerpHost,
} from "~/utils/derp-policy";

const server = "https://control.example.com";
const read = (text: string) => readDerpPolicy(text, server);
const input = {
  region: "900",
  hostname: "relay.example.com",
  port: 8443,
  stunPort: 3478,
  canPort80: false,
};
const node = '{"Name":"x","RegionID":900,"HostName":"first.example.com",/* keep */"Extra":"keep"}';
const entry = '"900":{"RegionID":900,"Latitude":42,"Nodes":[' + node + "]}";
const wrap = (items: string) => '{"derpMap":{"Regions":{' + items + '}},// ACL\n"acls":[],}';

test("edits leave node extensions, unrelated ACLs and comments intact", () => {
  const raw = wrap(entry + ', // adjacent\n"1":null,');
  const updated = changeDerpPolicy(read(raw), { ...input, intent: "update" }, []);
  expect(updated).toContain('/* keep */"Extra":"keep"');
  expect(updated).toContain('"Latitude":42');
  expect(read(updated).regions[0]).toMatchObject({ hostname: input.hostname, port: 8443 });
  expect(changeDerpPolicy(read(updated), { ...input, intent: "remove" }, [])).toBe(
    wrap(' // adjacent\n"1":null,'),
  );
  for (const items of [entry + ",", '"1":null,/* before */' + entry, entry]) {
    const result = changeDerpPolicy(read(wrap(items)), { ...input, intent: "remove" }, []);
    expect(read(result).regions.some((r) => r.id === 900)).toBe(false);
    if (items.includes("before")) expect(result).toContain("/* before */");
  }
});

test("refuses ambiguous keys, hidden regions, multiple nodes and reserved hosts", () => {
  for (const raw of [
    "",
    "[]",
    '{"derpMap":{},"DERPMAP":{}}',
    wrap(entry + "," + entry),
    wrap(entry.replace("Extra", "IPv4")),
    wrap(entry.replace("Extra", "CertName")),
    wrap('"0900":null'),
    wrap('"900":null'),
    wrap(entry.replace(node, node + "," + node)),
  ]) {
    expect(() => changeDerpPolicy(read(raw), { ...input, intent: "create" }, [])).toThrow(
      DerpPolicyError,
    );
    expect(() => changeDerpPolicy(read(raw), { ...input, intent: "remove" }, [])).toThrow(
      DerpPolicyError,
    );
  }
  for (const host of ["tailscale.com", "a.b.tailscale.com", "control.example.com", "bad.host:80"])
    expect(validDerpHost(host, server)).toBe(false);
});
