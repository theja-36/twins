import { createHash, randomUUID } from "node:crypto";
import { ohlcProblem, type OhlcProvider, type OhlcSeries, type RegimeProvider } from "@twins/agents";
import { opportunityConfigSha256, type OpportunityConfig } from "./config";
import { toCandidateDraft, type CandidateDraft } from "./candidate";
import { gateScan, screenRewardRisk, type ScanCalendar } from "./screen";
import { rankSetup, withSetupAgreement, type RankDetail, type Trend } from "./rank";
import { DEFAULT_SETUP_POLICY, SETUP_DETECTOR_VERSION, detectSetups, evaluateSetupRules, resample, trendOf, type SetupEvaluation, type SetupSignal } from "./setups";
import type { RewardRiskScreen } from "./screen";

export const SCAN_ENGINE_VERSION = "opportunity-scan-v1";
export const SCAN_KIND = "TECHNICAL_UNIVERSE";
export type SkipReason = "INELIGIBLE" | "NO_DATA" | "PROVIDER_ERROR" | "MALFORMED" | "SYMBOL_MISMATCH" | "STALE" | "FROM_FUTURE" | "INSUFFICIENT_HISTORY" | "REGIME_BLOCKED" | "NO_SETUP" | "BELOW_MIN_RANK" | "OVER_SCAN_CAP" | "MARKET_CLOSED" | "EVENT_WINDOW" | "REWARD_RISK_BELOW_MIN";
/**
 * What a scan READ for one instrument: which source and snapshot, how many bars over which period, and a fingerprint of exactly those bars. With it a result can be tied to its input and reproduced from a
 * retained copy of the snapshot. No bar is stored: the fingerprint is a hash, and the last close is the one price the setups are built on.
 */
export interface ScanSeriesEvidence { provider: string; providerAsOf: string | null; intervalSeconds: number; bars: number; firstBarAt: string; lastBarAt: string; lastClose: number; seriesSha256: string }
/** WHY an instrument produced no candidate, in figures: the series read, the rule conditions when no setup was found, and for a setup that was found but screened out its levels, rank and reward:risk screen. Evidence only. */
export interface ScanEvidence { series?: ScanSeriesEvidence; evaluation?: SetupEvaluation; higherTimeframeTrend?: Trend; setup?: Pick<SetupSignal, "setup" | "side" | "entry" | "stop" | "targets" | "riskPerUnit" | "reasons" | "signalBarAt" | "volumeConfirmed">; rank?: { score: number; minimum: number; factors: RankDetail["factors"] }; rewardRisk?: RewardRiskScreen }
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
export async function runOpportunityScan(o: { universe: readonly UniverseEntry[]; ohlc: OhlcProvider | null; regime: RegimeProvider | null; calendar?: ScanCalendar | null; config: OpportunityConfig; now: Date; slotKey: string; newId?: () => string }): Promise<ScanOutcome> {
  const base = { engineVersion: SCAN_ENGINE_VERSION, detectorVersion: SETUP_DETECTOR_VERSION, universeSize: o.universe.length, slotKey: o.slotKey, providerName: o.ohlc?.name ?? null, providerAsOf: o.ohlc?.asOf ?? null };
  const skipped: ScanSkip[] = [];
  if (o.universe.length === 0) return { ...base, status: "FAILED", errorKind: "NO_UNIVERSE", scanned: 0, drafts: [], skipped };
  if (!o.ohlc) return { ...base, status: "FAILED", errorKind: "NO_PROVIDER", scanned: 0, drafts: [], skipped: o.universe.map((u) => ({ underlying: u.underlying, reason: "NO_DATA" as const, detail: "no OHLC provider is configured" })) };
  const cfg = o.config, ids = o.newId ?? randomUUID, drafts: Array<{ draft: CandidateDraft; score: number }> = [];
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
    const read = seriesEvidence(series, o.ohlc); // what this instrument's result rests on, recorded whatever the result is

    let regime = null, regimeRef: string | null = null;
    if (o.regime) { try { regime = await o.regime.regimeFor(u.underlying, o.now); } catch { regime = null; } }
    const regimeUsable = regime !== null && regime.regime !== "UNKNOWN" && !regime.freshness.stale && regime.underlying === u.underlying;
    if (regime && regimeUsable) {
      regimeRef = `market_regime:${regime.version}:${regime.underlying}:${regime.asOf ?? "unknown"}`;
      if (regime.regime === "HIGH_VOLATILITY" || regime.riskOff) { skipped.push({ underlying: u.underlying, reason: "REGIME_BLOCKED", detail: regime.riskOff ? "RISK_OFF" : "HIGH_VOLATILITY", evidence: { series: read } }); continue; }
    }
    const signals = detectSetups(series, u.underlying);
    if (signals.length === 0) { const evaluation = evaluateSetupRules(series); skipped.push({ underlying: u.underlying, reason: "NO_SETUP", evidence: { series: read, ...(evaluation ? { evaluation } : {}) } }); continue; }
    // multi-timeframe confluence: the trend of each configured higher timeframe (resampled from the same series); all must agree with the side
    const htf: Trend[] = cfg.confluenceTimeframesSeconds.map((tf) => trendOf(resample(series!, tf)));
    const htfTrend: Trend = htf.length === 0 || htf.some((t) => t === "UNKNOWN") ? "UNKNOWN" : htf.every((t) => t === htf[0]) ? (htf[0] as Trend) : "NEUTRAL";
    for (const s of signals) {
      const others = signals.filter((x) => x !== s && x.side === s.side).map((x) => x.setup);
      const rank: RankDetail = withSetupAgreement(rankSetup(s, { htfTrend, regime, regimeUsable }), others);
      if (rank.score < cfg.minRankScore) { skipped.push({ underlying: u.underlying, reason: "BELOW_MIN_RANK", detail: `${s.setup}:${rank.score}`, evidence: { series: read, higherTimeframeTrend: htfTrend, setup: setupEvidence(s), rank: { score: rank.score, minimum: cfg.minRankScore, factors: rank.factors } } }); continue; }
      // reward:risk against structure (M16-08): a candidate whose path to the reference target is blocked by a near opposing swing level, or whose reward is too small, is screened out with the reason recorded
      const screen = screenRewardRisk(s, series, { minRewardRisk: cfg.minRewardRisk, lookbackBars: cfg.structureLookbackBars, swingK: DEFAULT_SETUP_POLICY.swingK });
      if (!screen.passed) { skipped.push({ underlying: u.underlying, reason: "REWARD_RISK_BELOW_MIN", detail: `${s.setup}:${screen.reason}:${screen.structuralRewardRisk ?? "n/a"}`, evidence: { series: read, higherTimeframeTrend: htfTrend, setup: setupEvidence(s), rank: { score: rank.score, minimum: cfg.minRankScore, factors: rank.factors }, rewardRisk: screen } }); continue; }
      drafts.push({ score: rank.score, draft: toCandidateDraft({ underlying: u.underlying, exchange: cfg.exchange, signal: s as SetupSignal, rank, screen, dataSource: cfg.dataSource, now: o.now, ttlMinutes: cfg.candidateTtlMinutes, correlationId: ids(), provenance: { series: read, providerName: o.ohlc.name, providerAsOf: o.ohlc.asOf, scanSlot: o.slotKey, regimeRef, engineVersion: SCAN_ENGINE_VERSION, configSha256: configSha, calendar: gate.status } }) });
    }
  }
  if (eligible > 0 && scanned === 0 && dataFailures === eligible) return { ...base, status: "FAILED", errorKind: "NO_USABLE_DATA", scanned, drafts: [], skipped };
  drafts.sort((a, b) => b.score - a.score || a.draft.dedupeKey.localeCompare(b.draft.dedupeKey)); // deterministic order
  const kept = drafts.slice(0, cfg.maxCandidatesPerScan);
  for (const d of drafts.slice(cfg.maxCandidatesPerScan)) skipped.push({ underlying: d.draft.underlying, reason: "OVER_SCAN_CAP", detail: d.draft.setup });
  return { ...base, status: "COMPLETED", errorKind: null, scanned, drafts: kept.map((k) => k.draft), skipped };
}
