/**
 * SIGNAL HISTORY: DECODE, EVALUATE, MEASURE, LEARN (5 Dec 2026). PURE functions; the database side is signalLearningService.ts.
 *
 * DECODE    The archived messages of a channel go through the EXISTING reconstruction (`reconstructSignals`: the deterministic parser, follow-up wording, reply links, duplicates, late edits).
 *           Every ORIGINAL call is a historical claim, never a live candidate.
 * EVALUATE  Each call is scored with the EXISTING outcome evaluator (`evaluateOutcome`, @twins/historical) on a STORED price series (the administrator's read-only Kite bars, or an uploaded file):
 *           only bars that start after the call became known (its edit time when edited), a stated contract expiry / timeframe / the horizon as the end, the stop first when one bar holds both
 *           (`conservative`). A channel's CANCELLATION or EXIT ends the window at that message; a call cancelled before its entry is CANCELLED_BEFORE_ENTRY. Stop and target updates are recorded and
 *           not applied (the call is scored on what it first said). When the series it needs is missing or does not cover the window yet, the call WAITS and names the series: no price is ever
 *           invented. A call edited more than two minutes after posting, a duplicate, an incomplete or ambiguous call, and an option SELL (open or close cannot be told) are NOT_EVALUABLE with the reason.
 * MEASURE   Realised R per traded call: the highest target reached before the stop (|T - entry| / |entry - stop|), -1 at the stop, the close at the end of the window when neither; a cost of
 *           `costPerTradeR` is taken from every trade. Win rate (with its Wilson 95% interval), expectancy, profit factor, sample size and a reliability grade per channel and per pattern.
 * LEARN     Candidate rules are conjunctions of 1-3 of the scanner's own features (learnedRules.ts in @twins/opportunity: direction, entry style, time of day, reward:risk, underlying). The traded
 *           calls are split IN TIME: the oldest (1 - holdoutFraction) train, the newest are the HOLDOUT, and training calls still open at the holdout start are dropped (embargo). A rule is VALIDATED
 *           only if, on the TRAINING calls, it has at least `minTrainTrades`, an expectancy of at least `minTrainExpectancyR` with a one-sided lower bound above zero, and a positive expectancy in
 *           most walk-forward folds; and then, on the HOLDOUT it never saw, at least `minHoldoutTrades`, a positive expectancy and at least `minHoldoutRetention` of the training expectancy.
 *           Everything else is REJECTED with its reasons and kept for inspection. HISTORICAL ASSOCIATION ONLY: no claim about the future, no causal claim.
 */
import { createHash } from "node:crypto";
import { evaluateOutcome, wilsonInterval, type Bar, type EvalSignal, type OutcomeResult, type Series as HistSeries } from "@twins/historical";
import { RULE_FEATURES, entryStyleOf, rewardRiskBucketOf, ruleKeyOf, timeOfDayIst, type RuleFeature } from "@twins/opportunity";
import { reconstructSignals, SIGNAL_FORMAT, type EntrySpec, type OriginalRecord, type ReconstructedMessage } from "./signals";

export const SIGNAL_EVALUATION_ALGORITHM = "signal-history-eval-v1";
export const SIGNAL_LEARNING_ALGORITHM = "signal-rule-learning-v1";
export const PERFORMANCE_DIMENSIONS = ["channel", "instrumentType", "setup", "timeOfDay", "rewardRisk", "holding", "direction", "underlying"] as const;
export type PerformanceDimension = (typeof PERFORMANCE_DIMENSIONS)[number];
const INDICES = new Set(["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX", "BANKEX"]);
const sha = (s: string): string => createHash("sha256").update(s).digest("hex");
const r4 = (x: number): number => Math.round(x * 10_000) / 10_000;

// ── evaluation configuration ─────────────────────────────────────────────────────────────────────────────────
export interface SignalEvalConfig { horizonDays: number; intrabarPolicy: "conservative" | "unverifiable"; costPerTradeR: number; defaultMarket: string }
export const DEFAULT_SIGNAL_EVAL_CONFIG: SignalEvalConfig = { horizonDays: 10, intrabarPolicy: "conservative", costPerTradeR: 0.05, defaultMarket: "NSE" };
/** The version a row is written under: the algorithm, plus a hash of any non-default configuration (two configurations never mix in one table of numbers). */
export function evaluationVersion(c: SignalEvalConfig): string {
  const d = DEFAULT_SIGNAL_EVAL_CONFIG;
  if (c.horizonDays === d.horizonDays && c.intrabarPolicy === d.intrabarPolicy && c.costPerTradeR === d.costPerTradeR && c.defaultMarket === d.defaultMarket) return SIGNAL_EVALUATION_ALGORITHM;
  return `${SIGNAL_EVALUATION_ALGORITHM}+${sha(JSON.stringify(c)).slice(0, 8)}`;
}
export function resolveSignalEvalConfig(o: Partial<SignalEvalConfig> = {}): SignalEvalConfig {
  const c = { ...DEFAULT_SIGNAL_EVAL_CONFIG, ...o };
  if (!Number.isInteger(c.horizonDays) || c.horizonDays < 1 || c.horizonDays > 60) throw new Error("horizonDays must be 1-60");
  if (c.intrabarPolicy !== "conservative" && c.intrabarPolicy !== "unverifiable") throw new Error("intrabarPolicy must be conservative or unverifiable");
  if (!(c.costPerTradeR >= 0 && c.costPerTradeR <= 1)) throw new Error("costPerTradeR must be 0-1");
  if (!/^[A-Z]{2,10}$/.test(c.defaultMarket)) throw new Error("defaultMarket must be an exchange code");
  return c;
}

// ── decode ────────────────────────────────────────────────────────────────────────────────────────────────────
export interface ArchivedMessage { messageId: string; at: Date; editedAt: Date | null; replyTo: string | null; text: string }
export interface DecodedCall { messageId: string; message: ReconstructedMessage; record: OriginalRecord; signalAt: Date; endAt: Date | null; endReason: "CANCELLATION" | "EXIT" | null; updatesNotApplied: string[] }
export interface DecodeResult { calls: DecodedCall[]; notEvaluable: Array<{ messageId: string; reason: string }>; stats: { messages: number; originals: number; followUpsLinked: number; claims: number } }
const CHUNK = 15_000, CONTEXT_MS = 5 * 86_400_000;
/** Decodes a channel's archived messages (oldest first) with the existing reconstruction, in chunks of 15,000 with five days of context so a follow-up near a chunk edge still finds its call. */
export function decodeChannel(label: string, messages: readonly ArchivedMessage[], defaultMarket: string): DecodeResult {
  const out: DecodeResult = { calls: [], notEvaluable: [], stats: { messages: messages.length, originals: 0, followUpsLinked: 0, claims: 0 } };
  const market = defaultMarket === "NSE" || defaultMarket === "BSE" ? defaultMarket : null;
  for (let start = 0; start < messages.length; start += CHUNK) {
    const own = messages.slice(start, start + CHUNK), ownIds = new Set(own.map((m) => m.messageId));
    const firstAt = own[0]?.at.getTime() ?? 0, context = messages.slice(0, start).filter((m) => m.at.getTime() >= firstAt - CONTEXT_MS).slice(-4_000);
    const tail = messages.slice(start + CHUNK).filter((m) => m.at.getTime() <= (own[own.length - 1]?.at.getTime() ?? 0) + CONTEXT_MS).slice(0, 1_000); // follow-ups of the chunk's last calls
    const all = [...context, ...own, ...tail].filter((m) => m.text.trim() !== "");
    if (all.length === 0) continue;
    const set = reconstructSignals({
      name: "archived channel history", sourceKind: "STRUCTURED", sourceLabel: label.slice(0, 120), provenance: "REAL", permissionNote: "archived history of a channel the owner follows (owner request, 5 Dec 2026)", defaultMarket: market,
      content: { format: SIGNAL_FORMAT, messages: all.map((m) => ({ ref: m.messageId, at: m.at.toISOString(), ...(m.editedAt ? { editedAt: m.editedAt.toISOString() } : {}), ...(m.replyTo ? { replyTo: m.replyTo } : {}), text: m.text })) },
    });
    for (const m of set.messages) {
      if (!ownIds.has(m.sourceRef)) continue;
      if (m.record.kind === "FOLLOW_UP") { if (m.rootRef !== null) out.stats.followUpsLinked++; if (m.relation === "OUTCOME_CLAIM") out.stats.claims++; continue; }
      if (m.relation !== "ORIGINAL" || m.record.kind !== "ORIGINAL") continue;
      out.stats.originals++;
      const rec = m.record;
      if (m.state === "DUPLICATE") { out.notEvaluable.push({ messageId: m.sourceRef, reason: "DUPLICATE_OF_EARLIER_CALL" }); continue; }
      if (rec.editedLate) { out.notEvaluable.push({ messageId: m.sourceRef, reason: "EDITED_AFTER_POSTING" }); continue; }
      if (m.state === "NEEDS_REVIEW" || m.state === "PARTIALLY_PARSED" || m.state === "INVALID") { out.notEvaluable.push({ messageId: m.sourceRef, reason: m.state === "PARTIALLY_PARSED" ? `INCOMPLETE_${(rec.missing[0] ?? "FIELDS").toUpperCase()}` : m.state }); continue; }
      const end = rec.updates.find((u) => u.relation === "CANCELLATION" || u.relation === "EXIT");
      out.calls.push({
        messageId: m.sourceRef, message: m, record: rec, signalAt: new Date(m.editedAt ?? m.messageAt), endAt: end ? new Date(end.at) : null, endReason: end ? (end.relation as "CANCELLATION" | "EXIT") : null,
        updatesNotApplied: rec.updates.filter((u) => u.relation !== "CANCELLATION" && u.relation !== "EXIT" && u.relation !== "OUTCOME_CLAIM").map((u) => u.relation),
      });
    }
  }
  return out;
}

// ── features ──────────────────────────────────────────────────────────────────────────────────────────────────
const entryRefOf = (e: EntrySpec | null): number | null => (!e ? null : e.type === "range" ? (e.low + e.high) / 2 : e.type === "market" ? null : e.price);
export function callFeatures(c: DecodedCall, channel: string): Record<string, string> {
  const r = c.record, option = r.instrumentType === "option", buy = r.side === "BUY";
  const direction = option ? (buy && r.optionType === "CE" ? "BULLISH" : buy && r.optionType === "PE" ? "BEARISH" : "UNKNOWN") : r.side === "BUY" ? "BULLISH" : r.side === "SELL" ? "BEARISH" : "UNKNOWN";
  const levelsRise = option ? (buy ? true : null) : r.side === null ? null : buy;
  const underlying = (r.underlying ?? "UNKNOWN").toUpperCase();
  return {
    channel, direction, entryStyle: entryStyleOf(r.entry?.type ?? null, levelsRise), timeOfDay: timeOfDayIst(c.signalAt), rewardRisk: rewardRiskBucketOf(entryRefOf(r.entry), r.stopLoss, r.targets[0] ?? null, levelsRise),
    underlying, instrumentType: option ? "OPTION" : INDICES.has(underlying) ? "INDEX" : "EQUITY", setup: entryStyleOf(r.entry?.type ?? null, levelsRise),
  };
}
export const holdingBucket = (minutes: number | null): string => (minutes === null ? "NOT_TRADED" : minutes < 30 ? "LT_30M" : minutes < 120 ? "30M_2H" : minutes < 1440 ? "2H_1D" : minutes < 4320 ? "1D_3D" : "GT_3D");

// ── evaluate one call ────────────────────────────────────────────────────────────────────────────────────────
export interface StoredSeries { id: string; kind: "equity_price" | "underlying_price" | "option_premium"; symbol: string; market: string | null; strike: number | null; optionType: "CE" | "PE" | null; expiry: string | null; intervalSeconds: number; allowedGapSeconds: number; bars: Bar[] }
export type NeedKind = "INDEX_OR_EQUITY_PRICE" | "OPTION_PREMIUM";
export interface DataNeed { kind: NeedKind; symbol: string; market: string | null; strike: number | null; optionType: "CE" | "PE" | null; expiry: string | null; from: string; to: string; label: string; source: "KITE_READONLY" | "FILE_UPLOAD" }
export interface CallEvaluation {
  state: "EVALUATED" | "WAITING_MARKET_DATA" | "NOT_EVALUABLE"; outcome: string | null; reason: string | null; rMultiple: number | null; holdingMinutes: number | null; resolvedAt: Date | null;
  features: Record<string, string>; dataNeeded: DataNeed | null; seriesId: string | null; detail: Record<string, unknown>;
}
const WAIT_REASONS = new Set(["NO_MARKET_DATA", "OPTION_PREMIUM_DATA_MISSING", "NO_MARKET_DATA_IN_WINDOW", "INSUFFICIENT_COVERAGE", "ONLY_FUTURE_DATA"]);
const KITE_INDEX = new Set(["NIFTY", "BANKNIFTY", "SENSEX"]);
function toEvalSignal(c: DecodedCall, cfg: SignalEvalConfig): EvalSignal {
  const r = c.record;
  const minutes = c.endAt ? Math.max(1, Math.floor((c.endAt.getTime() - c.signalAt.getTime()) / 60_000)) : null;
  return {
    side: r.side ? r.side.toLowerCase() : null, instrumentType: r.instrumentType, underlying: r.underlying, market: r.market ?? cfg.defaultMarket, entry: r.entry as EvalSignal["entry"], stopLoss: r.stopLoss, targets: r.targets,
    optionType: r.optionType, strike: r.strike, expiryDate: r.expiryDate, levelBasis: r.levelBasis, intent: null, timeValidity: minutes !== null ? `${minutes} min` : r.timeValidity, signalTime: c.signalAt,
  };
}
export function pickSeries(c: DecodedCall, all: readonly StoredSeries[]): StoredSeries | null {
  const r = c.record, u = (r.underlying ?? "").toUpperCase();
  const ok = r.instrumentType === "option"
    ? all.filter((s) => s.kind === "option_premium" && s.symbol === u && s.strike === r.strike && s.optionType === r.optionType && s.expiry === r.expiryDate)
    : all.filter((s) => (s.kind === "equity_price" || s.kind === "underlying_price") && s.symbol === u);
  const covering = ok.filter((s) => s.bars.length > 0 && s.bars[0] !== undefined && s.bars[0].ts.getTime() <= c.signalAt.getTime() + s.allowedGapSeconds * 1000);
  return [...(covering.length ? covering : ok)].sort((a, b) => a.intervalSeconds - b.intervalSeconds)[0] ?? null;
}
function needOf(c: DecodedCall, result: OutcomeResult, cfg: SignalEvalConfig): DataNeed {
  const r = c.record, u = (r.underlying ?? "UNKNOWN").toUpperCase(), option = r.instrumentType === "option";
  const end = typeof result.window["validityEnd"] === "string" ? (result.window["validityEnd"] as string) : new Date(c.signalAt.getTime() + cfg.horizonDays * 86_400_000).toISOString();
  return option
    ? { kind: "OPTION_PREMIUM", symbol: u, market: r.market, strike: r.strike, optionType: r.optionType, expiry: r.expiryDate, from: c.signalAt.toISOString(), to: end, label: `${u} ${String(r.strike)} ${String(r.optionType)} ${String(r.expiryDate)} premium bars`, source: "FILE_UPLOAD" }
    : { kind: "INDEX_OR_EQUITY_PRICE", symbol: u, market: r.market, strike: null, optionType: null, expiry: null, from: c.signalAt.toISOString(), to: end, label: `${u} price bars`, source: KITE_INDEX.has(u) ? "KITE_READONLY" : "FILE_UPLOAD" };
}
/** Realised R of a traded call (null when it was not traded), and when it resolved. */
export function realised(result: OutcomeResult, sig: EvalSignal, series: StoredSeries | null): { r: number | null; resolvedAt: Date | null; holdingMinutes: number | null } {
  const o = result.finalOutcome;
  if (!["WIN_T1", "WIN_T2", "WIN_T3", "LOSS_SL", "EXPIRED_AFTER_ENTRY"].includes(o)) return { r: null, resolvedAt: null, holdingMinutes: null };
  const e = sig.entry, long = sig.side === "buy", stop = sig.stopLoss as number;
  const entryBar = (result.evidence["entryBar"] ?? null) as { open?: number } | null;
  const ref = !e ? null : e.type === "range" ? ((e.low as number) + (e.high as number)) / 2 : e.type === "market" ? (entryBar?.open ?? null) : (e.price ?? null);
  const entryAt = result.entry.firstTouchAt ? Date.parse(result.entry.firstTouchAt) : null;
  if (ref === null || entryAt === null || ref === stop) return { r: null, resolvedAt: null, holdingMinutes: null };
  const risk = Math.abs(ref - stop);
  let r: number, at: number;
  if (o === "LOSS_SL") { r = -1; at = result.stopLoss.firstTouchAt ? Date.parse(result.stopLoss.firstTouchAt) : entryAt; }
  else if (o === "EXPIRED_AFTER_ENTRY") {
    const last = typeof result.window["lastBarScanned"] === "string" ? Date.parse(result.window["lastBarScanned"] as string) : null, bar = last !== null && series ? series.bars.find((b) => b.ts.getTime() === last) : undefined;
    if (!bar || !series) return { r: null, resolvedAt: null, holdingMinutes: null };
    r = ((long ? bar.close - ref : ref - bar.close) / risk); at = last as number + series.intervalSeconds * 1000;
  } else {
    const k = Number(o.slice(-1)), t = result.targets[k - 1];
    if (!t || t.price === null) return { r: null, resolvedAt: null, holdingMinutes: null };
    r = Math.abs(t.price - ref) / risk; at = t.firstTouchAt ? Date.parse(t.firstTouchAt) : entryAt;
  }
  return { r: r4(r), resolvedAt: new Date(at), holdingMinutes: Math.max(0, Math.round((at - entryAt) / 60_000)) };
}
export function evaluateCall(c: DecodedCall, channel: string, series: readonly StoredSeries[], cfg: SignalEvalConfig, asOf: Date): CallEvaluation {
  const features = callFeatures(c, channel), sig = toEvalSignal(c, cfg), picked = pickSeries(c, series);
  const detail: Record<string, unknown> = { endReason: c.endReason, endAt: c.endAt?.toISOString() ?? null, updatesNotApplied: c.updatesNotApplied, confidence: c.message.confidence, reconstruction: c.message.state };
  const result = evaluateOutcome(sig, { horizonDays: cfg.horizonDays, intrabarPolicy: cfg.intrabarPolicy, tzOffsetMinutes: null, nearTolerancePct: null, evaluatedAt: asOf },
    picked ? { series: { key: { kind: picked.kind, symbol: picked.symbol, market: picked.market, strike: picked.strike, optionType: picked.optionType, expiry: picked.expiry }, intervalSeconds: picked.intervalSeconds, allowedGapSeconds: picked.allowedGapSeconds, bars: picked.bars, sha256: picked.id } satisfies HistSeries, underlyingAvailable: false }
      : { series: null, underlyingAvailable: series.some((s) => s.kind !== "option_premium" && s.symbol === (c.record.underlying ?? "").toUpperCase()) });
  detail["primaryReason"] = result.primaryReason; detail["dataQuality"] = result.dataQuality;
  if (result.finalOutcome === "INVALID_SIGNAL") return { state: "NOT_EVALUABLE", outcome: null, reason: result.primaryReason, rMultiple: null, holdingMinutes: null, resolvedAt: null, features: { ...features, holding: "NOT_TRADED" }, dataNeeded: null, seriesId: null, detail };
  if (result.finalOutcome === "UNVERIFIABLE") {
    // the channel withdrew / exited the call before one complete bar of a series that does continue: what happened inside that bar cannot be told, and waiting would never help
    if (c.endAt && result.primaryReason === "NO_MARKET_DATA_IN_WINDOW" && picked && picked.bars.some((b) => b.ts.getTime() >= (c.endAt as Date).getTime())) return { state: "NOT_EVALUABLE", outcome: null, reason: "ENDED_WITHIN_FIRST_BAR", rMultiple: null, holdingMinutes: null, resolvedAt: null, features: { ...features, holding: "NOT_TRADED" }, dataNeeded: null, seriesId: picked.id, detail };
    if (result.primaryReason !== null && WAIT_REASONS.has(result.primaryReason)) return { state: "WAITING_MARKET_DATA", outcome: null, reason: result.primaryReason, rMultiple: null, holdingMinutes: null, resolvedAt: null, features: { ...features, holding: "NOT_TRADED" }, dataNeeded: needOf(c, result, cfg), seriesId: picked?.id ?? null, detail };
    return { state: "NOT_EVALUABLE", outcome: null, reason: result.primaryReason, rMultiple: null, holdingMinutes: null, resolvedAt: null, features: { ...features, holding: "NOT_TRADED" }, dataNeeded: null, seriesId: picked?.id ?? null, detail };
  }
  const cancelledBeforeEntry = c.endReason !== null && (result.finalOutcome === "EXPIRED_NO_ENTRY" || result.finalOutcome === "NO_ENTRY");
  const real = realised(result, sig, picked);
  if (["WIN_T1", "WIN_T2", "WIN_T3", "LOSS_SL", "EXPIRED_AFTER_ENTRY"].includes(result.finalOutcome) && real.r === null) return { state: "NOT_EVALUABLE", outcome: null, reason: "REALISED_R_UNREADABLE", rMultiple: null, holdingMinutes: null, resolvedAt: null, features: { ...features, holding: "NOT_TRADED" }, dataNeeded: null, seriesId: picked?.id ?? null, detail };
  return {
    state: "EVALUATED", outcome: cancelledBeforeEntry ? "CANCELLED_BEFORE_ENTRY" : result.finalOutcome, reason: result.primaryReason, rMultiple: real.r, holdingMinutes: real.holdingMinutes, resolvedAt: real.resolvedAt,
    features: { ...features, holding: holdingBucket(real.holdingMinutes) }, dataNeeded: null, seriesId: picked?.id ?? null, detail,
  };
}

// ── measure ───────────────────────────────────────────────────────────────────────────────────────────────────
export interface EvaluatedCall { id: string; signalAt: Date; resolvedAt: Date | null; outcome: string | null; rMultiple: number | null; state: string; features: Record<string, string> }
export type Reliability = "INSUFFICIENT" | "LOW" | "MEDIUM" | "HIGH";
export interface GroupStats {
  value: string; calls: number; traded: number; wins: number; losses: number; notTraded: number; winRate: number | null; winRateInterval: { lower: number; upper: number } | null; expectancyR: number | null;
  avgWinR: number | null; avgLossR: number | null; profitFactor: number | null; fillRate: number | null; sampleSize: number; reliability: Reliability;
}
const TRADED = new Set(["WIN_T1", "WIN_T2", "WIN_T3", "LOSS_SL", "EXPIRED_AFTER_ENTRY"]);
export const reliabilityOf = (n: number): Reliability => (n < 10 ? "INSUFFICIENT" : n < 30 ? "LOW" : n < 100 ? "MEDIUM" : "HIGH");
export function groupStats(value: string, calls: readonly EvaluatedCall[], costPerTradeR: number): GroupStats {
  const ev = calls.filter((c) => c.state === "EVALUATED"), traded = ev.filter((c) => c.outcome !== null && TRADED.has(c.outcome) && c.rMultiple !== null);
  const net = traded.map((c) => (c.rMultiple as number) - costPerTradeR), wins = net.filter((r) => r > 0), losses = net.filter((r) => r <= 0);
  const gain = wins.reduce((a, b) => a + b, 0), loss = -losses.reduce((a, b) => a + b, 0);
  return {
    value, calls: ev.length, traded: traded.length, wins: wins.length, losses: losses.length, notTraded: ev.length - traded.length, winRate: traded.length ? r4(wins.length / traded.length) : null,
    winRateInterval: traded.length ? wilsonInterval(wins.length, traded.length, 1.96) : null, expectancyR: net.length ? r4(net.reduce((a, b) => a + b, 0) / net.length) : null,
    avgWinR: wins.length ? r4(gain / wins.length) : null, avgLossR: losses.length ? r4(-loss / losses.length) : null, profitFactor: loss > 0 ? r4(gain / loss) : null, fillRate: ev.length ? r4(traded.length / ev.length) : null,
    sampleSize: traded.length, reliability: reliabilityOf(traded.length),
  };
}
export function performanceBy(dim: PerformanceDimension, calls: readonly EvaluatedCall[], costPerTradeR: number): GroupStats[] {
  const groups = new Map<string, EvaluatedCall[]>();
  for (const c of calls) { const v = c.features[dim] ?? "UNKNOWN"; groups.set(v, [...(groups.get(v) ?? []), c]); }
  return [...groups].map(([v, cs]) => groupStats(v, cs, costPerTradeR)).sort((a, b) => b.traded - a.traded || a.value.localeCompare(b.value));
}

// ── learn ─────────────────────────────────────────────────────────────────────────────────────────────────────
export interface LearningMethod { holdoutFraction: number; minTrainTrades: number; minHoldoutTrades: number; minTrainExpectancyR: number; tCritical: number; minHoldoutRetention: number; walkForwardFolds: number; minFoldShare: number; maxConditions: number; costPerTradeR: number }
export const DEFAULT_LEARNING_METHOD: LearningMethod = { holdoutFraction: 0.3, minTrainTrades: 30, minHoldoutTrades: 15, minTrainExpectancyR: 0.1, tCritical: 1.645, minHoldoutRetention: 0.5, walkForwardFolds: 3, minFoldShare: 0.66, maxConditions: 3, costPerTradeR: 0.05 };
export function resolveLearningMethod(o: Partial<LearningMethod> = {}): LearningMethod {
  const m = { ...DEFAULT_LEARNING_METHOD, ...o };
  // the safeguards can be tightened, never switched off: a minimum sample below 20 / 10 or a holdout below 20% is refused
  if (!(m.holdoutFraction >= 0.2 && m.holdoutFraction <= 0.5)) throw new Error("holdoutFraction must be 0.2-0.5");
  if (!Number.isInteger(m.minTrainTrades) || m.minTrainTrades < 20 || m.minTrainTrades > 10_000) throw new Error("minTrainTrades must be 20-10000");
  if (!Number.isInteger(m.minHoldoutTrades) || m.minHoldoutTrades < 10 || m.minHoldoutTrades > 10_000) throw new Error("minHoldoutTrades must be 10-10000");
  if (!(m.minTrainExpectancyR >= 0 && m.minTrainExpectancyR <= 5) || !(m.tCritical >= 1 && m.tCritical <= 4) || !(m.minHoldoutRetention >= 0 && m.minHoldoutRetention <= 1)) throw new Error("bad learning thresholds");
  if (!Number.isInteger(m.walkForwardFolds) || m.walkForwardFolds < 2 || m.walkForwardFolds > 10 || !(m.minFoldShare >= 0.5 && m.minFoldShare <= 1)) throw new Error("bad walk-forward settings");
  if (!Number.isInteger(m.maxConditions) || m.maxConditions < 1 || m.maxConditions > 3 || !(m.costPerTradeR >= 0 && m.costPerTradeR <= 1)) throw new Error("bad rule size or cost");
  return m;
}
export interface Sample { id: string; at: number; resolvedAt: number; netR: number; features: Partial<Record<RuleFeature, string>> }
export interface SliceStats { trades: number; wins: number; winRate: number | null; expectancyR: number | null; sdR: number | null; lowerBoundR: number | null; from: string | null; to: string | null }
export interface LearnedRule { ruleKey: string; conditions: Partial<Record<RuleFeature, string>>; status: "VALIDATED" | "REJECTED"; reasons: string[]; train: SliceStats & { folds: Array<{ trades: number; expectancyR: number | null }> }; holdout: SliceStats }
export interface LearningResult { algorithmVersion: string; method: LearningMethod; samples: number; train: { trades: number; from: string | null; to: string | null }; holdout: { trades: number; from: string | null; to: string | null }; embargoed: number; candidatesConsidered: number; rules: LearnedRule[]; contentSha256: string; refusal: string | null }
function slice(s: readonly Sample[], tCrit: number): SliceStats {
  const n = s.length, rs = s.map((x) => x.netR), mean = n ? rs.reduce((a, b) => a + b, 0) / n : null;
  const sd = n >= 2 && mean !== null ? Math.sqrt(rs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : null;
  const ts = s.map((x) => x.at);
  return { trades: n, wins: rs.filter((r) => r > 0).length, winRate: n ? r4(rs.filter((r) => r > 0).length / n) : null, expectancyR: mean === null ? null : r4(mean), sdR: sd === null ? null : r4(sd), lowerBoundR: mean !== null && sd !== null ? r4(mean - (tCrit * sd) / Math.sqrt(n)) : null, from: ts.length ? new Date(Math.min(...ts)).toISOString() : null, to: ts.length ? new Date(Math.max(...ts)).toISOString() : null };
}
function combinations<T>(items: readonly T[], k: number): T[][] {
  if (k === 0) return [[]];
  const out: T[][] = [];
  items.forEach((x, i) => { for (const rest of combinations(items.slice(i + 1), k - 1)) out.push([x, ...rest]); });
  return out;
}
/** Learns rules from traded, evaluated calls. Deterministic: the same samples and method give the same rules and the same content hash. */
export function learnRules(samplesIn: readonly Sample[], methodIn: Partial<LearningMethod> = {}): LearningResult {
  const method = resolveLearningMethod(methodIn);
  const samples = [...samplesIn].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const cut = Math.floor(samples.length * (1 - method.holdoutFraction)), holdoutStart = samples[cut]?.at ?? Number.POSITIVE_INFINITY;
  const trainAll = samples.slice(0, cut), holdout = samples.slice(cut);
  const train = trainAll.filter((s) => s.resolvedAt < holdoutStart); // embargo: a training call still open when the holdout starts would leak the holdout period
  const base = { algorithmVersion: SIGNAL_LEARNING_ALGORITHM, method, samples: samples.length, train: { trades: train.length, from: train[0] ? new Date(train[0].at).toISOString() : null, to: train.length ? new Date((train[train.length - 1] as Sample).at).toISOString() : null }, holdout: { trades: holdout.length, from: holdout[0] ? new Date(holdout[0].at).toISOString() : null, to: holdout.length ? new Date((holdout[holdout.length - 1] as Sample).at).toISOString() : null }, embargoed: trainAll.length - train.length };
  const hash = (rules: LearnedRule[]): string => sha(JSON.stringify({ a: SIGNAL_LEARNING_ALGORITHM, method, s: samples.map((s) => [s.id, s.at, s.resolvedAt, s.netR, RULE_FEATURES.map((f) => s.features[f] ?? null)]), r: rules.map((r) => [r.ruleKey, r.status]) }));
  if (train.length < method.minTrainTrades || holdout.length < method.minHoldoutTrades) {
    return { ...base, candidatesConsidered: 0, rules: [], refusal: `NOT_ENOUGH_HISTORY: ${train.length} training and ${holdout.length} holdout trades; at least ${method.minTrainTrades} and ${method.minHoldoutTrades} are needed`, contentSha256: hash([]) };
  }
  const keys = new Map<string, Partial<Record<RuleFeature, string>>>();
  for (const s of train) for (let k = 1; k <= method.maxConditions; k++) for (const fs of combinations([...RULE_FEATURES], k)) {
    if (fs.some((f) => !s.features[f] || s.features[f] === "UNKNOWN" || s.features[f] === "INVALID")) continue;
    const cond = Object.fromEntries(fs.map((f) => [f, s.features[f] as string])) as Partial<Record<RuleFeature, string>>;
    keys.set(ruleKeyOf(cond), cond);
  }
  const match = (s: Sample, cond: Partial<Record<RuleFeature, string>>): boolean => (Object.keys(cond) as RuleFeature[]).every((f) => s.features[f] === cond[f]);
  const foldSize = Math.ceil(train.length / method.walkForwardFolds);
  const rules: LearnedRule[] = [];
  for (const [ruleKey, cond] of [...keys].sort(([a], [b]) => a.localeCompare(b))) {
    const tr = train.filter((s) => match(s, cond));
    if (tr.length < method.minTrainTrades) continue; // too thin to even consider: not stored (counted in candidatesConsidered)
    const t = slice(tr, method.tCritical), h = slice(holdout.filter((s) => match(s, cond)), method.tCritical), reasons: string[] = [];
    const folds = Array.from({ length: method.walkForwardFolds }, (_, i) => { const f = slice(train.slice(i * foldSize, (i + 1) * foldSize).filter((s) => match(s, cond)), method.tCritical); return { trades: f.trades, expectancyR: f.expectancyR }; });
    const usable = folds.filter((f) => f.trades >= 3), positive = usable.filter((f) => (f.expectancyR ?? 0) > 0).length;
    if ((t.expectancyR ?? 0) < method.minTrainExpectancyR) reasons.push("TRAIN_EXPECTANCY_BELOW_MINIMUM");
    if (!((t.lowerBoundR ?? -1) > 0)) reasons.push("TRAIN_LOWER_BOUND_NOT_POSITIVE");
    if (usable.length < 2 || positive / usable.length < method.minFoldShare) reasons.push("WALK_FORWARD_INCONSISTENT");
    if (reasons.length === 0) {
      if (h.trades < method.minHoldoutTrades) reasons.push("HOLDOUT_SAMPLE_BELOW_MINIMUM");
      else {
        if (!((h.expectancyR ?? 0) > 0)) reasons.push("HOLDOUT_EXPECTANCY_NOT_POSITIVE");
        if ((h.expectancyR ?? 0) < method.minHoldoutRetention * (t.expectancyR ?? 0)) reasons.push("HOLDOUT_DEGRADED");
      }
    }
    rules.push({ ruleKey, conditions: cond, status: reasons.length ? "REJECTED" : "VALIDATED", reasons, train: { ...t, folds }, holdout: h });
  }
  rules.sort((a, b) => (a.status === b.status ? 0 : a.status === "VALIDATED" ? -1 : 1) || (b.holdout.expectancyR ?? -9) - (a.holdout.expectancyR ?? -9) || a.ruleKey.localeCompare(b.ruleKey));
  const kept = rules.slice(0, 400); // the stored set: every validated rule first, then the strongest rejected ones
  return { ...base, candidatesConsidered: keys.size, rules: kept, refusal: null, contentSha256: hash(kept) };
}
/** Evaluated, traded calls as learning samples (net of the cost per trade). */
export function samplesOf(calls: readonly EvaluatedCall[], costPerTradeR: number): Sample[] {
  return calls.filter((c) => c.state === "EVALUATED" && c.outcome !== null && TRADED.has(c.outcome) && c.rMultiple !== null && c.resolvedAt !== null)
    .map((c) => ({ id: c.id, at: c.signalAt.getTime(), resolvedAt: (c.resolvedAt as Date).getTime(), netR: r4((c.rMultiple as number) - costPerTradeR), features: Object.fromEntries(RULE_FEATURES.map((f) => [f, c.features[f] ?? "UNKNOWN"])) }));
}
