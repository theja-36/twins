/**
 * EX-06 / RE-06 (Phase 9 step 38, migration 0099): the owner's versioned MANAGEMENT POLICY. A position is bound to a version when it opens; the newest version binds new positions only.
 * Platform data (no user_id, no row-level security); append-only. A new version is written with its audit_events row in ONE transaction, and only when the caller saw the version it replaces.
 */
import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

type Dbx = Pick<Db, "execute">;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
export interface ManagementPolicyRow { id: string; version: number; policyVersion: string; onReviewPass: "NONE" | "BREAKEVEN" | "LOCK_R"; lockR: string | null; onReviewFail: "HOLD_UNDER_RULES" | "EXIT_REMAINING"; onInvalidation: "ALERT_ONLY" | "EXIT_REMAINING"; minMinutesLeft: number | null; approvedBy: string; approvedAt: string; note: string }
const lockOf = (v: unknown): string | null => (v === null || v === undefined ? null : String(Number(v)));
const policyOf = (r: Record<string, unknown>): ManagementPolicyRow => ({
  id: String(r["id"]), version: Number(r["version"]), policyVersion: String(r["policy_version"]), onReviewPass: r["on_review_pass"] as ManagementPolicyRow["onReviewPass"], lockR: lockOf(r["lock_r"]),
  onReviewFail: r["on_review_fail"] as ManagementPolicyRow["onReviewFail"], onInvalidation: r["on_invalidation"] as ManagementPolicyRow["onInvalidation"], minMinutesLeft: r["min_minutes_left"] === null || r["min_minutes_left"] === undefined ? null : Number(r["min_minutes_left"]),
  approvedBy: String(r["approved_by"]), approvedAt: new Date(r["created_at"] as string).toISOString(), note: String(r["note"]),
});
export class ManagementPolicyError extends Error { constructor(readonly code: "CONCURRENT_CHANGE" | "VALIDATION", m: string) { super(m); this.name = "ManagementPolicyError"; } }

export async function latestManagementPolicy(db: Dbx): Promise<ManagementPolicyRow | null> {
  const r = rowsOf(await db.execute(sql`select * from management_policies order by version desc limit 1`))[0];
  return r ? policyOf(r) : null;
}
export async function getManagementPolicy(db: Dbx, version: number): Promise<ManagementPolicyRow | null> {
  const r = rowsOf(await db.execute(sql`select * from management_policies where version = ${version}`))[0];
  return r ? policyOf(r) : null;
}
export async function listManagementPolicies(db: Dbx, limit: number): Promise<ManagementPolicyRow[]> {
  return rowsOf(await db.execute(sql`select * from management_policies order by version desc limit ${Math.min(Math.max(Math.trunc(limit), 1), 100)}`)).map(policyOf);
}
export async function approveManagementPolicy(db: Pick<Db, "transaction">, o: { approvedBy: string; rules: { onReviewPass: ManagementPolicyRow["onReviewPass"]; lockR: string | null; onReviewFail: ManagementPolicyRow["onReviewFail"]; onInvalidation: ManagementPolicyRow["onInvalidation"]; minMinutesLeft: number | null }; note: string; expectedLatest: number }): Promise<ManagementPolicyRow> {
  const note = o.note.trim();
  if (note.length < 10 || note.length > 300) throw new ManagementPolicyError("VALIDATION", "a note of 10 to 300 characters is required");
  // Phase C SE-08 (migration 0106): the database refuses a version unless the transaction is bound to the platform owner and approved_by is that same user, so the approver is bound here (their session in a request)
  return withUser(db, o.approvedBy, async (tx) => {
    const x = tx as unknown as Dbx;
    await x.execute(sql`select pg_advisory_xact_lock(hashtextextended('management_policies', 0))`);
    const cur = Number((rowsOf(await x.execute(sql`select coalesce(max(version), 0) as v from management_policies`))[0] as { v: unknown }).v);
    if (cur !== o.expectedLatest) throw new ManagementPolicyError("CONCURRENT_CHANGE", `the policy is at version ${cur}, not ${o.expectedLatest}: read it again`);
    const r = o.rules, row = rowsOf(await x.execute(sql`insert into management_policies (version, policy_version, on_review_pass, lock_r, on_review_fail, on_invalidation, min_minutes_left, approved_by, note)
      values (${cur + 1}, 'management-policy-v1', ${r.onReviewPass}, ${r.lockR}::numeric, ${r.onReviewFail}, ${r.onInvalidation}, ${r.minMinutesLeft}, ${o.approvedBy}::uuid, ${note}) returning *`))[0] as Record<string, unknown>;
    await x.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), 'management_policy.approved', 'management_policy', ${row["id"] as string}::uuid, 'user', ${o.approvedBy},
      ${JSON.stringify({ version: cur + 1, previousVersion: cur === 0 ? null : cur, rules: r, policyVersion: "management-policy-v1" })}::jsonb)`);
    return policyOf(row);
  });
}
