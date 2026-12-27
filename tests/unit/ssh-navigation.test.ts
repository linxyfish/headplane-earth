import { expect, test } from "vitest";

import { shouldRevalidate } from "~/routes/ssh/page";

function revalidate(from: string, to: string) {
  const currentUrl = new URL(from, "https://example.test");
  const nextUrl = new URL(to, currentUrl);
  return shouldRevalidate({
    currentUrl,
    nextUrl,
    currentParams: {},
    nextParams: {},
    defaultShouldRevalidate: true,
  });
}

test("opening an SSH session reloads credentials without reissuing them on background refresh", () => {
  for (const [prompt, session] of [
    ["/ssh/db", "/ssh/db?user=root"],
    ["/ssh/db", "/ssh/db?user=root&jump=2&jumpUser=admin"],
    ["/ssh/db?configure=direct", "/ssh/db?configure=direct&user=root"],
    ["/ssh/db?configure=relay", "/ssh/db?configure=relay&user=ubuntu"],
  ]) {
    expect(revalidate(prompt, session)).toBe(true);
    expect(revalidate(session, session)).toBe(false);
    expect(revalidate(session, prompt)).toBe(true);
  }
  expect(revalidate("/ssh/db?user=root", "/ssh/web?user=root")).toBe(true);
});
