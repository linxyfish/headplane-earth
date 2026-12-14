import { useState } from "react";

import Input from "~/components/input";
import Link from "~/components/link";
import Select from "~/components/select";
import TokenList from "~/components/token-list";
import { KNOWN_SSH_ACTIONS, type SshRule } from "~/utils/acl-policy";
import { useTranslation } from "~/utils/i18n";

import EditorDialog from "./editor-dialog";

interface SshRuleDialogProps {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  rule?: SshRule;
  sources: string[];
  destinations: string[];
  onSave: (rule: SshRule) => void;
}

const EMPTY: SshRule = { action: "accept", src: [], dst: [], users: [], extra: {} };
const SSH_USERS = ["root", "autogroup:nonroot"];

export default function SshRuleDialog({
  isOpen,
  setIsOpen,
  rule,
  sources,
  destinations,
  onSave,
}: SshRuleDialogProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<SshRule>(() => structuredClone(rule ?? EMPTY));

  const isInvalid = draft.src.length === 0 || draft.dst.length === 0 || draft.users.length === 0;

  return (
    <EditorDialog
      description={
        <>
          {t(
            "SSH rules control Tailscale SSH access between nodes. Read the",
            "SSH 规则控制节点间的 Tailscale SSH 访问。请参阅",
          )}{" "}
          <Link external styled to="https://tailscale.com/kb/1193/tailscale-ssh">
            {t("Tailscale SSH documentation", "Tailscale SSH 文档")}
          </Link>{" "}
          {t("for details about check mode.", "了解验证模式。")}
        </>
      }
      isDisabled={isInvalid}
      isOpen={isOpen}
      onSubmit={() => onSave(draft)}
      setIsOpen={setIsOpen}
      submitLabel={rule ? t("Update rule", "更新规则") : t("Add rule", "添加规则")}
      title={rule ? t("Edit SSH rule", "编辑 SSH 规则") : t("New SSH rule", "新建 SSH 规则")}
    >
      <Select
        items={[
          {
            value: "accept",
            label: t("Accept — allow the session immediately", "接受 — 立即允许会话"),
          },
          {
            value: "check",
            label: t("Check — require periodic re-authentication", "验证 — 定期要求重新认证"),
          },
          // An action we do not know is listed as-is so it survives an edit.
          ...(KNOWN_SSH_ACTIONS.includes(draft.action)
            ? []
            : [{ value: draft.action, label: `${draft.action} — not known to Headplane` }]),
        ]}
        label={t("Action", "操作")}
        onValueChange={(value) => setDraft({ ...draft, action: value ?? draft.action })}
        value={draft.action}
      />
      <TokenList
        description={t("Who is allowed to open the SSH session.", "可发起 SSH 会话的身份。")}
        emptyText={t("No sources yet", "暂无来源")}
        label={t("Sources", "来源")}
        onChange={(src) => setDraft({ ...draft, src })}
        placeholder="group:ops"
        suggestions={sources}
        values={draft.src}
      />
      <TokenList
        description={t("The nodes that accept the SSH session.", "可接受 SSH 会话的节点。")}
        emptyText={t("No destinations yet", "暂无目标")}
        label={t("Destinations", "目标")}
        onChange={(dst) => setDraft({ ...draft, dst })}
        placeholder="tag:server"
        suggestions={destinations}
        values={draft.dst}
      />
      <TokenList
        description={t("The local Unix users that may be logged into.", "可登录的本地 Unix 用户。")}
        emptyText={t("No SSH users yet", "暂无 SSH 用户")}
        label={t("SSH users", "SSH 用户")}
        onChange={(users) => setDraft({ ...draft, users })}
        placeholder="autogroup:nonroot"
        suggestions={SSH_USERS}
        values={draft.users}
      />
      {draft.action === "check" ? (
        <Input
          description={t(
            "How long a check-mode session stays valid, for example 12h.",
            "验证模式下会话的有效期，例如 12h。",
          )}
          label={t("Check period", "验证周期")}
          onChange={(checkPeriod) =>
            setDraft({ ...draft, checkPeriod: checkPeriod.length > 0 ? checkPeriod : undefined })
          }
          placeholder="12h"
          value={draft.checkPeriod ?? ""}
        />
      ) : null}
    </EditorDialog>
  );
}
