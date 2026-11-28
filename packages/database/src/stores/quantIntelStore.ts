import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

/**
 * Persistence for the R5 QUANTITATIVE-INTELLIGENCE tables (migration 0067): signal histories and their replay outcomes, dated instrument and fee terms, historical option observations,
 * opportunity-to-strategy links and learning findings. Every call runs under `withUser`, so row-level security binds it to the authenticated (API) or named (worker) user.
 * PLATFORM rows (owner = nobody) are written with `platform: true`; the DATABASE decides whether that is allowed (only while the bound user is an active ADMIN), not this file.
 * Nothing here writes an order, a fill, a position, a decision or an approval.
 */
type X = Pick<Db, "execute">;
type Tx = Pick<Db, "transaction">;
const x = (tx: unknown): X => tx as X;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const ymd = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? new Date(v.getTime() - v.getTimezoneOffset() * 60_000).toISOString().slice(0, 10) : String(v).slice(0, 10));
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const txt = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const NIL = "00000000-0000-0000-0000-000000000000";
// DEFENCE IN DEPTH: every query below names its owner explicitly (the user's own rows, plus PLATFORM rows where the table has them) as well as relying on row-level security. A connection that
// bypasses row-level security (a superuser, a future misconfigured role) therefore still cannot read another user's rows through this file.

// ── signal histories ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface QuantSignalSetRow { id: string; name: string; sourceKind: "TELEGRAM_EXPORT" | "STRUCTURED"; sourceLabel: string; provenance: "REAL" | "FIXTURE" | "SIMULATED"; permissionNote: string; contentSha256: string; algorithmVersion: string; messageCount: number; stats: Record<string, unknown>; createdAt: string }
const ssOf = (r: Record<string, unknown>): QuantSignalSetRow => ({ id: r["id"] as string, name: r["name"] as string, sourceKind: r["source_kind"] as QuantSignalSetRow["sourceKind"], sourceLabel: r["source_label"] as string, provenance: r["provenance"] as QuantSignalSetRow["provenance"], permissionNote: r["permission_note"] as string, contentSha256: r["content_sha256"] as string, algorithmVersion: r["algorithm_version"] as string, messageCount: Number(r["message_count"]), stats: (r["stats"] ?? {}) as Record<string, unknown>, createdAt: iso(r["created_at"]) as string });
export interface QuantSignalInsert { name: string; sourceKind: string; sourceLabel: string; provenance: string; permissionNote: string; contentSha256: string; algorithmVersion: string; messageCount: number; stats: Record<string, unknown>; messages: Array<{ seq: number; sourceRef: string; messageAt: string; editedAt: string | null; rootRef: string | null; relation: string; state: string; confidence: number; record: unknown; rawText: string; textSha256: string }> }
/** Stores one signal history and every message of it in ONE transaction. The same content under the same reconstruction version is not stored twice: the existing set is returned. */
export async function insertQuantSignalSet(db: Tx, userId: string, s: QuantSignalInsert): Promise<{ status: "CREATED" | "EXISTS"; set: QuantSignalSetRow }> {
  return withUser(db, userId, async (tx) => {
    const ex = rowsOf(await x(tx).execute(sql`select * from quant_signal_sets where user_id = ${userId}::uuid and content_sha256 = ${s.contentSha256} and algorithm_version = ${s.algorithmVersion}`))[0];
    if (ex) return { status: "EXISTS" as const, set: ssOf(ex) };
    const r = rowsOf(await x(tx).execute(sql`insert into quant_signal_sets (user_id, name, source_kind, source_label, provenance, permission_note, content_sha256, algorithm_version, message_count, stats)
      values (${userId}::uuid, ${s.name}, ${s.sourceKind}, ${s.sourceLabel}, ${s.provenance}, ${s.permissionNote}, ${s.contentSha256}, ${s.algorithmVersion}, ${s.messageCount}, ${JSON.stringify(s.stats)}::jsonb) returning *`))[0] as Record<string, unknown>;
    for (let i = 0; i < s.messages.length; i += 500) { const c = s.messages.slice(i, i + 500);
      await x(tx).execute(sql`insert into quant_signals (set_id, user_id, seq, source_ref, message_at, edited_at, root_ref, relation, state, confidence, record, raw_text, text_sha256)
        select ${r["id"] as string}::uuid, ${userId}::uuid, (j->>'seq')::int, j->>'sourceRef', (j->>'messageAt')::timestamptz, (j->>'editedAt')::timestamptz, j->>'rootRef', j->>'relation', j->>'state', (j->>'confidence')::numeric, j->'record', j->>'rawText', j->>'textSha256'
        from jsonb_array_elements(${JSON.stringify(c)}::jsonb) as j`); }
    return { status: "CREATED" as const, set: ssOf(r) };
  });
}
export async function listQuantSignalSets(db: Tx, userId: string): Promise<QuantSignalSetRow[]> { return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from quant_signal_sets where user_id = ${userId}::uuid order by created_at desc, id limit 100`)).map(ssOf)); }
export async function getQuantSignalSet(db: Tx, userId: string, id: string): Promise<QuantSignalSetRow | null> { return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from quant_signal_sets where id = ${id}::uuid and user_id = ${userId}::uuid`))[0]; return r ? ssOf(r) : null; }); }
export async function countQuantSignalSets(db: Tx, userId: string): Promise<{ sets: number; messages: number }> { return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select count(*)::int as n, coalesce(sum(message_count), 0)::bigint as m from quant_signal_sets where user_id = ${userId}::uuid`))[0] as Record<string, unknown>; return { sets: Number(r["n"]), messages: Number(r["m"]) }; }); }
export interface QuantSignalRow { id: string; seq: number; sourceRef: string; messageAt: string; editedAt: string | null; rootRef: string | null; relation: string; state: string; confidence: number; record: Record<string, unknown>; rawText: string; textSha256: string }
const sgOf = (r: Record<string, unknown>): QuantSignalRow => ({ id: r["id"] as string, seq: Number(r["seq"]), sourceRef: r["source_ref"] as string, messageAt: iso(r["message_at"]) as string, editedAt: iso(r["edited_at"]), rootRef: (r["root_ref"] ?? null) as string | null, relation: r["relation"] as string, state: r["state"] as string, confidence: Number(r["confidence"]), record: (r["record"] ?? {}) as Record<string, unknown>, rawText: r["raw_text"] as string, textSha256: r["text_sha256"] as string });
export async function listQuantSignals(db: Tx, userId: string, setId: string, o: { afterSeq: number; limit: number; relation?: string | null; state?: string | null }): Promise<QuantSignalRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from quant_signals where set_id = ${setId}::uuid and user_id = ${userId}::uuid and seq > ${o.afterSeq} and (${o.relation ?? null}::text is null or relation = ${o.relation ?? null}) and (${o.state ?? null}::text is null or state = ${o.state ?? null}) order by seq limit ${o.limit}`)).map(sgOf));
}
// ---- hand reviews of signal messages (migration 0069, WS-6): append-only; the latest review of a message is the one in force ----
export interface QuantSignalReviewRow { id: string; setId: string; sourceRef: string; resolution: "LINK_TO_SIGNAL" | "NOT_A_SIGNAL"; linkToRef: string | null; reason: string; policyVersion: string; createdAt: string }
const rvOf = (r: Record<string, unknown>): QuantSignalReviewRow => ({ id: r["id"] as string, setId: r["set_id"] as string, sourceRef: r["source_ref"] as string, resolution: r["resolution"] as QuantSignalReviewRow["resolution"], linkToRef: (r["link_to_ref"] ?? null) as string | null, reason: r["reason"] as string, policyVersion: r["policy_version"] as string, createdAt: iso(r["created_at"]) as string });
export async function insertQuantSignalReview(db: Tx, userId: string, v: { setId: string; sourceRef: string; resolution: "LINK_TO_SIGNAL" | "NOT_A_SIGNAL"; linkToRef: string | null; reason: string; policyVersion: string }): Promise<QuantSignalReviewRow> {
  // the message and the link target are resolved INSIDE the named history in the same statement: a reference that is not a message of that history inserts nothing
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`insert into quant_signal_reviews (user_id, set_id, signal_id, link_signal_id, resolution, reason, policy_version)
      select ${userId}::uuid, m.set_id, m.id, t.id, ${v.resolution}, ${v.reason}, ${v.policyVersion} from quant_signals m left join quant_signals t on t.set_id = m.set_id and t.user_id = m.user_id and t.source_ref = ${v.linkToRef}
      where m.set_id = ${v.setId}::uuid and m.user_id = ${userId}::uuid and m.source_ref = ${v.sourceRef} and (${v.linkToRef}::text is null or t.id is not null) returning id, created_at`))[0];
    if (!r) throw new Error("the reviewed message or its link target is not in this history");
    return { id: r["id"] as string, setId: v.setId, sourceRef: v.sourceRef, resolution: v.resolution, linkToRef: v.linkToRef, reason: v.reason, policyVersion: v.policyVersion, createdAt: iso(r["created_at"]) as string };
  });
}
/** The review in force for each reviewed message of a set: the latest one recorded at or before `asOf` (null: now). */
export async function listQuantSignalReviews(db: Tx, userId: string, setId: string, asOf: Date | null = null): Promise<QuantSignalReviewRow[]> {
  const cut = asOf ? asOf.toISOString() : null;
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select distinct on (r.signal_id) r.id, r.set_id, m.source_ref, r.resolution, t.source_ref as link_to_ref, r.reason, r.policy_version, r.created_at
    from quant_signal_reviews r join quant_signals m on m.id = r.signal_id and m.set_id = r.set_id and m.user_id = r.user_id left join quant_signals t on t.id = r.link_signal_id and t.set_id = r.set_id and t.user_id = r.user_id
    where r.set_id = ${setId}::uuid and r.user_id = ${userId}::uuid and (${cut}::timestamptz is null or r.created_at <= ${cut}::timestamptz) and (r.link_signal_id is null or t.id is not null)
    order by r.signal_id, r.created_at desc, r.id desc`)).map(rvOf).sort((a, b) => a.sourceRef.localeCompare(b.sourceRef)));
}
/** Messages of a set by their reference (the reviewed message and a link target). */
export async function loadQuantSignalsByRef(db: Tx, userId: string, setId: string, refs: readonly string[]): Promise<QuantSignalRow[]> {
  if (refs.length === 0) return [];
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from quant_signals where set_id = ${setId}::uuid and user_id = ${userId}::uuid and source_ref in (select jsonb_array_elements_text(${JSON.stringify([...refs])}::jsonb)) order by seq`)).map(sgOf));
}
/** Every message reconstruction left NEEDS_REVIEW, oldest first (the review queue; follow-ups among them are what a hand link can attach). */
export async function listQuantSignalsNeedingReview(db: Tx, userId: string, setId: string, limit: number): Promise<QuantSignalRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from quant_signals where set_id = ${setId}::uuid and user_id = ${userId}::uuid and state = 'NEEDS_REVIEW' order by seq limit ${limit}`)).map(sgOf));
}
/** Every ORIGINAL signal of a set, oldest first: what a replay scores. */
export async function loadQuantOriginalSignals(db: Tx, userId: string, setId: string, limit: number): Promise<QuantSignalRow[]> { return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from quant_signals where set_id = ${setId}::uuid and user_id = ${userId}::uuid and relation = 'ORIGINAL' order by seq limit ${limit}`)).map(sgOf)); }
export interface QuantSignalOutcomeRow { signalId: string; sourceRef: string; outcome: string; reason: string | null; netPnl: string | null; evidence: Record<string, unknown> }
export async function listQuantSignalOutcomes(db: Tx, userId: string, runId: string, o: { limit: number; outcome?: string | null }): Promise<QuantSignalOutcomeRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select signal_id, source_ref, outcome, reason, net_pnl::text as p, evidence from quant_signal_outcomes where run_id = ${runId}::uuid and user_id = ${userId}::uuid and (${o.outcome ?? null}::text is null or outcome = ${o.outcome ?? null}) order by source_ref limit ${o.limit}`)).map((r) => ({ signalId: r["signal_id"] as string, sourceRef: r["source_ref"] as string, outcome: r["outcome"] as string, reason: (r["reason"] ?? null) as string | null, netPnl: txt(r["p"]), evidence: (r["evidence"] ?? {}) as Record<string, unknown> })));
}
/** Replay runs of one signal set (through the strategy versions that name it), newest first, with each run's stored outcome summary. */
export async function listQuantSignalSetRuns(db: Tx, userId: string, setId: string): Promise<Array<{ runId: string; status: string; strategyId: string; strategyName: string; strategyVersion: number; completedAt: string | null; summary: Record<string, unknown>; verdict: string | null }>> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select r.id, r.status, r.completed_at, r.summary, s.id as sid, s.name, v.version, (select q.verdict from quant_validation_reports q where q.run_id = r.id order by q.created_at desc limit 1) as verdict
    from quant_backtest_runs r join quant_backtest_configs c on c.id = r.config_id join quant_strategy_versions v on v.id = c.strategy_version_id join quant_strategies s on s.id = v.strategy_id
    where r.user_id = ${userId}::uuid and v.family = 'SIGNAL_REPLAY' and v.definition->>'signalSetId' = ${setId} order by r.queued_at desc, r.id limit 50`)).map((r) => ({ runId: r["id"] as string, status: r["status"] as string, strategyId: r["sid"] as string, strategyName: r["name"] as string, strategyVersion: Number(r["version"]), completedAt: iso(r["completed_at"]), summary: (r["summary"] ?? {}) as Record<string, unknown>, verdict: (r["verdict"] ?? null) as string | null })));
}

// ── dated instrument terms and fee schedules ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface QuantInstrumentRow { id: string; mine: boolean; visibility: "PRIVATE" | "PLATFORM"; instrument: string; kind: "INDEX" | "EQUITY" | "FUTURE" | "OPTION"; underlying: string | null; expiry: string | null; strike: string | null; optionType: "CE" | "PE" | null; lotSize: number; tickSize: string; segment: string; effectiveFrom: string; effectiveTo: string | null; source: string; createdAt: string }
const inOf = (r: Record<string, unknown>, userId: string): QuantInstrumentRow => ({ id: r["id"] as string, mine: r["user_id"] === userId, visibility: r["user_id"] === null ? "PLATFORM" : "PRIVATE", instrument: r["instrument"] as string, kind: r["kind"] as QuantInstrumentRow["kind"], underlying: (r["underlying"] ?? null) as string | null, expiry: ymd(r["expiry"]), strike: txt(r["strike_t"] ?? r["strike"]), optionType: (r["option_type"] ?? null) as QuantInstrumentRow["optionType"], lotSize: Number(r["lot_size"]), tickSize: String(r["tick_t"] ?? r["tick_size"]), segment: r["segment"] as string, effectiveFrom: ymd(r["effective_from"]) as string, effectiveTo: ymd(r["effective_to"]), source: r["source"] as string, createdAt: iso(r["created_at"]) as string });
const IN_COLS = sql`id, user_id, instrument, kind, underlying, expiry::text as expiry, strike::text as strike_t, option_type, lot_size, tick_size::text as tick_t, segment, effective_from::text as effective_from, effective_to::text as effective_to, source, created_at`;
export interface QuantInstrumentInsert { instrument: string; kind: string; underlying: string | null; expiry: string | null; strike: string | null; optionType: string | null; lotSize: number; tickSize: string; segment: string; effectiveFrom: string; effectiveTo: string | null; source: string }
/** Adds dated terms. A row for the same owner, instrument and start date already exists -> it is left as it is (terms are immutable; a change is a new start date). */
export async function insertQuantInstruments(db: Tx, userId: string, rows: readonly QuantInstrumentInsert[], o: { platform: boolean }): Promise<{ inserted: number; existing: number }> {
  return withUser(db, userId, async (tx) => { let inserted = 0;
    for (let i = 0; i < rows.length; i += 500) { const c = rows.slice(i, i + 500);
      const r = rowsOf(await x(tx).execute(sql`insert into quant_instruments (user_id, instrument, kind, underlying, expiry, strike, option_type, lot_size, tick_size, segment, effective_from, effective_to, source)
        select ${o.platform ? null : userId}::uuid, j->>'instrument', j->>'kind', j->>'underlying', (j->>'expiry')::date, (j->>'strike')::numeric, j->>'optionType', (j->>'lotSize')::int, (j->>'tickSize')::numeric, j->>'segment', (j->>'effectiveFrom')::date, (j->>'effectiveTo')::date, j->>'source'
        from jsonb_array_elements(${JSON.stringify(c)}::jsonb) as j on conflict (owner_key, instrument, effective_from) do nothing returning id`)); inserted += r.length; }
    return { inserted, existing: rows.length - inserted };
  });
}
export async function listQuantInstruments(db: Tx, userId: string, o: { instruments?: readonly string[]; kind?: string | null; limit: number }): Promise<QuantInstrumentRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select ${IN_COLS} from quant_instruments where (user_id = ${userId}::uuid or user_id is null) and (${o.instruments ? JSON.stringify(o.instruments) : null}::jsonb is null or instrument in (select jsonb_array_elements_text(${o.instruments ? JSON.stringify(o.instruments) : null}::jsonb))) and (${o.kind ?? null}::text is null or kind = ${o.kind ?? null}) order by instrument, effective_from desc, id limit ${o.limit}`)).map((r) => inOf(r, userId)));
}
export interface QuantFeeScheduleRow { id: string; mine: boolean; visibility: "PRIVATE" | "PLATFORM"; feeVersion: string; segment: string; sourceKind: string; effectiveFrom: string; effectiveTo: string | null; schedule: Record<string, unknown>; createdAt: string }
export async function insertQuantFeeSchedules(db: Tx, userId: string, rows: ReadonlyArray<{ feeVersion: string; segment: string; sourceKind: string; effectiveFrom: string; effectiveTo: string | null }>, o: { platform: boolean }): Promise<{ inserted: number; existing: number }> {
  return withUser(db, userId, async (tx) => { let inserted = 0;
    for (const f of rows) { const r = rowsOf(await x(tx).execute(sql`insert into quant_fee_schedules (user_id, fee_version, segment, source_kind, effective_from, effective_to, schedule) values (${o.platform ? null : userId}::uuid, ${f.feeVersion}, ${f.segment}, ${f.sourceKind}, ${f.effectiveFrom}::timestamptz, ${f.effectiveTo}::timestamptz, ${JSON.stringify(f)}::jsonb) on conflict (owner_key, fee_version, segment, effective_from) do nothing returning id`)); inserted += r.length; }
    return { inserted, existing: rows.length - inserted };
  });
}
export async function listQuantFeeSchedules(db: Tx, userId: string, limit = 200): Promise<QuantFeeScheduleRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from quant_fee_schedules where (user_id = ${userId}::uuid or user_id is null) order by segment, effective_from desc, id limit ${limit}`)).map((r) => ({ id: r["id"] as string, mine: r["user_id"] === userId, visibility: r["user_id"] === null ? "PLATFORM" as const : "PRIVATE" as const, feeVersion: r["fee_version"] as string, segment: r["segment"] as string, sourceKind: r["source_kind"] as string, effectiveFrom: iso(r["effective_from"]) as string, effectiveTo: iso(r["effective_to"]), schedule: (r["schedule"] ?? {}) as Record<string, unknown>, createdAt: iso(r["created_at"]) as string })));
}

// ── sizing terms entered by an administrator (migration 0070, owner decision D4) ───────────────────────────────────────────────────────────────────────────────────────────────────────────
/** One row per (exchange, underlying, instrument type) and start date: what sizing needs to know about an instrument. Belongs to no trader; `OFFICIAL` rows name the circular they were taken from. */
export interface SizingTermRow { id: string; exchange: string; underlying: string; instrumentType: "equity" | "future" | "option"; segment: string; lotSize: number; tickSize: string; freezeQuantity: number | null; maxLots: number | null; sourceKind: "OFFICIAL" | "OPERATOR_FILE"; sourceRef: string | null; note: string; effectiveFrom: string; effectiveTo: string | null; createdAt: string }
export type SizingTermInsert = Omit<SizingTermRow, "id" | "createdAt">;
const ST_COLS = sql`id, exchange, underlying, instrument_type, segment, lot_size, tick_size::text as tick_t, freeze_quantity, max_lots, source_kind, source_ref, note, effective_from::text as effective_from, effective_to::text as effective_to, created_at`;
const stOf = (r: Record<string, unknown>): SizingTermRow => ({ id: r["id"] as string, exchange: r["exchange"] as string, underlying: r["underlying"] as string, instrumentType: r["instrument_type"] as SizingTermRow["instrumentType"], segment: r["segment"] as string, lotSize: Number(r["lot_size"]), tickSize: String(r["tick_t"]), freezeQuantity: r["freeze_quantity"] === null || r["freeze_quantity"] === undefined ? null : Number(r["freeze_quantity"]), maxLots: r["max_lots"] === null || r["max_lots"] === undefined ? null : Number(r["max_lots"]), sourceKind: r["source_kind"] as SizingTermRow["sourceKind"], sourceRef: (r["source_ref"] ?? null) as string | null, note: r["note"] as string, effectiveFrom: ymd(r["effective_from"]) as string, effectiveTo: ymd(r["effective_to"]), createdAt: iso(r["created_at"]) as string });
/** Adds sizing terms under the bound administrator's id. The DATABASE decides whether that is allowed (an active ADMIN only). A row for the same instrument and start date already exists -> it is left as it is. */
export async function insertSizingTerms(db: Tx, adminUserId: string, rows: readonly SizingTermInsert[]): Promise<{ inserted: number; existing: number }> {
  return withUser(db, adminUserId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`insert into quant_sizing_terms (created_by, exchange, underlying, instrument_type, segment, lot_size, tick_size, freeze_quantity, max_lots, source_kind, source_ref, note, effective_from, effective_to)
      select ${adminUserId}::uuid, j->>'exchange', j->>'underlying', j->>'instrumentType', j->>'segment', (j->>'lotSize')::int, (j->>'tickSize')::numeric, (j->>'freezeQuantity')::int, (j->>'maxLots')::int, j->>'sourceKind', j->>'sourceRef', j->>'note', (j->>'effectiveFrom')::date, (j->>'effectiveTo')::date
      from jsonb_array_elements(${JSON.stringify(rows)}::jsonb) as j on conflict (exchange, underlying, instrument_type, effective_from) do nothing returning id`));
    return { inserted: r.length, existing: rows.length - r.length };
  });
}
export async function listSizingTerms(db: Tx, userId: string, limit = 500): Promise<SizingTermRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select ${ST_COLS} from quant_sizing_terms order by exchange, underlying, instrument_type, effective_from desc, id limit ${limit}`)).map(stOf));
}
/**
 * The sizing terms that DECIDE for an instrument on an IST calendar day: the row with the latest start date on or before that day. If that row has ended, the answer is "none": an older,
 * open-ended row is never brought back by the end of a newer one (the most recent entry is the one in force, or nothing is).
 */
export async function sizingTermInForce(db: Tx, userId: string, o: { exchange: string; underlying: string; instrumentType: string; day: string }): Promise<SizingTermRow | null> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`select ${ST_COLS} from quant_sizing_terms where exchange = ${o.exchange} and underlying = ${o.underlying} and instrument_type = ${o.instrumentType} and effective_from <= ${o.day}::date order by effective_from desc limit 1`))[0];
    if (!r) return null; const row = stOf(r);
    return row.effectiveTo !== null && row.effectiveTo <= o.day ? null : row;
  });
}
/** The PLATFORM fee schedules of a segment that started on or before `at`, newest start first (at most two: the caller needs to see a tie). Private schedules are never returned here. */
export async function platformFeeSchedulesAt(db: Tx, userId: string, o: { segment: string; at: Date }): Promise<QuantFeeScheduleRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from quant_fee_schedules where user_id is null and segment = ${o.segment} and effective_from <= ${o.at.toISOString()}::timestamptz order by effective_from desc, created_at desc, id limit 2`)).map((r) => ({ id: r["id"] as string, mine: false, visibility: "PLATFORM" as const, feeVersion: r["fee_version"] as string, segment: r["segment"] as string, sourceKind: r["source_kind"] as string, effectiveFrom: iso(r["effective_from"]) as string, effectiveTo: iso(r["effective_to"]), schedule: (r["schedule"] ?? {}) as Record<string, unknown>, createdAt: iso(r["created_at"]) as string })));
}

// ── historical option observations ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface QuantOptionsInsert { datasetKey: string; version: string; provider: string; provenance: string; licenceNote: string; retrievedAt: string; contentSha256: string; descriptor: Record<string, unknown>; rows: ReadonlyArray<Record<string, unknown>> }
/** Stores one option-observation dataset version (a dataset row with no bars) and its rows in ONE transaction. Same key and version: EXISTS when identical, CONFLICT when different. */
export async function insertQuantOptionDataset(db: Tx, userId: string, d: QuantOptionsInsert, o: { platform: boolean }): Promise<{ status: "CREATED" | "EXISTS" | "CONFLICT"; datasetId: string | null }> {
  return withUser(db, userId, async (tx) => {
    const ex = rowsOf(await x(tx).execute(sql`select id, content_sha256 from quant_datasets where ${o.platform ? sql`user_id is null` : sql`user_id = ${userId}::uuid`} and dataset_key = ${d.datasetKey} and version = ${d.version}`))[0];
    if (ex) return ex["content_sha256"] === d.contentSha256 ? { status: "EXISTS" as const, datasetId: ex["id"] as string } : { status: "CONFLICT" as const, datasetId: null };
    const r = rowsOf(await x(tx).execute(sql`insert into quant_datasets (visibility, user_id, dataset_key, version, provider, provenance, licence_note, retrieved_at, content_sha256, bar_count, series, quality)
      values (${o.platform ? "PLATFORM" : "PRIVATE"}, ${o.platform ? null : userId}::uuid, ${d.datasetKey}, ${d.version}, ${d.provider}, ${d.provenance}, ${d.licenceNote}, ${d.retrievedAt}::timestamptz, ${d.contentSha256}, 0, ${JSON.stringify([d.descriptor])}::jsonb, 'OK') returning id, owner_key`))[0] as Record<string, unknown>;
    for (let i = 0; i < d.rows.length; i += 1000) { const c = d.rows.slice(i, i + 1000);
      await x(tx).execute(sql`insert into quant_option_snapshots (dataset_id, owner_key, instrument, ts, bid, ask, ltp, volume, open_interest, oi_change, implied_volatility, delta, gamma, theta, vega, rho, underlying_price, greeks_basis, greeks_model)
        select ${r["id"] as string}::uuid, ${r["owner_key"] as string}::uuid, j->>'instrument', (j->>'ts')::timestamptz, (j->>'bid')::numeric, (j->>'ask')::numeric, (j->>'ltp')::numeric, (j->>'volume')::numeric, (j->>'openInterest')::numeric, (j->>'oiChange')::numeric, (j->>'impliedVolatility')::numeric, (j->>'delta')::numeric, (j->>'gamma')::numeric, (j->>'theta')::numeric, (j->>'vega')::numeric, (j->>'rho')::numeric, (j->>'underlyingPrice')::numeric, j->>'greeksBasis', case when jsonb_typeof(j->'greeksModel') = 'object' then j->'greeksModel' else null end
        from jsonb_array_elements(${JSON.stringify(c)}::jsonb) as j`); }
    return { status: "CREATED" as const, datasetId: r["id"] as string };
  });
}
export interface QuantOptionCoverage { contracts: number; underlyings: Array<{ underlying: string; contracts: number; expiries: number; firstExpiry: string | null; lastExpiry: string | null }>; datasets: Array<{ id: string; visibility: string; datasetKey: string; version: string; provider: string; provenance: string; licenceNote: string; retrievedAt: string | null; descriptor: Record<string, unknown>; createdAt: string }>; snapshots: { rows: number; instruments: number; first: string | null; last: string | null; withQuote: number; withOpenInterest: number; withImpliedVolatility: number; greeksProviderReported: number; greeksModelDerived: number }; premiumBars: { instruments: number; bars: number } }
/** What historical option data this user can read (their own and the platform's): contracts in the master, observation datasets and field coverage, and premium bars stored under option contracts. Counts only. */
export async function quantOptionCoverage(db: Tx, userId: string): Promise<QuantOptionCoverage> {
  return withUser(db, userId, async (tx) => {
    const u = rowsOf(await x(tx).execute(sql`select underlying, count(distinct instrument)::int as c, count(distinct expiry)::int as e, min(expiry)::text as f, max(expiry)::text as l from quant_instruments where kind = 'OPTION' and (user_id = ${userId}::uuid or user_id is null) group by underlying order by underlying limit 200`));
    const d = rowsOf(await x(tx).execute(sql`select * from quant_datasets where bar_count = 0 and (user_id = ${userId}::uuid or user_id is null) order by created_at desc, id limit 100`));
    const s = rowsOf(await x(tx).execute(sql`select count(*)::bigint as n, count(distinct instrument)::int as i, min(ts) as f, max(ts) as l, count(*) filter (where bid is not null and ask is not null)::bigint as q, count(open_interest)::bigint as oi, count(implied_volatility)::bigint as iv, count(*) filter (where greeks_basis = 'PROVIDER_REPORTED')::bigint as gp, count(*) filter (where greeks_basis = 'MODEL_DERIVED')::bigint as gm from quant_option_snapshots where owner_key in (${userId}::uuid, ${NIL}::uuid)`))[0] as Record<string, unknown>;
    const b = rowsOf(await x(tx).execute(sql`select count(distinct bar.instrument)::int as i, count(*)::bigint as n from quant_bars bar where bar.owner_key in (${userId}::uuid, ${NIL}::uuid) and bar.instrument in (select instrument from quant_instruments where kind = 'OPTION' and (user_id = ${userId}::uuid or user_id is null))`))[0] as Record<string, unknown>;
    return { contracts: u.reduce((a, r) => a + Number(r["c"]), 0), underlyings: u.map((r) => ({ underlying: r["underlying"] as string, contracts: Number(r["c"]), expiries: Number(r["e"]), firstExpiry: txt(r["f"]), lastExpiry: txt(r["l"]) })),
      datasets: d.map((r) => ({ id: r["id"] as string, visibility: r["visibility"] as string, datasetKey: r["dataset_key"] as string, version: r["version"] as string, provider: r["provider"] as string, provenance: r["provenance"] as string, licenceNote: r["licence_note"] as string, retrievedAt: iso(r["retrieved_at"]), descriptor: (((r["series"] ?? []) as unknown[])[0] ?? {}) as Record<string, unknown>, createdAt: iso(r["created_at"]) as string })),
      snapshots: { rows: Number(s["n"]), instruments: Number(s["i"]), first: iso(s["f"]), last: iso(s["l"]), withQuote: Number(s["q"]), withOpenInterest: Number(s["oi"]), withImpliedVolatility: Number(s["iv"]), greeksProviderReported: Number(s["gp"]), greeksModelDerived: Number(s["gm"]) }, premiumBars: { instruments: Number(b["i"]), bars: Number(b["n"]) } };
  });
}

// ── strategy validation -> opportunity links ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface QuantStrategyFactRow { strategyId: string; strategyName: string; state: string; strategyVersionId: string; version: number; family: string; latestVerdict: string | null; pass: { reportId: string; createdAt: string; policyVersion: string; fromVersion: number } | null }
/**
 * For each of the user's strategies whose CURRENT version is of `family` (all families when null): its state, and the newest PASS report held by the current version's DEFINITION (any version
 * of the same strategy with the same definition hash: evidence follows the exact definition, never a different one).
 */
export async function quantStrategyFacts(db: Tx, userId: string, family: string | null): Promise<QuantStrategyFactRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select s.id as sid, s.name, s.state, v.id as vid, v.version, v.family,
      (select r.verdict from quant_validation_reports r where r.strategy_version_id = v.id order by r.created_at desc, r.id limit 1) as latest,
      p.id as pid, p.created_at as pat, p.policy_version as ppol, p.from_version
    from quant_strategies s join quant_strategy_versions v on v.strategy_id = s.id and v.version = s.current_version
    left join lateral (select r.id, r.created_at, r.policy_version, v2.version as from_version from quant_validation_reports r join quant_strategy_versions v2 on v2.id = r.strategy_version_id
      where v2.strategy_id = s.id and v2.definition_sha256 = v.definition_sha256 and r.verdict = 'PASS' order by r.created_at desc, r.id limit 1) p on true
    where s.user_id = ${userId}::uuid and (${family}::text is null or v.family = ${family}) order by s.name, s.id limit 200`)).map((r) => ({ strategyId: r["sid"] as string, strategyName: r["name"] as string, state: r["state"] as string, strategyVersionId: r["vid"] as string, version: Number(r["version"]), family: r["family"] as string, latestVerdict: (r["latest"] ?? null) as string | null,
        pass: r["pid"] ? { reportId: r["pid"] as string, createdAt: iso(r["pat"]) as string, policyVersion: r["ppol"] as string, fromVersion: Number(r["from_version"]) } : null })));
}
export interface QuantOpportunityLinkRow { id: string; candidateId: string; family: string; mode: string; status: string; strategyId: string | null; strategyVersionId: string | null; validationReportId: string | null; detail: Record<string, unknown>; createdAt: string; candidate: { underlying: string; side: string; setup: string | null; state: string; source: string } | null; strategyName: string | null; strategyVersion: number | null }
/** Records what the gate found for one user and candidate. Append-only: a new row is written only when the finding CHANGED (status, strategy version, report or mode); otherwise the latest row is returned. */
export async function recordQuantOpportunityLink(db: Tx, userId: string, o: { candidateId: string; family: string; mode: string; status: string; strategyId: string | null; strategyVersionId: string | null; validationReportId: string | null; detail: Record<string, unknown> }): Promise<{ id: string; created: boolean }> {
  return withUser(db, userId, async (tx) => {
    const last = rowsOf(await x(tx).execute(sql`select id, mode, status, strategy_version_id, validation_report_id from quant_opportunity_links where user_id = ${userId}::uuid and candidate_id = ${o.candidateId}::uuid order by created_at desc, id desc limit 1`))[0];
    if (last && last["mode"] === o.mode && last["status"] === o.status && (last["strategy_version_id"] ?? null) === o.strategyVersionId && (last["validation_report_id"] ?? null) === o.validationReportId) return { id: last["id"] as string, created: false };
    const r = rowsOf(await x(tx).execute(sql`insert into quant_opportunity_links (user_id, candidate_id, family, mode, status, strategy_id, strategy_version_id, validation_report_id, detail) values (${userId}::uuid, ${o.candidateId}::uuid, ${o.family}, ${o.mode}, ${o.status}, ${o.strategyId}::uuid, ${o.strategyVersionId}::uuid, ${o.validationReportId}::uuid, ${JSON.stringify(o.detail)}::jsonb) returning id`))[0] as Record<string, unknown>;
    return { id: r["id"] as string, created: true };
  });
}
/** The latest finding per candidate, newest first, with the candidate and the strategy it names. */
export async function listQuantOpportunityLinks(db: Tx, userId: string, limit = 100): Promise<QuantOpportunityLinkRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select l.*, c.underlying, c.side, c.setup, c.state as cstate, c.source as csource, s.name as sname, v.version as sversion
    from (select distinct on (candidate_id) * from quant_opportunity_links where user_id = ${userId}::uuid order by candidate_id, created_at desc, id desc) l
    left join opportunity_candidates c on c.id = l.candidate_id left join quant_strategies s on s.id = l.strategy_id and s.user_id = l.user_id left join quant_strategy_versions v on v.id = l.strategy_version_id and v.user_id = l.user_id
    order by l.created_at desc, l.id limit ${limit}`)).map((r) => ({ id: r["id"] as string, candidateId: r["candidate_id"] as string, family: r["family"] as string, mode: r["mode"] as string, status: r["status"] as string, strategyId: (r["strategy_id"] ?? null) as string | null, strategyVersionId: (r["strategy_version_id"] ?? null) as string | null, validationReportId: (r["validation_report_id"] ?? null) as string | null,
      detail: (r["detail"] ?? {}) as Record<string, unknown>, createdAt: iso(r["created_at"]) as string, candidate: r["underlying"] ? { underlying: r["underlying"] as string, side: r["side"] as string, setup: (r["setup"] ?? null) as string | null, state: r["cstate"] as string, source: r["csource"] as string } : null, strategyName: (r["sname"] ?? null) as string | null, strategyVersion: num(r["sversion"]) })));
}

// ── learning ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface QuantAttributedOutcomeRow { id: string; strategyVersionId: string; closedAt: string; openedAt: string | null; instrument: string; side: string; pnl: number | null; rMultiple: number | null; exitReason: string | null; entryPrice: number | null; exitPrice: number | null; plannedEntryLow: number | null; plannedEntryHigh: number | null; plannedStop: number | null; underlying: string | null; exchange: string | null; /** step 15: the canonical regime the live gate RECORDED at decision time (label, regime version, timeframe), or null for a link recorded without one */ decisionRegime: { regime: string; regimeVersion: string; timeframeSeconds: number } | null; /** step 21 */ quantity: number | null; /** step 29 (OL-07): the quantity-weighted level the exits were MEANT to achieve (paper_orders.intended_price, 0095); null unless every exit fill of the position has one and they cover the whole quantity */ exitIntendedPrice: number | null }
/**
 * PAPER outcomes attributed to strategy versions. The chain is exact and recorded, never inferred: outcome -> the decision it came from -> the opportunity link THAT decision recorded
 * (`explanation.provenance.strategyValidation.linkId`) -> the strategy version that made it eligible. An outcome whose decision recorded no eligible link is attributed to nothing.
 */
const decisionRegimeOf = (v: unknown): QuantAttributedOutcomeRow["decisionRegime"] => {
  const r = v as Record<string, unknown> | null; if (!r || typeof r !== "object" || r["status"] !== "OK" || typeof r["regime"] !== "string" || typeof r["regimeVersion"] !== "string" || typeof r["timeframeSeconds"] !== "number") return null;
  return { regime: r["regime"], regimeVersion: r["regimeVersion"], timeframeSeconds: r["timeframeSeconds"] };
};
export async function quantAttributedOutcomes(db: Tx, userId: string, o: { strategyId?: string | null; limit: number }): Promise<QuantAttributedOutcomeRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select t.id, l.strategy_version_id, t.closed_at, t.opened_at, t.instrument, t.side, t.pnl, t.r_multiple, t.quantity, t.exit_reason, t.entry_price, t.exit_price, c.entry_low, c.entry_high, c.stop_loss, c.underlying, c.exchange, l.detail->'regime' as decision_regime,
      case when xi.missing = 0 and xi.qty > 0 and xi.qty = t.quantity then xi.value / xi.qty end as exit_intended
    from trade_outcomes t join user_decisions d on d.id = t.decision_id and d.user_id = t.user_id
    join quant_opportunity_links l on l.user_id = t.user_id and l.id::text = d.explanation->'provenance'->'strategyValidation'->>'linkId' and l.status = 'ELIGIBLE'
    left join opportunity_candidates c on c.id = d.candidate_id
    left join lateral (select sum(f.quantity) as qty, sum(f.quantity * po.intended_price) as value, count(*) filter (where po.intended_price is null) as missing
      from paper_orders po join paper_fills f on f.order_id = po.id and f.user_id = po.user_id where po.user_id = t.user_id and po.position_id = t.paper_position_id and po.purpose = 'EXIT') xi on t.paper_position_id is not null
    where t.user_id = ${userId}::uuid and t.mode = 'PAPER' and (${o.strategyId ?? null}::uuid is null or l.strategy_id = ${o.strategyId ?? null}::uuid) order by t.closed_at, t.id limit ${o.limit}`)).map((r) => ({ id: r["id"] as string, strategyVersionId: r["strategy_version_id"] as string, closedAt: iso(r["closed_at"]) as string, openedAt: iso(r["opened_at"]), instrument: r["instrument"] as string, side: r["side"] as string, pnl: num(r["pnl"]), rMultiple: num(r["r_multiple"]), exitReason: (r["exit_reason"] ?? null) as string | null,
      entryPrice: num(r["entry_price"]), exitPrice: num(r["exit_price"]), plannedEntryLow: num(r["entry_low"]), plannedEntryHigh: num(r["entry_high"]), plannedStop: num(r["stop_loss"]), underlying: (r["underlying"] ?? null) as string | null, exchange: (r["exchange"] ?? null) as string | null, decisionRegime: decisionRegimeOf(r["decision_regime"]), quantity: num(r["quantity"]), exitIntendedPrice: num(r["exit_intended"]) })));
}
/** The validated baseline of a report: the out-of-sample statistics of its run, and that run's per-regime statistics. null when the run has no out-of-sample scope. */
export async function quantBaselineOfReport(db: Tx, userId: string, reportId: string): Promise<{ reportId: string; runId: string; datasetId: string; intervalSeconds: number | null; oos: Record<string, unknown> | null; regimes: Record<string, Record<string, unknown>>; sensitivity: unknown | null } | null> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`select q.id, q.run_id, c.dataset_id, c.spec->>'intervalSeconds' as iv from quant_validation_reports q join quant_backtest_runs r on r.id = q.run_id join quant_backtest_configs c on c.id = r.config_id where q.id = ${reportId}::uuid and q.user_id = ${userId}::uuid`))[0]; if (!r) return null;
    const m = rowsOf(await x(tx).execute(sql`select scope, metrics from quant_backtest_metrics where run_id = ${r["run_id"] as string}::uuid and (scope in ('OUT_OF_SAMPLE', 'SENSITIVITY') or scope like 'REGIME:%')`));
    const regimes: Record<string, Record<string, unknown>> = {}; let oos: Record<string, unknown> | null = null, sensitivity: unknown | null = null;
    for (const q of m) { const scope = q["scope"] as string; if (scope === "OUT_OF_SAMPLE") oos = q["metrics"] as Record<string, unknown>; else if (scope === "SENSITIVITY") sensitivity = q["metrics"]; else regimes[scope.slice(7)] = q["metrics"] as Record<string, unknown>; }
    return { reportId: r["id"] as string, runId: r["run_id"] as string, datasetId: r["dataset_id"] as string, intervalSeconds: num(r["iv"]), oos, regimes, sensitivity };
  });
}
export interface QuantLearningFindingRow { id: string; strategyId: string; strategyVersionId: string; strategyName: string | null; strategyVersion: number | null; kind: string; severity: string; policyVersion: string; summary: string; evidence: Record<string, unknown>; createdAt: string; review: { decision: string; reason: string; actor: string; at: string } | null }
const lfOf = (r: Record<string, unknown>): QuantLearningFindingRow => ({ id: r["id"] as string, strategyId: r["strategy_id"] as string, strategyVersionId: r["strategy_version_id"] as string, strategyName: (r["sname"] ?? null) as string | null, strategyVersion: num(r["sversion"]), kind: r["kind"] as string, severity: r["severity"] as string, policyVersion: r["policy_version"] as string, summary: r["summary"] as string, evidence: (r["evidence"] ?? {}) as Record<string, unknown>, createdAt: iso(r["created_at"]) as string,
  review: r["rdecision"] ? { decision: r["rdecision"] as string, reason: r["rreason"] as string, actor: r["ractor"] as string, at: iso(r["rat"]) as string } : null });
/** Stores a finding once per `dedupeKey` (the same evidence never produces a second finding). Returns whether it is new. */
export async function insertQuantLearningFinding(db: Tx, userId: string, o: { strategyId: string; strategyVersionId: string; kind: string; severity: string; dedupeKey: string; policyVersion: string; summary: string; evidence: Record<string, unknown> }): Promise<boolean> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`insert into quant_learning_findings (user_id, strategy_id, strategy_version_id, kind, severity, dedupe_key, policy_version, summary, evidence) values (${userId}::uuid, ${o.strategyId}::uuid, ${o.strategyVersionId}::uuid, ${o.kind}, ${o.severity}, ${o.dedupeKey}, ${o.policyVersion}, ${o.summary}, ${JSON.stringify(o.evidence)}::jsonb) on conflict (user_id, dedupe_key) do nothing returning id`)).length > 0);
}
export async function listQuantLearningFindings(db: Tx, userId: string, o: { strategyId?: string | null; kinds?: readonly string[] | null; limit: number }): Promise<QuantLearningFindingRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select f.*, s.name as sname, v.version as sversion, r.decision as rdecision, r.reason as rreason, r.actor as ractor, r.created_at as rat
    from quant_learning_findings f join quant_strategies s on s.id = f.strategy_id join quant_strategy_versions v on v.id = f.strategy_version_id left join quant_learning_reviews r on r.finding_id = f.id
    where f.user_id = ${userId}::uuid and (${o.strategyId ?? null}::uuid is null or f.strategy_id = ${o.strategyId ?? null}::uuid) and (${o.kinds ? JSON.stringify(o.kinds) : null}::jsonb is null or f.kind in (select jsonb_array_elements_text(${o.kinds ? JSON.stringify(o.kinds) : null}::jsonb)))
    order by f.created_at desc, f.id limit ${o.limit}`)).map(lfOf));
}
/** A person's decision on a proposal, once. A second decision on the same finding is refused (ALREADY_REVIEWED); the finding itself is never changed. */
export async function reviewQuantLearningFinding(db: Tx, userId: string, findingId: string, o: { decision: "ACCEPTED" | "DISMISSED"; reason: string; actor: string }): Promise<{ status: "RECORDED" | "ALREADY_REVIEWED" | "NOT_FOUND" | "NOT_A_PROPOSAL"; finding: QuantLearningFindingRow | null }> {
  return withUser(db, userId, async (tx) => {
    const one = async (): Promise<QuantLearningFindingRow | null> => { const r = rowsOf(await x(tx).execute(sql`select f.*, s.name as sname, v.version as sversion, r.decision as rdecision, r.reason as rreason, r.actor as ractor, r.created_at as rat from quant_learning_findings f join quant_strategies s on s.id = f.strategy_id join quant_strategy_versions v on v.id = f.strategy_version_id left join quant_learning_reviews r on r.finding_id = f.id where f.id = ${findingId}::uuid and f.user_id = ${userId}::uuid`))[0]; return r ? lfOf(r) : null; };
    const f = await one(); if (!f) return { status: "NOT_FOUND" as const, finding: null };
    if (f.kind !== "SUSPENSION_PROPOSAL" && f.kind !== "IMPROVEMENT_PROPOSAL") return { status: "NOT_A_PROPOSAL" as const, finding: f };
    if (f.review) return { status: "ALREADY_REVIEWED" as const, finding: f };
    await x(tx).execute(sql`insert into quant_learning_reviews (user_id, finding_id, decision, reason, actor) values (${userId}::uuid, ${findingId}::uuid, ${o.decision}, ${o.reason}, ${o.actor})`);
    return { status: "RECORDED" as const, finding: await one() };
  });
}
/** The strategies that have at least one ELIGIBLE opportunity link: the ones a learning cycle has anything to say about. */
export async function quantStrategiesWithLinks(db: Tx, userId: string): Promise<Array<{ strategyId: string; name: string; state: string; currentVersion: number }>> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select s.id, s.name, s.state, s.current_version from quant_strategies s where s.user_id = ${userId}::uuid and exists (select 1 from quant_opportunity_links l where l.strategy_id = s.id and l.user_id = s.user_id and l.status = 'ELIGIBLE') order by s.name, s.id limit 100`)).map((r) => ({ strategyId: r["id"] as string, name: r["name"] as string, state: r["state"] as string, currentVersion: Number(r["current_version"]) })));
}
/**
 * ROLLBACK to an earlier version's definition. Versions are immutable and numbers never go back, so a rollback is a NEW version whose definition is byte-identical to version `toVersion`.
 * Because the definition is the same, that version's evidence is the same evidence: when it holds a PASS report no older than `maxAgeDays` the strategy becomes VALIDATED (never
 * APPROVED_FOR_PAPER: a person approves again); otherwise it returns to RESEARCH. Refused for a RETIRED strategy, an unknown version, or the current definition.
 */
export async function rollbackQuantStrategy(db: Tx, userId: string, strategyId: string, o: { toVersion: number; reason: string; actor: string; now: Date; maxAgeDays: number }): Promise<{ status: "ROLLED_BACK" | "NOT_FOUND" | "RETIRED" | "UNKNOWN_VERSION" | "ALREADY_CURRENT"; newVersion: number | null; state: string | null; carriedReportId: string | null }> {
  return withUser(db, userId, async (tx) => {
    const none = { newVersion: null, state: null, carriedReportId: null };
    const s = rowsOf(await x(tx).execute(sql`select * from quant_strategies where id = ${strategyId}::uuid and user_id = ${userId}::uuid for update`))[0]; if (!s) return { status: "NOT_FOUND" as const, ...none };
    if (s["state"] === "RETIRED") return { status: "RETIRED" as const, ...none };
    const to = rowsOf(await x(tx).execute(sql`select * from quant_strategy_versions where strategy_id = ${strategyId}::uuid and version = ${o.toVersion}`))[0]; if (!to) return { status: "UNKNOWN_VERSION" as const, ...none };
    const cur = rowsOf(await x(tx).execute(sql`select definition_sha256 from quant_strategy_versions where strategy_id = ${strategyId}::uuid and version = ${Number(s["current_version"])}`))[0];
    if (cur && cur["definition_sha256"] === to["definition_sha256"]) return { status: "ALREADY_CURRENT" as const, ...none };
    const next = Number(s["current_version"]) + 1;
    await x(tx).execute(sql`insert into quant_strategy_versions (strategy_id, user_id, version, family, definition, definition_sha256) values (${strategyId}::uuid, ${userId}::uuid, ${next}, ${to["family"] as string}, ${JSON.stringify(to["definition"])}::jsonb, ${to["definition_sha256"] as string})`);
    const pass = rowsOf(await x(tx).execute(sql`select r.id, r.created_at from quant_validation_reports r join quant_strategy_versions v on v.id = r.strategy_version_id where v.strategy_id = ${strategyId}::uuid and v.definition_sha256 = ${to["definition_sha256"] as string} and r.verdict = 'PASS' order by r.created_at desc, r.id limit 1`))[0];
    const fresh = !!pass && o.now.getTime() - new Date(pass["created_at"] as string).getTime() <= o.maxAgeDays * 86_400_000, state = fresh ? "VALIDATED" : "RESEARCH";
    await x(tx).execute(sql`update quant_strategies set current_version = ${next}, state = ${state} where id = ${strategyId}::uuid and user_id = ${userId}::uuid`);
    await x(tx).execute(sql`insert into quant_strategy_events (strategy_id, user_id, from_state, to_state, reason, validation_report_id, actor) values (${strategyId}::uuid, ${userId}::uuid, ${s["state"] as string}, ${state}, ${`rollback: version ${next} restores the definition of version ${o.toVersion}${fresh ? "; its passing validation applies to the identical definition" : "; no current passing validation, so it must be validated again"}. ${o.reason}`.slice(0, 400)}, ${fresh ? (pass as Record<string, unknown>)["id"] as string : null}::uuid, ${o.actor})`);
    return { status: "ROLLED_BACK" as const, newVersion: next, state, carriedReportId: fresh ? (pass as Record<string, unknown>)["id"] as string : null };
  });
}

// ── learned signal knowledge (migration 0073) ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface QuantKnowledgeModelRow { id: string; name: string; algorithmVersion: string; datasetSha256: string; provenance: "REAL" | "FIXTURE" | "SIMULATED" | "MIXED"; sources: Array<Record<string, unknown>>; summary: Record<string, unknown>; createdAt: string; published: boolean }
export interface QuantKnowledgePublicationRow { id: string; modelId: string; action: "PUBLISHED" | "WITHDRAWN"; reason: string; actor: string; files: Record<string, unknown>; createdAt: string }
const kmOf = (r: Record<string, unknown>, publishedId: string | null): QuantKnowledgeModelRow => ({ id: r["id"] as string, name: r["name"] as string, algorithmVersion: r["algorithm_version"] as string, datasetSha256: r["dataset_sha256"] as string, provenance: r["provenance"] as QuantKnowledgeModelRow["provenance"], sources: (r["sources"] ?? []) as Array<Record<string, unknown>>, summary: (r["summary"] ?? {}) as Record<string, unknown>, createdAt: iso(r["created_at"]) as string, published: publishedId === r["id"] });
const kpOf = (r: Record<string, unknown>): QuantKnowledgePublicationRow => ({ id: r["id"] as string, modelId: r["model_id"] as string, action: r["action"] as QuantKnowledgePublicationRow["action"], reason: r["reason"] as string, actor: r["actor"] as string, files: (r["files"] ?? {}) as Record<string, unknown>, createdAt: iso(r["created_at"]) as string });
/** The model the latest publication row names when that row is PUBLISHED; null when nothing is published or the latest row is a withdrawal. */
async function publishedModelId(tx: unknown, userId: string): Promise<string | null> {
  const r = rowsOf(await x(tx).execute(sql`select model_id, action from quant_knowledge_publications where user_id = ${userId}::uuid order by created_at desc, id desc limit 1`))[0];
  return r && r["action"] === "PUBLISHED" ? (r["model_id"] as string) : null;
}
/** Stores one learned model. The same inputs under the same algorithm are stored once: the existing model is returned. */
export async function insertQuantKnowledgeModel(db: Tx, userId: string, m: { name: string; algorithmVersion: string; datasetSha256: string; provenance: string; sources: unknown[]; summary: Record<string, unknown>; model: Record<string, unknown> }): Promise<{ status: "CREATED" | "EXISTS"; model: QuantKnowledgeModelRow }> {
  return withUser(db, userId, async (tx) => {
    const pub = await publishedModelId(tx, userId);
    const ex = rowsOf(await x(tx).execute(sql`select id, name, algorithm_version, dataset_sha256, provenance, sources, summary, created_at from quant_knowledge_models where user_id = ${userId}::uuid and dataset_sha256 = ${m.datasetSha256} and algorithm_version = ${m.algorithmVersion}`))[0];
    if (ex) return { status: "EXISTS" as const, model: kmOf(ex, pub) };
    const r = rowsOf(await x(tx).execute(sql`insert into quant_knowledge_models (user_id, name, algorithm_version, dataset_sha256, provenance, sources, summary, model) values (${userId}::uuid, ${m.name}, ${m.algorithmVersion}, ${m.datasetSha256}, ${m.provenance}, ${JSON.stringify(m.sources)}::jsonb, ${JSON.stringify(m.summary)}::jsonb, ${JSON.stringify(m.model)}::jsonb)
      returning id, name, algorithm_version, dataset_sha256, provenance, sources, summary, created_at`))[0] as Record<string, unknown>;
    return { status: "CREATED" as const, model: kmOf(r, pub) };
  });
}
export async function listQuantKnowledgeModels(db: Tx, userId: string): Promise<{ models: QuantKnowledgeModelRow[]; publications: QuantKnowledgePublicationRow[] }> {
  return withUser(db, userId, async (tx) => {
    const pub = await publishedModelId(tx, userId);
    const models = rowsOf(await x(tx).execute(sql`select id, name, algorithm_version, dataset_sha256, provenance, sources, summary, created_at from quant_knowledge_models where user_id = ${userId}::uuid order by created_at desc, id limit 50`)).map((r) => kmOf(r, pub));
    const publications = rowsOf(await x(tx).execute(sql`select * from quant_knowledge_publications where user_id = ${userId}::uuid order by created_at desc, id desc limit 50`)).map(kpOf);
    return { models, publications };
  });
}
export async function getQuantKnowledgeModel(db: Tx, userId: string, id: string): Promise<(QuantKnowledgeModelRow & { model: Record<string, unknown> }) | null> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`select * from quant_knowledge_models where id = ${id}::uuid and user_id = ${userId}::uuid`))[0]; if (!r) return null;
    return { ...kmOf(r, await publishedModelId(tx, userId)), model: (r["model"] ?? {}) as Record<string, unknown> };
  });
}
/** Records a publication decision. The caller writes the snapshot files FIRST and passes their hashes; a failed write records nothing. */
export async function insertQuantKnowledgePublication(db: Tx, userId: string, p: { modelId: string; action: "PUBLISHED" | "WITHDRAWN"; reason: string; actor: string; files: Record<string, unknown> }): Promise<QuantKnowledgePublicationRow> {
  return withUser(db, userId, async (tx) => kpOf(rowsOf(await x(tx).execute(sql`insert into quant_knowledge_publications (user_id, model_id, action, reason, actor, files) values (${userId}::uuid, ${p.modelId}::uuid, ${p.action}, ${p.reason}, ${p.actor}, ${JSON.stringify(p.files)}::jsonb) returning *`))[0] as Record<string, unknown>));
}
export async function currentQuantKnowledgePublication(db: Tx, userId: string): Promise<QuantKnowledgePublicationRow | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from quant_knowledge_publications where user_id = ${userId}::uuid order by created_at desc, id desc limit 1`))[0]; return r ? kpOf(r) : null; });
}
