import ActionDialog from "~/components/action-dialog";
import Button from "~/components/button";
import Input from "~/components/input";
import { useTranslation } from "~/utils/i18n";

interface Props {
  name: string;
  isDisabled: boolean;
}

export default function RenameTailnet({ name, isDisabled }: Props) {
  const { t } = useTranslation();
  return (
    <ActionDialog
      description={t(
        "Devices may misbehave until they pick up the new name.",
        "设备收到新名称前可能出现异常。",
      )}
      intent="rename_tailnet"
      submitLabel={t("Rename", "重命名")}
      title={t("Rename tailnet", "重命名网络")}
      trigger={
        <Button disabled={isDisabled} size="sm">
          {t("Rename", "重命名")}
        </Button>
      }
    >
      <Input
        defaultValue={name}
        label={t("Tailnet name", "网络名称")}
        name="name"
        placeholder="ts.net"
        required
      />
    </ActionDialog>
  );
}
