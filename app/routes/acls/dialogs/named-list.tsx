import { useState } from "react";

import Input from "~/components/input";
import TokenList from "~/components/token-list";
import { isValidGroupName, isValidTagName } from "~/utils/acl-policy";
import { useTranslation } from "~/utils/i18n";

import EditorDialog from "./editor-dialog";

export type NamedListKind = "group" | "tag";

interface NamedListDialogProps {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  kind: NamedListKind;
  // Present when editing, absent when creating a new entry.
  name?: string;
  members?: string[];
  existingNames: string[];
  suggestions: string[];
  onSave: (name: string, members: string[]) => void;
}

function getCopy(t: <T>(en: T, zh: T) => T) {
  return {
    group: {
      title: t("group", "用户组"),
      prefix: "group:",
      field: t("Members", "成员"),
      fieldDescription: t(
        "Headscale users that belong to this group.",
        "属于此用户组的 Headscale 用户。",
      ),
      empty: t("No members yet", "暂无成员"),
      placeholder: "alice@",
      validate: isValidGroupName,
      hint: t(
        "Group names must start with group: and may only contain lowercase letters, numbers and dashes.",
        "用户组名称必须以 group: 开头，且只能包含小写字母、数字和连字符。",
      ),
    },
    tag: {
      title: t("tag", "标签"),
      prefix: "tag:",
      field: t("Tag owners", "标签所有者"),
      fieldDescription: t(
        "Users and groups allowed to assign this tag to a node.",
        "允许将此标签分配给设备的用户和用户组。",
      ),
      empty: t("No owners yet", "暂无所有者"),
      placeholder: "group:ops",
      validate: isValidTagName,
      hint: t(
        "Tag names must start with tag: and may only contain lowercase letters, numbers and dashes.",
        "标签名称必须以 tag: 开头，且只能包含小写字母、数字和连字符。",
      ),
    },
  } as const;
}

export default function NamedListDialog({
  isOpen,
  setIsOpen,
  kind,
  name,
  members,
  existingNames,
  suggestions,
  onSave,
}: NamedListDialogProps) {
  const { t } = useTranslation();
  const copy = getCopy(t)[kind];
  const [draftName, setDraftName] = useState(name ?? copy.prefix);
  const [draftMembers, setDraftMembers] = useState<string[]>(() => [...(members ?? [])]);

  const trimmedName = draftName.trim();
  const isDuplicate = trimmedName !== name && existingNames.includes(trimmedName);
  const nameIsInvalid = !copy.validate(trimmedName) || isDuplicate;
  // The field opens pre-filled with the `group:`/`tag:` prefix, which is not a
  // valid name yet. Saving stays blocked, but nothing is flagged until it is edited.
  const isPristine = trimmedName.length === 0 || trimmedName === copy.prefix;
  const showNameError = !isPristine && nameIsInvalid;

  return (
    <EditorDialog
      description={copy.hint}
      isDisabled={nameIsInvalid}
      isOpen={isOpen}
      onSubmit={() => onSave(trimmedName, draftMembers)}
      setIsOpen={setIsOpen}
      submitLabel={
        name
          ? t(`Update ${copy.title}`, `更新${copy.title}`)
          : t(`Add ${copy.title}`, `添加${copy.title}`)
      }
      title={
        name
          ? t(`Edit ${copy.title} ${name}`, `编辑${copy.title} ${name}`)
          : t(`New ${copy.title}`, `新建${copy.title}`)
      }
    >
      <Input
        errorMessage={
          isDuplicate
            ? t(`A ${copy.title} with this name already exists.`, `此${copy.title}名称已存在。`)
            : copy.hint
        }
        invalid={showNameError}
        label={t("Name", "名称")}
        onChange={setDraftName}
        placeholder={`${copy.prefix}example`}
        value={draftName}
      />
      <TokenList
        description={copy.fieldDescription}
        emptyText={copy.empty}
        label={copy.field}
        onChange={setDraftMembers}
        placeholder={copy.placeholder}
        suggestions={suggestions}
        values={draftMembers}
      />
    </EditorDialog>
  );
}
