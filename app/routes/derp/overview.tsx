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
import Switch from "~/components/switch";
import { SetupForm, type RelayFields } from "~/routes/settings/auth-keys/dialogs/mikrotik-setup";
import { useTranslation } from "~/utils/i18n";
import { relayRegion } from "~/utils/mikrotik-deployment";
import { toastClientAction } from "~/utils/toast";

import type { Route } from "./+types/overview";
import Diagnostics from "./diagnostics";
import { loader, action } from "./management";
import Preferences from "./preferences";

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

const officialUrl = "https://controlplane.tailscale.com/derpmap/default";

function OfficialSourceCard({ official }: { official: Data["officialSource"] }) {
  const { t } = useTranslation();
  const [pendingTarget, setPendingTarget] = useState<boolean | null>(null);
  const disabling = pendingTarget === false;
  const blocked = official.enabled === true && !official.canDisable;
  const switchDisabled = !official.canToggle || blocked;

  const reasonText = {
    permission: t(
      "Network and policy write access is required to change the official DERP source.",
      "修改官方 DERP 源需要网络和策略写入权限。",
    ),
    unmounted: t(
      "Headscale configuration is not mounted, so derp.urls cannot be read or changed here.",
      "未挂载 Headscale 配置文件，无法在此读取或修改 derp.urls。",
    ),
    readonly: t(
      "Headscale configuration is read-only. Edit derp.urls manually to change the official source.",
      "Headscale 配置文件为只读，请手动修改 derp.urls。",
    ),
    changed: t(
      "Headscale configuration changed outside Headplane. Restart Headplane before editing derp.urls.",
      "检测到 Headscale 配置文件在外部被修改，请重启 Headplane 后再修改 derp.urls。",
    ),
    malformed: t(
      "Headscale derp.urls has an unsupported format. Inspect the configuration file manually.",
      "Headscale 配置中的 derp.urls 格式不受支持，请手动检查配置文件。",
    ),
  };

  return (
    <section
      aria-labelledby="official-derp-source"
      className="bg-surface border-line mb-5 rounded-lg border p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="official-derp-source" className="text-base font-semibold">
              {t("Tailscale official DERP source", "Tailscale 官方 DERP 源")}
            </h2>
            <span className="text-muted text-xs">
              {official.enabled === true
                ? t("Enabled", "已启用")
                : official.enabled === false
                  ? t("Disabled", "已停用")
                  : t("Unavailable", "不可用")}
            </span>
          </div>
          <p className="text-muted mt-1 font-mono text-xs break-all">{officialUrl}</p>
          <p className="text-muted mt-2 text-sm">
            {official.reason
              ? reasonText[official.reason]
              : blocked
                ? t(
                    "Configure at least one custom or embedded DERP region before disabling the official source, or Headscale cannot start.",
                    "关闭官方源前，请先配置至少一个自建 DERP（策略区域、derp.paths、自定义 derp.urls 或内置 DERP），否则 Headscale 无法启动。",
                  )
                : official.enabled
                  ? official.autoRestart
                    ? t(
                        "Disable to remove Tailscale's official DERP map from derp.urls and use only custom or embedded relays. Restarts Headscale.",
                        "关闭后将从 derp.urls 移除 Tailscale 官方地图，仅使用自建或自定义中继。切换后会自动重启 Headscale。",
                      )
                    : t(
                        "Disable to remove Tailscale's official DERP map from derp.urls and use only custom or embedded relays. Restart Headscale manually to apply.",
                        "关闭后将从 derp.urls 移除 Tailscale 官方地图，仅使用自建或自定义中继。保存后需手动重启 Headscale 生效。",
                      )
                  : official.autoRestart
                    ? t(
                        "Official Tailscale relays are off. Enable to restore the default DERP map in derp.urls and restart Headscale.",
                        "已停用 Tailscale 官方中继，当前仅使用自建或自定义中继。开启后将恢复官方地图并重启 Headscale。",
                      )
                    : t(
                        "Official Tailscale relays are off. Enable to restore the default DERP map in derp.urls, then restart Headscale manually.",
                        "已停用 Tailscale 官方中继，当前仅使用自建或自定义中继。开启并保存后需手动重启 Headscale 生效。",
                      )}
          </p>
          {official.customUrls > 0 && (
            <p className="text-muted mt-1 text-xs">
              {t(
                `Keeping ${official.customUrls} custom ${official.customUrls === 1 ? "URL" : "URLs"} in derp.urls.`,
                `同时保留 derp.urls 中的 ${official.customUrls} 个自定义地址。`,
              )}
            </p>
          )}
          {official.policyOmitsDefaults && (
            <p className="text-muted mt-1 text-xs">
              {t(
                "ACL policy sets OmitDefaultRegions, so all default and configured regions are currently hidden from clients.",
                "当前 ACL 策略已启用 OmitDefaultRegions，所有默认及配置文件区域均已被策略隐藏。",
              )}
            </p>
          )}
        </div>
        <div className="flex items-center pt-0.5">
          <Switch
            checked={official.enabled === true}
            disabled={switchDisabled}
            label={t("Tailscale official DERP source", "Tailscale 官方 DERP 源")}
            onCheckedChange={(checked) => setPendingTarget(checked)}
          />
        </div>
      </div>
      <ActionDialog
        open={pendingTarget !== null}
        onOpenChange={(open) => {
          if (!open) setPendingTarget(null);
        }}
        title={
          disabling
            ? t("Disable official DERP source?", "关闭官方 DERP 源？")
            : t("Enable official DERP source?", "启用官方 DERP 源？")
        }
        description={
          disabling
            ? official.autoRestart
              ? t(
                  "Remove Tailscale's official DERP URL from derp.urls and restart Headscale. This briefly interrupts the control service. Ensure your custom or embedded relay is reachable.",
                  "将从 derp.urls 移除 Tailscale 官方地址并重启 Headscale，控制服务会短暂中断。关闭后客户端将不再使用官方中继，请确认自建 DERP 正常可用。",
                )
              : t(
                  "Remove Tailscale's official DERP URL from derp.urls. Restart Headscale manually to apply. Ensure your custom or embedded relay is reachable.",
                  "将从 derp.urls 移除 Tailscale 官方地址，需手动重启 Headscale 生效。关闭后客户端将不再使用官方中继，请确认自建 DERP 正常可用。",
                )
            : official.autoRestart
              ? t(
                  "Add Tailscale's official DERP URL back to derp.urls and restart Headscale. This briefly interrupts the control service.",
                  "将在 derp.urls 中重新加入 Tailscale 官方地址并重启 Headscale，控制服务会短暂中断。",
                )
              : t(
                  "Add Tailscale's official DERP URL back to derp.urls. Restart Headscale manually to apply.",
                  "将在 derp.urls 中重新加入 Tailscale 官方地址，需手动重启 Headscale 生效。",
                )
        }
        intent="toggleOfficialSource"
        fields={{
          enabled: String(pendingTarget ?? false),
          revision: official.revision,
        }}
        isDestructive={disabling}
        submitLabel={
          disabling
            ? official.autoRestart
              ? t("Disable and restart Headscale", "确认关闭并重启 Headscale")
              : t("Confirm disable", "确认关闭")
            : official.autoRestart
              ? t("Enable and restart Headscale", "确认启用并重启 Headscale")
              : t("Confirm enable", "确认启用")
        }
      >
        <p className="text-muted font-mono text-xs break-all">
          {disabling ? "− " : "+ "}
          {officialUrl}
        </p>
      </ActionDialog>
    </section>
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
      <Preferences data={data} />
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
      <OfficialSourceCard official={data.officialSource} />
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
