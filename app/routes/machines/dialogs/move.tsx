import { useState } from "react";

import ActionDialog from "~/components/action-dialog";
import Select from "~/components/select";
import type { Machine, User } from "~/types";
import { useTranslation } from "~/utils/i18n";
import { getUserDisplayName, sortUsersByDisplayName } from "~/utils/user";

interface MoveProps {
  machine: Machine;
  users: User[];
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
}

export default function Move({ machine, users, isOpen, setIsOpen }: MoveProps) {
  const { t } = useTranslation();
  const [userId, setUserId] = useState(machine.user?.id ?? null);

  return (
    <ActionDialog
      description={t("The owner is the user the machine belongs to.", "所有者是此设备所属的用户。")}
      fields={{ node_id: machine.id }}
      intent="reassign"
      isDisabled={!userId || userId === machine.user?.id}
      onOpenChange={setIsOpen}
      open={isOpen}
      submitLabel={t("Change owner", "更改所有者")}
      title={t(`Change owner of ${machine.givenName}`, `更改 ${machine.givenName} 的所有者`)}
    >
      <Select
        defaultValue={machine.user?.id ?? null}
        items={sortUsersByDisplayName(users).map((user) => ({
          value: user.id,
          label: getUserDisplayName(user),
        }))}
        label={t("Owner", "所有者")}
        name="user_id"
        onValueChange={setUserId}
        placeholder={t("Select a user", "选择用户")}
        required
      />
    </ActionDialog>
  );
}
