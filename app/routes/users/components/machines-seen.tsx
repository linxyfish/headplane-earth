import { useTranslation } from "~/utils/i18n";
import { formatTimeDelta } from "~/utils/time";

interface MachinesSeenProps {
  machines: { online: boolean; lastSeen: string }[];
}

export default function MachinesSeen({ machines }: MachinesSeenProps) {
  const { t, locale } = useTranslation();
  if (machines.length === 0) {
    return <span className="text-muted">{t("No machines", "暂无设备")}</span>;
  }

  if (machines.some((machine) => machine.online)) {
    return <span className="text-ok">{t("Connected", "已连接")}</span>;
  }

  const lastSeen = new Date(Math.max(...machines.map((m) => new Date(m.lastSeen).getTime())));
  return (
    <span className="text-muted" suppressHydrationWarning title={lastSeen.toLocaleString(locale)}>
      {formatTimeDelta(lastSeen, locale)}
    </span>
  );
}
