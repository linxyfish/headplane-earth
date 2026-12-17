import { createHash } from "node:crypto";

import { and, eq, gt, lt, lte } from "drizzle-orm";
import type { ActionFunctionArgs } from "react-router";

import { dbContext } from "~/server/context";
import { derpDeployments as table } from "~/server/db/schema";

// The installer can only advance one deployment. Never accept a URL or raw router logs.
export async function action({ request, context }: ActionFunctionArgs) {
  const secret = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("authorization") ?? "");
  if (!secret) return new Response(null, { status: 403 });
  const event = /^([1-5])(-failed)?$/.exec(request.headers.get("x-derp-stage") ?? "");
  if (request.method !== "POST" || !event) return new Response(null, { status: 400 });
  const stage = Number(event[1]);
  const failed = Boolean(event[2]);
  const now = Date.now();
  const tokenHash = createHash("sha256").update(secret[1]).digest("hex");
  const updates = await context
    .get(dbContext)
    .update(table)
    .set({
      stage,
      failed,
      updated: now,
      ...(failed || stage === 5 ? { tokenHash: null, expires: null } : {}),
    })
    .where(
      and(
        eq(table.tokenHash, tokenHash),
        gt(table.expires, now),
        failed ? lte(table.stage, stage) : lt(table.stage, stage),
      ),
    )
    .returning({ id: table.id });
  return new Response(null, { status: updates.length ? 204 : 403 });
}
