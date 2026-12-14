import { data } from "react-router";

import Callout from "~/components/callout";
import Link from "~/components/link";
import PageError from "~/components/page-error";
import PageHeader from "~/components/page-header";
import { authContext, headscaleConfigContext, integrationContext } from "~/server/context";
import { Capabilities } from "~/server/web/roles";
import { useTranslation } from "~/utils/i18n";
import { toastClientAction } from "~/utils/toast";

import type { Route } from "./+types/overview";
import { restrictionAction } from "./actions";
import RestrictionSection from "./restriction-section";

export async function loader({ request, context }: Route.LoaderArgs) {
  const auth = context.get(authContext);
  const headscaleConfig = context.get(headscaleConfigContext);

  const principal = await auth.requireCapability(request, Capabilities.read_users);

  const oidc = headscaleConfig.getOIDCConfig();
  if (!oidc) {
    throw data("OIDC is not configured on this Headscale instance.", {
      status: 501,
    });
  }

  return {
    access: auth.can(principal, Capabilities.configure_iam),
    settings: {
      domains: [...new Set(oidc.allowedDomains)],
      groups: [...new Set(oidc.allowedGroups)],
      users: [...new Set(oidc.allowedUsers)],
    },
    writable: headscaleConfig.writable(),
    isAutoApplied: context.get(integrationContext) !== undefined,
  };
}

export const action = restrictionAction;
export const clientAction = toastClientAction;

export default function Page({
  loaderData: { access, writable, isAutoApplied, settings },
}: Route.ComponentProps) {
  const { t } = useTranslation();
  const isDisabled = !writable || !access;

  return (
    <>
      <PageHeader
        isSubpage
        description={
          <>
            {t(
              "Limit who can sign in through OIDC. Headscale and Headplane both enforce these.",
              "限制通过 OIDC 登录的用户。Headscale 和 Headplane 都会执行这些限制。",
            )}{" "}
            <Link external styled to="https://headscale.net/stable/ref/oidc/#basic-configuration">
              {t("Docs", "文档")}
            </Link>
          </>
        }
        title={t("Sign-in restrictions", "登录限制")}
      />
      {isDisabled && (
        <Callout className="mb-6">
          {access
            ? t(
                "The Headscale configuration is read-only, so restrictions can't be changed here.",
                "Headscale 配置为只读，无法在此修改限制。",
              )
            : t(
                "Your permissions don't allow changes to sign-in restrictions.",
                "没有修改登录限制的权限。",
              )}
        </Callout>
      )}
      {!isDisabled && !isAutoApplied && (
        <Callout className="mb-6" variant="warning">
          {t(
            "Changes are saved to the Headscale configuration but only take effect once Headscale restarts. Set up an",
            "更改会写入 Headscale 配置，重启 Headscale 后生效。配置",
          )}{" "}
          <Link external styled to="https://headplane.net/configuration/integrations">
            {t("integration", "平台集成")}
          </Link>{" "}
          {t("to restart it automatically.", "后可自动重启。")}
        </Callout>
      )}
      <RestrictionSection isDisabled={isDisabled} type="domain" values={settings.domains} />
      <RestrictionSection isDisabled={isDisabled} type="group" values={settings.groups} />
      <RestrictionSection isDisabled={isDisabled} type="user" values={settings.users} />
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <PageError error={error} page="sign-in restrictions" />;
}
