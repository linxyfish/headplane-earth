import Callout from "~/components/callout";
import Code from "~/components/code";
import { useTranslation } from "~/utils/i18n";

export function OidcErrorNotice({ code }: { code: string }) {
  const { t } = useTranslation();
  return (
    <Callout className="mb-6" title={t("Single sign-on failed", "单点登录失败")} variant="error">
      <ErrorMessage code={code} />
    </Callout>
  );
}

function ErrorMessage({ code }: { code: string }) {
  const { t } = useTranslation();
  switch (code) {
    case "error_no_query":
      return (
        <p>
          {t(
            "The SSO provider did not correctly redirect back to Headplane with the required parameters. Please ensure your SSO provider is configured correctly.",
            "单点登录服务重定向回 Headplane 时缺少必要参数，请检查服务配置。",
          )}
        </p>
      );

    case "error_no_session":
    case "error_invalid_session":
      return (
        <p>
          {t(
            "Unable to complete SSO login due to missing or invalid session data. Ensure that your Headplane cookie configuration is correct and that your browser is accepting cookies.",
            "会话数据缺失或无效，无法完成单点登录。请检查 Headplane 的 Cookie 设置，并确认浏览器允许使用 Cookie。",
          )}
        </p>
      );

    case "error_no_sub":
      return (
        <p>
          {t(
            <>
              The SSO provider did not return a valid user identifier. Please ensure your SSO
              provider is correctly configured to provide the <Code>sub</Code> claim.
            </>,
            <>
              单点登录服务未返回有效的用户标识，请确认服务已配置为提供 <Code>sub</Code> 声明。
            </>,
          )}
        </p>
      );

    case "error_auth_failed":
      return (
        <p>
          {t(
            "Authentication with the SSO provider failed. Please try again later. Headplane logs may provide more information.",
            "单点登录服务未能完成身份验证，请稍后重试。可查看 Headplane 日志了解详情。",
          )}
        </p>
      );

    case "error_not_allowed":
      return (
        <p>
          {t(
            "This account isn't allowed to sign in. Ask an administrator to check the sign-in restrictions.",
            "此账号无权登录，请联系管理员检查登录限制。",
          )}
        </p>
      );

    default:
      return (
        <p>
          {t(
            "An unknown error occurred during OIDC authentication. Please try again later.",
            "OIDC 身份验证时发生未知错误，请稍后重试。",
          )}
        </p>
      );
  }
}
