import { useState } from "react";

import Link from "~/components/link";
import TokenList from "~/components/token-list";
import { isValidTagName, type Grant } from "~/utils/acl-policy";
import { useTranslation } from "~/utils/i18n";

import EditorDialog from "./editor-dialog";

interface GrantDialogProps {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  grant?: Grant;
  sources: string[];
  destinations: string[];
  onSave: (grant: Grant) => void;
}

const EMPTY: Grant = { src: [], dst: [], ip: ["*"], via: [], extra: {} };
const IP_SUGGESTIONS = ["*", "tcp:22", "tcp:80", "tcp:443", "udp:53", "icmp"];

export default function GrantDialog({
  isOpen,
  setIsOpen,
  grant,
  sources,
  destinations,
  onSave,
}: GrantDialogProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Grant>(() => structuredClone(grant ?? EMPTY));

  // A grant that only carries app capabilities has no `ip`.
  const isInvalid =
    draft.src.length === 0 ||
    draft.dst.length === 0 ||
    (draft.ip.length === 0 && !("app" in draft.extra));

  return (
    <EditorDialog
      description={
        <>
          {t(
            "Grants allow traffic from a set of sources to a set of destinations. Unlike access rules, ports and protocols are set separately from the destination. App capabilities are kept but can only be edited in the file. See the",
            "授权允许指定来源访问指定目标，端口和协议单独设置。已有的应用权限会保留，仅可在文件中编辑。详见",
          )}{" "}
          <Link external styled to="https://tailscale.com/kb/1324/grants">
            {t("Tailscale grants guide", "Tailscale 授权指南")}
          </Link>{" "}
          {t("for the full syntax.", "。")}
        </>
      }
      isDisabled={isInvalid}
      isOpen={isOpen}
      onSubmit={() => onSave(draft)}
      setIsOpen={setIsOpen}
      submitLabel={grant ? t("Update grant", "更新授权") : t("Add grant", "添加授权")}
      title={grant ? t("Edit grant", "编辑授权") : t("New grant", "新建授权")}
    >
      <TokenList
        description={t(
          "Groups, tags, hosts, users or autogroups allowed to initiate the connection.",
          "可发起连接的组、标签、主机、用户或自动组。",
        )}
        emptyText={t("No sources yet", "暂无来源")}
        label={t("Sources", "来源")}
        onChange={(src) => setDraft({ ...draft, src })}
        placeholder="group:eng"
        suggestions={sources}
        values={draft.src}
      />
      <TokenList
        description={t(
          "Where the traffic is allowed to go, without a port.",
          "允许访问的目标，不含端口。",
        )}
        emptyText={t("No destinations yet", "暂无目标")}
        label={t("Destinations", "目标")}
        onChange={(dst) => setDraft({ ...draft, dst })}
        placeholder="tag:web"
        suggestions={destinations}
        values={draft.dst}
      />
      <TokenList
        description={t(
          "Ports and protocols, for example tcp:443 or * for everything.",
          "指定端口和协议，例如 tcp:443，或用 * 允许全部。",
        )}
        emptyText={t("No ports yet", "暂无端口")}
        label={t("Ports and protocols", "端口和协议")}
        onChange={(ip) => setDraft({ ...draft, ip })}
        placeholder="tcp:443"
        suggestions={IP_SUGGESTIONS}
        values={draft.ip}
      />
      <TokenList
        description={t(
          "Optional. Tags of the subnet routers or exit nodes the traffic must go through. For exit nodes, use autogroup:internet as the destination. Only tags are allowed.",
          "可选。填写流量必须经过的子网路由器或出口节点的标签。使用出口节点时，请将目标设为 autogroup:internet。",
        )}
        emptyText={t("Traffic is not routed through a specific node", "不指定流量中转节点")}
        label={t("Via", "经由")}
        onChange={(via) => setDraft({ ...draft, via })}
        placeholder="tag:router"
        suggestions={sources.filter((source) => source.startsWith("tag:"))}
        validate={isValidTagName}
        values={draft.via}
      />
    </EditorDialog>
  );
}
