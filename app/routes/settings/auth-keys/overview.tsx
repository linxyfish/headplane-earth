import { useMemo, useState } from "react";
import { data } from "react-router";

import Callout from "~/components/callout";
import FilterDropdown from "~/components/filter-dropdown";
import Link from "~/components/link";
import PageError from "~/components/page-error";
import PageHeader from "~/components/page-header";
import { Table, TableBody, TableHeader } from "~/components/table";
import {
  appConfigContext,
  authContext,
  headscaleLiveStoreContext,
  requestApiContext,
} from "~/server/context";
import { usersResource } from "~/server/headscale/live-store";
import { isUserPrincipal } from "~/server/web/auth";
import { ownsHeadscaleUser } from "~/server/web/headscale-identity";
import { Capabilities } from "~/server/web/roles";
import type { PreAuthKey } from "~/types";
import type { User } from "~/types/User";
import { useTranslation } from "~/utils/i18n";
import log from "~/utils/log";
import { toastClientAction } from "~/utils/toast";
import { getUserDisplayName } from "~/utils/user";

import type { Route } from "./+types/overview";
import { authKeysAction } from "./actions";
import AuthKeyRow from "./auth-key-row";
import AddAuthKey from "./dialogs/add-auth-key";
import { MikroTikDialog } from "./dialogs/mikrotik-setup";

export async function loader({ request, context }: Route.LoaderArgs) {
  const auth = context.get(authContext);
  const config = context.get(appConfigContext);
  const getRequestApi = context.get(requestApiContext);
  const headscaleLiveStore = context.get(headscaleLiveStoreContext);

  const { principal, api } = await getRequestApi(request);
  const canGenerateAny = auth.can(principal, Capabilities.generate_authkeys);
  const canGenerateOwn = auth.can(principal, Capabilities.generate_own_authkeys);
  if (!canGenerateAny && !canGenerateOwn) {
    throw data("You don't have permission to do this. Ask your administrator for access.", {
      status: 403,
    });
  }

  // Self-service users only see their own user and its keys.
  const usersSnap = await headscaleLiveStore.get(usersResource, api);
  const users = canGenerateAny
    ? usersSnap.data
    : usersSnap.data.filter((user) => ownsHeadscaleUser(principal, user));

  let keys: { user: User | null; preAuthKeys: PreAuthKey[] }[];
  let missing: { user: User; error: unknown }[] = [];

  // Try fetching all keys at once (Headscale 0.28+), fall back to per-user
  let allKeys: PreAuthKey[] | null = null;
  if (api.preAuthKeys.listAll) {
    try {
      allKeys = await api.preAuthKeys.listAll();
    } catch {
      // Treat any failure as "no global list available" and fall through.
    }
  }

  if (allKeys !== null) {
    const keysByUser = new Map<string | null, PreAuthKey[]>();
    for (const key of allKeys) {
      const userId = key.user?.id ?? null;
      const existing = keysByUser.get(userId) ?? [];
      existing.push(key);
      keysByUser.set(userId, existing);
    }

    keys = [];
    const tagOnly = keysByUser.get(null);
    if (canGenerateAny && tagOnly?.length) {
      keys.push({ preAuthKeys: tagOnly, user: null });
    }
    for (const user of users) {
      const userKeys = keysByUser.get(user.id);
      if (userKeys?.length) {
        keys.push({ preAuthKeys: userKeys, user });
      }
    }
  } else {
    type FetchResult =
      | { success: true; user: User; preAuthKeys: PreAuthKey[] }
      | { success: false; user: User; error: unknown; preAuthKeys: [] };

    const results: FetchResult[] = await Promise.all(
      users
        .filter((u) => u.id?.length > 0)
        .map(async (user) => {
          try {
            const preAuthKeys = await api.preAuthKeys.listForUser(user.id);
            return { preAuthKeys, success: true as const, user };
          } catch (error) {
            log.error("api", "GET /v1/preauthkey for %s: %o", user.name, error);
            return { error, preAuthKeys: [] as const, success: false as const, user };
          }
        }),
    );

    keys = results
      .filter(({ success }) => success)
      .map(({ user, preAuthKeys }) => ({ preAuthKeys, user }));

    missing = results
      .filter((r): r is Extract<FetchResult, { success: false }> => !r.success)
      .map(({ user, error }) => ({ error, user }));
  }

  // Whether a key has expired is decided here, on the server's clock. Headscale
  // stamps an expired key with its own time, so a browser clock even a second
  // behind would still list a key it just expired as active.
  const now = Date.now();
  const listed = keys.map(({ user, preAuthKeys }) => ({
    user,
    preAuthKeys: preAuthKeys.map((key) => ({
      ...key,
      expired: key.expiration !== null && Date.parse(key.expiration) <= now,
    })),
  }));

  return {
    canDelete: Boolean(api.preAuthKeys.delete),
    access: canGenerateAny || canGenerateOwn,
    currentHeadscaleUserId: isUserPrincipal(principal) ? principal.user.headscaleUserId : undefined,
    currentSubject: isUserPrincipal(principal) ? principal.user.subject : undefined,
    keys: listed,
    missing,
    selfServiceOnly: !canGenerateAny && canGenerateOwn,
    url: config.headscale.public_url ?? config.headscale.url,
    users,
  };
}

export const action = authKeysAction;
export const clientAction = toastClientAction;

const TAG_ONLY = "__tag_only";

export default function Page({
  loaderData: {
    keys,
    missing,
    users,
    url,
    access,
    canDelete,
    selfServiceOnly,
    currentHeadscaleUserId,
    currentSubject,
  },
}: Route.ComponentProps) {
  const { t } = useTranslation();
  const statusOptions = [
    { value: "active", label: t("Active", "有效") },
    { value: "used", label: t("Used", "已使用") },
    { value: "expired", label: t("Expired", "已过期") },
    { value: "reusable", label: t("Reusable", "可重复使用") },
    { value: "ephemeral", label: t("Ephemeral", "临时") },
  ] as const;
  type Status = (typeof statusOptions)[number]["value"];
  const [selectedUser, setSelectedUser] = useState<string | null>(null);
  const [status, setStatus] = useState<Status | null>("active");
  const allKeys = keys.flatMap(({ preAuthKeys }) => preAuthKeys);

  const missingUsers = missing.map(({ user }) => getUserDisplayName(user)).join(t(", ", "、"));
  const userOptions = [
    ...keys
      .filter((k): k is (typeof keys)[number] & { user: User } => k.user !== null)
      .map(({ user }) => ({ value: user.id, label: getUserDisplayName(user) })),
    ...(keys.some(({ user }) => user === null)
      ? [{ value: TAG_ONLY, label: t("Tags only", "仅标签") }]
      : []),
  ];

  // Deleting the last key for a user removes their filter option too.
  const activeUser = userOptions.some(({ value }) => value === selectedUser) ? selectedUser : null;
  const filteredKeys = useMemo(() => {
    return keys
      .filter(({ user }) => {
        if (activeUser === null) {
          return true;
        }

        if (activeUser === TAG_ONLY) {
          return user === null;
        }

        return user?.id === activeUser;
      })
      .flatMap(({ preAuthKeys }) => preAuthKeys)
      .filter((key) => {
        switch (status) {
          case null:
            return true;
          case "ephemeral":
            return key.ephemeral;
          case "reusable":
            return key.reusable;
          case "expired":
            return key.expired;
          case "used":
            return key.used && !key.reusable;
          case "active":
            return !key.expired && (!key.used || key.reusable);
        }
      })
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }, [keys, activeUser, status]);

  return (
    <>
      <PageHeader
        isSubpage
        actions={
          access ? (
            <>
              <MikroTikDialog url={url} />
              <AddAuthKey
                currentHeadscaleUserId={currentHeadscaleUserId}
                currentSubject={currentSubject}
                selfServiceOnly={selfServiceOnly}
                url={url}
                users={users}
              />
            </>
          ) : undefined
        }
        description={
          <>
            {t("Register machines without signing in.", "无需交互登录即可注册设备。")}{" "}
            <Link external styled to="https://tailscale.com/kb/1085/auth-keys/">
              {t("Docs", "文档")}
            </Link>
          </>
        }
        title={t("Auth keys", "认证密钥")}
      />
      {!access && (
        <Callout className="mb-6">
          {t(
            "Your permissions don't allow creating auth keys. Ask an administrator to create one for you.",
            "没有创建认证密钥的权限，请联系管理员。",
          )}
        </Callout>
      )}
      {missing.length > 0 && (
        <Callout
          className="mb-6"
          title={t("Some keys couldn't be loaded", "部分密钥加载失败")}
          variant="error"
        >
          {t(
            `Headplane couldn't fetch the keys for ${missingUsers}. Check the server logs for details.`,
            `无法获取 ${missingUsers} 的密钥，请查看服务器日志了解详情。`,
          )}
        </Callout>
      )}
      {allKeys.length > 0 && !allKeys.some((key) => key.editVersion) && (
        <p className="text-muted mb-4 text-sm">
          {t(
            "Editing requires a Headscale DIY server with auth key updates enabled.",
            "如需编辑原密钥，请升级到支持密钥修改的 Headscale DIY 服务端。",
          )}
        </p>
      )}
      {allKeys.length === 0 ? (
        <p className="text-muted text-sm">{t("No auth keys yet.", "暂无认证密钥。")}</p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {userOptions.length > 1 && (
              <FilterDropdown
                label={t("User", "用户")}
                onChange={setSelectedUser}
                options={userOptions}
                value={activeUser}
              />
            )}
            <FilterDropdown
              label={t("Status", "状态")}
              onChange={(value) => setStatus(value as Status | null)}
              options={statusOptions}
              value={status}
            />
            <span className="text-muted ml-auto text-xs tabular-nums">
              {t(
                `${filteredKeys.length} ${filteredKeys.length === 1 ? "key" : "keys"}`,
                `共 ${filteredKeys.length} 个密钥`,
              )}
            </span>
          </div>
          {filteredKeys.length === 0 ? (
            <p className="text-muted border-line border-t py-2.5 text-sm">
              {t("No keys match these filters.", "没有符合筛选条件的密钥。")}
            </p>
          ) : (
            <Table className="max-sm:block max-sm:min-w-0">
              <thead className="max-sm:sr-only">
                <tr>
                  <TableHeader>{t("Key", "密钥")}</TableHeader>
                  <TableHeader>{t("User", "用户")}</TableHeader>
                  <TableHeader>{t("Expires", "到期时间")}</TableHeader>
                  <TableHeader>{t("Created", "创建时间")}</TableHeader>
                  <TableHeader className="w-px text-right">{t("Actions", "操作")}</TableHeader>
                </tr>
              </thead>
              <TableBody className="max-sm:block">
                {filteredKeys.map((key) => {
                  // Headscale reports some users by email instead of id.
                  // https://github.com/juanfont/headscale/issues/2520
                  const user = key.user ? users.find((u) => u.id === key.user?.id) : null;
                  if (user === undefined) {
                    return null;
                  }

                  return (
                    <AuthKeyRow
                      authKey={key}
                      key={key.id}
                      user={user}
                      canDelete={canDelete}
                      selfServiceOnly={selfServiceOnly}
                    />
                  );
                })}
              </TableBody>
            </Table>
          )}
        </>
      )}
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <PageError error={error} page="auth keys" />;
}
