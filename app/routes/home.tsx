import { Check, TriangleAlert } from "lucide-react";
import type React from "react";
import { redirect } from "react-router";

import androidSvg from "~/assets/android.svg";
import iosSvg from "~/assets/ios.svg";
import macosSvg from "~/assets/macos.svg";
import windowsSvg from "~/assets/windows.svg";
import Button from "~/components/button";
import CodeBlock from "~/components/code-block";
import Link from "~/components/link";
import {
  appConfigContext,
  authContext,
  headscaleConfigContext,
  headscaleLiveStoreContext,
  requestApiContext,
} from "~/server/context";
import { usersResource } from "~/server/headscale/live-store";
import { isUserPrincipal } from "~/server/web/auth";
import { autoLink } from "~/server/web/link";
import { Capabilities } from "~/server/web/roles";
import { useTranslation } from "~/utils/i18n";

import type { Route } from "./+types/home";
import Shell, { SignedIn } from "./auth/login/shell";

export async function loader({ request, context }: Route.LoaderArgs) {
  const auth = context.get(authContext);
  const config = context.get(appConfigContext);
  const headscaleConfig = context.get(headscaleConfigContext);

  let principal: Awaited<ReturnType<typeof auth.require>>;
  try {
    principal = await auth.require(request);
  } catch {
    return redirect("/login");
  }

  // API key sessions always have dashboard access.
  if (!isUserPrincipal(principal)) {
    return redirect("/machines");
  }

  // Retried on every load, so the page links itself once the account's
  // Headscale user appears, like after a device's first SSO sign-in.
  const isLinked = Boolean(principal.user.headscaleUserId);
  if (!isLinked && (await autoLink({ request, context }, principal))) {
    return redirect("/");
  }

  if (auth.can(principal, Capabilities.ui_access)) {
    return redirect("/machines");
  }

  let linkedName: string | undefined;
  if (isLinked) {
    try {
      const { api } = await context.get(requestApiContext)(request);
      const users = await context.get(headscaleLiveStoreContext).get(usersResource, api);
      linkedName = users.data.find((u) => u.id === principal.user.headscaleUserId)?.name;
    } catch {
      // Headscale is unreachable, so show the link without a name
    }
  }

  return {
    email: principal.profile.email ?? principal.profile.name,
    hasHeadscaleSso: headscaleConfig.readable() ? headscaleConfig.hasOIDCConfig() : undefined,
    isLinked,
    linkedName,
    server: config.headscale.public_url ?? config.headscale.url,
  };
}

const downloads = [
  {
    href: "https://pkgs.tailscale.com/stable/tailscale-setup-latest.exe",
    icon: windowsSvg,
    name: "Windows",
  },
  {
    href: "https://pkgs.tailscale.com/stable/Tailscale-latest-macos.pkg",
    icon: macosSvg,
    name: "macOS",
  },
  {
    href: "https://apps.apple.com/us/app/tailscale/id1470499037",
    icon: iosSvg,
    name: "iOS",
  },
  {
    href: "https://play.google.com/store/apps/details?id=com.tailscale.ipn",
    icon: androidSvg,
    name: "Android",
  },
];

export default function Home({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const { email, server } = loaderData;

  return (
    <Shell
      description={t(
        "You don't have access to the dashboard, but your devices can still join the network.",
        "当前账号无权访问控制台，仍可将设备接入网络。",
      )}
      isWide
      title={t("Connect your devices", "连接设备")}
    >
      <ol className="flex flex-col gap-6">
        <Step number={1} title={t("Install Tailscale", "安装 Tailscale")}>
          <div className="flex flex-wrap gap-2">
            {downloads.map((d) => (
              <Button
                key={d.name}
                nativeButton={false}
                render={<a href={d.href} rel="noreferrer" target="_blank" />}
                size="sm"
              >
                <img alt="" className="size-3.5 dark:invert" src={d.icon} />
                {d.name}
              </Button>
            ))}
          </div>
          <p className="text-muted mt-4 mb-2 text-sm">
            {t("On Linux, use the install script (", "在 Linux 上使用安装脚本（")}
            <Link
              external
              styled
              to="https://github.com/tailscale/tailscale/blob/main/scripts/installer.sh"
            >
              {t("source", "源代码")}
            </Link>
            ):
          </p>
          <CodeBlock>curl -fsSL https://tailscale.com/install.sh | sh</CodeBlock>
        </Step>
        <Step number={2} title={t("Sign in to this network", "登录此网络")}>
          <CodeBlock>{`tailscale up --login-server=${server}`}</CodeBlock>
          <p className="text-muted mt-2 text-sm">
            {t(
              "Then open the link it prints. In the desktop and mobile apps, set a custom coordination server to",
              "打开命令输出的链接。使用桌面或移动客户端时，请将自定义协调服务器设为",
            )}{" "}
            <span className="text-fg break-all">{server}</span> {t("instead.", "。")}
          </p>
        </Step>
      </ol>
      <LinkStatus {...loaderData} />
      <SignedIn name={email} />
    </Shell>
  );
}

function Step({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <li className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3">
      <span className="border-line-strong text-muted flex size-5 items-center justify-center rounded-full border text-xs font-medium">
        {number}
      </span>
      <h2 className="font-medium">{title}</h2>
      <div className="col-start-2 mt-3">{children}</div>
    </li>
  );
}

interface LinkStatusProps {
  hasHeadscaleSso?: boolean;
  isLinked: boolean;
  linkedName?: string;
}

function LinkStatus({ hasHeadscaleSso, isLinked, linkedName }: LinkStatusProps) {
  const { t } = useTranslation();
  if (isLinked) {
    return (
      <Status icon={<Check className="text-ok size-4" />}>
        {linkedName ? (
          <>
            {t("Linked as", "已关联为")} <span className="font-medium">{linkedName}</span>
          </>
        ) : (
          t("Your account is linked", "账号已关联")
        )}
        {hasHeadscaleSso === false && (
          <Detail>
            {t("An administrator approves each new device.", "新增设备需管理员审批。")}
          </Detail>
        )}
      </Status>
    );
  }

  if (hasHeadscaleSso) {
    return (
      <Status
        icon={
          <span className="relative flex size-2">
            <span className="bg-accent absolute inset-0 animate-ping rounded-full opacity-60 motion-reduce:animate-none" />
            <span className="bg-accent relative size-2 rounded-full" />
          </span>
        }
      >
        {t("Waiting for your first device…", "等待第一台设备接入…")}
        <Detail>
          {t(
            "Your account links once a device signs in with single sign-on. Not linking? Ask an administrator.",
            "设备首次通过单点登录接入后会自动关联账号。若未关联，请联系管理员。",
          )}
        </Detail>
      </Status>
    );
  }

  return (
    <Status icon={<TriangleAlert className="text-warn size-4" />}>
      {t("Ask an administrator to link your account", "请联系管理员关联账号")}
      {hasHeadscaleSso === false && (
        <Detail>{t("They'll also approve each new device.", "新增设备也需要管理员审批。")}</Detail>
      )}
    </Status>
  );
}

function Status({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div
      aria-live="polite"
      className="bg-subtle mt-6 grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 rounded-md p-3 text-sm"
    >
      <span className="flex h-5 items-center justify-center">{icon}</span>
      <div>{children}</div>
    </div>
  );
}

function Detail({ children }: { children: React.ReactNode }) {
  return <p className="text-muted mt-0.5">{children}</p>;
}
