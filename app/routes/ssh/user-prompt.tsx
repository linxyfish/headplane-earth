import { Form } from "react-router";

import Button from "~/components/button";
import Input from "~/components/input";
import Link from "~/components/link";
import Shell from "~/routes/auth/login/shell";
import { useTranslation } from "~/utils/i18n";

import { SSH_DOCS_URL } from "./errors";

interface UserPromptProps {
  hostname: string;
  configureRelay: boolean;
  sshReported: boolean;
}

export default function UserPrompt({ hostname, configureRelay, sshReported }: UserPromptProps) {
  const { t } = useTranslation();
  return (
    <Shell
      description={
        configureRelay
          ? t(
              "Enter a Linux account allowed to run tailscale set. Review the command before applying it.",
              "请输入有权运行 tailscale set 的 Linux 账号。连接后可预览并确认下发。",
            )
          : t(
              "Enter a Linux username allowed by the SSH policy. The dashboard password stays in Headplane.",
              "输入目标服务器上 SSH 策略允许的 Linux 用户名，无需填写网页密码。",
            )
      }
      title={t(`Connect to ${hostname}`, `连接到 ${hostname}`)}
    >
      {!sshReported && (
        <div className="bg-subtle mb-5 rounded-lg p-4 text-sm leading-relaxed">
          <p className="font-medium">
            {t("Tailscale SSH has not been detected", "尚未检测到 Tailscale SSH")}
          </p>
          <p className="text-muted mt-1">
            {t(
              "If needed, enable it on the Linux server from its local console. If already enabled, try connecting while the Agent refreshes.",
              "如未启用，请在目标 Linux 服务器的本地控制台执行下方命令。已启用时可直接尝试连接，Agent 上报可能有延迟。",
            )}
          </p>
          <code className="mt-2 block font-mono select-all">sudo tailscale set --ssh</code>
        </div>
      )}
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
          label={t("Linux username", "服务器用户名")}
          placeholder="ubuntu"
          autoCapitalize="none"
          autoCorrect="off"
          name="user"
          required
          spellCheck={false}
        />
        <Button className="w-full" type="submit" variant="primary">
          {configureRelay
            ? t("Configure Peer Relay", "配置 Peer Relay")
            : t("Connect to terminal", "连接终端")}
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
