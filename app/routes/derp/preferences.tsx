import { FileInput, SlidersHorizontal } from "lucide-react";
import { useState } from "react";

import ActionDialog from "~/components/action-dialog";
import Button from "~/components/button";
import Callout from "~/components/callout";
import Input from "~/components/input";
import { useTranslation } from "~/utils/i18n";

import type { Route } from "./+types/overview";

type Data = Route.ComponentProps["loaderData"];

export default function Preferences({ data }: { data: Data }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const plan = data.importPlan;
  const devices = data.devices.filter((d) =>
    [d.name, d.address, d.id].join(" ").toLowerCase().includes(query.trim().toLowerCase()),
  );
  const choices = data.observed.filter((r) => r.canPrefer);
  const automatic = t("Automatic · weighted latency", "自动 · 按权重和延迟");
  const regionName = (id: number) =>
    "#" + id + " · " + (data.regions.find((r) => r.id === id)?.code || t("Unavailable", "不可用"));
  const scores = Object.entries(data.scores);
  return (
    <section
      className="bg-surface border-line mb-5 rounded-lg border p-4"
      aria-labelledby="derp-preferences"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="derp-preferences" className="flex items-center gap-2 text-base font-semibold">
          <SlidersHorizontal className="size-4" />
          {t("Device relay preferences", "设备首选中继")}
        </h2>
        {plan && (
          <ActionDialog
            key={plan.revision}
            title={t("Import DERP files into the database?", "将 DERP 文件导入数据库？")}
            intent="importDerp"
            fields={{ revision: plan.revision }}
            trigger={
              <Button className="min-h-11">
                <FileInput className="size-4" />
                {t("Preview import", "预览文件导入")}
              </Button>
            }
            submitLabel={t("Import into database", "导入数据库")}
            description={t(
              "Copy missing entries into the current policy. Files stay mounted. Database entries take precedence.",
              "仅将新增项写入当前策略。原文件继续挂载，同一编号优先使用数据库配置。",
            )}
          >
            <div className="space-y-3 text-sm">
              <p className="text-muted break-all">{plan.files.join(" · ")}</p>
              {plan.regions.map((id) => (
                <div key={id}>
                  <p className="font-medium">{regionName(id)}</p>
                  {plan.endpoints[id].map((endpoint, index) => (
                    <p key={index} className="text-muted mt-1 break-all">
                      {endpoint}
                    </p>
                  ))}
                </div>
              ))}
              {Object.entries(plan.scores).map(([id, value]) => (
                <p key={id}>
                  #{id} · {t("Weight", "权重")} × {value}
                </p>
              ))}
              {!data.supportsPreferences && (
                <p>{t("Weights stay in files on this server.", "当前版本的权重仍由文件管理。")}</p>
              )}
            </div>
          </ActionDialog>
        )}
      </div>
      {data.importError && (
        <Callout variant="warning">
          {t("Cannot import files. ", "暂时无法导入文件。 ")}
          {data.importError}
        </Callout>
      )}
      {scores.length > 0 && (
        <p className="text-muted mt-2 text-sm">
          {t("Database weights", "数据库权重")}　
          {scores.map(([key, score]) => "#" + key + " × " + score).join("　")}
        </p>
      )}
      {!data.supportsPreferences ? (
        <p className="text-muted mt-2 text-sm">
          {t(
            "Device preferences require a compatible Headscale DIY server and live reports.",
            "单独指定中继需要支持此功能的 Headscale DIY 和实时上报接口。",
          )}
        </p>
      ) : (
        <>
          <p className="text-muted mt-1 text-sm">
            {t(
              "Automatic uses weighted latency. A preferred region keeps alternatives available. Direct connections are unaffected.",
              "默认按权重和延迟自动选择。手动首选仍可切换到备用区域，不影响直连。",
            )}
          </p>
          {data.devices.length > 5 && (
            <div className="mt-3">
              <Input
                label={t("Search devices", "搜索设备")}
                labelHidden
                placeholder={t("Device name, IP or ID", "设备名、IP 或编号")}
                value={query}
                onChange={setQuery}
              />
            </div>
          )}
          <ul className="divide-line mt-2 max-h-96 divide-y overflow-y-auto">
            {devices.map((d) => (
              <li
                key={d.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3 text-sm sm:grid-cols-[1fr_1fr_auto]"
              >
                <div className="min-w-0">
                  <div className="font-medium break-all">{d.name}</div>
                  <div className="text-muted mt-1 text-xs">
                    {d.address} · {d.online ? t("Online", "在线") : t("Offline", "离线")}
                  </div>
                </div>
                <div className="col-start-1 min-w-0 break-words sm:col-start-2">
                  <div>{d.preference ? regionName(d.preference) : automatic}</div>
                  <div className="text-muted mt-1 text-xs">
                    {t("Last reported", "最近上报")} ·{" "}
                    {d.home ? regionName(d.home) : t("Unknown", "暂无")}
                  </div>
                </div>
                {data.writable && (
                  <ActionDialog
                    key={data.revision}
                    intent="preferDerp"
                    title={t("Choose relay for ", "选择首选中继 · ") + d.name}
                    submitLabel={t("Save preference", "保存选择")}
                    fields={{ revision: data.revision, node: d.id }}
                    trigger={
                      <Button
                        aria-label={t("Choose relay for ", "选择中继 · ") + d.name}
                        className="col-start-2 row-span-2 row-start-1 min-h-11 sm:col-start-3 sm:row-span-1"
                      >
                        {t("Choose relay", "选择中继")}
                      </Button>
                    }
                  >
                    <label className="flex flex-col gap-2 text-sm">
                      {t("Preferred region", "首选区域")}
                      <select
                        className="border-line-strong bg-surface min-h-11 w-full rounded-md border px-3"
                        name="region"
                        defaultValue={
                          choices.some((r) => r.id === d.preference) ? String(d.preference) : "auto"
                        }
                      >
                        <option value="auto">{automatic}</option>
                        {choices.map((r) => (
                          <option key={r.id} value={r.id}>
                            {regionName(r.id)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p className="text-muted text-sm">
                      {t(
                        "Only this device changes. It may take another latency check to switch.",
                        "仅对此设备生效。客户端可能在下次测速后切换。",
                      )}
                    </p>
                  </ActionDialog>
                )}
              </li>
            ))}
          </ul>
          {!devices.length && (
            <p className="text-muted py-3 text-sm">
              {query
                ? t("No matches", "没有匹配的设备")
                : t("No registered devices", "暂无已注册设备")}
            </p>
          )}
        </>
      )}
    </section>
  );
}
