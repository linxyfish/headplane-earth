import { Download } from "lucide-react";
import { useState } from "react";

import Button from "~/components/button";
import Callout from "~/components/callout";
import CodeBlock from "~/components/code-block";
import Input from "~/components/input";
import { SwitchField } from "~/components/switch";
import { useTranslation } from "~/utils/i18n";
import {
  buildMikroTikScript,
  privateImage,
  publicImage,
  validPeer,
  validServer,
  validWan,
} from "~/utils/mikrotik";

export default function MikroTikSetup({ authKey, url }: { authKey: string; url: string }) {
  const { t } = useTranslation();
  const [server, setServer] = useState(url);
  const [usePublicImage, setUsePublicImage] = useState(true);
  const [forward, setForward] = useState(false);
  const [wan, setWan] = useState("");
  const [peer, setPeer] = useState("");
  const [failed, setFailed] = useState(false);

  function download() {
    setFailed(false);
    try {
      const script = buildMikroTikScript({
        key: authKey,
        server,
        usePublicImage,
        direct: forward ? { wan, peer } : undefined,
      });
      const link = document.createElement("a");
      link.download = "headscale.rsc";
      link.href = URL.createObjectURL(new Blob([script], { type: "text/plain;charset=utf-8" }));
      try {
        link.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      }
    } catch {
      setFailed(true);
    }
  }

  return (
    <details className="border-line border-t">
      <summary className="focus-ring min-h-11 cursor-pointer py-3 font-medium">
        {t("MikroTik RouterOS setup (.rsc)", "MikroTik 一键配置（.rsc）")}
      </summary>
      <div className="flex flex-col gap-3">
        <Input
          label={t("Headscale URL reachable from the router", "路由器可访问的 Headscale 地址")}
          value={server}
          onChange={setServer}
          invalid={!validServer(server)}
          errorMessage={t(
            "Enter an HTTP or HTTPS URL without credentials, query or fragment.",
            "请填写 HTTP 或 HTTPS 地址，不含凭据、查询参数或片段。",
          )}
        />
        <p className="text-muted">
          {t(
            "RouterOS installs at the root of the writable disk with the most free space, falling back to persistent internal storage.",
            "导入时自动选择剩余空间最大的可写磁盘，安装在该盘根目录。没有可用外盘时使用内置持久存储。",
          )}
        </p>
        <SwitchField
          label={t("Pull from Docker Hub", "从 Docker Hub 拉取官方客户端")}
          checked={usePublicImage}
          onCheckedChange={setUsePublicImage}
          description={
            <code className="text-xs break-all">{usePublicImage ? publicImage : privateImage}</code>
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
          label={t("Allow an incoming UDP connection from one peer", "允许指定对端发起 UDP 直连")}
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
        <Button
          variant="primary"
          type="button"
          disabled={!validServer(server) || (forward && (!validWan(wan) || !validPeer(peer)))}
          onClick={download}
        >
          <Download className="size-4" />
          {t("Download headscale.rsc", "下载 headscale.rsc")}
        </Button>
        {failed && (
          <Callout variant="error">
            {t(
              "Download failed. Check the key and browser permissions.",
              "下载失败，请检查密钥及浏览器下载权限。",
            )}
          </Callout>
        )}
        <p className="text-muted">
          {t(
            "Enable containers on RouterOS 7.24+, upload the file to Files and run the command below. The file contains the key. Delete both copies after import.",
            "在 RouterOS 7.24 及以上版本启用容器，上传到 Files 后执行下方命令。文件含明文密钥，导入后请删除本地和路由器上的副本。",
          )}
        </p>
        <CodeBlock>/import file-name=headscale.rsc</CodeBlock>
      </div>
    </details>
  );
}
