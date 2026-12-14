import ActionDialog from "~/components/action-dialog";
import type { Machine } from "~/types";
import { useTranslation } from "~/utils/i18n";

interface DeleteProps {
  machine: Machine;
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
}

export default function Delete({ machine, isOpen, setIsOpen }: DeleteProps) {
  const { t } = useTranslation();
  return (
    <ActionDialog
      description={t(
        "The machine is removed from your tailnet. To add it back, sign in to your tailnet from the device again.",
        "此设备将从网络中移除。若要重新加入，请在设备上再次登录。",
      )}
      fields={{ node_id: machine.id }}
      intent="delete"
      isDestructive
      onOpenChange={setIsOpen}
      open={isOpen}
      submitLabel={t("Remove", "移除")}
      title={t(`Remove ${machine.givenName}?`, `移除 ${machine.givenName}？`)}
    />
  );
}
