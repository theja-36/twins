/**
 * SIGNAL HISTORY -> TRACK RECORD (5 Dec 2026, `signal-history-track-record-v1`). The bridge the owner's goal needed: an imported and evaluated channel history used to stop at the signal-history
 * tables (0115), so research's source intelligence (`source-intelligence-v1`, keyed by the LIVE channel identifier) kept answering "unknown" for that channel forever. This module feeds the
 * EXISTING historical pipeline, the same functions tests/support/channelTrackRecord.ts drives, and writes nothing of its own:
 *
 *   1 outcome labels  the existing outcome evaluator (`runEvaluation`, append-only, hash-chained) over the channel's ARCHIVE batches, on the price series the signal-history evaluation stored
 *                     (signal_history_series: Kite read-only, an uploaded file, or a test). Bars are passed as stored; nothing is estimated. A batch that also holds another channel's records
 *                     (a mixed file import) is skipped and reported: re-labelling it on this channel's series would overwrite the other channel's labels.
 *   2 identity        the archive label `telegram:<chat id>` is linked, explicitly and on the record (an ALIAS_LINK row with its reason, append-only), to the live channel identifier the capture
 *                     path stores for the SAME chat id (telegram_sources.channel_identifier, `tg_chat_<chat id>` for user capture). Research resolves the live identifier, so it now finds the
 *                     archive's scorecard. Nothing is linked by a guess: only the same Telegram chat id.
 *   3 scorecard       `rebuildScorecard` (point in time: only outcomes RESOLVED by `asOf` count; the trust tier's minimum-sample rules apply unchanged: fewer than 30 evaluable outcomes stay
 *                     UNKNOWN, which research treats as a caution and the release gate holds).
 *   4 patterns        `rebuildPatternLibrary` + `rebuildPatternMetrics` as of the same instant (once per rebuild, not per channel).
 * Point in time: `asOf` is the START of the current UTC day (trackRecordAsOf). A live signal at time T reads the newest scorecard with as-of <= T, so it only ever sees calls resolved before
 * T; rebuilding the same data on the same day is a no-op (every run key includes the as-of instant).
 *
 * The channel playbook (activateMeasuredPlaybook) is the owner's decision, never automatic: it describes the channel's style on its OLDEST 30% of evaluated calls, evaluates it out of sample
 * on every later call (net of costs), and goes through the existing owner activation (`transitionVersion` to ACTIVE with the OWNER actor and the out-of-sample evaluation: at least 30
 * resolved calls, no drift; the 0043 database guard checks again). Nothing here places, sizes, approves or releases a trade.
 */
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { loadSeriesForSymbol, listEvaluations, type Db } from "@twins/database";
import {
  activationRefusals, archivedChannelLabels, buildChannelProfile, buildPlaybookContent, createPlaybook, DEFAULT_TIER_CONFIG, evaluateOutOfSample, getSourceTrustAsOf, InputError, linkAlias, MIN_ACTIVATION_RESOLVED, memoryProvider, proposeVersion, rebuildPatternLibrary, rebuildPatternMetrics,
  rebuildScorecard, registerIdentity, registerSources, resolveSource, runEvaluation, transitionVersion, type ChannelSignal, type LearningOutcome, type PlaybookEvaluation, type SourceTrust,
} from "@twins/historical";
import { evaluationVersion, resolveSignalEvalConfig, type SignalEvalConfig } from "./signalLearning";

export const TRACK_RECORD_BRIDGE_VERSION = "signal-history-track-record-v1";
export const TRACK_RECORD_ACTOR = "service:signal-history";
export const MEASURED_PLAYBOOK_VERSION = "signal-history-playbook-v1";
/** The oldest share of evaluated calls the playbook's style is described from; every later call is its out-of-sample evaluation. */
export const PLAYBOOK_PROFILE_FRACTION = 0.3;
const DAY = 86_400_000;
const sha = (s: string): string => createHash("sha256").update(s).digest("hex");
const ARCHIVE = /^telegram:(-100\d{9,13})$/;
type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] }).rows ?? []);
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** The research layer's boundary for the API (the API reads the historical pipeline only through @twins/quant): the minimum samples, the archived channels, the trust a label resolves to. */
export const TRUST_MINIMUM_SAMPLE = DEFAULT_TIER_CONFIG.unknownBelow;
export const PLAYBOOK_MINIMUM_RESOLVED = MIN_ACTIVATION_RESOLVED;
export { PlaybookError } from "@twins/historical";
export const archivedChannels = (db: Db): Promise<string[]> => archivedChannelLabels(db);
/** The trust tier research would read for `label` at `at` (point in time; never throws for an unknown source). */
export async function trustAsOf(db: Db, label: string, at: Date): Promise<TrackRecordTrust> { return trustView((await getSourceTrustAsOf(db, label, at)).trust); }
/** The instant a rebuild is as of: the start of the current UTC day (one run per day per input; never later than now). */
export const trackRecordAsOf = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
/** The Telegram chat id of an archive label, or null when the label is not an archive label. */
export const archiveChatId = (label: string): string | null => ARCHIVE.exec(label)?.[1] ?? null;

export interface TrackRecordTrust { tier: SourceTrust["tier"]; label: string; reason: SourceTrust["reason"]; evaluable: number | null; asOf: string | null; scorecardRunId: string | null; pointInTime: boolean | null }
export interface ChannelTrackRecordResult {
  version: string; channel: string; liveLabel: string | null; asOf: string; status: "BUILT" | "NO_HISTORY";
  evaluation: { runs: Array<{ batchId: string; runId: string; outcome: string; labelled: number; byOutcome: Record<string, number> }>; skippedMixedBatches: number; series: number };
  alias: { linked: boolean; created: boolean; reason: string | null };
  scorecard: { runId: string; created: boolean; tier: string; evaluable: number } | null;
  trust: TrackRecordTrust;
}
const trustView = (t: SourceTrust): TrackRecordTrust => ({ tier: t.tier, label: t.label, reason: t.reason, evaluable: t.evaluable, asOf: t.asOf, scorecardRunId: t.scorecardRunId, pointInTime: t.pointInTime ?? null });

/** The stored price series the channel's archived calls need, as one deterministic twins-historical-bars-v1 dataset (none stored: an empty provider, so every call is labelled honestly). */
async function seriesProvider(db: Db, channel: string): Promise<{ provider: ReturnType<typeof memoryProvider>; series: number }> {
  const needs = rowsOf(await db.execute(sql`select distinct upper(n.underlying) as underlying, n.instrument_type, n.strike::text as strike, n.option_type, n.expiry_date::text as expiry
    from historical_normalized_records n join historical_source_records s on s.id = n.source_record_id where s.channel_label = ${channel} and n.underlying is not null and n.parse_status in ('SIGNAL', 'OPTIONS_CLAIM')`));
  const wantOption = new Set<string>(), wantPrice = new Set<string>();
  for (const n of needs) {
    const u = String(n["underlying"]);
    if (String(n["instrument_type"] ?? "").toLowerCase() === "option") { const k = num(n["strike"]); if (k !== null && n["option_type"] && n["expiry"]) wantOption.add([u, k, n["option_type"], String(n["expiry"]).slice(0, 10)].join("|")); }
    else wantPrice.add(u);
  }
  const series: Array<Record<string, unknown>> = [], seen = new Set<string>();
  for (const symbol of [...new Set(needs.map((n) => String(n["underlying"])))].sort()) {
    for (const { series: s, bars } of await loadSeriesForSymbol(db, symbol)) { // finest interval first
      if (bars.length === 0) continue;
      const option = s.kind === "option_premium";
      if (option ? !wantOption.has([s.symbol, s.strike, s.optionType, s.expiry].join("|")) : !(wantPrice.has(s.symbol) || wantOption.size > 0)) continue;
      // an index's stored price series also answers a direct (non-option) call on that index: the same bars under the price kind the outcome evaluator queries
      const kinds: string[] = option ? ["option_premium"] : s.kind === "underlying_price" ? (wantPrice.has(s.symbol) ? ["underlying_price", "equity_price"] : ["underlying_price"]) : ["equity_price"];
      for (const kind of kinds) {
        const key = [kind, s.symbol, s.market ?? "", s.strike ?? "", s.optionType ?? "", s.expiry ?? ""].join("|"); if (seen.has(key)) continue; seen.add(key);
        series.push({
          kind, symbol: s.symbol, ...(s.market ? { market: s.market } : {}), ...(option ? { strike: s.strike, option_type: s.optionType, expiry: s.expiry } : {}), interval_seconds: s.intervalSeconds,
          allowed_gap_seconds: Math.max(s.intervalSeconds, Math.min(s.allowedGapSeconds, 30 * DAY / 1000)),
          bars: bars.map((b) => ({ t: b.ts.toISOString(), o: b.open, h: b.high, l: b.low, c: b.close, ...(b.volume !== null ? { v: b.volume } : {}), ...(b.openInterest !== null ? { oi: b.openInterest } : {}) })),
        });
      }
    }
  }
  if (series.length === 0) return { provider: memoryProvider([], "signal-history-series"), series: 0 };
  const content = sha(JSON.stringify(series));
  return { provider: memoryProvider([{ format: "twins-historical-bars-v1", provider: "twins-signal-history", dataset_id: `channel-${sha(channel).slice(0, 16)}`, dataset_version: `v-${content.slice(0, 16)}`, series }], "signal-history-series"), series: series.length };
}

/**
 * Builds (or refreshes) ONE archived channel's track record through the existing pipeline (steps 1-3 above). `liveLabel`: the live channel identifier of the same chat id (null: no link).
 * Pattern library and metrics are rebuilt by `rebuildTrackRecords`, once for every channel.
 */
export async function rebuildChannelTrackRecord(db: Db, o: { channel: string; liveLabel: string | null; asOf: Date; createdBy?: string }): Promise<ChannelTrackRecordResult> {
  const createdBy = o.createdBy ?? TRACK_RECORD_ACTOR;
  if (!archiveChatId(o.channel)) throw new InputError("not_an_archive_channel");
  const out: ChannelTrackRecordResult = { version: TRACK_RECORD_BRIDGE_VERSION, channel: o.channel, liveLabel: o.liveLabel, asOf: o.asOf.toISOString(), status: "NO_HISTORY", evaluation: { runs: [], skippedMixedBatches: 0, series: 0 }, alias: { linked: false, created: false, reason: null }, scorecard: null, trust: trustView((await getSourceTrustAsOf(db, o.liveLabel ?? o.channel, o.asOf)).trust) };
  const batches = rowsOf(await db.execute(sql`select s.batch_id::text as batch_id, count(*) filter (where s.channel_label <> ${o.channel})::int as others from historical_source_records s
    where s.batch_id in (select distinct batch_id from historical_source_records where channel_label = ${o.channel}) group by s.batch_id order by 1`));
  if (batches.length === 0) return out;
  // 1. outcome labels on the stored series
  const { provider, series } = await seriesProvider(db, o.channel);
  out.evaluation.series = series;
  for (const b of batches) {
    if (Number(b["others"]) > 0) { out.evaluation.skippedMixedBatches += 1; continue; }
    try {
      const r = await runEvaluation(db, { scope: { kind: "BATCH", batchId: String(b["batch_id"]) }, provider, createdBy, asOf: o.asOf });
      out.evaluation.runs.push({ batchId: String(b["batch_id"]), runId: r.runId, outcome: r.outcome, labelled: r.counters.evaluated, byOutcome: r.counters.byOutcome });
    } catch (e) { if (e instanceof InputError && e.code === "no_records_in_scope") continue; throw e; }
  }
  // 2. the live identifier, linked explicitly to the archive label (same chat id)
  await registerSources(db, createdBy);
  if (o.liveLabel && o.liveLabel !== o.channel) {
    await registerIdentity(db, o.liveLabel, createdBy);
    try {
      const l = await linkAlias(db, { alias: o.channel, canonical: o.liveLabel, reason: `${TRACK_RECORD_BRIDGE_VERSION}: the archive of Telegram chat ${archiveChatId(o.channel) ?? ""} and its live capture identifier are the same channel (same chat id)`, createdBy });
      out.alias = { linked: true, created: l.created, reason: null };
    } catch (e) { if (!(e instanceof InputError)) throw e; out.alias = { linked: false, created: false, reason: e.code }; }
  }
  // 3. the scorecard and trust tier, point in time
  const source = await resolveSource(db, out.alias.linked && o.liveLabel ? o.liveLabel : o.channel);
  if (!source) return out;
  const sc = await rebuildScorecard(db, source, { asOf: o.asOf, createdBy });
  out.status = "BUILT";
  out.scorecard = { runId: sc.runId, created: sc.created, tier: sc.tier, evaluable: sc.evaluable };
  out.trust = trustView((await getSourceTrustAsOf(db, out.alias.linked && o.liveLabel ? o.liveLabel : o.channel, o.asOf)).trust);
  return out;
}

export interface TrackRecordsReport { version: string; asOf: string; channels: ChannelTrackRecordResult[]; failed: Array<{ channel: string; code: string }>; patterns: { signals: number; patterns: number; metricsRunId: string | null } | null }
/** Rebuilds every given archived channel's track record, then the pattern library and its metrics once. One channel's failure is reported and does not stop the others. */
export async function rebuildTrackRecords(db: Db, o: { channels: ReadonlyArray<{ channel: string; liveLabel: string | null }>; asOf: Date; createdBy?: string }): Promise<TrackRecordsReport> {
  const createdBy = o.createdBy ?? TRACK_RECORD_ACTOR;
  const rep: TrackRecordsReport = { version: TRACK_RECORD_BRIDGE_VERSION, asOf: o.asOf.toISOString(), channels: [], failed: [], patterns: null };
  for (const c of o.channels) {
    try { rep.channels.push(await rebuildChannelTrackRecord(db, { channel: c.channel, liveLabel: c.liveLabel, asOf: o.asOf, createdBy })); }
    catch (e) { rep.failed.push({ channel: c.channel, code: e instanceof InputError ? e.code : "TRACK_RECORD_FAILED" }); }
  }
  if (rep.channels.some((c) => c.status === "BUILT")) {
    const lib = await rebuildPatternLibrary(db, createdBy);
    const m = await rebuildPatternMetrics(db, { asOf: o.asOf, createdBy });
    rep.patterns = { signals: lib.signals, patterns: lib.patterns, metricsRunId: m.runId };
    for (const c of rep.channels) if (c.status === "BUILT") c.trust = trustView((await getSourceTrustAsOf(db, c.alias.linked && c.liveLabel ? c.liveLabel : c.channel, o.asOf)).trust);
  }
  return rep;
}

// ── the channel's measured playbook (the platform owner's decision) ──────────────────────────────────────────────────

const entryKindOf = (e: unknown): ChannelSignal["entryKind"] => {
  const t = typeof e === "object" && e !== null ? String((e as { type?: unknown }).type ?? "") : "";
  return (["above", "below", "at", "near", "range", "market"] as const).find((k) => k === t) ?? "unspecified";
};
const entryRefOf = (e: unknown): number | null => {
  if (typeof e !== "object" || e === null) return null;
  const x = e as { type?: unknown; price?: unknown; low?: unknown; high?: unknown };
  if (x.type === "range") { const l = num(x.low), h = num(x.high); return l !== null && h !== null ? (l + h) / 2 : null; }
  return num(x.price);
};
export interface MeasuredCall { id: string; signalAt: Date; resolvedAt: Date | null; netR: number | null; outcome: string | null; signal: ChannelSignal }
/** The channel's EVALUATED calls (point in time: signalled and resolved by `asOf`), oldest first, with the parsed levels the style profile reads. No message text is read. */
export async function measuredCalls(db: Db, o: { channel: string; asOf: Date; config?: Partial<SignalEvalConfig> }): Promise<MeasuredCall[]> {
  const cfg = resolveSignalEvalConfig(o.config), version = evaluationVersion(cfg);
  const evals = (await listEvaluations(db, { version, channelLabel: o.channel, state: "EVALUATED" })).filter((r) => Date.parse(r.signalAt) <= o.asOf.getTime() && (r.resolvedAt === null || Date.parse(r.resolvedAt) <= o.asOf.getTime()));
  if (evals.length === 0) return [];
  const ids = evals.map((e) => e.normalizedRecordId);
  const levels = new Map(rowsOf(await db.execute(sql`select id::text as id, underlying, option_type, side, entry, stop_loss::text as stop_loss, targets, level_basis from historical_normalized_records where id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)`)).map((r) => [String(r["id"]), r]));
  return evals.map((e) => {
    const n = levels.get(e.normalizedRecordId) ?? {}, ref = entryRefOf(n["entry"]), stop = num(n["stop_loss"]), targets = (Array.isArray(n["targets"]) ? (n["targets"] as unknown[]) : []).map(num).filter((x): x is number => x !== null);
    const risk = ref !== null && stop !== null ? Math.abs(ref - stop) : null, pctOf = (d: number | null): number | null => (d !== null && ref !== null && ref > 0 ? Math.round((d / ref) * 10_000) / 100 : null);
    const side = String(n["side"] ?? "").toLowerCase(), opt = n["option_type"] === "CE" || n["option_type"] === "PE" ? (n["option_type"] as "CE" | "PE") : null;
    const signal: ChannelSignal = {
      id: e.id, at: new Date(e.signalAt), underlying: String(n["underlying"] ?? e.features["underlying"] ?? "UNKNOWN").toUpperCase(), optionType: opt, action: side === "buy" ? "buy" : side === "sell" ? "sell" : null,
      entryKind: entryKindOf(n["entry"]), setup: String(e.features["setup"] ?? "UNKNOWN"), horizon: String(e.features["holding"] ?? "UNKNOWN"), sessionBucket: String(e.features["timeOfDay"] ?? "UNKNOWN"),
      riskProfile: String(e.features["rewardRisk"] ?? "UNKNOWN"), stopPresent: stop !== null, stopDistancePct: pctOf(risk), firstTargetDistancePct: pctOf(targets[0] !== undefined && ref !== null ? Math.abs(targets[0] - ref) : null),
      rewardToRisk: risk && ref !== null ? targets.map((t) => Math.round((Math.abs(t - ref) / risk) * 100) / 100) : [], targetCount: targets.length, levelBasisStated: n["level_basis"] !== null && n["level_basis"] !== undefined,
    };
    return { id: e.id, signalAt: new Date(e.signalAt), resolvedAt: e.resolvedAt ? new Date(e.resolvedAt) : null, netR: e.rMultiple === null ? null : Math.round((e.rMultiple - cfg.costPerTradeR) * 10_000) / 10_000, outcome: e.outcome, signal };
  }).sort((a, b) => a.signalAt.getTime() - b.signalAt.getTime() || (a.id < b.id ? -1 : 1));
}

export interface MeasuredPlaybookPlan { profileCalls: number; profileWindowEnd: string | null; evaluation: PlaybookEvaluation; refusals: string[]; costPerTradeR: number }
/** The out-of-sample evaluation a measured playbook would be activated on (pure over the calls; nothing written). */
export function planMeasuredPlaybook(calls: readonly MeasuredCall[], asOf: Date, costPerTradeR: number): MeasuredPlaybookPlan & { profile: ReturnType<typeof buildChannelProfile> } {
  const k = Math.max(1, Math.floor(calls.length * PLAYBOOK_PROFILE_FRACTION)), head = calls.slice(0, k), end = head[head.length - 1]?.signalAt ?? null;
  const outcomes: LearningOutcome[] = calls.map((c) => ({ id: c.id, at: c.signalAt, outcome: c.netR === null ? "UNRESOLVED" : c.netR > 0 ? "WIN" : c.netR < 0 ? "LOSS" : "BREAKEVEN", rMultiple: c.netR, dims: { underlying: c.signal.underlying } }));
  const oos = end === null ? null : evaluateOutOfSample(outcomes, end, asOf);
  const evaluation: PlaybookEvaluation = oos
    ? { outOfSample: true, resolved: oos.resolved, driftFlag: oos.driftFlag, evaluatedAt: oos.evaluatedAt, metrics: { ...oos.metrics, costPerTradeR, method: MEASURED_PLAYBOOK_VERSION, profileCalls: head.length, profileWindowEnd: end?.toISOString() ?? null } }
    : { outOfSample: true, resolved: 0, driftFlag: false, evaluatedAt: asOf.toISOString(), metrics: { method: MEASURED_PLAYBOOK_VERSION, profileCalls: 0, costPerTradeR } };
  return { profileCalls: head.length, profileWindowEnd: end?.toISOString() ?? null, evaluation, refusals: activationRefusals({ kind: "OWNER", id: "plan" }, evaluation), costPerTradeR, profile: buildChannelProfile(head.map((c) => c.signal)) };
}

export type MeasuredPlaybookOutcome =
  | { status: "ACTIVATED"; playbookId: string; version: number; versionId: string; evaluation: PlaybookEvaluation; profileCalls: number; profileWindowEnd: string | null }
  | { status: "REFUSED"; reasons: string[]; evaluation: PlaybookEvaluation | null; latestVersion: number | null };
/**
 * The platform owner uses the channel's MEASURED playbook (never automatic). `expectedVersion`: the latest version number of the channel's playbook the owner saw (0 = none); a different one
 * refuses (`stale_version`), nothing written. More than one playbook for the channel: refused (which one applies is not known). The activation is the existing one (`transitionVersion`).
 */
export async function activateMeasuredPlaybook(db: Db, o: { channel: string; telegramSourceId: string; ownerId: string; expectedVersion: number; note: string; asOf: Date; config?: Partial<SignalEvalConfig> }): Promise<MeasuredPlaybookOutcome> {
  const cfg = resolveSignalEvalConfig(o.config);
  const books = rowsOf(await db.execute(sql`select p.id::text as id, coalesce((select max(v.version) from playbook_versions v where v.playbook_id = p.id), 0)::int as latest from strategy_playbooks p where p.source_kind = 'TELEGRAM_CHANNEL' and p.telegram_source_id = ${o.telegramSourceId}::uuid order by p.created_at, p.id`));
  if (books.length > 1) return { status: "REFUSED", reasons: ["more_than_one_playbook"], evaluation: null, latestVersion: null };
  const latest = books[0] ? Number(books[0]["latest"]) : 0;
  if (latest !== o.expectedVersion) return { status: "REFUSED", reasons: ["stale_version"], evaluation: null, latestVersion: latest };
  const plan = planMeasuredPlaybook(await measuredCalls(db, { channel: o.channel, asOf: o.asOf, config: cfg }), o.asOf, cfg.costPerTradeR);
  if (plan.refusals.length > 0) return { status: "REFUSED", reasons: plan.refusals, evaluation: plan.evaluation, latestVersion: latest };
  const playbookId = books[0] ? String(books[0]["id"]) : await createPlaybook(db, { sourceKind: "TELEGRAM_CHANNEL", telegramSourceId: o.telegramSourceId, name: `Measured playbook (${o.channel})`.slice(0, 200) });
  const content = buildPlaybookContent(plan.profile);
  const v = await proposeVersion(db, playbookId, { ...content, limitations: [...content.limitations, "HISTORICAL_ASSOCIATION_ONLY", `PROFILE_FROM_OLDEST_${Math.round(PLAYBOOK_PROFILE_FRACTION * 100)}_PERCENT`] }, { kind: "SYSTEM", id: "signal-history" });
  await transitionVersion(db, v.versionId, "EVALUATING", { kind: "SYSTEM", id: "signal-history" }, `${MEASURED_PLAYBOOK_VERSION}: out-of-sample evaluation on ${plan.evaluation.resolved} resolved calls after ${plan.profileWindowEnd ?? "the profile window"}`);
  await transitionVersion(db, v.versionId, "ACTIVE", { kind: "OWNER", id: o.ownerId }, o.note.slice(0, 300), plan.evaluation);
  return { status: "ACTIVATED", playbookId, version: v.version, versionId: v.versionId, evaluation: plan.evaluation, profileCalls: plan.profileCalls, profileWindowEnd: plan.profileWindowEnd };
}

/** The channel playbooks of a live source: the latest version number and the ACTIVE version (with its recorded out-of-sample figures), for the administrator's page. */
export async function channelPlaybookState(db: Db, telegramSourceId: string): Promise<{ playbooks: number; playbookId: string | null; latestVersion: number; active: { version: number; activatedAt: string | null; resolved: number; avgR: number | null; winRate: number | null } | null }> {
  const books = rowsOf(await db.execute(sql`select p.id::text as id, coalesce((select max(v.version) from playbook_versions v where v.playbook_id = p.id), 0)::int as latest from strategy_playbooks p where p.source_kind = 'TELEGRAM_CHANNEL' and p.telegram_source_id = ${telegramSourceId}::uuid order by p.created_at, p.id`));
  const act = rowsOf(await db.execute(sql`select v.version, v.sample_size, v.performance, l.activated_at from strategy_playbooks p join playbook_versions v on v.playbook_id = p.id and v.state = 'ACTIVE'
    left join learning_versions l on l.kind = 'PLAYBOOK' and l.subject_id = p.id and l.version = v.version where p.source_kind = 'TELEGRAM_CHANNEL' and p.telegram_source_id = ${telegramSourceId}::uuid order by p.created_at, p.id limit 1`))[0];
  const perf = (act?.["performance"] ?? {}) as Record<string, unknown>;
  const at = act?.["activated_at"];
  return {
    playbooks: books.length, playbookId: books[0] ? String(books[0]["id"]) : null, latestVersion: books[0] ? Number(books[0]["latest"]) : 0,
    active: act ? { version: Number(act["version"]), activatedAt: at ? new Date(at as string).toISOString() : null, resolved: Number(act["sample_size"]), avgR: num(perf["avgR"]), winRate: num(perf["winRate"]) } : null,
  };
}
