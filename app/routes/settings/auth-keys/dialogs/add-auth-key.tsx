import { Plus } from "lucide-react";
import { useState } from "react";

import ActionDialog from "~/components/action-dialog";
import Button from "~/components/button";
import Callout from "~/components/callout";
import CodeBlock from "~/components/code-block";
import { DialogDescription, DialogTitle } from "~/components/dialog";
import Link from "~/components/link";
import NumberInput from "~/components/number-input";
import Select from "~/components/select";
import { SwitchField } from "~/components/switch";
import { Tabs, TabsList, TabsPanel, TabsTab } from "~/components/tabs";
import type { User } from "~/types";
import { useTranslation } from "~/utils/i18n";
import { getUserDisplayName, sortUsersByDisplayName } from "~/utils/user";

import { AuthKeySwitches, AuthKeyTags } from "./auth-key-fields";
import MikroTikSetup from "./mikrotik-setup";

const nobleMirrorInstall = `(
  set -e
  . /etc/os-release
  if [ "$ID:$VERSION_CODENAME" != ubuntu:noble ]; then
    echo 'Ubuntu 24.04 (noble) only' >&2
    exit 1
  fi
  key=$(mktemp)
  trap 'rm -f "$key"' EXIT
  curl -fsSL --max-time 60 https://pkgs.tailscale.com/stable/ubuntu/noble.noarmor.gpg -o "$key"
  test -s "$key"
  sudo install -m 644 "$key" /usr/share/keyrings/tailscale-archive-keyring.gpg
  echo "deb [signed-by=/usr/share/keyrings/tailscale-archive-keyring.gpg] https://mirrors.ustc.edu.cn/tailscale/ubuntu noble main" | sudo tee /etc/apt/sources.list.d/tailscale.list
  sudo apt update
  sudo apt install tailscale
)`;

function TailscaleInstall() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-2">
      <p className="text-muted">
        {t("If Tailscale isn't installed yet, ", "若设备尚未安装 Tailscale，请先")}
        <Link className="min-h-7" external styled to="https://tailscale.com/download">
          {t("download and install it", "下载并安装")}
        </Link>
        {t(". On Linux, choose one method below.", "。Linux 可任选下方一种方式安装。")}
      </p>
      <Tabs defaultValue="official" label={t("Linux installation", "Linux 安装方式")}>
        <TabsList className="text-sm">
          <TabsTab value="official">{t("Official script", "官方脚本")}</TabsTab>
          <TabsTab value="ustc">{t("USTC · Ubuntu 24.04", "国内镜像 · Ubuntu 24.04")}</TabsTab>
        </TabsList>
        <TabsPanel value="official">
          <CodeBlock>curl -fsSL https://tailscale.com/install.sh | sh</CodeBlock>
        </TabsPanel>
        <TabsPanel value="ustc">
          <p className="text-muted p-3 text-sm">
            {t(
              "For Ubuntu 24.04 (noble) only. This replaces the Tailscale APT source with the USTC mirror. If the signing key download times out, restore access to pkgs.tailscale.com and retry.",
              "仅适用于 Ubuntu 24.04（noble）。此命令将 Tailscale 软件源切换为中科大镜像。若官方签名密钥下载超时，请先恢复对 pkgs.tailscale.com 的访问再重试。",
            )}
          </p>
          <CodeBlock className="whitespace-pre-wrap">{nobleMirrorInstall}</CodeBlock>
        </TabsPanel>
      </Tabs>
    </div>
  );
}

interface AddAuthKeyProps {
  users: User[];
  url: string;
  selfServiceOnly: boolean;
  currentHeadscaleUserId?: string;
  currentSubject?: string;
}

function findCurrentUser(
  users: User[],
  headscaleUserId: string | undefined,
  subject: string | undefined,
): User | undefined {
  if (headscaleUserId) {
    const linked = users.find((u) => u.id === headscaleUserId);
    if (linked) {
      return linked;
    }
  }

  if (!subject) {
    return undefined;
  }
  return users.find((u) => {
    if (u.provider !== "oidc" || !u.providerId) {
      return false;
    }
    const segment = u.providerId.split("/").pop();
    return segment ? decodeURIComponent(segment) === subject : false;
  });
}

export default function AddAuthKey({
  users,
  url,
  selfServiceOnly,
  currentHeadscaleUserId,
  currentSubject,
}: AddAuthKeyProps) {
  const { t } = useTranslation();
  const currentUser = selfServiceOnly
    ? findCurrentUser(users, currentHeadscaleUserId, currentSubject)
    : undefined;

  return (
    <ActionDialog
      description={t(
        "Devices sign in with the key instead of an interactive login.",
        "允许设备使用密钥直接登录。",
      )}
      intent="create"
      isDisabled={selfServiceOnly && !currentUser}
      submitLabel={t("Create key", "创建密钥")}
      success={({ key }) => (
        <>
          <DialogTitle>{t("Auth key created", "认证密钥已创建")}</DialogTitle>
          <DialogDescription>
            {t(
              "Copy the key now. It won't be shown again.",
              "请立即复制密钥，之后将无法再次查看。",
            )}
          </DialogDescription>
          <CodeBlock>{key}</CodeBlock>
          <TailscaleInstall />
          <p className="text-muted">
            {t("Run this command on the device to register it:", "在设备上运行以下命令完成注册。")}
          </p>
          <CodeBlock>{`tailscale up --login-server=${url} --authkey ${key}`}</CodeBlock>
          <MikroTikSetup authKey={key} url={url} />
        </>
      )}
      title={t("Create auth key", "创建认证密钥")}
      trigger={
        <Button variant="primary">
          <Plus className="size-3.5" />
          {t("Create key", "创建密钥")}
        </Button>
      }
    >
      <AuthKeyFields currentUser={currentUser} selfServiceOnly={selfServiceOnly} users={users} />
    </ActionDialog>
  );
}

interface AuthKeyFieldsProps {
  users: User[];
  selfServiceOnly: boolean;
  currentUser?: User;
}

// Kept separate so its state resets each time the dialog opens.
function AuthKeyFields({ users, selfServiceOnly, currentUser }: AuthKeyFieldsProps) {
  const { t } = useTranslation();
  const [isTagOnly, setIsTagOnly] = useState(false);

  if (selfServiceOnly && !currentUser) {
    return (
      <Callout variant="warning">
        {t(
          "Your account isn't linked to a Headscale user yet, so you can't create a key.",
          "账号尚未关联 Headscale 用户，无法创建密钥。",
        )}
      </Callout>
    );
  }

  return (
    <>
      {!selfServiceOnly && (
        <SwitchField
          checked={isTagOnly}
          description={t("The key belongs to its tags instead of a user.", "此密钥归标签所有。")}
          label={t("Tag-only key", "仅标签密钥")}
          onCheckedChange={setIsTagOnly}
        />
      )}
      {!isTagOnly &&
        (currentUser ? (
          <>
            <input name="user_id" type="hidden" value={currentUser.id} />
            <Select
              description={t("You can only create keys for your own user.", "只能为自己创建密钥。")}
              disabled
              items={[{ value: currentUser.id, label: getUserDisplayName(currentUser) }]}
              label={t("User", "用户")}
              value={currentUser.id}
            />
          </>
        ) : (
          <Select
            defaultValue={sortUsersByDisplayName(users)[0]?.id ?? null}
            description={t(
              "Devices that sign in with the key belong to this user.",
              "用此密钥登录的设备将归此用户所有。",
            )}
            items={sortUsersByDisplayName(users).map((user) => ({
              value: user.id,
              label: getUserDisplayName(user),
            }))}
            label={t("User", "用户")}
            name="user_id"
            placeholder={t("Select a user", "选择用户")}
            required
          />
        ))}
      {!selfServiceOnly && <AuthKeyTags isTagOnly={isTagOnly} />}
      <NumberInput
        defaultValue={90}
        label={t("Expires after (days)", "有效期（天）")}
        max={365_000}
        min={1}
        name="expiry"
        required
      />
      <AuthKeySwitches />
    </>
  );
}
