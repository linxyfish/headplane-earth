import { expect, test, vi } from "vitest";

import { planProbes, startProbeTimer } from "~/server/headscale/auto-probe";

const devices = Array.from({ length: 15 }, (_, i) => ({
  id: String(i + 1),
  nodeKey: `nodekey:${String(i + 1).padStart(64, "0")}`,
  online: true,
  expiry: null,
}));

test.each([2, 3, 4, 5, 14, 15])(
  "cover each pair once per sweep with %i devices and reverse the next sweep",
  (n) => {
    const nodes = devices.slice(0, n);
    const pairs = new Set<string>();
    let cursor = 0;
    do {
      const batch = planProbes(nodes, cursor);
      expect(batch.pairs.length).toBeLessThanOrEqual(4);
      expect(new Set(batch.pairs.map(([a]) => a.id)).size).toBe(batch.pairs.length);
      for (const [a, b] of batch.pairs) {
        expect(a.id).not.toBe(b.id);
        const key = [a.id, b.id].sort().join("/");
        expect(pairs.has(key)).toBe(false);
        pairs.add(key);
      }
      cursor = batch.next;
    } while (cursor > 0);
    expect(pairs.size).toBe((n * (n - 1)) / 2);
    expect(planProbes(nodes, 0, true).pairs).toEqual(
      planProbes(nodes, 0).pairs.map(([a, b]) => [b, a]),
    );
  },
);

test("a smaller live set resumes after the cursor, excluding offline and expired devices", () => {
  const nodes = [
    ...devices.slice(0, 2),
    { ...devices[2], online: false },
    { ...devices[3], expiry: "2020-01-01T00:00:00Z" },
  ];
  expect(planProbes(nodes, 50).pairs).toEqual([[devices[0], devices[1]]]);
  expect(planProbes(nodes.slice(1), 0).pairs).toEqual([]);
});

test("probe immediately, skip overlapping rounds and cancel the next tick at shutdown", async () => {
  vi.useFakeTimers();
  try {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let starts = 0;
    const stop = startProbeTimer(async () => {
      starts++;
      await gate;
    });
    expect(starts).toBe(1);
    await vi.advanceTimersByTimeAsync(30000);
    expect(starts).toBe(1);
    release();
    await vi.advanceTimersByTimeAsync(30000);
    expect(starts).toBe(2);
    stop();
    await vi.advanceTimersByTimeAsync(60000);
    expect(starts).toBe(2);
  } finally {
    vi.useRealTimers();
  }
});
