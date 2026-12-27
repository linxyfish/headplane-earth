import { useTranslation } from "~/utils/i18n";

import Chip from "../chip";
import Tooltip from "../tooltip";

export function DirectUdpTag({ updatedAt }: { updatedAt: number }) {
  const { t, locale } = useTranslation();
  const time = new Date(updatedAt).toLocaleString(locale);
  return (
    <Tooltip
      content={t(
        `Direct UDP was disabled at the last SSH update (${time}). Peer Relay and DERP remain available.`,
        `上次通过 SSH 下发或检查时（${time}），此设备已配置禁止 UDP 直连，仍可使用节点中继和 DERP。`,
      )}
    >
      <Chip
        text={t("Direct UDP disabled", "禁止直连")}
        variant="ok"
        className="text-xs text-green-800 dark:text-green-300"
      />
    </Tooltip>
  );
}
