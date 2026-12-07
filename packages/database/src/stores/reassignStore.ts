import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

/**
 * Recommendation REASSIGNMENT and inbox RETRY (migration 0088, owner directive "TWINS — Phase 2", 26 Nov 2026). Reassignment is one database door that refuses unless the bound user is an ACTIVE
 * administrator managing both traders and the receiving trader's own policy allows the recommendation; every attempt is history. The retry listing is an identifier-only door; each retry is
 * then written in the trader's own bound transaction (inboxStore.recordInboxDelivery).
 */
type X = Pick<Db, "execute">;
const x = (tx: unknown): X => tx as X;
type Rows = { rows: Array<Record<string, unknown>> };
const iso = (v: unknown): string => new Date(v as string).toISOString();

export type ReassignStatus = "APPLIED" | "REFUSED" | "NOT_FOUND" | "INVALID";
export async function reassignRecommendation(db: Pick<Db, "transaction">, actorId: string, o: { candidateId: string; fromUserId: string; toUserId: string; reason: string }): Promise<{ status: ReassignStatus; code: string | null; cancelledDecisions: number }> {
  return withUser(db, actorId, async (tx) => {
    const r = (await x(tx).execute(sql`select r_status, r_code, r_cancelled from twins_reassign_recommendation(${actorId}::uuid, ${o.candidateId}::uuid, ${o.fromUserId}::uuid, ${o.toUserId}::uuid, ${o.reason})`)) as unknown as Rows;
    const q = r.rows[0] ?? {};
    return { status: (q["r_status"] ?? "NOT_FOUND") as ReassignStatus, code: (q["r_code"] ?? null) as string | null, cancelledDecisions: Number(q["r_cancelled"] ?? 0) };
  });
}
export interface StoredReassignment { id: string; candidateId: string; fromUserId: string; toUserId: string; actorId: string; reason: string; outcome: "APPLIED" | "REFUSED"; refusalCode: string | null; cancelledDecisions: number; policyVersion: number | null; createdAt: string }
/** The reassignment history the viewer may read: an administrator every row, a trader the rows they sent or received (row-level security). */
export async function listReassignments(db: Pick<Db, "transaction">, viewerId: string, o: { limit: number; candidateId?: string }): Promise<StoredReassignment[]> {
  return withUser(db, viewerId, async (tx) => {
    const cand = o.candidateId ? sql`where candidate_id = ${o.candidateId}::uuid` : sql``;
    const r = (await x(tx).execute(sql`select * from distribution_reassignments ${cand} order by created_at desc, id limit ${Math.min(Math.max(o.limit, 1), 200)}`)) as unknown as Rows;
    return r.rows.map((q) => ({ id: q["id"] as string, candidateId: q["candidate_id"] as string, fromUserId: q["from_user_id"] as string, toUserId: q["to_user_id"] as string, actorId: q["actor_id"] as string, reason: q["reason"] as string,
      outcome: q["outcome"] as "APPLIED" | "REFUSED", refusalCode: (q["refusal_code"] ?? null) as string | null, cancelledDecisions: Number(q["cancelled_decisions"]), policyVersion: q["policy_version"] === null ? null : Number(q["policy_version"]), createdAt: iso(q["created_at"]) }));
  });
}
/** Whether this candidate was reassigned AWAY from this trader (an APPLIED row with them as sender). The planning and decision cycles skip such a pair, so it never comes back to them. */
export async function withdrawnFrom(db: Pick<Db, "transaction">, userId: string, candidateId: string): Promise<boolean> {
  return withUser(db, userId, async (tx) => ((await x(tx).execute(sql`select 1 from distribution_reassignments where from_user_id = ${userId}::uuid and candidate_id = ${candidateId}::uuid and outcome = 'APPLIED' limit 1`)) as unknown as Rows).rows.length > 0);
}
export interface DueRetry { notificationId: string; userId: string; channel: "TELEGRAM_BOT" | "WHATSAPP_BUSINESS" | "EMAIL"; attempt: number; errorCode: string | null }
/** FAILED external attempts whose retry time has come (identifiers only). */
export async function dueInboxRetries(db: Pick<Db, "execute">, limit = 50): Promise<DueRetry[]> {
  const r = (await db.execute(sql`select r_notification, r_user, r_channel, r_attempt, r_error from twins_due_inbox_retries(${limit})`)) as unknown as Rows;
  return r.rows.map((q) => ({ notificationId: q["r_notification"] as string, userId: q["r_user"] as string, channel: q["r_channel"] as DueRetry["channel"], attempt: Number(q["r_attempt"]), errorCode: (q["r_error"] ?? null) as string | null }));
}
