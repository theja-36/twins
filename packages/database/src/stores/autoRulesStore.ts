/**
 * Phase 10 step 42 (migration 0100): the administrator's AUTO-RELEASE rule (a signal at or above a strength passes the review gate without a manual review) with the record of every release,
 * and each trader's own AUTO-EXECUTION rule (PAPER only). All append-only. A new version is written only against the version its author saw (optimistic concurrency), with its audit row.
 */
import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

type Dbx = Pick<Db, "execute">;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string => new Date(v as string).toISOString();
export class AutoRuleError extends Error { constructor(readonly code: "CONCURRENT_CHANGE" | "VALIDATION", m: string) { super(m); this.name = "AutoRuleError"; } }

// ─── the administrator's auto-release rule ─────────────────────────────────
export interface AutoReleasePolicyRow { id: string; version: number; enabled: boolean; minStrength: number; approvedBy: string; approvedAt: string; note: string }
const relOf = (r: Record<string, unknown>): AutoReleasePolicyRow => ({ id: String(r["id"]), version: Number(r["version"]), enabled: r["enabled"] === true, minStrength: Number(r["min_strength"]), approvedBy: String(r["approved_by"]), approvedAt: iso(r["created_at"]), note: String(r["note"]) });
export async function latestAutoReleasePolicy(db: Dbx): Promise<AutoReleasePolicyRow | null> {
  const r = rowsOf(await db.execute(sql`select * from distribution_auto_release_policies order by version desc limit 1`))[0];
  return r ? relOf(r) : null;
}
export async function listAutoReleasePolicies(db: Dbx, limit: number): Promise<AutoReleasePolicyRow[]> {
  return rowsOf(await db.execute(sql`select * from distribution_auto_release_policies order by version desc limit ${Math.min(Math.max(Math.trunc(limit), 1), 100)}`)).map(relOf);
}
export async function approveAutoReleasePolicy(db: Pick<Db, "transaction">, o: { approvedBy: string; enabled: boolean; minStrength: number; note: string; expectedLatest: number }): Promise<AutoReleasePolicyRow> {
  const note = o.note.trim();
  if (note.length < 10 || note.length > 300) throw new AutoRuleError("VALIDATION", "a note of 10 to 300 characters is required");
  if (!Number.isInteger(o.minStrength) || o.minStrength < 1 || o.minStrength > 100) throw new AutoRuleError("VALIDATION", "the minimum strength is a whole number 1-100");
  // Phase C SE-08 (migration 0106): the database refuses a version unless the transaction is bound to the platform owner and approved_by is that same user, so the approver is bound here (their session in a request)
  return withUser(db, o.approvedBy, async (tx) => {
    const x = tx as unknown as Dbx;
    await x.execute(sql`select pg_advisory_xact_lock(hashtextextended('distribution_auto_release_policies', 0))`);
    const cur = Number((rowsOf(await x.execute(sql`select coalesce(max(version), 0) as v from distribution_auto_release_policies`))[0] as { v: unknown }).v);
    if (cur !== o.expectedLatest) throw new AutoRuleError("CONCURRENT_CHANGE", `the rule is at version ${cur}, not ${o.expectedLatest}: read it again`);
    const row = rowsOf(await x.execute(sql`insert into distribution_auto_release_policies (version, enabled, min_strength, approved_by, note) values (${cur + 1}, ${o.enabled}, ${o.minStrength}, ${o.approvedBy}::uuid, ${note}) returning *`))[0] as Record<string, unknown>;
    await x.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), 'auto_release_rule.approved', 'distribution_auto_release_policy', ${row["id"] as string}::uuid, 'user', ${o.approvedBy},
      ${JSON.stringify({ version: cur + 1, previousVersion: cur === 0 ? null : cur, enabled: o.enabled, minStrength: o.minStrength })}::jsonb)`);
    return relOf(row);
  });
}
/** Which rule released (or held) a candidate: the owner's versioned rule, or the platform default (owner decision 5 Dec 2026: enabled at 75) when no rule row exists. */
export type AutoReleaseRuleSource = "OWNER_POLICY" | "PLATFORM_DEFAULT";
export interface AutoReleaseRow { candidateId: string; ruleSource: AutoReleaseRuleSource; policyVersion: number | null; strength: number; minStrength: number; confidenceModel: string; researchPackageId: string | null; releasedAt: string }
const arOf = (r: Record<string, unknown>): AutoReleaseRow => ({ candidateId: String(r["candidate_id"]), ruleSource: r["rule_source"] === "PLATFORM_DEFAULT" ? "PLATFORM_DEFAULT" : "OWNER_POLICY", policyVersion: r["policy_version"] === null || r["policy_version"] === undefined ? null : Number(r["policy_version"]),
  strength: Number(r["strength"]), minStrength: Number(r["min_strength"]), confidenceModel: String(r["confidence_model"]), researchPackageId: r["research_package_id"] ? String(r["research_package_id"]) : null, releasedAt: iso(r["created_at"]) });
export interface AutoReleaseRecordInput { candidateId: string; ruleSource?: AutoReleaseRuleSource; policyVersion: number | null; strength: number; minStrength: number; confidenceModel: string; researchPackageId: string | null }
/**
 * Records ONE automatic release (idempotent: a candidate is released at most once, whoever races) and, for the call that wrote it, its audit_events row 'opportunity.auto_released' with the score, the
 * threshold, the comparison (score >= threshold) and the rule. Returns the stored row (this call's, or the earlier one). Runs in one transaction when the handle has one, so a release is never stored
 * without its audit row.
 */
export async function recordAutoRelease(db: Dbx & Partial<Pick<Db, "transaction">>, o: AutoReleaseRecordInput): Promise<AutoReleaseRow> {
  const source: AutoReleaseRuleSource = o.ruleSource ?? (o.policyVersion === null ? "PLATFORM_DEFAULT" : "OWNER_POLICY");
  const run = async (x: Dbx): Promise<AutoReleaseRow> => {
    const ins = rowsOf(await x.execute(sql`insert into candidate_auto_releases (candidate_id, rule_source, policy_version, strength, min_strength, confidence_model, research_package_id) values (${o.candidateId}::uuid, ${source}, ${o.policyVersion}, ${o.strength}, ${o.minStrength}, ${o.confidenceModel}, ${o.researchPackageId}::uuid) on conflict (candidate_id) do nothing returning id`));
    if (ins.length) await x.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), 'opportunity.auto_released', 'opportunity_candidate', ${o.candidateId}::uuid, 'system', 'service:planning-cycle',
      ${JSON.stringify({ score: o.strength, threshold: o.minStrength, comparison: "score >= threshold", ruleSource: source, ruleVersion: o.policyVersion, scoreModel: o.confidenceModel, scoreKind: "STRENGTH_UNCALIBRATED", researchPackageId: o.researchPackageId })}::jsonb)`);
    return arOf(rowsOf(await x.execute(sql`select * from candidate_auto_releases where candidate_id = ${o.candidateId}::uuid`))[0] as Record<string, unknown>);
  };
  return typeof db.transaction === "function" ? db.transaction(async (tx) => run(tx as unknown as Dbx)) : run(db);
}
export async function autoReleasesFor(db: Dbx, candidateIds: readonly string[]): Promise<Map<string, AutoReleaseRow>> {
  if (candidateIds.length === 0) return new Map();
  const r = rowsOf(await db.execute(sql`select * from candidate_auto_releases where candidate_id = any(${`{${candidateIds.join(",")}}`}::uuid[])`)).map(arOf);
  return new Map(r.map((x) => [x.candidateId, x] as const));
}
export async function listRecentAutoReleases(db: Dbx, limit: number): Promise<Array<AutoReleaseRow & { underlying: string; source: string; side: string }>> {
  return rowsOf(await db.execute(sql`select r.*, c.underlying, c.source, c.side from candidate_auto_releases r join opportunity_candidates c on c.id = r.candidate_id order by r.created_at desc limit ${Math.min(Math.max(Math.trunc(limit), 1), 100)}`))
    .map((r) => ({ ...arOf(r), underlying: String(r["underlying"]), source: String(r["source"]), side: String(r["side"]) }));
}

// ─── why a candidate was NOT released automatically (migration 0114) ───────
export type ReleaseHoldOutcome = "HELD_BELOW_THRESHOLD" | "HELD_RESEARCH" | "HELD_FIXTURE_DATA" | "HELD_INVALID_STOP" | "HELD_EXPIRED" | "HELD_SAFETY";
export interface ReleaseScreeningRow { candidateId: string; outcome: ReleaseHoldOutcome; strength: number | null; minStrength: number; ruleSource: AutoReleaseRuleSource; policyVersion: number | null; confidenceModel: string; reason: string; screenedAt: string }
const scOf = (r: Record<string, unknown>): ReleaseScreeningRow => ({ candidateId: String(r["candidate_id"]), outcome: String(r["outcome"]) as ReleaseHoldOutcome, strength: r["strength"] === null || r["strength"] === undefined ? null : Number(r["strength"]), minStrength: Number(r["min_strength"]),
  ruleSource: r["rule_source"] === "PLATFORM_DEFAULT" ? "PLATFORM_DEFAULT" : "OWNER_POLICY", policyVersion: r["policy_version"] === null || r["policy_version"] === undefined ? null : Number(r["policy_version"]), confidenceModel: String(r["confidence_model"]), reason: String(r["reason"]), screenedAt: iso(r["created_at"]) });
/** Records that a candidate was held back at the gate, once per distinct (outcome, score, threshold, rule): a candidate held every tick for the same reason adds no row. */
export async function recordReleaseScreening(db: Dbx, o: Omit<ReleaseScreeningRow, "screenedAt">): Promise<void> {
  await db.execute(sql`insert into candidate_release_screenings (candidate_id, outcome, strength, min_strength, rule_source, policy_version, confidence_model, reason) values (${o.candidateId}::uuid, ${o.outcome}, ${o.strength}, ${o.minStrength}, ${o.ruleSource}, ${o.policyVersion}, ${o.confidenceModel}, ${o.reason.slice(0, 300)}) on conflict do nothing`);
}
/** The NEWEST screening of each candidate asked for (candidates never held back are absent). */
export async function latestReleaseScreenings(db: Dbx, candidateIds: readonly string[]): Promise<Map<string, ReleaseScreeningRow>> {
  if (candidateIds.length === 0) return new Map();
  const r = rowsOf(await db.execute(sql`select distinct on (candidate_id) * from candidate_release_screenings where candidate_id = any(${`{${candidateIds.join(",")}}`}::uuid[]) order by candidate_id, created_at desc, id`)).map(scOf);
  return new Map(r.map((x) => [x.candidateId, x] as const));
}

// ─── a trader's own auto-execution rule (PAPER only) ───────────────────────
export interface AutoExecutionRuleRow { id: string; version: number; enabled: boolean; minStrength: number; maxTradesPerDay: number; mode: "PAPER"; createdAt: string }
const exOf = (r: Record<string, unknown>): AutoExecutionRuleRow => ({ id: String(r["id"]), version: Number(r["version"]), enabled: r["enabled"] === true, minStrength: Number(r["min_strength"]), maxTradesPerDay: Number(r["max_trades_per_day"]), mode: "PAPER", createdAt: iso(r["created_at"]) });
export async function latestAutoExecutionRule(db: Pick<Db, "transaction">, userId: string): Promise<AutoExecutionRuleRow | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await (tx as unknown as Dbx).execute(sql`select * from trader_auto_execution_rules where user_id = ${userId}::uuid order by version desc limit 1`))[0]; return r ? exOf(r) : null; });
}
export async function setAutoExecutionRule(db: Pick<Db, "transaction">, userId: string, o: { enabled: boolean; minStrength: number; maxTradesPerDay: number; expectedLatest: number }): Promise<AutoExecutionRuleRow> {
  if (!Number.isInteger(o.minStrength) || o.minStrength < 1 || o.minStrength > 100 || !Number.isInteger(o.maxTradesPerDay) || o.maxTradesPerDay < 1 || o.maxTradesPerDay > 20) throw new AutoRuleError("VALIDATION", "minimum strength 1-100 and at most 1-20 trades a day");
  return withUser(db, userId, async (tx) => {
    const x = tx as unknown as Dbx;
    await x.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"trader_auto_execution_rules:" + userId}, 0))`);
    const cur = Number((rowsOf(await x.execute(sql`select coalesce(max(version), 0) as v from trader_auto_execution_rules where user_id = ${userId}::uuid`))[0] as { v: unknown }).v);
    if (cur !== o.expectedLatest) throw new AutoRuleError("CONCURRENT_CHANGE", `your rule is at version ${cur}, not ${o.expectedLatest}: read it again`);
    const row = rowsOf(await x.execute(sql`insert into trader_auto_execution_rules (user_id, version, enabled, min_strength, max_trades_per_day) values (${userId}::uuid, ${cur + 1}, ${o.enabled}, ${o.minStrength}, ${o.maxTradesPerDay}) returning *`))[0] as Record<string, unknown>;
    await x.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), 'auto_execution_rule.set', 'trader_auto_execution_rule', ${row["id"] as string}::uuid, 'user', ${userId},
      ${JSON.stringify({ version: cur + 1, enabled: o.enabled, minStrength: o.minStrength, maxTradesPerDay: o.maxTradesPerDay, mode: "PAPER" })}::jsonb)`);
    return exOf(row);
  });
}
/** The approval reason that marks an automatic approval under a trader's rule (and the prefix the daily count reads). */
export const AUTO_RULE_REASON_PREFIX = "AUTO_RULE v";
export async function autoApprovalsSince(db: Pick<Db, "transaction">, userId: string, since: Date): Promise<number> {
  return withUser(db, userId, async (tx) => Number((rowsOf(await (tx as unknown as Dbx).execute(sql`select count(*) as n from decision_approvals where user_id = ${userId}::uuid and action = 'APPROVE' and reason like ${AUTO_RULE_REASON_PREFIX + "%"} and created_at >= ${since.toISOString()}::timestamptz`))[0] as { n: unknown }).n));
}
