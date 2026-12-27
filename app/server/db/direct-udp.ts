import { eq } from "drizzle-orm";

import type { AppContext } from "../context";
import { directUdpOverrides } from "./schema";

// Machine keys survive renames and node key rotation. Never match a reused IP or name.
export function directUdpSettings(db: AppContext["db"]) {
  return new Map(
    db
      .select()
      .from(directUdpOverrides)
      .all()
      .map((row) => [row.machineKey, row.updatedAt]),
  );
}

export function recordDirectUdp(db: AppContext["db"], machineKey: string, disabled: boolean) {
  if (!disabled) {
    db.delete(directUdpOverrides).where(eq(directUdpOverrides.machineKey, machineKey)).run();
    return;
  }
  const updatedAt = Date.now();
  db.insert(directUdpOverrides)
    .values({ machineKey, updatedAt })
    .onConflictDoUpdate({ target: directUdpOverrides.machineKey, set: { updatedAt } })
    .run();
}
