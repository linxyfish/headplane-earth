import { useEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";

import Button from "~/components/button";
import Shell from "~/routes/auth/login/shell";
import type { ActionResult } from "~/utils/form";
import { useTranslation } from "~/utils/i18n";

import { directUdpDisabled, directUdpPlan, type DirectUdpAction } from "./relay";

interface Props {
  nodeId: string;
  machineKey: string;
  ipn: IPN;
  hostname: string;
  username: string;
  ipAddress: string;
}

type Stage = "edit" | "review" | "connecting" | "running" | "done";

export default function DirectUdpSettings({
  nodeId,
  machineKey,
  ipn,
  hostname,
  username,
  ipAddress,
}: Props) {
  const save = useFetcher<ActionResult>();
  const { t } = useTranslation();
  const [action, setAction] = useState<DirectUdpAction>("disable");
  const [stage, setStage] = useState<Stage>("edit");
  const [output, setOutput] = useState("");
  const [authUrl, setAuthUrl] = useState<string>();
  const [exitCode, setExitCode] = useState<number>();
  const session = useRef<IPNSSHSession | null>(null);
  const plan = directUdpPlan(action);
  const busy = stage === "connecting" || stage === "running";
  const [disabled, setDisabled] = useState<boolean>();

  useEffect(
    () => () => {
      session.current?.close();
    },
    [],
  );

  function apply() {
    if (stage !== "review" || !plan.command || session.current || !ipn.supportsSSHExec) return;
    setStage("connecting");
    setOutput("");
    setExitCode(undefined);
    setDisabled(undefined);
    // React may batch the final output chunk with onExit.
    let transcript = "";
    const append = (chunk: string) => {
      transcript = (transcript + chunk).slice(-8192);
      setOutput(transcript);
    };
    function finish() {
      session.current = null;
      setAuthUrl(undefined);
      setStage("done");
    }
    try {
      session.current = ipn.ssh(ipAddress, username, {
        command: plan.command,
        rows: 24,
        cols: 80,
        timeoutSeconds: 30,
        setReadFn: () => {},
        onConnectionProgress: () => {},
        onConnected: () => {
          setAuthUrl(undefined);
          setStage("running");
        },
        writeFn: (chunk) => {
          const url = chunk.match(/To authenticate, visit: (https:\/\/\S+)/)?.[1];
          if (url) setAuthUrl(url);
          append(chunk);
        },
        writeErrorFn: append,
        onExit: (code) => {
          setExitCode(code);
          const result = directUdpDisabled(action, code, transcript);
          if (result === undefined) return;
          setDisabled(result);
          void save.submit(
            {
              intent: "recordDirectUdp",
              node_id: nodeId,
              machine_key: machineKey,
              disabled: String(result),
            },
            { method: "post", action: "/machines" },
          );
        },
        onDone: finish,
      });
    } catch (error) {
      append(String(error));
      finish();
    }
  }

  const options: { value: DirectUdpAction; label: string }[] = [
    {
      value: "disable",
      label: t("Disable direct UDP (prefer Peer Relay)", "禁止直连（强制走中继）"),
    },
    {
      value: "enable",
      label: t("Restore direct UDP (default)", "恢复直连（默认）"),
    },
    {
      value: "status",
      label: t("Check current status", "检查当前状态"),
    },
  ];

  const actionTitle =
    action === "disable"
      ? t("Disable direct UDP (TS_DEBUG_NEVER_DIRECT_UDP=true)", "开启禁直连（强制走中继）")
      : action === "enable"
        ? t("Restore direct UDP (remove override)", "恢复允许直连（移除覆写）")
        : t("Check TS_DEBUG_NEVER_DIRECT_UDP status", "检查当前禁直连状态");

  return (
    <Shell
      isWide
      title={t("Direct UDP settings", "禁直连配置（强制走中继）")}
      description={
        <span className="wrap-anywhere">
          {username}@{hostname} · {ipAddress}
        </span>
      }
    >
      {!ipn.supportsSSHExec ? (
        <p role="alert">
          {t(
            "Update the Browser SSH module and reload this page to push settings.",
            "请更新浏览器 SSH 模块并刷新页面，当前版本无法下发配置。",
          )}
        </p>
      ) : (
        <div className="flex min-w-0 flex-col gap-4 text-sm">
          {stage === "edit" ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 font-medium">{t("Action", "操作")}</legend>
              {options.map((option) => (
                <label
                  key={option.value}
                  className="flex min-h-10 cursor-pointer items-center gap-2"
                >
                  <input
                    type="radio"
                    name="direct-udp"
                    checked={action === option.value}
                    onChange={() => setAction(option.value)}
                  />
                  {option.label}
                </label>
              ))}
            </fieldset>
          ) : (
            <p className="font-medium">{actionTitle}</p>
          )}
          {stage !== "done" && (
            <p className="text-muted leading-relaxed">
              {action === "disable"
                ? t(
                    "Sets TS_DEBUG_NEVER_DIRECT_UDP=true via a systemd drop-in and restarts tailscaled in 1s. Peer Relay (VNI) and DERP stay enabled; ensure an authorized Peer Relay is online first. Requires Linux with systemd and root SSH access.",
                    "通过 systemd drop-in 写入 TS_DEBUG_NEVER_DIRECT_UDP=true 并在 1 秒后重启 tailscaled。Peer Relay 和 DERP 会继续可用，下发前请确认已有已授权的 Peer Relay 在线。需要 Linux systemd 环境与 root 权限。",
                  )
                : action === "enable"
                  ? t(
                      "Removes the systemd drop-in and restarts tailscaled in 1s to allow direct UDP connections again. Active connections may reconnect briefly.",
                      "将删除禁直连配置并在 1 秒后重启 tailscaled 以恢复默认直连行为，现有连接可能短暂重连。",
                    )
                  : t(
                      "Reads the systemd drop-in file and inspects the running tailscaled process without modifying or restarting anything.",
                      "仅检查配置文件与正在运行的 tailscaled 进程环境变量，不会修改配置或重启服务。",
                    )}
            </p>
          )}
          <div className="min-w-0">
            <p className="mb-2 font-medium">{t("SSH command", "SSH 命令")}</p>
            <pre
              dir="ltr"
              className="bg-subtle max-h-60 overflow-auto rounded-lg p-3 font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap"
            >
              {plan.command}
            </pre>
          </div>
          {authUrl && (
            <a className="text-accent underline" target="_blank" rel="noreferrer" href={authUrl}>
              {t("Sign in to authorize SSH", "登录以授权 SSH 连接")}
            </a>
          )}
          {stage === "done" && (
            <p role="status" className="font-medium">
              {exitCode === 0
                ? action === "status"
                  ? disabled === undefined
                    ? t(
                        "Runtime unavailable. The badge was left unchanged.",
                        "无法读取运行状态，设备标签保持不变。",
                      )
                    : disabled
                      ? t("Direct UDP is disabled.", "已禁止直连。")
                      : t("Direct UDP is allowed.", "已允许直连。")
                  : t(
                      "Settings applied. tailscaled will restart in ~1 second; wait a few seconds before re-testing.",
                      "配置已下发，tailscaled 将在约 1 秒后重启；请稍等几秒再测速验证。",
                    )
                : exitCode === undefined
                  ? t(
                      "No exit status received. If tailscaled restarted immediately, wait a few seconds and run Check current status.",
                      "未收到退出码。若 tailscaled 已触发重启，请稍等几秒后使用“检查当前状态”确认。",
                    )
                  : t("Command failed. Exit code ", "下发失败，退出码 ") + exitCode}
            </p>
          )}
          {stage === "done" && disabled !== undefined && (
            <p role="status" className="text-muted">
              {save.state !== "idle"
                ? t("Updating machine badge…", "正在更新设备标签…")
                : save.data?.ok
                  ? t("Machine badge updated.", "设备标签已更新。")
                  : t(
                      "Could not update the badge. Check status again.",
                      "设备标签更新失败，请重新检查当前状态。",
                    )}
            </p>
          )}
          {output && (
            <pre className="border-line max-h-48 overflow-auto rounded-lg border p-3 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
              {output}
            </pre>
          )}
          {stage === "edit" && (
            <Button
              className="min-h-11 w-full"
              variant="primary"
              onClick={() => setStage("review")}
            >
              {action === "status"
                ? t("Review check", "核对检查命令")
                : t("Review changes", "核对配置")}
            </Button>
          )}
          {stage === "review" && (
            <div className="flex gap-3">
              <Button className="min-h-11" onClick={() => setStage("edit")}>
                {t("Back", "返回修改")}
              </Button>
              <Button
                className="min-h-11 flex-1"
                variant={action === "disable" ? "danger" : "primary"}
                onClick={apply}
              >
                {action === "disable"
                  ? t("Confirm disable direct UDP", "确认下发禁直连")
                  : action === "enable"
                    ? t("Confirm restore direct UDP", "确认恢复直连")
                    : t("Run status check", "执行状态检查")}
              </Button>
            </div>
          )}
          {busy && (
            <Button className="min-h-11 w-full" pending>
              {stage === "connecting"
                ? t("Connecting via SSH…", "正在连接 SSH…")
                : action === "status"
                  ? t("Checking…", "正在检查…")
                  : t("Applying…", "正在下发…")}
            </Button>
          )}
          {stage === "done" && (
            <Button
              className="min-h-11"
              disabled={save.state !== "idle"}
              onClick={() => {
                setOutput("");
                setStage("edit");
              }}
            >
              {t("Back to options", "返回选项")}
            </Button>
          )}
        </div>
      )}
    </Shell>
  );
}
