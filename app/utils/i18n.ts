import { createContext, useContext } from "react";

export type Locale = "en" | "zh-CN";
export const LocaleContext = createContext<Locale>("en");

export function requestLocale(request: Request): Locale {
  const cookie = request.headers.get("cookie")?.match(/(?:^|;\s*)hp_language=(en|zh-CN)(?:;|$)/);
  if (cookie) return cookie[1] === "en" ? "en" : "zh-CN";
  const languages = (request.headers.get("accept-language") ?? "")
    .toLowerCase()
    .split(",")
    .map((entry) => {
      const [tag, weight] = entry.trim().split(/;\s*q=/);
      return { tag: tag.split("-")[0], weight: Number(weight ?? 1) };
    })
    .filter(({ tag, weight }) => weight > 0 && (tag === "zh" || tag === "en"));
  return languages.sort((a, b) => b.weight - a.weight)[0]?.tag === "zh" ? "zh-CN" : "en";
}

function english<T>(en: T, _zh: T): T {
  return en;
}
function chinese<T>(_en: T, zh: T): T {
  return zh;
}
export function useTranslation() {
  const locale = useContext(LocaleContext);
  return { locale, t: locale === "zh-CN" ? chinese : english };
}
