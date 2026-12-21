import { Plus } from "lucide-react";
import { useState } from "react";

import ActionDialog from "~/components/action-dialog";
import Button from "~/components/button";
import Callout from "~/components/callout";
import {
  Dialog,
  DialogTitle,
  DialogDescription,
  DialogClose,
  DialogActions,
} from "~/components/dialog";
import Input from "~/components/input";
import PageError from "~/components/page-error";
import PageHeader from "~/components/page-header";
import { SetupForm, type RelayFields } from "~/routes/settings/auth-keys/dialogs/mikrotik-setup";
import { useTranslation } from "~/utils/i18n";
import { relayRegion } from "~/utils/mikrotik-deployment";
import { toastClientAction } from "~/utils/toast";

import type { Route } from "./+types/overview";
import Diagnostics from "./diagnostics";
import { loader, action } from "./management";

export { loader, action };
export const clientAction = toastClientAction;
export const ErrorBoundary = PageError;

type Data = Route.ComponentProps["loaderData"];
type Region = Data["regions"][number];

function availableRegionIds(data: Data) {
  const used = new Set(data.regions.map((r) => r.id));
  const reservedCodes = new Set(data.regions.map((r) => r.code.toLowerCase()));
  const tracked = new Set(data.deployments.map((row) => row.region));
  return Array.from({ length: 100 }, (_, i) => 900 + i).filter(
    (id) =>
      !used.has(id) &&
      !tracked.has(id) &&
      !reservedCodes.has(relayRegion(id).code) &&
      !reservedCodes.has(relayRegion(id, "linux").code),
  );
}

function RelayDialog({
  data,
  existing,
  draft,
}: {
  data: Data;
  existing?: Region;
  draft?: Data["deployments"][number];
}) {
  const { t } = useTranslation();
  const free = availableRegionIds(data)[0];
  const saved =
    draft ??
    data.deployments.find(
      (row) =>
        row.region === existing?.id &&
        row.hostname === existing.hostname &&
        row.port === existing.port &&
        row.stunPort === existing.stunPort,
    );
  const initial: RelayFields = {
    platform:
      saved?.platform ??
      (existing && existing.code === relayRegion(existing.id, "linux").code ? "linux" : "mikrotik"),
    protocol: saved?.protocol,
    hostname: existing?.hostname ?? draft?.hostname ?? "",
    region: String(existing?.id ?? draft?.region ?? free ?? ""),
    port: String(existing?.port ?? draft?.port ?? 8443),
    stunPort: String(existing?.stunPort ?? draft?.stunPort ?? 3478),
  };
  const title = draft
    ? t("Configure / export", "配置 / 导出")
    : existing
      ? t("Edit relay", "编辑中继")
      : t("Add DERP relay", "添加 DERP 中继");
  function publish(fields: RelayFields) {
    if (!data.writable)
      return (
        <p className="text-muted">
          {t(
            "Mount the YAML on Headscale, append its path to derp.paths and restart Headscale.",
            "将区域 YAML 挂载到 Headscale，在 derp.paths 追加路径并重启 Headscale。",
          )}
        </p>
      );
    if (!/^9[0-9]{2}$/.test(fields.region))
      return (
        <Callout variant="warning">
          {t(
            "Policy regions require IDs 900–999. Other IDs are for YAML export only.",
            "策略区域 ID 限定为 900–999，其他 ID 只能导出 YAML。",
          )}
        </Callout>
      );
    if (
      !existing &&
      data.regions.some(
        (r) =>
          r.id === Number(fields.region) ||
          r.code.toLowerCase() === relayRegion(fields.region, fields.platform).code,
      )
    )
      return (
        <Callout variant="warning">
          {t("Region ID or code already in use.", "该区域 ID 或代码已被占用，请选择其他 ID。")}
        </Callout>
      );
    if (/(^|\.)tailscale\.com$/.test(fields.hostname))
      return (
        <Callout variant="warning">
          {t("Choose a hostname outside tailscale.com.", "请使用 tailscale.com 以外的域名。")}
        </Callout>
      );
    const label = existing
      ? t("Update DERP Map", "更新 DERP Map")
      : t("Publish to DERP Map", "发布到 DERP Map");
    const canPort80 =
      fields.protocol !== "http" &&
      (existing && existing.port === Number(fields.port)
        ? existing.canPort80 === true
        : fields.port === "443");
    return (
      <div className="border-line mt-1 flex flex-col gap-2 border-t pt-4">
        <p className="text-muted">
          {t(
            "Publish after verifying external HTTPS and STUN. Deployment and policy changes are separate.",
            "请在外网验证 HTTPS 和 STUN 后再发布。下载脚本不会修改策略，发布也不会安装中继。",
          )}
        </p>
        <ActionDialog
          title={label}
          intent={existing ? "update" : "create"}
          fields={{ ...fields, revision: data.revision, canPort80: String(canPort80) }}
          submitLabel={t("Confirm and publish", "确认发布")}
          trigger={
            <Button variant="primary" className="min-h-11">
              {label}
            </Button>
          }
          description={t(
            "This changes the Headscale policy for all connected devices.",
            "此操作将更新 Headscale 策略，影响所有已连接设备。",
          )}
        >
          <p className="break-all">
            {t("Region", "区域")} {fields.region} · {fields.hostname}
            <br />
            TCP {fields.port} · UDP {fields.stunPort}
          </p>
        </ActionDialog>
      </div>
    );
  }
  return (
    <Dialog
      trigger={
        draft ? (
          <Button className="min-h-11">{title}</Button>
        ) : existing ? (
          <Button className="min-h-11">{t("Edit / export", "编辑 / 导出")}</Button>
        ) : (
          <Button className="min-h-11">
            <Plus className="size-4" />
            {title}
          </Button>
        )
      }
    >
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription>
        {t(
          "Choose a platform to download the installer and region YAML. No auth key is required.",
          "选择部署平台，下载中继安装脚本和区域 YAML，无需注册密钥。",
        )}
      </DialogDescription>
      <SetupForm
        authKey={null}
        url={data.url}
        fixedMode="derp"
        initial={initial}
        lockRegion={!!existing}
        publish={publish}
      />
      <DialogActions>
        <DialogClose render={<Button>{t("Close", "关闭")}</Button>} />
      </DialogActions>
    </Dialog>
  );
}

const reasons: Record<string, string> = {
  "An existing ACL policy is required. Check the Headscale policy API.":
    "未读取到已有的 ACL 策略，请检查 Headscale 策略接口。",
  "The ACL policy is read-only.": "当前 ACL 策略为只读。",
  "This Headscale version does not support derpMap policies.":
    "当前 Headscale 版本不支持通过策略管理 DERP Map。",
  "The current DERP map is unavailable. Region conflicts cannot be checked.":
    "暂时无法读取当前 DERP Map，无法检查区域冲突。",
  "The reported DERP map has duplicate region IDs.": "当前 DERP Map 存在重复的区域 ID。",
  "You need network and policy write access to edit regions.": "编辑区域需要网络和策略的写入权限。",
};

export default function Page({ loaderData: data }: Route.ComponentProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");

  const labels = {
    policy: t("Policy", "策略"),
    embedded: t("Embedded", "内置"),
    reported: t("Reported", "已上报"),
  };
  const live = new Map(data.observed.map((row) => [row.id, row]));
  function regionStatus(id: number) {
    const entry = live.get(id);
    if (!entry)
      return data.source === "headscale" || data.source === "agent"
        ? t("ID not seen", "地图未收录")
        : t("Map unavailable", "地图不可用");
    if (!entry.servers) return t("No servers", "无服务器配置");
    if (entry.noMeasure) return t("Measurements disabled", "已禁用测速");
    if (data.source !== "headscale") return t("Seen by Agent", "Agent 已收录");
    return entry.sample
      ? t(entry.sample.count + " devices reported latency", entry.sample.count + " 台设备上报测速")
      : t("No samples yet", "暂无测速样本");
  }
  const freeIds = availableRegionIds(data);
  const filtered = data.regions.filter((r) =>
    [r.id, r.name, r.code, r.hostname].join(" ").toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <PageHeader
        title={t("DERP management", "DERP 管理")}
        description={t(
          "Track relay deployments, check public endpoints and manage regions.",
          "跟踪中继安装、检查公网连通性并管理区域。纯中继不会出现在机器列表中。",
        )}
        actions={<RelayDialog key={data.revision} data={data} />}
      />
      <Diagnostics
        data={data}
        configure={(row) => <RelayDialog key={data.revision} data={data} draft={row} />}
      />
      {data.reason && data.publishMode !== "file" && (
        <Callout variant="warning">
          {t(data.reason, reasons[data.reason] ?? data.reason)}{" "}
          {t("Local script and YAML export remain available.", "仍可生成脚本和区域 YAML。")}
        </Callout>
      )}
      <div className="mt-5 mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold">
          DERP Map{" "}
          <span className="text-muted ml-1 font-normal">
            {filtered.length} / {data.regions.length}
          </span>
        </h2>
        <div className="flex min-w-0 items-center gap-2">
          <Input
            label={t("Search regions", "搜索区域")}
            labelHidden
            placeholder={t("Region, ID or hostname", "搜索区域、ID 或域名")}
            value={query}
            onChange={setQuery}
          />
        </div>
      </div>
      <p className="text-muted mb-3 text-sm">
        {data.source === "agent" || data.source === "headscale"
          ? t(
              freeIds.length + " available IDs in 900–999. ",
              "900–999 中有 " + freeIds.length + " 个空闲编号。 ",
            )
          : null}
        {data.publishMode === "file" &&
          t(
            "File publication requires a Headscale restart. ",
            "当前通过文件发布，添加区域时需重启 Headscale。 ",
          )}
        {t(
          "Only single-node policy regions can be edited here. Configured and embedded relays stay under server control.",
          "此处仅可编辑受支持的单节点策略区域。配置文件、上游和内置中继由服务器管理。",
        )}
      </p>
      <ul className="divide-line border-line divide-y border-y">
        {filtered.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-4 text-sm">
            <div className="min-w-0 flex-1 basis-44">
              <div className="font-medium break-words">{r.name || r.code}</div>
              <div className="text-muted mt-1 text-xs">
                #{r.id} · {r.code} · {labels[r.source]}
              </div>
            </div>
            <div className="min-w-0 flex-1 basis-48">
              <div className="break-all">
                {r.hostname ??
                  t(
                    `${r.servers} ${r.servers === 1 ? "server" : "servers"}`,
                    `${r.servers} 台中继服务器`,
                  )}
              </div>
              {r.hostname && (
                <div className="text-muted mt-1 text-xs">
                  TCP {r.port ?? 443} · UDP {r.stunPort ?? 3478}
                </div>
              )}
            </div>
            <div className="text-muted min-w-0 flex-1 basis-36">{regionStatus(r.id)}</div>
            {data.writable && r.editable && r.source === "policy" ? (
              <div key={data.revision} className="flex items-center gap-2">
                <RelayDialog data={data} existing={r} />
                <ActionDialog
                  title={t("Remove policy region?", "移除策略区域？")}
                  submitLabel={t("Remove", "移除")}
                  isDestructive
                  intent="remove"
                  fields={{ revision: data.revision, region: String(r.id) }}
                  trigger={
                    <Button className="min-h-11" variant="ghost">
                      {t("Remove", "移除")}
                    </Button>
                  }
                  description={t(
                    `Remove region ${r.id} from the policy? A configured region with this ID may become visible again. The relay keeps running.`,
                    `从策略中移除区域 ${r.id}？同 ID 的配置文件区域可能重新生效。此操作不会删除中继容器。`,
                  )}
                />
              </div>
            ) : (
              <span className="text-muted text-xs">{t("Read only", "只读")}</span>
            )}
          </li>
        ))}
      </ul>
      {!filtered.length && (
        <p className="text-muted py-8 text-center text-sm">
          {query
            ? t("No matching regions.", "没有匹配的区域。")
            : t(
                "No regions reported. Check the Headscale reports API or the Agent. You can still export a relay.",
                "暂无区域数据。请检查 Headscale 报告接口或 Agent，仍可添加中继并导出配置。",
              )}
        </p>
      )}
    </>
  );
}
