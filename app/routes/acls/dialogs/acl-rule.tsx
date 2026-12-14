import { useState } from "react";

import Input from "~/components/input";
import Link from "~/components/link";
import TokenList from "~/components/token-list";
import { withDefaultPort, type AclRule } from "~/utils/acl-policy";
import { useTranslation } from "~/utils/i18n";

import EditorDialog from "./editor-dialog";

interface AclRuleDialogProps {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  rule?: AclRule;
  sources: string[];
  destinations: string[];
  onSave: (rule: AclRule) => void;
}

const EMPTY: AclRule = { action: "accept", src: [], dst: [], extra: {} };

export default function AclRuleDialog({
  isOpen,
  setIsOpen,
  rule,
  sources,
  destinations,
  onSave,
}: AclRuleDialogProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<AclRule>(() => structuredClone(rule ?? EMPTY));

  const isInvalid = draft.src.length === 0 || draft.dst.length === 0;

  return (
    <EditorDialog
      description={
        <>
          {t(
            "Access rules allow traffic from a set of sources to a set of destinations. Destinations must include a port, for example",
            "访问规则允许指定来源访问指定目标。目标应包含端口，例如",
          )}{" "}
          <code className="font-mono">tag:web:80,443</code>
          {t(". If you leave the port out,", "。省略端口时，系统会自动添加")}{" "}
          <code className="font-mono">:*</code> {t("is added for you. See the", "。完整语法见")}{" "}
          <Link external styled to="https://tailscale.com/kb/1018/acls">
            {t("Tailscale ACL guide", "Tailscale ACL 指南")}
          </Link>{" "}
          {t("for the full syntax.", "。")}
        </>
      }
      isDisabled={isInvalid}
      isOpen={isOpen}
      onSubmit={() => {
        // A hand-written policy may be missing the port spec Headscale wants.
        onSave({ ...draft, dst: draft.dst.map(withDefaultPort) });
      }}
      setIsOpen={setIsOpen}
      submitLabel={rule ? t("Update rule", "更新规则") : t("Add rule", "添加规则")}
      title={rule ? t("Edit access rule", "编辑访问规则") : t("New access rule", "新建访问规则")}
    >
      <TokenList
        description={t(
          "Groups, tags, hosts, users or autogroups allowed to initiate the connection.",
          "可发起连接的组、标签、主机、用户或自动组。",
        )}
        emptyText={t("No sources yet", "暂无来源")}
        label={t("Sources", "来源")}
        onChange={(src) => setDraft({ ...draft, src })}
        placeholder="group:eng"
        suggestions={sources}
        values={draft.src}
      />
      <TokenList
        description={t(
          "Where the traffic is allowed to go. A destination without a port becomes :* (all ports).",
          "允许访问的目标，未指定端口时默认使用 :*（所有端口）。",
        )}
        emptyText={t("No destinations yet", "暂无目标")}
        label={t("Destinations", "目标")}
        normalize={withDefaultPort}
        onChange={(dst) => setDraft({ ...draft, dst })}
        placeholder="tag:web:80,443"
        suggestions={destinations}
        values={draft.dst}
      />
      <Input
        description={t(
          "Optional. Restricts the rule to a single protocol (tcp, udp, icmp, ...).",
          "可选。将规则限定为一种协议，如 TCP、UDP 或 ICMP。",
        )}
        label={t("Protocol", "协议")}
        onChange={(proto) => setDraft({ ...draft, proto: proto.length > 0 ? proto : undefined })}
        placeholder="tcp"
        value={draft.proto ?? ""}
      />
    </EditorDialog>
  );
}
