import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { preload } from "react-dom";
import { data, isRouteErrorResponse, type ShouldRevalidateFunction, useHref } from "react-router";

import Button from "~/components/button";
import Callout from "~/components/callout";
import Code from "~/components/code";
import Link from "~/components/link";
import Shell from "~/routes/auth/login/shell";
import {
  agentsContext,
  appConfigContext,
  authContext,
  headscaleContext,
  requestApiContext,
} from "~/server/context";
import { autoLink } from "~/server/web/link";
import { Capabilities } from "~/server/web/roles";
import { useTranslation } from "~/utils/i18n";

import type { Route } from "./+types/page";
import { sshAsset, terminalFonts } from "./assets";
import DirectUdpSettings from "./direct-udp-settings";
import { isSSHError, SSHError, sshErrors } from "./errors";
import Ghostty from "./ghostty.client";
import RelaySettings from "./relay-settings";
import UserPrompt from "./user-prompt";
import { connectTailnet, MissingWasmError, prepareSSH } from "./wasm.client";

type ConfigureMode = "relay" | "direct" | null;

const SSH_PREAUTH_KEY_TTL_MS = 10 * 60 * 1000;

// A change of destination needs a fresh one-time key. Background refreshes
// must leave an active terminal and its existing credentials alone.
export const shouldRevalidate: ShouldRevalidateFunction = ({ currentUrl, nextUrl }) =>
  currentUrl.pathname !== nextUrl.pathname || currentUrl.search !== nextUrl.search;

export async function loader({ request, params, context, url }: Route.LoaderArgs) {
  const agents = context.get(agentsContext);
  const config = context.get(appConfigContext);
  const headscale = context.get(headscaleContext);
  const getRequestApi = context.get(requestApiContext);
  const compatibilityWarning = getBrowserSSHCompatibilityWarning(headscale.version);

  if (agents.state !== "enabled") {
    throw data(sshErrors.agent_required, 400);
  }

  const { principal, api } = await getRequestApi(request);
  if (principal.kind === "api_key") {
    throw data(sshErrors.oidc_required, 403);
  }
  const passwordUserId = config.server.password_ssh_user_id;
  if (principal.kind === "password" && !passwordUserId) {
    throw data(sshErrors.password_identity, 403);
  }

  const configureParam = url.searchParams.get("configure");
  const configureMode: ConfigureMode =
    configureParam === "relay" || configureParam === "direct" ? configureParam : null;
  const hostname = params.id;
  const username = url.searchParams.get("user") || undefined;

  const nodes = await api.nodes.list();
  const node = nodes.find((n) => n.givenName === hostname);
  if (!node) {
    throw data(sshErrors.node_not_found(hostname), 404);
  }

  if (configureMode && context.get(authContext).nodeAccess(principal, node) !== "full") {
    throw data(sshErrors.manage_required, 403);
  }

  const canJump =
    !configureMode && context.get(authContext).can(principal, Capabilities.read_machines);
  const jumpId = url.searchParams.get("jump");
  const jumpUser = url.searchParams.get("jumpUser")?.trim();
  const candidates =
    canJump && (!username || jumpId)
      ? nodes.filter((peer) => peer.id !== node.id && peer.online && peer.ipAddresses[0])
      : [];
  const peer = candidates.find((candidate) => candidate.id === jumpId);
  if (jumpId !== null || url.searchParams.has("jumpUser")) {
    if (
      !peer ||
      !username ||
      !jumpUser ||
      url.searchParams.getAll("jump").length !== 1 ||
      url.searchParams.getAll("jumpUser").length !== 1
    ) {
      throw data(sshErrors.invalid_jump, 400);
    }
  }

  if (!node.online) {
    return {
      hostname,
      username,
      configureMode,
      offline: true,
      node: undefined,
      compatibilityWarning,
    };
  }

  // The forwarding node chooses where to send the channel. Pin the second
  // server to keys reported independently through the Headplane agent.
  const checkHosts = peer ? [peer] : candidates;
  const stats =
    !username || peer
      ? await agents.value
          .lookup([node.nodeKey, ...checkHosts.map((n) => n.nodeKey)])
          .catch(() => undefined)
      : undefined;
  const targetHostKeys = stats?.[node.nodeKey]?.sshHostKeys ?? [];
  if (peer && !targetHostKeys.length) throw data(sshErrors.jump_keys, 409);
  if (peer && !stats?.[peer.nodeKey]?.sshHostKeys?.length) throw data(sshErrors.invalid_jump, 409);
  const jump =
    peer && jumpUser
      ? {
          hostname: peer.givenName,
          ipAddress: peer.ipAddresses[0],
          username: jumpUser,
          targetHostKeys,
        }
      : undefined;

  if (!username) {
    return {
      jumpHosts: canJump
        ? candidates
            .filter((n) => stats?.[n.nodeKey]?.sshHostKeys?.length)
            .map((n) => ({ id: n.id, hostname: n.givenName, ipAddress: n.ipAddresses[0] }))
            .sort((a, b) => a.hostname.localeCompare(b.hostname))
        : undefined,
      sshReported: Boolean(targetHostKeys.length),
      hostname,
      username: undefined,
      configureMode,
      offline: false,
      node: undefined,
      compatibilityWarning,
    };
  }

  // The user must exist within Headscale to generate a pre-auth key
  const users = await api.users.list();
  const headscaleUserId =
    principal.kind === "password"
      ? String(passwordUserId)
      : (principal.user.headscaleUserId ?? (await autoLink({ request, context }, principal)));
  const hsUser = users.find((u) => u.id === headscaleUserId);

  if (!hsUser) {
    throw data(
      principal.kind === "password" ? sshErrors.password_identity : sshErrors.user_not_linked,
      404,
    );
  }

  const preAuthKey = await api.preAuthKeys.create({
    user: hsUser.id,
    ephemeral: true,
    reusable: false,
    expiration: new Date(Date.now() + SSH_PREAUTH_KEY_TTL_MS),
    aclTags: null,
  });

  const controlURL = config.headscale.public_url ?? config.headscale.url;
  return {
    hostname,
    username,
    configureMode,
    offline: false,
    node: {
      jump,
      id: node.id,
      machineKey: node.machineKey,
      ipAddress: node.ipAddresses[0],
      controlURL,
      preAuthKey: preAuthKey.key,
      ephemeralHostname: generateHostname(username),
    },
    compatibilityWarning,
  };
}

function getBrowserSSHCompatibilityWarning(version: {
  unknown: boolean;
  major: number;
  minor: number;
  patch: number;
  raw: string;
}) {
  if (version.unknown) return null;
  if (version.major === 0 && version.minor === 29 && version.patch < 2) {
    return { version: version.raw };
  }
  return null;
}

function generateHostname(username: string) {
  const hex = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  return `ssh-${hex}-${username}`;
}

export default function Page({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const { hostname, username, offline, node, configureMode, compatibilityWarning } = loaderData;
  const wasmUrl = useHref("/" + sshAsset("hp_ssh.wasm"));
  const wasmHelperUrl = useHref("/" + sshAsset("wasm_exec.js"));
  if (!offline) {
    preload(wasmUrl, { as: "fetch", type: "application/wasm", crossOrigin: "anonymous" });
    preload(wasmHelperUrl, { as: "script", crossOrigin: "anonymous" });
  }
  useEffect(() => {
    // Only warm public assets. No key is issued until the form is submitted.
    if (!offline && !username) void prepareSSH(wasmUrl).catch(() => {});
  }, [offline, username, wasmUrl]);

  if (offline) {
    return (
      <>
        <BrowserSSHCompatibilityBanner warning={compatibilityWarning} />
        <Shell
          description={t(
            "It isn't connected to the tailnet right now. Start Tailscale on it, then try again.",
            "设备当前离线。请在设备上启动 Tailscale 后重试。",
          )}
          title={t(`${hostname} is offline`, `${hostname} 当前离线`)}
        >
          <Button onClick={() => window.location.reload()} variant="primary">
            {t("Try again", "重试")}
          </Button>
        </Shell>
      </>
    );
  }

  if (!username || !node) {
    return (
      <>
        <BrowserSSHCompatibilityBanner warning={compatibilityWarning} />
        <UserPrompt
          hostname={hostname}
          configureMode={configureMode}
          sshReported={loaderData.sshReported ?? false}
          jumpHosts={loaderData.jumpHosts}
        />
      </>
    );
  }

  return (
    <>
      <BrowserSSHCompatibilityBanner warning={compatibilityWarning} />
      <SSHConsole
        configureMode={configureMode}
        hostname={hostname}
        username={username}
        node={node}
        key={node.ephemeralHostname}
        wasmUrl={wasmUrl}
        wasmHelperUrl={wasmHelperUrl}
      />
    </>
  );
}

function BrowserSSHCompatibilityBanner({
  warning,
}: {
  warning: { version: string } | null | undefined;
}) {
  const { t } = useTranslation();
  if (!warning) return null;

  return (
    <div className="fixed inset-x-4 top-4 z-[60] mx-auto max-w-2xl">
      <Callout
        className="bg-raised"
        isDismissable
        variant="warning"
        title={t(
          `Browser SSH is broken on Headscale ${warning.version}`,
          `Headscale ${warning.version} 不支持浏览器 SSH`,
        )}
      >
        {t(
          "Headscale 0.29 beta releases through 0.29.1 reject Tailscale's browser/WASM",
          "从 Headscale 0.29 测试版到 0.29.1 均会拒绝 Tailscale 浏览器端的",
        )}{" "}
        <Code>/ts2021</Code> {t("WebSocket request with", "WebSocket 请求，并返回")}{" "}
        <Code>405 Method Not Allowed</Code>
        {t(
          ". Upgrade Headscale to 0.29.2 or newer, or use Headscale 0.28.x.",
          "。请升级至 Headscale 0.29.2 或更高版本，或使用 0.28.x。",
        )}
      </Callout>
    </div>
  );
}

function SSHConsole({
  configureMode,
  hostname,
  username,
  node,
  wasmUrl,
  wasmHelperUrl,
}: {
  configureMode: ConfigureMode;
  hostname: string;
  username: string;
  wasmUrl: string;
  wasmHelperUrl: string;
  node: NonNullable<Route.ComponentProps["loaderData"]["node"]>;
}) {
  const { t } = useTranslation();
  const { jump } = node;
  const assetBase = useHref("/").replace(/\/?$/, "/");
  // Restty requests fonts in sequence. Overlap their fetches with the join.
  if (!configureMode) {
    for (const { file } of terminalFonts) {
      preload(assetBase + sshAsset(file), {
        as: "fetch",
        crossOrigin: "anonymous",
        fetchPriority: "low",
      });
    }
  }
  const [forwarding, setForwarding] = useState(false);
  const onProgress = useCallback((message: string) => {
    if (message === "Forwarding to target…") {
      setForwarding(true);
      setAuthUrl(undefined);
    }
  }, []);
  const [ipn, setIpn] = useState<IPN | null>(null);
  const [connection, setConnection] = useState<"connecting" | "connected" | "closed">("connecting");
  const [hasOutput, setHasOutput] = useState(false);
  const [failed, setFailed] = useState(false);
  const [isWasmMissing, setIsWasmMissing] = useState(false);
  const [authUrl, setAuthUrl] = useState<string>();
  const [status, setStatus] = useState(t("Loading SSH client…", "正在加载 SSH 客户端…"));

  // Stable, so the terminal isn't torn down and reconnected on re-render.
  const showTerminal = useCallback(() => {
    setConnection("connected");
    setAuthUrl(undefined);
  }, []);
  const onDisconnected = useCallback(() => {
    setConnection("closed");
    setAuthUrl(undefined);
  }, []);
  const onOutput = useCallback((output: string) => {
    // Errors and check rules' sign-in banners arrive before the session.
    setHasOutput(true);
    const url = output.match(/To authenticate, visit: (\S+)/)?.[1];
    if (url?.startsWith("https://") || url?.startsWith("http://")) setAuthUrl(url);
  }, []);

  useEffect(() => {
    let cancelled = false;

    connectTailnet({
      controlURL: node.controlURL,
      authKey: node.preAuthKey,
      hostname: node.ephemeralHostname,
      wasmUrl,
      wasmHelperUrl,
      onJoining: () => {
        if (cancelled) return false;
        setStatus(t("Joining Tailnet…", "正在加入网络…"));
        return true;
      },
      onPanic: (error) => {
        if (cancelled) return;
        setFailed(true);
        setStatus(t(`Tailnet node stopped: ${error}`, `网络节点已停止：${error}`));
      },
    }).then(
      (instance) => {
        if (cancelled) return;
        setStatus(t(`Connecting to ${hostname}…`, `正在连接到 ${hostname}…`));
        setIpn(instance);
      },
      (error: unknown) => {
        if (cancelled) return;
        setFailed(true);
        if (error instanceof MissingWasmError) {
          setIsWasmMissing(true);
          return;
        }

        setStatus(
          t(
            `Failed to join Tailnet: ${error instanceof Error ? error.message : error}`,
            `加入网络失败：${error instanceof Error ? error.message : error}`,
          ),
        );
      },
    );

    return () => {
      cancelled = true;
    };
  }, [node, hostname, wasmUrl, wasmHelperUrl]);

  if (isWasmMissing) {
    return <SSHError {...sshErrors.wasm_missing} />;
  }

  if (failed) {
    return (
      <Shell title={t("SSH connection failed", "SSH 连接失败")} description={status}>
        <Button onClick={() => window.location.reload()}>{t("Reconnect", "重新连接")}</Button>
      </Shell>
    );
  }

  if (jump && ipn && !ipn.supportsSSHJump) return <SSHError {...sshErrors.jump_module} />;

  if (configureMode === "relay" && ipn) {
    return (
      <RelaySettings ipn={ipn} hostname={hostname} username={username} ipAddress={node.ipAddress} />
    );
  }

  if (configureMode === "direct" && ipn) {
    return (
      <DirectUdpSettings
        nodeId={node.id}
        machineKey={node.machineKey}
        ipn={ipn}
        hostname={hostname}
        username={username}
        ipAddress={node.ipAddress}
      />
    );
  }

  return (
    <div className="fixed inset-0 flex flex-col bg-black">
      {!configureMode && (
        <header className="bg-surface text-fg flex flex-wrap items-center gap-3 px-4 py-2 text-sm">
          <span className="min-w-0 basis-full font-mono wrap-anywhere sm:flex-1" dir="ltr">
            {jump && (
              <>
                {jump.username}@{jump.hostname} →{" "}
              </>
            )}
            {username}@{hostname}
          </span>
          <span className="text-muted" role="status">
            {connection === "closed"
              ? t("Disconnected", "已断开")
              : connection === "connected"
                ? t("Connected", "已连接")
                : t("Connecting…", "连接中…")}
          </span>
          {connection === "closed" && (
            <Button onClick={() => window.location.reload()}>{t("Reconnect", "重新连接")}</Button>
          )}
          <Button onClick={() => window.location.replace(window.location.pathname)}>
            {connection === "closed"
              ? t("Connection settings", "连接设置")
              : t("Disconnect", "断开连接")}
          </Button>
        </header>
      )}
      {authUrl && connection === "connecting" && (
        <Callout className="m-4" title={t("Sign in to continue", "登录以继续")} variant="warning">
          {jump && !forwarding ? jump.hostname : hostname}{" "}
          {t(
            "needs you to sign in again before it opens the session.",
            "需要你重新登录后才能打开会话。",
          )}{" "}
          <Link external styled to={authUrl}>
            {t("Sign in", "登录")}
          </Link>
        </Callout>
      )}
      {!hasOutput && connection === "connecting" && (
        <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center">
          <div className="flex flex-col items-center gap-3">
            <Loader2 className="text-faint size-8 animate-spin" />
            <p className="text-sm text-white">
              {jump && ipn && !forwarding
                ? t(`Connecting to jump host ${jump.hostname}…`, `正在连接跳板机 ${jump.hostname}…`)
                : status}
            </p>
          </div>
        </div>
      )}

      {ipn && (
        <Ghostty
          assetBase={assetBase}
          ipn={ipn}
          username={username}
          ipAddress={node.ipAddress}
          jump={jump}
          onProgress={onProgress}
          onConnected={showTerminal}
          onDisconnected={onDisconnected}
          onOutput={onOutput}
        />
      )}
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const routeError = isRouteErrorResponse(error) ? error.data : null;
  if (routeError == null || !isSSHError(routeError)) {
    // Pass through further down the tree to the global error boundary
    throw error;
  }

  return (
    <SSHError anchor={routeError.anchor} message={routeError.message} title={routeError.title} />
  );
}
