import { Check, CircleQuestionMark, Menu as MenuIcon, Monitor, Moon, Sun } from "lucide-react";
import {
  Link as RouterLink,
  matchPath,
  unstable_useRoute as useRoute,
  useLocation,
  useNavigate,
  useSubmit,
} from "react-router";

import Avatar from "~/components/avatar";
import LanguageSwitch from "~/components/language-switch";
import Link from "~/components/link";
import LogoMark from "~/components/logo-mark";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "~/components/menu";
import cn from "~/utils/cn";
import type { ColorScheme } from "~/utils/color-scheme";
import { useTranslation } from "~/utils/i18n";

export interface HeaderProps {
  user: {
    subject: string;
    name: string;
    email?: string;
    username?: string;
    picture?: string;
  };
  access: {
    ui: boolean;
    machines: boolean;
    dns: boolean;
    derp: boolean;
    users: boolean;
    policy: boolean;
    settings: boolean;
  };
  configAvailable: boolean;
}

export default function Header({ user, access, configAvailable }: HeaderProps) {
  const { t } = useTranslation();
  const hasSettings = access.settings && configAvailable;
  const tabs = [
    {
      to: "/machines",
      label: t("Machines", "设备"),
      visible: access.machines,
      paths: ["/machines/*", "/derp"],
    },
    {
      to: "/acls",
      label: t("Access controls", "访问控制"),
      visible: access.policy,
      paths: ["/acls"],
    },
    { to: "/dns", label: "DNS", visible: access.dns && configAvailable, paths: ["/dns"] },
    {
      to: hasSettings ? "/settings" : "/users",
      label: t("Settings", "设置"),
      visible: hasSettings || access.users,
      paths: ["/settings/*", "/users"],
    },
  ];

  const colorSchemes = [
    { value: "system", label: t("System", "跟随系统"), icon: Monitor },
    { value: "light", label: t("Light", "浅色"), icon: Sun },
    { value: "dark", label: t("Dark", "深色"), icon: Moon },
  ] as const satisfies ReadonlyArray<{
    value: ColorScheme;
    label: string;
    icon: typeof Monitor;
  }>;

  const submit = useSubmit();
  const navigate = useNavigate();
  const showTabs = access.ui;
  const rootRoute = useRoute("root");
  const currentColorScheme: ColorScheme = rootRoute?.loaderData?.colorScheme ?? "system";
  // useLocation returns the path with the basename already stripped, which is
  // what `redirect()` expects — react-router re-applies the basename when
  // following the redirect on the client.
  const location = useLocation();
  const returnTo = location.pathname + location.search;
  const visibleTabs = tabs
    .filter((tab) => tab.visible)
    .map((tab) => ({
      ...tab,
      active: tab.paths.some((path) => matchPath(path, location.pathname)),
    }));

  return (
    <header className={cn("sticky top-0 z-20 bg-surface text-fg", "border-b border-line")}>
      <div className="container flex h-13 items-center gap-x-5">
        <div className="flex items-center gap-x-2">
          <LogoMark className="size-[18px] shrink-0" />
          <span className="text-sm font-semibold tracking-tight">headplane</span>
        </div>
        {showTabs && (
          <nav className="hidden h-full min-w-0 gap-x-0.5 overflow-x-auto text-[13px] font-medium md:flex">
            {visibleTabs.map((tab) => (
              <RouterLink
                key={tab.to}
                aria-current={tab.active ? "page" : undefined}
                className={cn(
                  "flex h-full items-center px-2.5 text-nowrap",
                  "focus-ring hover:text-fg",
                  tab.active ? "text-fg shadow-[inset_0_-2px_0_var(--color-accent)]" : "text-muted",
                )}
                prefetch="intent"
                to={tab.to}
              >
                {tab.label}
              </RouterLink>
            ))}
          </nav>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-x-2">
          <LanguageSwitch />
          {showTabs && (
            <Menu>
              <MenuTrigger className="text-muted hover:bg-hover hover:text-fg size-8 rounded-md md:hidden">
                <MenuIcon aria-label={t("Navigation", "导航")} className="size-4" />
              </MenuTrigger>
              <MenuContent align="end">
                {visibleTabs.map((tab) => (
                  <MenuItem key={tab.to} onClick={() => navigate(tab.to)}>
                    <span className={cn(tab.active && "text-accent font-medium")}>{tab.label}</span>
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>
          )}
          <Menu>
            <MenuTrigger className="text-muted hover:bg-hover hover:text-fg size-8 rounded-md">
              <CircleQuestionMark aria-label={t("Help", "帮助")} className="size-4" />
            </MenuTrigger>
            <MenuContent align="end">
              <MenuItem>
                <Link external to="https://headplane.net">
                  {t("Docs", "文档")}
                </Link>
              </MenuItem>
              <MenuItem>
                <Link external to="https://headscale.net">
                  Headscale
                </Link>
              </MenuItem>
              <MenuItem>
                <Link external to="https://tailscale.com/download">
                  {t("Download", "下载")}
                </Link>
              </MenuItem>
            </MenuContent>
          </Menu>
          <Menu>
            <MenuTrigger className="rounded-full">
              <Avatar name={user.name} src={user.picture} />
            </MenuTrigger>
            <MenuContent align="end">
              <MenuItem disabled>
                <div className="text-fg">
                  {user.subject === "api_key" ? (
                    <>
                      <p className="font-semibold">{t("API Key", "API 密钥")}</p>
                      <p>{user.name}</p>
                    </>
                  ) : (
                    <>
                      <p className="font-semibold">
                        {user.subject === "password" ? t("Administrator", "管理员") : user.name}
                      </p>
                      {user.email && <p>{user.email}</p>}
                    </>
                  )}
                </div>
              </MenuItem>
              <MenuSeparator />
              {colorSchemes.map(({ value, label, icon: Icon }) => (
                <MenuItem
                  key={value}
                  onClick={() =>
                    submit(
                      { colorScheme: value, returnTo },
                      { action: "/api/color-scheme", method: "POST" },
                    )
                  }
                >
                  <div className="flex items-center gap-x-2">
                    <Icon className="size-4" />
                    <span className="flex-1">{label}</span>
                    {currentColorScheme === value && <Check className="size-4" />}
                  </div>
                </MenuItem>
              ))}
              <MenuSeparator />
              <MenuItem
                variant="danger"
                onClick={() => submit({}, { action: "/logout", method: "POST" })}
              >
                {t("Logout", "退出登录")}
              </MenuItem>
            </MenuContent>
          </Menu>
        </div>
      </div>
    </header>
  );
}
