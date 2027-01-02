import { Dialog } from "@base-ui/react/dialog";
import { Globe, Menu, Monitor, Settings, ShieldCheck, X } from "lucide-react";
import { useState } from "react";
import { Link, matchPath, useLocation, useRouteLoaderData } from "react-router";

import type { loader as settingsLoader } from "~/routes/settings/layout";
import cn from "~/utils/cn";
import { useTranslation } from "~/utils/i18n";

import type { Route } from "./+types/app";

type NavigationProps = Pick<Route.ComponentProps["loaderData"], "access" | "configAvailable">;

function linkStyle(current: boolean, parent = false) {
  return cn(
    "focus-ring flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-sm",
    current
      ? "bg-accent-subtle text-accent font-semibold shadow-[inset_3px_0_0_var(--hp-accent)]"
      : "hover:bg-hover hover:text-fg active:bg-subtle",
    !current && (parent ? "text-fg font-semibold" : "text-muted font-medium"),
  );
}

export function Sidebar({
  access,
  configAvailable,
  onNavigate,
}: NavigationProps & { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const settings = useRouteLoaderData<typeof settingsLoader>("routes/settings/layout");
  const hasSettings = access.settings && configAvailable;
  const sections = [
    {
      to: "/machines",
      label: t("Machines", "设备"),
      icon: Monitor,
      visible: access.machines,
      paths: ["/machines/*", "/derp"],
      items: access.derp
        ? [
            { to: "/machines", label: t("Machine list", "设备列表") },
            { to: "/derp", label: t("DERP management", "DERP 管理") },
          ]
        : [],
    },
    {
      to: "/acls",
      label: t("Access controls", "访问控制"),
      icon: ShieldCheck,
      visible: access.policy,
      paths: ["/acls"],
    },
    {
      to: "/dns",
      label: "DNS",
      icon: Globe,
      visible: access.dns && configAvailable,
      paths: ["/dns"],
    },
    {
      to: hasSettings ? "/settings" : "/users",
      label: t("Settings", "设置"),
      icon: Settings,
      visible: hasSettings || access.users,
      paths: ["/settings/*", "/users"],
      items: settings
        ? [
            ...(access.users ? [{ to: "/users", label: t("Users", "用户") }] : []),
            { to: "/settings/auth-keys", label: t("Auth keys", "认证密钥") },
            ...(settings.hasRestrictions
              ? [{ to: "/settings/restrictions", label: t("Sign-in restrictions", "登录限制") }]
              : []),
            { to: "/settings/agent", label: t("Agent", "Agent") },
            ...(settings.notifications
              ? [{ to: "/settings/notifications", label: t("Notifications", "通知") }]
              : []),
          ]
        : [],
    },
  ];

  return (
    <nav aria-label={t("Navigation", "导航")} className="space-y-1">
      {sections
        .filter((section) => section.visible)
        .map(({ to, label, icon: Icon, paths, items }) => {
          const active = paths.some((path) => matchPath(path, pathname));
          const children = active ? items : undefined;
          const selected = children?.find((item) =>
            matchPath({ path: item.to, end: false }, pathname),
          );
          const current = active && !selected;
          return (
            <div key={to}>
              <Link
                to={to}
                aria-current={current ? "page" : undefined}
                className={linkStyle(current, active)}
                prefetch="intent"
                onClick={onNavigate}
              >
                <Icon aria-hidden className={cn("size-4 shrink-0", active && "text-accent")} />
                {label}
              </Link>
              {children && children.length > 0 && (
                <div className="border-line mt-1 ml-5 space-y-1 border-l pl-2">
                  {children.map((item) => (
                    <Link
                      key={item.to}
                      to={item.to}
                      aria-current={item === selected ? "page" : undefined}
                      className={linkStyle(item === selected)}
                      prefetch="intent"
                      onClick={onNavigate}
                    >
                      {item.label}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          );
        })}
    </nav>
  );
}

export function MobileNavigation(props: NavigationProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger
        aria-label={t("Navigation", "导航")}
        className="focus-ring hover:bg-hover -ml-2 grid size-11 shrink-0 place-items-center rounded-md lg:hidden"
      >
        <Menu className="size-5" />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="bg-backdrop fixed inset-0 z-40" />
        <Dialog.Popup className="bg-surface text-fg shadow-overlay fixed inset-y-0 left-0 z-40 w-72 max-w-[85vw] overflow-y-auto overscroll-contain p-3 outline-hidden">
          <div className="mb-2 flex items-center justify-between pl-3">
            <Dialog.Title className="font-semibold">{t("Navigation", "导航")}</Dialog.Title>
            <Dialog.Close
              aria-label={t("Close", "关闭")}
              className="focus-ring hover:bg-hover grid size-11 place-items-center rounded-md"
            >
              <X className="size-5" />
            </Dialog.Close>
          </div>
          <Sidebar {...props} onNavigate={() => setOpen(false)} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
