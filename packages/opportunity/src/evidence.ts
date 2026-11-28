import { swings, type OhlcSeries } from "@twins/agents";
import type { RankDetail, Trend } from "./rank";
import type { RewardRiskScreen } from "./screen";
import { resample, trendOf, type SetupSignal } from "./setups";
import type { ClusterDecision } from "./correlation";

/**
 * Phase 7 step 9: the EVIDENCE a candidate carries, made explicit. All PURE and deterministic; none of it decides anything or grants anything.
 *  1. Multi-timeframe evidence: the trend of EVERY configured higher timeframe, with its bar count, not only the combined reading the rank uses.
 *  2. Supporting and contradicting evidence: every rank factor, screen result and correlation link sorted into supporting, contradicting or neutral, plus the evidence that was missing. Counts only:
 *     there is no verdict, no net score beyond the rank, and no probability.
 *  3. Levels only when justified: each target is kept only when no opposing swing level stands between the entry and it; a target beyond that structure is dropped and named, never stored as a target.
 */
export const MULTI_TIMEFRAME_VERSION = "multi-timeframe-v1";
export const EVIDENCE_BALANCE_VERSION = "evidence-balance-v1";
export const LEVEL_JUSTIFICATION_VERSION = "level-justification-v1";

export interface TimeframeReading { seconds: number; bars: number; trend: Trend }
export interface MultiTimeframeEvidence { kind: "multi_timeframe"; version: typeof MULTI_TIMEFRAME_VERSION; baseTimeframeSeconds: number; timeframes: TimeframeReading[]; combined: Trend }
/** Reads each higher timeframe (resampled from the same series). The combined trend is the one the rank uses: UNKNOWN if any is unknown, the common trend if all agree, otherwise NEUTRAL. */
export function multiTimeframe(series: OhlcSeries, timeframesSeconds: readonly number[]): MultiTimeframeEvidence {
  const timeframes = timeframesSeconds.map((tf): TimeframeReading => { const r = resample(series, tf); return { seconds: tf, bars: r?.bars.length ?? 0, trend: trendOf(r) }; });
  const ts = timeframes.map((t) => t.trend);
  const combined: Trend = ts.length === 0 || ts.some((t) => t === "UNKNOWN") ? "UNKNOWN" : ts.every((t) => t === ts[0]) ? (ts[0] as Trend) : "NEUTRAL";
  return { kind: "multi_timeframe", version: MULTI_TIMEFRAME_VERSION, baseTimeframeSeconds: series.intervalSeconds, timeframes, combined };
}

export interface EvidenceItem { code: string; points: number | null; note: string }
export interface EvidenceBalance {
  kind: "evidence_balance"; version: typeof EVIDENCE_BALANCE_VERSION; supporting: EvidenceItem[]; contradicting: EvidenceItem[]; neutral: EvidenceItem[]; missing: string[];
  counts: { supporting: number; contradicting: number; neutral: number; missing: number }; note: string;
}
export function evidenceBalance(o: { /** V-1: false records TICK_SIZE_UNKNOWN as missing evidence; absent = not considered. */ tickKnown?: boolean; rank: Pick<RankDetail, "factors" | "missing">; screen?: RewardRiskScreen | null; mtf?: MultiTimeframeEvidence | null; side: "BUY" | "SELL"; correlation?: ClusterDecision | null; levels?: LevelJustification | null }): EvidenceBalance {
  const supporting: EvidenceItem[] = [], contradicting: EvidenceItem[] = [], neutral: EvidenceItem[] = [], missing = [...o.rank.missing];
  if (o.tickKnown === false) missing.push("TICK_SIZE_UNKNOWN");
  for (const f of o.rank.factors) (f.points > 0 ? supporting : f.points < 0 ? contradicting : neutral).push({ code: f.code, points: f.points, note: f.note });
  // each higher timeframe on its own, when there are several (the rank scores only the combined reading, so these carry no points; with ONE timeframe the rank's HTF factor already says it)
  const want = o.side === "BUY" ? "BULLISH" : "BEARISH", against = o.side === "BUY" ? "BEARISH" : "BULLISH", tfs = o.mtf?.timeframes ?? [];
  for (const t of tfs.length > 1 ? tfs : []) {
    const label = `${t.seconds / 60}-minute trend`;
    if (t.trend === want) supporting.push({ code: `TF_${t.seconds}_ALIGNED`, points: null, note: `the ${label} agrees with the side` });
    else if (t.trend === against) contradicting.push({ code: `TF_${t.seconds}_OPPOSED`, points: null, note: `the ${label} is against the side` });
    else if (t.trend === "NEUTRAL") neutral.push({ code: `TF_${t.seconds}_NEUTRAL`, points: null, note: `the ${label} is neutral` });
    else missing.push(`TF_${t.seconds}_TREND_UNKNOWN`);
  }
  const s = o.screen;
  if (!s || s.reason === "DISABLED") missing.push("REWARD_RISK_SCREEN_OFF");
  else if (s.passed && s.barrier) neutral.push({ code: "STRUCTURE_LIMITS_PATH", points: null, note: `an opposing swing level ${s.barrier.distanceR}R away limits the path (the minimum is ${s.minRewardRisk}R)` });
  else if (s.passed) supporting.push({ code: "PATH_CLEAR_TO_TARGET", points: null, note: `no opposing swing level before the reference target (${s.targetRewardRisk}R)` });
  else contradicting.push({ code: `SCREEN_${s.reason}`, points: null, note: "the reward:risk screen did not pass" });
  if (o.levels && o.levels.dropped > 0) neutral.push({ code: "TARGETS_BEYOND_STRUCTURE", points: null, note: `${o.levels.dropped} target(s) beyond the opposing swing at ${o.levels.structuralLimit?.level} were not kept` });
  const c = o.correlation;
  // an ACTIVE candidate on a correlated instrument and the same side already carries this exposure (a scanned proposal in that case is held, so this reaches only an administrator's idea)
  for (const p of c?.heldBy ? [] : c?.activePeers ?? []) contradicting.push({ code: "CORRELATED_EXPOSURE_EXISTS", points: null, note: `an active candidate on ${p.underlying} (ρ ${p.correlation}) is already on the same side` });
  for (const p of c?.oppositeSide ?? []) contradicting.push({ code: "CORRELATED_OPPOSITE_SIDE", points: null, note: `${p.underlying} moves with this instrument (ρ ${p.correlation}) and has a proposal or candidate on the other side` });
  if (c && c.held.length > 0) neutral.push({ code: "CORRELATED_PROPOSALS_HELD", points: null, note: `holds ${c.held.length} weaker proposal(s) on correlated instruments: ${c.held.map((h) => h.underlying).join(", ")}` });
  return {
    kind: "evidence_balance", version: EVIDENCE_BALANCE_VERSION, supporting, contradicting, neutral, missing,
    counts: { supporting: supporting.length, contradicting: contradicting.length, neutral: neutral.length, missing: missing.length },
    note: "Evidence sorted, not weighed: this is not a verdict, a probability or a recommendation. Only the rank score sets the review sequence.",
  };
}

export interface JustifiedTarget { price: number; rMultiple: number; justified: boolean; reason: string }
export interface LevelJustification {
  kind: "levels"; version: typeof LEVEL_JUSTIFICATION_VERSION;
  entry: { price: number; basis: "SETUP_RULE" | "ADMIN_STATED"; detail: string };
  stop: { price: number; basis: "SETUP_RULE" | "ADMIN_STATED"; condition: string; validated: false };
  targets: JustifiedTarget[]; kept: number[]; dropped: number;
  structuralLimit: { level: number; swingAt: string; distanceR: number } | null; lookbackBars: number;
}
const r2 = (x: number): number => Math.round(x * 100) / 100;
/**
 * Keeps a target only when price has a clear path to it: no OPPOSING swing level (a swing high for a long, a swing low for a short) strictly between the entry and the target within the lookback. The nearest such level is
 * the structural limit; targets at or short of it are justified, targets beyond it are dropped (with the level named). With no opposing level in the lookback every target is justified ("no structure in the way").
 */
export function justifyLevels(s: Pick<SetupSignal, "setup" | "side" | "entry" | "stop" | "targets" | "riskPerUnit" | "invalidation">, series: OhlcSeries, o: { lookbackBars: number; swingK: number }): LevelJustification {
  const long = s.side === "BUY", risk = Math.abs(s.entry - s.stop);
  const bars = series.bars.slice(-Math.max(o.lookbackBars, 2 * o.swingK + 1)), sw = swings(bars.map((b) => b.high), bars.map((b) => b.low), o.swingK);
  const opposing = (long ? sw.highs : sw.lows).map((x) => ({ level: x.v, at: bars[x.i]?.t ?? "" })).filter((x) => (long ? x.level > s.entry : x.level < s.entry));
  const nearest = opposing.sort((a, b) => (long ? a.level - b.level : b.level - a.level) || (a.at < b.at ? -1 : 1))[0];
  const limit = nearest && risk > 0 ? { level: nearest.level, swingAt: nearest.at, distanceR: r2(Math.abs(nearest.level - s.entry) / risk) } : null;
  const targets = s.targets.map((t): JustifiedTarget => {
    const rMultiple = risk > 0 ? r2(Math.abs(t - s.entry) / risk) : 0;
    const onProfitSide = long ? t > s.entry : t < s.entry;
    if (!onProfitSide) return { price: t, rMultiple, justified: false, reason: "not on the profit side of the entry" };
    if (!limit) return { price: t, rMultiple, justified: true, reason: `no opposing swing level within ${o.lookbackBars} bars` };
    const within = long ? t <= limit.level : t >= limit.level;
    return within ? { price: t, rMultiple, justified: true, reason: `short of the opposing swing at ${limit.level}` } : { price: t, rMultiple, justified: false, reason: `beyond the opposing swing at ${limit.level} (${limit.swingAt})` };
  });
  const kept = targets.filter((t) => t.justified).map((t) => t.price);
  return {
    kind: "levels", version: LEVEL_JUSTIFICATION_VERSION,
    entry: { price: s.entry, basis: "SETUP_RULE", detail: `the ${s.setup} rule's entry on the signal bar` },
    stop: { price: s.stop, basis: "SETUP_RULE", condition: s.invalidation.condition, validated: false },
    targets, kept, dropped: targets.length - kept.length, structuralLimit: limit, lookbackBars: o.lookbackBars,
  };
}
