import { Languages } from "lucide-react";

import { useTranslation } from "~/utils/i18n";

export default function LanguageSwitch() {
  const { t } = useTranslation();
  const next = t("zh-CN", "en");
  return (
    <button
      type="button"
      lang={next}
      className="focus-ring text-muted hover:bg-hover hover:text-fg inline-flex min-h-10 shrink-0 items-center justify-center gap-1 rounded-md px-2 text-sm"
      onClick={() => {
        document.cookie =
          "hp_language=" +
          next +
          "; Path=/; Max-Age=31536000; SameSite=Lax" +
          (location.protocol === "https:" ? "; Secure" : "");
        location.reload();
      }}
    >
      <Languages className="size-4" />
      {t("中文", "English")}
    </button>
  );
}
