import { Download } from "lucide-react";
import { useState } from "react";

import Button from "~/components/button";
import Callout from "~/components/callout";
import CodeBlock from "~/components/code-block";
import Input from "~/components/input";
import { SwitchField } from "~/components/switch";
import { useTranslation } from "~/utils/i18n";
import { buildMikroTikScript, privateImage, publicImage, validServer } from "~/utils/mikrotik";

export default function MikroTikSetup({ authKey, url }: { authKey: string; url: string }) {
  const { t } = useTranslation();
  const [server, setServer] = useState(url);
  const [usePublicImage, setUsePublicImage] = useState(false);
  const [failed, setFailed] = useState(false);

  function download() {
    setFailed(false);
    try {
      const script = buildMikroTikScript({ key: authKey, server, usePublicImage });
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
          label={t("Use the official Tailscale image", "使用 Tailscale 官方镜像")}
          checked={usePublicImage}
          onCheckedChange={setUsePublicImage}
          description={
            <code className="text-xs break-all">{usePublicImage ? publicImage : privateImage}</code>
          }
        />
        {!usePublicImage && (
          <Callout variant="warning">
            {t(
              "Set the RouterOS registry to https://docker-hk.aab.icu and configure its credentials. Use the official image if the private image lacks Tailscale containerboot.",
              "请在 RouterOS 配置仓库 https://docker-hk.aab.icu 和登录凭据。若私有镜像未集成 Tailscale 客户端，请切换到官方镜像。",
            )}
          </Callout>
        )}
        {usePublicImage && (
          <p className="text-muted">
            {t(
              "Use the default Docker Hub registry in RouterOS.",
              "请确认 RouterOS 使用默认的 Docker Hub 仓库。",
            )}
          </p>
        )}
        <Button variant="primary" type="button" disabled={!validServer(server)} onClick={download}>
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
