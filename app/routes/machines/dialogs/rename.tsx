import { useState } from "react";

import ActionDialog from "~/components/action-dialog";
import Code from "~/components/code";
import Input from "~/components/input";
import type { Machine } from "~/types";
import { fieldValidator } from "~/utils/form";
import { useTranslation } from "~/utils/i18n";

import { machineName } from "../schemas";

interface RenameProps {
  machine: Machine;
  isOpen: boolean;
  magic?: string;
  setIsOpen: (isOpen: boolean) => void;
}

const validateName = fieldValidator(machineName);

export default function Rename({ machine, magic, isOpen, setIsOpen }: RenameProps) {
  const { t } = useTranslation();
  const [name, setName] = useState(machine.givenName);
  const isValid = validateName(name) === null;

  return (
    <ActionDialog
      description={t(
        "This name is shown in the admin panel, in Tailscale clients, and used when generating MagicDNS names.",
        "此名称会在管理面板和 Tailscale 客户端中显示，也用于生成 MagicDNS 名称。",
      )}
      fields={{ node_id: machine.id }}
      intent="rename"
      isDisabled={name === machine.givenName}
      onOpenChange={setIsOpen}
      open={isOpen}
      submitLabel={t("Rename", "重命名")}
      title={t(`Rename ${machine.givenName}`, `重命名 ${machine.givenName}`)}
    >
      <Input
        defaultValue={machine.givenName}
        label={t("Machine name", "设备名称")}
        name="name"
        onChange={setName}
        required
        validate={validateName}
      />
      {magic && isValid && (
        <p className="text-muted">
          {name === machine.givenName ? (
            <>
              {t("Reachable at", "访问地址")} <Code>{machine.givenName}</Code>.
            </>
          ) : (
            <>
              {t("Will be reachable at", "新的访问地址")} <Code>{name.toLowerCase()}</Code>
              {t(", and", "，原地址")} <Code>{machine.givenName}</Code>{" "}
              {t("will stop resolving.", "将停止解析。")}
            </>
          )}
        </p>
      )}
    </ActionDialog>
  );
}
