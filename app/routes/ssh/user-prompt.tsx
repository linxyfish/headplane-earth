import { useState } from "react";
import { Form, useNavigation, useSearchParams } from "react-router";

import Button from "~/components/button";
import { controlClass } from "~/components/field";
import Input from "~/components/input";
import Link from "~/components/link";
import Shell from "~/routes/auth/login/shell";
import { useTranslation } from "~/utils/i18n";

import { SSH_DOCS_URL } from "./errors";

interface UserPromptProps {
  hostname: string;
  configureMode: "relay" | "direct" | null;
  sshReported: boolean;
  jumpHosts?: { id: string; hostname: string; ipAddress: string }[];
}

export default function UserPrompt({
  hostname,
  configureMode,
  sshReported,
  jumpHosts,
}: UserPromptProps) {
  const [params, setParams] = useSearchParams();
  const pending = useNavigation().state !== "idle";
  const [jumpId, setJumpId] = useState("");
  const jump = jumpHosts?.find((host) => host.id === jumpId);
  const { t } = useTranslation();
  return (
    <Shell
      description={
        configureMode === "relay"
          ? t(
              "Enter a Linux account allowed to run tailscale set. Review the command before applying it.",
              "请输入有权运行 tailscale set 的 Linux 账号。连接后可预览并确认下发。",
            )
          : configureMode === "direct"
            ? t(
                "Enter root to configure TS_DEBUG_NEVER_DIRECT_UDP on tailscaled via systemd. Review the command before applying it.",
                "请输入 root 账号，通过 systemd 配置 tailscaled 禁直连（强制走中继）。连接后可预览并确认下发。",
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
          e.preventDefault();
          if (pending) return;
          const formData = new FormData(e.currentTarget);
          const user = formData.get("user")?.toString().trim();
          if (!user) return;
          const next = new URLSearchParams(params);
          next.set("user", user);
          if (jump) {
            next.set("jump", jump.id);
            next.set("jumpUser", formData.get("jumpUser")?.toString().trim() || user);
          }
          // Keep the document (and its in-flight WASM download) alive.
          setParams(next, { replace: true });
        }}
      >
        <Input
          autoComplete="off"
          label={
            configureMode
              ? t("Linux username", "服务器用户名")
              : t("Target username", "目标机用户名")
          }
          placeholder={configureMode === "direct" ? "root" : "ubuntu"}
          defaultValue={configureMode === "direct" ? "root" : undefined}
          autoCapitalize="none"
          autoCorrect="off"
          name="user"
          pattern=".*\S.*"
          required
          spellCheck={false}
        />
        {!configureMode && jumpHosts && (
          <>
            <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
              {t("Jump host", "跳板节点")}
              <select
                className={`${controlClass} min-h-11 px-2.5 font-normal`}
                value={jumpId}
                disabled={!sshReported || !jumpHosts.length}
                onChange={(event) => setJumpId(event.currentTarget.value)}
              >
                <option value="">{t("Automatic · No jump host", "自动连接（不使用跳板）")}</option>
                {jumpHosts.map((host) => (
                  <option key={host.id} value={host.id}>
                    {host.hostname} · {host.ipAddress}
                  </option>
                ))}
              </select>
            </label>
            {(!sshReported || !jumpHosts.length) && (
              <p className="text-muted text-sm">
                {!sshReported
                  ? t(
                      "Jump connections require the target's SSH host keys. Wait for the agent to sync.",
                      "跳板连接需要目标主机公钥，请等待 Agent 同步。",
                    )
                  : t(
                      "No other online machines report Tailscale SSH.",
                      "暂无其他已上报 Tailscale SSH 的在线节点。",
                    )}
              </p>
            )}
            {jump && (
              <>
                <Input
                  label={t("Jump host username", "跳板机用户名")}
                  name="jumpUser"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder={t("Same as target username", "留空使用目标机用户名")}
                />
                <div className="bg-subtle rounded-lg p-3 text-sm" aria-live="polite">
                  <p className="font-medium wrap-anywhere" dir="ltr">
                    {t("Browser", "浏览器")} → {jump.hostname} → {hostname}
                  </p>
                  <p className="text-muted mt-1">
                    {t(
                      "The target checks the jump host’s Tailscale identity. Both connections need SSH access.",
                      "目标机会校验跳板节点的 Tailscale 身份。两段连接都需要 SSH 授权。",
                    )}
                  </p>
                </div>
              </>
            )}
          </>
        )}
        <Button className="min-h-11 w-full" type="submit" variant="primary" disabled={pending}>
          {pending
            ? t("Connecting…", "连接中…")
            : configureMode === "relay"
              ? t("Configure Peer Relay", "配置 Peer Relay")
              : configureMode === "direct"
                ? t("Configure direct UDP", "配置禁直连")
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
