import ActionDialog from "~/components/action-dialog";
import Callout from "~/components/callout";
import Select from "~/components/select";
import { useTranslation } from "~/utils/i18n";

interface LinkUserProps {
  headplaneUserId: string;
  displayName: string;
  headscaleUsers: { id: string; name: string }[];
  currentLink?: string;
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
}

export default function LinkUser({
  headplaneUserId,
  displayName,
  headscaleUsers,
  currentLink,
  isOpen,
  setIsOpen,
}: LinkUserProps) {
  const { t } = useTranslation();
  const hasChoices = headscaleUsers.length > 0;

  return (
    <ActionDialog
      description={t(
        "The linked Headscale user decides which machines they can manage and enables self-service features.",
        "关联的 Headscale 用户决定了可管理的设备及可用的自助服务。",
      )}
      fields={{ headplane_user_id: headplaneUserId }}
      intent="link"
      isDisabled={!hasChoices}
      onOpenChange={setIsOpen}
      open={isOpen}
      submitLabel={t("Link user", "关联用户")}
      title={t(`Link a Headscale user to ${displayName}`, `为 ${displayName} 关联 Headscale 用户`)}
    >
      {hasChoices ? (
        <Select
          defaultValue={currentLink ?? null}
          items={headscaleUsers.map((user) => ({
            value: user.id,
            label:
              user.id === currentLink
                ? t(`${user.name} (current)`, `${user.name}（当前关联）`)
                : user.name,
          }))}
          label={t("Headscale user", "Headscale 用户")}
          name="headscale_user_id"
          placeholder={t("Select a Headscale user", "选择 Headscale 用户")}
          required
        />
      ) : (
        <Callout>
          {t(
            "Every Headscale user is already linked to another account.",
            "所有 Headscale 用户均已关联其他账号。",
          )}
        </Callout>
      )}
    </ActionDialog>
  );
}
