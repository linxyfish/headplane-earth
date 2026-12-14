import cn from "~/utils/cn";
import { useTranslation } from "~/utils/i18n";

export interface StatusCircleProps {
  isOnline: boolean;
  isExpired?: boolean;
  className?: string;
}

export default function StatusCircle({ isOnline, isExpired, className }: StatusCircleProps) {
  const { t } = useTranslation();
  const label = isExpired
    ? t("Expired", "已过期")
    : isOnline
      ? t("Online", "在线")
      : t("Offline", "离线");

  return (
    <span
      aria-label={label}
      className={cn(
        "inline-block size-[7px] shrink-0 rounded-full",
        isExpired ? "bg-bad" : isOnline ? "bg-ok" : "bg-faint",
        className,
      )}
      role="img"
    />
  );
}
