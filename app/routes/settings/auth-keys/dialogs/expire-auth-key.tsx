import ActionDialog from "~/components/action-dialog";
import { RemoveButton } from "~/components/section";
import type { PreAuthKey } from "~/types";
import { useTranslation } from "~/utils/i18n";

interface ExpireAuthKeyProps {
  authKey: PreAuthKey;
}

export default function ExpireAuthKey({ authKey }: ExpireAuthKeyProps) {
  const { t } = useTranslation();
  return (
    <ActionDialog
      description={t(
        "The key stops working for new devices right away.",
        "此密钥将立即停止接受新设备。",
      )}
      fields={{ key_id: authKey.id, user_id: authKey.user?.id ?? "" }}
      intent="expire"
      isDestructive
      submitLabel={t("Expire key", "设为过期")}
      title={t("Expire this auth key?", "确定将此认证密钥设为过期？")}
      trigger={<RemoveButton>{t("Expire", "设为过期")}</RemoveButton>}
    />
  );
}
