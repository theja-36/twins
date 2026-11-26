import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

/**
 * Trader management and distribution (migration 0071, decisions D27 and D28). Every write goes through a definer door or row-level security bound to the acting user:
 *   setTraderPolicy        an ACTIVE ADMINISTRATOR (bound to the transaction) writes the next policy version for a TRADER; the door refuses anything else and writes an audit event.
 *   listTraderPolicies     what an administrator reads: the latest policy of every trader (the read policy admits an active administrator).
 *   getOwnTraderPolicy     what a trader reads about themself.
 *   distributionPolicies   the worker's view: every active trader with their latest policy (a definer function returning ids and policy fields only).
 *   recordDistribution     the worker records one decision per (candidate, trader) INSIDE the trader's own bound transaction; a repeat is ignored.
 *   listDistributions      a trader's own rows, or an administrator's view of all.
 */
type Tx = Parameters<Parameters<typeof withUser>[2]>[0];
type Row = Record<string, unknown>;
const rows = (r: unknown): Row[] => ((r as { rows?: Row[] }).rows ?? []);
const t = (tx: Tx) => tx as unknown as Pick<Db, "execute">;
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const arr = (v: unknown): string[] | null => (Array.isArray(v) ? (v as string[]) : null);

export interface TraderPolicyInput { signalsEnabled: boolean; sources: string[] | null; underlyings: string[] | null; maxRiskPct: string | null; maxDailyLoss: string | null; maxLots: number | null; paperAllowed: boolean; note: string; /** D39 (migration 0074): ceiling on the trader's own declared capital; null = none. */ maxCapital?: string | null }
export interface StoredTraderPolicy { userId: string; version: number; signalsEnabled: boolean; sources: string[] | null; underlyings: string[] | null; maxRiskPct: number | null; maxDailyLoss: number | null; maxLots: number | null; paperAllowed: boolean; note: string; createdBy: string; createdAt: string; maxCapital: number | null }
export interface DistributionPolicyRow { userId: string; version: number | null; signalsEnabled: boolean | null; sources: string[] | null; underlyings: string[] | null; maxRiskPct: number | null; maxDailyLoss: number | null; maxLots: number | null; paperAllowed: boolean | null; maxCapital: number | null }
export interface StoredDistribution { id: string; candidateId: string; userId: string; outcome: "DISTRIBUTED" | "WITHHELD"; reason: string; policyVersion: number | null; createdAt: string }

const policyOf = (r: Row): StoredTraderPolicy => ({ userId: r["user_id"] as string, version: Number(r["version"]), signalsEnabled: r["signals_enabled"] === true, sources: arr(r["allowed_sources"]), underlyings: arr(r["allowed_underlyings"]), maxRiskPct: num(r["max_risk_pct"]), maxDailyLoss: num(r["max_daily_loss"]), maxLots: num(r["max_lots"]), paperAllowed: r["paper_allowed"] === true, note: r["note"] as string, createdBy: r["created_by"] as string, createdAt: new Date(r["created_at"] as string).toISOString(), maxCapital: num(r["max_capital"]) });
const distOf = (r: Row): StoredDistribution => ({ id: r["id"] as string, candidateId: r["candidate_id"] as string, userId: r["user_id"] as string, outcome: r["outcome"] as StoredDistribution["outcome"], reason: r["reason"] as string, policyVersion: num(r["policy_version"]), createdAt: new Date(r["created_at"] as string).toISOString() });
const textArray = (v: string[] | null) => (v === null ? sql`null::text[]` : sql`${`{${v.map((s) => `"${s.replace(/["\\]/g, "")}"`).join(",")}}`}::text[]`);

/** Returns the new version, or null when the door refused (not an active administrator, the target is not a trader, or the actor is the target). */
export async function setTraderPolicy(db: Pick<Db, "transaction">, actorId: string, targetId: string, p: TraderPolicyInput): Promise<number | null> {
  return withUser(db, actorId, async (tx) => {
    const r = rows(await t(tx).execute(sql`select twins_set_trader_policy(${actorId}::uuid, ${targetId}::uuid, ${p.signalsEnabled}, ${textArray(p.sources)}, ${textArray(p.underlyings)}, ${p.maxRiskPct}::numeric, ${p.maxDailyLoss}::numeric, ${p.maxLots}::integer, ${p.paperAllowed}, ${p.note}, ${p.maxCapital ?? null}::numeric) as v`))[0];
    return r && r["v"] !== null && r["v"] !== undefined ? Number(r["v"]) : null;
  });
}
export async function listTraderPolicies(db: Pick<Db, "transaction">, adminId: string): Promise<StoredTraderPolicy[]> {
  return withUser(db, adminId, async (tx) => rows(await t(tx).execute(sql`select distinct on (user_id) * from trader_policies order by user_id, version desc`)).map(policyOf));
}
export async function getTraderPolicyHistory(db: Pick<Db, "transaction">, viewerId: string, targetId: string, limit = 20): Promise<StoredTraderPolicy[]> {
  return withUser(db, viewerId, async (tx) => rows(await t(tx).execute(sql`select * from trader_policies where user_id = ${targetId}::uuid order by version desc limit ${Math.min(Math.max(limit, 1), 100)}`)).map(policyOf));
}
export async function getOwnTraderPolicy(db: Pick<Db, "transaction">, userId: string): Promise<StoredTraderPolicy | null> {
  return (await getTraderPolicyHistory(db, userId, userId, 1))[0] ?? null;
}
export async function distributionPolicies(db: Pick<Db, "execute">): Promise<DistributionPolicyRow[]> {
  return rows(await db.execute(sql`select * from twins_distribution_policies()`)).map((r) => ({ userId: r["d_user_id"] as string, version: num(r["d_version"]), signalsEnabled: (r["d_signals"] as boolean | null) ?? null, sources: arr(r["d_sources"]), underlyings: arr(r["d_underlyings"]), maxRiskPct: num(r["d_max_risk_pct"]), maxDailyLoss: num(r["d_max_daily_loss"]), maxLots: num(r["d_max_lots"]), paperAllowed: (r["d_paper"] as boolean | null) ?? null, maxCapital: num(r["d_max_capital"]) }));
}
/** Records the decision once; returns false when it was already recorded (the first decision for a candidate and trader stands). */
export async function recordDistribution(db: Pick<Db, "transaction">, userId: string, d: { candidateId: string; outcome: "DISTRIBUTED" | "WITHHELD"; reason: string; policyVersion: number | null }): Promise<boolean> {
  return withUser(db, userId, async (tx) => rows(await t(tx).execute(sql`insert into distribution_events (candidate_id, user_id, outcome, reason, policy_version) values (${d.candidateId}::uuid, ${userId}::uuid, ${d.outcome}, ${d.reason}, ${d.policyVersion}) on conflict (candidate_id, user_id) do nothing returning id`)).length === 1);
}
/** The viewer's own rows (a trader), or every row (an active administrator: the read policy decides). */
export async function listDistributions(db: Pick<Db, "transaction">, viewerId: string, o: { limit: number; userId?: string; outcome?: "DISTRIBUTED" | "WITHHELD" }): Promise<StoredDistribution[]> {
  const lim = Math.min(Math.max(o.limit, 1), 200);
  return withUser(db, viewerId, async (tx) => rows(await t(tx).execute(sql`select * from distribution_events where (${o.userId ?? null}::uuid is null or user_id = ${o.userId ?? null}::uuid) and (${o.outcome ?? null}::text is null or outcome = ${o.outcome ?? null}::text) order by created_at desc, id limit ${lim}`)).map(distOf));
}

/** One opportunity the administrator's distribution sent to this trader, with the trader's own latest decision on it (if the engine has decided it yet). Read inside the trader's own bound transaction. */
export interface TraderSignal {
  candidateId: string; distributedAt: string; source: string; underlying: string; exchange: string; side: string; setup: string | null; strike: number | null; optionType: string | null; expiry: string | null;
  entryLow: number | null; entryHigh: number | null; stopLoss: number | null; targets: number[]; state: string; expiresAt: string; dataSource: string;
  decision: { id: string; workflowState: string; outcome: string; validUntil: string } | null;
}
/** D33: a candidate is a TRADER's to read when it was DISTRIBUTED to them, or when one of their own decisions names it (decisions made before distribution existed). Bound to the trader (row-level security) and named explicitly. */
export async function candidateVisibleToTrader(db: Pick<Db, "transaction">, userId: string, candidateId: string): Promise<boolean> {
  return withUser(db, userId, async (tx) => rows(await t(tx).execute(sql`select (exists (select 1 from distribution_events where user_id = ${userId}::uuid and candidate_id = ${candidateId}::uuid and outcome = 'DISTRIBUTED')
    or exists (select 1 from user_decisions where user_id = ${userId}::uuid and candidate_id = ${candidateId}::uuid)) as v`))[0]?.["v"] === true);
}
export async function listTraderSignals(db: Pick<Db, "transaction">, userId: string, limit: number): Promise<TraderSignal[]> {
  const lim = Math.min(Math.max(limit, 1), 200);
  return withUser(db, userId, async (tx) => rows(await t(tx).execute(sql`
    select d.candidate_id, d.created_at as distributed_at, c.source, c.underlying, c.exchange, c.side, c.setup, c.strike, c.option_type, c.expiry, c.entry_low, c.entry_high, c.stop_loss, c.targets, c.state, c.expires_at, c.data_source,
           u.id as decision_id, u.workflow_state, u.outcome, u.valid_until
    from distribution_events d join opportunity_candidates c on c.id = d.candidate_id
    left join lateral (select x.id, x.workflow_state, x.outcome, x.valid_until from user_decisions x where x.user_id = d.user_id and x.candidate_id = d.candidate_id order by x.created_at desc, x.id limit 1) u on true
    where d.user_id = ${userId}::uuid and d.outcome = 'DISTRIBUTED' order by d.created_at desc, d.id limit ${lim}`)).map((r) => ({
      candidateId: r["candidate_id"] as string, distributedAt: new Date(r["distributed_at"] as string).toISOString(), source: r["source"] as string, underlying: r["underlying"] as string, exchange: r["exchange"] as string,
      side: r["side"] as string, setup: (r["setup"] as string | null) ?? null, strike: num(r["strike"]), optionType: (r["option_type"] as string | null) ?? null, expiry: r["expiry"] ? String(r["expiry"]).slice(0, 10) : null,
      entryLow: num(r["entry_low"]), entryHigh: num(r["entry_high"]), stopLoss: num(r["stop_loss"]), targets: Array.isArray(r["targets"]) ? (r["targets"] as unknown[]).map(Number) : [], state: r["state"] as string,
      expiresAt: new Date(r["expires_at"] as string).toISOString(), dataSource: r["data_source"] as string,
      decision: r["decision_id"] ? { id: r["decision_id"] as string, workflowState: r["workflow_state"] as string, outcome: r["outcome"] as string, validUntil: new Date(r["valid_until"] as string).toISOString() } : null,
    })));
}

/** D29 trader groups (migration 0072): created and changed only through audited doors that require an ACTIVE ADMIN bound to the transaction. */
export interface StoredTraderGroup { id: string; name: string; description: string | null; createdBy: string; createdAt: string; members: string[] }
export async function createTraderGroup(db: Pick<Db, "transaction">, actorId: string, name: string, description: string | null): Promise<string | null> {
  return withUser(db, actorId, async (tx) => (rows(await t(tx).execute(sql`select twins_trader_group_create(${actorId}::uuid, ${name}, ${description}) as id`))[0]?.["id"] as string | null) ?? null);
}
export async function setTraderGroupMember(db: Pick<Db, "transaction">, actorId: string, groupId: string, userId: string, add: boolean): Promise<boolean> {
  return withUser(db, actorId, async (tx) => rows(await t(tx).execute(sql`select twins_trader_group_member(${actorId}::uuid, ${groupId}::uuid, ${userId}::uuid, ${add}) as ok`))[0]?.["ok"] === true);
}
export async function listTraderGroups(db: Pick<Db, "transaction">, adminId: string): Promise<StoredTraderGroup[]> {
  return withUser(db, adminId, async (tx) => rows(await t(tx).execute(sql`select g.id, g.name, g.description, g.created_by, g.created_at, coalesce(array_agg(m.user_id order by m.added_at) filter (where m.user_id is not null), '{}') as members
    from trader_groups g left join trader_group_members m on m.group_id = g.id group by g.id order by g.name`)).map((r) => ({ id: r["id"] as string, name: r["name"] as string, description: (r["description"] as string | null) ?? null, createdBy: r["created_by"] as string, createdAt: new Date(r["created_at"] as string).toISOString(), members: (r["members"] as string[]) ?? [] })));
}
/** Applies ONE policy to every current member of a group: each member gets their own next policy version through the trader-policy door, all in one transaction (all or nothing). */
export async function setGroupPolicy(db: Pick<Db, "transaction">, actorId: string, groupId: string, p: TraderPolicyInput): Promise<{ applied: Array<{ userId: string; version: number }> } | null> {
  return withUser(db, actorId, async (tx) => {
    const members = rows(await t(tx).execute(sql`select user_id from trader_group_members where group_id = ${groupId}::uuid order by user_id`)).map((r) => r["user_id"] as string);
    const applied: Array<{ userId: string; version: number }> = [];
    for (const m of members) {
      const v = rows(await t(tx).execute(sql`select twins_set_trader_policy(${actorId}::uuid, ${m}::uuid, ${p.signalsEnabled}, ${textArray(p.sources)}, ${textArray(p.underlyings)}, ${p.maxRiskPct}::numeric, ${p.maxDailyLoss}::numeric, ${p.maxLots}::integer, ${p.paperAllowed}, ${p.note}, ${p.maxCapital ?? null}::numeric) as v`))[0]?.["v"];
      if (v === null || v === undefined) throw new Error("trader policy door refused a group member"); // the whole group is rolled back
      applied.push({ userId: m, version: Number(v) });
    }
    return { applied };
  });
}

/**
 * Invitations (migration 0072, reworked by 0074: D34/D35). One table for both roles. Only the SHA-256 of the one-time invitation CODE is stored; the code is returned once, to the administrator who
 * made it. A TRADER invitation carries the invitee's Trader ID; an ADMIN invitation is made, seen, regenerated and revoked only by a SUPER_ADMIN (the doors decide). Statuses:
 *   OPEN       usable;  EXPIRED  past its time, never used;  REVOKED  withdrawn by an administrator (or replaced by a regenerated one: replacedBy);  ACCEPTED  spent by the account it created;
 *   LOCKED     still open in time but closed after 10 wrong details or codes (the person needs a regenerated code).
 */
export type InvitationStatus = "OPEN" | "ACCEPTED" | "REVOKED" | "EXPIRED" | "LOCKED";
export interface StoredInvitation { id: string; email: string; displayName: string | null; role: "TRADER" | "ADMIN"; traderId: string | null; createdBy: string; createdAt: string; expiresAt: string; acceptedAt: string | null; acceptedUserId: string | null; revokedAt: string | null; replacedBy: string | null; emailSentAt: string | null; failedAttempts: number; status: InvitationStatus }
export const INVITATION_LOCK_ATTEMPTS = 10;
const issued = (r: Row | undefined): { id: string; traderId: string | null } | null => (r && r["i_id"] ? { id: r["i_id"] as string, traderId: (r["i_trader_code"] as string | null) ?? null } : null);
export async function issueInvitation(db: Pick<Db, "transaction">, actorId: string, o: { email: string; displayName: string | null; role: "TRADER" | "ADMIN"; codeHash: string; expiresAt: Date }): Promise<{ id: string; traderId: string | null } | null> {
  return withUser(db, actorId, async (tx) => issued(rows(await t(tx).execute(sql`select * from twins_invitation_issue(${actorId}::uuid, ${o.email}, ${o.displayName}, ${o.role}, ${o.codeHash}, ${o.expiresAt.toISOString()}::timestamptz)`))[0]));
}
export async function regenerateInvitation(db: Pick<Db, "transaction">, actorId: string, id: string, o: { codeHash: string; expiresAt: Date }): Promise<{ id: string; traderId: string | null } | null> {
  return withUser(db, actorId, async (tx) => issued(rows(await t(tx).execute(sql`select * from twins_invitation_regenerate(${actorId}::uuid, ${id}::uuid, ${o.codeHash}, ${o.expiresAt.toISOString()}::timestamptz)`))[0]));
}
export async function markInvitationSent(db: Pick<Db, "transaction">, actorId: string, id: string): Promise<boolean> {
  return withUser(db, actorId, async (tx) => rows(await t(tx).execute(sql`select twins_invitation_mark_sent(${actorId}::uuid, ${id}::uuid) as ok`))[0]?.["ok"] === true);
}
export async function revokeInvitation(db: Pick<Db, "transaction">, actorId: string, id: string): Promise<boolean> {
  return withUser(db, actorId, async (tx) => rows(await t(tx).execute(sql`select twins_invitation_revoke(${actorId}::uuid, ${id}::uuid) as ok`))[0]?.["ok"] === true);
}
export async function listInvitations(db: Pick<Db, "transaction">, actorId: string, now: Date = new Date()): Promise<StoredInvitation[]> {
  const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);
  return withUser(db, actorId, async (tx) => rows(await t(tx).execute(sql`select * from twins_invitation_list(${actorId}::uuid)`)).map((r) => {
    const acceptedAt = iso(r["i_accepted_at"]), revokedAt = iso(r["i_revoked_at"]), expiresAt = iso(r["i_expires_at"]) as string, failedAttempts = Number(r["i_failed_attempts"] ?? 0);
    const status: InvitationStatus = acceptedAt ? "ACCEPTED" : revokedAt ? "REVOKED" : Date.parse(expiresAt) <= now.getTime() ? "EXPIRED" : failedAttempts >= INVITATION_LOCK_ATTEMPTS ? "LOCKED" : "OPEN";
    return { id: r["i_id"] as string, email: r["i_email"] as string, displayName: (r["i_name"] as string | null) ?? null, role: r["i_role"] === "ADMIN" ? "ADMIN" : "TRADER", traderId: (r["i_trader_code"] as string | null) ?? null,
      createdBy: r["i_created_by"] as string, createdAt: iso(r["i_created_at"]) as string, expiresAt, acceptedAt, acceptedUserId: (r["i_accepted_user_id"] as string | null) ?? null, revokedAt,
      replacedBy: (r["i_replaced_by"] as string | null) ?? null, emailSentAt: iso(r["i_email_sent_at"]), failedAttempts, status };
  }));
}

/**
 * D41-D46 account requests and Access Codes (migration 0075). Every call is bound to the acting administrator; the doors decide: a TRADER request only by the administrator it names, an ADMIN
 * request only by the platform owner, an Access Code only by the trader's own administrator (or the platform owner). Codes arrive here already hashed; no code or hash is ever returned.
 */
export interface StoredAccountRequest { id: string; kind: "TRADER" | "ADMIN"; status: "PENDING_VERIFICATION" | "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "EXPIRED"; email: string; displayName: string; createdAt: string; decidedAt: string | null; decidedBy: string | null; reason: string | null; userId: string | null; approvedVia: string | null }
export async function listAccountRequests(db: Pick<Db, "transaction">, actorId: string): Promise<StoredAccountRequest[]> {
  const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);
  return withUser(db, actorId, async (tx) => rows(await t(tx).execute(sql`select * from twins_request_list(${actorId}::uuid)`)).map((r) => ({
    id: r["q_id"] as string, kind: r["q_kind"] === "ADMIN" ? "ADMIN" : "TRADER", status: r["q_status"] as StoredAccountRequest["status"], email: r["q_email"] as string, displayName: r["q_name"] as string,
    createdAt: iso(r["q_created_at"]) as string, decidedAt: iso(r["q_decided_at"]), decidedBy: (r["q_decided_by"] as string | null) ?? null, reason: (r["q_reason"] as string | null) ?? null, userId: (r["q_user_id"] as string | null) ?? null, approvedVia: (r["q_via"] as string | null) ?? null })));
}
export type DecisionStatus = "APPROVED" | "REJECTED" | "NOT_FOUND" | "NOT_PENDING" | "DUPLICATE" | "INVALID";
const status = (v: unknown): DecisionStatus => (["APPROVED", "REJECTED", "NOT_FOUND", "NOT_PENDING", "DUPLICATE"].includes(String(v)) ? (v as DecisionStatus) : "INVALID");
export async function decideTraderRequest(db: Pick<Db, "transaction">, actorId: string, requestId: string, o: { approve: boolean; reason: string | null; newUserId: string; accessHash: string | null }): Promise<{ status: DecisionStatus; userId: string | null; traderId: string | null; email: string | null; name: string | null }> {
  return withUser(db, actorId, async (tx) => { const r = rows(await t(tx).execute(sql`select * from twins_trader_request_decide(${actorId}::uuid, ${requestId}::uuid, ${o.approve}, ${o.reason}, ${o.newUserId}::uuid, ${o.accessHash})`))[0];
    return { status: status(r?.["r_status"]), userId: (r?.["r_user"] as string | null) ?? null, traderId: (r?.["r_trader_code"] as string | null) ?? null, email: (r?.["r_email"] as string | null) ?? null, name: (r?.["r_name"] as string | null) ?? null }; });
}
export async function decideAdminRequest(db: Pick<Db, "transaction">, actorId: string, requestId: string, o: { approve: boolean; reason: string | null; newUserId: string }): Promise<{ status: DecisionStatus; userId: string | null; adminId: string | null; email: string | null; name: string | null }> {
  return withUser(db, actorId, async (tx) => { const r = rows(await t(tx).execute(sql`select * from twins_admin_request_decide(${actorId}::uuid, ${requestId}::uuid, ${o.approve}, ${o.reason}, ${o.newUserId}::uuid)`))[0];
    return { status: status(r?.["r_status"]), userId: (r?.["r_user"] as string | null) ?? null, adminId: (r?.["r_admin_code"] as string | null) ?? null, email: (r?.["r_email"] as string | null) ?? null, name: (r?.["r_name"] as string | null) ?? null }; });
}
/** D52 (0085): `expiresAt` null = no expiry; otherwise one hour to 366 days ahead (the door answers INVALID outside that). */
export async function rotateAccessCode(db: Pick<Db, "transaction">, actorId: string, traderUserId: string, accessHash: string, expiresAt: Date | null = null): Promise<{ status: "ISSUED" | "NOT_FOUND" | "SUSPENDED" | "INVALID"; traderId: string | null; adminId: string | null; email: string | null; name: string | null }> {
  return withUser(db, actorId, async (tx) => { const r = rows(await t(tx).execute(sql`select * from twins_access_code_rotate(${actorId}::uuid, ${traderUserId}::uuid, ${accessHash}, ${expiresAt ? expiresAt.toISOString() : null}::timestamptz)`))[0], s = r?.["r_status"];
    return { status: s === "ISSUED" || s === "SUSPENDED" || s === "INVALID" ? s : "NOT_FOUND", traderId: (r?.["r_trader_code"] as string | null) ?? null, adminId: (r?.["r_admin_code"] as string | null) ?? null, email: (r?.["r_email"] as string | null) ?? null, name: (r?.["r_name"] as string | null) || null }; });
}
/** Does this administrator manage this trader (its own administrator, or the platform owner)? */
export async function managesTrader(db: Pick<Db, "transaction">, actorId: string, traderUserId: string): Promise<boolean> {
  return withUser(db, actorId, async (tx) => rows(await t(tx).execute(sql`select twins_manages_trader(${actorId}::uuid, ${traderUserId}::uuid) as ok`))[0]?.["ok"] === true);
}

/**
 * D51 (migration 0085): an administrator creates a trader directly, revokes an Access Code, corrects a trader's name and reads the activity of their own traders. Every call is bound to the acting
 * administrator; the doors decide. The Access Code arrives here already hashed; neither the code nor the hash is ever returned.
 */
export type CreateTraderStatus = "CREATED" | "NOT_FOUND" | "DUPLICATE" | "INVALID";
/** Creates the trader and, when given, their first policy, in ONE transaction: if the policy door refuses, nothing is created. */
export async function adminCreateTrader(db: Pick<Db, "transaction">, actorId: string, o: { requestId: string; newUserId: string; email: string; name: string; accessHash: string; policy: TraderPolicyInput | null; expiresAt?: Date | null }): Promise<{ status: CreateTraderStatus; userId: string | null; traderId: string | null; adminId: string | null; policyVersion: number | null }> {
  return withUser(db, actorId, async (tx) => {
    const r = rows(await t(tx).execute(sql`select * from twins_admin_create_trader(${actorId}::uuid, ${o.requestId}::uuid, ${o.newUserId}::uuid, ${o.email}, ${o.name}, ${o.accessHash}, ${o.expiresAt ? o.expiresAt.toISOString() : null}::timestamptz)`))[0], s = String(r?.["r_status"] ?? "");
    if (s !== "CREATED") return { status: s === "DUPLICATE" || s === "NOT_FOUND" ? s : "INVALID", userId: null, traderId: null, adminId: null, policyVersion: null };
    const userId = r?.["r_user"] as string;
    let policyVersion: number | null = null;
    if (o.policy) {
      const p = o.policy, v = rows(await t(tx).execute(sql`select twins_set_trader_policy(${actorId}::uuid, ${userId}::uuid, ${p.signalsEnabled}, ${textArray(p.sources)}, ${textArray(p.underlyings)}, ${p.maxRiskPct}::numeric, ${p.maxDailyLoss}::numeric, ${p.maxLots}::integer, ${p.paperAllowed}, ${p.note}, ${p.maxCapital ?? null}::numeric) as v`))[0]?.["v"];
      if (v === null || v === undefined) throw new Error("trader policy refused: the new trader was not created"); // rolls the whole transaction back
      policyVersion = Number(v);
    }
    return { status: "CREATED", userId, traderId: (r?.["r_trader_code"] as string | null) ?? null, adminId: (r?.["r_admin_code"] as string | null) ?? null, policyVersion };
  });
}
export async function revokeAccessCode(db: Pick<Db, "transaction">, actorId: string, traderUserId: string, reason: string): Promise<{ status: "REVOKED" | "NOT_FOUND" | "NO_CODE" | "INVALID"; sessionsRevoked: number }> {
  return withUser(db, actorId, async (tx) => { const r = rows(await t(tx).execute(sql`select * from twins_access_code_revoke(${actorId}::uuid, ${traderUserId}::uuid, ${reason})`))[0], s = String(r?.["r_status"] ?? "");
    return { status: s === "REVOKED" || s === "NO_CODE" || s === "INVALID" ? s : "NOT_FOUND", sessionsRevoked: Number(r?.["r_sessions"] ?? 0) }; });
}
export async function renameTrader(db: Pick<Db, "transaction">, actorId: string, traderUserId: string, name: string): Promise<"UPDATED" | "UNCHANGED" | "NOT_FOUND" | "INVALID"> {
  return withUser(db, actorId, async (tx) => { const s = String(rows(await t(tx).execute(sql`select twins_trader_rename(${actorId}::uuid, ${traderUserId}::uuid, ${name}) as s`))[0]?.["s"] ?? "");
    return s === "UPDATED" || s === "UNCHANGED" || s === "INVALID" ? s : "NOT_FOUND"; });
}
export interface TraderActivityRow { at: string; type: string; actor: "YOU" | "TRADER" | "ADMIN" | "SYSTEM"; facts: Record<string, string | number | boolean>; traderUserId?: string | null; name?: string | null }
const actorOf = (v: unknown): TraderActivityRow["actor"] => (v === "YOU" || v === "TRADER" || v === "ADMIN" ? v : "SYSTEM");
const factsOf = (v: unknown): TraderActivityRow["facts"] => (v && typeof v === "object" && !Array.isArray(v) ? (v as TraderActivityRow["facts"]) : {});
export async function traderActivity(db: Pick<Db, "transaction">, actorId: string, traderUserId: string, limit: number): Promise<TraderActivityRow[]> {
  return withUser(db, actorId, async (tx) => rows(await t(tx).execute(sql`select * from twins_trader_activity(${actorId}::uuid, ${traderUserId}::uuid, ${limit}::integer)`)).map((r) => ({
    at: new Date(r["a_at"] as string).toISOString(), type: String(r["a_type"]), actor: actorOf(r["a_actor"]), facts: factsOf(r["a_facts"]) })));
}
export async function recentTraderActivity(db: Pick<Db, "transaction">, actorId: string, limit: number): Promise<TraderActivityRow[]> {
  return withUser(db, actorId, async (tx) => rows(await t(tx).execute(sql`select * from twins_trader_activity_recent(${actorId}::uuid, ${limit}::integer)`)).map((r) => ({
    at: new Date(r["a_at"] as string).toISOString(), type: String(r["a_type"]), actor: actorOf(r["a_actor"]), facts: factsOf(r["a_facts"]), traderUserId: (r["a_trader"] as string | null) ?? null, name: (r["a_name"] as string | null) ?? null })));
}

/** D52 (0085): when each of the administrator's traders' current Access Code expires (only codes that have an expiry). */
export async function accessCodeExpiries(db: Pick<Db, "transaction">, actorId: string): Promise<Map<string, string>> {
  return withUser(db, actorId, async (tx) => new Map(rows(await t(tx).execute(sql`select * from twins_access_code_expiries(${actorId}::uuid)`)).map((r) => [String(r["e_user"]), new Date(r["e_expires_at"] as string).toISOString()] as const)));
}
/** D53 (0085): one of the administrator's own traders' paper accounts (with counts) and open paper positions, read-only. The accounts read is audited by the door ('trader.portfolio_viewed'). */
export interface TraderAccountSummary { id: string; name: string; tradingMode: string; isActive: boolean; openPositions: number; closedPositions: number; openOrders: number; lastActivityAt: string | null }
export interface TraderOpenPosition { accountId: string; symbol: string | null; exchange: string | null; quantity: string; averagePrice: string; openedAt: string }
export async function traderPortfolio(db: Pick<Db, "transaction">, actorId: string, traderUserId: string, limit = 100): Promise<{ accounts: TraderAccountSummary[]; openPositions: TraderOpenPosition[] }> {
  return withUser(db, actorId, async (tx) => {
    const accounts = rows(await t(tx).execute(sql`select * from twins_trader_accounts_summary(${actorId}::uuid, ${traderUserId}::uuid)`)).map((r) => ({ id: String(r["a_id"]), name: String(r["a_name"]), tradingMode: String(r["a_mode"]), isActive: r["a_active"] === true,
      openPositions: Number(r["a_open_positions"]), closedPositions: Number(r["a_closed_positions"]), openOrders: Number(r["a_open_orders"]), lastActivityAt: r["a_last_at"] ? new Date(r["a_last_at"] as string).toISOString() : null }));
    const openPositions = rows(await t(tx).execute(sql`select * from twins_trader_open_positions(${actorId}::uuid, ${traderUserId}::uuid, ${limit}::integer)`)).map((r) => ({ accountId: String(r["o_account"]), symbol: (r["o_symbol"] as string | null) ?? null, exchange: (r["o_exchange"] as string | null) ?? null,
      quantity: String(r["o_quantity"]), averagePrice: String(r["o_average_price"]), openedAt: new Date(r["o_opened_at"] as string).toISOString() }));
    return { accounts, openPositions };
  });
}
