import ActionDialog from "~/components/action-dialog";
import type { Machine } from "~/types";
import { useTranslation } from "~/utils/i18n";

interface ExpireProps {
  machine: Machine;
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
}

export default function Expire({ machine, isOpen, setIsOpen }: ExpireProps) {
  const { t } = useTranslation();
  return (
    <ActionDialog
      description={t(
        "The machine disconnects from your tailnet until someone signs in on it again.",
        "此设备将断开连接，直到有人重新登录。",
      )}
      fields={{ node_id: machine.id }}
      intent="expire"
      isDestructive
      onOpenChange={setIsOpen}
      open={isOpen}
      submitLabel={t("Expire", "设为过期")}
      title={t(`Expire ${machine.givenName}?`, `将 ${machine.givenName} 设为过期？`)}
    />
  );
}
