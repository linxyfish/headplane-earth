import { useTranslation } from "~/utils/i18n";

import Chip from "../chip";
import Tooltip from "../tooltip";

export interface ExitNodeTagProps {
  isEnabled?: boolean;
}

export function ExitNodeTag({ isEnabled }: ExitNodeTagProps) {
  const { t } = useTranslation();
  return (
    <Tooltip
      content={
        isEnabled ? (
          <>{t("This machine is acting as an exit node.", "此设备已用作出口节点。")}</>
        ) : (
          <>
            {t(
              'This machine is requesting to be used as an exit node. Review it from "Edit route settings" in the machine\'s menu.',
              "此设备申请作为出口节点，请在设备菜单的“编辑路由设置”中审核。",
            )}
          </>
        )
      }
    >
      <Chip text={t("Exit node", "出口节点")} variant={isEnabled ? "neutral" : "warn"} />
    </Tooltip>
  );
}
