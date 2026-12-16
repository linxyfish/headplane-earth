import ActionDialog from "~/components/action-dialog";
import Chip from "~/components/chip";
import { RemoveButton } from "~/components/section";
import { TableCell } from "~/components/table";
import type { PreAuthKey, User } from "~/types";
import { useTranslation } from "~/utils/i18n";
import { formatTimeDelta, formatTimeUntil } from "~/utils/time";
import { getUserDisplayName } from "~/utils/user";

import EditAuthKey from "./dialogs/edit-auth-key";
import ExpireAuthKey from "./dialogs/expire-auth-key";

interface Props {
  authKey: PreAuthKey & { expired: boolean };
  user: User | null;
  canDelete: boolean;
  selfServiceOnly: boolean;
}

export default function AuthKeyRow({ authKey, user, canDelete, selfServiceOnly }: Props) {
  const { t, locale } = useTranslation();
  const createdAt = new Date(authKey.createdAt);
  const expiration = authKey.expiration ? new Date(authKey.expiration) : null;
  const isPastExpiry = authKey.expired;
  const expiredAgo = isPastExpiry && expiration ? formatTimeDelta(expiration, locale) : undefined;
  const isSpent = authKey.used && !authKey.reusable;

  const canManage = !selfServiceOnly || (user && !authKey.aclTags.length);
  const active = !isPastExpiry && !isSpent;

  return (
    <tr className="max-sm:grid max-sm:grid-cols-2 max-sm:py-2">
      <TableCell className="max-sm:col-span-2 max-sm:py-1">
        {authKey.description && (
          <div className="font-medium wrap-anywhere">{authKey.description}</div>
        )}
        <div className="font-mono text-xs break-all">{authKey.key}</div>
        <div className="text-muted mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          {authKey.aclTags.map((tag) => (
            <span className="font-mono" key={tag}>
              {tag}
            </span>
          ))}
          <Chip
            className="text-xs"
            text={
              authKey.reusable
                ? t("Reusable", "可重复使用")
                : isSpent
                  ? t("Used", "已使用")
                  : t("Single use", "一次性")
            }
          />
          {authKey.ephemeral && <Chip className="text-xs" text={t("Ephemeral", "临时")} />}
        </div>
      </TableCell>
      <TableCell className="wrap-anywhere max-sm:py-1">
        <span className="text-muted mr-1 text-xs sm:hidden">{t("User", "用户")}</span>
        {user ? (
          getUserDisplayName(user)
        ) : (
          <span className="text-muted">{t("Tags only", "仅标签")}</span>
        )}
      </TableCell>
      <TableCell
        className={
          isPastExpiry
            ? "text-muted max-sm:py-1 sm:whitespace-nowrap"
            : "max-sm:py-1 sm:whitespace-nowrap"
        }
        suppressHydrationWarning
        title={expiration?.toLocaleString(locale)}
      >
        <span className="text-muted mr-1 text-xs sm:hidden">{t("Expires", "到期时间")}</span>
        {!expiration
          ? t("Never", "永不过期")
          : isPastExpiry
            ? t(`Expired ${expiredAgo}`, `${expiredAgo}过期`)
            : formatTimeUntil(expiration, locale)}
      </TableCell>
      <TableCell
        className="text-muted whitespace-nowrap max-sm:col-span-2 max-sm:py-1"
        suppressHydrationWarning
        title={createdAt.toLocaleString(locale)}
      >
        <span className="mr-1 text-xs sm:hidden">{t("Created", "创建时间")}</span>
        {formatTimeDelta(createdAt, locale)}
      </TableCell>
      <TableCell className="py-1.5 text-right align-middle max-sm:col-span-2 max-sm:py-0">
        {canManage && (
          <div className="flex items-center justify-end gap-1 whitespace-nowrap max-sm:[&>button]:min-h-11 max-sm:[&>button]:min-w-11">
            {active && authKey.editVersion && (
              <EditAuthKey authKey={authKey} selfServiceOnly={selfServiceOnly} />
            )}
            {active && <ExpireAuthKey authKey={authKey} />}
            {canDelete && (
              <ActionDialog
                intent="delete"
                fields={{ key_id: authKey.id, user_id: user?.id ?? "" }}
                isDestructive
                title={t("Delete auth key #", "删除认证密钥 #") + authKey.id + t("?", "？")}
                description={
                  <>
                    <span className="mb-2 block font-mono break-all">{authKey.key}</span>
                    {t(
                      "This key will be removed from the list and can no longer register devices. Existing devices stay connected. This cannot be undone.",
                      "删除后，密钥将从列表移除，无法再注册新设备。已注册的设备不受影响。此操作无法撤销。",
                    )}
                  </>
                }
                submitLabel={t("Delete key", "确认删除")}
                trigger={<RemoveButton>{t("Delete", "删除")}</RemoveButton>}
              />
            )}
          </div>
        )}
      </TableCell>
    </tr>
  );
}
