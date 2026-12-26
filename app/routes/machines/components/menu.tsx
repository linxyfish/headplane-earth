import { ChevronDown, Ellipsis, SquareTerminal } from "lucide-react";
import { useState } from "react";
import { useHref } from "react-router";

import Button from "~/components/button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "~/components/menu";
import type { NodeAccess } from "~/server/web/auth";
import type { User } from "~/types";
import { useTranslation } from "~/utils/i18n";
import { isNoExpiry, type PopulatedNode } from "~/utils/node-info";

import Delete from "../dialogs/delete";
import Expire from "../dialogs/expire";
import KeyExpiry from "../dialogs/key-expiry";
import Move from "../dialogs/move";
import Rename from "../dialogs/rename";
import Routes from "../dialogs/routes";
import Tags from "../dialogs/tags";

interface MenuProps {
  node: PopulatedNode;
  users: User[];
  magic?: string;
  isFullButton?: boolean;
  access: NodeAccess;
  existingTags?: string[];
  policyTags?: string[];
  supportsNodeOwnerChange: boolean;
  supportsDisablingKeyExpiry: boolean;
}

type Modal = "rename" | "expire" | "remove" | "routes" | "move" | "tags" | "key-expiry" | null;

export default function MachineMenu({
  node,
  magic,
  users,
  isFullButton,
  access,
  existingTags,
  policyTags,
  supportsNodeOwnerChange,
  supportsDisablingKeyExpiry,
}: MenuProps) {
  const { t } = useTranslation();
  const [modal, setModal] = useState<Modal>(null);
  const isFull = access === "full";
  const sshUrl = useHref(`/ssh/${encodeURIComponent(node.givenName)}`);
  const supportsTailscaleSSH = node.hostInfo?.sshHostKeys && node.hostInfo?.sshHostKeys.length > 0;

  return (
    <div className="flex items-center justify-end gap-1.5">
      {modal === "remove" && (
        <Delete
          isOpen={modal === "remove"}
          machine={node}
          setIsOpen={(isOpen) => {
            if (!isOpen) setModal(null);
          }}
        />
      )}
      {modal === "move" && (
        <Move
          isOpen={modal === "move"}
          machine={node}
          setIsOpen={(isOpen) => {
            if (!isOpen) setModal(null);
          }}
          users={users}
        />
      )}
      {modal === "rename" && (
        <Rename
          isOpen={modal === "rename"}
          machine={node}
          magic={magic}
          setIsOpen={(isOpen) => {
            if (!isOpen) setModal(null);
          }}
        />
      )}
      {modal === "routes" && (
        <Routes
          isOpen={modal === "routes"}
          node={node}
          setIsOpen={(isOpen) => {
            if (!isOpen) setModal(null);
          }}
        />
      )}
      {modal === "key-expiry" && (
        <KeyExpiry
          isOpen
          machine={node}
          setIsOpen={(isOpen) => {
            if (!isOpen) setModal(null);
          }}
        />
      )}
      {modal === "tags" && (
        <Tags
          existingTags={existingTags}
          policyTags={policyTags}
          isOpen={modal === "tags"}
          machine={node}
          setIsOpen={(isOpen) => {
            if (!isOpen) setModal(null);
          }}
        />
      )}
      {node.expired && modal === "expire" ? undefined : (
        <Expire
          isOpen={modal === "expire"}
          machine={node}
          setIsOpen={(isOpen) => {
            if (!isOpen) setModal(null);
          }}
        />
      )}

      <Button
        nativeButton={false}
        render={<a href={sshUrl} target="_blank" rel="noopener noreferrer" />}
        size={isFullButton ? "md" : "sm"}
        variant={isFullButton && supportsTailscaleSSH ? "primary" : "secondary"}
        aria-label={t(`SSH terminal for ${node.givenName}`, `打开 ${node.givenName} 的 SSH 终端`)}
        title={t("Open SSH terminal in a new tab", "在新标签页打开 SSH 终端")}
      >
        <SquareTerminal className="size-3.5" aria-hidden />
        {t("SSH terminal", "SSH 终端")}
      </Button>
      <Menu disabled={access === "none"}>
        <MenuTrigger
          className={
            isFullButton
              ? "border-line-strong bg-surface hover:bg-hover h-8 gap-x-1.5 rounded-md border px-3 text-sm font-medium"
              : "text-muted hover:bg-hover hover:text-fg size-7 rounded-md"
          }
        >
          {isFullButton ? (
            <>
              {t("Manage", "管理")}
              <ChevronDown className="size-3.5" />
            </>
          ) : (
            <Ellipsis className="size-4" />
          )}
        </MenuTrigger>
        <MenuContent>
          {isFull && supportsTailscaleSSH && (
            <>
              <MenuItem
                onClick={() =>
                  window.open(
                    sshUrl + "?configure=relay",
                    "_blank",
                    "noopener,noreferrer,width=900,height=800",
                  )
                }
              >
                {t("Push Peer Relay settings via SSH", "SSH 下发 Peer Relay 配置")}
              </MenuItem>
              <MenuItem
                onClick={() =>
                  window.open(
                    sshUrl + "?configure=direct",
                    "_blank",
                    "noopener,noreferrer,width=900,height=800",
                  )
                }
              >
                {t("Configure direct UDP via SSH", "SSH 下发禁直连配置")}
              </MenuItem>
            </>
          )}
          <MenuItem onClick={() => setModal("rename")}>
            {t("Edit machine name", "编辑设备名称")}
          </MenuItem>
          {isFull && supportsDisablingKeyExpiry && (
            <MenuItem onClick={() => setModal("key-expiry")}>
              {isNoExpiry(node.expiry) ? t("Enable", "启用") : t("Disable", "停用")}{" "}
              {t("key expiry", "密钥过期")}
            </MenuItem>
          )}
          {isFull && (
            <MenuItem onClick={() => setModal("routes")}>
              {t("Edit route settings", "编辑路由设置")}
            </MenuItem>
          )}
          {isFull && (
            <MenuItem onClick={() => setModal("tags")}>
              {t("Edit ACL tags", "编辑 ACL 标签")}
            </MenuItem>
          )}
          {isFull && supportsNodeOwnerChange && (
            <MenuItem onClick={() => setModal("move")}>{t("Change owner", "更改所有者")}</MenuItem>
          )}
          <MenuSeparator />
          {!isNoExpiry(node.expiry) && (
            <MenuItem variant="danger" disabled={node.expired} onClick={() => setModal("expire")}>
              {t("Expire", "设为过期")}
            </MenuItem>
          )}
          <MenuItem variant="danger" onClick={() => setModal("remove")}>
            {t("Remove", "移除")}
          </MenuItem>
        </MenuContent>
      </Menu>
    </div>
  );
}
