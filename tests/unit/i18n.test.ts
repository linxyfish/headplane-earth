import { expect, test } from "vitest";

import { requestLocale } from "~/utils/i18n";

test("explicit language overrides browser preferences and unrelated cookies are ignored", () => {
  const locale = (cookie: string, accept = "zh-Hans-CN, en;q=0.5") =>
    requestLocale(
      new Request("https://example.com", { headers: { cookie, "accept-language": accept } }),
    );
  expect(locale("other_hp_language=en")).toBe("zh-CN");
  expect(locale("other=x; hp_language=en")).toBe("en");
  expect(locale("hp_language=zh-CN", "en")).toBe("zh-CN");
  expect(locale("hp_language=unknown", "zh;q=0.5,en;q=0.9")).toBe("en");
  expect(locale("", "zh;q=0")).toBe("en");
});
