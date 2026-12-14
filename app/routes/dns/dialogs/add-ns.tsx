import { Plus } from "lucide-react";
import { useState } from "react";

import ActionDialog from "~/components/action-dialog";
import Button from "~/components/button";
import Input from "~/components/input";
import { SwitchField } from "~/components/switch";
import { fieldValidator } from "~/utils/form";
import { useTranslation } from "~/utils/i18n";

import { nameserver } from "../schemas";

const validateNameserver = fieldValidator(nameserver);

export default function AddNameserver() {
  const { t } = useTranslation();
  const [isSplit, setIsSplit] = useState(false);

  return (
    <ActionDialog
      intent="add_ns"
      onOpenChange={(isOpen) => isOpen && setIsSplit(false)}
      submitLabel={t("Add nameserver", "添加域名服务器")}
      title={t("Add nameserver", "添加域名服务器")}
      trigger={
        <Button>
          <Plus className="size-3.5" />
          {t("Add nameserver", "添加域名服务器")}
        </Button>
      }
    >
      <Input
        description={t(
          "Use this IPv4 or IPv6 address to resolve names.",
          "使用此 IPv4 或 IPv6 地址解析域名。",
        )}
        label={t("Nameserver", "域名服务器")}
        name="nameserver"
        placeholder="1.2.3.4"
        required
        validate={(value) => {
          const error = validateNameserver(value);
          return error ? t(error, "请输入 IPv4 或 IPv6 地址。") : null;
        }}
      />
      <SwitchField
        checked={isSplit}
        description={t(
          "Split DNS. Only Tailscale 1.8 and later use this nameserver.",
          "分流 DNS。仅 Tailscale 1.8 及以上版本使用此服务器。",
        )}
        label={t("Restrict to domain", "限制域名")}
        onCheckedChange={setIsSplit}
      />
      {isSplit && (
        <Input
          description={t(
            "Only queries for this domain and its subdomains use the nameserver.",
            "仅此域名及其子域名使用该服务器。",
          )}
          label={t("Domain", "域名")}
          name="split_domain"
          placeholder="example.com"
          required
        />
      )}
    </ActionDialog>
  );
}
