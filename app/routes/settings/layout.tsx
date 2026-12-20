import { NavLink, Outlet, useRouteLoaderData } from "react-router";

import PageHeader from "~/components/page-header";
import type { loader as appLoader } from "~/layout/app";
import { authContext, headscaleConfigContext } from "~/server/context";
import { Capabilities } from "~/server/web/roles";
import cn from "~/utils/cn";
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

export default function Layout({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const access = useRouteLoaderData<typeof appLoader>("layout/app")?.access;
  const items = [
    ...(access?.users ? [{ to: "/users", label: t("Users", "用户") }] : []),
    { to: "/settings/auth-keys", label: t("Auth keys", "认证密钥") },
    ...(loaderData.hasRestrictions
      ? [{ to: "/settings/restrictions", label: t("Sign-in restrictions", "登录限制") }]
      : []),
    { to: "/settings/agent", label: t("Agent", "Agent") },
    ...(loaderData.notifications
      ? [{ to: "/settings/notifications", label: t("Notifications", "通知") }]
      : []),
  ];

  return (
    <>
      <PageHeader
        description={t(
          "Manage users, machine enrollment, sign-in restrictions and the Headplane agent.",
          "管理用户、设备接入、登录权限和 Headplane Agent。",
        )}
        title={t("Settings", "设置")}
      />
      <div className="grid gap-x-12 gap-y-6 md:grid-cols-[11rem_minmax(0,1fr)]">
        <nav aria-label={t("Settings", "设置")} className="min-w-0">
          <ul className="-mx-2 flex gap-1 overflow-x-auto md:mx-0 md:flex-col">
            {items.map((item) => (
              <li key={item.to}>
                <NavLink
                  className={({ isActive }) =>
                    cn(
                      "focus-ring flex min-h-11 items-center rounded-md px-2 text-sm whitespace-nowrap",
                      isActive
                        ? "bg-subtle text-fg font-medium"
                        : "text-muted hover:bg-hover hover:text-fg",
                    )
                  }
                  prefetch="intent"
                  to={item.to}
                >
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0">
          <Outlet />
        </div>
      </div>
    </>
  );
}
