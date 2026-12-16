import { useState } from "react";

import Link from "~/components/link";
import { SwitchField } from "~/components/switch";
import TokenList from "~/components/token-list";
import type { PreAuthKey } from "~/types";
import { useTranslation } from "~/utils/i18n";

export function AuthKeyTags({
  isTagOnly,
  initial = [],
}: {
  isTagOnly: boolean;
  initial?: string[];
}) {
  const { t } = useTranslation();
  const [tags, setTags] = useState(initial);
  return (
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
  );
}

export function AuthKeySwitches({ authKey }: { authKey?: PreAuthKey }) {
  const { t } = useTranslation();
  return (
    <>
      <SwitchField
        description={t("The key can sign in more than one device.", "此密钥可以登录多台设备。")}
        label={t("Reusable", "可重复使用")}
        defaultChecked={authKey?.reusable}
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
        defaultChecked={authKey?.ephemeral}
        name="ephemeral"
      />
    </>
  );
}
