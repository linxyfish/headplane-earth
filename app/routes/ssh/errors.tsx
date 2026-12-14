import { Link as RouterLink } from "react-router";

import Button from "~/components/button";
import Shell from "~/routes/auth/login/shell";
import { useTranslation } from "~/utils/i18n";

export const sshErrors = {
  wasm_missing: {
    title: "Browser SSH isn't available",
    message: "This build of Headplane doesn't include browser SSH.",
    anchor: "#ssh-not-available",
  },

  agent_required: {
    title: "Browser SSH needs the agent",
    message: "Turn on the Headplane agent to use browser SSH.",
    anchor: "#agent-required",
  },

  oidc_required: {
    title: "Browser SSH needs SSO",
    message: "Sign in with SSO to use browser SSH. API key sessions don't have a Headscale user.",
    anchor: "#oidc-required",
  },

  node_not_found: (hostname: string) => ({
    title: "Machine not found",
    message: `There's no machine named ${hostname}. It may have been renamed or removed.`,
    anchor: "#node-not-found",
  }),

  user_not_linked: {
    title: "Your account isn't linked",
    message:
      "Browser SSH connects as your Headscale user. Ask an administrator to link your account to one.",
    anchor: "#user-not-linked",
  },
} as const;

interface SSHErrorProps {
  title: string;
  message: string;
  anchor: string;
}

export function isSSHError(error: unknown): error is SSHErrorProps {
  return (
    typeof error === "object" &&
    error !== null &&
    "title" in error &&
    "message" in error &&
    "anchor" in error &&
    typeof error.title === "string" &&
    typeof error.message === "string" &&
    typeof error.anchor === "string"
  );
}

export const SSH_DOCS_URL = "https://headplane.net/features/ssh";

const sshTitles: Record<string, string> = {
  "Browser SSH isn't available": "浏览器 SSH 不可用",
  "Browser SSH needs the agent": "浏览器 SSH 需要启用 Agent",
  "Browser SSH needs SSO": "浏览器 SSH 需要单点登录",
  "Machine not found": "未找到设备",
  "Your account isn't linked": "账号尚未关联",
};

const sshMessages: Record<string, string> = {
  "This build of Headplane doesn't include browser SSH.":
    "当前构建的 Headplane 未包含浏览器 SSH 模块。",
  "Turn on the Headplane agent to use browser SSH.":
    "请先启用 Headplane Agent 才能使用浏览器 SSH。",
  "Sign in with SSO to use browser SSH. API key sessions don't have a Headscale user.":
    "请使用单点登录来使用浏览器 SSH。管理员密码或 API 密钥会话没有对应的 Headscale 用户。",
  "Browser SSH connects as your Headscale user. Ask an administrator to link your account to one.":
    "浏览器 SSH 需要以对应的 Headscale 用户身份连接，请联系管理员关联账号。",
};

export function SSHError({ title, message, anchor }: SSHErrorProps) {
  const { t } = useTranslation();
  const displayTitle = t(title, sshTitles[title] ?? title);
  const notFound = /^There's no machine named (.+). It may have been renamed or removed.$/.exec(
    message,
  );
  const displayMessage = notFound
    ? t(message, `未找到名为 ${notFound[1]} 的设备，可能已被重命名或移除。`)
    : t(message, sshMessages[message] ?? message);
  return (
    <Shell description={displayMessage} title={displayTitle}>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          nativeButton={false}
          render={<a href={`${SSH_DOCS_URL}${anchor}`} rel="noreferrer" target="_blank" />}
          variant="primary"
        >
          {t("Read the docs", "查看文档")}
        </Button>
        <Button nativeButton={false} render={<RouterLink reloadDocument to="/" />}>
          {t("Go to Headplane", "返回 Headplane")}
        </Button>
      </div>
    </Shell>
  );
}
