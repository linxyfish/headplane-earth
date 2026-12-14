import { Form } from "react-router";

import Button from "~/components/button";
import Input from "~/components/input";
import Link from "~/components/link";
import Shell from "~/routes/auth/login/shell";
import { useTranslation } from "~/utils/i18n";

import { SSH_DOCS_URL } from "./errors";

interface UserPromptProps {
  hostname: string;
}

export default function UserPrompt({ hostname }: UserPromptProps) {
  const { t } = useTranslation();
  return (
    <Shell
      description={t(
        "Pick the user to sign in as. Your policy's SSH rules decide which ones are allowed.",
        "选择登录用户名，允许使用的账号由 SSH 策略决定。",
      )}
      title={t(`Connect to ${hostname}`, `连接到 ${hostname}`)}
    >
      <Form
        className="flex flex-col gap-3"
        method="GET"
        onSubmit={(e) => {
          const formData = new FormData(e.currentTarget);
          const username = formData.get("user");
          if (!username) {
            e.preventDefault();
            return;
          }

          // The page needs a full reload to start the SSH connection, since
          // revalidation is disabled for this route.
          e.preventDefault();
          const url = new URL(window.location.href);
          url.searchParams.set("user", username.toString());
          window.location.assign(url.toString());
        }}
      >
        <Input
          autoComplete="off"
          label={t("Username", "用户名")}
          name="user"
          required
          spellCheck={false}
        />
        <Button className="w-full" type="submit" variant="primary">
          {t("Connect", "连接")}
        </Button>
      </Form>
      <p className="text-muted mt-6 text-sm">
        {t("Can't connect? See", "连接失败？请查看")}{" "}
        <Link external styled to={`${SSH_DOCS_URL}#troubleshooting`}>
          {t("troubleshooting", "故障排查")}
        </Link>
        .
      </p>
    </Shell>
  );
}
