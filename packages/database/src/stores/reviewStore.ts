import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";
import { getCandidate, listCandidatesAwaitingReview, type StoredCandidate } from "./opportunityStore";

/**
 * The ADMINISTRATOR'S APPROVAL before distribution (migration 0091, Phase 8 step 10, GR-05). One review per candidate, final, written only by the twins_review_candidate door, which refuses
 * unless the bound user is an ACTIVE administrator acting as themself. The worker reads verdicts through an identifier-only door (no reason, no author). The administrator's queue reads the
 * reviews under row-level security (an active administrator reads every row).
 */
type X = Pick<Db, "execute">;
const x = (tx: unknown): X => tx as X;
type Rows = { rows: Array<Record<string, unknown>> };
const iso = (v: unknown): string => new Date(v as string).toISOString();

export type ReviewDecision = "APPROVED" | "REJECTED";
export type ReviewStatus = "APPLIED" | "REFUSED" | "NOT_FOUND" | "INVALID";
export interface StoredCandidateReview { id: string; candidateId: string; decision: ReviewDecision; reason: string | null; actorId: string; candidateState: string; candidateSource: "TELEGRAM" | "INDEPENDENT" | "ADMIN_IDEA"; createdAt: string }
const review = (q: Record<string, unknown>): StoredCandidateReview => ({ id: q["id"] as string, candidateId: q["candidate_id"] as string, decision: q["decision"] as ReviewDecision, reason: (q["reason"] ?? null) as string | null,
  actorId: q["actor_id"] as string, candidateState: q["candidate_state"] as string, candidateSource: q["candidate_source"] as StoredCandidateReview["candidateSource"], createdAt: iso(q["created_at"]) });

/** Records the administrator's verdict through the door. REFUSED carries a code (ALREADY_REVIEWED, CANDIDATE_NOT_ACTIVE); NOT_FOUND also covers "not an active administrator". */
export async function reviewCandidate(db: Pick<Db, "transaction">, actorId: string, o: { candidateId: string; decision: ReviewDecision; reason: string | null }): Promise<{ status: ReviewStatus; code: string | null; reviewId: string | null }> {
  return withUser(db, actorId, async (tx) => {
    const r = (await x(tx).execute(sql`select r_status, r_code, r_review from twins_review_candidate(${actorId}::uuid, ${o.candidateId}::uuid, ${o.decision}, ${o.reason})`)) as unknown as Rows;
    const q = r.rows[0] ?? {};
    return { status: (q["r_status"] ?? "NOT_FOUND") as ReviewStatus, code: (q["r_code"] ?? null) as string | null, reviewId: (q["r_review"] ?? null) as string | null };
  });
}
/** The worker's read: the verdict for each candidate id that has one (identifier-only door; at most 500 ids per call). A candidate absent from the map has not been reviewed. */
export async function candidateVerdicts(db: Pick<Db, "execute">, candidateIds: readonly string[]): Promise<Map<string, { decision: ReviewDecision; reviewId: string }>> {
  const out = new Map<string, { decision: ReviewDecision; reviewId: string }>();
  for (let i = 0; i < candidateIds.length; i += 500) {
    const ids = candidateIds.slice(i, i + 500);
    const r = (await db.execute(sql`select r_candidate, r_decision, r_review from twins_candidate_reviews(${`{${ids.join(",")}}`}::uuid[])`)) as unknown as Rows;
    for (const q of r.rows) out.set(q["r_candidate"] as string, { decision: q["r_decision"] as ReviewDecision, reviewId: q["r_review"] as string });
  }
  return out;
}
export interface ReviewQueue { pending: StoredCandidate[]; reviewed: Array<StoredCandidateReview & { candidate: StoredCandidate | null }> }
/**
 * The administrator's approval queue: candidates READY_FOR_DECISION that have not expired and have no review yet (soonest to expire first), and the most recent reviews with their candidate.
 * Reviews are read under row-level security, so a viewer who is not an active administrator sees only reviews of candidates distributed to them (the API serves this route to administrators only).
 */
export async function listReviewQueue(db: Pick<Db, "transaction">, viewerId: string, o: { limit: number; now: Date }): Promise<ReviewQueue> {
  const limit = Math.min(Math.max(o.limit, 1), 200);
  return withUser(db, viewerId, async (tx) => {
    const pending = await listCandidatesAwaitingReview(x(tx), { limit, now: o.now });
    const recent = ((await x(tx).execute(sql`select * from candidate_admin_reviews order by created_at desc, id limit ${limit}`)) as unknown as Rows).rows.map(review);
    const byId = new Map(pending.map((c) => [c.id, c] as const));
    const missing = recent.filter((r) => !byId.has(r.candidateId)).map((r) => r.candidateId);
    for (const id of missing) { const c = await getCandidate(x(tx), id); if (c) byId.set(c.id, c); } // at most `limit` reads, for reviews of candidates no longer in the ready list
    return { pending, reviewed: recent.map((r) => ({ ...r, candidate: byId.get(r.candidateId) ?? null })) };
  });
}
/** One candidate's review, read under row-level security (null: not reviewed, or not visible to this viewer). */
export async function getCandidateReview(db: Pick<Db, "transaction">, viewerId: string, candidateId: string): Promise<StoredCandidateReview | null> {
  return withUser(db, viewerId, async (tx) => {
    const r = (await x(tx).execute(sql`select * from candidate_admin_reviews where candidate_id = ${candidateId}::uuid`)) as unknown as Rows;
    return r.rows[0] ? review(r.rows[0]) : null;
  });
}
