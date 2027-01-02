import { Check, CircleQuestionMark, Monitor, Moon, Sun } from "lucide-react";
import type { ReactNode } from "react";
import { unstable_useRoute as useRoute, useLocation, useSubmit } from "react-router";

import Avatar from "~/components/avatar";
import LanguageSwitch from "~/components/language-switch";
import Link from "~/components/link";
import LogoMark from "~/components/logo-mark";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "~/components/menu";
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
  children?: ReactNode;
}

export default function Header({ user, children }: HeaderProps) {
  const { t } = useTranslation();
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
  const rootRoute = useRoute("root");
  const currentColorScheme: ColorScheme = rootRoute?.loaderData?.colorScheme ?? "system";
  // useLocation returns the path with the basename already stripped, which is
  // what `redirect()` expects — react-router re-applies the basename when
  // following the redirect on the client.
  const location = useLocation();
  const returnTo = location.pathname + location.search;

  return (
    <header className="bg-surface text-fg border-line sticky top-0 z-20 border-b">
      <div className="container flex h-13 items-center gap-2">
        {children}
        <div className="flex items-center gap-x-2">
          <LogoMark className="size-[18px] shrink-0" />
          <span className="text-sm font-semibold tracking-tight">headplane</span>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-x-2">
          <LanguageSwitch />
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
