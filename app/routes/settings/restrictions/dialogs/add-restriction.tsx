import { Plus } from "lucide-react";
import { useState } from "react";

import ActionDialog from "~/components/action-dialog";
import Button from "~/components/button";
import Input from "~/components/input";
import { fieldValidator } from "~/utils/form";
import { useTranslation } from "~/utils/i18n";

import { type RestrictionType, restrictionValue } from "../schemas";

const validators = {
  domain: fieldValidator(restrictionValue.domain),
  group: fieldValidator(restrictionValue.group),
  user: fieldValidator(restrictionValue.user),
};

interface AddRestrictionProps {
  type: RestrictionType;
}

export default function AddRestriction({ type }: AddRestrictionProps) {
  const { t } = useTranslation();
  const copy = {
    domain: {
      title: t("Add domain", "添加邮箱域名"),
      label: t("Domain", "邮箱域名"),
      description: t(
        "Only users with an email address at this domain can sign in through OIDC.",
        "仅允许使用该域名邮箱的用户通过 OIDC 登录。",
      ),
      placeholder: "example.com",
    },
    group: {
      title: t("Add group", "添加用户组"),
      label: t("Group", "用户组"),
      description: t(
        "Only members of this OIDC group can sign in.",
        "仅允许此 OIDC 用户组的成员登录。",
      ),
      placeholder: "admin",
    },
    user: {
      title: t("Add user", "添加用户"),
      label: t("User", "用户"),
      description: t("Only this OIDC user can sign in.", "仅允许此 OIDC 用户登录。"),
      placeholder: "john_doe",
    },
  };

  const [value, setValue] = useState("");
  const { title, label, description, placeholder } = copy[type];
  const domain = value.trim();

  return (
    <ActionDialog
      description={description}
      fields={{ type }}
      intent="add"
      submitLabel={title}
      title={title}
      trigger={
        <Button>
          <Plus className="size-3.5" />
          {title}
        </Button>
      }
    >
      <Input
        description={
          type === "domain" && domain.length > 0
            ? t(`Matches <user>@${domain}`, `匹配 <用户名>@${domain}`)
            : undefined
        }
        label={label}
        name="value"
        onChange={setValue}
        placeholder={placeholder}
        required
        validate={(input) => {
          const error = validators[type](input);
          if (!error) return null;
          switch (type) {
            case "domain":
              return t(error, "请输入有效的域名，例如 example.com。");
            case "group":
              return t(error, "请输入用户组。");
            case "user":
              return t(error, "请输入用户。");
          }
        }}
      />
    </ActionDialog>
  );
}
