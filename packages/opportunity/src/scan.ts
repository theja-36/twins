import { createHash, randomUUID } from "node:crypto";
import { ohlcProblem, type OhlcProvider, type OhlcSeries, type RegimeProvider } from "@twins/agents";
import { opportunityConfigSha256, type OpportunityConfig } from "./config";
import { toCandidateDraft, type CandidateDraft } from "./candidate";
import { gateScan, screenRewardRisk, type ScanCalendar } from "./screen";
import { rankSetup, withSetupAgreement, type RankDetail, type Trend } from "./rank";
import { DEFAULT_SETUP_POLICY, SETUP_DETECTOR_VERSION, detectSetups, evaluateSetupRules, targetLadder, type SetupEvaluation, type SetupSignal } from "./setups";
import type { RewardRiskScreen } from "./screen";
import { familyEvidence, familyOf } from "./families";
import { alignToTick, ensureFirstTargetR, tickUnknownEvidence, type TickAlignment } from "./ticks";
import { evidenceBalance, justifyLevels, multiTimeframe } from "./evidence";
import { CORRELATION_METHOD_VERSION, clusterCorrelated, returnsCorrelation, type ActivePeer, type ClusterInput, type Correlation, type PeerLink } from "./correlation";
import { learnedRuleEvidence, matchingRules, setupFeatures, withLearnedRule, type ActiveLearnedRules, type LearnedRulesMode } from "./learnedRules";

export const SCAN_ENGINE_VERSION = "opportunity-scan-v1";
export const SCAN_KIND = "TECHNICAL_UNIVERSE";
export type SkipReason = "INELIGIBLE" | "NO_DATA" | "PROVIDER_ERROR" | "MALFORMED" | "SYMBOL_MISMATCH" | "STALE" | "FROM_FUTURE" | "INSUFFICIENT_HISTORY" | "REGIME_BLOCKED" | "NO_SETUP" | "BELOW_MIN_RANK" | "OVER_SCAN_CAP" | "MARKET_CLOSED" | "EVENT_WINDOW" | "REWARD_RISK_BELOW_MIN" | "FAMILY_DISABLED" | "NO_JUSTIFIED_TARGET" | "CORRELATED_HELD" | "TICK_ALIGNMENT_VOID" | "SAME_EXPOSURE_MERGED" | "NO_LEARNED_RULE";
/**
 * What a scan READ for one instrument: which source and snapshot, how many bars over which period, and a fingerprint of exactly those bars. With it a result can be tied to its input and reproduced from a
 * retained copy of the snapshot. No bar is stored: the fingerprint is a hash, and the last close is the one price the setups are built on.
 */
export interface ScanSeriesEvidence { provider: string; providerAsOf: string | null; intervalSeconds: number; bars: number; firstBarAt: string; lastBarAt: string; lastClose: number; seriesSha256: string }
/** WHY an instrument produced no candidate, in figures: the series read, the rule conditions when no setup was found, and for a setup that was found but screened out its levels, rank and reward:risk screen. Evidence only. */
export interface ScanEvidence { /** GR-03: why a proposal was held (the stronger correlated proposal or active candidate) */ correlation?: { method: string; threshold: number; heldBy: PeerLink }; series?: ScanSeriesEvidence; evaluation?: SetupEvaluation; higherTimeframeTrend?: Trend; setup?: Pick<SetupSignal, "setup" | "side" | "entry" | "stop" | "targets" | "riskPerUnit" | "reasons" | "signalBarAt" | "volumeConfirmed">; rank?: { score: number; minimum: number; factors: RankDetail["factors"] }; rewardRisk?: RewardRiskScreen }
export interface ScanSkip { underlying: string; reason: SkipReason; detail?: string; evidence?: ScanEvidence }
/** The fingerprint of a series exactly as the scan received it: symbol, interval and every bar's time and prices, in order. */
export function seriesSha256(s: OhlcSeries): string { return createHash("sha256").update(JSON.stringify([String(s.symbol).toUpperCase(), s.intervalSeconds, s.bars.map((b) => [b.t, b.open, b.high, b.low, b.close, b.volume])])).digest("hex"); }
const seriesEvidence = (s: OhlcSeries, ohlc: OhlcProvider): ScanSeriesEvidence => ({ provider: ohlc.name, providerAsOf: ohlc.asOf, intervalSeconds: s.intervalSeconds, bars: s.bars.length, firstBarAt: s.bars[0]!.t, lastBarAt: s.bars[s.bars.length - 1]!.t, lastClose: s.bars[s.bars.length - 1]!.close, seriesSha256: seriesSha256(s) });
const setupEvidence = (s: SetupSignal): NonNullable<ScanEvidence["setup"]> => ({ setup: s.setup, side: s.side, entry: s.entry, stop: s.stop, targets: [...s.targets], riskPerUnit: s.riskPerUnit, reasons: [...s.reasons], signalBarAt: s.signalBarAt, volumeConfirmed: s.volumeConfirmed });
export interface UniverseEntry { underlying: string; eligible: boolean; reason?: string }
/** Eligibility is the configured universe, filtered by an optional verifier (for example the instrument reference). An unverifiable instrument is ineligible, never assumed valid. */
export function buildUniverse(config: Pick<OpportunityConfig, "universe">, isEligible?: (underlying: string) => boolean | Promise<boolean>): Promise<UniverseEntry[]> {
  return Promise.all(config.universe.map(async (u): Promise<UniverseEntry> => {
    if (!isEligible) return { underlying: u, eligible: true };
    try { return (await isEligible(u)) ? { underlying: u, eligible: true } : { underlying: u, eligible: false, reason: "not verified by the instrument reference" }; }
    catch { return { underlying: u, eligible: false, reason: "eligibility check failed" }; }
  }));
}
export interface ScanOutcome {
  status: "COMPLETED" | "FAILED"; errorKind: "NO_UNIVERSE" | "NO_PROVIDER" | "NO_USABLE_DATA" | null; engineVersion: string; detectorVersion: string;
  universeSize: number; scanned: number; drafts: CandidateDraft[]; skipped: ScanSkip[]; providerName: string | null; providerAsOf: string | null; slotKey: string;
}
/**
 * One scan over the universe. PURE apart from the injected providers. Fails closed and says so:
 *  - no universe or no provider -> FAILED (never an "empty success");
 *  - every instrument skipped because data was missing, stale or malformed -> FAILED (NO_USABLE_DATA);
 *  - otherwise COMPLETED, with every skipped instrument and its reason recorded.
 * A missing / unknown regime does not invent support: it is recorded as missing evidence and scored as zero. A HIGH_VOLATILITY or RISK_OFF regime suppresses candidates for that instrument.
 */
/** `active` (GR-03): the ACTIVE underlying-level candidates on record (independent and admin ideas), so a new proposal on a correlated instrument and the same side is held instead of doubling the exposure. */
export const SAME_EXPOSURE_MERGE_VERSION = "same-exposure-merge-v1";
/** The order a tie in rank is broken by: the more specific setup first. Fixed, so a merge is reproducible. */
const SETUP_ORDER: readonly string[] = ["BREAKOUT_LONG", "BREAKDOWN_SHORT", "MOMENTUM_LONG", "MOMENTUM_SHORT", "REVERSAL_LONG", "REVERSAL_SHORT", "PULLBACK_LONG"];
/** PURE. One instrument's proposals grouped by identical exposure (side, signal bar, entry range and stop); each group strongest first. Groups keep the order of their first member. */
export function sameExposureGroups<T extends { score: number; signal: SetupSignal }>(items: readonly T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const x of items) { const k = `${x.signal.side}|${x.signal.signalBarAt}|${x.signal.entry}|${x.signal.stop}`; groups.set(k, [...(groups.get(k) ?? []), x]); }
  const rankOf = (s: string): number => { const i = SETUP_ORDER.indexOf(s); return i < 0 ? SETUP_ORDER.length : i; };
  return [...groups.values()].map((g) => [...g].sort((a, b) => b.score - a.score || rankOf(a.signal.setup) - rankOf(b.signal.setup) || a.signal.setup.localeCompare(b.signal.setup)));
}
export async function runOpportunityScan(o: { /** 5 Dec 2026: the VALIDATED rules of the ACTIVE learned rule set (null: none) and how they are used (learnedRules.ts); absent = the scan as before. */ learned?: { set: ActiveLearnedRules | null; mode: LearnedRulesMode }; /** V-1: the instrument's tick from the instrument terms the risk engine uses; absent or null = unknown (levels unmoved, recorded as missing). */ tickSize?: (underlying: string, exchange: string) => Promise<number | null>; active?: readonly ActivePeer[]; universe: readonly UniverseEntry[]; ohlc: OhlcProvider | null; regime: RegimeProvider | null; calendar?: ScanCalendar | null; config: OpportunityConfig; now: Date; slotKey: string; newId?: () => string }): Promise<ScanOutcome> {
  const base = { engineVersion: SCAN_ENGINE_VERSION, detectorVersion: SETUP_DETECTOR_VERSION, universeSize: o.universe.length, slotKey: o.slotKey, providerName: o.ohlc?.name ?? null, providerAsOf: o.ohlc?.asOf ?? null };
  const skipped: ScanSkip[] = [];
  if (o.universe.length === 0) return { ...base, status: "FAILED", errorKind: "NO_UNIVERSE", scanned: 0, drafts: [], skipped };
  if (!o.ohlc) return { ...base, status: "FAILED", errorKind: "NO_PROVIDER", scanned: 0, drafts: [], skipped: o.universe.map((u) => ({ underlying: u.underlying, reason: "NO_DATA" as const, detail: "no OHLC provider is configured" })) };
  const cfg = o.config, ids = o.newId ?? randomUUID, drafts: Array<{ draft: CandidateDraft; score: number; tick: TickAlignment; rank: RankDetail; screen: RewardRiskScreen; mtf: ReturnType<typeof multiTimeframe>; levels: ReturnType<typeof justifyLevels>; read: ScanSeriesEvidence; signal: SetupSignal }> = [];
  const seriesBy = new Map<string, OhlcSeries>(); // every series read, for the correlation check
  // calendar gate: a closed market or an imminent high-impact event is an explicit, recorded no-op (never an empty success and never a failure); an unavailable calendar is missing evidence, not "all clear"
  const gate = await gateScan(o.now, o.calendar, { eventBlockMinutes: cfg.eventBlockMinutes });
  if (gate.status === "MARKET_CLOSED" || gate.status === "EVENT_WINDOW") return { ...base, status: "COMPLETED", errorKind: null, scanned: 0, drafts: [], skipped: o.universe.map((u) => ({ underlying: u.underlying, reason: gate.status as "MARKET_CLOSED" | "EVENT_WINDOW", ...(gate.detail ? { detail: gate.detail } : {}) })) };
  const configSha = opportunityConfigSha256(cfg);
  let scanned = 0, dataFailures = 0, eligible = 0;
  for (const u of o.universe) {
    if (!u.eligible) { skipped.push({ underlying: u.underlying, reason: "INELIGIBLE", ...(u.reason ? { detail: u.reason } : {}) }); continue; }
    eligible++;
    let series: OhlcSeries | null;
    try { series = await o.ohlc.candles({ market: cfg.exchange, symbol: u.underlying, limit: 250, to: new Date(o.now.getTime() + 5 * 60_000).toISOString() }); }
    catch { skipped.push({ underlying: u.underlying, reason: "PROVIDER_ERROR" }); dataFailures++; continue; } // the provider's own message is never stored
    if (series === null) { skipped.push({ underlying: u.underlying, reason: "NO_DATA" }); dataFailures++; continue; }
    if (ohlcProblem(series) !== null) { skipped.push({ underlying: u.underlying, reason: "MALFORMED" }); dataFailures++; continue; }
    if (typeof series.symbol !== "string" || series.symbol.toUpperCase() !== u.underlying) { skipped.push({ underlying: u.underlying, reason: "SYMBOL_MISMATCH" }); dataFailures++; continue; }
    if (series.bars.length < DEFAULT_SETUP_POLICY.minBars) { skipped.push({ underlying: u.underlying, reason: "INSUFFICIENT_HISTORY" }); dataFailures++; continue; }
    const lastAt = Date.parse(series.bars[series.bars.length - 1]!.t), ageMin = (o.now.getTime() - lastAt) / 60_000;
    if (ageMin < -5) { skipped.push({ underlying: u.underlying, reason: "FROM_FUTURE" }); dataFailures++; continue; }
    // a bar is complete at its end: the freshness window counts from the bar's end, so a 15m bar stamped 09:30 is current at 09:45 + the tolerance
    if (ageMin - series.intervalSeconds / 60 > cfg.maxBarAgeMinutes) { skipped.push({ underlying: u.underlying, reason: "STALE", detail: `${Math.round(ageMin)} minutes`, evidence: { series: seriesEvidence(series, o.ohlc) } }); dataFailures++; continue; }
    scanned++;
    seriesBy.set(u.underlying, series);
    const read = seriesEvidence(series, o.ohlc); // what this instrument's result rests on, recorded whatever the result is

    let regime = null, regimeRef: string | null = null;
    if (o.regime) { try { regime = await o.regime.regimeFor(u.underlying, o.now); } catch { regime = null; } }
    const regimeUsable = regime !== null && regime.regime !== "UNKNOWN" && !regime.freshness.stale && regime.underlying === u.underlying;
    if (regime && regimeUsable) {
      regimeRef = `market_regime:${regime.version}:${regime.underlying}:${regime.asOf ?? "unknown"}`;
      if (regime.regime === "HIGH_VOLATILITY" || regime.riskOff) { skipped.push({ underlying: u.underlying, reason: "REGIME_BLOCKED", detail: regime.riskOff ? "RISK_OFF" : "HIGH_VOLATILITY", evidence: { series: read } }); continue; }
    }
    const policy = { ...DEFAULT_SETUP_POLICY, targetsR: targetLadder(cfg.firstTargetR) }, detected = detectSetups(series, u.underlying, policy);
    // V-1: every level on the instrument's tick before anything is ranked or screened (never in the setup's favour); a setup the alignment voids is recorded, never kept
    let tick: number | null = null;
    if (detected.length && o.tickSize) { try { const t = await o.tickSize(u.underlying, cfg.exchange); tick = t !== null && t > 0 && Number.isFinite(t) ? t : null; } catch { tick = null; } }
    const tickOf = new Map<SetupSignal, TickAlignment>(), signals: SetupSignal[] = [];
    for (const raw of detected) {
      if (tick === null) { const kept = ensureFirstTargetR(raw, cfg.firstTargetR, 0.01); signals.push(kept); tickOf.set(kept, tickUnknownEvidence()); continue; } // the detectors round to 0.01
      const a = alignToTick(raw, tick, "instrument terms");
      if (!a) { skipped.push({ underlying: u.underlying, reason: "TICK_ALIGNMENT_VOID", detail: `${raw.setup}:tick ${tick}`, evidence: { series: read, setup: setupEvidence(raw) } }); continue; }
      const kept = ensureFirstTargetR(a.signal, cfg.firstTargetR, tick); signals.push(kept); tickOf.set(kept, a.evidence);
    }
    if (detected.length > 0 && signals.length === 0) continue;
    if (signals.length === 0) { const evaluation = evaluateSetupRules(series, policy); skipped.push({ underlying: u.underlying, reason: "NO_SETUP", evidence: { series: read, ...(evaluation ? { evaluation } : {}) } }); continue; }
    // multi-timeframe confluence: the trend of each configured higher timeframe (resampled from the same series), each recorded; all must agree with the side for the combined reading
    const mtf = multiTimeframe(series, cfg.confluenceTimeframesSeconds), htfTrend: Trend = mtf.combined;
    const mine: typeof drafts = [];
    for (const s of signals) {
      const family = familyOf(s.setup);
      if (!cfg.families.includes(family.id)) { skipped.push({ underlying: u.underlying, reason: "FAMILY_DISABLED", detail: `${s.setup}:${family.id}`, evidence: { series: read, setup: setupEvidence(s) } }); continue; }
      const others = signals.filter((x) => x !== s && x.side === s.side).map((x) => x.setup);
      let rank: RankDetail = withSetupAgreement(rankSetup(s, { htfTrend, regime, regimeUsable }), others);
      // 5 Dec 2026: a setup matching a VALIDATED learned rule of the ACTIVE set is ranked up and names the rule as evidence; in "require" mode (with an active set) a setup no rule backs is not proposed
      let learnedEv: Record<string, unknown> | null = null;
      if (o.learned && o.learned.mode !== "off" && o.learned.set) {
        const lf = setupFeatures(u.underlying, s, o.now), matched = matchingRules(lf, o.learned.set);
        if (matched.length) { learnedEv = learnedRuleEvidence(lf, o.learned.set, matched); rank = withLearnedRule(rank, matched, o.learned.set.version); }
        else if (o.learned.mode === "require") { skipped.push({ underlying: u.underlying, reason: "NO_LEARNED_RULE", detail: `${s.setup}:rule set v${o.learned.set.version}`, evidence: { series: read, setup: setupEvidence(s) } }); continue; }
      }
      if (rank.score < cfg.minRankScore) { skipped.push({ underlying: u.underlying, reason: "BELOW_MIN_RANK", detail: `${s.setup}:${rank.score}`, evidence: { series: read, higherTimeframeTrend: htfTrend, setup: setupEvidence(s), rank: { score: rank.score, minimum: cfg.minRankScore, factors: rank.factors } } }); continue; }
      // reward:risk against structure (M16-08): a candidate whose path to the reference target is blocked by a near opposing swing level, or whose reward is too small, is screened out with the reason recorded
      const screen = screenRewardRisk(s, series, { minRewardRisk: cfg.minRewardRisk, lookbackBars: cfg.structureLookbackBars, swingK: DEFAULT_SETUP_POLICY.swingK });
      if (!screen.passed) { skipped.push({ underlying: u.underlying, reason: "REWARD_RISK_BELOW_MIN", detail: `${s.setup}:${screen.reason}:${screen.structuralRewardRisk ?? "n/a"}`, evidence: { series: read, higherTimeframeTrend: htfTrend, setup: setupEvidence(s), rank: { score: rank.score, minimum: cfg.minRankScore, factors: rank.factors }, rewardRisk: screen } }); continue; }
      // levels only when justified: a target beyond the nearest opposing swing is not kept; no justified target means no candidate
      const levels = justifyLevels(s, series, { lookbackBars: cfg.structureLookbackBars, swingK: DEFAULT_SETUP_POLICY.swingK });
      if (levels.kept.length === 0) { skipped.push({ underlying: u.underlying, reason: "NO_JUSTIFIED_TARGET", detail: `${s.setup}:${levels.structuralLimit?.level ?? "n/a"}`, evidence: { series: read, higherTimeframeTrend: htfTrend, setup: setupEvidence(s), rank: { score: rank.score, minimum: cfg.minRankScore, factors: rank.factors } } }); continue; }
      mine.push({ score: rank.score, tick: tickOf.get(s) ?? tickUnknownEvidence(), rank, screen, mtf, levels, read, signal: s, draft: toCandidateDraft({ underlying: u.underlying, exchange: cfg.exchange, signal: s as SetupSignal, rank, screen, targets: levels.kept, extraEvidence: [familyEvidence(family), mtf, levels, tickOf.get(s) ?? tickUnknownEvidence(), ...(learnedEv ? [learnedEv] : [])], dataSource: cfg.dataSource, now: o.now, ttlMinutes: cfg.candidateTtlMinutes, correlationId: ids(), provenance: { series: read, providerName: o.ohlc.name, providerAsOf: o.ohlc.asOf, scanSlot: o.slotKey, regimeRef, engineVersion: SCAN_ENGINE_VERSION, configSha256: configSha, calendar: gate.status } }) });
    }
    // F-1 (27 Nov 2026, same-exposure-merge-v1): setups that fire on the SAME bar with the SAME entry and stop are one position, not several. On 19 Nov data 16 of 29 proposals sat in
    // such groups. The strongest is kept (rank, then a fixed setup order) and names the others as corroboration; the others are recorded as merged, never created.
    for (const group of sameExposureGroups(mine)) {
      const keep = group[0], rest = group.slice(1);
      if (!keep) continue;
      if (rest.length) keep.draft.evidence.push({ kind: "same_exposure_merged", version: SAME_EXPOSURE_MERGE_VERSION, alsoMatched: rest.map((x) => ({ setup: x.signal.setup, family: familyOf(x.signal.setup).id, rankScore: x.score })), note: "other setups fired on the same bar with the same entry and stop: one position, recorded once" });
      for (const x of rest) skipped.push({ underlying: u.underlying, reason: "SAME_EXPOSURE_MERGED", detail: `${x.signal.setup}:kept ${keep.signal.setup}`, evidence: { series: x.read, setup: setupEvidence(x.signal), rank: { score: x.score, minimum: cfg.minRankScore, factors: x.rank.factors } } });
      drafts.push(keep);
    }
  }
  if (eligible > 0 && scanned === 0 && dataFailures === eligible) return { ...base, status: "FAILED", errorKind: "NO_USABLE_DATA", scanned, drafts: [], skipped };
  // GR-03: correlated proposals on the same side are one exposure: the strongest is kept and names the ones it holds; the others are recorded as held, never created
  const memo = new Map<string, Correlation | null>();
  const corr = (a: string, b: string): Correlation | null => {
    const k = a < b ? `${a}|${b}` : `${b}|${a}`; if (memo.has(k)) return memo.get(k)!;
    const sa = seriesBy.get(a), sb = seriesBy.get(b), c = sa && sb ? returnsCorrelation(sa, sb, cfg.correlationMinOverlap) : null; memo.set(k, c); return c;
  };
  const items: ClusterInput[] = drafts.map((d) => ({ key: d.draft.dedupeKey, underlying: d.draft.underlying, side: d.draft.side, score: d.score }));
  const decisions = clusterCorrelated(items, (o.active ?? []).filter((a) => seriesBy.has(a.underlying)), corr, { threshold: cfg.correlationThreshold, minOverlap: cfg.correlationMinOverlap });
  const open: typeof drafts = [];
  drafts.forEach((d, i) => {
    const c = decisions[i]!;
    if (c.heldBy) { skipped.push({ underlying: d.draft.underlying, reason: "CORRELATED_HELD", detail: `${d.signal.setup}:${c.heldBy.underlying}:${c.heldBy.correlation}`, evidence: { series: d.read, setup: setupEvidence(d.signal), rank: { score: d.rank.score, minimum: cfg.minRankScore, factors: d.rank.factors }, correlation: { method: CORRELATION_METHOD_VERSION, threshold: cfg.correlationThreshold, heldBy: c.heldBy } } }); return; }
    if (c.held.length || c.activePeers.length || c.oppositeSide.length) d.draft.evidence.push({ kind: "correlated_candidates", method: CORRELATION_METHOD_VERSION, threshold: cfg.correlationThreshold, minOverlap: cfg.correlationMinOverlap, held: c.held, activePeers: c.activePeers, oppositeSide: c.oppositeSide });
    d.draft.evidence.push(evidenceBalance({ tickKnown: d.tick.tick !== null, rank: d.rank, screen: d.screen, mtf: d.mtf, levels: d.levels, side: d.draft.side, correlation: c }));
    open.push(d);
  });
  open.sort((a, b) => b.score - a.score || a.draft.dedupeKey.localeCompare(b.draft.dedupeKey)); // deterministic order
  const kept = open.slice(0, cfg.maxCandidatesPerScan);
  for (const d of open.slice(cfg.maxCandidatesPerScan)) skipped.push({ underlying: d.draft.underlying, reason: "OVER_SCAN_CAP", detail: d.draft.setup });
  return { ...base, status: "COMPLETED", errorKind: null, scanned, drafts: kept.map((k) => k.draft), skipped };
}
