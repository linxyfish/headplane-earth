import { Construction, Eye, FileX, FlaskConical, Pencil, Shield, TagsIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Suspense, lazy, useMemo, useState } from "react";
import { isRouteErrorResponse, useFetcher } from "react-router";

import Button from "~/components/button";
import Callout from "~/components/callout";
import Code from "~/components/code";
import Link from "~/components/link";
import PageError, { ErrorState } from "~/components/page-error";
import PageHeader from "~/components/page-header";
import { Tabs, TabsList, TabsPanel, TabsTab } from "~/components/tabs";
import { isApiError } from "~/server/headscale/api/error-client";
import {
  parsePolicy,
  policyDestinations,
  policySources,
  serializePolicy,
  type Policy,
} from "~/utils/acl-policy";
import type { ActionResult } from "~/utils/form";
import { useTranslation } from "~/utils/i18n";
import { toastClientAction } from "~/utils/toast";

import type { Route } from "./+types/overview";
import { aclAction } from "./acl-action";
import { aclLoader } from "./acl-loader";
import Fallback from "./components/fallback";
import RulesEditor from "./components/rules-editor";
import TagsGroupsEditor from "./components/tags-groups-editor";

const LazyEditor = lazy(() =>
  import("./components/cm.client").then((m) => ({ default: m.Editor })),
);
const LazyDiffer = lazy(() =>
  import("./components/cm.client").then((m) => ({ default: m.Differ })),
);

export const loader = aclLoader;
export const action = aclAction;
export const clientAction = toastClientAction;

export default function Page({
  loaderData: { access, writable, canEditGrants, policy, users, tagUsage },
}: Route.ComponentProps) {
  const { t } = useTranslation();
  const [codePolicy, setCodePolicy] = useState(policy);
  const [savedPolicy, setSavedPolicy] = useState(policy);
  if (savedPolicy !== policy) {
    setSavedPolicy(policy);
    setCodePolicy(policy);
  }

  const fetcher = useFetcher<ActionResult>();
  const disabled = !access || !writable; // Disable if no permission or not writable

  const parsed = useMemo(() => parsePolicy(codePolicy), [codePolicy]);
  const sources = useMemo(
    () => (parsed.ok ? policySources(parsed.policy, users) : []),
    [parsed, users],
  );
  const destinations = useMemo(
    () => (parsed.ok ? policyDestinations(parsed.policy, users) : []),
    [parsed, users],
  );

  // The structured editors round-trip through the policy text, so the file
  // editor, the diff view and Save all work off one source of truth.
  function applyPolicy(next: Policy) {
    setCodePolicy(serializePolicy(next));
  }

  function structuredPanel(render: (value: Policy) => ReactNode) {
    if (!parsed.ok) {
      return (
        <div className="p-4">
          <Callout
            className="my-4 max-w-2xl"
            title={t("Policy cannot be edited visually", "暂时无法使用可视化编辑器")}
            variant="error"
          >
            {t("The policy could not be parsed (", "无法解析策略（")}
            {parsed.error}
            {t("). Fix it in the", "）。请在")} <Code>{t("Edit file", "编辑文件")}</Code>{" "}
            {t("tab and the visual editor will come back.", "中修正后再使用可视化编辑器。")}
          </Callout>
        </div>
      );
    }

    return (
      <div className="flex flex-col gap-4 p-4">
        {parsed.hasComments ? (
          <Callout
            className="my-4 max-w-2xl"
            title={t("Comments will be removed", "注释将被移除")}
            variant="warning"
          >
            {t(
              "This policy contains comments. Saving a change made in the visual editor rewrites the policy and drops them.",
              "此策略包含注释，保存可视化编辑结果会重写策略并移除注释。",
            )}
          </Callout>
        ) : null}
        {render(parsed.policy)}
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        description={
          <>
            {t(
              "The ACL file is used to define the access control rules for your network. You can find more information about the ACL file in the",
              "ACL 文件定义网络访问规则。详细信息请参阅",
            )}{" "}
            <Link external styled to="https://tailscale.com/kb/1018/acls">
              {t("Tailscale ACL guide", "Tailscale ACL 指南")}
            </Link>{" "}
            {t("and the", "和")}{" "}
            <Link external styled to="https://headscale.net/stable/ref/acls/">
              {t("Headscale docs", "Headscale 文档")}
            </Link>
            .
          </>
        }
        title={t("Access Control List (ACL)", "访问控制列表 (ACL)")}
      />
      {!access ? (
        <Callout
          className="my-4 max-w-2xl"
          title={t("ACL Policy restricted", "ACL 策略受限")}
          variant="warning"
        >
          {t(
            "You do not have the necessary permissions to edit the Access Control List policy. Please contact your administrator to request access or to make changes to the ACL policy.",
            "没有编辑 ACL 策略的权限。请联系管理员申请权限或修改策略。",
          )}
        </Callout>
      ) : !writable ? (
        <Callout
          className="my-4 max-w-2xl"
          title={t("Read-only ACL Policy", "ACL 策略只读")}
          variant="error"
        >
          {t("The ACL policy mode is most likely set to", "Headscale 的策略模式可能已设为")}{" "}
          <Code>file</Code>{" "}
          {t(
            "in your Headscale configuration. This means that the ACL file cannot be edited through the web interface. In order to resolve this, you'll need to set",
            "，无法在网页中编辑。请将",
          )}{" "}
          <Code>policy.mode</Code> {t("to", "改为")} <Code>database</Code>{" "}
          {t("in your Headscale configuration.", "并保存 Headscale 配置。")}
        </Callout>
      ) : undefined}
      {fetcher.data?.ok === false && (
        <Callout
          className="my-4 max-w-2xl"
          title={t("Couldn't save the policy", "无法保存策略")}
          variant="error"
        >
          {fetcher.data.errors.form ?? fetcher.data.errors.policy}
        </Callout>
      )}
      <Tabs className="mb-4" label={t("ACL Editor", "ACL 编辑器")} defaultValue="rules">
        <TabsList>
          <TabsTab value="rules">
            <div className="flex items-center gap-2">
              <Shield className="p-1" />
              <span>{t("Rules", "规则")}</span>
            </div>
          </TabsTab>
          <TabsTab value="tags">
            <div className="flex items-center gap-2">
              <TagsIcon className="p-1" />
              <span>{t("Tags & Groups", "标签与用户组")}</span>
            </div>
          </TabsTab>
          <TabsTab value="edit">
            <div className="flex items-center gap-2">
              <Pencil className="p-1" />
              <span>{t("Edit file", "编辑文件")}</span>
            </div>
          </TabsTab>
          <TabsTab value="diff">
            <div className="flex items-center gap-2">
              <Eye className="p-1" />
              <span>{t("Preview changes", "预览更改")}</span>
            </div>
          </TabsTab>
          <TabsTab value="preview">
            <div className="flex items-center gap-2">
              <FlaskConical className="p-1" />
              <span>{t("Preview rules", "预览规则")}</span>
            </div>
          </TabsTab>
        </TabsList>
        <TabsPanel value="rules">
          {structuredPanel((value) => (
            <RulesEditor
              canEditGrants={canEditGrants}
              destinations={destinations}
              isDisabled={disabled}
              onChange={applyPolicy}
              policy={value}
              sources={sources}
            />
          ))}
        </TabsPanel>
        <TabsPanel value="tags">
          {structuredPanel((value) => (
            <TagsGroupsEditor
              isDisabled={disabled}
              onChange={applyPolicy}
              policy={value}
              tagUsage={tagUsage}
              users={users}
            />
          ))}
        </TabsPanel>
        <TabsPanel value="edit">
          <Suspense fallback={<Fallback />}>
            <LazyEditor isDisabled={disabled} onChange={setCodePolicy} value={codePolicy} />
          </Suspense>
        </TabsPanel>
        <TabsPanel value="diff">
          <Suspense fallback={<Fallback />}>
            <LazyDiffer left={policy} right={codePolicy} />
          </Suspense>
        </TabsPanel>
        <TabsPanel value="preview">
          <div className="flex flex-col items-center py-8">
            <Construction />
            <p className="mt-4 w-1/2 text-center">
              {t(
                "Previewing rules is not available yet. This feature is still in development and is pretty complicated to implement. Hopefully I will be able to get to it soon.",
                "规则预览功能仍在开发中。",
              )}
            </p>
          </div>
        </TabsPanel>
      </Tabs>
      <Button
        className="mr-2"
        disabled={
          disabled ||
          fetcher.state !== "idle" ||
          codePolicy.trim().length === 0 ||
          !parsed.ok ||
          codePolicy === policy
        }
        onClick={() => {
          fetcher.submit({ intent: "save", policy: codePolicy }, { method: "POST" });
        }}
        variant="primary"
      >
        {t("Save", "保存")}
      </Button>
      <Button
        disabled={disabled || fetcher.state !== "idle" || codePolicy === policy}
        onClick={() => {
          // Reset the editor to the original policy
          setCodePolicy(policy);
        }}
      >
        {t("Discard changes", "放弃更改")}
      </Button>
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const { t } = useTranslation();
  if (
    isRouteErrorResponse(error) &&
    isApiError(error.data) &&
    error.data.rawData.includes("reading policy from path") &&
    error.data.rawData.includes("no such file or directory")
  ) {
    return (
      <ErrorState
        description={
          <>
            {t(
              "Headscale is set to read its policy from a file, and that file doesn't exist. Create it at the path in Headscale's config, or set",
              "Headscale 配置的策略文件不存在。请在配置指定的位置创建文件，或设置",
            )}{" "}
            <Code>policy.mode</Code> {t("to", "改为")} <Code>database</Code>{" "}
            {t("so Headplane can manage the policy here.", "以便在此管理策略。")}
          </>
        }
        icon={<FileX />}
        title={t("The policy file is missing", "找不到策略文件")}
      />
    );
  }

  return <PageError error={error} page="the access control policy" />;
}
