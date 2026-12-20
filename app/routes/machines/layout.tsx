import { NavLink, Outlet, useRouteLoaderData } from "react-router";

import type { loader as appLoader } from "~/layout/app";
import cn from "~/utils/cn";
import { useTranslation } from "~/utils/i18n";

export default function MachinesLayout() {
  const { t } = useTranslation();
  const access = useRouteLoaderData<typeof appLoader>("layout/app")?.access;
  const items = [
    { to: "/machines", label: t("Machine list", "设备列表") },
    { to: "/derp", label: t("DERP management", "DERP 管理") },
  ];

  return (
    <>
      {access?.derp && (
        <nav aria-label={t("Machines", "设备")} className="border-line mb-5 flex gap-5 border-b">
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                cn(
                  "focus-ring flex min-h-11 items-center border-b-2 px-1 text-sm font-medium",
                  isActive
                    ? "border-accent text-fg"
                    : "text-muted hover:text-fg border-transparent",
                )
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
      )}
      <Outlet />
    </>
  );
}
