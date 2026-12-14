import ActionDialog from "~/components/action-dialog";
import Callout from "~/components/callout";
import Chip from "~/components/chip";
import Link from "~/components/link";
import Section, { RemoveButton, Row, RowList } from "~/components/section";
import { useTranslation } from "~/utils/i18n";

import AddNS from "../dialogs/add-ns";
import { useReorder } from "./reorder";

interface Props {
  global: string[];
  split: Record<string, string[]>;
  isDisabled: boolean;
}

export default function ManageNS({ global, split, isDisabled }: Props) {
  const { t } = useTranslation();
  const reorder = useReorder("move_ns", "nameserver");

  // Global servers come first, then each split domain's servers. Order only
  // matters within a list, so each one moves on its own.
  const groups = [
    { domain: undefined, list: reorder.order(global, { split_domain: "" }) },
    ...Object.entries(split).map(([domain, list]) => ({
      domain,
      list: reorder.order(list, { split_domain: domain }),
    })),
  ];
  const rows = groups.flatMap(({ domain, list }) =>
    list.map((ns, index) => ({ ns, domain, list, index })),
  );

  return (
    <Section
      action={isDisabled ? undefined : <AddNS />}
      description={
        <>
          {t(
            "The servers devices use for names outside the tailnet, preferring ones higher in the list. A server marked with a domain only answers for that domain.",
            "解析网络外部域名时优先使用靠前的服务器。指定域名的服务器仅解析该域。",
          )}{" "}
          <Link external styled to="https://tailscale.com/kb/1054/dns">
            {t("Docs", "文档")}
          </Link>
        </>
      }
      title={t("Nameservers", "域名服务器")}
    >
      {reorder.error && (
        <Callout className="mb-3" variant="error">
          {reorder.error}
        </Callout>
      )}
      {rows.length === 0 ? (
        <p className="text-muted py-2.5 text-sm">
          {t(
            "No nameservers. Devices use their own DNS settings.",
            "暂无域名服务器。设备使用自己的 DNS 设置。",
          )}
        </p>
      ) : (
        <RowList>
          {rows.map(({ ns, domain, list, index }) => (
            <Row
              action={
                <div className="flex items-center gap-1">
                  {!isDisabled &&
                    list.length > 1 &&
                    reorder.controls(list, index, { split_domain: domain ?? "" })}
                  <ActionDialog
                    description={
                      domain
                        ? t(
                            `Devices stop using this nameserver for ${domain}.`,
                            `设备将不再使用此服务器解析 ${domain} 的域名。`,
                          )
                        : t(
                            "Devices stop using this nameserver for queries outside the tailnet.",
                            "设备将不再通过此服务器查询网络外部域名。",
                          )
                    }
                    fields={domain ? { nameserver: ns, split_domain: domain } : { nameserver: ns }}
                    intent="remove_ns"
                    isDestructive
                    submitLabel={t("Remove", "移除")}
                    title={t(`Remove nameserver ${ns}?`, `确定移除域名服务器 ${ns}？`)}
                    trigger={<RemoveButton disabled={isDisabled} />}
                  />
                </div>
              }
              className="group/row"
              key={`${domain ?? ""}/${ns}`}
            >
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs break-all">{ns}</span>
                {domain && <Chip text={domain} />}
              </span>
            </Row>
          ))}
        </RowList>
      )}
    </Section>
  );
}
