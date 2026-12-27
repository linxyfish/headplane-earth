import { useTranslation } from "~/utils/i18n";
import type { PeerRelayState } from "~/utils/node-info";

import Chip from "../chip";
import Tooltip from "../tooltip";

export interface PeerRelayTagProps {
  state: Exclude<PeerRelayState, "none">;
}

export function PeerRelayTag({ state }: PeerRelayTagProps) {
  const { t } = useTranslation();

  if (state === "active") {
    return (
      <Tooltip
        content={
          <>
            {t(
              "This machine has Peer Relay enabled (--relay-server-port) and is authorized by ACL (tailscale.com/cap/relay).",
              "此设备已开启节点中继（--relay-server-port），且已通过 ACL 策略授权（tailscale.com/cap/relay）。",
            )}
          </>
        }
      >
        <Chip
          text={t("Peer relay", "节点中继")}
          variant="ok"
          className="text-xs text-green-800 dark:text-green-300"
        />
      </Tooltip>
    );
  }

  if (state === "unauthorized") {
    return (
      <Tooltip
        content={
          <>
            {t(
              "This machine has Peer Relay enabled locally, but no ACL grant authorizes tailscale.com/cap/relay for it yet.",
              "此设备本机已开启节点中继端口，但尚未在 ACL 中授予 tailscale.com/cap/relay 权限，其他设备暂时无法使用。",
            )}
          </>
        }
      >
        <Chip text={t("Peer relay · No ACL", "节点中继 · 未授权")} variant="warn" />
      </Tooltip>
    );
  }

  return (
    <Tooltip
      content={
        <>
          {t(
            "ACL authorizes this machine as a Peer Relay target, but --relay-server-port is not enabled on the node yet.",
            "ACL 已授权此设备作为节点中继目标，但设备尚未开启 --relay-server-port。",
          )}
        </>
      }
    >
      <Chip text={t("Peer relay · Off", "节点中继 · 未开启")} variant="neutral" />
    </Tooltip>
  );
}
