import { Outlet } from "react-router";

import PageHeader from "~/components/page-header";
import { authContext, headscaleConfigContext } from "~/server/context";
import { Capabilities } from "~/server/web/roles";
import { useTranslation } from "~/utils/i18n";

import type { Route } from "./+types/layout";

export async function loader({ request, context }: Route.LoaderArgs) {
  const auth = context.get(authContext);
  const principal = await auth.require(request);
  const headscaleConfig = context.get(headscaleConfigContext);

  return {
    notifications: auth.can(principal, Capabilities.configure_iam),
    hasRestrictions: headscaleConfig.writable() && headscaleConfig.hasOIDCConfig(),
  };
}

export default function Layout() {
  const { t } = useTranslation();

  return (
    <>
      <PageHeader
        description={t(
          "Manage users, machine enrollment, sign-in restrictions and the Headplane agent.",
          "管理用户、设备接入、登录权限和 Headplane Agent。",
        )}
        title={t("Settings", "设置")}
      />
      <Outlet />
    </>
  );
}
