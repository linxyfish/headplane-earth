import { Download } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useFetcher, useHref, useRouteLoaderData, Link } from "react-router";

import Button from "~/components/button";
import Callout from "~/components/callout";
import CodeBlock from "~/components/code-block";
import {
  Dialog,
  DialogTitle,
  DialogClose,
  DialogActions,
  DialogDescription,
} from "~/components/dialog";
import Input from "~/components/input";
import { SwitchField } from "~/components/switch";
import type { loader as appLoader } from "~/layout/app";
import type { ActionResult } from "~/utils/form";
import { useTranslation } from "~/utils/i18n";
import {
  buildLinuxScript,
  linuxRegistry,
  linuxImage,
  validLinuxOrigin,
} from "~/utils/linux-deployment";
import { privateImage, publicImage, validPeer, validServer, validWan } from "~/utils/mikrotik";
import {
  buildDeployment,
  buildRelayMap,
  relayRegistry,
  relayRepository,
  validHostname,
  validPort,
  validProxyPort,
  type RelayProtocol,
  validRelayPorts,
  validRegion,
  validRelayServer,
  type Deployment,
  type RelayPlatform,
} from "~/utils/mikrotik-deployment";

export function MikroTikDialog({
  url,
  open,
  onOpenChange,
}: {
  url: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTitle>{t("MikroTik deployment", "MikroTik 部署")}</DialogTitle>
      <DialogDescription>
        {t(
          "Generate a RouterOS 7.24+ installer locally in this browser.",
          "在浏览器中生成 RouterOS 7.24 及以上版本的导入脚本。",
        )}
      </DialogDescription>
      <SetupForm authKey={null} url={url} />
      <DialogActions>
        <DialogClose render={<Button>{t("Done", "完成")}</Button>} />
      </DialogActions>
    </Dialog>
  );
}

export default function MikroTikSetup({ authKey, url }: { authKey: string; url: string }) {
  const { t } = useTranslation();
  return (
    <details className="border-line border-t">
      <summary className="focus-ring min-h-11 cursor-pointer py-3 font-medium">
        {t("MikroTik RouterOS setup (.rsc)", "MikroTik 一键配置（.rsc）")}
      </summary>
      <SetupForm authKey={authKey} url={url} />
    </details>
  );
}

export type RelayFields = {
  platform?: RelayPlatform;
  protocol?: RelayProtocol;
  hostname: string;
  region: string;
  port: string;
  stunPort: string;
};

interface SetupProps {
  authKey: string | null;
  url: string;
  fixedMode?: "derp";
  initial?: RelayFields & { wan?: string; proxyIp?: string; proxyPort?: string; offline?: boolean };
  lockRegion?: boolean;
  publish?: (values: RelayFields) => ReactNode;
}

export function SetupForm({ authKey, url, fixedMode, initial, lockRegion, publish }: SetupProps) {
  const tracking = useRouteLoaderData<typeof appLoader>("layout/app")?.canTrackDerp;
  const tracker = useFetcher<ActionResult>();
  const path = useHref("/api/derp-progress");
  const [callback, setCallback] = useState("");
  const [report, setReport] = useState(false);
  const [remember, setRemember] = useState(true);
  useEffect(() => {
    if (tracking && location.protocol === "https:")
      setCallback(new URL(path, location.origin).href);
  }, [tracking, path]);
  const { t } = useTranslation();
  const [server, setServer] = useState(url);
  const [usePublicImage, setUsePublicImage] = useState(true);
  const [forward, setForward] = useState(false);
  const [wan, setWan] = useState("");
  const [peer, setPeer] = useState("");
  const [failed, setFailed] = useState(false);

  const [mode, setMode] = useState<Deployment["mode"]>(fixedMode ?? "node");
  const [platform, setPlatform] = useState<RelayPlatform>(initial?.platform ?? "mikrotik");
  const linux = fixedMode === "derp" && platform === "linux";
  const [hostname, setHostname] = useState(initial?.hostname ?? "");
  const [protocol, setProtocol] = useState<RelayProtocol>(initial?.protocol ?? "https");
  const http = protocol === "http";
  const [proxyIp, setProxyIp] = useState(initial?.proxyIp ?? "");
  const [proxyPort, setProxyPort] = useState(initial?.proxyPort ?? "8443");
  const [originPort, setOriginPort] = useState("8080");
  const [proxyInterface, setProxyInterface] = useState("");
  const [customPort, setCustomPort] = useState<string>();
  const port = customPort ?? (http && !initial?.hostname ? "443" : (initial?.port ?? "443"));
  const [stunPort, setStunPort] = useState(initial?.stunPort ?? "3478");
  const [region, setRegion] = useState(initial?.region ?? "900");
  const [relayWan, setRelayWan] = useState(initial?.wan ?? "");
  const [offline, setOffline] = useState(initial?.offline ?? false);
  const relay = {
    hostname,
    region,
    port,
    stunPort,
    wan: relayWan,
    offline,
    protocol,
    platform,
    proxyIp,
    proxyPort: linux ? originPort : proxyPort,
    proxyInterface,
  };
  const validProxy =
    !http ||
    (linux
      ? validLinuxOrigin(originPort, port)
      : validPeer(proxyIp) && validProxyPort(proxyPort) && validWan(proxyInterface || relayWan));
  const validMap =
    validHostname(hostname, server) &&
    validRegion(region) &&
    validRelayPorts(port, stunPort, mode === "hybrid");
  const withRelay = mode !== "node";
  const withNode = mode !== "derp";
  const serverOK = withRelay ? validRelayServer(server) : validServer(server);
  const ready =
    serverOK &&
    (!withNode || !forward || (validWan(wan) && validPeer(peer))) &&
    (!withRelay || ((linux || validWan(relayWan)) && validMap && validProxy));
  const filename = linux
    ? "derper-linux.sh"
    : { node: "headscale.rsc", derp: "derper.rsc", hybrid: "headscale-derper.rsc" }[mode];
  const modes = [
    { value: "node", label: t("Node", "普通节点") },
    { value: "derp", label: t("DERP relay", "DERP 中继") },
    { value: "hybrid", label: t("Node + DERP", "混合模式") },
  ] as const;
  function download(map: boolean) {
    setFailed(false);
    try {
      const client = {
        key: authKey,
        server,
        usePublicImage,
        direct: forward ? { wan, peer } : undefined,
      };
      const progress =
        tracking && !linux && mode === "derp" && remember && callback && report && !map
          ? {
              url: callback,
              token: Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
                b.toString(16).padStart(2, "0"),
              ).join(""),
            }
          : undefined;
      const script = map
        ? buildRelayMap(relay)
        : linux
          ? buildLinuxScript({ server, ...relay })
          : buildDeployment(
              mode === "derp" ? { mode, server, relay } : { ...client, mode, relay },
              progress,
            );
      const link = document.createElement("a");
      link.download = map ? `derp-${region}.yaml` : filename;
      link.href = URL.createObjectURL(new Blob([script], { type: "text/plain;charset=utf-8" }));
      try {
        link.click();
        if (tracking && withRelay && remember)
          void tracker.submit(
            {
              intent: "track",
              platform,
              protocol,
              hostname,
              region,
              port,
              stunPort,
              ...(progress ? { token: progress.token } : {}),
            },
            { method: "post", action: "/derp" },
          );
      } finally {
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      }
    } catch {
      setFailed(true);
    }
  }
  return (
    <div className="flex flex-col gap-3 text-sm">
      {!fixedMode && (
        <fieldset className="bg-subtle grid grid-cols-3 gap-1 rounded-lg p-1">
          <legend className="sr-only">{t("Deployment mode", "部署模式")}</legend>
          {modes.map(({ value, label }) => (
            <label
              key={value}
              className="text-muted has-checked:bg-raised has-checked:text-fg relative flex min-h-11 cursor-pointer items-center justify-center rounded-md px-1 text-center font-medium has-checked:shadow-sm has-focus-visible:ring-2"
            >
              <input
                className="sr-only"
                type="radio"
                name="mikrotik-mode"
                value={value}
                checked={mode === value}
                onChange={() => {
                  setMode(value);
                  setFailed(false);
                }}
              />
              {label}
            </label>
          ))}
        </fieldset>
      )}
      {fixedMode && (
        <fieldset className="bg-subtle grid grid-cols-2 gap-1 rounded-lg p-1">
          <legend className="sr-only">{t("DERP platform", "DERP 平台")}</legend>
          {(["mikrotik", "linux"] as const).map((value) => (
            <label
              key={value}
              className="text-muted has-checked:bg-raised has-checked:text-fg relative flex min-h-11 cursor-pointer items-center justify-center rounded-md px-1 text-center font-medium has-checked:shadow-sm has-focus-visible:ring-2"
            >
              <input
                className="sr-only"
                type="radio"
                name="derp-platform"
                value={value}
                checked={platform === value}
                onChange={() => {
                  setPlatform(value);
                  setFailed(false);
                }}
              />
              {value === "linux" ? "Linux Docker" : "MikroTik RouterOS"}
            </label>
          ))}
        </fieldset>
      )}
      <p className="text-muted">
        {mode === "node"
          ? t(
              "Join Headscale and use its existing relays automatically.",
              "加入 Headscale，自动使用已有中继。",
            )
          : mode === "derp"
            ? t(
                "Run only a relay. No registration key is included or required.",
                "仅运行中继，无需注册密钥，脚本也不会包含密钥。",
              )
            : t(
                "Run a node and a separate DERP relay on this router.",
                "在这台路由器上分别运行节点和 DERP 中继两个容器。",
              )}
      </p>
      <Input
        label={
          linux
            ? t("Headscale URL reachable from Linux", "Linux 可访问的 Headscale 地址")
            : t("Headscale URL reachable from the router", "路由器可访问的 Headscale 地址")
        }
        value={server}
        onChange={setServer}
        invalid={!serverOK}
        errorMessage={
          withRelay
            ? t("Use HTTPS for Headscale client verification.", "中继需使用 HTTPS 地址验证客户端。")
            : t(
                "Enter an HTTP or HTTPS URL without credentials, query or fragment.",
                "请填写 HTTP 或 HTTPS 地址，不含凭据、查询参数或片段。",
              )
        }
      />
      {withRelay && (
        <>
          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="mb-1 font-medium">
              {t("DERP container protocol", "DERP 容器协议")}
            </legend>
            {(["https", "http"] as const).map((value) => (
              <label
                key={value}
                className="border-line has-checked:border-accent has-checked:bg-subtle flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border px-2 text-center"
              >
                <input
                  type="radio"
                  className="accent-accent"
                  name="relay-protocol"
                  value={value}
                  checked={protocol === value}
                  onChange={() => setProtocol(value)}
                />
                {value === "http"
                  ? t("HTTP via proxy", "HTTP 回源")
                  : t("HTTPS direct", "HTTPS 直连")}
              </label>
            ))}
          </fieldset>
          <Input
            label={t("Public DERP hostname", "DERP 公网域名")}
            placeholder="derp.example.com"
            value={hostname}
            onChange={(value) => setHostname(value.toLowerCase())}
            invalid={!!hostname && !validHostname(hostname, server)}
            errorMessage={t(
              "Use a separate DNS name without a scheme or port.",
              "请填写独立于 Headscale 的域名，不含协议和端口。",
            )}
          />
          <div className={linux && !http ? "grid" : "grid grid-cols-2 gap-3"}>
            {!linux && (
              <Input
                label={t("DERP WAN interface", "中继 WAN 接口")}
                placeholder="ether1"
                value={relayWan}
                onChange={setRelayWan}
                invalid={!!relayWan && !validWan(relayWan)}
                errorMessage={t("Check the interface name.", "请检查接口名。")}
              />
            )}
            {linux && http && (
              <Input
                label={t("Local HTTP port", "本机回源端口")}
                inputMode="numeric"
                value={originPort}
                onChange={setOriginPort}
                invalid={!validLinuxOrigin(originPort, port)}
                errorMessage={t(
                  "Choose a different port from 1–65535 excluding 80 and 443.",
                  "请用 1–65535，避开 80、443 和公网 TCP 端口。",
                )}
              />
            )}
            <Input
              disabled={lockRegion}
              label={
                lockRegion ? t("Region ID", "区域 ID") : t("Unused region ID", "未使用的区域 ID")
              }
              inputMode="numeric"
              value={region}
              onChange={setRegion}
              invalid={!validRegion(region)}
              errorMessage={t("Use 1–65535.", "请输入 1 至 65535。")}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label={t("Public DERP TCP port", "公网 DERP TCP 端口")}
              inputMode="numeric"
              value={port}
              onChange={setCustomPort}
              invalid={!validPort(port) || port === "80"}
              errorMessage={t("Use 1–65535 except 80.", "请输入 1 至 65535，80 除外。")}
            />
            <Input
              label={t("Public STUN UDP port", "公网 STUN UDP 端口")}
              inputMode="numeric"
              value={stunPort}
              onChange={setStunPort}
              invalid={!validPort(stunPort) || (mode === "hybrid" && stunPort === "41641")}
              errorMessage={t(
                "Check the port. Hybrid mode reserves 41641.",
                "请检查端口，混合模式保留 41641。",
              )}
            />
          </div>
          {http && !linux && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label={t("Proxy source IPv4", "代理源 IPv4")}
                  placeholder="10.0.4.8"
                  value={proxyIp}
                  onChange={setProxyIp}
                  invalid={!!proxyIp && !validPeer(proxyIp)}
                  errorMessage={t("Enter one IPv4 address.", "请填写单个 IPv4 地址。")}
                />
                <Input
                  label={t("Router origin TCP port", "路由器回源 TCP 端口")}
                  value={proxyPort}
                  inputMode="numeric"
                  onChange={setProxyPort}
                  invalid={!validProxyPort(proxyPort)}
                  errorMessage={t(
                    "Use 1–65535 except 80 and 443.",
                    "请用 1 至 65535，80、443 除外。",
                  )}
                />
              </div>
              <Input
                label={t(
                  "Proxy ingress interface (defaults to WAN)",
                  "代理入站接口（默认沿用 WAN）",
                )}
                placeholder={relayWan || "ether1"}
                value={proxyInterface}
                onChange={setProxyInterface}
                invalid={!!proxyInterface && !validWan(proxyInterface)}
                errorMessage={t("Check the interface name.", "请检查接口名。")}
              />
            </>
          )}
          {!linux && validRelayPorts(port, stunPort, mode === "hybrid") && (
            <Callout variant="warning">
              {http ? (
                t(
                  `Serve HTTPS on public TCP ${port} at the proxy. Forward HTTP/1.1 with Upgrade to the router on TCP ${validProxyPort(proxyPort) ? proxyPort : "…"} → container 8080. Only the specified proxy IPv4 can use this rule. Use a trusted network.`,
                  `代理在公网 TCP ${port} 提供 HTTPS，保留 HTTP/1.1 Upgrade，回源到路由器 TCP ${validProxyPort(proxyPort) ? proxyPort : "…"} → 容器 8080。仅转发指定代理 IPv4 的请求，请使用可信内网。`,
                )
              ) : port === "443" ? (
                t(
                  "Reserve TCP 80 and 443 for automatic certificates and DERP. If a proxy uses them, select HTTP via proxy or use 8443 with a certificate.",
                  "自动签发证书和中继需要 TCP 80、443。若已占用，可选择 HTTP 回源，或改用 8443 并提供证书。",
                )
              ) : (
                <>
                  {t(
                    `TCP ${port} → 443. Public 80 and 443 stay unchanged. Before import, put the full certificate chain and private key on the selected disk under`,
                    `TCP ${port} → 443，保留公网 80、443。导入前，在自动选中的磁盘根目录放好完整证书链和私钥，路径为`,
                  )}{" "}
                  <code className="break-all">
                    hp-derp-state/certs/
                    {validHostname(hostname, server) ? hostname : "derp.example.com"}.crt
                  </code>{" "}
                  {t("and", "和")}{" "}
                  <code className="break-all">
                    {validHostname(hostname, server) ? hostname : "derp.example.com"}.key
                  </code>
                  {t(
                    " in the same directory. Restart after renewal.",
                    "（同目录），续期后需重启中继。",
                  )}
                </>
              )}
              <span className="mt-1 block">
                UDP {stunPort} → 3478 ·{" "}
                {t("Check DNS and WAN forwarding.", "请检查 DNS 与 WAN 转发规则。")}
              </span>
            </Callout>
          )}
          {linux ? (
            validRelayPorts(port, stunPort) && (
              <Callout variant="warning">
                {http ? (
                  t(
                    `Serve HTTPS on TCP ${port} with a proxy on this host. Forward HTTP/1.1 with Upgrade to http://127.0.0.1:${validLinuxOrigin(originPort, port) ? originPort : "…"}.`,
                    `本机代理在公网 TCP ${port} 提供 HTTPS，保留 HTTP/1.1 Upgrade，转发至 http://127.0.0.1:${validLinuxOrigin(originPort, port) ? originPort : "…"}。`,
                  )
                ) : port === "443" ? (
                  t(
                    "Point DNS to this host and open TCP 80 and 443 for automatic TLS.",
                    "将域名解析到本机，放行 TCP 80 和 443 自动签发证书。",
                  )
                ) : (
                  <>
                    {t(
                      `Open TCP ${port}. Before starting, put the full chain and private key in `,
                      `放行 TCP ${port}。启动前，将完整证书链和私钥放入 `,
                    )}
                    <code className="break-all">
                      /var/lib/headplane-derp/{validRegion(region) ? region : "…"}/certs/
                    </code>
                    {t(" as ", "，分别命名为 ")}
                    <code className="break-all">
                      {validHostname(hostname, server) ? hostname : "derp.example.com"}.crt
                    </code>
                    {t(" and ", " 和 ")}
                    <code className="break-all">
                      {validHostname(hostname, server) ? hostname : "derp.example.com"}.key
                    </code>
                    {t(". Restart after renewal.", "。续期后重启容器。")}
                  </>
                )}
                <span className="mt-1 block">
                  {t(
                    `Allow UDP ${stunPort} directly to this host for STUN.`,
                    `STUN 需要将 UDP ${stunPort} 直接放行到本机。`,
                  )}
                </span>
              </Callout>
            )
          ) : (
            <>
              <SwitchField
                label={t("Use a local DERP archive", "使用本地 DERP 镜像包")}
                checked={offline}
                onCheckedChange={setOffline}
                description={
                  offline ? (
                    t(
                      "Upload the matching derper-<arch>.tar from the v1.102.5 bundle to Files.",
                      "将 v1.102.5 套件中对应架构的 derper-<架构>.tar 上传至 Files 根目录。",
                    )
                  ) : (
                    <code className="break-all">
                      {relayRegistry}/{relayRepository}
                    </code>
                  )
                }
              />
              {!offline && (
                <p className="text-muted">
                  {mode === "hybrid"
                    ? t(
                        "For a new node, start with the client registry. When prompted, switch Container → Config to the registry above and set read-only credentials in a second window. Return to Terminal and press Enter.",
                        "新装节点先使用客户端仓库。终端提示后，在另一窗口将 Container → Config 切换到上方私库并填写只读凭据，回到终端按回车继续。",
                      )
                    : t(
                        "In RouterOS Container → Config, set Registry URL to https://docker.aab.icu and enter read-only credentials. No archive upload is needed.",
                        "在路由器的 Container → Config 将 Registry URL 设为 https://docker.aab.icu，填写只读凭据。无需上传镜像包。",
                      )}
                </p>
              )}
            </>
          )}
          <p className="text-muted">
            {t(
              "Headscale /verify must be reachable over HTTPS. Failed verification denies new connections.",
              "中继通过 HTTPS 访问 Headscale 的 /verify，验证失败会拒绝新连接。",
            )}
          </p>
        </>
      )}
      {withNode && (
        <>
          <details>
            <summary className="focus-ring cursor-pointer py-2 font-medium">
              {t("Client image and direct connections", "节点镜像与 UDP 直连")}
            </summary>
            <div className="flex flex-col gap-3 py-2">
              <SwitchField
                label={t("Pull from Docker Hub", "从 Docker Hub 拉取官方客户端")}
                checked={usePublicImage}
                onCheckedChange={setUsePublicImage}
                description={
                  <code className="text-xs break-all">
                    {usePublicImage ? publicImage : privateImage}
                  </code>
                }
              />
              {!usePublicImage && (
                <Callout variant="warning">
                  {t(
                    "The private registry must mirror this exact Tailscale client image. A Headscale server image cannot enroll a device.",
                    "私有仓库须已同步上方版本的 Tailscale 官方客户端。Headscale 服务端镜像无法用于设备注册。",
                  )}
                </Callout>
              )}
              {usePublicImage && (
                <p className="text-muted">
                  {t(
                    "Use the default Docker Hub registry for online installs. The script keeps the router’s registry settings.",
                    "在线安装使用 RouterOS 默认的 Docker Hub 仓库。脚本不会改动现有仓库设置。",
                  )}
                </p>
              )}
              <p className="text-muted">
                {t(
                  "For offline installation, upload the matching single-platform image archive to Files first. The script prefers tailscale-amd64.tar (CHR), tailscale-arm64.tar, tailscale-arm.tar or tailscale-386.tar and checks the image ID before registration.",
                  "离线安装请先将对应架构的单平台镜像包上传到 Files 根目录。脚本优先读取 tailscale-amd64.tar（CHR）、tailscale-arm64.tar、tailscale-arm.tar 或 tailscale-386.tar，校验镜像 ID 后再注册。",
                )}
              </p>
              <SwitchField
                label={t(
                  "Allow an incoming UDP connection from one peer",
                  "允许指定对端发起 UDP 直连",
                )}
                checked={forward}
                onCheckedChange={setForward}
                description={t(
                  "The installer pins outbound UDP to 41641 and restarts an older client once. Enable forwarding only on the router receiving peer traffic.",
                  "脚本固定出站 UDP 41641，升级旧客户端时会重启一次容器。仅在接收入站连接的路由器上开启转发。",
                )}
              />
              {forward && (
                <>
                  <Input
                    label={t("WAN interface, e.g. ether1", "WAN 接口名，例如 ether1")}
                    value={wan}
                    onChange={setWan}
                    invalid={!!wan && !validWan(wan)}
                    errorMessage={t("Check the WAN interface name.", "请检查 WAN 接口名。")}
                  />
                  <Input
                    label={t("Peer's public IPv4", "对端的公网 IPv4 地址")}
                    value={peer}
                    onChange={setPeer}
                    invalid={!!peer && !validPeer(peer)}
                    errorMessage={t(
                      "Enter one IPv4 address without a port or prefix.",
                      "请填写单个 IPv4 地址，不含端口或掩码。",
                    )}
                  />
                  <p className="text-muted">
                    {t(
                      "Only UDP 41641 from this address on the selected interface is forwarded. Update the two peer rules if the address changes.",
                      "只转发该接口上来自此地址的 UDP 41641 流量。对端公网地址变化时需同步修改两条对端规则。",
                    )}
                  </p>
                </>
              )}
            </div>
          </details>
          {forward && (!validWan(wan) || !validPeer(peer)) && (
            <p role="alert">
              {t("Complete the direct connection settings above.", "请补全上方的 UDP 直连配置。")}
            </p>
          )}
          <p className="text-muted">
            {authKey
              ? t(
                  "This file contains the key. Delete both copies after import.",
                  "文件含明文密钥，导入后请删除本地和路由器上的副本。",
                )
              : t(
                  "For a new node, enter an auth key in the RouterOS terminal during import.",
                  "首次注册节点时，按 RouterOS 终端提示输入认证密钥。",
                )}
          </p>
        </>
      )}
      {tracking && withRelay && (
        <>
          <SwitchField
            label={t("Track this export in DERP", "下载后在 DERP 管理中跟踪")}
            checked={remember}
            onCheckedChange={setRemember}
            description={t(
              "Save the region, hostname, protocol and public ports to Headplane for other operators. This does not publish the region.",
              "将区域、域名、容器协议和公网端口保存到 Headplane，其他管理员可见。不会自动发布。",
            )}
          />
          {mode === "derp" &&
            !linux &&
            remember &&
            (callback ? (
              <SwitchField
                label={t("Report RouterOS installation progress", "回传 RouterOS 安装进度")}
                checked={report}
                onCheckedChange={setReport}
                description={t(
                  "The script sends stage codes only to this HTTPS site for one hour. A new tracked script replaces the previous token. Delete the script after import.",
                  "脚本仅向当前 HTTPS 站点回传阶段和失败标记，有效期 1 小时。重新生成回传脚本会替换旧令牌，导入后请删除脚本。",
                )}
              />
            ) : (
              <p className="text-muted">
                {t(
                  "Open Headplane over HTTPS to enable installer reports.",
                  "通过 HTTPS 打开 Headplane 可启用安装进度回传。",
                )}
              </p>
            ))}
          {tracker.state !== "idle" ? (
            <p role="status">{t("Saving…", "正在保存…")}</p>
          ) : (
            tracker.data &&
            (tracker.data.ok ? (
              <p role="status">
                {publish ? (
                  t(
                    "Saved in DERP. Close to view progress.",
                    "已加入 DERP 跟踪，关闭窗口即可查看进度。",
                  )
                ) : (
                  <Link to="/derp" className="text-accent underline">
                    {t("View progress in DERP", "前往 DERP 管理查看进度")}
                  </Link>
                )}
              </p>
            ) : (
              <Callout variant="error">
                {t("Tracking failed. The file was exported.", "文件已导出，但未能保存跟踪记录。")}
                {Object.values(tracker.data.errors).join(" ")}
              </Callout>
            ))
          )}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          className="min-h-11"
          variant="primary"
          type="button"
          disabled={!ready || tracker.state !== "idle"}
          onClick={() => download(false)}
        >
          <Download className="size-4" />
          {t("Download ", "下载 ")}
          {filename}
        </Button>
        {withRelay && (
          <Button
            className="min-h-11"
            type="button"
            disabled={!validMap || tracker.state !== "idle"}
            onClick={() => download(true)}
          >
            {t("Region YAML", "下载区域 YAML")}
          </Button>
        )}
      </div>
      {failed && (
        <Callout variant="error">
          {t(
            "Check the inputs and browser download permissions.",
            "下载失败，请检查输入和浏览器下载权限。",
          )}
        </Callout>
      )}
      {linux ? (
        <>
          <p className="text-muted break-words">
            {t(
              "Upload the script to a Linux host with Docker. Sign in with read-only access if needed to pull ",
              "将脚本上传到已安装 Docker 的 Linux 主机。如需拉取权限，请用只读账号登录镜像仓库。镜像为 ",
            )}
            <code className="break-all">{linuxImage}</code>
          </p>
          <CodeBlock className="whitespace-pre-wrap">{`sudo docker login ${linuxRegistry}\nsudo bash ${filename}`}</CodeBlock>
        </>
      ) : (
        <>
          <p className="text-muted">
            {t(
              "Enable containers, upload the script to Files, then run in Terminal. Storage is selected automatically.",
              "启用容器，将脚本上传到 Files 根目录，在终端执行下方命令。脚本会自动选盘。",
            )}
          </p>
          <CodeBlock>{`/import file-name=${filename}`}</CodeBlock>
        </>
      )}
      {withRelay &&
        publish &&
        validMap &&
        publish({ platform, hostname, region, port, stunPort, protocol })}
      {withRelay && !publish && (
        <p className="text-muted">
          {t(
            "Test HTTPS and STUN externally. Publish the region in DERP or mount the YAML, append its path to derp.paths and restart Headscale. Check with tailscale netcheck.",
            "从外网验证 HTTPS 和 STUN 后，在 DERP 管理中发布，或将区域 YAML 挂载到 Headscale，在 derp.paths 追加路径并重启。用 tailscale netcheck 检查区域。",
          )}
        </p>
      )}
    </div>
  );
}
