import { useState } from "react";

import Input from "~/components/input";
import Select from "~/components/select";
import TokenList from "~/components/token-list";
import { isValidRoute } from "~/utils/acl-policy";
import { useTranslation } from "~/utils/i18n";

import EditorDialog from "./editor-dialog";

// `null` stands for exit nodes, anything else is a route prefix.
export type ApproverTarget = string | null;

interface AutoApproverDialogProps {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  // Absent when creating a new entry.
  target?: ApproverTarget;
  approvers?: string[];
  existingRoutes: string[];
  exitNodeApprovers: string[];
  suggestions: string[];
  onSave: (target: ApproverTarget, approvers: string[]) => void;
}

export default function AutoApproverDialog({
  isOpen,
  setIsOpen,
  target,
  approvers,
  existingRoutes,
  exitNodeApprovers,
  suggestions,
  onSave,
}: AutoApproverDialogProps) {
  const { t } = useTranslation();
  const isNew = target === undefined;
  const [isExitNode, setIsExitNode] = useState(target === null);
  const [route, setRoute] = useState(target ?? "");
  const [draft, setDraft] = useState<string[]>(() => [...(approvers ?? [])]);

  const trimmedRoute = route.trim();
  const isDuplicate = trimmedRoute !== target && existingRoutes.includes(trimmedRoute);
  const routeIsInvalid = !isValidRoute(trimmedRoute) || isDuplicate;
  const isInvalid = draft.length === 0 || (!isExitNode && routeIsInvalid);

  return (
    <EditorDialog
      description={t(
        "Routes and exit nodes advertised by these users, groups or tags are approved without manual review.",
        "自动批准这些用户、组或标签发布的路由和出口节点。",
      )}
      isDisabled={isInvalid}
      isOpen={isOpen}
      onSubmit={() => onSave(isExitNode ? null : trimmedRoute, draft)}
      setIsOpen={setIsOpen}
      submitLabel={isNew ? t("Add approvers", "添加审批人") : t("Update approvers", "更新审批人")}
      title={
        isNew
          ? t("New auto approver", "新建自动审批规则")
          : t("Edit auto approver", "编辑自动审批规则")
      }
    >
      {isNew ? (
        <Select
          items={[
            { value: "route", label: t("Subnet route", "子网路由") },
            { value: "exit", label: t("Exit node", "出口节点") },
          ]}
          label={t("Approve", "批准")}
          onValueChange={(value) => {
            const exit = value === "exit";
            setIsExitNode(exit);
            // There is only one exit node list, so start from what is there.
            if (exit) setDraft([...exitNodeApprovers]);
          }}
          value={isExitNode ? "exit" : "route"}
        />
      ) : null}
      {isExitNode ? null : (
        <Input
          errorMessage={
            isDuplicate
              ? t("This route already has approvers.", "此路由已有审批人。")
              : t(
                  "Enter an IPv4 or IPv6 prefix, for example 10.0.0.0/8.",
                  "请输入 IPv4 或 IPv6 前缀，例如 10.0.0.0/8。",
                )
          }
          invalid={trimmedRoute.length > 0 && routeIsInvalid}
          label={t("Route", "路由")}
          onChange={setRoute}
          placeholder="10.0.0.0/8"
          value={route}
        />
      )}
      <TokenList
        description={t(
          "Users, groups or tags whose machines are approved.",
          "自动批准符合这些用户、组或标签的设备。",
        )}
        emptyText={t("No approvers yet", "暂无审批人")}
        label={t("Approvers", "审批人")}
        onChange={setDraft}
        placeholder="tag:router"
        suggestions={suggestions}
        values={draft}
      />
    </EditorDialog>
  );
}
