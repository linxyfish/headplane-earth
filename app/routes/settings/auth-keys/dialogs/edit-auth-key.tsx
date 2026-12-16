import { useState } from "react";

import ActionDialog from "~/components/action-dialog";
import Button from "~/components/button";
import Input from "~/components/input";
import NumberInput from "~/components/number-input";
import Select from "~/components/select";
import type { PreAuthKey } from "~/types";
import { useTranslation } from "~/utils/i18n";

import { AuthKeySwitches, AuthKeyTags } from "./auth-key-fields";

interface Props {
  authKey: PreAuthKey;
  selfServiceOnly: boolean;
}

export default function EditAuthKey({ authKey, selfServiceOnly }: Props) {
  const { t } = useTranslation();
  return (
    <ActionDialog
      title={t("Edit auth key #", "编辑认证密钥 #") + authKey.id}
      description={t(
        "The key stays the same. Changes apply to new registrations. Anyone with this key can use its new permissions.",
        "密钥值保持不变。修改只影响后续注册，持有此密钥的人都能使用新权限。",
      )}
      intent="update"
      submitLabel={t("Save changes", "保存修改")}
      trigger={
        <Button size="sm" variant="ghost">
          {t("Edit", "编辑")}
        </Button>
      }
    >
      <EditFields authKey={authKey} selfServiceOnly={selfServiceOnly} />
    </ActionDialog>
  );
}

function EditFields({ authKey, selfServiceOnly }: Props) {
  const { t, locale } = useTranslation();
  // Keep the version that populated the form even if a loader refreshes underneath it.
  const [original] = useState(authKey);
  const [mode, setMode] = useState("keep");
  const expiry = original.expiration
    ? new Date(original.expiration).toLocaleString(locale)
    : t("Never", "永不过期");
  return (
    <>
      <input name="key_id" type="hidden" value={original.id} />
      <input name="user_id" type="hidden" value={original.user?.id ?? ""} />
      <input name="edit_version" type="hidden" value={original.editVersion} />
      <Input
        label={t("Description", "备注")}
        name="description"
        defaultValue={original.description ?? ""}
        maxLength={255}
        placeholder={t("e.g. Office router", "例如，办公室路由器")}
      />
      <Select
        label={t("Expiration", "到期时间")}
        name="expiry_mode"
        items={[
          { value: "keep", label: t("Keep current · ", "保持不变 · ") + expiry },
          { value: "days", label: t("Set lifetime from now", "从现在起重新计时") },
          ...(!selfServiceOnly && original.expiration
            ? [{ value: "never", label: t("Never expire", "永不过期") }]
            : []),
        ]}
        value={mode}
        onValueChange={(value) => setMode(value ?? "keep")}
        required
      />
      {mode === "days" && (
        <NumberInput
          name="expiry"
          label={t("Expires after (days)", "有效期（天）")}
          defaultValue={90}
          min={1}
          max={365_000}
          required
        />
      )}
      {!selfServiceOnly && <AuthKeyTags initial={original.aclTags} isTagOnly={!original.user} />}
      <AuthKeySwitches authKey={original} />
    </>
  );
}
