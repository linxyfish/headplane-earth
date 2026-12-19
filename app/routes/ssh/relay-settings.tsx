import { useEffect, useRef, useState } from "react";

import Button from "~/components/button";
import Input from "~/components/input";
import Shell from "~/routes/auth/login/shell";
import { useTranslation } from "~/utils/i18n";

import { relayPlan } from "./relay";

interface Props {
  ipn: IPN;
  hostname: string;
  username: string;
  ipAddress: string;
}

type Stage = "edit" | "review" | "connecting" | "running" | "done";

export default function RelaySettings({ ipn, hostname, username, ipAddress }: Props) {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(true);
  const [port, setPort] = useState("40000");
  const [endpoints, setEndpoints] = useState("");
  const [stage, setStage] = useState<Stage>("edit");
  const [output, setOutput] = useState("");
  const [authUrl, setAuthUrl] = useState<string>();
  const [exitCode, setExitCode] = useState<number>();
  const session = useRef<IPNSSHSession | null>(null);
  const plan = relayPlan(enabled, port, endpoints);
  const busy = stage === "connecting" || stage === "running";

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
    const append = (chunk: string) => setOutput((previous) => (previous + chunk).slice(-8192));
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
        onExit: setExitCode,
        onDone: finish,
      });
    } catch (error) {
      append(String(error));
      finish();
    }
  }

  return (
    <Shell
      isWide
      title={t("Peer Relay settings", "Peer Relay 配置")}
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
            <>
              <fieldset className="flex gap-6">
                <legend className="font-medium">{t("Relay server", "节点中继服务")}</legend>
                {[true, false].map((value) => (
                  <label
                    key={String(value)}
                    className="flex min-h-11 cursor-pointer items-center gap-2"
                  >
                    <input
                      type="radio"
                      name="relay"
                      checked={enabled === value}
                      onChange={() => setEnabled(value)}
                    />
                    {value ? t("Enable or update", "启用或更新") : t("Disable", "关闭中继")}
                  </label>
                ))}
              </fieldset>
              {enabled && (
                <>
                  <Input
                    label={t("UDP listen port", "UDP 监听端口")}
                    inputMode="numeric"
                    value={port}
                    onChange={setPort}
                    invalid={plan.error === "port"}
                    errorMessage={t(
                      "Enter a port from 1 to 65535.",
                      "请输入 1 到 65535 之间的整数。",
                    )}
                  />
                  <Input
                    label={t("Static endpoints (optional)", "静态端点（可选）")}
                    placeholder="192.0.2.1:40000, [2001:db8::1]:40000"
                    value={endpoints}
                    onChange={setEndpoints}
                    invalid={plan.error === "endpoints"}
                    errorMessage={t(
                      "Enter up to 16 comma-separated IP:port pairs. Bracket IPv6 addresses.",
                      "最多填写 16 个 IP 和端口，用英文逗号分隔。IPv6 地址需加方括号。",
                    )}
                  />
                </>
              )}
            </>
          ) : (
            <p className="font-medium">
              {enabled
                ? t("Enable or update Peer Relay", "启用或更新 Peer Relay")
                : t("Disable Peer Relay", "关闭 Peer Relay")}
            </p>
          )}
          {stage !== "done" && (
            <p className="text-muted leading-relaxed">
              {!enabled
                ? t(
                    "This stops the relay and clears its static endpoints. Active relay connections may drop.",
                    "将停止中继并清空静态端点。现有中继连接可能中断。",
                  )
                : endpoints.trim()
                  ? t(
                      "This replaces all static endpoints. Configure UDP forwarding and policy separately.",
                      "将替换全部静态端点。UDP 转发和使用授权需另行配置。",
                    )
                  : t(
                      "Leaving endpoints blank clears existing static endpoints. Configure UDP forwarding and policy separately.",
                      "留空会清除已有静态端点。UDP 转发和使用授权需另行配置。",
                    )}
            </p>
          )}
          {plan.command && (
            <div className="min-w-0">
              <p className="mb-2 font-medium">{t("SSH command", "SSH 命令")}</p>
              <pre
                dir="ltr"
                className="bg-subtle rounded-lg p-3 font-mono text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap"
              >
                {plan.command}
              </pre>
            </div>
          )}
          {authUrl && (
            <a className="text-accent underline" target="_blank" rel="noreferrer" href={authUrl}>
              {t("Sign in to authorize SSH", "登录以授权 SSH 连接")}
            </a>
          )}
          {stage === "done" && (
            <p role="status" className="font-medium">
              {exitCode === 0
                ? t(
                    "Settings applied. External reachability has not been tested.",
                    "配置已应用。公网连通性尚未验证。",
                  )
                : exitCode === undefined
                  ? t(
                      "No exit status received. Check the node before retrying.",
                      "未收到退出码，请先核对节点状态再重试。",
                    )
                  : t("Command failed. Exit code ", "下发失败，退出码 ") + exitCode}
            </p>
          )}
          {output && (
            <pre className="border-line max-h-48 overflow-auto rounded-lg border p-3 wrap-anywhere whitespace-pre-wrap">
              {output}
            </pre>
          )}
          {stage === "edit" && (
            <Button
              className="min-h-11 w-full"
              variant="primary"
              disabled={!plan.command}
              onClick={() => setStage("review")}
            >
              {t("Review changes", "核对配置")}
            </Button>
          )}
          {stage === "review" && (
            <div className="flex gap-3">
              <Button className="min-h-11" onClick={() => setStage("edit")}>
                {t("Back", "返回修改")}
              </Button>
              <Button
                className="min-h-11 flex-1"
                variant={enabled ? "primary" : "danger"}
                onClick={apply}
              >
                {enabled ? t("Apply via SSH", "确认下发") : t("Confirm disable", "确认关闭中继")}
              </Button>
            </div>
          )}
          {busy && (
            <Button className="min-h-11 w-full" pending>
              {stage === "connecting"
                ? t("Connecting via SSH…", "正在连接 SSH…")
                : t("Applying…", "正在下发…")}
            </Button>
          )}
          {stage === "done" && (
            <Button
              className="min-h-11"
              onClick={() => {
                setOutput("");
                setStage("edit");
              }}
            >
              {t("Edit settings", "重新编辑")}
            </Button>
          )}
        </div>
      )}
    </Shell>
  );
}
