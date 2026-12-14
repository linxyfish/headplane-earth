import { useState } from "react";

import ActionDialog from "~/components/action-dialog";
import Callout from "~/components/callout";
import Code from "~/components/code";
import Link from "~/components/link";
import TokenList from "~/components/token-list";
import type { Machine } from "~/types";
import { useTranslation } from "~/utils/i18n";

interface TagsProps {
  machine: Machine;
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  existingTags?: string[];
  // Tags declared under `tagOwners`. Others are assignable but match no rule.
  policyTags?: string[];
}

export default function Tags({ machine, isOpen, setIsOpen, existingTags, policyTags }: TagsProps) {
  const { t } = useTranslation();
  const [tags, setTags] = useState([...machine.tags]);
  const undeclaredTags =
    policyTags === undefined ? [] : tags.filter((tag) => !policyTags.includes(tag));
  const isUnchanged =
    tags.length === machine.tags.length && tags.every((tag) => machine.tags.includes(tag));

  return (
    <ActionDialog
      description={
        <>
          {t(
            "Tags let your access control policy refer to machines by role.",
            "访问控制策略可通过标签按用途识别设备。",
          )}{" "}
          <Link external styled to="https://tailscale.com/kb/1068/acl-tags">
            {t("Docs", "文档")}
          </Link>
        </>
      }
      fields={{ node_id: machine.id }}
      intent="update_tags"
      isDisabled={isUnchanged}
      onOpenChange={setIsOpen}
      open={isOpen}
      submitLabel={t("Save tags", "保存标签")}
      title={t(`Tags for ${machine.givenName}`, `${machine.givenName} 的标签`)}
    >
      {tags.map((tag) => (
        <input key={tag} name="tags" type="hidden" value={tag} />
      ))}
      <TokenList
        emptyText={t("No tags on this machine", "此设备暂无标签")}
        label={t("Tags", "标签")}
        normalize={(value) => (value.startsWith("tag:") ? value : `tag:${value}`)}
        onChange={setTags}
        placeholder="tag:server"
        suggestions={existingTags}
        validate={(value) => /^tag:\S+$/.test(value)}
        values={tags}
      />
      {undeclaredTags.length > 0 && (
        <Callout variant="warning">
          {t(
            <>
              {undeclaredTags.join(", ")} {undeclaredTags.length === 1 ? "isn't" : "aren't"}{" "}
              declared under <Code>tagOwners</Code>, so no rule will match{" "}
              {undeclaredTags.length === 1 ? "it" : "them"}. Declare{" "}
              {undeclaredTags.length === 1 ? "it" : "them"} in{" "}
              <Link styled to="/acls">
                Access Control
              </Link>
              .
            </>,
            <>
              {undeclaredTags.join("、")} 尚未在 <Code>tagOwners</Code>{" "}
              中声明，因此不会匹配任何访问规则。请前往{" "}
              <Link styled to="/acls">
                访问控制
              </Link>{" "}
              中声明。
            </>,
          )}
        </Callout>
      )}
    </ActionDialog>
  );
}
