import { useTranslation } from "~/utils/i18n";

import Chip from "../chip";
import Tooltip from "../tooltip";

export interface SubnetTagProps {
  isEnabled?: boolean;
  count: number;
}

export function SubnetTag({ isEnabled, count }: SubnetTagProps) {
  const { t } = useTranslation();
  return (
    <Tooltip
      content={
        isEnabled ? (
          <>{t("This machine advertises subnet routes.", "此设备已发布子网路由。")}</>
        ) : (
          <>
            {t(
              'This machine has subnet routes waiting for approval. Review them from "Edit route settings" in the machine\'s menu.',
              "此设备有子网路由待审批。请在设备菜单的“编辑路由设置”中审核。",
            )}
          </>
        )
      }
    >
      <Chip
        text={`${count} ${count === 1 ? "subnet" : "subnets"}`}
        variant={isEnabled ? "neutral" : "warn"}
      />
    </Tooltip>
  );
}
