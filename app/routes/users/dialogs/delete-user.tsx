import ActionDialog from "~/components/action-dialog";
import Callout from "~/components/callout";
import type { Machine, User } from "~/types";
import { useTranslation } from "~/utils/i18n";

interface DeleteProps {
  user: User;
  machines: Machine[];
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
}

export default function DeleteUser({ user, machines, isOpen, setIsOpen }: DeleteProps) {
  const { t } = useTranslation();
  const hasMachines = machines.length > 0;

  return (
    <ActionDialog
      description={
        user.provider === "oidc"
          ? t(
              "Deleted users can't be recovered. They sign in through your OIDC provider, so signing in again recreates them.",
              "用户删除后无法恢复。再次通过 OIDC 登录时会重新创建账号。",
            )
          : t("Deleted users can't be recovered.", "用户删除后无法恢复。")
      }
      fields={{ headscale_user_id: user.id }}
      intent="delete"
      isDestructive
      isDisabled={hasMachines}
      onOpenChange={setIsOpen}
      open={isOpen}
      submitLabel={t("Delete", "删除")}
      title={t(
        `Delete ${user.name || user.displayName}?`,
        `确定删除用户 ${user.name || user.displayName}？`,
      )}
    >
      {hasMachines && (
        <Callout variant="warning">
          {t(
            "This user still owns machines. Remove them or change their owner first.",
            "此用户仍有设备，请先移除设备或更改所有者。",
          )}
        </Callout>
      )}
    </ActionDialog>
  );
}
