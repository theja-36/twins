/**
 * ONE BACKTEST RUN: splits, parameter selection on training data only, simulation, statistics by scope, benchmark, and a checksum of the whole result. Deterministic: the same strategy version,
 * specification, dataset version and engine version always produce the same trades, the same statistics and the same checksum.
 *
 * Parameter selection (only when the grid has more than one set): the set with the best mean R on the SELECTION data (the validation segment if there is one, otherwise the training segment; in
 * walk-forward, each fold's own training segment) among sets with at least `MIN_SELECTION_TRADES` trades there. TEST data is never consulted to choose anything. The number of sets tried
 * (times the number of folds) is reported as `trials`, because trying many sets inflates the best one's apparent result.
 */
import { dec, str, type Dec } from "@twins/planning";
import { computeMetrics, type Metrics } from "./metrics";
import { REGIME_VERSION } from "./regime";
import type { RegimeRule } from "./regimeRules";
import { resolveParams, ruleFor, type Rule } from "./rules";
import { simulate, type SimResult, type SimTrade } from "./simulate";
import { buildSegments, type Segment } from "./splits";
import { ENGINE_VERSION, QuantError, canonicalJson, f6, istDay, istHour, sha256, type BacktestSpec, type Series } from "./types";

export const MIN_SELECTION_TRADES = 10;
export interface TradeRow {
  seq: number; segment: string; instrument: string; side: "BUY" | "SELL"; signalAt: string; entryAt: string; exitAt: string; entryPrice: string; exitPrice: string; quantity: number; exitReason: string; ambiguous: boolean;
  grossPnl: string; totalCosts: string; netPnl: string; detail: { stop: string; target: string | null; riskAmount: string; rMultiple: number | null; regime: string; feeVersion: string; holdingBars: number; reasons: string[]; costs: Record<string, string>; parameters: Record<string, number> };
}
export interface RunResult {
  engineVersion: string; family: string; ruleVersion: string; trades: TradeRow[]; metrics: Record<string, unknown>;
  summary: { trades: number; inSampleTrades: number; outOfSampleTrades: number; netProfit: string; outOfSampleNetProfit: string | null; ambiguousTrades: number; signals: number; skipped: Record<string, number>; trials: number; folds: number; split: string; breakdownBasis: "OUT_OF_SAMPLE" | "ALL"; chosen: Array<{ fold: number; parameters: Record<string, number>; selectedOn: string; qualified: boolean }>; bars: number; notModelled: string[]; versions: Record<string, string>; /** step 15: present only when the version has one */ regimeRule?: RegimeRule;
    /** present on a SIGNAL_REPLAY run only: how many signals could be scored at all */ replay?: { originals: number; duplicates: number; verifiable: number; verifiableShare: number | null; outcomes: Record<string, number>; sourceLabel: string } };
  checksum: string;
}
export interface RunHooks { progress?: (pct: number) => void | Promise<void>; cancelled?: () => boolean | Promise<boolean> }
const NOT_MODELLED = ["partial fills and partial exits", "market impact and order-book depth", "the order of touches inside one bar (such trades are marked ambiguous and the stop is taken)", "margin requirements and overnight financing", "compounding (capital is constant)"];
const money4 = (d: Dec): string => str(d, 4);

export async function runBacktest(input: { family: string; baseParameters: Record<string, number>; spec: BacktestSpec; series: readonly Series[]; /** step 15: the version's enforced regime rule, or none */ regimeRule?: RegimeRule | null }, hooks: RunHooks = {}): Promise<RunResult> {
  const { spec } = input, rule = ruleFor(input.family) as Rule | undefined;
  if (!rule) throw new QuantError("UNKNOWN_FAMILY");
  const sets = (spec.parameterGrid.length ? spec.parameterGrid : [{}]).map((g) => { const r = resolveParams(rule, { ...input.baseParameters, ...g }); if (!r.ok) throw new QuantError("BAD_PARAMETERS", r.problems.join("; ")); return r.params; });
  if (input.series.length === 0) throw new QuantError("NO_DATA");
  const capital = dec(spec.capital); if (capital <= 0n) throw new QuantError("BAD_CAPITAL");
  const perInstrument = input.series.map((s) => { const terms = spec.terms[s.instrument]; if (!terms) throw new QuantError("NO_INSTRUMENT_TERMS", s.instrument); return { s, terms, segments: buildSegments(s.t.length, spec.split) }; });
  const folds = Math.max(...perInstrument.map((p) => p.segments.reduce((m, g) => Math.max(m, g.fold), 0)));
  const unitsTotal = perInstrument.reduce((a, p) => a + p.segments.length, 0) * sets.length; let unitsDone = 0;
  const cache = new Map<string, SimResult>();
  const sim = async (pi: number, seg: Segment, set: number): Promise<SimResult> => {
    const key = `${pi}|${seg.label}|${set}`, hit = cache.get(key); if (hit) return hit;
    if (hooks.cancelled && (await hooks.cancelled())) throw new QuantError("CANCELLED");
    const p = perInstrument[pi] as (typeof perInstrument)[number];
    const r = simulate({ series: p.s, rule, params: sets[set] as Record<string, number>, execution: spec.execution, sizing: spec.sizing, capital, terms: p.terms, fees: spec.fees, from: seg.from, to: seg.to, regimeRule: input.regimeRule ?? null });
    cache.set(key, r); unitsDone++; if (hooks.progress) await hooks.progress(Math.min(99, Math.floor((unitsDone / unitsTotal) * 100)));
    return r;
  };
  const segsOf = (pi: number, role: Segment["role"], fold: number): Segment[] => (perInstrument[pi] as (typeof perInstrument)[number]).segments.filter((g) => g.role === role && g.fold === fold);
  const meanR = (ts: readonly SimTrade[]): number | null => { const rs = ts.filter((t) => t.riskAmount > 0n).map((t) => Number(t.netPnl) / Number(t.riskAmount)); return rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null; };
  // 1. choose a parameter set per fold, on selection data only
  const chosen: RunResult["summary"]["chosen"] = [], pick = new Map<number, number>();
  for (const fold of spec.split.kind === "WALK_FORWARD" ? Array.from({ length: folds }, (_, k) => k + 1) : [0]) {
    let best = 0, bestScore: number | null = null, qualified = sets.length === 1; const role: Segment["role"] = spec.split.kind === "HOLDOUT" && spec.split.validationPct > 0 ? "VALIDATION" : "TRAIN";
    if (sets.length > 1) for (let k = 0; k < sets.length; k++) {
      const ts: SimTrade[] = []; for (let pi = 0; pi < perInstrument.length; pi++) for (const g of segsOf(pi, role, fold)) ts.push(...(await sim(pi, g, k)).trades);
      const score = meanR(ts); if (ts.length >= MIN_SELECTION_TRADES && score !== null && (bestScore === null || score > bestScore)) { best = k; bestScore = score; qualified = true; }
    }
    pick.set(fold, best); chosen.push({ fold, parameters: sets[best] as Record<string, number>, selectedOn: sets.length > 1 ? role : "NOT_SELECTED", qualified });
  }
  // 2. the reported trades: in-sample (holdout / none only) and every TEST segment with that fold's chosen set
  type Tagged = { t: SimTrade; segment: string; fold: number; set: number };
  const tagged: Tagged[] = [], scopeSims = new Map<string, SimResult[]>(), scopeDays = new Map<string, Set<string>>(), skipped: Record<string, number> = {}; let signals = 0, bars = 0;
  const note = (scope: string, r: SimResult, pi: number, g: Segment): void => { (scopeSims.get(scope) ?? scopeSims.set(scope, []).get(scope) as SimResult[]).push(r); const days = scopeDays.get(scope) ?? scopeDays.set(scope, new Set()).get(scope) as Set<string>; const s = (perInstrument[pi] as (typeof perInstrument)[number]).s; for (let j = g.from; j <= g.to; j++) days.add(istDay(s.t[j] as number)); };
  const trainMetrics: Record<string, Metrics> = {};
  for (let pi = 0; pi < perInstrument.length; pi++) for (const g of (perInstrument[pi] as (typeof perInstrument)[number]).segments) {
    const set = pick.get(spec.split.kind === "WALK_FORWARD" ? g.fold : 0) ?? 0, r = await sim(pi, g, set), isTest = g.role === "TEST";
    if (spec.split.kind === "WALK_FORWARD" && !isTest) { note(`FOLD:${g.fold}:TRAIN`, r, pi, g); continue; } // walk-forward training windows overlap: their statistics are kept per fold, their trades are not listed
    const segment = isTest ? (spec.split.kind === "WALK_FORWARD" ? `FOLD_${g.fold}` : "OUT_OF_SAMPLE") : "IN_SAMPLE";
    for (const t of r.trades) tagged.push({ t, segment, fold: g.fold, set });
    for (const [k, v] of Object.entries(r.skipped)) skipped[k] = (skipped[k] ?? 0) + v; signals += r.signals; bars += r.bars;
    note("ALL", r, pi, g); note(isTest ? "OUT_OF_SAMPLE" : "IN_SAMPLE", r, pi, g); if (isTest && spec.split.kind === "WALK_FORWARD") note(`FOLD:${g.fold}`, r, pi, g);
  }
  tagged.sort((a, b) => a.t.entryAt - b.t.entryAt || a.t.instrument.localeCompare(b.t.instrument) || a.t.exitAt - b.t.exitAt);
  const isOos = (x: Tagged): boolean => x.segment !== "IN_SAMPLE", ctxOf = (scope: string) => { const rs = scopeSims.get(scope) ?? []; return { capital, bars: rs.reduce((a, r) => a + r.bars, 0), barsInMarket: rs.reduce((a, r) => a + r.barsInMarket, 0), tradingDays: [...(scopeDays.get(scope) ?? [])].sort() }; };
  const metrics: Record<string, unknown> = {};
  metrics["ALL"] = computeMetrics(tagged.map((x) => x.t), ctxOf("ALL"));
  if (scopeSims.has("IN_SAMPLE")) metrics["IN_SAMPLE"] = computeMetrics(tagged.filter((x) => !isOos(x)).map((x) => x.t), ctxOf("IN_SAMPLE"));
  if (scopeSims.has("OUT_OF_SAMPLE")) metrics["OUT_OF_SAMPLE"] = computeMetrics(tagged.filter(isOos).map((x) => x.t), ctxOf("OUT_OF_SAMPLE"));
  for (const scope of [...scopeSims.keys()].filter((k) => k.startsWith("FOLD:")).sort()) {
    const parts = scope.split(":"), fold = Number(parts[1]);
    if (parts[2] === "TRAIN") { const m = computeMetrics((scopeSims.get(scope) as SimResult[]).flatMap((r) => r.trades), ctxOf(scope)); trainMetrics[scope] = m; metrics[scope] = m; }
    else metrics[scope] = computeMetrics(tagged.filter((x) => x.segment === `FOLD_${fold}`).map((x) => x.t), ctxOf(scope));
  }
  // 3. breakdowns on out-of-sample trades when there are any (otherwise on everything, and the summary says so)
  const hasOos = tagged.some(isOos), basis = tagged.filter((x) => (hasOos ? isOos(x) : true)), bctx = ctxOf(hasOos ? "OUT_OF_SAMPLE" : "ALL");
  const group = (prefix: string, key: (x: Tagged) => string): void => { const m = new Map<string, SimTrade[]>(); for (const x of basis) (m.get(key(x)) ?? m.set(key(x), []).get(key(x)) as SimTrade[]).push(x.t); for (const [k, ts] of [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))) metrics[`${prefix}:${k}`] = computeMetrics(ts, { ...bctx, bars: 0, barsInMarket: 0 }); };
  group("REGIME", (x) => x.t.regime); group("INSTRUMENT", (x) => x.t.instrument); group("HOUR", (x) => String(istHour(x.t.entryAt)).padStart(2, "0")); group("SIDE", (x) => x.t.side);
  // 4. benchmark: buy and hold over the same bars, gross of costs (stated as such)
  for (const p of perInstrument) { const gs = p.segments.filter((g) => (hasOos ? g.role === "TEST" : true)), a = Math.min(...gs.map((g) => g.from)), b = Math.max(...gs.map((g) => g.to)), first = p.s.o[a] as Dec, last = p.s.c[b] as Dec;
    metrics[`BENCHMARK:${p.s.instrument}`] = { kind: "BUY_AND_HOLD", basis: hasOos ? "OUT_OF_SAMPLE" : "ALL", from: new Date(p.s.t[a] as number).toISOString(), to: new Date(p.s.t[b] as number).toISOString(), firstOpen: money4(first), lastClose: money4(last), returnPct: f6((Number(last - first) / Number(first)) * 100), costs: "not included" }; }
  // 5. parameter sensitivity on test data: a DIAGNOSTIC of robustness, never an input to selection
  if (sets.length > 1) { const rows = []; for (let k = 0; k < sets.length; k++) { const ts: SimTrade[] = []; for (let pi = 0; pi < perInstrument.length; pi++) for (const g of (perInstrument[pi] as (typeof perInstrument)[number]).segments.filter((x) => x.role === "TEST")) ts.push(...(await sim(pi, g, k)).trades); rows.push({ parameters: sets[k], trades: ts.length, meanR: f6(meanR(ts)), netProfit: str(ts.reduce((a, t) => a + t.netPnl, 0n), 2) }); }
    metrics["SENSITIVITY"] = { basis: "TEST segments; diagnostic only, never used to choose parameters", sets: rows }; }
  const trades: TradeRow[] = tagged.map((x, seq) => { const t = x.t; return { seq, segment: x.segment, instrument: t.instrument, side: t.side, signalAt: new Date(t.signalAt).toISOString(), entryAt: new Date(t.entryAt).toISOString(), exitAt: new Date(t.exitAt).toISOString(), entryPrice: money4(t.entryPrice), exitPrice: money4(t.exitPrice), quantity: t.quantity, exitReason: t.exitReason, ambiguous: t.ambiguous,
    grossPnl: money4(t.grossPnl), totalCosts: money4(t.totalCosts), netPnl: money4(t.netPnl), detail: { stop: money4(t.stop), target: t.target === null ? null : money4(t.target), riskAmount: money4(t.riskAmount), rMultiple: t.riskAmount > 0n ? f6(Number(t.netPnl) / Number(t.riskAmount)) : null, regime: t.regime, feeVersion: t.feeVersion, holdingBars: t.exitIdx - t.entryIdx + 1, reasons: t.reasons, costs: Object.fromEntries(Object.entries(t.costs).map(([k, v]) => [k, money4(v)])), parameters: sets[x.set] as Record<string, number> } }; });
  const oos = metrics["OUT_OF_SAMPLE"] as Metrics | undefined, all = metrics["ALL"] as Metrics;
  const summary: RunResult["summary"] = { trades: trades.length, inSampleTrades: tagged.filter((x) => !isOos(x)).length, outOfSampleTrades: tagged.filter(isOos).length, netProfit: all.netProfit, outOfSampleNetProfit: oos ? oos.netProfit : null, ambiguousTrades: all.ambiguous, signals, skipped,
    trials: sets.length * Math.max(1, spec.split.kind === "WALK_FORWARD" ? folds : 1), folds, split: spec.split.kind, breakdownBasis: hasOos ? "OUT_OF_SAMPLE" : "ALL", chosen, bars, notModelled: NOT_MODELLED, versions: { engine: ENGINE_VERSION, rule: `${rule.family}@${rule.version}`, regime: REGIME_VERSION }, ...(input.regimeRule ? { regimeRule: input.regimeRule } : {}) };
  void trainMetrics;
  const checksum = sha256(canonicalJson({ engine: ENGINE_VERSION, family: rule.family, ruleVersion: rule.version, spec, baseParameters: input.baseParameters, ...(input.regimeRule ? { regimeRule: input.regimeRule } : {}), trades, metrics }));
  if (hooks.progress) await hooks.progress(100);
  return { engineVersion: ENGINE_VERSION, family: rule.family, ruleVersion: rule.version, trades, metrics, summary, checksum };
}
