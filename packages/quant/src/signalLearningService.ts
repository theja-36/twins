/**
 * SIGNAL HISTORY: the database side of signalLearning.ts (5 Dec 2026). Reads archived history (historical_* tables) and stored price series, writes evaluations (signal_history_evaluations),
 * price series (signal_history_series / bars) and versioned rule sets (signal_rule_sets / signal_learned_rules, migration 0115). It creates NO signal, options claim, candidate, risk decision,
 * approval, order or position: the only way a learned rule reaches traders is through the opportunity scanner, as an ordinary research candidate, once an administrator has activated its set.
 * Market data comes only from a stored series; the fetch below is given its source (the administrator's read-only Kite in production, a stub in tests) and never invents a bar.
 */
import {
  ensureSeries, evaluatedRecordIds, evaluationSummary, insertBars, insertRuleSet, listEvaluations, loadSeriesForSymbol, writeEvaluation, type EvaluationRow, type RuleSetRow, type SeriesMeta, type SeriesSource, type StoredBar, type Db,
} from "@twins/database";
import { archivedChannelLabels, buildDataset, DatasetError, ensureArchiveBatch, importArchivePage, loadArchivedMessages, type ArchiveMessage, type ArchivePageResult, type Dataset } from "@twins/historical";
import {
  decodeChannel, evaluateCall, evaluationVersion, learnRules, performanceBy, PERFORMANCE_DIMENSIONS, resolveSignalEvalConfig, samplesOf, groupStats,
  type DataNeed, type EvaluatedCall, type GroupStats, type LearningMethod, type LearningResult, type PerformanceDimension, type SignalEvalConfig, type StoredSeries,
} from "./signalLearning";

export interface EvaluationRunReport {
  version: string; channels: number; messages: number; calls: number; inserted: number; updated: number; kept: number; byState: Record<string, number>; waitingFor: Array<{ need: string; count: number }>;
  decode: { originals: number; followUpsLinked: number; claims: number; notEvaluable: number };
}
/** Decode and evaluate every archived call of the given channels (all archived Telegram channels when none is named). Idempotent: a finished row is kept; a WAITING row is retried. */
export async function evaluateArchivedSignals(db: Db, o: { channelLabels?: readonly string[]; asOf: Date; config?: Partial<SignalEvalConfig>; maxCalls?: number }): Promise<EvaluationRunReport> {
  const cfg = resolveSignalEvalConfig(o.config), version = evaluationVersion(cfg);
  const labels = o.channelLabels && o.channelLabels.length ? [...o.channelLabels] : await archivedChannelLabels(db);
  const existing = await evaluatedRecordIds(db, version), seriesCache = new Map<string, StoredSeries[]>();
  const rep: EvaluationRunReport = { version, channels: labels.length, messages: 0, calls: 0, inserted: 0, updated: 0, kept: 0, byState: {}, waitingFor: [], decode: { originals: 0, followUpsLinked: 0, claims: 0, notEvaluable: 0 } };
  let budget = Math.max(1, Math.min(o.maxCalls ?? 50_000, 200_000));
  const seriesOf = async (symbol: string): Promise<StoredSeries[]> => {
    const k = symbol.toUpperCase(); const hit = seriesCache.get(k); if (hit) return hit;
    const got = (await loadSeriesForSymbol(db, k)).map(({ series, bars }) => ({ id: series.id, kind: series.kind, symbol: series.symbol, market: series.market, strike: series.strike, optionType: series.optionType, expiry: series.expiry, intervalSeconds: series.intervalSeconds, allowedGapSeconds: series.allowedGapSeconds, bars: bars.map((b) => ({ ts: b.ts, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume, openInterest: b.openInterest, impliedVolatility: null })) }));
    seriesCache.set(k, got); return got;
  };
  const tally = (w: "INSERTED" | "UPDATED" | "KEPT"): void => { if (w === "INSERTED") rep.inserted++; else if (w === "UPDATED") rep.updated++; else rep.kept++; };
  for (const label of labels) {
    const views = await loadArchivedMessages(db, [label]);
    rep.messages += views.length;
    const byId = new Map(views.map((v) => [v.messageId, v]));
    const decoded = decodeChannel(label, views.map((v) => ({ messageId: v.messageId, at: v.at, editedAt: v.editedAt, replyTo: v.replyTo, text: v.text })), cfg.defaultMarket);
    rep.decode.originals += decoded.stats.originals; rep.decode.followUpsLinked += decoded.stats.followUpsLinked; rep.decode.claims += decoded.stats.claims; rep.decode.notEvaluable += decoded.notEvaluable.length;
    for (const n of decoded.notEvaluable) {
      const v = byId.get(n.messageId); if (!v?.normalizedRecordId || existing.has(v.normalizedRecordId)) continue;
      tally(await writeEvaluation(db, { normalizedRecordId: v.normalizedRecordId, sourceRecordId: v.sourceRecordId, channelLabel: label, messageAt: v.at, signalAt: v.editedAt ?? v.at, version, state: "NOT_EVALUABLE", outcome: null, reason: n.reason, rMultiple: null, holdingMinutes: null, resolvedAt: null, features: { channel: label }, dataNeeded: null, seriesId: null, detail: {} }));
    }
    for (const c of decoded.calls) {
      const v = byId.get(c.messageId); if (!v?.normalizedRecordId) continue;
      const prior = existing.get(v.normalizedRecordId);
      if (prior === "EVALUATED" || prior === "NOT_EVALUABLE") { rep.kept++; continue; }
      if (budget-- <= 0) break;
      rep.calls++;
      const e = evaluateCall(c, label, await seriesOf(c.record.underlying ?? ""), cfg, o.asOf);
      tally(await writeEvaluation(db, { normalizedRecordId: v.normalizedRecordId, sourceRecordId: v.sourceRecordId, channelLabel: label, messageAt: v.at, signalAt: c.signalAt, version, state: e.state, outcome: e.outcome, reason: e.reason, rMultiple: e.rMultiple, holdingMinutes: e.holdingMinutes, resolvedAt: e.resolvedAt, features: e.features, dataNeeded: e.dataNeeded as unknown as Record<string, unknown> | null, seriesId: e.seriesId, detail: e.detail }));
    }
  }
  const s = await evaluationSummary(db, version);
  rep.byState = s.byState; rep.waitingFor = s.waitingFor;
  return rep;
}

const toCall = (r: EvaluationRow): EvaluatedCall => ({ id: r.id, signalAt: new Date(r.signalAt), resolvedAt: r.resolvedAt ? new Date(r.resolvedAt) : null, outcome: r.outcome, rMultiple: r.rMultiple, state: r.state, features: { channel: r.channelLabel, ...r.features } });
export interface PerformanceReport { version: string; costPerTradeR: number; overall: GroupStats; byState: Record<string, number>; waitingFor: Array<{ need: string; count: number }>; byOutcome: Record<string, number>; dimensions: Partial<Record<PerformanceDimension, GroupStats[]>>; notes: string[] }
export async function signalPerformance(db: Db, o: { config?: Partial<SignalEvalConfig>; channelLabel?: string; dimensions?: readonly PerformanceDimension[] } = {}): Promise<PerformanceReport> {
  const cfg = resolveSignalEvalConfig(o.config), version = evaluationVersion(cfg);
  const rows = await listEvaluations(db, { version, ...(o.channelLabel ? { channelLabel: o.channelLabel } : {}) }), calls = rows.map(toCall);
  const s = await evaluationSummary(db, version), byOutcome: Record<string, number> = {};
  for (const r of rows) if (r.outcome) byOutcome[r.outcome] = (byOutcome[r.outcome] ?? 0) + 1;
  const dims = o.dimensions && o.dimensions.length ? o.dimensions : PERFORMANCE_DIMENSIONS;
  return {
    version, costPerTradeR: cfg.costPerTradeR, overall: groupStats("ALL", calls, cfg.costPerTradeR), byState: s.byState, waitingFor: s.waitingFor, byOutcome,
    dimensions: Object.fromEntries(dims.map((d) => [d, performanceBy(d, calls, cfg.costPerTradeR)])),
    notes: [
      "Historical association only: past results of a channel's calls, scored on stored market data. Not a forecast.",
      `Win rate and expectancy are over TRADED calls (the entry was reached), net of ${cfg.costPerTradeR}R per trade; reliability grades the number of traded calls (fewer than 10 is INSUFFICIENT).`,
      "A call waiting for market data is not counted until its series is stored; nothing is estimated in its place.",
    ],
  };
}

export type LearnOutcome = { status: "CREATED" | "UNCHANGED"; ruleSet: RuleSetRow; result: LearningResult } | { status: "REFUSED"; reason: string; result: LearningResult };
/** Learns a new rule-set version from the evaluated history. A set is stored only when there is enough history for a holdout; re-learning unchanged history returns the existing set. */
export async function learnSignalRules(db: Db, o: { createdBy: string; method?: Partial<LearningMethod>; config?: Partial<SignalEvalConfig> }): Promise<LearnOutcome> {
  const cfg = resolveSignalEvalConfig(o.config), version = evaluationVersion(cfg);
  const calls = (await listEvaluations(db, { version, state: "EVALUATED" })).map(toCall);
  const result = learnRules(samplesOf(calls, o.method?.costPerTradeR ?? cfg.costPerTradeR), { costPerTradeR: cfg.costPerTradeR, ...(o.method ?? {}) });
  if (result.refusal) return { status: "REFUSED", reason: result.refusal, result };
  const at = (s: string | null): Date | null => (s ? new Date(s) : null);
  const stored = await insertRuleSet(db, {
    algorithmVersion: result.algorithmVersion, method: { ...result.method, evaluationVersion: version, features: "learned-rule-features-v1" } as unknown as Record<string, unknown>,
    summary: { samples: result.samples, train: result.train, holdout: result.holdout, embargoed: result.embargoed, candidatesConsidered: result.candidatesConsidered, storedRules: result.rules.length, validated: result.rules.filter((r) => r.status === "VALIDATED").length },
    contentSha256: result.contentSha256, samples: result.samples, trainFrom: at(result.train.from), trainTo: at(result.train.to), holdoutFrom: at(result.holdout.from), holdoutTo: at(result.holdout.to), createdBy: o.createdBy,
    rules: result.rules.map((r) => ({ ruleKey: r.ruleKey, conditions: r.conditions as Record<string, string>, status: r.status, reasons: r.reasons, train: r.train as unknown as Record<string, unknown>, holdout: r.holdout as unknown as Record<string, unknown> })),
  });
  return { status: stored.status, ruleSet: stored.ruleSet, result };
}

// ── market data ───────────────────────────────────────────────────────────────────────────────────────────────
export interface MarketDataNeed { kind: DataNeed["kind"]; symbol: string; market: string | null; strike: number | null; optionType: "CE" | "PE" | null; expiry: string | null; from: string; to: string; calls: number; source: "KITE_READONLY" | "FILE_UPLOAD"; label: string }
export async function marketDataNeeds(db: Db, o: { config?: Partial<SignalEvalConfig> } = {}): Promise<MarketDataNeed[]> {
  const version = evaluationVersion(resolveSignalEvalConfig(o.config));
  const rows = await listEvaluations(db, { version, state: "WAITING_MARKET_DATA" });
  const m = new Map<string, MarketDataNeed>();
  for (const r of rows) {
    const d = r.dataNeeded as unknown as DataNeed | null; if (!d) continue;
    const k = [d.kind, d.symbol, d.strike ?? "", d.optionType ?? "", d.expiry ?? ""].join("|"), cur = m.get(k);
    if (!cur) m.set(k, { kind: d.kind, symbol: d.symbol, market: d.market, strike: d.strike, optionType: d.optionType, expiry: d.expiry, from: d.from, to: d.to, calls: 1, source: d.source, label: d.label });
    else { cur.calls++; if (d.from < cur.from) cur.from = d.from; if (d.to > cur.to) cur.to = d.to; }
  }
  return [...m.values()].sort((a, b) => b.calls - a.calls || a.label.localeCompare(b.label));
}
export interface BarsIn { t: string; o: number; h: number; l: number; c: number; v?: number | null; oi?: number | null }
const barsOf = (rows: readonly BarsIn[]): StoredBar[] => rows.map((b) => ({ ts: new Date(b.t), open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v ?? null, openInterest: b.oi ?? null }))
  .filter((b) => Number.isFinite(b.ts.getTime()) && [b.open, b.high, b.low, b.close].every((x) => Number.isFinite(x) && x >= 0) && b.high >= b.low && b.open >= b.low && b.open <= b.high && b.close >= b.low && b.close <= b.high);
/** Stores one series' bars (append-only; a bar already stored for the instant is kept). Malformed bars are counted and dropped, never repaired. */
export async function storeSeriesBars(db: Db, o: { meta: SeriesMeta; source: SeriesSource; createdBy: string; bars: readonly BarsIn[] }): Promise<{ seriesId: string; inserted: number; ignored: number; rejected: number }> {
  const good = barsOf(o.bars), seriesId = await ensureSeries(db, o.meta, o.source, o.createdBy), r = await insertBars(db, seriesId, good);
  return { seriesId, inserted: r.inserted, ignored: r.ignored, rejected: o.bars.length - good.length };
}
export const INDEX_BAR_INTERVAL_SECONDS = 900;
/** Kite's longest span for 15-minute bars is 200 days per request; requests are split below it. */
const SPAN_MS = 190 * 86_400_000;
export interface IndexBarsFetch { (q: { instrument: string; intervalSeconds: number; from: Date; to: Date }): Promise<BarsIn[]> }
export interface FetchReport { requested: number; stored: number; ignored: number; failed: Array<{ symbol: string; code: string }>; skipped: Array<{ label: string; reason: string }> }
/**
 * Fetches the index bars the waiting calls need through the given source (the administrator's read-only Kite: NIFTY, BANKNIFTY, SENSEX only; expired option contracts are not available from
 * Kite and stay waiting for an uploaded file). At most `maxRequests` requests; a failure stops that symbol and is reported with the source's code only.
 */
export async function fetchNeededIndexBars(db: Db, o: { fetch: IndexBarsFetch; now: Date; maxRequests?: number; createdBy: string; config?: Partial<SignalEvalConfig> }): Promise<FetchReport> {
  const rep: FetchReport = { requested: 0, stored: 0, ignored: 0, failed: [], skipped: [] };
  let left = Math.max(1, Math.min(o.maxRequests ?? 12, 60));
  for (const n of await marketDataNeeds(db, o.config ? { config: o.config } : {})) {
    if (n.source !== "KITE_READONLY" || n.kind !== "INDEX_OR_EQUITY_PRICE") { rep.skipped.push({ label: n.label, reason: n.kind === "OPTION_PREMIUM" ? "EXPIRED_OPTION_HISTORY_NOT_AVAILABLE_FROM_KITE_UPLOAD_A_FILE" : "NOT_A_KITE_INDEX_UPLOAD_A_FILE" }); continue; }
    const market = n.symbol === "SENSEX" ? "BSE" : "NSE", instrument = `${market}:${n.symbol}`;
    const from = new Date(Date.parse(n.from) - 86_400_000), to = new Date(Math.min(Date.parse(n.to) + 86_400_000, o.now.getTime()));
    for (let a = from.getTime(); a < to.getTime() && left > 0; a += SPAN_MS) {
      left--; rep.requested++;
      try {
        const bars = await o.fetch({ instrument, intervalSeconds: INDEX_BAR_INTERVAL_SECONDS, from: new Date(a), to: new Date(Math.min(a + SPAN_MS, to.getTime())) });
        const s = await storeSeriesBars(db, { meta: { kind: "underlying_price", symbol: n.symbol, market, strike: null, optionType: null, expiry: null, intervalSeconds: INDEX_BAR_INTERVAL_SECONDS, allowedGapSeconds: 4 * 86_400 }, source: "KITE_READONLY", createdBy: o.createdBy, bars });
        rep.stored += s.inserted; rep.ignored += s.ignored;
      } catch (e) { rep.failed.push({ symbol: n.symbol, code: e instanceof Error && /^[A-Z_]{2,40}$/.test(e.message) ? e.message : "FETCH_FAILED" }); break; }
    }
    if (left <= 0) break;
  }
  return rep;
}


// ── the archive import, for the API's internal capture endpoint (research storage only: the historical archive tables) ──
export type { ArchiveMessage } from "@twins/historical";
/** One archive page into the historical archive tables (the job's import batch is created on its first page). Never telegram_messages, never the outbox. */
export async function storeArchivePage(db: Db, o: { jobId: string; chatId: string; batchId: string | null; messages: readonly ArchiveMessage[]; defaultMarket: string; now: Date }): Promise<ArchivePageResult> {
  const batchId = o.batchId ?? await ensureArchiveBatch(db, { jobId: o.jobId, chatId: o.chatId, defaultMarket: o.defaultMarket });
  return importArchivePage(db, { batchId, jobId: o.jobId, chatId: o.chatId, messages: o.messages, defaultMarket: o.defaultMarket, now: o.now });
}
/** Validates a twins-historical-bars-v1 document strictly (the outcome evaluator's own parser); throws with a code on the first problem. */
export function validateBarsDataset(raw: unknown): Dataset {
  try { return buildDataset(raw, "0".repeat(64)); } catch (e) { if (e instanceof DatasetError) throw new BarsDatasetInvalid(`${e.code}${e.where ? `:${e.where}` : ""}`.slice(0, 120)); throw new BarsDatasetInvalid("dataset_invalid"); }
}
export class BarsDatasetInvalid extends Error { constructor(readonly code: string) { super(code); this.name = "BarsDatasetInvalid"; } }
