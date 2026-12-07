import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

/**
 * Website governance policy (migration 0080): the platform owner's switch "a second administrator must approve a website's terms and extraction rules" (default ON). Read by any bound user; changed only by the
 * platform owner, with a reason (the database enforces both and keeps every version in web_governance_policy_history, which active administrators read).
 */
type X = Pick<Db, "execute">;
const x = (tx: unknown): X => tx as X;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
type D = Pick<Db, "transaction">;

export interface WebGovernancePolicyRow { requireSecondAdmin: boolean; version: number; changeReason: string | null; updatedAt: string; updatedBy: string | null }
export interface WebGovernanceHistoryRow { version: number; requireSecondAdmin: boolean; changeReason: string | null; changedBy: string | null; changedAt: string }
const mapPolicy = (r: Record<string, unknown>): WebGovernancePolicyRow => ({ requireSecondAdmin: r["require_second_admin"] === true, version: Number(r["version"]), changeReason: (r["change_reason"] ?? null) as string | null, updatedAt: iso(r["updated_at"]) as string, updatedBy: (r["updated_by"] ?? null) as string | null });

/** The policy, and whether this user is the platform owner (the only one who may change it). A missing row reads as the safe default (second administrator required). */
export async function getWebGovernancePolicy(db: D, userId: string): Promise<{ policy: WebGovernancePolicyRow; isPlatformOwner: boolean }> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`select p.*, coalesce(public.twins_is_super_admin(${userId}::uuid), false) as owner from web_governance_policy p where p.id = 1`))[0];
    if (!r) { const o = rowsOf(await x(tx).execute(sql`select coalesce(public.twins_is_super_admin(${userId}::uuid), false) as owner`))[0]; return { policy: { requireSecondAdmin: true, version: 0, changeReason: null, updatedAt: new Date(0).toISOString(), updatedBy: null }, isPlatformOwner: o?.["owner"] === true }; }
    return { policy: mapPolicy(r), isPlatformOwner: r["owner"] === true };
  });
}
/** Platform owner only (the database refuses anyone else). Returns the new version. */
export async function setWebGovernancePolicy(db: D, ownerId: string, requireSecondAdmin: boolean, reason: string): Promise<WebGovernancePolicyRow> {
  return withUser(db, ownerId, async (tx) => mapPolicy(rowsOf(await x(tx).execute(sql`update web_governance_policy set require_second_admin = ${requireSecondAdmin}, change_reason = ${reason} where id = 1 returning *`))[0] as Record<string, unknown>));
}
export async function listWebGovernanceHistory(db: D, adminId: string, limit = 50): Promise<WebGovernanceHistoryRow[]> {
  return withUser(db, adminId, async (tx) => rowsOf(await x(tx).execute(sql`select * from web_governance_policy_history order by version desc limit ${Math.min(Math.max(limit, 1), 100)}`))
    .map((r) => ({ version: Number(r["version"]), requireSecondAdmin: r["require_second_admin"] === true, changeReason: (r["change_reason"] ?? null) as string | null, changedBy: (r["changed_by"] ?? null) as string | null, changedAt: iso(r["changed_at"]) as string })));
}
