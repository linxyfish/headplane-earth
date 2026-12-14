import { useFetcher } from "react-router";

import Callout from "~/components/callout";
import Section, { SettingList, SettingRow } from "~/components/section";
import Switch from "~/components/switch";
import type { ActionResult } from "~/utils/form";
import { useTranslation } from "~/utils/i18n";

import RenameTailnet from "./rename-tailnet";

interface Props {
  baseDomain: string;
  isMagicDns: boolean;
  isOverrideDns: boolean;
  isDisabled: boolean;
}

export default function General({ baseDomain, isMagicDns, isOverrideDns, isDisabled }: Props) {
  const { t } = useTranslation();
  const magic = useToggle("toggle_magic", isMagicDns);
  const override = useToggle("override_dns", isOverrideDns);
  const error = magic.error ?? override.error;

  return (
    <Section
      description={t(
        "Your tailnet domain and how devices pick a DNS server.",
        "管理网络域名和设备的 DNS 服务器选择方式。",
      )}
      title={t("General", "常规")}
    >
      <SettingList>
        <SettingRow
          action={<RenameTailnet isDisabled={isDisabled} name={baseDomain} />}
          label={t("Tailnet name", "网络名称")}
        >
          <span className="font-mono text-xs">{baseDomain}</span>
        </SettingRow>
        <SettingRow
          action={
            <Switch
              checked={magic.isEnabled}
              disabled={isDisabled}
              label="Magic DNS"
              onCheckedChange={magic.submit}
            />
          }
          label="Magic DNS"
        >
          {magic.isEnabled ? (
            <span className="font-mono text-xs">
              {t("[device].", "[设备].")}
              {baseDomain}
            </span>
          ) : (
            <span className="text-muted">
              {t("Devices are only reachable by IP", "仅可通过 IP 地址访问设备")}
            </span>
          )}
        </SettingRow>
        <SettingRow
          action={
            <Switch
              checked={override.isEnabled}
              disabled={isDisabled}
              label={t("Override local DNS", "覆盖本地 DNS")}
              onCheckedChange={override.submit}
            />
          }
          label={t("Override local DNS", "覆盖本地 DNS")}
        >
          <span className="text-muted">
            {override.isEnabled
              ? t(
                  "Devices send all queries to the nameservers below",
                  "设备将所有查询发送至下方服务器",
                )
              : t("Devices keep their own DNS settings", "设备保留自己的 DNS 设置")}
          </span>
        </SettingRow>
      </SettingList>
      {error && (
        <Callout className="mt-3" variant="error">
          {error}
        </Callout>
      )}
    </Section>
  );
}

// Each switch gets its own fetcher so flipping both quickly doesn't cancel
// the first submit.
function useToggle(intent: string, isSaved: boolean) {
  const { t } = useTranslation();
  const fetcher = useFetcher<ActionResult>();
  const pending = fetcher.formData?.get("enabled");

  return {
    isEnabled: pending ? pending === "true" : isSaved,
    error:
      fetcher.data?.ok === false
        ? (fetcher.data.errors.form ?? t("Couldn't save the setting.", "无法保存设置。"))
        : undefined,
    submit: (checked: boolean) => {
      fetcher.submit({ intent, enabled: String(checked) }, { method: "POST" });
    },
  };
}
