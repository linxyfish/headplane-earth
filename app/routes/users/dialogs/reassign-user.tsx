import { useState } from "react";

import ActionDialog from "~/components/action-dialog";
import Link from "~/components/link";
import RadioGroup from "~/components/radio-group";
import { Roles } from "~/server/web/roles";
import type { Role } from "~/server/web/roles";
import { useTranslation } from "~/utils/i18n";

interface ReassignProps {
  headplaneUserId: string;
  displayName: string;
  role: Role;
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
}

export default function ReassignUser({
  headplaneUserId,
  displayName,
  role,
  isOpen,
  setIsOpen,
}: ReassignProps) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string>(role);

  return (
    <ActionDialog
      description={
        <>
          {t(
            "Roles decide what the user can access in Headplane.",
            "角色决定用户在 Headplane 中的访问权限。",
          )}{" "}
          <Link external styled to="https://tailscale.com/kb/1138/user-roles">
            {t("Docs", "文档")}
          </Link>
        </>
      }
      fields={{ headplane_user_id: headplaneUserId }}
      intent="reassign"
      isDisabled={selected === role}
      onOpenChange={setIsOpen}
      open={isOpen}
      submitLabel={t("Change role", "更改角色")}
      title={t(`Change role for ${displayName}`, `更改 ${displayName} 的角色`)}
    >
      <RadioGroup
        className="gap-4"
        label={t("Role", "角色")}
        name="role"
        onValueChange={setSelected}
        value={selected}
      >
        {Object.keys(Roles)
          .filter((r) => r !== "owner")
          .map((r) => {
            const { name, desc } = mapRoleToName(r, t);
            return (
              <RadioGroup.Radio key={r} label={name} value={r}>
                <div>
                  <p className="font-medium">{name}</p>
                  <p className="text-muted">{desc}</p>
                </div>
              </RadioGroup.Radio>
            );
          })}
      </RadioGroup>
    </ActionDialog>
  );
}

function mapRoleToName(role: string, t: ReturnType<typeof useTranslation>["t"]) {
  switch (role) {
    case "admin":
      return {
        name: t("Admin", "管理员"),
        desc: t(
          "Can view the admin console, manage network, machine, and user settings.",
          "可访问管理控制台，管理网络、设备和用户设置。",
        ),
      };
    case "network_admin":
      return {
        name: t("Network Admin", "网络管理员"),
        desc: t(
          "Can view the admin console and manage ACLs and network settings. Cannot manage machines or users.",
          "可访问管理控制台，管理 ACL 和网络设置。无权管理设备或用户。",
        ),
      };
    case "it_admin":
      return {
        name: t("IT Admin", "IT 管理员"),
        desc: t(
          "Can view the admin console and manage machines and users. Cannot manage ACLs or network settings.",
          "可访问管理控制台，管理设备和用户。无权管理 ACL 或网络设置。",
        ),
      };
    case "auditor":
      return {
        name: t("Auditor", "审计员"),
        desc: t("Can view the admin console.", "可查看管理控制台。"),
      };
    case "viewer":
      return {
        name: t("Viewer", "查看者"),
        desc: t(
          "Can view machines, users, and generate their own auth keys.",
          "可查看设备和用户，并为自己生成认证密钥。",
        ),
      };
    case "member":
      return {
        name: t("Member", "成员"),
        desc: t("Cannot view the admin console.", "无法访问管理控制台。"),
      };
    default:
      return {
        name: role,
        desc: t("No description available.", "暂无角色说明。"),
      };
  }
}
