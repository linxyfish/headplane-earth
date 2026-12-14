import ActionDialog from "~/components/action-dialog";
import Code from "~/components/code";
import Link from "~/components/link";
import Section, { RemoveButton, Row, RowList } from "~/components/section";
import { useTranslation } from "~/utils/i18n";

import AddRecord from "../dialogs/add-record";

interface Props {
  records: { name: string; type: "A" | string; value: string }[];
  hasRecordsFile: boolean;
  isDisabled: boolean;
  isReadOnly: boolean;
}

export default function ManageRecords({ records, hasRecordsFile, isDisabled, isReadOnly }: Props) {
  const { t } = useTranslation();
  const isLocked = isDisabled || isReadOnly;

  return (
    <Section
      action={isLocked ? undefined : <AddRecord />}
      description={
        <>
          {t(
            "Point a name at an address for every device on the tailnet. Headscale supports A and AAAA records.",
            "为网络中的所有设备设置域名指向。Headscale 支持 A 和 AAAA 记录。",
          )}{" "}
          <Link external styled to="https://headscale.net/stable/ref/dns">
            {t("Docs", "文档")}
          </Link>
          {!isDisabled && isReadOnly && hasRecordsFile && (
            <>
              {" "}
              {t(
                "To edit records here, give Headplane write access to the file at",
                "如需在此编辑记录，请允许 Headplane 写入",
              )}{" "}
              <Code>dns.extra_records_path</Code>
              {t(".", " 指定的文件。")}
            </>
          )}
          {!isDisabled && isReadOnly && !hasRecordsFile && (
            <>
              {" "}
              {t("To edit records here, move them from", "如需在此编辑，请将记录从")}{" "}
              <Code>dns.extra_records</Code>{" "}
              {t("into a JSON file set as", "移至 JSON 文件，并将文件路径填入")}{" "}
              <Code>dns.extra_records_path</Code>
              {t(".", "。")}
            </>
          )}
        </>
      }
      title={t("DNS records", "DNS 记录")}
    >
      {records.length === 0 ? (
        <p className="text-muted py-2.5 text-sm">{t("No DNS records", "暂无 DNS 记录")}</p>
      ) : (
        <RowList>
          {records.map((record) => (
            <Row
              action={
                <ActionDialog
                  description={t(
                    "Devices stop resolving this name to the record's address.",
                    "设备将不再把此名称解析到记录中的地址。",
                  )}
                  fields={{ name: record.name, type: record.type }}
                  intent="remove_record"
                  isDestructive
                  submitLabel={t("Remove", "移除")}
                  title={t(
                    `Remove the ${record.type} record for ${record.name}?`,
                    `确定移除 ${record.name} 的 ${record.type} 记录？`,
                  )}
                  trigger={<RemoveButton disabled={isLocked} />}
                />
              }
              key={`${record.name}-${record.type}-${record.value}`}
            >
              <span className="grid grid-cols-1 gap-x-4 font-mono text-xs sm:grid-cols-2">
                <span className="break-all">{record.name}</span>
                <span className="break-all">
                  <span className="text-muted mr-2 inline-block w-8">{record.type}</span>
                  {record.value}
                </span>
              </span>
            </Row>
          ))}
        </RowList>
      )}
    </Section>
  );
}
