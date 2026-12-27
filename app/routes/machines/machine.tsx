import { useMemo, useState } from "react";
import { data } from "react-router";

import Attribute from "~/components/attribute";
import Button from "~/components/button";
import Link from "~/components/link";
import PageHeader from "~/components/page-header";
import Section, { SettingList, SettingRow } from "~/components/section";
import StatusCircle from "~/components/status-circle";
import {
  agentsContext,
  authContext,
  dbContext,
  headscaleConfigContext,
  headscaleContext,
  headscaleLiveStoreContext,
  requestApiContext,
} from "~/server/context";
import { directUdpSettings } from "~/server/db/direct-udp";
import {
  probeResource,
  derpResource,
  nodesResource,
  trafficResource,
  usersResource,
} from "~/server/headscale/live-store";
import { Capabilities } from "~/server/web/roles";
import { machineConnectivity } from "~/utils/derp";
import { getOSInfo, getTSVersion } from "~/utils/host-info";
import { useTranslation } from "~/utils/i18n";
import { extractTagOwnerTags, isNoExpiry, mapNodes, sortAssignableTags } from "~/utils/node-info";
import { toastClientAction } from "~/utils/toast";
import { trafficSnapshot } from "~/utils/traffic";
import { getUserDisplayName, isTaggedDevicesUser } from "~/utils/user";

import type { Route } from "./+types/machine";
import { mapTagsToComponents, uiTagsForNode } from "./components/machine-row";
import MenuOptions from "./components/menu";
import { DeviceTraffic } from "./components/traffic";
import Routes from "./dialogs/routes";
import { machineAction } from "./machine-actions";

export async function loader({ request, params, context }: Route.LoaderArgs) {
  const agentsFeature = context.get(agentsContext);
  const auth = context.get(authContext);
  const getRequestApi = context.get(requestApiContext);
  const headscale = context.get(headscaleContext);
  const headscaleConfig = context.get(headscaleConfigContext);
  const headscaleLiveStore = context.get(headscaleLiveStoreContext);

  if (!params.id) {
    throw new Error("No machine ID provided");
  }

  if (params.id.endsWith(".ico")) {
    throw data(null, { status: 204 });
  }

  const principal = await auth.requireCapability(request, Capabilities.read_machines);
  const magic = headscaleConfig.getMagicDNSBaseDomain();

  const { api } = await getRequestApi(request);
  const [nodesSnap, usersSnap] = await Promise.all([
    headscaleLiveStore.get(nodesResource, api),
    headscaleLiveStore.get(usersResource, api),
  ]);
  const nodes = nodesSnap.data;
  const users = usersSnap.data;
  const node = nodes.find((node) => node.id === params.id);
  if (node == null) {
    throw data(null, { status: 404 });
  }

  const agents = agentsFeature.state === "enabled" ? agentsFeature.value : undefined;
  const [lookup, policyResult, derp] = await Promise.allSettled([
    agents?.lookup([node.nodeKey]),
    api.policy.get(),
    headscaleLiveStore.get(derpResource, api),
  ]);
  const stats = lookup.status === "fulfilled" ? lookup.value : undefined;
  const reports =
    derp.status === "fulfilled" && typeof derp.value.data !== "string"
      ? derp.value.data
      : undefined;
  const [enhancedNode] = mapNodes(
    [node],
    stats,
    reports?.reports,
    directUdpSettings(context.get(dbContext)),
  );
  const [samples, probes] = await Promise.all([
    headscaleLiveStore.get(trafficResource(), api),
    headscaleLiveStore.get(probeResource(), api),
  ]);
  const traffic = trafficSnapshot(
    mapNodes(nodes),
    reports?.forwarded,
    samples.data ?? undefined,
    probes.data,
    agents?.agentNodeKey(),
  );
  traffic.rows = traffic.rows.filter(
    (r) => r.sourceKey === node.nodeKey || r.targetKey === node.nodeKey,
  );
  const keys = new Set(traffic.rows.flatMap((r) => [r.sourceKey, r.targetKey]));
  const connectivity = machineConnectivity(
    reports?.reports[node.nodeKey],
    reports?.regions ?? [],
    stats?.[node.nodeKey],
  );
  const tags = [...node.tags].toSorted();
  const supportsNodeOwnerChange = !headscale.capabilities.nodeOwnerIsImmutable;
  const supportsDisablingKeyExpiry = headscale.capabilities.keyExpiryCanBeDisabled;
  const agentSync = agents?.lastSync();
  const policy = policyResult.status === "fulfilled" ? policyResult.value.policy : undefined;

  return {
    access: auth.nodeAccess(principal, node),
    agent: agentSync
      ? {
          syncedAt: agentSync.syncedAt?.toISOString() ?? null,
          nodeCount: agentSync.nodeCount,
          nodeKey: agents?.agentNodeKey(),
        }
      : undefined,
    existingTags: sortAssignableTags(nodes, policy),
    // `undefined` keeps the tag dialog from flagging every tag as undeclared.
    policyTags: extractTagOwnerTags(policy),
    magic,
    node: enhancedNode,
    hasDerpReport: reports !== undefined,
    traffic,
    peers: nodes
      .filter((n) => keys.has(n.nodeKey))
      .map(({ nodeKey, givenName }) => ({ nodeKey, givenName })),
    regions: reports?.regions ?? [],
    stats: stats?.[enhancedNode.nodeKey],
    connectivity,
    supportsNodeOwnerChange: supportsNodeOwnerChange,
    supportsDisablingKeyExpiry: supportsDisablingKeyExpiry,
    tags,
    users,
  };
}

export const action = machineAction;

export const clientAction = toastClientAction;

export default function Page({
  loaderData: {
    access,
    node,
    hasDerpReport,
    tags,
    users,
    magic,
    agent,
    stats,
    traffic,
    peers,
    regions,
    connectivity: { netInfo, relay },
    existingTags,
    policyTags,
    supportsNodeOwnerChange,
    supportsDisablingKeyExpiry,
  },
}: Route.ComponentProps) {
  const { t, locale } = useTranslation();
  const [showRouting, setShowRouting] = useState(false);

  const uiTags = useMemo(() => {
    const tags = uiTagsForNode(node, agent?.nodeKey === node.nodeKey);
    return tags;
  }, [node, agent]);

  const { subnetApprovedRoutes, subnetWaitingRoutes, exitRoutes, exitApproved } =
    node.customRouting;
  const exitStatus =
    exitRoutes.length === 0
      ? t("Not advertised", "未发布")
      : exitApproved
        ? t("Approved", "已批准")
        : t("Waiting for approval", "待审批");
  const peerRelayStatus = !hasDerpReport
    ? t("Unavailable", "未知")
    : node.peerRelay === "active"
      ? t("Enabled & authorized", "已启用并授权")
      : node.peerRelay === "unauthorized"
        ? t("Enabled on node (missing ACL grant)", "节点已开启（缺少 ACL 授权）")
        : node.peerRelay === "unconfigured"
          ? t("Authorized in ACL (not enabled on node)", "ACL 已授权（节点未开启端口）")
          : t("Not enabled", "未启用");

  return (
    <div className="max-w-5xl">
      <nav aria-label={t("Breadcrumb", "路径导航")} className="text-muted mb-3 text-sm">
        <Link className="hover:text-fg" to="/machines">
          {t("Machines", "设备")}
        </Link>
        <span className="mx-1.5">/</span>
        <span className="text-fg">{node.givenName}</span>
      </nav>
      <PageHeader
        actions={
          <MenuOptions
            access={access}
            existingTags={existingTags}
            policyTags={policyTags}
            isFullButton
            magic={magic}
            node={node}
            users={users}
            supportsNodeOwnerChange={supportsNodeOwnerChange}
            supportsDisablingKeyExpiry={supportsDisablingKeyExpiry}
          />
        }
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            {node.user && !(isTaggedDevicesUser(node.user) && tags.length) ? (
              <span>{getUserDisplayName(node.user)}</span>
            ) : undefined}
            {tags.map((tag) => (
              <span className="font-mono" key={tag}>
                {tag}
              </span>
            ))}
            {mapTagsToComponents(node, uiTags)}
          </span>
        }
        title={
          <span className="flex items-center gap-2">
            <StatusCircle isExpired={node.expired} isOnline={node.online && !node.expired} />
            {node.givenName}
          </span>
        }
      />
      <Routes isOpen={showRouting} node={node} setIsOpen={setShowRouting} />
      <Section
        action={
          access === "full" ? (
            <Button onClick={() => setShowRouting(true)}>{t("Edit routes", "编辑路由")}</Button>
          ) : undefined
        }
        description={
          <>
            {t(
              "Expose subnets or route all traffic through this machine.",
              "发布子网或通过此设备转发全部流量。",
            )}{" "}
            <Link external styled to="https://tailscale.com/kb/1019/subnets">
              {t("Docs", "文档")}
            </Link>
          </>
        }
        title={t("Routing", "路由")}
      >
        <SettingList>
          <Attribute
            isMono={subnetApprovedRoutes.length > 0}
            name={t("Subnet routes", "子网路由")}
            tooltip={t(
              "Traffic to these routes is sent through this machine.",
              "发往这些网段的流量会经过此设备。",
            )}
            value={
              subnetApprovedRoutes.length > 0 ? subnetApprovedRoutes.join("\n") : t("None", "无")
            }
          />
          {subnetWaitingRoutes.length > 0 ? (
            <Attribute
              isMono
              name={t("Waiting for approval", "待审批")}
              tooltip={t(
                "This machine advertises these routes, but they must be approved before traffic is sent to them.",
                "此设备已发布以下路由，获批后才能转发流量。",
              )}
              value={subnetWaitingRoutes.join("\n")}
            />
          ) : undefined}
          <Attribute
            name={t("Exit node", "出口节点")}
            tooltip={t(
              "Whether this machine can route all internet traffic for your tailnet.",
              "此设备能否为网络转发全部互联网流量。",
            )}
            value={exitStatus}
          />
          <Attribute
            name={t("Peer relay", "节点中继")}
            tooltip={t(
              "Whether this machine has --relay-server-port enabled and is authorized via ACL (tailscale.com/cap/relay) to relay UDP traffic for other peers.",
              "此设备是否已开启 --relay-server-port 并通过 ACL（tailscale.com/cap/relay）授权为其他节点中继 UDP 流量。",
            )}
            value={peerRelayStatus}
          />
        </SettingList>
      </Section>
      <Section
        description={t("Who owns this machine and what it runs.", "查看设备所有者和运行环境。")}
        title={t("Machine", "设备")}
      >
        <SettingList>
          <Attribute
            name={t("Owner", "所有者")}
            value={node.user ? getUserDisplayName(node.user) : t("Tag-owned", "按标签管理")}
          />
          <Attribute name={t("Machine name", "设备名称")} value={node.givenName} />
          <Attribute
            name={t("OS hostname", "系统主机名")}
            tooltip={t(
              "Published by the machine's operating system and used as the default machine name.",
              "由操作系统提供，默认用作设备名称。",
            )}
            value={node.name}
          />
          {stats ? (
            <>
              <Attribute name={t("OS", "操作系统")} value={getOSInfo(stats)} />
              <Attribute
                isMono
                name={t("Tailscale version", "Tailscale 版本")}
                value={getTSVersion(stats)}
              />
            </>
          ) : undefined}
          <Attribute
            name={t("Created", "创建时间")}
            value={new Date(node.createdAt).toLocaleString(locale)}
          />
          <Attribute
            name={t("Last seen", "最近在线")}
            value={
              node.online
                ? t("Connected", "已连接")
                : new Date(node.lastSeen).toLocaleString(locale)
            }
          />
          <Attribute
            name={t("Key expiry", "密钥到期时间")}
            value={
              !isNoExpiry(node.expiry)
                ? new Date(node.expiry!).toLocaleString(locale)
                : t("Never", "永不")
            }
          />
          <Attribute
            isMono
            name="ID"
            tooltip={t(
              "Used to refer to this machine in the Headscale API.",
              "Headscale API 使用此标识引用设备。",
            )}
            value={node.id}
          />
          <Attribute
            isCopyable
            isMono
            name={t("Node key", "节点公钥")}
            tooltip={t(
              "Public key which uniquely identifies this machine.",
              "唯一标识此设备的公钥。",
            )}
            value={node.nodeKey}
          />
        </SettingList>
      </Section>
      <Section
        description={t(
          "How other machines in your tailnet reach this one.",
          "网络中的其他设备可通过以下地址访问此设备。",
        )}
        title={t("Addresses", "地址")}
      >
        <SettingList>
          <Attribute
            isCopyable
            isMono
            name="Tailscale IPv4"
            tooltip={t(
              "This machine's IPv4 address within your tailnet.",
              "此设备在网络中的 IPv4 地址。",
            )}
            value={getIpv4Address(node.ipAddresses)}
          />
          <Attribute
            isCopyable
            isMono
            name="Tailscale IPv6"
            tooltip={t(
              "This machine's IPv6 address within your tailnet. IPv6 works inside the tailnet even if your ISP does not support it.",
              "此设备在网络中的 IPv6 地址。即使运营商不支持 IPv6，网络内部仍可使用。",
            )}
            value={getIpv6Address(node.ipAddresses)}
          />
          <Attribute
            isCopyable
            isMono
            name={t("Short domain", "短域名")}
            tooltip={t(
              "Machines in your tailnet can reach this one by this name.",
              "网络中其他设备可通过此名称访问此设备。",
            )}
            value={node.givenName}
          />
          {magic ? (
            <Attribute
              isCopyable
              isMono
              name={t("Full domain", "完整域名")}
              tooltip={t(
                "The fully qualified MagicDNS name for this machine.",
                "此设备的完整 MagicDNS 域名。",
              )}
              value={`${node.givenName}.${magic}`}
            />
          ) : undefined}
        </SettingList>
      </Section>
      <Section
        title={t("Traffic paths", "流量路径")}
        description={t("Activity observed during the last minute.", "最近 60 秒内观测到的连接。")}
      >
        <DeviceTraffic
          snapshot={traffic}
          nodes={peers}
          regions={regions}
          agentKey={agent?.nodeKey}
        />
      </Section>
      <Section
        title={t("Connectivity", "网络连接")}
        description={t(
          "Last reported network checks. Unknown means no result was reported.",
          "设备最近上报的网络检测结果。未上报的项目显示为“未知”。",
        )}
      >
        <SettingList>
          {stats?.Endpoints?.length ? (
            <Attribute isMono name={t("Endpoints", "端点")} value={stats.Endpoints.join("\n")} />
          ) : undefined}
          <Attribute
            name={t("Preferred DERP", "首选中继")}
            value={relay || t("Unknown", "未知")}
            tooltip={t(
              "The preferred relay can differ from the current traffic path.",
              "设备可能与其他节点直连，首选中继不代表当前流量路径。",
            )}
          />
          <ConnectivityRow label="UDP" value={netInfo.WorkingUDP} kind="available" />
          <ConnectivityRow label="IPv6" value={netInfo.WorkingIPv6} kind="available" />
          <ConnectivityRow
            label={t("Varies", "映射随目标变化")}
            value={netInfo.MappingVariesByDestIP}
            kind="varies"
            tooltip={t(
              "A stable NAT mapping helps establish direct connections.",
              "映射保持稳定通常有利于建立直连。",
            )}
          />
          <ConnectivityRow
            label={t("Hairpinning", "NAT 回环")}
            value={netInfo.HairPinning}
            kind="boolean"
          />
          <ConnectivityRow label="UPnP" value={netInfo.UPnP} kind="detected" />
          <ConnectivityRow label="PCP" value={netInfo.PCP} kind="detected" />
          <ConnectivityRow label="NAT-PMP" value={netInfo.PMP} kind="detected" />
        </SettingList>
      </Section>
    </div>
  );
}

function ConnectivityRow({
  label,
  value,
  kind,
  tooltip,
}: {
  label: string;
  value?: boolean;
  kind: "available" | "detected" | "boolean" | "varies";
  tooltip?: string;
}) {
  const { t } = useTranslation();
  let text = t("Unknown", "未知");
  let color = "text-muted";
  if (typeof value === "boolean") {
    if (kind === "available") {
      text = value ? t("Available", "可用") : t("Unavailable", "不可用");
      color = value ? "text-ok" : "text-warn";
    } else if (kind === "detected") {
      text = value ? t("Detected", "已检测到") : t("Not detected", "未检测到");
      if (value) color = "text-fg";
    } else {
      text = value ? t("Yes", "是") : t("No", "否");
      color = kind === "varies" ? (value ? "text-warn" : "text-ok") : "text-fg";
    }
  }
  return (
    <SettingRow label={label} tooltip={tooltip}>
      <span className={color}>{text}</span>
    </SettingRow>
  );
}

function getIpv4Address(addresses: string[]) {
  for (const address of addresses) {
    if (address.startsWith("100.")) {
      // Return the first CGNAT address
      return address;
    }
  }

  return "—";
}

function getIpv6Address(addresses: string[]) {
  for (const address of addresses) {
    if (address.startsWith("fd")) {
      // Return the first IPv6 address
      return address;
    }
  }

  return "—";
}
