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
import TokenList from "~/components/token-list";
import type { User } from "~/types";
import { useTranslation } from "~/utils/i18n";
import { getUserDisplayName, sortUsersByDisplayName } from "~/utils/user";

import MikroTikSetup from "./mikrotik-setup";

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
          <p className="text-muted">{t("Register a device with it:", "使用以下命令注册设备")}</p>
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
  const [tags, setTags] = useState<string[]>([]);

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
      {!selfServiceOnly && (
        <>
          {tags.map((tag) => (
            <input key={tag} name="tags" type="hidden" value={tag} />
          ))}
          <TokenList
            emptyText={
              isTagOnly ? t("Add at least one tag", "请至少添加一个标签") : t("No tags", "无标签")
            }
            label={t("Tags", "标签")}
            normalize={(value) => (value.startsWith("tag:") ? value : `tag:${value}`)}
            onChange={setTags}
            placeholder="tag:server"
            validate={(value) => /^tag:\S+$/.test(value)}
            values={tags}
          />
        </>
      )}
      <NumberInput
        defaultValue={90}
        label={t("Expires after (days)", "有效期（天）")}
        max={365_000}
        min={1}
        name="expiry"
        required
      />
      <SwitchField
        description={t("The key can sign in more than one device.", "此密钥可以登录多台设备。")}
        label={t("Reusable", "可重复使用")}
        name="reusable"
      />
      <SwitchField
        description={
          <>
            {t("Devices are removed once they go offline.", "设备离线后会自动移除。")}{" "}
            <Link external styled to="https://tailscale.com/kb/1111/ephemeral-nodes">
              {t("Docs", "文档")}
            </Link>
          </>
        }
        label={t("Ephemeral", "临时")}
        name="ephemeral"
      />
    </>
  );
}
