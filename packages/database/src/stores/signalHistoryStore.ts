import { sql } from "drizzle-orm";
import type { Db } from "../client";

/**
 * Signal history and learning (migration 0120). Plain SQL over five tables:
 *   telegram_archive_jobs       an administrator's resumable history import of one followed channel (the capture client carries it out page by page);
 *   signal_history_series/bars  the price series the evaluation reads, with their source (the administrator's read-only Kite, an uploaded file, or a test);
 *   signal_history_evaluations  one row per decoded historical call: EVALUATED, WAITING_MARKET_DATA (the series it needs is named) or NOT_EVALUABLE;
 *   signal_rule_sets / rules    versioned learned rules; only VALIDATED rules of the ACTIVE set are ever used.
 * Only identifiers, states, counts, codes and numbers are stored here: never a session, a phone number or a login code. Message text lives in the existing historical_* tables.
 */
type X = Pick<Db, "execute">;
type T = Pick<Db, "execute" | "transaction">;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

// ── archive jobs ──────────────────────────────────────────────────────────────────────────────────────────────
export const ARCHIVE_JOB_STATES = ["REQUESTED", "RUNNING", "WAITING_FLOOD", "DONE", "FAILED", "CANCELLED"] as const;
export type ArchiveJobState = (typeof ARCHIVE_JOB_STATES)[number];
export const ARCHIVE_MAX_DAYS = 730;
export const ARCHIVE_MAX_MESSAGES = 100_000;
export interface ArchiveJobRow {
  id: string; channelId: string; chatId: string; rangeFrom: string; rangeTo: string; maxMessages: number; state: ArchiveJobState; cursorMessageId: number; pages: number;
  messagesRead: number; messagesImported: number; duplicates: number; revisions: number; skippedNoText: number; oldestReachedAt: string | null; newestSeenAt: string | null;
  floodWaitUntil: string | null; lastErrorCode: string | null; errors: Array<{ code: string; at: string }>; importBatchId: string | null; requestedBy: string; requestedAt: string;
  startedAt: string | null; lastPageAt: string | null; finishedAt: string | null; updatedAt: string;
}
const jobOf = (r: Record<string, unknown>): ArchiveJobRow => ({
  id: r["id"] as string, channelId: r["channel_id"] as string, chatId: r["chat_id"] as string, rangeFrom: iso(r["range_from"]) as string, rangeTo: iso(r["range_to"]) as string, maxMessages: Number(r["max_messages"]),
  state: r["state"] as ArchiveJobState, cursorMessageId: Number(r["cursor_message_id"]), pages: Number(r["pages"]), messagesRead: Number(r["messages_read"]), messagesImported: Number(r["messages_imported"]),
  duplicates: Number(r["duplicates"]), revisions: Number(r["revisions"]), skippedNoText: Number(r["skipped_no_text"]), oldestReachedAt: iso(r["oldest_reached_at"]), newestSeenAt: iso(r["newest_seen_at"]),
  floodWaitUntil: iso(r["flood_wait_until"]), lastErrorCode: (r["last_error_code"] as string | null) ?? null, errors: (r["errors"] ?? []) as Array<{ code: string; at: string }>, importBatchId: (r["import_batch_id"] as string | null) ?? null,
  requestedBy: r["requested_by"] as string, requestedAt: iso(r["requested_at"]) as string, startedAt: iso(r["started_at"]), lastPageAt: iso(r["last_page_at"]), finishedAt: iso(r["finished_at"]), updatedAt: iso(r["updated_at"]) as string,
});

export type CreateArchiveJobResult = { created: true; job: ArchiveJobRow } | { created: false; reason: "ACTIVE_JOB_EXISTS"; job: ArchiveJobRow | null };
export async function createArchiveJob(db: X, o: { channelId: string; chatId: string; rangeFrom: Date; rangeTo: Date; maxMessages: number; requestedBy: string }): Promise<CreateArchiveJobResult> {
  if (!(o.rangeTo.getTime() > o.rangeFrom.getTime()) || o.rangeTo.getTime() - o.rangeFrom.getTime() > (ARCHIVE_MAX_DAYS + 1) * 86_400_000) throw new Error("bad archive range");
  if (!Number.isInteger(o.maxMessages) || o.maxMessages < 1 || o.maxMessages > ARCHIVE_MAX_MESSAGES) throw new Error("bad archive size");
  const r = rowsOf(await db.execute(sql`insert into telegram_archive_jobs (channel_id, chat_id, range_from, range_to, max_messages, requested_by)
    values (${o.channelId}::uuid, ${o.chatId}, ${o.rangeFrom.toISOString()}::timestamptz, ${o.rangeTo.toISOString()}::timestamptz, ${o.maxMessages}, ${o.requestedBy}::uuid)
    on conflict (channel_id) where state in ('REQUESTED', 'RUNNING', 'WAITING_FLOOD') do nothing returning *`))[0];
  if (r) return { created: true, job: jobOf(r) };
  const active = rowsOf(await db.execute(sql`select * from telegram_archive_jobs where channel_id = ${o.channelId}::uuid and state in ('REQUESTED', 'RUNNING', 'WAITING_FLOOD') limit 1`))[0];
  return { created: false, reason: "ACTIVE_JOB_EXISTS", job: active ? jobOf(active) : null };
}
export async function getArchiveJob(db: X, id: string): Promise<ArchiveJobRow | null> {
  const r = rowsOf(await db.execute(sql`select * from telegram_archive_jobs where id = ${id}::uuid`))[0];
  return r ? jobOf(r) : null;
}
export async function listArchiveJobs(db: X, o: { channelId?: string; limit?: number } = {}): Promise<ArchiveJobRow[]> {
  const limit = Math.max(1, Math.min(o.limit ?? 50, 200));
  const rows = o.channelId
    ? await db.execute(sql`select * from telegram_archive_jobs where channel_id = ${o.channelId}::uuid order by requested_at desc limit ${limit}`)
    : await db.execute(sql`select * from telegram_archive_jobs order by requested_at desc limit ${limit}`);
  return rowsOf(rows).map(jobOf);
}
export async function cancelArchiveJob(db: X, id: string): Promise<ArchiveJobRow | null> {
  const r = rowsOf(await db.execute(sql`update telegram_archive_jobs set state = 'CANCELLED', finished_at = now() where id = ${id}::uuid and state in ('REQUESTED', 'RUNNING', 'WAITING_FLOOD') returning *`))[0];
  return r ? jobOf(r) : null;
}
export interface ArchiveTask { jobId: string; channelId: string; chatId: string; fromMessageId: number; oldestUnix: number; newestUnix: number; remaining: number }
/** What the capture client should page next: active jobs of verified, not removed channels; a job waiting out a flood-wait is handed out again only once the wait has ended. */
export async function archiveTasks(db: X, now: Date, limit = 2): Promise<ArchiveTask[]> {
  const rows = rowsOf(await db.execute(sql`select j.* from telegram_archive_jobs j join telegram_channels c on c.id = j.channel_id
    where c.state in ('ACTIVE', 'PAUSED') and c.chat_id = j.chat_id and (j.state in ('REQUESTED', 'RUNNING') or (j.state = 'WAITING_FLOOD' and (j.flood_wait_until is null or j.flood_wait_until <= ${now.toISOString()}::timestamptz)))
    order by j.requested_at limit ${Math.max(1, Math.min(limit, 5))}`));
  return rows.map(jobOf).map((j) => ({ jobId: j.id, channelId: j.channelId, chatId: j.chatId, fromMessageId: j.cursorMessageId, oldestUnix: Math.floor(Date.parse(j.rangeFrom) / 1000), newestUnix: Math.floor(Date.parse(j.rangeTo) / 1000), remaining: Math.max(0, j.maxMessages - j.messagesRead) }));
}
export async function setArchiveBatch(db: X, id: string, batchId: string): Promise<void> {
  await db.execute(sql`update telegram_archive_jobs set import_batch_id = ${batchId}::uuid where id = ${id}::uuid and import_batch_id is null and state in ('REQUESTED', 'RUNNING', 'WAITING_FLOOD')`);
}
export interface ArchivePageCounts { read: number; imported: number; duplicates: number; revisions: number; skippedNoText: number; nextCursor: number; oldestAt: Date | null; newestAt: Date | null; reachedStart: boolean }
/** One page recorded: counts added, cursor moved to the oldest message id reached, DONE when the start of the range (or of the channel) was reached or the size limit is used up. */
export async function recordArchivePage(db: X, id: string, p: ArchivePageCounts): Promise<ArchiveJobRow | null> {
  const r = rowsOf(await db.execute(sql`update telegram_archive_jobs set
      pages = pages + 1, messages_read = messages_read + ${p.read}, messages_imported = messages_imported + ${p.imported}, duplicates = duplicates + ${p.duplicates}, revisions = revisions + ${p.revisions},
      skipped_no_text = skipped_no_text + ${p.skippedNoText},
      cursor_message_id = case when ${p.nextCursor}::bigint > 0 and (cursor_message_id = 0 or ${p.nextCursor}::bigint < cursor_message_id) then ${p.nextCursor}::bigint else cursor_message_id end,
      oldest_reached_at = case when ${iso(p.oldestAt)}::timestamptz is null then oldest_reached_at else least(coalesce(oldest_reached_at, ${iso(p.oldestAt)}::timestamptz), ${iso(p.oldestAt)}::timestamptz) end,
      newest_seen_at = case when ${iso(p.newestAt)}::timestamptz is null then newest_seen_at else greatest(coalesce(newest_seen_at, ${iso(p.newestAt)}::timestamptz), ${iso(p.newestAt)}::timestamptz) end,
      started_at = coalesce(started_at, now()), last_page_at = now(), flood_wait_until = null,
      state = case when ${p.reachedStart} or messages_read + ${p.read} >= max_messages then 'DONE' else 'RUNNING' end,
      finished_at = case when ${p.reachedStart} or messages_read + ${p.read} >= max_messages then now() else null end
    where id = ${id}::uuid and state in ('REQUESTED', 'RUNNING', 'WAITING_FLOOD') returning *`))[0];
  return r ? jobOf(r) : null;
}
export const ARCHIVE_FATAL_CODES = new Set(["AUTH_FAILED", "CHAT_NOT_FOUND", "NOT_A_CHANNEL", "NOT_A_MEMBER", "PROTECTED_CONTENT", "CHAT_NOT_APPROVED", "TELEGRAM_ACCESS_DENIED", "REQUEST_NOT_ALLOWED"]);
/** A problem reported by the capture client. FLOOD_WAIT: the job waits until Telegram's wait has ended and then resumes from its cursor. A fatal code fails it; anything else is kept and retried on the next control round; the 20th non-flood error fails it. */
export async function recordArchiveProblem(db: X, id: string, p: { code: string; retryAfterSeconds?: number | null; now: Date }): Promise<ArchiveJobRow | null> {
  const flood = p.code === "FLOOD_WAIT", fatal = ARCHIVE_FATAL_CODES.has(p.code);
  const until = flood ? new Date(p.now.getTime() + Math.max(1, Math.min(p.retryAfterSeconds ?? 900, 86_400)) * 1000 + 5_000).toISOString() : null;
  const entry = JSON.stringify([{ code: p.code, at: p.now.toISOString() }]);
  const r = rowsOf(await db.execute(sql`update telegram_archive_jobs set last_error_code = ${p.code},
      errors = (select coalesce(jsonb_agg(e), '[]'::jsonb) from (select e from jsonb_array_elements(errors || ${entry}::jsonb) with ordinality as x(e, n) order by n desc limit 20) s),
      flood_wait_until = ${until}::timestamptz,
      state = case when ${flood} then 'WAITING_FLOOD' when ${fatal} or (select count(*) from jsonb_array_elements(errors) e where e->>'code' <> 'FLOOD_WAIT') >= 19 then 'FAILED' else state end,
      finished_at = case when not ${flood} and (${fatal} or (select count(*) from jsonb_array_elements(errors) e where e->>'code' <> 'FLOOD_WAIT') >= 19) then now() else finished_at end
    where id = ${id}::uuid and state in ('REQUESTED', 'RUNNING', 'WAITING_FLOOD') returning *`))[0];
  return r ? jobOf(r) : null;
}

// ── price series ──────────────────────────────────────────────────────────────────────────────────────────────
export type SeriesKind = "equity_price" | "underlying_price" | "option_premium";
export type SeriesSource = "KITE_READONLY" | "FILE_UPLOAD" | "SYNTHETIC_TEST";
export interface SeriesMeta { kind: SeriesKind; symbol: string; market: string | null; strike: number | null; optionType: "CE" | "PE" | null; expiry: string | null; intervalSeconds: number; allowedGapSeconds: number }
export interface SeriesRow extends SeriesMeta { id: string; seriesKey: string; source: SeriesSource; createdAt: string; bars: number; firstBarAt: string | null; lastBarAt: string | null }
export interface StoredBar { ts: Date; open: number; high: number; low: number; close: number; volume: number | null; openInterest: number | null }
export const seriesKeyOf = (m: Omit<SeriesMeta, "allowedGapSeconds">): string => [m.kind, m.symbol.toUpperCase(), m.market ?? "", m.strike === null ? "" : String(m.strike), m.optionType ?? "", m.expiry ?? "", String(m.intervalSeconds)].join("|");
const seriesOf = (r: Record<string, unknown>): SeriesRow => ({
  id: r["id"] as string, seriesKey: r["series_key"] as string, kind: r["kind"] as SeriesKind, symbol: r["symbol"] as string, market: (r["market"] as string | null) ?? null, strike: num(r["strike"]), optionType: (r["option_type"] as "CE" | "PE" | null) ?? null,
  expiry: r["expiry"] ? (r["expiry"] instanceof Date ? (r["expiry"] as Date).toISOString().slice(0, 10) : String(r["expiry"]).slice(0, 10)) : null, intervalSeconds: Number(r["interval_seconds"]), allowedGapSeconds: Number(r["allowed_gap_seconds"]),
  source: r["source"] as SeriesSource, createdAt: iso(r["created_at"]) as string, bars: Number(r["bars"] ?? 0), firstBarAt: iso(r["first_bar_at"]), lastBarAt: iso(r["last_bar_at"]),
});
/** The series row for this key, created when absent (the first source to supply it is recorded; later bars from another source are added to the same series). */
export async function ensureSeries(db: X, m: SeriesMeta, source: SeriesSource, createdBy: string): Promise<string> {
  const key = seriesKeyOf(m);
  const ins = rowsOf(await db.execute(sql`insert into signal_history_series (series_key, kind, symbol, market, strike, option_type, expiry, interval_seconds, allowed_gap_seconds, source, created_by)
    values (${key}, ${m.kind}, ${m.symbol.toUpperCase()}, ${m.market}, ${m.strike === null ? null : String(m.strike)}::numeric, ${m.optionType}, ${m.expiry}::date, ${m.intervalSeconds}, ${m.allowedGapSeconds}, ${source}, ${createdBy})
    on conflict (series_key) do nothing returning id`))[0];
  if (ins) return ins["id"] as string;
  const got = rowsOf(await db.execute(sql`select id from signal_history_series where series_key = ${key}`))[0];
  if (!got) throw new Error("series_not_registered");
  return got["id"] as string;
}
/** Appends bars; a bar already stored for the same instant is left exactly as it was (never overwritten) and counted as ignored. */
export async function insertBars(db: X, seriesId: string, bars: readonly StoredBar[]): Promise<{ inserted: number; ignored: number }> {
  let inserted = 0;
  for (let i = 0; i < bars.length; i += 1000) {
    const chunk = bars.slice(i, i + 1000);
    const rows = JSON.stringify(chunk.map((b) => ({ t: b.ts.toISOString(), o: b.open, h: b.high, l: b.low, c: b.close, v: b.volume, oi: b.openInterest })));
    const r = await db.execute(sql`insert into signal_history_bars (series_id, ts, open, high, low, close, volume, open_interest)
      select ${seriesId}::uuid, x.t, x.o, x.h, x.l, x.c, x.v, x.oi from jsonb_to_recordset(${rows}::jsonb) as x(t timestamptz, o numeric, h numeric, l numeric, c numeric, v numeric, oi numeric)
      on conflict (series_id, ts) do nothing returning ts`);
    inserted += rowsOf(r).length;
  }
  return { inserted, ignored: bars.length - inserted };
}
export async function listSeries(db: X): Promise<SeriesRow[]> {
  return rowsOf(await db.execute(sql`select s.*, (select count(*) from signal_history_bars b where b.series_id = s.id) as bars, (select min(ts) from signal_history_bars b where b.series_id = s.id) as first_bar_at,
    (select max(ts) from signal_history_bars b where b.series_id = s.id) as last_bar_at from signal_history_series s order by s.symbol, s.kind, s.interval_seconds limit 500`)).map(seriesOf);
}
/** Every stored series of one symbol (any kind and interval), with its bars in time order. Read by the evaluation; nothing is written. */
export async function loadSeriesForSymbol(db: X, symbol: string): Promise<Array<{ series: SeriesRow; bars: StoredBar[] }>> {
  const list = rowsOf(await db.execute(sql`select * from signal_history_series where symbol = ${symbol.toUpperCase()} order by interval_seconds, kind`)).map(seriesOf);
  const out: Array<{ series: SeriesRow; bars: StoredBar[] }> = [];
  for (const s of list) {
    const bars = rowsOf(await db.execute(sql`select ts, open, high, low, close, volume, open_interest from signal_history_bars where series_id = ${s.id}::uuid order by ts`)).map((b) => ({
      ts: new Date(b["ts"] as string), open: Number(b["open"]), high: Number(b["high"]), low: Number(b["low"]), close: Number(b["close"]), volume: num(b["volume"]), openInterest: num(b["open_interest"]),
    }));
    out.push({ series: { ...s, bars: bars.length, firstBarAt: bars[0]?.ts.toISOString() ?? null, lastBarAt: bars[bars.length - 1]?.ts.toISOString() ?? null }, bars });
  }
  return out;
}

// ── evaluations ───────────────────────────────────────────────────────────────────────────────────────────────
export type EvaluationState = "EVALUATED" | "WAITING_MARKET_DATA" | "NOT_EVALUABLE";
export interface EvaluationInput {
  normalizedRecordId: string; sourceRecordId: string; channelLabel: string; messageAt: Date; signalAt: Date; version: string; state: EvaluationState; outcome: string | null; reason: string | null;
  rMultiple: number | null; holdingMinutes: number | null; resolvedAt: Date | null; features: Record<string, string>; dataNeeded: Record<string, unknown> | null; seriesId: string | null; detail: Record<string, unknown>;
}
export interface EvaluationRow extends Omit<EvaluationInput, "messageAt" | "signalAt" | "resolvedAt"> { id: string; messageAt: string; signalAt: string; resolvedAt: string | null; evaluatedAt: string; updatedAt: string }
const evalOf = (r: Record<string, unknown>): EvaluationRow => ({
  id: r["id"] as string, normalizedRecordId: r["normalized_record_id"] as string, sourceRecordId: r["source_record_id"] as string, channelLabel: r["channel_label"] as string, messageAt: iso(r["message_at"]) as string,
  signalAt: iso(r["signal_at"]) as string, version: r["evaluation_version"] as string, state: r["state"] as EvaluationState, outcome: (r["outcome"] as string | null) ?? null, reason: (r["reason"] as string | null) ?? null,
  rMultiple: num(r["r_multiple"]), holdingMinutes: num(r["holding_minutes"]), resolvedAt: iso(r["resolved_at"]), features: (r["features"] ?? {}) as Record<string, string>, dataNeeded: (r["data_needed"] ?? null) as Record<string, unknown> | null,
  seriesId: (r["series_id"] as string | null) ?? null, detail: (r["detail"] ?? {}) as Record<string, unknown>, evaluatedAt: iso(r["evaluated_at"]) as string, updatedAt: iso(r["updated_at"]) as string,
});
/** Writes one evaluation. A row already EVALUATED or NOT_EVALUABLE for this call and version is never touched ("KEPT"); a WAITING row is completed or kept waiting ("UPDATED"). */
export async function writeEvaluation(db: X, e: EvaluationInput): Promise<"INSERTED" | "UPDATED" | "KEPT"> {
  const r = rowsOf(await db.execute(sql`insert into signal_history_evaluations (normalized_record_id, source_record_id, channel_label, message_at, signal_at, evaluation_version, state, outcome, reason, r_multiple, holding_minutes, resolved_at, features, data_needed, series_id, detail)
    values (${e.normalizedRecordId}::uuid, ${e.sourceRecordId}::uuid, ${e.channelLabel}, ${e.messageAt.toISOString()}::timestamptz, ${e.signalAt.toISOString()}::timestamptz, ${e.version}, ${e.state}, ${e.outcome}, ${e.reason},
      ${e.rMultiple === null ? null : String(e.rMultiple)}::numeric, ${e.holdingMinutes}, ${iso(e.resolvedAt)}::timestamptz, ${JSON.stringify(e.features)}::jsonb, ${e.dataNeeded === null ? null : JSON.stringify(e.dataNeeded)}::jsonb, ${e.seriesId}::uuid, ${JSON.stringify(e.detail)}::jsonb)
    on conflict (normalized_record_id, evaluation_version) do update set state = excluded.state, outcome = excluded.outcome, reason = excluded.reason, r_multiple = excluded.r_multiple, holding_minutes = excluded.holding_minutes,
      resolved_at = excluded.resolved_at, features = excluded.features, data_needed = excluded.data_needed, series_id = excluded.series_id, detail = excluded.detail, evaluated_at = now()
      where signal_history_evaluations.state = 'WAITING_MARKET_DATA'
    returning (xmax = 0) as inserted`))[0];
  if (!r) return "KEPT";
  return r["inserted"] ? "INSERTED" : "UPDATED";
}
export async function evaluatedRecordIds(db: X, version: string): Promise<Map<string, EvaluationState>> {
  const rows = rowsOf(await db.execute(sql`select normalized_record_id, state from signal_history_evaluations where evaluation_version = ${version}`));
  return new Map(rows.map((r) => [r["normalized_record_id"] as string, r["state"] as EvaluationState]));
}
export async function listEvaluations(db: X, o: { version: string; channelLabel?: string; state?: EvaluationState; limit?: number }): Promise<EvaluationRow[]> {
  const limit = Math.max(1, Math.min(o.limit ?? 200_000, 200_000));
  const rows = await db.execute(sql`select * from signal_history_evaluations where evaluation_version = ${o.version}
    and (${o.channelLabel ?? null}::text is null or channel_label = ${o.channelLabel ?? null}) and (${o.state ?? null}::text is null or state = ${o.state ?? null}) order by signal_at, id limit ${limit}`);
  return rowsOf(rows).map(evalOf);
}
export async function evaluationSummary(db: X, version: string): Promise<{ byState: Record<string, number>; waitingFor: Array<{ need: string; count: number }> }> {
  const s = rowsOf(await db.execute(sql`select state, count(*)::int as n from signal_history_evaluations where evaluation_version = ${version} group by state`));
  const w = rowsOf(await db.execute(sql`select data_needed->>'label' as need, count(*)::int as n from signal_history_evaluations where evaluation_version = ${version} and state = 'WAITING_MARKET_DATA' group by 1 order by 2 desc limit 50`));
  return { byState: Object.fromEntries(s.map((r) => [r["state"] as string, Number(r["n"])])), waitingFor: w.map((r) => ({ need: String(r["need"] ?? "unknown"), count: Number(r["n"]) })) };
}

// ── learned rules ─────────────────────────────────────────────────────────────────────────────────────────────
export type RuleSetState = "PROPOSED" | "ACTIVE" | "RETIRED";
export interface LearnedRuleRow { id: string; ruleKey: string; conditions: Record<string, string>; status: "VALIDATED" | "REJECTED"; reasons: string[]; train: Record<string, unknown>; holdout: Record<string, unknown> }
export interface RuleSetRow {
  id: string; version: number; algorithmVersion: string; method: Record<string, unknown>; summary: Record<string, unknown>; contentSha256: string; samples: number; validatedRules: number; trainFrom: string | null; trainTo: string | null;
  holdoutFrom: string | null; holdoutTo: string | null; state: RuleSetState; activatedAt: string | null; activatedBy: string | null; retiredAt: string | null; createdBy: string; createdAt: string;
}
const setOf = (r: Record<string, unknown>): RuleSetRow => ({
  id: r["id"] as string, version: Number(r["version"]), algorithmVersion: r["algorithm_version"] as string, method: (r["method"] ?? {}) as Record<string, unknown>, summary: (r["summary"] ?? {}) as Record<string, unknown>,
  contentSha256: r["content_sha256"] as string, samples: Number(r["samples"]), validatedRules: Number(r["validated_rules"]), trainFrom: iso(r["train_from"]), trainTo: iso(r["train_to"]), holdoutFrom: iso(r["holdout_from"]), holdoutTo: iso(r["holdout_to"]),
  state: r["state"] as RuleSetState, activatedAt: iso(r["activated_at"]), activatedBy: (r["activated_by"] as string | null) ?? null, retiredAt: iso(r["retired_at"]), createdBy: r["created_by"] as string, createdAt: iso(r["created_at"]) as string,
});
const ruleOf = (r: Record<string, unknown>): LearnedRuleRow => ({ id: r["id"] as string, ruleKey: r["rule_key"] as string, conditions: (r["conditions"] ?? {}) as Record<string, string>, status: r["status"] as "VALIDATED" | "REJECTED", reasons: (r["reasons"] ?? []) as string[], train: (r["train"] ?? {}) as Record<string, unknown>, holdout: (r["holdout"] ?? {}) as Record<string, unknown> });
export interface RuleSetInsert {
  algorithmVersion: string; method: Record<string, unknown>; summary: Record<string, unknown>; contentSha256: string; samples: number; trainFrom: Date | null; trainTo: Date | null; holdoutFrom: Date | null; holdoutTo: Date | null; createdBy: string;
  rules: ReadonlyArray<Omit<LearnedRuleRow, "id">>;
}
/** A new version (the next number), PROPOSED, with all its rules, in ONE transaction. Re-learning the same evaluated history with the same method yields the same content hash: the existing set is returned instead. */
export async function insertRuleSet(db: T, s: RuleSetInsert): Promise<{ status: "CREATED" | "UNCHANGED"; ruleSet: RuleSetRow }> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('signal_rule_sets', 0))`);
    const same = rowsOf(await tx.execute(sql`select * from signal_rule_sets where content_sha256 = ${s.contentSha256} order by version desc limit 1`))[0];
    if (same) return { status: "UNCHANGED" as const, ruleSet: setOf(same) };
    const next = Number(rowsOf(await tx.execute(sql`select coalesce(max(version), 0) + 1 as v from signal_rule_sets`))[0]?.["v"] ?? 1);
    const validated = s.rules.filter((r) => r.status === "VALIDATED").length;
    const row = rowsOf(await tx.execute(sql`insert into signal_rule_sets (version, algorithm_version, method, summary, content_sha256, samples, validated_rules, train_from, train_to, holdout_from, holdout_to, created_by)
      values (${next}, ${s.algorithmVersion}, ${JSON.stringify(s.method)}::jsonb, ${JSON.stringify(s.summary)}::jsonb, ${s.contentSha256}, ${s.samples}, ${validated}, ${iso(s.trainFrom)}::timestamptz, ${iso(s.trainTo)}::timestamptz,
        ${iso(s.holdoutFrom)}::timestamptz, ${iso(s.holdoutTo)}::timestamptz, ${s.createdBy}) returning *`))[0] as Record<string, unknown>;
    for (const r of s.rules) {
      await tx.execute(sql`insert into signal_learned_rules (rule_set_id, rule_key, conditions, status, reasons, train, holdout) values (${row["id"] as string}::uuid, ${r.ruleKey}, ${JSON.stringify(r.conditions)}::jsonb, ${r.status},
        ${JSON.stringify(r.reasons)}::jsonb, ${JSON.stringify(r.train)}::jsonb, ${JSON.stringify(r.holdout)}::jsonb)`);
    }
    return { status: "CREATED" as const, ruleSet: setOf(row) };
  });
}
export async function listRuleSets(db: X, limit = 50): Promise<RuleSetRow[]> {
  return rowsOf(await db.execute(sql`select * from signal_rule_sets order by version desc limit ${Math.max(1, Math.min(limit, 200))}`)).map(setOf);
}
export async function getRuleSet(db: X, id: string): Promise<{ ruleSet: RuleSetRow; rules: LearnedRuleRow[] } | null> {
  const s = rowsOf(await db.execute(sql`select * from signal_rule_sets where id = ${id}::uuid`))[0];
  if (!s) return null;
  const rules = rowsOf(await db.execute(sql`select * from signal_learned_rules where rule_set_id = ${id}::uuid order by status desc, rule_key`)).map(ruleOf);
  return { ruleSet: setOf(s), rules };
}
export type ActivateResult = { ok: true; ruleSet: RuleSetRow; retired: number | null } | { ok: false; reason: "NOT_FOUND" | "NOT_PROPOSED" | "NO_VALIDATED_RULES" };
/** An administrator makes a PROPOSED set with at least one VALIDATED rule the ACTIVE one; the previously active set is RETIRED in the same transaction. */
export async function activateRuleSet(db: T, id: string, userId: string): Promise<ActivateResult> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('signal_rule_sets', 0))`);
    const s = rowsOf(await tx.execute(sql`select * from signal_rule_sets where id = ${id}::uuid for update`))[0];
    if (!s) return { ok: false as const, reason: "NOT_FOUND" as const };
    if (s["state"] !== "PROPOSED") return { ok: false as const, reason: "NOT_PROPOSED" as const };
    if (Number(s["validated_rules"]) < 1) return { ok: false as const, reason: "NO_VALIDATED_RULES" as const };
    const old = rowsOf(await tx.execute(sql`update signal_rule_sets set state = 'RETIRED', retired_at = now() where state = 'ACTIVE' returning version`))[0];
    const row = rowsOf(await tx.execute(sql`update signal_rule_sets set state = 'ACTIVE', activated_at = now(), activated_by = ${userId}::uuid where id = ${id}::uuid returning *`))[0] as Record<string, unknown>;
    return { ok: true as const, ruleSet: setOf(row), retired: old ? Number(old["version"]) : null };
  });
}
export async function retireRuleSet(db: X, id: string): Promise<RuleSetRow | null> {
  const r = rowsOf(await db.execute(sql`update signal_rule_sets set state = 'RETIRED', retired_at = now() where id = ${id}::uuid and state in ('PROPOSED', 'ACTIVE') returning *`))[0];
  return r ? setOf(r) : null;
}
/** The ACTIVE set and its VALIDATED rules only (what the opportunity scanner may use), or null. */
export async function activeRuleSet(db: X): Promise<{ id: string; version: number; algorithmVersion: string; rules: LearnedRuleRow[] } | null> {
  const s = rowsOf(await db.execute(sql`select * from signal_rule_sets where state = 'ACTIVE' limit 1`))[0];
  if (!s) return null;
  const rules = rowsOf(await db.execute(sql`select * from signal_learned_rules where rule_set_id = ${s["id"] as string}::uuid and status = 'VALIDATED' order by rule_key`)).map(ruleOf);
  return { id: s["id"] as string, version: Number(s["version"]), algorithmVersion: s["algorithm_version"] as string, rules };
}
