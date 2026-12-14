import ActionDialog from "~/components/action-dialog";
import Input from "~/components/input";
import type { User } from "~/types";
import { fieldValidator } from "~/utils/form";
import { useTranslation } from "~/utils/i18n";
import { USERNAME_RULE } from "~/utils/user";

import { username } from "../schemas";

interface RenameProps {
  user: User;
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
}

const validateUsername = fieldValidator(username);

export default function RenameUser({ user, isOpen, setIsOpen }: RenameProps) {
  const { t } = useTranslation();
  return (
    <ActionDialog
      description={t(
        "ACL policies that refer to the old username aren't updated.",
        "引用旧用户名的 ACL 策略不会自动更新。",
      )}
      fields={{ headscale_user_id: user.id }}
      intent="rename"
      onOpenChange={setIsOpen}
      open={isOpen}
      submitLabel={t("Rename", "重命名")}
      title={t(
        `Rename ${user.name || user.displayName}`,
        `重命名用户 ${user.name || user.displayName}`,
      )}
    >
      <Input
        defaultValue={user.name}
        description={t(
          USERNAME_RULE,
          "用户名至少需要 2 个字符，必须以字母开头，可包含字母、数字、点、连字符和下划线。最多可包含一个 @，且不能以 @ 结尾。",
        )}
        label={t("Username", "用户名")}
        name="name"
        required
        validate={(value) =>
          validateUsername(value) ? t("Enter a valid username.", "请输入有效的用户名。") : null
        }
      />
    </ActionDialog>
  );
}
