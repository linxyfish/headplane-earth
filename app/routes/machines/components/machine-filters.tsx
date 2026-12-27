import { X } from "lucide-react";
import type { JSX } from "react";

import Button from "~/components/button";
import FilterDropdown from "~/components/filter-dropdown";
import type { User } from "~/types/User";
import { useTranslation } from "~/utils/i18n";
import type { PopulatedNode } from "~/utils/node-info";
import { getUserDisplayName, sortUsersByDisplayName } from "~/utils/user";

import { useMachineFilterParams } from "../hooks/use-machine-filter-params";

interface MachineFiltersProps {
  users: User[];
  populatedNodes: PopulatedNode[];
}

export function MachineFilters({ users, populatedNodes }: MachineFiltersProps): JSX.Element {
  const { t } = useTranslation();
  const STATUS_OPTIONS = [
    { value: "online", label: t("Online", "在线") },
    { value: "offline", label: t("Offline", "离线") },
    { value: "expired", label: t("Expired", "已过期") },
  ] as const;

  const ROUTE_OPTIONS = [
    { value: "exit-node", label: t("Exit node", "出口节点") },
    { value: "subnet", label: t("Subnet router", "子网路由器") },
    { value: "peer-relay", label: t("Peer relay", "节点中继") },
    { value: "direct-udp-disabled", label: t("Direct UDP disabled", "禁止直连") },
  ] as const;

  const {
    filterUser,
    filterTag,
    filterStatus,
    filterRoute,
    hasActiveFilters,
    setParam,
    clearFilters,
  } = useMachineFilterParams();

  const tagOwnedExists = populatedNodes.some((n) => !n.user);
  const userOptions = [
    ...(tagOwnedExists ? [{ value: "tag-owned", label: t("Tag-owned", "按标签管理") }] : []),
    ...sortUsersByDisplayName(users).map((u) => ({ value: u.name, label: getUserDisplayName(u) })),
  ];

  const tagOptions = Array.from(new Set(populatedNodes.flatMap((n) => n.tags)))
    .filter(Boolean)
    .sort()
    .map((tag) => ({ value: tag, label: tag }));

  return (
    <>
      {userOptions.length > 0 && (
        <FilterDropdown
          label={t("User", "用户")}
          onChange={(v) => setParam("user", v)}
          options={userOptions}
          value={filterUser}
        />
      )}
      {tagOptions.length > 0 && (
        <FilterDropdown
          label={t("Tag", "标签")}
          onChange={(v) => setParam("tag", v)}
          options={tagOptions}
          value={filterTag}
        />
      )}
      <FilterDropdown
        label={t("Status", "状态")}
        onChange={(v) => setParam("status", v)}
        options={STATUS_OPTIONS}
        value={filterStatus}
      />
      <FilterDropdown
        label={t("Route", "路由")}
        onChange={(v) => setParam("route", v)}
        options={ROUTE_OPTIONS}
        value={filterRoute}
      />
      {hasActiveFilters && (
        <Button onClick={clearFilters} variant="ghost">
          {t("Clear filters", "清除筛选")}
          <X className="size-3.5" />
        </Button>
      )}
    </>
  );
}
