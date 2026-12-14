import ActionDialog from "~/components/action-dialog";
import { KEY_EXPIRY_DAYS } from "~/server/headscale/api/resources/nodes";
import type { Machine } from "~/types";
import { useTranslation } from "~/utils/i18n";
import { isNoExpiry } from "~/utils/node-info";

interface KeyExpiryProps {
  machine: Machine;
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
}

export default function KeyExpiry({ machine, isOpen, setIsOpen }: KeyExpiryProps) {
  const { t } = useTranslation();
  const isDisabling = !isNoExpiry(machine.expiry);

  return (
    <ActionDialog
      description={
        isDisabling
          ? t(
              "The machine stays signed in until you expire or remove it.",
              "此设备将保持登录，直到手动设为过期或移除。",
            )
          : t(
              `The machine has to sign in again in ${KEY_EXPIRY_DAYS} days, when its key expires.`,
              `密钥将在 ${KEY_EXPIRY_DAYS} 天后过期，届时设备需要重新登录。`,
            )
      }
      fields={{ node_id: machine.id, disable_expiry: String(isDisabling) }}
      intent="toggle_expiry"
      onOpenChange={setIsOpen}
      open={isOpen}
      submitLabel={
        isDisabling
          ? t("Disable key expiry", "停用密钥过期")
          : t("Enable key expiry", "启用密钥过期")
      }
      title={
        isDisabling
          ? t(
              `Disable key expiry for ${machine.givenName}?`,
              `停用 ${machine.givenName} 的密钥过期？`,
            )
          : t(
              `Enable key expiry for ${machine.givenName}?`,
              `启用 ${machine.givenName} 的密钥过期？`,
            )
      }
    />
  );
}
