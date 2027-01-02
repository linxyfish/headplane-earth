import { CloudOff } from "lucide-react";
import type { ReactNode } from "react";
import { Outlet, redirect, type ShouldRevalidateFunction, useRouteLoaderData } from "react-router";

import Callout from "~/components/callout";
import PageError from "~/components/page-error";
import {
  appConfigContext,
  authContext,
  headscaleConfigContext,
  headscaleContext,
  headscaleLiveStoreContext,
  requestApiContext,
} from "~/server/context";
import { isDataUnauthorizedError } from "~/server/headscale/api/error-client";
import { usersResource } from "~/server/headscale/live-store";
import { isUserPrincipal } from "~/server/web/auth";
import { Capabilities } from "~/server/web/roles";
import { useTranslation } from "~/utils/i18n";
import log from "~/utils/log";

import type { Route } from "./+types/app";
import ErrorPage from "./error-page";
import Footer from "./footer";
import Header from "./header";
import Scrollbar from "./scrollbar";
import { MobileNavigation, Sidebar } from "./sidebar";

export const shouldRevalidate: ShouldRevalidateFunction = ({
  currentUrl,
  nextUrl,
  formAction,
  defaultShouldRevalidate,
}) => {
  if (formAction) {
    return defaultShouldRevalidate;
  }

  // Allow programmatic revalidations (e.g. SSE-triggered) where the URL hasn't changed
  if (currentUrl.href === nextUrl.href) {
    return defaultShouldRevalidate;
  }

  return false;
};

export async function loader({ request, context }: Route.LoaderArgs) {
  const auth = context.get(authContext);
  const config = context.get(appConfigContext);
  const getRequestApi = context.get(requestApiContext);
  const headscale = context.get(headscaleContext);
  const headscaleConfig = context.get(headscaleConfigContext);
  const headscaleLiveStore = context.get(headscaleLiveStoreContext);

  try {
    const { principal, api } = await getRequestApi(request);

    const user = isUserPrincipal(principal)
      ? {
          email: principal.profile.email,
          name: principal.profile.name,
          picture: principal.profile.picture,
          subject: principal.user.subject,
          username: principal.profile.username,
        }
      : { name: principal.displayName, subject: principal.kind };

    // MARK: The session should stay valid if Headscale isn't healthy
    const isHealthy = await headscale.health();
    if (isHealthy) {
      try {
        await api.apiKeys.list();
      } catch (error) {
        if (isDataUnauthorizedError(error)) {
          const displayName = isUserPrincipal(principal)
            ? principal.profile.name
            : principal.displayName;
          log.warn("auth", "Logging out %s due to expired API key", displayName);
          return redirect("/login", {
            headers: {
              "Set-Cookie": await auth.destroySession(request),
            },
          });
        }
      }

      // Self-heal: if the linked Headscale user was deleted, clear the
      // stale link so the user gets prompted to re-link.
      if (isUserPrincipal(principal) && principal.user.headscaleUserId) {
        try {
          const usersSnap = await headscaleLiveStore.get(usersResource, api);
          if (!usersSnap.data.some((u) => u.id === principal.user.headscaleUserId)) {
            await auth.unlinkHeadscaleUser(principal.user.id);
          }
        } catch {
          // API call failed, skip validation
        }
      }
    }

    return {
      access: {
        dns: auth.can(principal, Capabilities.read_network),
        derp:
          auth.can(principal, Capabilities.read_network) &&
          auth.can(principal, Capabilities.read_policy),
        machines: auth.can(principal, Capabilities.read_machines),
        policy: auth.can(principal, Capabilities.read_policy),
        settings: auth.can(principal, Capabilities.read_feature),
        ui: auth.can(principal, Capabilities.ui_access),
        users: auth.can(principal, Capabilities.read_users),
      },
      canTrackDerp: auth.can(
        principal,
        Capabilities.read_network |
          Capabilities.read_policy |
          Capabilities.write_network |
          Capabilities.write_policy,
      ),
      baseUrl: config.headscale.public_url ?? config.headscale.url,
      configAvailable: headscaleConfig.readable(),
      isDebug: config.debug,
      isHealthy,
      user,
    };
  } catch {
    return redirect("/login", {
      headers: {
        "Set-Cookie": await auth.destroySession(request),
      },
    });
  }
}

function AppShell({
  data,
  children,
}: {
  data: Route.ComponentProps["loaderData"];
  children: ReactNode;
}) {
  const navigation = { access: data.access, configAvailable: data.configAvailable };
  return (
    <>
      <Header user={data.user}>{data.access.ui && <MobileNavigation {...navigation} />}</Header>
      <div className="container flex items-start gap-8">
        {data.access.ui && (
          <aside className="border-line sticky top-14 hidden max-h-[calc(100dvh-7rem)] w-52 shrink-0 overflow-y-auto overscroll-contain border-r py-4 pr-4 pl-1 lg:block xl:w-56">
            <Sidebar {...navigation} />
          </aside>
        )}
        <main className="mt-5 mb-24 min-w-0 flex-1 overscroll-contain">{children}</main>
      </div>
      <Footer isDebug={data.isDebug} baseUrl={data.baseUrl} />
      <Scrollbar />
    </>
  );
}

export default function AppLayout({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  return (
    <AppShell data={loaderData}>
      {!loaderData.isHealthy && (
        <Callout
          className="mb-4"
          icon={<CloudOff />}
          title={t("Can't reach Headscale", "无法连接 Headscale")}
          variant="error"
        >
          {t(
            "Some data may be out of date, and changes won't save until it's back.",
            "部分数据可能已过时，服务恢复前无法保存更改。",
          )}
        </Callout>
      )}
      <Outlet />
    </AppShell>
  );
}

// Keep navigation available when a child route fails.
export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const data = useRouteLoaderData<typeof loader>("layout/app");
  if (!data) {
    return <ErrorPage error={error} />;
  }

  return (
    <AppShell data={data}>
      <PageError error={error} />
    </AppShell>
  );
}
