import { Plus } from "lucide-react";

import ActionDialog from "~/components/action-dialog";
import Button from "~/components/button";
import Input from "~/components/input";
import { fieldValidator } from "~/utils/form";
import { useTranslation } from "~/utils/i18n";
import { USERNAME_RULE } from "~/utils/user";

import { username } from "../schemas";

interface CreateUserProps {
  isOidc?: boolean;
  isDisabled?: boolean;
}

const validateUsername = fieldValidator(username);

export default function CreateUser({ isOidc, isDisabled }: CreateUserProps) {
  const { t } = useTranslation();
  return (
    <ActionDialog
      description={t(
        `The user is listed under Unlinked Headscale Users until they sign in${
          isOidc ? " through your OIDC provider" : ""
        }, which links them to a Headplane account.`,
        `该用户将显示在“未关联的 Headscale 用户”中，直至${isOidc ? "通过 OIDC " : ""}登录并关联 Headplane 账号。`,
      )}
      intent="create"
      submitLabel={t("Create user", "创建用户")}
      title={t("Create a Headscale user", "创建 Headscale 用户")}
      trigger={
        <Button disabled={isDisabled} variant="primary">
          <Plus className="size-3.5" />
          {t("Add user", "添加用户")}
        </Button>
      }
    >
      <Input
        description={t(
          USERNAME_RULE,
          "用户名至少需要 2 个字符，必须以字母开头，可包含字母、数字、点、连字符和下划线。最多可包含一个 @，且不能以 @ 结尾。",
        )}
        label={t("Username", "用户名")}
        name="name"
        placeholder="my-new-user"
        required
        validate={(value) =>
          validateUsername(value) ? t("Enter a valid username.", "请输入有效的用户名。") : null
        }
      />
      <Input
        label={t("Display name", "显示名称")}
        name="display_name"
        placeholder={t("John Doe", "张三")}
      />
      <Input
        label={t("Email", "电子邮箱")}
        name="email"
        placeholder="name@example.com"
        type="email"
      />
    </ActionDialog>
  );
}
