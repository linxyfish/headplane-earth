import { useTranslation } from "~/utils/i18n";

import Chip from "../chip";
import Tooltip from "../tooltip";

export function HeadplaneAgentTag() {
  const { t } = useTranslation();
  return (
    <Tooltip
      content={t(
        "This machine is running the Headplane agent, which allows it to provide host information in the web UI.",
        "此设备正在运行 Headplane Agent，为管理界面提供设备信息。",
      )}
    >
      <Chip text={t("Agent", "Agent")} />
    </Tooltip>
  );
}
