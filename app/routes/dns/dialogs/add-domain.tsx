import { Plus } from "lucide-react";

import ActionDialog from "~/components/action-dialog";
import Button from "~/components/button";
import Input from "~/components/input";
import { useTranslation } from "~/utils/i18n";

export default function AddDomain() {
  const { t } = useTranslation();
  return (
    <ActionDialog
      description={t(
        "Devices try this suffix when resolving a short name.",
        "解析短名称时，设备会尝试此后缀。",
      )}
      intent="add_domain"
      submitLabel={t("Add domain", "添加域名")}
      title={t("Add search domain", "添加搜索域")}
      trigger={
        <Button>
          <Plus className="size-3.5" />
          {t("Add domain", "添加域名")}
        </Button>
      }
    >
      <Input label={t("Domain", "域名")} name="domain" placeholder="corp.example.com" required />
    </ActionDialog>
  );
}
