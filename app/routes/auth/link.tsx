import { data, Form, Link as RouterLink, redirect, useNavigation } from "react-router";

import Button from "~/components/button";
import Select from "~/components/select";
import { authContext } from "~/server/context";
import { isUserPrincipal } from "~/server/web/auth";
import { autoLink, listPickableUsers } from "~/server/web/link";
import { Capabilities } from "~/server/web/roles";
import { useTranslation } from "~/utils/i18n";

import type { Route } from "./+types/link";
import Shell, { SignedIn } from "./login/shell";

export async function loader({ request, context }: Route.LoaderArgs) {
  const auth = context.get(authContext);
  let principal: Awaited<ReturnType<typeof auth.require>>;

  try {
    principal = await auth.require(request);
  } catch {
    return redirect("/login");
  }

  if (!isUserPrincipal(principal) || principal.user.headscaleUserId) {
    return redirect("/");
  }

  if (await autoLink({ request, context }, principal)) {
    return redirect("/");
  }

  if (!auth.can(principal, Capabilities.write_users)) {
    return redirect("/");
  }

  const users = await listPickableUsers({ request, context });
  if (users.length === 0) {
    return redirect("/");
  }

  return { email: principal.profile.email ?? principal.profile.name, users };
}

export async function action({ request, context }: Route.ActionArgs) {
  const auth = context.get(authContext);
  const principal = await auth.require(request);
  if (
    !isUserPrincipal(principal) ||
    principal.user.headscaleUserId ||
    !auth.can(principal, Capabilities.write_users)
  ) {
    return redirect("/");
  }

  const formData = await request.formData();
  const headscaleUserId = formData.get("headscale_user_id")?.toString();
  const users = await listPickableUsers({ request, context });

  const isPickable = users.some((u) => u.id === headscaleUserId);
  if (!isPickable || !(await auth.linkHeadscaleUser(principal.user.id, headscaleUserId!))) {
    return data({ message: "That user can't be linked anymore. Pick another." }, { status: 400 });
  }

  return redirect("/");
}

export default function Page({ loaderData, actionData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const navigation = useNavigation();

  return (
    <Shell
      description={t(
        "Headplane couldn't match your sign-in to a Headscale user. Pick the one that's yours.",
        "无法自动匹配 Headscale 用户。请选择对应的用户。",
      )}
      title={t("Link your account", "关联账号")}
    >
      <Form className="flex flex-col gap-3" method="POST">
        <Select
          errorMessage={actionData?.message}
          invalid={actionData !== undefined}
          items={loaderData.users.map((u) => ({ value: u.id, label: u.name }))}
          label={t("Headscale user", "Headscale 用户")}
          name="headscale_user_id"
          placeholder={t("Select a user", "选择用户")}
          required
        />
        <Button
          className="w-full"
          pending={navigation.state === "submitting"}
          type="submit"
          variant="primary"
        >
          {t("Link account", "关联账号")}
        </Button>
        <Button className="w-full" nativeButton={false} render={<RouterLink to="/" />}>
          {t("Skip for now", "暂时跳过")}
        </Button>
      </Form>
      <p className="text-muted mt-6 text-sm">
        {t(
          "You'll add machines and create auth keys as this user. Change it later under Settings → Users.",
          "将以该用户的身份添加设备和创建认证密钥。稍后可在“设置 → 用户”中更改。",
        )}
      </p>
      <SignedIn name={loaderData.email} />
    </Shell>
  );
}
