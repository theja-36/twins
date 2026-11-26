import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

/**
 * A user's "alerts read up to" marker (migration 0068, master roadmap WS-5). One time per user and scope, append-only: marking as read ADDS a row and the latest time wins, so a marker can only move forward
 * and nothing is ever rewritten. It holds no alert content. Every statement runs bound to the user (withUser), under owner-only row-level security; the explicit `user_id` predicate keeps a connection that
 * bypasses row-level security from reading across users as well.
 */
export const ALERT_MARKER_SCOPES = ["TRADER_ALERTS"] as const;
export type AlertMarkerScope = (typeof ALERT_MARKER_SCOPES)[number];
type X = Pick<Db, "execute">;
const x = (tx: unknown): X => tx as X;
const current = async (tx: unknown, userId: string, scope: AlertMarkerScope): Promise<Date | null> => {
  const r = await x(tx).execute(sql`select max(seen_through) as seen_through from user_alert_read_markers where user_id = ${userId}::uuid and scope = ${scope}`);
  const v = (r.rows[0] as { seen_through: Date | string | null } | undefined)?.seen_through ?? null;
  return v === null ? null : new Date(v);
};
export async function getAlertReadMarker(db: Pick<Db, "transaction">, userId: string, scope: AlertMarkerScope): Promise<Date | null> {
  return withUser(db, userId, (tx) => current(tx, userId, scope));
}
/**
 * Moves the marker forward to `seenThrough`. A time at or before the current marker changes nothing (UNCHANGED); a time more than a moment in the future is refused by the caller's validation and, behind it,
 * by the table's own check. Returns the marker now in force.
 */
export async function recordAlertReadMarker(db: Pick<Db, "transaction">, userId: string, o: { scope: AlertMarkerScope; seenThrough: Date }): Promise<{ status: "RECORDED" | "UNCHANGED"; seenThrough: Date }> {
  return withUser(db, userId, async (tx) => {
    const before = await current(tx, userId, o.scope);
    if (before !== null && before.getTime() >= o.seenThrough.getTime()) return { status: "UNCHANGED" as const, seenThrough: before };
    await x(tx).execute(sql`insert into user_alert_read_markers (user_id, scope, seen_through) values (${userId}::uuid, ${o.scope}, ${o.seenThrough.toISOString()}::timestamptz)`);
    return { status: "RECORDED" as const, seenThrough: o.seenThrough };
  });
}
