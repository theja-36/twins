/**
 * Phase 9 validation of the INDEPENDENT OPPORTUNITY ENGINE on historical bars (27 Nov 2026). READ-ONLY: it reads an OHLC file (twins-ohlc-v1) in place, writes nothing and calls no provider.
 *
 * The scan is replayed bar by bar exactly as the cycle runs it:
 *   - duplicates (the same dedupe key) are not created twice;
 *   - a newer setup supersedes an older active one;
 *   - the correlation hold (GR-03) sees the candidates that are still active;
 *   - every active candidate is revalidated on the last close.
 * Then, with the platform's OWN evaluators:
 *   - QUALITY: each candidate's outcome by `outcome-eval-v1` (entry reached? a target before the stop?), by family. A same-bar stop-and-target is UNVERIFIABLE, never a guess.
 *   - FALSE POSITIVES: candidates whose stop came before any target.
 *   - DUPLICATE EXPOSURE: each held proposal's outcome against the outcome of the candidate that held it.
 *   - MISSED CANDIDATES (hindsight, labelled as such): at every slot, an ex-post trade on each side with the scanner's own stop rule (1.5 ATR, at least 0.3%) and one 2R target, evaluated the same way.
 *     A winning one that the engine did not propose on that side is "missed", with the scan's recorded reason.
 *   - RISK VALIDATION: every candidate through the deterministic risk engine (preflightRisk + sizePosition + assessRisk), with TEST-ONLY instrument terms (sourceKind FIXTURE) and the stated policy minimum.
 *   - EVIDENCE LINEAGE: each candidate's recorded series fingerprint, config hash, versions, family, levels and balance, recomputed from the exact bars it read.
 * What comes out is evidence about THIS sample only: no win rate is claimed, nothing is calibrated, and costs and slippage are ignored in the R figures.
 */
import { readFileSync } from "node:fs";
import { memoryOhlcProvider, parseOhlcFile, type OhlcSeries } from "@twins/agents";
import { evaluateOutcome, type FinalOutcome, type Series as HistSeries } from "@twins/historical";
import {
  ACTIVE_STATES, DEFAULT_OPPORTUNITY_CONFIG, SCAN_ENGINE_VERSION, SETUP_DETECTOR_VERSION, atrOf, opportunityConfigSha256, revalidate, runOpportunityScan, seriesSha256,
  type ActivePeer, type CandidateDraft, type CandidateState, type OpportunityConfig, type ScanSkip,
} from "@twins/opportunity";
import { DEFAULT_RISK_EXTRAS, assessRisk, preflightRisk, sizePosition, type FeeSchedule, type InstrumentSpec, type RiskContext } from "@twins/planning";

export const VALIDATION_VERSION = "opportunity-validation-v1";
type Ev = Record<string, unknown>;
interface Tracked { draft: CandidateDraft; slotAt: Date; state: CandidateState; endedBy: string | null }
export interface ValidationInput { series: Record<string, OhlcSeries>; market: string; config: OpportunityConfig; warmupBars: number; minRewardToRisk: string[]; /** V-1: the tick the scan aligns levels to (null = unknown, as without instrument terms) */ tick?: number | null }
type Bucket = "TARGET_FIRST" | "STOP_FIRST" | "NO_ENTRY" | "OPEN_AT_EXPIRY" | "UNVERIFIABLE" | "INVALID";
const bucketOf = (o: FinalOutcome): Bucket => (o.startsWith("WIN_") ? "TARGET_FIRST" : o === "LOSS_SL" ? "STOP_FIRST" : o === "NO_ENTRY" || o === "EXPIRED_NO_ENTRY" ? "NO_ENTRY" : o === "EXPIRED_AFTER_ENTRY" ? "OPEN_AT_EXPIRY" : o === "INVALID_SIGNAL" ? "INVALID" : "UNVERIFIABLE");
const inc = (m: Record<string, number>, k: string, n = 1) => { m[k] = (m[k] ?? 0) + n; };
const r2 = (x: number) => Math.round(x * 100) / 100;
/** NSE: a weekend plus a holiday is not a data gap; anything longer is. */
const ALLOWED_GAP_SECONDS = 4 * 86_400;
/** The number of bars the scan asks its provider for (scan.ts). */
const SCAN_READ_LIMIT = 250;

const histSeries = (s: OhlcSeries, market: string): HistSeries => ({
  key: { kind: "equity_price", symbol: s.symbol, market, strike: null, optionType: null, expiry: null }, intervalSeconds: s.intervalSeconds, allowedGapSeconds: ALLOWED_GAP_SECONDS, sha256: seriesSha256(s),
  bars: s.bars.map((b) => ({ ts: new Date(b.t), open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume, openInterest: null, impliedVolatility: null })),
});
/** The platform's outcome evaluator on an index LEVEL series (evaluated as a price path; an index is not itself tradable). */
function outcome(s: HistSeries, o: { side: "BUY" | "SELL"; entry: number; stop: number; targets: number[]; at: Date; ttlMinutes: number; evaluatedAt: Date }) {
  return evaluateOutcome({ side: o.side === "BUY" ? "buy" : "sell", instrumentType: "equity", underlying: s.key.symbol, market: s.key.market, entry: { type: "at", price: o.entry }, stopLoss: o.stop, targets: o.targets, optionType: null, strike: null, expiryDate: null, levelBasis: null, intent: null, timeValidity: `${o.ttlMinutes} minutes`, signalTime: o.at },
    { horizonDays: 30, intrabarPolicy: "unverifiable", tzOffsetMinutes: null, nearTolerancePct: null, evaluatedAt: o.evaluatedAt }, { series: s, underlyingAvailable: true });
}
/** R reached by an outcome, gross: a win at target k is that target's distance in R; a stop is -1R. */
function rOf(fin: FinalOutcome, entry: number, stop: number, targets: number[]): number | null {
  const risk = Math.abs(entry - stop); if (!(risk > 0)) return null;
  const m = /^WIN_T(\d)$/.exec(fin); if (m) { const t = targets[Number(m[1]) - 1]; return t === undefined ? null : r2(Math.abs(t - entry) / risk); }
  return fin === "LOSS_SL" ? -1 : null;
}
const TEST_SPEC = (u: string, market: string, tick: string): InstrumentSpec => ({ specVersion: "validation-test-only", sourceKind: "FIXTURE", sourceRef: "TEST-ONLY", effectiveFrom: "2020-01-01T00:00:00Z", effectiveTo: null, exchange: market, underlying: u, instrumentType: "equity", segment: "EQ", lotSize: "1", tickSize: tick, freezeQuantity: null, maxLots: null });
const TEST_FEES: FeeSchedule = { feeVersion: "validation-test-only", sourceKind: "FIXTURE", sourceRef: "TEST-ONLY", effectiveFrom: "2020-01-01T00:00:00Z", effectiveTo: null, segment: "EQ", brokerage: { kind: "FLAT", perOrder: "20" }, exchangeChargePct: "0.00297", sebiPct: "0.0001", stampDutyBuyPct: "0.003", sttSellPct: "0.1", sttBuyPct: "0", gstPctOnServices: "18", otherPerOrder: "0" };
/** The deterministic risk engine on one candidate, as a trader's preflight would run it. Liquidity is taken as available so that only the LEVELS and the policy decide. */
function riskOf(d: CandidateDraft, now: Date, market: string, minRewardToRisk: string, tick: string) {
  const ctx: RiskContext = {
    now, userId: "00000000-0000-4000-8000-00000000a11d", extras: DEFAULT_RISK_EXTRAS, capital: { total: "1000000", available: "1000000" },
    limits: { policyVersion: 1, riskPercent: "1", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 5, maxLots: 100000, minRewardToRisk, allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, maxPositionNotionalPct: null },
    candidate: { id: d.dedupeKey.slice(0, 16), source: "INDEPENDENT", underlying: d.underlying, exchange: market, side: d.side, instrumentType: "equity", entry: d.entryLow, stop: d.stopLoss, stopBasis: "price", targets: d.targets, expiry: null, setup: d.setup },
    spec: TEST_SPEC(d.underlying, market, tick), fees: TEST_FEES, portfolio: { openPositions: [], realizedLossToday: "0", equityCurve: null, asOf: now.toISOString() }, regime: null, liquidityQuoteAvailable: true, controls: [], evidence: ["validation:replay"],
  };
  const pre = preflightRisk(ctx);
  const sizing = sizePosition({ side: d.side, entry: d.entryLow, stop: d.stopLoss, stopBasis: "price", targets: d.targets, spec: ctx.spec, fees: ctx.fees, capital: ctx.capital, caps: pre.caps, sizeMultiplier: pre.sizeMultiplier, slippageBps: { entry: 5, exit: 5 }, policy: { riskPercent: "1", maxRiskPerTrade: null, maxLots: 100000, maxPositionNotionalPct: null } });
  const dec = assessRisk(ctx, pre, sizing, null);
  return { verdict: dec.verdict, blocks: dec.reasons.filter((x) => x.severity === "BLOCK").map((x) => x.code), firstTargetR: sizing.status === "SIZED" ? sizing.targets[0]?.grossRewardToRisk ?? null : null };
}

export async function validateOpportunityEngine(inp: ValidationInput) {
  const cfg = inp.config, syms = Object.keys(inp.series), N = Math.min(...syms.map((s) => inp.series[s]!.bars.length)), iv = inp.series[syms[0]!]!.intervalSeconds;
  const full = Object.fromEntries(syms.map((s) => [s, histSeries(inp.series[s]!, inp.market)])), lastEnd = new Date(Math.max(...syms.map((s) => Date.parse(inp.series[s]!.bars.at(-1)!.t))) + iv * 1000);
  const tracked = new Map<string, Tracked>(), held: Array<{ skip: ScanSkip; slotAt: Date }> = [], skipsBySlot = new Map<string, ScanSkip[]>();
  const lineage = { checked: 0, seriesMatch: 0, configMatch: 0, versionsMatch: 0, familyPresent: 0, levelsMatch: 0, balancePresent: 0 }, configSha = opportunityConfigSha256(cfg);
  let slots = 0;
  for (let end = inp.warmupBars; end <= N; end++) {
    const slice: Record<string, OhlcSeries> = Object.fromEntries(syms.map((s) => [s, { ...inp.series[s]!, bars: inp.series[s]!.bars.slice(0, end) }]));
    const lastBar = slice[syms[0]!]!.bars.at(-1)!, now = new Date(Date.parse(lastBar.t) + iv * 1000 + 60_000), slotKey = lastBar.t;
    const active: ActivePeer[] = [...tracked.values()].filter((t) => ACTIVE_STATES.includes(t.state) && t.draft.expiresAt > now).map((t) => ({ candidateId: t.draft.dedupeKey, underlying: t.draft.underlying, side: t.draft.side, rankScore: t.draft.rankScore, source: "INDEPENDENT" }));
    const ohlc = memoryOhlcProvider({ name: "historical-replay", asOf: now.toISOString(), series: Object.fromEntries(syms.map((s) => [`${inp.market}:${s}`, slice[s]!])) });
    const out = await runOpportunityScan({ ...(inp.tick ? { tickSize: async () => inp.tick ?? null } : {}), active, universe: syms.map((u) => ({ underlying: u, eligible: true })), ohlc, regime: null, config: cfg, now, slotKey });
    slots++;
    skipsBySlot.set(slotKey, out.skipped);
    for (const sk of out.skipped) if (sk.reason === "CORRELATED_HELD") held.push({ skip: sk, slotAt: now });
    for (const d of out.drafts) {
      if (tracked.has(d.dedupeKey)) continue; // the unique dedupe key: a repeat is a no-op
      for (const t of tracked.values()) if (ACTIVE_STATES.includes(t.state) && t.draft.underlying === d.underlying && t.draft.side === d.side && t.draft.setup === d.setup) { t.state = "SUPERSEDED"; t.endedBy = "SUPERSEDED_BY_NEWER_SETUP"; }
      tracked.set(d.dedupeKey, { draft: d, slotAt: now, state: "NEW", endedBy: null });
      // lineage: what the candidate says it read, recomputed from the exact slice
      const ev = d.evidence as Ev[], prov = ev.find((e) => e["kind"] === "provenance") as { series?: { seriesSha256?: string }; configSha256?: string; engineVersion?: string } | undefined;
      const setupEv = ev.find((e) => e["kind"] === "setup"), levels = ev.find((e) => e["kind"] === "levels") as { kept?: number[] } | undefined;
      lineage.checked++;
      if (prov?.series?.seriesSha256 === seriesSha256({ ...slice[d.underlying]!, bars: slice[d.underlying]!.bars.slice(-SCAN_READ_LIMIT) })) lineage.seriesMatch++; // the scan reads the newest 250 bars
      if (prov?.configSha256 === configSha) lineage.configMatch++;
      if (prov?.engineVersion === SCAN_ENGINE_VERSION && setupEv?.["detector"] === SETUP_DETECTOR_VERSION) lineage.versionsMatch++;
      if (ev.some((e) => e["kind"] === "strategy_family")) lineage.familyPresent++;
      if (levels && JSON.stringify(levels.kept) === JSON.stringify(d.targets)) lineage.levelsMatch++;
      if (ev.some((e) => e["kind"] === "evidence_balance")) lineage.balancePresent++;
    }
    // revalidation on the last close, as the cycle does with the last price
    for (const t of tracked.values()) {
      if (!ACTIVE_STATES.includes(t.state)) continue;
      const px = slice[t.draft.underlying]!.bars.at(-1)!.close, r = revalidate({ side: t.draft.side, invalidation: t.draft.invalidation, stopLoss: t.draft.stopLoss, targets: t.draft.targets, expiresAt: t.draft.expiresAt }, { price: px, asOf: now.toISOString() }, now, cfg.maxPriceAgeMinutes + iv / 60 + 1);
      if (r.outcome === "INVALIDATED" || r.outcome === "EXPIRED") { t.state = r.outcome; t.endedBy = r.reason; }
    }
  }
  // QUALITY and FALSE POSITIVES
  const quality = { candidates: tracked.size, byBucket: {} as Record<string, number>, byFamily: {} as Record<string, Record<string, number>>, unverifiableReasons: {} as Record<string, number>, rGross: [] as number[], endedByRevalidation: {} as Record<string, number> };
  const bucketByKey = new Map<string, Bucket>();
  for (const t of tracked.values()) {
    const d = t.draft, o = outcome(full[d.underlying]!, { side: d.side, entry: d.entryLow, stop: d.stopLoss, targets: d.targets, at: t.slotAt, ttlMinutes: cfg.candidateTtlMinutes, evaluatedAt: lastEnd });
    const b = bucketOf(o.finalOutcome), fam = String(((d.evidence as Ev[]).find((e) => e["kind"] === "strategy_family") ?? {})["family"] ?? "?");
    bucketByKey.set(d.dedupeKey, b); inc(quality.byBucket, b); quality.byFamily[fam] ??= {}; inc(quality.byFamily[fam]!, b);
    if (b === "UNVERIFIABLE") inc(quality.unverifiableReasons, o.primaryReason ?? "unknown");
    const r = rOf(o.finalOutcome, d.entryLow, d.stopLoss, d.targets); if (r !== null) quality.rGross.push(r);
    if (t.endedBy) inc(quality.endedByRevalidation, t.endedBy);
  }
  // DUPLICATE EXPOSURE: a held proposal against the candidate that held it
  const dup = { held: held.length, comparable: 0, sameOutcome: 0, pairs: {} as Record<string, number>, heldUnverifiableReasons: {} as Record<string, number> };
  for (const h of held) {
    const s = h.skip.evidence?.setup, by = h.skip.evidence?.correlation?.heldBy;
    if (!s || !by) continue;
    const ho = outcome(full[h.skip.underlying]!, { side: s.side, entry: s.entry, stop: s.stop, targets: s.targets, at: h.slotAt, ttlMinutes: cfg.candidateTtlMinutes, evaluatedAt: lastEnd }), hb = bucketOf(ho.finalOutcome);
    if (hb === "UNVERIFIABLE") inc(dup.heldUnverifiableReasons, ho.primaryReason ?? "unknown");
    const lb = bucketByKey.get(by.key ?? by.candidateId ?? "");
    if (!lb) continue;
    dup.comparable++; if (hb === lb) dup.sameOutcome++; inc(dup.pairs, `${lb} / held ${hb}`);
  }
  // MISSED CANDIDATES (hindsight)
  const missed = { opportunities: 0, episodes: 0, captured: 0, missedByReason: {} as Record<string, number> };
  const proposedAt = new Set([...tracked.values()].map((t) => `${t.draft.underlying}|${t.draft.side}|${t.slotAt.toISOString()}`)), lastOpp = new Map<string, number>();
  for (let end = inp.warmupBars; end <= N; end++) {
    for (const sym of syms) {
      const bars = inp.series[sym]!.bars.slice(0, end), last = bars.at(-1)!, atr = atrOf(bars, 14); if (atr === null) continue;
      const at = new Date(Date.parse(last.t) + iv * 1000 + 60_000), dist = Math.max(1.5 * atr, last.close * 0.003);
      for (const side of ["BUY", "SELL"] as const) {
        const sgn = side === "BUY" ? 1 : -1, stop = last.close - sgn * dist, target = last.close + sgn * 2 * dist;
        if (bucketOf(outcome(full[sym]!, { side, entry: last.close, stop, targets: [target], at, ttlMinutes: cfg.candidateTtlMinutes, evaluatedAt: lastEnd }).finalOutcome) !== "TARGET_FIRST") continue;
        missed.opportunities++;
        const k = `${sym}|${side}`; if (lastOpp.get(k) !== end - 1) missed.episodes++; lastOpp.set(k, end);
        const heldHere = held.some((h) => h.skip.underlying === sym && h.skip.evidence?.setup?.side === side && h.slotAt.getTime() === at.getTime());
        if (proposedAt.has(`${sym}|${side}|${at.toISOString()}`) || heldHere) { missed.captured++; continue; }
        const why = (skipsBySlot.get(last.t) ?? []).filter((s) => s.underlying === sym).map((s) => s.reason);
        inc(missed.missedByReason, why.length ? [...new Set(why)].sort().join("+") : "PROPOSED_OTHER_SIDE_OR_NOTHING_RECORDED");
      }
    }
  }
  // RISK VALIDATION
  // tick 0.05 is the exchange tick for index and option prices; tick 0.01 isolates the LEVELS from the tick so that the policy rules show
  const risk: Record<string, { verdicts: Record<string, number>; blocks: Record<string, number>; firstTargetR: Record<string, number> }> = {};
  for (const tick of ["0.05", "0.01"]) for (const m of inp.minRewardToRisk) {
    const acc = { verdicts: {} as Record<string, number>, blocks: {} as Record<string, number>, firstTargetR: {} as Record<string, number> };
    for (const t of tracked.values()) { const x = riskOf(t.draft, t.slotAt, inp.market, m, tick); inc(acc.verdicts, x.verdict); for (const b of x.blocks) inc(acc.blocks, b); if (x.firstTargetR !== null) inc(acc.firstTargetR, String(r2(Number(x.firstTargetR)))); }
    risk[`tick ${tick}, minimum R ${m}`] = acc;
  }
  const rs = quality.rGross, sumR = r2(rs.reduce((a, b) => a + b, 0));
  return {
    version: VALIDATION_VERSION, tick: inp.tick ?? null, sample: { symbols: syms, bars: N, intervalSeconds: iv, from: inp.series[syms[0]!]!.bars[0]!.t, to: inp.series[syms[0]!]!.bars.at(-1)!.t, slots, warmupBars: inp.warmupBars, configSha256: configSha },
    quality: { ...quality, rGross: { resolved: rs.length, sumR, meanR: rs.length ? r2(sumR / rs.length) : null } }, duplicateExposure: dup, missedHindsight: missed, risk, lineage,
    caveats: ["one sample of stale, provider-supplied bars labelled FIXTURE: evidence about this sample only, not a win rate", "index levels evaluated as a price path; an index is not itself tradable", "gross R: costs and slippage ignored", "no regime source: the regime factors are missing evidence", "missed candidates are HINDSIGHT labels"],
  };
}
/** CLI: `npx tsx scripts/research/opportunityValidation.ts <ohlc-file> <SYM,SYM> [market NSE] [warmup 200]`. Prints the summary as JSON. */
if (process.argv[1] && /opportunityValidation\.ts$/.test(process.argv[1])) {
  const [file, list, market = "NSE", warm = "200", tickArg] = process.argv.slice(2);
  if (!file || !list) { console.error("usage: opportunityValidation.ts <ohlc-file> <SYM,SYM> [market] [warmup]"); process.exit(2); }
  const p = parseOhlcFile(JSON.parse(readFileSync(file, "utf8"))), syms = list.split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
  const series: Record<string, OhlcSeries> = {};
  for (const sym of syms) { const s = await p.candles({ market, symbol: sym, limit: 100_000, to: new Date(8.64e15).toISOString() }); if (!s) { console.error(`no series for ${market}:${sym}`); process.exit(1); } series[sym] = s; }
  const out = await validateOpportunityEngine({ series, market, config: { ...DEFAULT_OPPORTUNITY_CONFIG, enabled: true, universe: syms, exchange: market, dataSource: "FIXTURE" }, warmupBars: Number(warm), minRewardToRisk: ["1", "1.5"], ...(tickArg ? { tick: Number(tickArg) } : {}) });
  console.log(JSON.stringify({ file, provider: p.name, providerAsOf: p.asOf, ...out }, null, 1));
}
