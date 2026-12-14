import { Plus } from "lucide-react";
import { useState } from "react";

import ActionDialog from "~/components/action-dialog";
import Button from "~/components/button";
import Input from "~/components/input";
import Select from "~/components/select";
import { fieldValidator } from "~/utils/form";
import { useTranslation } from "~/utils/i18n";

import { recordValue } from "../schemas";

const validators = {
  A: fieldValidator(recordValue.A),
  AAAA: fieldValidator(recordValue.AAAA),
};

export default function AddRecord() {
  const { t } = useTranslation();
  const [type, setType] = useState<keyof typeof validators>("A");

  return (
    <ActionDialog
      description={t(
        "Point a domain at an IP address for every device on the tailnet.",
        "将网络中所有设备对该域名的查询指向指定 IP 地址。",
      )}
      intent="add_record"
      submitLabel={t("Add record", "添加记录")}
      title={t("Add DNS record", "添加 DNS 记录")}
      trigger={
        <Button>
          <Plus className="size-3.5" />
          {t("Add record", "添加记录")}
        </Button>
      }
    >
      <Select
        items={[
          { value: "A", label: "A" },
          { value: "AAAA", label: "AAAA" },
        ]}
        label={t("Type", "类型")}
        name="type"
        onValueChange={(value) => {
          if (value === "A" || value === "AAAA") setType(value);
        }}
        required
        value={type}
      />
      <Input label={t("Domain", "域名")} name="name" placeholder="test.example.com" required />
      <Input
        key={type}
        label={t("IP address", "IP 地址")}
        name="value"
        placeholder={type === "AAAA" ? "2001:db8::ff00:42:8329" : "100.100.100.100"}
        required
        validate={(value) => {
          const error = validators[type](value);
          return error
            ? t(error, type === "A" ? "请输入 IPv4 地址。" : "请输入 IPv6 地址。")
            : null;
        }}
      />
    </ActionDialog>
  );
}
