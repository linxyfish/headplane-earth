import { useState } from "react";

import ActionDialog from "~/components/action-dialog";
import Callout from "~/components/callout";
import Code from "~/components/code";
import Link from "~/components/link";
import TokenList from "~/components/token-list";
import { isValidGroupName } from "~/utils/acl-policy";
import { useTranslation } from "~/utils/i18n";

interface UserGroupsProps {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  // The Headscale username, which is what the ACL policy references.
  userName: string;
  displayName: string;
  groups: string[];
  availableGroups: string[];
  // Whether the stored policy contains HuJSON comments, which saving drops.
  policyHasComments?: boolean;
}

export default function UserGroups({
  isOpen,
  setIsOpen,
  userName,
  displayName,
  groups,
  availableGroups,
  policyHasComments,
}: UserGroupsProps) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState([...groups]);
  const isUnchanged =
    selected.length === groups.length && selected.every((group) => groups.includes(group));

  return (
    <ActionDialog
      description={
        <>
          {t(
            "Groups live in the ACL policy, so saving rewrites its",
            "用户组保存在 ACL 策略中，保存后会重写其中的",
          )}{" "}
          <Code>groups</Code> {t("section.", "部分。")}{" "}
          <Link external styled to="https://tailscale.com/kb/1018/acls">
            {t("Docs", "文档")}
          </Link>
        </>
      }
      fields={{ user_name: userName }}
      intent="update_groups"
      isDisabled={isUnchanged}
      onOpenChange={setIsOpen}
      open={isOpen}
      submitLabel={t("Save groups", "保存用户组")}
      title={t(`Groups for ${displayName}`, `${displayName} 所属的用户组`)}
    >
      {selected.map((group) => (
        <input key={group} name="groups" type="hidden" value={group} />
      ))}
      <TokenList
        emptyText={t("This user isn't in any group", "此用户尚未加入任何用户组")}
        label={t("Groups", "用户组")}
        onChange={setSelected}
        placeholder="group:example"
        suggestions={availableGroups}
        validate={isValidGroupName}
        values={selected}
      />
      {policyHasComments && (
        <Callout variant="warning">
          {t(
            "Your policy has comments. Saving here rewrites the policy and drops them.",
            "策略含有注释，在此保存会重写策略并移除注释。",
          )}
        </Callout>
      )}
    </ActionDialog>
  );
}
