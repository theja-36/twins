/**
 * HISTORICAL SIGNAL KNOWLEDGE (`signal-knowledge-v1`, owner directive "Historical Telegram signal intelligence", 19 November 2026). PURE and deterministic.
 *
 * Input: the scored outcomes of a signal REPLAY (replay.ts: every reconstructed Telegram signal measured against real bars with realistic fills, costs and a causal regime). Nothing here reads a
 * channel's own claims: an outcome is what the replay measured, and an UNVERIFIABLE signal stays unverifiable (counted, never a win or a loss).
 *
 *   SPLIT        chronological by message time: TRAIN (first 60 %), VALIDATION (next 20 %), TEST (last 20 %). A sample whose trade was still open when the next segment began is PURGED from its
 *                segment (its outcome was not knowable at the boundary), so no later information leaks backwards.
 *   PATTERNS     the SAME keys the research agents use for every candidate (`patternKeys(deriveFeatures(...))` of @twins/historical, levels L1..L4), so an independently found opportunity is
 *                matched against Telegram history by its setup, never by its source. Statistics per key and segment: entered, wins, losses (net of costs), no entry, unverifiable, mean net R with
 *                a 95 % lower bound, average winner and loser R, regime and volatility mix.
 *   STATUS       INSUFFICIENT_EVIDENCE below `minSample` entered TRAIN trades, or with fewer than `minOos` entered out-of-sample (validation + test) trades: nothing is "known" until it held
 *                out of sample. LOW_QUALITY_EVIDENCE when unverifiable signals dominate, or when the out-of-sample result CONTRADICTS the training result (opposite sign of expectancy, or an
 *                out-of-sample win rate outside the training Wilson interval). SUFFICIENT only when both agree.
 *   FINGERPRINTS for each signal, a strategy HYPOTHESIS from what the message and the market showed (entry type, side, causal regime, instrument): BREAKOUT, MOMENTUM_TREND, PULLBACK_REVERSAL,
 *                MEAN_REVERSION, OPTIONS_MOMENTUM or UNCLASSIFIED, with its evidence, a confidence and the alternative explanations. A channel's dominant strategy is named only with enough
 *                signals and a clear majority. Event-driven strategies are NOT inferred: no news timeline is joined yet, and a guess is not evidence.
 *   TABLE        performance per channel x strategy x regime, TRAIN and OUT-OF-SAMPLE apart, each with its sample size; thin cells are marked, never ranked.
 * The model is a RECORD: publishing it (an administrator's act) only lets research agents cite it as evidence. It never becomes a strategy, never changes a risk rule, never sizes or orders.
 */
import { deriveFeatures, patternKeys, wilsonInterval, type Features } from "@twins/historical";

export const SIGNAL_KNOWLEDGE_VERSION = "signal-knowledge-v1";
export const KNOWLEDGE_PARAMS = { trainShare: 0.6, validationShare: 0.2, minSample: 30, minOos: 10, maxUnverifiableShare: 0.5, dominantShare: 0.5, minChannelSignals: 20, wilsonZ: 1.96 } as const;
export type KnowledgeParams = { -readonly [K in keyof typeof KNOWLEDGE_PARAMS]: number };
export type KnowledgeSegment = "TRAIN" | "VALIDATION" | "TEST";
export type Strategy = "BREAKOUT" | "MOMENTUM_TREND" | "PULLBACK_REVERSAL" | "MEAN_REVERSION" | "OPTIONS_MOMENTUM" | "UNCLASSIFIED";
export const STRATEGIES: readonly Strategy[] = ["BREAKOUT", "MOMENTUM_TREND", "PULLBACK_REVERSAL", "MEAN_REVERSION", "OPTIONS_MOMENTUM", "UNCLASSIFIED"];
const ENTERED = new Set(["TARGET_1_HIT", "TARGET_2_HIT", "TARGET_3_HIT", "STOPLOSS_HIT", "PARTIAL_PROFIT", "BREAKEVEN", "TIME_EXIT", "AMBIGUOUS"]), NO_ENTRY = new Set(["EXPIRED", "CANCELLED"]);

/** One replayed signal, as the store hands it over. `record` is the reconstructed original; `evidence` is the replay's own evidence for that signal. */
export interface KnowledgeSample {
  signalId: string; channel: string; at: string; outcome: string; reason: string | null; netPnl: number | null;
  record: { market: string | null; instrumentType: "equity" | "option" | null; underlying: string | null; optionType: "CE" | "PE" | null; side: "BUY" | "SELL" | null; entry: { type: string; price?: number; low?: number; high?: number } | null; stopLoss: number | null; targets: number[]; expiryDate: string | null };
  evidence: { regime?: string | null; quantity?: number; initialStop?: string; entry?: { fillPrice?: string } | null; legs?: Array<{ at: string }>; excursion?: { mfeR: number; maeR: number } | null };
}
export interface Stats { evaluable: number; entered: number; wins: number; losses: number; noEntry: number; unverifiable: number; ambiguous: number; winRate: number | null; winRateLower: number | null; winRateUpper: number | null; meanR: number | null; meanRLower: number | null; avgWinnerR: number | null; avgLoserR: number | null; meanMfeR: number | null; meanMaeR: number | null; regimeMix: Record<string, number> | null; volatilityMix: Record<string, number> | null; first: string | null; last: string | null }
export interface PatternKnowledge { keyText: string; level: number; status: "SUFFICIENT" | "INSUFFICIENT_EVIDENCE" | "LOW_QUALITY_EVIDENCE"; why: string; train: Stats; validation: Stats; test: Stats }
export interface Fingerprint { signalId: string; channel: string; strategy: Strategy; confidence: number; evidence: string[]; alternatives: Strategy[] }
export interface ChannelProfile { channel: string; signals: number; scored: number; unverifiable: number; dominant: Strategy | null; dominantShare: number | null; mix: Record<string, number>; note: string }
export interface TableRow { channel: string; strategy: Strategy; regime: string; train: Stats; outOfSample: Stats; thin: boolean }
export interface KnowledgeModel {
  version: string; datasetSha256: string; asOf: string | null; params: KnowledgeParams;
  split: { trainEnd: string | null; validationEnd: string | null; counts: Record<KnowledgeSegment, number>; purged: number };
  coverage: { samples: number; entered: number; noEntry: number; unverifiable: number; unverifiableReasons: Record<string, number>; channels: number; first: string | null; last: string | null };
  patterns: PatternKnowledge[]; channels: ChannelProfile[]; table: TableRow[]; fingerprints: Fingerprint[];
  notAssessed: string[];
}

const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const r4 = (x: number): number => Math.round(x * 1e4) / 1e4;
/** Net R of an entered trade: net P&L over the money at risk (fill to initial stop, times quantity). Null when it cannot be computed honestly. */
export function netR(s: KnowledgeSample): number | null {
  const fill = Number(s.evidence.entry?.fillPrice), stop = Number(s.evidence.initialStop), q = s.evidence.quantity;
  if (s.netPnl === null || !fin(fill) || !fin(stop) || !fin(q) || q <= 0) return null;
  const risk = Math.abs(fill - stop) * q; return risk > 0 ? r4(s.netPnl / risk) : null;
}
const exitAt = (s: KnowledgeSample): number | null => { const l = s.evidence.legs; return l && l.length ? Date.parse(l[l.length - 1]!.at) : null; };
const regimeTag = (r: string | null | undefined): string | null => (r === "STRONG_UPTREND" || r === "STRONG_DOWNTREND" ? "TRENDING" : r === "SIDEWAYS" ? "RANGE" : null);
const volTag = (r: string | null | undefined): string | null => (r === "HIGH_VOLATILITY" ? "HIGH" : r === "LOW_VOLATILITY" ? "LOW" : r === "STRONG_UPTREND" || r === "STRONG_DOWNTREND" || r === "SIDEWAYS" ? "NORMAL" : null);
function mix(xs: Array<string | null>): Record<string, number> | null {
  const known = xs.filter((x): x is string => x !== null); if (!known.length) return null;
  const c: Record<string, number> = {}; for (const x of known) c[x] = (c[x] ?? 0) + 1;
  const keys = Object.keys(c).sort(), out: Record<string, number> = {}; let acc = 0;
  keys.forEach((k, i) => { const v = i === keys.length - 1 ? r4(1 - acc) : r4((c[k] as number) / known.length); out[k] = v; acc += v; }); // sums to exactly 1
  return out;
}

export function stats(ss: readonly KnowledgeSample[], z: number = KNOWLEDGE_PARAMS.wilsonZ): Stats {
  const entered = ss.filter((s) => ENTERED.has(s.outcome)), rs = entered.map(netR).filter(fin);
  const wins = entered.filter((s) => (s.netPnl ?? 0) > 0).length, losses = entered.filter((s) => (s.netPnl ?? 0) < 0).length, wl = wilsonInterval(wins, entered.length, z);
  const mean = rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null, sd = rs.length > 1 && mean !== null ? Math.sqrt(rs.reduce((a, b) => a + (b - mean) ** 2, 0) / (rs.length - 1)) : null;
  const winR = rs.filter((x) => x > 0), lossR = rs.filter((x) => x < 0), mfe = entered.map((s) => s.evidence.excursion?.mfeR).filter(fin), mae = entered.map((s) => s.evidence.excursion?.maeR).filter(fin);
  const avg = (xs: number[]): number | null => (xs.length ? r4(xs.reduce((a, b) => a + b, 0) / xs.length) : null), times = ss.map((s) => s.at).sort();
  return { evaluable: ss.length, entered: entered.length, wins, losses, noEntry: ss.filter((s) => NO_ENTRY.has(s.outcome)).length, unverifiable: ss.filter((s) => s.outcome === "UNVERIFIABLE").length, ambiguous: ss.filter((s) => s.outcome === "AMBIGUOUS").length,
    winRate: entered.length ? r4(wins / entered.length) : null, winRateLower: wl ? r4(wl.lower) : null, winRateUpper: wl ? r4(wl.upper) : null, meanR: mean === null ? null : r4(mean), meanRLower: mean !== null && sd !== null ? r4(mean - z * sd / Math.sqrt(rs.length)) : null,
    avgWinnerR: avg(winR), avgLoserR: avg(lossR), meanMfeR: avg(mfe), meanMaeR: avg(mae), regimeMix: mix(entered.map((s) => regimeTag(s.evidence.regime))), volatilityMix: mix(entered.map((s) => volTag(s.evidence.regime))), first: times[0] ?? null, last: times.at(-1) ?? null };
}

/** The strategy hypothesis for one signal, with its evidence and the explanations that also fit. Never "event-driven" (no news timeline is joined). */
export function fingerprint(s: KnowledgeSample): Fingerprint {
  const e = s.record.entry?.type ?? "unspecified", side = s.record.side, reg = s.evidence.regime ?? null, opt = s.record.instrumentType === "option", ev: string[] = [`entry ${e}`, `side ${side ?? "unknown"}`, `regime ${reg ?? "unknown"}`];
  const withTrend = (side === "BUY" && reg === "STRONG_UPTREND") || (side === "SELL" && reg === "STRONG_DOWNTREND");
  const stopEntry = (side === "BUY" && e === "above") || (side === "SELL" && e === "below"), limitEntry = (side === "BUY" && e === "below") || (side === "SELL" && e === "above");
  const pick = (strategy: Strategy, confidence: number, alternatives: Strategy[], why: string): Fingerprint => ({ signalId: s.signalId, channel: s.channel, strategy, confidence, evidence: [...ev, why], alternatives });
  if (stopEntry) return pick("BREAKOUT", withTrend ? 0.75 : 0.6, withTrend ? ["MOMENTUM_TREND"] : ["MOMENTUM_TREND", "UNCLASSIFIED"], "enters only if price moves through a level in the trade's direction");
  if (opt && (e === "market" || e === "at") && reg === "HIGH_VOLATILITY") return pick("OPTIONS_MOMENTUM", 0.5, ["MOMENTUM_TREND", "UNCLASSIFIED"], "buys an option at market while volatility is in the top decile");
  if ((e === "market" || e === "at" || e === "near") && withTrend) return pick("MOMENTUM_TREND", 0.6, ["BREAKOUT"], "enters with the prevailing strong trend");
  if (limitEntry && reg === "SIDEWAYS") return pick("MEAN_REVERSION", 0.55, ["PULLBACK_REVERSAL"], "waits for a better price inside a sideways market");
  if (limitEntry) return pick("PULLBACK_REVERSAL", 0.5, ["MEAN_REVERSION", "UNCLASSIFIED"], "waits for price to come back to a level before entering");
  return pick("UNCLASSIFIED", 0.2, [], "the message and the market do not point to one strategy");
}

function chronoSplit(ss: KnowledgeSample[], p: KnowledgeParams): { seg: Map<string, KnowledgeSegment>; trainEnd: number | null; validationEnd: number | null; purged: number } {
  const sorted = [...ss].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.signalId < b.signalId ? -1 : 1)), n = sorted.length;
  const iV = Math.floor(n * p.trainShare), iT = Math.floor(n * (p.trainShare + p.validationShare));
  const trainEnd = iV < n ? Date.parse(sorted[iV]!.at) : null, validationEnd = iT < n ? Date.parse(sorted[iT]!.at) : null, seg = new Map<string, KnowledgeSegment>(); let purged = 0;
  sorted.forEach((s, i) => {
    const sg: KnowledgeSegment = i < iV ? "TRAIN" : i < iT ? "VALIDATION" : "TEST", boundary = sg === "TRAIN" ? trainEnd : sg === "VALIDATION" ? validationEnd : null, x = exitAt(s);
    if (boundary !== null && x !== null && x >= boundary) { purged++; return; } // still open when the next segment began: its result was not knowable at the boundary
    seg.set(s.signalId, sg);
  });
  return { seg, trainEnd, validationEnd, purged };
}
const sha = async (text: string): Promise<string> => { const { createHash } = await import("node:crypto"); return createHash("sha256").update(text).digest("hex"); };

export async function buildKnowledge(samples: readonly KnowledgeSample[], over: Partial<KnowledgeParams> = {}): Promise<KnowledgeModel> {
  const p: KnowledgeParams = { ...KNOWLEDGE_PARAMS, ...over }, ss = [...samples];
  const { seg, trainEnd, validationEnd, purged } = chronoSplit(ss, p), in_ = (s: KnowledgeSegment) => ss.filter((x) => seg.get(x.signalId) === s);
  const featuresOf = (s: KnowledgeSample): Features | null => {
    const r = s.record; if (!r.market || !r.underlying || !r.side || !r.entry) return null;
    const price = r.entry.price ?? r.entry.low ?? r.entry.high; if (!fin(price)) return null;
    return deriveFeatures({ market: r.market, instrumentType: r.instrumentType ?? "equity", underlying: r.underlying, optionType: r.optionType, side: r.side, entry: { type: r.entry.type, price, ...(fin(r.entry.low) ? { low: r.entry.low } : {}), ...(fin(r.entry.high) ? { high: r.entry.high } : {}) }, stopLoss: r.stopLoss, targets: r.targets, expiryDate: r.expiryDate, timestamp: new Date(s.at) });
  };
  const byKey = new Map<string, { level: number; members: KnowledgeSample[] }>();
  for (const s of ss) { const f = featuresOf(s); if (!f) continue; for (const k of patternKeys(f)) { const e = byKey.get(k.keyText) ?? { level: k.level, members: [] }; e.members.push(s); byKey.set(k.keyText, e); } }
  const patterns: PatternKnowledge[] = [...byKey.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([keyText, { level, members }]) => {
    const part = (g: KnowledgeSegment) => members.filter((m) => seg.get(m.signalId) === g), tr = stats(part("TRAIN"), p.wilsonZ), va = stats(part("VALIDATION"), p.wilsonZ), te = stats(part("TEST"), p.wilsonZ), oos = stats([...part("VALIDATION"), ...part("TEST")], p.wilsonZ);
    let status: PatternKnowledge["status"] = "SUFFICIENT", why = "training and out-of-sample results agree";
    if (tr.entered < p.minSample) { status = "INSUFFICIENT_EVIDENCE"; why = `${tr.entered} entered training trades (needs ${p.minSample})`; }
    else if (tr.evaluable > 0 && tr.unverifiable / tr.evaluable > p.maxUnverifiableShare) { status = "LOW_QUALITY_EVIDENCE"; why = "most of its signals could not be verified"; }
    else if (oos.entered < p.minOos) { status = "INSUFFICIENT_EVIDENCE"; why = `${oos.entered} entered out-of-sample trades (needs ${p.minOos}): not yet confirmed`; }
    else if ((tr.meanR !== null && oos.meanR !== null && Math.sign(tr.meanR) !== Math.sign(oos.meanR) && oos.meanR !== 0) || (oos.winRate !== null && tr.winRateLower !== null && tr.winRateUpper !== null && (oos.winRate < tr.winRateLower || oos.winRate > tr.winRateUpper))) { status = "LOW_QUALITY_EVIDENCE"; why = "the out-of-sample result contradicts the training result"; }
    return { keyText, level, status, why, train: tr, validation: va, test: te };
  });
  const fps = ss.map(fingerprint), fpOf = new Map(fps.map((f) => [f.signalId, f] as const)), channels = [...new Set(ss.map((s) => s.channel))].sort();
  const profiles: ChannelProfile[] = channels.map((ch) => {
    const mine = ss.filter((s) => s.channel === ch), counts: Record<string, number> = {}; for (const s of mine) { const k = fpOf.get(s.signalId)!.strategy; counts[k] = (counts[k] ?? 0) + 1; }
    const [top, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0] ?? ["UNCLASSIFIED", 0], share = mine.length ? r4(n / mine.length) : null;
    const dominant = mine.length >= p.minChannelSignals && share !== null && share >= p.dominantShare && top !== "UNCLASSIFIED" ? (top as Strategy) : null;
    return { channel: ch, signals: mine.length, scored: mine.filter((s) => ENTERED.has(s.outcome)).length, unverifiable: mine.filter((s) => s.outcome === "UNVERIFIABLE").length, dominant, dominantShare: dominant ? share : null,
      mix: Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, r4(v / mine.length)])), note: dominant ? `mostly ${dominant.toLowerCase().replaceAll("_", " ")}` : mine.length < p.minChannelSignals ? `only ${mine.length} signals: no dominant strategy is named` : "no single strategy dominates" };
  });
  const table: TableRow[] = [];
  for (const ch of channels) for (const st of STRATEGIES) {
    const mine = ss.filter((s) => s.channel === ch && fpOf.get(s.signalId)?.strategy === st); if (!mine.length) continue;
    for (const rg of [...new Set(mine.map((s) => s.evidence.regime ?? "UNKNOWN"))].sort()) {
      const cell = mine.filter((s) => (s.evidence.regime ?? "UNKNOWN") === rg), tr = stats(cell.filter((s) => seg.get(s.signalId) === "TRAIN"), p.wilsonZ), oos = stats(cell.filter((s) => seg.get(s.signalId) === "VALIDATION" || seg.get(s.signalId) === "TEST"), p.wilsonZ);
      table.push({ channel: ch, strategy: st, regime: rg, train: tr, outOfSample: oos, thin: tr.entered < p.minSample || oos.entered < p.minOos });
    }
  }
  const unver: Record<string, number> = {}; for (const s of ss) if (s.outcome === "UNVERIFIABLE") unver[s.reason ?? "UNKNOWN"] = (unver[s.reason ?? "UNKNOWN"] ?? 0) + 1;
  const times = ss.map((s) => s.at).sort(), canonical = JSON.stringify([...ss].sort((a, b) => (a.signalId < b.signalId ? -1 : 1)).map((s) => [s.signalId, s.channel, s.at, s.outcome, s.netPnl, s.evidence.regime ?? null]));
  return {
    version: SIGNAL_KNOWLEDGE_VERSION, datasetSha256: await sha(canonical), asOf: times.at(-1) ?? null, params: p,
    split: { trainEnd: trainEnd === null ? null : new Date(trainEnd).toISOString(), validationEnd: validationEnd === null ? null : new Date(validationEnd).toISOString(), counts: { TRAIN: in_("TRAIN").length, VALIDATION: in_("VALIDATION").length, TEST: in_("TEST").length }, purged },
    coverage: { samples: ss.length, entered: ss.filter((s) => ENTERED.has(s.outcome)).length, noEntry: ss.filter((s) => NO_ENTRY.has(s.outcome)).length, unverifiable: ss.filter((s) => s.outcome === "UNVERIFIABLE").length, unverifiableReasons: unver, channels: channels.length, first: times[0] ?? null, last: times.at(-1) ?? null },
    patterns, channels: profiles, table, fingerprints: fps,
    notAssessed: ["event-driven strategies (no news timeline is joined to the signals yet)", "options open interest, implied volatility and greeks at signal time (no licensed historical option data)", "market impact and order-book depth"],
  };
}

/** The research agents' snapshot files (`twins-historical-patterns-v1`, `twins-historical-outcomes-v1`) from a model: the TRAINING statistics, with the out-of-sample status. */
export function toSnapshotFiles(m: KnowledgeModel, source: string, now: Date): { patterns: Record<string, unknown>; outcomes: Record<string, unknown> } {
  const asOf = now.toISOString(), pats: Record<string, unknown> = {}, outs: Record<string, unknown> = {};
  for (const p of m.patterns) {
    const t = p.train; if (t.evaluable === 0) continue;
    pats[p.keyText] = { level: p.level, status: p.status, sample_size: t.evaluable, as_of: asOf, first_observed: t.first, last_observed: t.last, regime_mix: t.regimeMix, volatility_mix: t.volatilityMix };
    outs[p.keyText] = { evaluable: t.evaluable, entered: t.entered, wins: t.wins, losses: t.losses, no_entry: t.noEntry, expired_after_entry: 0, unverifiable: t.unverifiable, net_expectancy_r: t.meanR, net_expectancy_lower_bound_r: t.meanRLower, average_winner_r: t.avgWinnerR, average_loser_r: t.avgLoserR, as_of: asOf };
  }
  return { patterns: { format: "twins-historical-patterns-v1", source, as_of: asOf, patterns: pats }, outcomes: { format: "twins-historical-outcomes-v1", source, as_of: asOf, outcomes: outs } };
}
