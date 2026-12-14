import { useFetcher } from "react-router";

import Button from "~/components/button";
import Callout from "~/components/callout";
import Link from "~/components/link";
import PageError from "~/components/page-error";
import PageHeader from "~/components/page-header";
import Section, { Row, RowList, SettingList, SettingRow } from "~/components/section";
import StatusCircle from "~/components/status-circle";
import {
  agentsContext,
  authContext,
  headscaleContext,
  headscaleLiveStoreContext,
  requestApiContext,
} from "~/server/context";
import { nodesResource } from "~/server/headscale/live-store";
import { Capabilities } from "~/server/web/roles";
import { getTSVersion } from "~/utils/host-info";
import { useTranslation } from "~/utils/i18n";
import { formatTimeDelta } from "~/utils/time";

import type { Route } from "./+types/agent";

export async function loader({ request, context }: Route.LoaderArgs) {
  const agents = context.get(agentsContext);
  const auth = context.get(authContext);
  const getRequestApi = context.get(requestApiContext);
  const headscale = context.get(headscaleContext);
  const headscaleLiveStore = context.get(headscaleLiveStoreContext);

  await auth.requireCapability(request, Capabilities.read_machines);

  if (agents.state !== "enabled") {
    return { enabled: false as const, reason: agents.reason };
  }

  // The sync status matters most when Headscale is down, so the page still
  // loads without the machine list.
  const { api } = await getRequestApi(request);
  const [isHealthy, fetched] = await Promise.all([
    headscale.health(),
    headscaleLiveStore
      .get(nodesResource, api)
      .then((snap) => snap.data)
      .catch(() => undefined),
  ]);
  const nodes = fetched ?? [];
  const sync = agents.value.lastSync();
  const selfKey = agents.value.agentNodeKey();
  const self = nodes.find((node) => node.nodeKey === selfKey);
  const others = nodes.filter((node) => node.nodeKey !== selfKey);

  const [selfInfo, updatedAt] = await Promise.all([
    agents.value.lookup(selfKey ? [selfKey] : []),
    agents.value.lastUpdated(others.map((node) => node.nodeKey)),
  ]);

  const synced = new Set(sync.syncedKeys);
  const missing = others
    .filter((node) => !synced.has(node.nodeKey))
    .map((node) => ({
      id: node.id,
      name: node.givenName,
      isOnline: node.online,
      updatedAt: updatedAt[node.nodeKey]?.toISOString() ?? null,
    }));

  return {
    enabled: true as const,
    // The layout already shows a banner when Headscale is down.
    isHeadscaleDown: !isHealthy,
    hasMachines: fetched !== undefined,
    syncedAt: sync.syncedAt?.toISOString() ?? null,
    startedAt: sync.startedAt?.toISOString() ?? null,
    intervalMs: sync.intervalMs,
    consecutiveErrors: sync.consecutiveErrors,
    error: sync.error,
    authUrl: sync.authUrl,
    self: self
      ? {
          id: self.id,
          name: self.givenName,
          isOnline: self.online,
          addresses: self.ipAddresses,
          version: selfKey && selfInfo[selfKey] ? getTSVersion(selfInfo[selfKey]) : undefined,
        }
      : undefined,
    machineCount: others.length,
    missing,
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const agents = context.get(agentsContext);
  const auth = context.get(authContext);

  await auth.requireCapability(request, Capabilities.read_machines);

  if (agents.state !== "enabled") {
    return { success: false, error: agents.reason };
  }

  await agents.value.triggerSync();
  const sync = agents.value.lastSync();
  return {
    success: !sync.error,
    error: sync.error,
    authUrl: sync.authUrl,
  };
}

export default function Page({ loaderData }: Route.ComponentProps) {
  const { t, locale } = useTranslation();
  const fetcher = useFetcher<typeof action>();
  const description = (
    <>
      {t(
        "Syncs each machine's Tailscale version, OS, and connectivity from your tailnet.",
        "同步各设备的 Tailscale 版本、操作系统和网络连接信息。",
      )}{" "}
      <Link external styled to="https://headplane.net/features/agent">
        {t("Docs", "文档")}
      </Link>
    </>
  );

  if (!loaderData.enabled) {
    const reasons: Record<string, string> = {
      "Agent is not enabled in the configuration": "配置中未启用 Agent",
      "Agent requires headscale.api_key to be configured": "请先配置 headscale.api_key",
      "Agent requires Headscale 0.28 or newer": "Agent 需要 Headscale 0.28 或更高版本",
      "Agent failed to initialize (see logs)": "Agent 初始化失败，请查看日志",
    };
    return (
      <>
        <PageHeader description={description} isSubpage title={t("Agent", "Agent")} />
        <Callout title={t("The agent is off", "Agent 未启用")}>
          {t(`${loaderData.reason}.`, `${reasons[loaderData.reason] ?? loaderData.reason}。`)}
        </Callout>
      </>
    );
  }

  const { self, missing, machineCount, isHeadscaleDown, hasMachines } = loaderData;
  const unavailable = <p className="text-muted py-2.5 text-sm">{t("Unavailable", "不可用")}</p>;
  const isPending = !loaderData.syncedAt && Boolean(loaderData.authUrl);
  const hasError = Boolean(loaderData.error);
  const startedAgo = loaderData.startedAt
    ? formatTimeDelta(new Date(loaderData.startedAt), locale)
    : undefined;
  const intervalMinutes = Math.max(1, Math.round(loaderData.intervalMs / 60_000));

  return (
    <>
      <PageHeader
        actions={
          <fetcher.Form method="post">
            <Button pending={fetcher.state !== "idle"} type="submit">
              {t("Sync now", "立即同步")}
            </Button>
          </fetcher.Form>
        }
        description={description}
        isSubpage
        title={t("Agent", "Agent")}
      />
      {isPending && loaderData.authUrl && (
        <Callout className="mb-6" title={t("Waiting for approval", "待审批")} variant="warning">
          {t(
            "Headplane tries to approve the agent's tailnet registration automatically. If that doesn't work,",
            "Headplane 会尝试自动批准 Agent 的注册。如未成功，请",
          )}{" "}
          <Link external styled to={loaderData.authUrl}>
            {t("approve it here", "手动批准")}
          </Link>
          {t(".", "。")}
        </Callout>
      )}
      {loaderData.error && !isHeadscaleDown && (
        <Callout className="mb-6" title={t("Sync failed", "同步失败")} variant="error">
          {loaderData.error}
        </Callout>
      )}
      <Section title={t("Sync", "同步")}>
        <SettingList>
          <SettingRow label={t("Status", "状态")}>
            <span className="flex items-center gap-2">
              <StatusCircle isExpired={hasError} isOnline={!hasError && !isPending} />
              {hasError
                ? t(
                    `Failing, ${loaderData.consecutiveErrors} ${loaderData.consecutiveErrors === 1 ? "time" : "times"} in a row`,
                    `已连续失败 ${loaderData.consecutiveErrors} 次`,
                  )
                : isPending
                  ? t("Waiting for approval", "待审批")
                  : t("Healthy", "正常")}
            </span>
          </SettingRow>
          <SettingRow label={t("Last synced", "上次同步")}>
            {loaderData.syncedAt ? (
              <span
                suppressHydrationWarning
                title={new Date(loaderData.syncedAt).toLocaleString(locale)}
              >
                {formatTimeDelta(new Date(loaderData.syncedAt), locale)}
              </span>
            ) : (
              <span className="text-muted">{t("Never", "从未同步")}</span>
            )}
            <span className="text-muted">
              {" "}
              {t(
                `· every ${intervalMinutes} ${intervalMinutes === 1 ? "minute" : "minutes"}`,
                `· 每 ${intervalMinutes} 分钟同步一次`,
              )}
            </span>
          </SettingRow>
          <SettingRow label={t("Process", "进程")}>
            {loaderData.startedAt ? (
              <span
                suppressHydrationWarning
                title={new Date(loaderData.startedAt).toLocaleString(locale)}
              >
                {t(`Started ${startedAgo}`, `${startedAgo}启动`)}
              </span>
            ) : (
              <span className="text-muted">{t("Not running", "未运行")}</span>
            )}
          </SettingRow>
        </SettingList>
      </Section>
      <Section
        description={t(
          "The node the agent uses to reach the rest of your tailnet.",
          "Agent 通过此节点访问网络中的其他设备。",
        )}
        title={t("Agent machine", "Agent 设备")}
      >
        {!hasMachines ? (
          unavailable
        ) : self ? (
          <SettingList>
            <SettingRow label={t("Machine", "设备")}>
              <span className="flex items-center gap-2">
                <StatusCircle isOnline={self.isOnline} />
                <Link styled to={`/machines/${self.id}`}>
                  {self.name}
                </Link>
              </span>
            </SettingRow>
            <SettingRow label={t("Address", "地址")}>
              <span className="font-mono text-xs">{self.addresses[0] ?? t("None", "无")}</span>
            </SettingRow>
            <SettingRow label={t("Tailscale version", "Tailscale 版本")}>
              <span className="font-mono text-xs">{self.version ?? t("Unknown", "未知")}</span>
            </SettingRow>
          </SettingList>
        ) : (
          <p className="text-muted py-2.5 text-sm">
            {t("The agent hasn't joined the tailnet yet.", "Agent 尚未加入网络。")}
          </p>
        )}
      </Section>
      <Section
        description={t(
          "Machines missing from the last sync keep the details from the last time they were seen, usually because they're offline.",
          "上次同步未发现的设备会保留最近一次的详情，通常是因为设备离线。",
        )}
        title={t("Coverage", "同步覆盖率")}
      >
        {!hasMachines ? (
          unavailable
        ) : (
          <p className="py-2.5 text-sm">
            {t(
              `${machineCount - missing.length} of ${machineCount} ${machineCount === 1 ? "machine" : "machines"} in the last sync`,
              `上次同步了 ${machineCount - missing.length} 台设备，共 ${machineCount} 台。`,
            )}
          </p>
        )}
        {missing.length > 0 && (
          <RowList>
            {missing.map((node) => (
              <Row
                action={
                  <span className="text-muted text-sm whitespace-nowrap" suppressHydrationWarning>
                    {node.updatedAt
                      ? t(
                          `Details from ${formatTimeDelta(new Date(node.updatedAt), locale)}`,
                          `详情更新于${formatTimeDelta(new Date(node.updatedAt), locale)}`,
                        )
                      : t("No details yet", "暂无详情")}
                  </span>
                }
                key={node.id}
              >
                <span className="flex items-center gap-2 text-sm">
                  <StatusCircle isOnline={node.isOnline} />
                  <Link styled to={`/machines/${node.id}`}>
                    {node.name}
                  </Link>
                </span>
              </Row>
            ))}
          </RowList>
        )}
      </Section>
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <PageError error={error} page="the agent" />;
}
