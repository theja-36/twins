/**
 * EX-12 (Phase 9 step 37, migration 0098): the owner's versioned EMERGENCY-POSITION POLICY. The newest version is the one in force; with none, an emergency takes no action (D-035).
 * Platform data (no user_id, no row-level security); append-only. A new version is written with its audit_events row in ONE transaction, and only when the caller saw the version it replaces
 * (optimistic concurrency): an administrator can never overwrite a policy they did not read.
 */
import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

type Dbx = Pick<Db, "execute">;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
export type EmergencyModeName = "KILL_SWITCH" | "DAILY_LOSS_HALT" | "DRAWDOWN_HALT";
export type EmergencyActionName = "LEAVE_PROTECTION" | "TIGHTEN_TO_BREAKEVEN" | "CLOSE_ALL";
export interface EmergencyPolicyRow { id: string; version: number; policyVersion: string; actions: Record<EmergencyModeName, EmergencyActionName>; approvedBy: string; approvedAt: string; note: string }
const policyOf = (r: Record<string, unknown>): EmergencyPolicyRow => ({
  id: String(r["id"]), version: Number(r["version"]), policyVersion: String(r["policy_version"]),
  actions: { KILL_SWITCH: r["kill_switch"] as EmergencyActionName, DAILY_LOSS_HALT: r["daily_loss_halt"] as EmergencyActionName, DRAWDOWN_HALT: r["drawdown_halt"] as EmergencyActionName },
  approvedBy: String(r["approved_by"]), approvedAt: new Date(r["created_at"] as string).toISOString(), note: String(r["note"]),
});
export class EmergencyPolicyError extends Error { constructor(readonly code: "CONCURRENT_CHANGE" | "VALIDATION", m: string) { super(m); this.name = "EmergencyPolicyError"; } }

export async function latestEmergencyPolicy(db: Dbx): Promise<EmergencyPolicyRow | null> {
  const r = rowsOf(await db.execute(sql`select * from emergency_position_policies order by version desc limit 1`))[0];
  return r ? policyOf(r) : null;
}
export async function listEmergencyPolicies(db: Dbx, limit: number): Promise<EmergencyPolicyRow[]> {
  return rowsOf(await db.execute(sql`select * from emergency_position_policies order by version desc limit ${Math.min(Math.max(Math.trunc(limit), 1), 100)}`)).map(policyOf);
}
/** Writes version `expectedLatest + 1` with its audit row, or refuses (CONCURRENT_CHANGE) when the newest version is no longer `expectedLatest` (0 = none yet). */
export async function approveEmergencyPolicy(db: Pick<Db, "transaction">, o: { approvedBy: string; actions: Record<EmergencyModeName, EmergencyActionName>; note: string; expectedLatest: number }): Promise<EmergencyPolicyRow> {
  const note = o.note.trim();
  if (note.length < 10 || note.length > 300) throw new EmergencyPolicyError("VALIDATION", "a note of 10 to 300 characters is required");
  // Phase C SE-08 (migration 0106): the database refuses a version unless the transaction is bound to the platform owner and approved_by is that same user, so the approver is bound here (their session in a request)
  return withUser(db, o.approvedBy, async (tx) => {
    const x = tx as unknown as Dbx;
    await x.execute(sql`select pg_advisory_xact_lock(hashtextextended('emergency_position_policies', 0))`);
    const cur = Number((rowsOf(await x.execute(sql`select coalesce(max(version), 0) as v from emergency_position_policies`))[0] as { v: unknown }).v);
    if (cur !== o.expectedLatest) throw new EmergencyPolicyError("CONCURRENT_CHANGE", `the policy is at version ${cur}, not ${o.expectedLatest}: read it again`);
    const row = rowsOf(await x.execute(sql`insert into emergency_position_policies (version, policy_version, kill_switch, daily_loss_halt, drawdown_halt, approved_by, note)
      values (${cur + 1}, 'emergency-position-policy-v1', ${o.actions.KILL_SWITCH}, ${o.actions.DAILY_LOSS_HALT}, ${o.actions.DRAWDOWN_HALT}, ${o.approvedBy}::uuid, ${note}) returning *`))[0] as Record<string, unknown>;
    await x.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), 'emergency_policy.approved', 'emergency_position_policy', ${row["id"] as string}::uuid, 'user', ${o.approvedBy},
      ${JSON.stringify({ version: cur + 1, previousVersion: cur === 0 ? null : cur, actions: o.actions, policyVersion: "emergency-position-policy-v1" })}::jsonb)`);
    return policyOf(row);
  });
}
