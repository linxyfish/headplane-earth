import { Computer, FileKey2, Plus, Router } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";

import ActionDialog from "~/components/action-dialog";
import CodeBlock from "~/components/code-block";
import Input from "~/components/input";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "~/components/menu";
import Select from "~/components/select";
import { MikroTikDialog } from "~/routes/settings/auth-keys/dialogs/mikrotik-setup";
import type { User } from "~/types";
import { useTranslation } from "~/utils/i18n";
import { normalizeRegistrationKey } from "~/utils/register-key";
import { getUserDisplayName, sortUsersByDisplayName } from "~/utils/user";

export interface NewMachineProps {
  server: string;
  users: User[];
  canRegister: boolean;
  canCreateKey: boolean;
}

export default function NewMachine(data: NewMachineProps) {
  const { t } = useTranslation();
  const [isRegisterOpen, setIsRegisterOpen] = useState(false);
  const [isMikroTikOpen, setIsMikroTikOpen] = useState(false);
  const navigate = useNavigate();

  return (
    <>
      <ActionDialog
        description={t(
          "Run this on the device, then paste the key it prints.",
          "在设备上运行以下命令，然后粘贴输出的密钥。",
        )}
        intent="register"
        onOpenChange={setIsRegisterOpen}
        open={isRegisterOpen}
        submitLabel={t("Register", "注册")}
        title={t("Register a machine", "注册设备")}
      >
        <CodeBlock>{`tailscale up --login-server=${data.server}`}</CodeBlock>
        <Input
          description={t(
            "The registration URL or the full hskey-authreq-... key.",
            "填写注册链接或完整的 hskey-authreq-... 密钥。",
          )}
          label={t("Machine key", "设备密钥")}
          name="register_key"
          placeholder="hskey-authreq-XXXXXXXXXXXXXXXXXXXXXXXX"
          required
          validate={(value) =>
            normalizeRegistrationKey(String(value ?? ""))
              ? null
              : t(
                  "Paste the registration URL or full hskey-authreq-... key.",
                  "请粘贴注册链接或完整的 hskey-authreq-... 密钥。",
                )
          }
        />
        <Select
          items={sortUsersByDisplayName(data.users).map((user) => ({
            // Headscale's v1/node/register endpoint resolves the owner by
            // username via GetUserByName, so we must pass user.name (not id).
            value: user.name,
            label: getUserDisplayName(user),
          }))}
          label={t("Owner", "所有者")}
          name="user"
          placeholder={t("Select a user", "选择用户")}
          required
        />
      </ActionDialog>
      <MikroTikDialog url={data.server} open={isMikroTikOpen} onOpenChange={setIsMikroTikOpen} />
      <Menu>
        <MenuTrigger className="bg-ink text-ink-fg hover:bg-ink/90 h-8 gap-1.5 rounded-md px-3 text-sm font-medium">
          <Plus className="size-3.5" />
          {t("Add machine", "添加设备")}
        </MenuTrigger>
        <MenuContent align="end">
          <MenuItem disabled={!data.canRegister} onClick={() => setIsRegisterOpen(true)}>
            <div className="flex items-center gap-x-3">
              <Computer className="w-4" />
              {t("Register machine key", "注册设备密钥")}
            </div>
          </MenuItem>
          <MenuItem disabled={!data.canCreateKey} onClick={() => navigate("/settings/auth-keys")}>
            <div className="flex items-center gap-x-3">
              <FileKey2 className="w-4" />
              {t("Create auth key", "创建认证密钥")}
            </div>
          </MenuItem>
          <MenuItem onClick={() => setIsMikroTikOpen(true)}>
            <div className="flex items-center gap-x-3">
              <Router className="w-4" />
              MikroTik RouterOS
            </div>
          </MenuItem>
        </MenuContent>
      </Menu>
    </>
  );
}
