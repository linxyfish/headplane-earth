import { useTranslation } from "~/utils/i18n";
import { formatTimeUntil } from "~/utils/time";

import Chip from "../chip";
import Tooltip from "../tooltip";

export interface ExpiryTagProps {
  variant: "expired" | "expiring" | "no-expiry";
  expiry?: string;
}

const formatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

export function ExpiryTag({ variant, expiry }: ExpiryTagProps) {
  const { t } = useTranslation();
  const date = expiry ? formatter.format(new Date(expiry)) : undefined;

  switch (variant) {
    case "expired":
      return (
        <Tooltip
          content={`This machine's key expired on ${date}. Re-authenticate with Tailscale on the machine to reconnect it.`}
        >
          <Chip text={t("Expired", "已过期")} variant="bad" />
        </Tooltip>
      );

    case "expiring":
      return (
        <Tooltip
          content={`This machine's key expires on ${date}. Re-authenticate with Tailscale on the machine before then to stay connected.`}
        >
          <Chip text={`Key expires ${formatTimeUntil(new Date(expiry!))}`} variant="warn" />
        </Tooltip>
      );

    case "no-expiry":
      return (
        <Tooltip
          content={t(
            "This machine has key expiry disabled and never needs to re-authenticate.",
            "此设备已停用密钥过期功能，无需重新认证。",
          )}
        >
          <Chip text={t("No expiry", "永不过期")} />
        </Tooltip>
      );
  }
}
