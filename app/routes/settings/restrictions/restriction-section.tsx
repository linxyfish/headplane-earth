import ActionDialog from "~/components/action-dialog";
import Section, { RemoveButton, Row, RowList } from "~/components/section";
import { useTranslation } from "~/utils/i18n";

import AddRestriction from "./dialogs/add-restriction";
import type { RestrictionType } from "./schemas";

interface Props {
  type: RestrictionType;
  values: string[];
  isDisabled: boolean;
}

export default function RestrictionSection({ type, values, isDisabled }: Props) {
  const { t } = useTranslation();
  const copy = {
    domain: {
      title: t("Email domains", "邮箱域名"),
      removeHint:
        "移除后，仅允许使用其余域名邮箱的用户登录。移除全部域名后，登录将不再受邮箱域名限制。",
      description: t(
        "Only people with an email address at one of these domains can sign in.",
        "仅允许使用以下域名邮箱的用户登录。",
      ),
      empty: t("Any email domain can sign in.", "不限制邮箱域名。"),
    },
    group: {
      title: t("Groups", "用户组"),
      removeHint: "移除后，仅允许其余用户组的成员登录。移除全部用户组后，登录将不再受用户组限制。",
      description: t(
        "Only members of one of these groups in your identity provider can sign in.",
        "仅允许身份提供商中下列用户组的成员登录。",
      ),
      empty: t("Any group can sign in.", "不限制用户组。"),
    },
    user: {
      title: t("Users", "用户"),
      removeHint: "移除后，仅允许列表中的其余用户登录。移除全部用户后，登录将不再受用户名单限制。",
      description: t(
        "Only these users in your identity provider can sign in.",
        "仅允许身份提供商中的以下用户登录。",
      ),
      empty: t("Any user can sign in.", "不限制用户名单。"),
    },
  };

  const { title, description, empty, removeHint } = copy[type];

  return (
    <Section
      action={isDisabled ? undefined : <AddRestriction type={type} />}
      description={description}
      title={title}
    >
      {values.length === 0 ? (
        <p className="text-muted py-2.5 text-sm">{empty}</p>
      ) : (
        <RowList>
          {values.map((value) => (
            <Row
              action={
                <ActionDialog
                  description={t(
                    `Only the remaining ${type}s can sign in. If none are left, every ${type} can.`,
                    removeHint,
                  )}
                  fields={{ type, value }}
                  intent="remove"
                  isDestructive
                  submitLabel={t("Remove", "移除")}
                  title={t(`Remove ${value}?`, `确定移除 ${value}？`)}
                  trigger={<RemoveButton disabled={isDisabled} />}
                />
              }
              key={value}
            >
              <span className="font-mono text-xs break-all">{value}</span>
            </Row>
          ))}
        </RowList>
      )}
    </Section>
  );
}
