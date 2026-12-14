import { useTranslation } from "~/utils/i18n";

import Chip from "../chip";
import Tooltip from "../tooltip";

export function TailscaleSSHTag() {
  const { t } = useTranslation();
  return (
    <Tooltip
      content={t(
        "This machine advertises Tailscale SSH, which allows you to authenticate SSH credentials using your Tailscale account and via the Headplane web UI.",
        "此设备提供 Tailscale SSH，可以通过 Tailscale 账号或 Headplane 网页登录。",
      )}
    >
      <Chip text="SSH" />
    </Tooltip>
  );
}
