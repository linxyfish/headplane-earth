import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createAgentRecovery } from "~/server/agent-recovery";

const offline = { nodeKey: "self", online: false, expiry: null };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function observeFor(seconds: number, recovery: ReturnType<typeof createAgentRecovery>) {
  for (let i = 0; i < seconds; i += 15) {
    expect(recovery.observe(offline, "self")).toBe(false);
    vi.advanceTimersByTime(15_000);
  }
}

test("only a confirmed 90-second outage permits recovery, with five minutes between attempts", () => {
  const recovery = createAgentRecovery();
  observeFor(90, recovery);
  expect(recovery.observe(offline, "self")).toBe(true);
  recovery.restarting();
  observeFor(300, recovery);
  expect(recovery.observe(offline, "self")).toBe(true);
});

test.each([
  ["reconnected", { ...offline, online: true }],
  ["unknown", undefined],
  ["other identity", { ...offline, nodeKey: "other" }],
  ["expired", { ...offline, expiry: "2000-01-01T00:00:00Z" }],
] as const)("%s at the final check cancels the restart and resets the timer", (_, node) => {
  const recovery = createAgentRecovery();
  observeFor(90, recovery);
  expect(recovery.observe(node, "self")).toBe(false);
  observeFor(90, recovery);
  expect(recovery.observe(offline, "self")).toBe(true);
});

test("a missed polling window or a replacement process cannot inherit the outage", () => {
  const recovery = createAgentRecovery();
  observeFor(75, recovery);
  vi.advanceTimersByTime(60_000);
  observeFor(75, recovery);
  recovery.reset();
  observeFor(90, recovery);
  expect(recovery.observe(offline, "self")).toBe(true);
});
