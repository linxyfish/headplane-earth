import ActionDialog from "~/components/action-dialog";
import { useTranslation } from "~/utils/i18n";

interface TransferOwnershipProps {
  targetHeadplaneUserId: string;
  targetDisplayName: string;
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
}

export default function TransferOwnership({
  targetHeadplaneUserId,
  targetDisplayName,
  isOpen,
  setIsOpen,
}: TransferOwnershipProps) {
  const { t } = useTranslation();
  return (
    <ActionDialog
      description={t(
        `${targetDisplayName} becomes the owner of this Headplane instance and you become an Admin. Only the new owner can transfer it back.`,
        `转移后，${targetDisplayName} 将成为此 Headplane 实例的所有者，你的角色将变为管理员。只有新所有者可以将所有权转回给你。`,
      )}
      fields={{ headplane_user_id: targetHeadplaneUserId }}
      intent="transfer"
      isDestructive
      onOpenChange={setIsOpen}
      open={isOpen}
      submitLabel={t("Transfer ownership", "转移所有权")}
      title={t(
        `Transfer ownership to ${targetDisplayName}?`,
        `确定将所有权转移给 ${targetDisplayName}？`,
      )}
    />
  );
}
