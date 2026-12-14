import ActionDialog from "~/components/action-dialog";
import Callout from "~/components/callout";
import Section, { RemoveButton, Row, RowList } from "~/components/section";
import { useTranslation } from "~/utils/i18n";

import AddDomain from "../dialogs/add-domain";
import { useReorder } from "./reorder";

interface Props {
  searchDomains: string[];
  isDisabled: boolean;
  magic?: string;
}

export default function ManageDomains({ searchDomains, isDisabled, magic }: Props) {
  const { t } = useTranslation();
  const reorder = useReorder("move_domain", "domain");
  const domains = reorder.order(searchDomains);

  return (
    <Section
      action={isDisabled ? undefined : <AddDomain />}
      description={t(
        "Devices try these suffixes, in order, when resolving a short name. With Magic DNS on, your tailnet domain always comes first.",
        "解析短名称时，设备会依次尝试这些后缀。启用 MagicDNS 时会优先使用网络域名。",
      )}
      title={t("Search domains", "搜索域")}
    >
      {reorder.error && (
        <Callout className="mb-3" variant="error">
          {reorder.error}
        </Callout>
      )}
      {!magic && domains.length === 0 ? (
        <p className="text-muted py-2.5 text-sm">{t("No search domains", "暂无搜索域")}</p>
      ) : (
        <RowList>
          {magic && (
            <Row action={<span className="text-muted px-2">Magic DNS</span>}>
              <span className="font-mono text-xs break-all">{magic}</span>
            </Row>
          )}
          {domains.map((domain, index) => (
            <Row
              action={
                <div className="flex items-center gap-1">
                  {!isDisabled && reorder.controls(domains, index)}
                  <ActionDialog
                    description={t(
                      "Devices stop trying this suffix on short names.",
                      "设备解析短名称时将不再尝试此后缀。",
                    )}
                    fields={{ domain }}
                    intent="remove_domain"
                    isDestructive
                    submitLabel={t("Remove", "移除")}
                    title={t(`Remove search domain ${domain}?`, `确定移除搜索域 ${domain}？`)}
                    trigger={<RemoveButton disabled={isDisabled} />}
                  />
                </div>
              }
              className="group/row"
              key={domain}
            >
              <span className="font-mono text-xs break-all">{domain}</span>
            </Row>
          ))}
        </RowList>
      )}
    </Section>
  );
}
