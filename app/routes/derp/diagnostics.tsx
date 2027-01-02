import {
  Activity,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleMinus,
  RefreshCw,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useFetcher, useRevalidator } from "react-router";

import ActionDialog from "~/components/action-dialog";
import Button from "~/components/button";
import Callout from "~/components/callout";
import Input from "~/components/input";
import Select from "~/components/select";
import { checkedRelay, validDerpHost } from "~/utils/derp-policy";
import type { ActionResult } from "~/utils/form";
import { useTranslation } from "~/utils/i18n";
import { relayRegion, validRegion, validRelayPorts } from "~/utils/mikrotik-deployment";

import type { Route } from "./+types/overview";

type Data = Route.ComponentProps["loaderData"];
type RecordRow = Data["deployments"][number];
function values(row: RecordRow) {
  return {
    hostname: row.hostname,
    region: String(row.region),
    port: String(row.port),
    stunPort: String(row.stunPort),
  };
}
const markers = {
  ok: [CircleCheck, "text-ok"],
  error: [CircleAlert, "text-bad"],
  warning: [CircleAlert, "text-warn"],
  pending: [CircleDashed, "text-muted"],
  skipped: [CircleMinus, "text-muted"],
} as const;
function Step({
  status,
  label,
  children,
}: {
  status: keyof typeof markers;
  label: string;
  children: ReactNode;
}) {
  const [Icon, color] = markers[status];
  const { t } = useTranslation();
  const state = {
    ok: t("Passed", "通过"),
    error: t("Failed", "失败"),
    warning: t("Attention", "注意"),
    pending: t("Pending", "待确认"),
    skipped: t("Skipped", "跳过"),
  };
  return (
    <li className="grid grid-cols-[20px_1fr] items-start gap-x-2 gap-y-1 py-3 md:grid-cols-[20px_10rem_1fr]">
      <Icon className={"mt-0.5 size-4 " + color} aria-hidden />
      <span className="font-medium">
        {label}
        <span className="sr-only"> · {state[status]}</span>
      </span>
      <span
        className={
          "col-start-2 break-words md:col-start-3 " +
          (status === "error" ? "text-bad" : "text-muted")
        }
      >
        {children}
      </span>
    </li>
  );
}
function Milestones({ data, row }: { data: Data; row: RecordRow }) {
  const { t, locale } = useTranslation();
  const stages = [
    t("Waiting for import", "等待导入"),
    t("Preflight", "检查环境"),
    t("Image verification", "拉取和校验镜像"),
    t("Container startup", "启动容器"),
    t("Port forwarding", "配置端口转发"),
    t("Import complete", "导入完成"),
  ];
  const hints = [
    "",
    t(
      "Check registry, WAN, disk, certificates and ports.",
      "检查仓库、WAN、磁盘、证书文件与端口冲突。",
    ),
    t("Check credentials, architecture and free space.", "检查仓库凭据、镜像架构和剩余空间。"),
    t("Check hp-derper logs and mounts.", "检查 hp-derper 日志和证书挂载。"),
    t("Check WAN and destination NAT rules.", "检查 WAN 和目标 NAT 规则。"),
  ];
  const expired = row.expires !== null && row.expires <= data.refreshed;
  const region = data.regions.find((r) => r.id === row.region);
  const observed = data.observed.find((r) => r.id === row.region);
  const missing = data.source !== "headscale" && data.source !== "agent";
  const conflict =
    region?.source === "embedded" ||
    (region?.source === "policy" &&
      (!region.servers ||
        (region.hostname &&
          (region.hostname !== row.hostname ||
            region.port !== row.port ||
            region.stunPort !== row.stunPort))));
  const sample = observed?.sample;
  const titles = {
    dns: "DNS",
    tls: "TLS · TCP " + row.port,
    https: "DERP · HTTPS",
    stun: "STUN · UDP " + row.stunPort,
  };
  return (
    <ol className="divide-line divide-y text-base">
      {row.platform === "mikrotik" && (
        <Step
          label="RouterOS"
          status={row.failed ? "error" : expired ? "warning" : row.stage === 5 ? "ok" : "pending"}
        >
          {row.stage === 0 && !row.expires ? (
            t(
              "No installer report. Check existing relays directly.",
              "无安装回报。已安装的中继可以直接自检。",
            )
          ) : (
            <>
              {row.stage}/5 · {stages[row.stage]}{" "}
              {row.failed && t("failed. " + hints[row.stage], "失败。" + hints[row.stage])}
              {expired &&
                t(
                  " · Reporting expired. Check the router terminal.",
                  " · 回传已过期，请查看路由器终端。",
                )}
              {row.stage === 0 &&
                !expired &&
                t(
                  " · Verify HTTPS access to Headplane.",
                  " · 若导入后仍无回报，请检查路由器能否通过 HTTPS 访问 Headplane。",
                )}
              {row.stage === 5 &&
                !row.failed &&
                t(
                  " · Verify public reachability separately.",
                  " · 导入时容器已启动，公网状态请以自检为准。",
                )}
            </>
          )}
        </Step>
      )}
      {row.result ? (
        (Object.keys(titles) as (keyof typeof titles)[]).map((key) => {
          const item = row.result![key];
          return (
            <Step key={key} label={titles[key]} status={item.status}>
              {t(item.detailEn, item.detail)}{" "}
              {item.ms !== undefined && <span className="tabular-nums">· {item.ms} ms</span>}
            </Step>
          );
        })
      ) : (
        <Step label={t("Public checks", "公网自检")} status="pending">
          {t("Untested · DNS, TLS, DERP and STUN", "尚未检测 DNS、TLS、DERP 和 STUN。")}
        </Step>
      )}
      <Step
        label={"DERP Map · #" + row.region}
        status={
          conflict
            ? "error"
            : missing
              ? "skipped"
              : !observed
                ? "pending"
                : !observed.servers
                  ? "error"
                  : "ok"
        }
      >
        {conflict
          ? t(
              "ID reserved or policy endpoint differs.",
              "区域 ID 已保留、被禁用或策略端点不符，请先核对区域。",
            )
          : missing
            ? t("Map unavailable. Publication unknown.", "运行地图不可用，无法判断是否收录。")
            : !observed
              ? region?.source === "policy"
                ? t(
                    "Policy saved. Waiting for this ID in the map.",
                    "策略已保存，运行地图中尚未看到该区域。",
                  )
                : t(
                    "Not in the current map. Check the public endpoint before adding it.",
                    "当前地图尚未收录该区域。请在公网自检通过后添加。",
                  )
              : !observed.servers
                ? t("Region has no servers.", "区域没有可用的服务器配置。")
                : t(
                    "Region ID seen (" + observed.code + "). Verify the endpoint separately.",
                    "已看到区域 ID（" + observed.code + "）。地图报告不含域名，请核对端点。",
                  )}
      </Step>
      <Step
        label={t("Region samples", "区域测速")}
        status={
          conflict || !observed || data.source !== "headscale" || observed.noMeasure
            ? "skipped"
            : sample
              ? "ok"
              : "pending"
        }
      >
        {conflict || !observed ? (
          t("Confirm map membership first.", "请先核对地图收录情况。")
        ) : data.source !== "headscale" ? (
          t("Device reports unavailable.", "设备报告不可用。")
        ) : observed.noMeasure ? (
          t("Measurements disabled.", "此区域已禁用测速。")
        ) : sample ? (
          <>
            {t(sample.count + " devices reported latency", sample.count + " 台设备曾上报延迟")}{" "}
            {sample.latest > 0 && (
              <time suppressHydrationWarning>
                · {new Date(sample.latest).toLocaleString(locale)}
              </time>
            )}
          </>
        ) : (
          t(
            "No samples. Run tailscale netcheck on a client.",
            "暂无样本。可在客户端运行 tailscale netcheck 核对。",
          )
        )}
      </Step>
    </ol>
  );
}
function PublishChecked({ data, row, busy }: { data: Data; row: RecordRow; busy: boolean }) {
  const { t } = useTranslation();
  const mode = data.publishMode;
  const occupied = data.regions.find((r) => r.id === row.region);
  const hint = (message: string) => (
    <span className="text-muted mr-auto min-w-0 text-sm">{message}</span>
  );
  if (occupied) {
    if (
      occupied.source === "reported" &&
      occupied.code === relayRegion(row.region, row.platform).code &&
      occupied.servers === 1
    )
      return hint(t("Region ID is in the live map.", "区域编号已收录到 DERP Map。"));
    if (
      occupied.source === "policy" &&
      occupied.hostname === row.hostname &&
      occupied.port === row.port &&
      occupied.stunPort === row.stunPort
    )
      return hint(t("Already in policy", "已添加到策略"));
    return hint(
      t(
        "Region ID already in use. Verify the existing endpoint.",
        "此区域 ID 已占用，请核对已有端点。",
      ),
    );
  }
  if (row.region < 900 || row.region > 999)
    return hint(
      t("Choose a free region ID from 900 to 999.", "一键添加需使用 900–999 中的空闲编号。"),
    );
  if (
    data.regions.some(
      (r) =>
        r.code.toLowerCase() === relayRegion(row.region, row.platform).code ||
        r.hostname === row.hostname,
    )
  )
    return hint(t("Hostname or region code already in use.", "域名或区域代码已占用。"));
  if (!checkedRelay(row, data.refreshed))
    return hint(
      t(
        "All four public checks must pass within 15 minutes.",
        "近 15 分钟内四项公网自检全部通过后可一键添加。",
      ),
    );
  if (!mode)
    return hint(
      data.source !== "headscale" && !data.writable
        ? t(
            "Check the Headscale map and policy API or use YAML export.",
            "请检查 Headscale 地图及策略接口，或导出区域 YAML。",
          )
        : !data.hasIntegration
          ? t(
              "File mode needs a Headscale restart integration. YAML export is available.",
              "文件模式需要启用 Headscale 重启集成，也可导出区域 YAML。",
            )
          : t(
              "Check policy and writable shared directory, or export YAML.",
              "请检查策略及共享配置目录写权限，也可导出区域 YAML。",
            ),
    );
  const file = mode === "file";
  const title = t("Add to DERP Map", "添加到 DERP Map");
  return (
    <div className="mr-auto flex min-w-0 flex-wrap items-center gap-2">
      <ActionDialog
        title={title}
        intent="publishChecked"
        fields={{ id: row.id, checked: String(row.checked), mode, revision: data.publishRevision }}
        isDisabled={busy}
        description={
          file
            ? t(
                "Append a new region file to derp.paths and restart Headscale. This may briefly interrupt the control service. The ACL stays unchanged.",
                "将在 derp.paths 追加独立区域文件并重启 Headscale，控制服务会短暂中断。原有 ACL 保持不变。",
              )
            : t(
                "Add this checked endpoint to the Headscale policy for all connected devices.",
                "将此自检通过的端点加入 Headscale 策略，向所有已连接设备发布。",
              )
        }
        submitLabel={
          file
            ? t("Add and restart Headscale", "确认添加并重启 Headscale")
            : t("Confirm addition", "确认添加")
        }
        trigger={
          <Button variant="primary" className="min-h-11" disabled={busy}>
            {title}
          </Button>
        }
      >
        <p className="break-all">
          #{row.region} · {row.hostname}
          <br />
          TCP {row.port} · UDP {row.stunPort}
        </p>
      </ActionDialog>
      <span className="text-muted text-sm">
        {file
          ? t("Requires Headscale restart", "需重启 Headscale")
          : t("Policy update", "策略发布")}
      </span>
    </div>
  );
}

export default function Diagnostics({
  data,
  configure,
}: {
  data: Data;
  configure: (row: RecordRow) => ReactNode;
}) {
  const { t, locale } = useTranslation();
  const refresh = useRevalidator();
  const check = useFetcher<ActionResult>();
  const [hostname, setHostname] = useState("");
  const [port, setPort] = useState("8443");
  const [stunPort, setStunPort] = useState("3478");
  const [region, setRegion] = useState("900");
  const [platform, setPlatform] = useState<RecordRow["platform"]>("mikrotik");
  const [adding, setAdding] = useState(false);
  const busy = check.state !== "idle";
  const running = data.deployments.some((row) => row.expires && row.expires > data.refreshed);
  useEffect(() => {
    if (busy || refresh.state !== "idle") return;
    const timer = setInterval(
      () => {
        if (!document.hidden) void refresh.revalidate();
      },
      running ? 5000 : 30000,
    );
    return () => clearInterval(timer);
  }, [busy, refresh, running]);
  const valid =
    validDerpHost(hostname, data.url) && validRelayPorts(port, stunPort) && validRegion(region);
  function run(target: ReturnType<typeof values> & { platform?: RecordRow["platform"] }) {
    void check.submit({ ...target, intent: "check" }, { method: "post" });
  }
  const known = data.regions.filter((r) => r.hostname);
  return (
    <section className="mb-6" aria-labelledby="relay-status">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="relay-status" className="text-lg font-semibold">
          {t("Deployment & diagnostics", "部署进度与状态自检")}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted text-sm" suppressHydrationWarning>
            {t("Updated ", "更新于 ")}
            {new Date(data.refreshed).toLocaleTimeString(locale)}
          </span>
          <Button
            className="min-h-11"
            pending={refresh.state === "loading"}
            onClick={() => void refresh.revalidate()}
          >
            <RefreshCw className="size-4" />
            {t("Refresh", "刷新")}
          </Button>
          {data.canCheck && data.deployments.length > 0 && (
            <Button className="min-h-11" onClick={() => setAdding(!adding)}>
              {adding ? t("Collapse", "收起") : t("Check another", "检测其他中继")}
            </Button>
          )}
        </div>
      </div>
      {data.canCheck && (adding || !data.deployments.length) && (
        <form
          className="bg-surface border-line @container mb-3 rounded-lg border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid && !busy) run({ hostname, region, port, stunPort, platform });
          }}
        >
          <p className="mb-4 text-base">
            {t(
              "Check an existing public relay before publishing. Headplane saves the endpoint and latest result.",
              "已安装中继？即使尚未发布，也可以从 Headplane 检测公网端点。系统会保存端点和最近一次结果。",
            )}
          </p>
          {known.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-2">
              {known.map((r) => (
                <Button
                  key={r.id}
                  type="button"
                  className="min-h-11 max-w-full"
                  onClick={() => {
                    setPlatform(r.code === relayRegion(r.id, "linux").code ? "linux" : "mikrotik");
                    setHostname(r.hostname!);
                    setRegion(String(r.id));
                    setPort(String(r.port));
                    setStunPort(String(r.stunPort));
                  }}
                >
                  <span className="truncate">
                    #{r.id} · {r.hostname}
                  </span>
                </Button>
              ))}
            </div>
          )}
          <div className="grid grid-cols-3 items-end gap-3 @3xl:grid-cols-[minmax(9rem,1fr)_9rem_6rem_6rem_6rem_auto]">
            <Input
              label={t("Public relay hostname", "中继公网域名")}
              className="col-span-3 min-w-0 @3xl:col-span-1"
              placeholder="relay.example.org"
              value={hostname}
              onChange={(s) => setHostname(s.toLowerCase().trim())}
              invalid={!!hostname && !validDerpHost(hostname, data.url)}
            />
            <Select
              label={t("Platform", "部署平台")}
              className="col-span-3 min-w-0 @3xl:col-span-1"
              items={[
                { value: "mikrotik", label: "MikroTik" },
                { value: "linux", label: "Linux Docker" },
              ]}
              value={platform}
              onValueChange={(value) => setPlatform(value === "linux" ? "linux" : "mikrotik")}
            />
            <Input
              label={t("Region ID", "区域 ID")}
              className="min-w-0"
              inputMode="numeric"
              value={region}
              onChange={setRegion}
              invalid={!validRegion(region)}
            />
            <Input
              label="TCP · TLS"
              className="min-w-0"
              inputMode="numeric"
              value={port}
              onChange={setPort}
              invalid={!validRelayPorts(port, "3478")}
            />
            <Input
              label="UDP · STUN"
              className="min-w-0"
              inputMode="numeric"
              value={stunPort}
              onChange={setStunPort}
              invalid={!validRelayPorts("443", stunPort)}
            />
            <Button
              type="submit"
              className="col-span-3 min-h-11 w-full @3xl:col-span-1"
              disabled={!valid}
              pending={busy}
              variant="primary"
            >
              <Activity className="size-4" />
              {t("Run checks", "开始自检")}
            </Button>
          </div>
          {!valid && hostname && (
            <p className="text-bad mt-2 text-sm">
              {t(
                "Use a dedicated hostname and valid ports and region ID (1–65535). TLS cannot use 80.",
                "请填写独立域名，端口和区域 ID 为 1–65535，TLS 不可用 80。",
              )}
            </p>
          )}
        </form>
      )}
      {!data.canCheck && (
        <p className="text-muted mb-3">
          {t(
            "Network and policy write access is required to run checks.",
            "发起自检需要网络和策略写入权限。",
          )}
        </p>
      )}
      {busy ? (
        <p role="status" className="text-accent mb-3 break-all">
          {t("Checking DNS, TLS, DERP and STUN for ", "正在检查 DNS、TLS、DERP 和 STUN · ")}
          {String(check.formData?.get("hostname") ?? "")}
        </p>
      ) : (
        check.data?.ok === false && (
          <Callout variant="error">
            {t("Check failed. ", "自检请求未完成。")}
            {check.data.errors.form?.includes("10 seconds")
              ? t("Retry in 10 seconds.", "正在检测或请求过于频繁，请在 10 秒后重试。")
              : Object.values(check.data.errors).join(" ")}
          </Callout>
        )
      )}
      {data.deployments.map((row) => {
        const items = row.result ? Object.values(row.result) : [];
        const failures = items.filter((item) => item.status === "error").length;
        const warnings = items.filter((item) => item.status === "warning").length;
        const skipped = items.filter((item) => item.status === "skipped").length;
        const summary = [
          failures && t(failures + " failed", failures + " 项失败"),
          warnings && t(warnings + " warnings", warnings + " 项警告"),
          skipped && t(skipped + " skipped", skipped + " 项跳过"),
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <article
            key={row.id}
            className="bg-surface border-line mb-3 overflow-hidden rounded-lg border"
          >
            <div className="bg-subtle flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold break-all">
                  {row.hostname} · #{row.region}
                </h3>
                <p className="text-muted mt-1 text-sm">
                  {row.platform === "linux" ? "Linux Docker" : "MikroTik RouterOS"} · TCP {row.port}{" "}
                  · UDP {row.stunPort}{" "}
                  {row.protocol === "http" && <> · {t("HTTP via proxy", "HTTP 回源")}</>}
                  {row.checked && (
                    <time suppressHydrationWarning>
                      {" "}
                      · {t("Last checked ", "上次自检 ")}
                      {new Date(row.checked).toLocaleString(locale)}
                    </time>
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-medium" role="status">
                  {!row.result
                    ? t("Not tested", "未自检")
                    : summary
                      ? t("Last check · ", "上次自检 · ") + summary
                      : t("Last public checks passed", "上次公网自检通过")}
                </span>
                {data.canCheck && (
                  <Button
                    className="min-h-11"
                    disabled={busy}
                    onClick={() => run(values(row))}
                    variant={checkedRelay(row, data.refreshed) ? "secondary" : "primary"}
                  >
                    <Activity className="size-4" />
                    {t("Run checks", "状态自检")}
                  </Button>
                )}
              </div>
            </div>
            <div className="px-4">
              <Milestones data={data} row={row} />
            </div>
            {data.canCheck && (
              <div className="border-line flex flex-wrap items-center justify-end gap-2 border-t px-4 py-2">
                <PublishChecked data={data} row={row} busy={busy} />
                {configure(row)}
                <ActionDialog
                  title={t("Stop tracking?", "停止跟踪？")}
                  description={t(
                    "Delete this record and invalidate installer reports. The policy and relay stay unchanged.",
                    "删除此跟踪记录并停止接收安装进度。策略和中继配置保持不变。",
                  )}
                  fields={values(row)}
                  intent="forget"
                  isDestructive
                  submitLabel={t("Stop tracking", "停止跟踪")}
                  trigger={
                    <Button className="min-h-11" variant="ghost">
                      {t("Stop tracking", "停止跟踪")}
                    </Button>
                  }
                />
              </div>
            )}
          </article>
        );
      })}
      <p className="text-muted mt-3 text-sm">
        {t("Map source · ", "地图来源 · ")}
        {data.source === "headscale"
          ? "Headscale"
          : data.source === "agent"
            ? t("Agent fallback", "Agent 备用数据")
            : data.source === "unsupported"
              ? t("Reports unsupported and no Agent map", "服务器不支持报告接口，Agent 暂无地图")
              : t("Reports unavailable and no Agent map", "报告接口异常，Agent 暂无地图")}{" "}
        · {running ? t("Refresh every 5s", "每 5 秒刷新") : t("Refresh every 30s", "每 30 秒刷新")}{" "}
        · {t("Only manual checks contact the relay.", "手动发起公网自检。")}
      </p>
    </section>
  );
}
