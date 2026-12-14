import { Link as RouterLink } from "react-router";

import Button from "~/components/button";
import { useTranslation } from "~/utils/i18n";

import Shell from "./shell";

export default function Logout() {
  const { t } = useTranslation();
  return (
    <Shell
      description={t("You can close this window.", "现在可以关闭此窗口。")}
      title={t("You're signed out", "已退出登录")}
    >
      <Button
        className="w-full"
        nativeButton={false}
        render={<RouterLink prefetch="none" reloadDocument to="/login" />}
        variant="primary"
      >
        {t("Sign in again", "重新登录")}
      </Button>
    </Shell>
  );
}
