import Callout from "~/components/callout";
import Code from "~/components/code";
import Link from "~/components/link";
import type { OidcErrorCode } from "~/server/oidc/provider";
import { useTranslation } from "~/utils/i18n";

export function OidcDiscoveryFailedNotice({ passwordEnabled }: { passwordEnabled: boolean }) {
  const { t } = useTranslation();
  return (
    <Callout
      className="mb-6"
      title={t("Single sign-on is unavailable", "单点登录暂不可用")}
      variant="warning"
    >
      {passwordEnabled
        ? t(
            "Headplane can't reach your identity provider right now. You can still sign in with a password.",
            "目前无法连接身份提供商，仍可使用密码登录。",
          )
        : t(
            "Headplane can't reach your identity provider right now. You can still sign in with an API key.",
            "目前无法连接身份提供商，仍可使用 API 密钥登录。",
          )}
    </Callout>
  );
}

export function OidcConfigErrorNotice({ errors }: { errors: OidcErrorCode[] }) {
  const { t } = useTranslation();
  return (
    <Callout
      className="mb-6"
      title={t("Single sign-on is misconfigured", "单点登录配置错误")}
      variant="error"
    >
      <ul className="list-inside list-disc">
        {errors.map((code) => (
          <li key={code}>
            <ConfigErrorMessage code={code} />
          </li>
        ))}
      </ul>
      <Link external styled to="https://headplane.net/features/sso#troubleshooting">
        {t("Troubleshooting", "故障排查")}
      </Link>
    </Callout>
  );
}

function ConfigErrorMessage({ code }: { code: OidcErrorCode }) {
  const { t } = useTranslation();
  switch (code) {
    case "invalid_api_key":
      return t(
        <>
          The provided API key for OIDC authentication is invalid. Ensure that{" "}
          <Code>headscale.api_key</Code> is a valid API key.
        </>,
        <>
          用于 OIDC 身份验证的 API 密钥无效，请确认 <Code>headscale.api_key</Code>{" "}
          已设置为有效密钥。
        </>,
      );
    case "missing_endpoints":
      return t(
        "The OIDC provider is missing required endpoints. Ensure the discovery URL is correct or provide manual endpoint overrides in your configuration.",
        "OIDC 身份提供商缺少必要端点，请确认自动发现地址正确，或在配置中手动指定端点。",
      );
    case "discovery_failed":
      return t(
        "Unable to reach the OIDC provider for discovery. SSO will retry on the next login attempt.",
        "无法连接到 OIDC 身份提供商以自动发现端点。下次登录时将自动重试。",
      );
    default:
      return t(
        "An unknown OIDC configuration error occurred. Please check the Headplane logs for more information.",
        "OIDC 配置出现未知错误，请查看 Headplane 日志了解详情。",
      );
  }
}
