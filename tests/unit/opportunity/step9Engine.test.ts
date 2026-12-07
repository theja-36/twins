import { describe, expect, it } from "vitest";
import type { OhlcSeries } from "../../../packages/agents/src/index";
import {
  COARSE_SETUP, STRATEGY_FAMILIES, STRATEGY_FAMILY_IDS, clusterCorrelated, evidenceBalance, familyOf, justifyLevels, loadOpportunityConfig, multiTimeframe, resample, returnsCorrelation, runOpportunityScan, validateOpportunityConfig,
  type SetupClass,
} from "../../../packages/opportunity/src/index";
import { LAST_BAR, NOW, breakoutUp, cfg, provider, regime, series } from "./fixtures";

/** Phase 7 step 9: strategy families, correlated candidates (GR-03), supporting and contradicting evidence, multi-timeframe evidence and justified levels. Synthetic series only; no provider is called. */
const universe = (...u: string[]) => u.map((underlying) => ({ underlying, eligible: true }));
/** A deterministic pseudo-random walk (no shared component between seeds), with a breakout on the last bar. */
function noisyBreakout(symbol: string, seed: number): OhlcSeries {
  const rnd = (i: number) => { const v = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453; return v - Math.floor(v) - 0.5; };
  const closes = Array.from({ length: 239 }, (_, i) => 100 + 0.02 * i + 1.5 * rnd(i)); closes.push(Math.max(...closes) + 3);
  return series(symbol, closes, { volumes: [...Array(239).fill(1000), 2500] });
}
/** The same closes as breakoutUp, scaled: identical returns, so the measured correlation is exactly 1. */
const scaled = (symbol: string, k: number): OhlcSeries => { const b = breakoutUp("AAA"); return { ...b, symbol, bars: b.bars.map((x) => ({ ...x, open: x.open * k, high: x.high * k, low: x.low * k, close: x.close * k })) }; };

describe("strategy-family registry", () => {
  it("places every setup class the detector can produce in exactly one family, and says nothing about performance", () => {
    const classes = Object.keys(COARSE_SETUP) as SetupClass[];
    for (const c of classes) expect(STRATEGY_FAMILIES.filter((f) => f.setupClasses.includes(c)), c).toHaveLength(1);
    expect(STRATEGY_FAMILIES.flatMap((f) => f.setupClasses).sort()).toEqual([...classes].sort());
    expect(familyOf("BREAKOUT_LONG").id).toBe("TREND_BREAKOUT"); expect(familyOf("REVERSAL_SHORT").id).toBe("MEAN_REVERSION");
    for (const f of STRATEGY_FAMILIES) expect(f).toMatchObject({ calibrated: false, backtested: false });
    expect(JSON.stringify(STRATEGY_FAMILIES)).not.toMatch(/win ?rate|probabilit|confidence/i);
  });
  it("the configuration enables every family by default, reads a list, and fails closed on an unknown, empty or repeated family", () => {
    expect(loadOpportunityConfig({}).families).toEqual(STRATEGY_FAMILY_IDS);
    expect(loadOpportunityConfig({ TWINS_OPPORTUNITY_FAMILIES: "momentum, trend_breakout" }).families).toEqual(["MOMENTUM", "TREND_BREAKOUT"]);
    expect(() => loadOpportunityConfig({ TWINS_OPPORTUNITY_FAMILIES: "MOMENTUM,ASTROLOGY" })).toThrow(/unknown strategy family/);
    expect(() => validateOpportunityConfig(cfg({ families: [] }))).toThrow(/at least one/);
    expect(() => validateOpportunityConfig(cfg({ families: ["MOMENTUM", "MOMENTUM"] }))).toThrow(/duplicates/);
    expect(() => loadOpportunityConfig({ TWINS_OPPORTUNITY_CORRELATION_THRESHOLD: "1.5" })).toThrow();
  });
  it("records the family of every candidate, and a switched-off family's setup is skipped with the reason", async () => {
    const on = await runOpportunityScan({ universe: universe("AAA"), ohlc: provider({ AAA: breakoutUp("AAA") }), regime: null, config: cfg(), now: NOW, slotKey: "s" });
    const d = on.drafts.find((x) => x.setup === "BREAKOUT")!;
    expect((d.evidence as Array<Record<string, unknown>>).find((e) => e["kind"] === "strategy_family")).toMatchObject({ family: "TREND_BREAKOUT", registry: "strategy-families-v1", calibrated: false });
    const off = await runOpportunityScan({ universe: universe("AAA"), ohlc: provider({ AAA: breakoutUp("AAA") }), regime: null, config: cfg({ families: ["MEAN_REVERSION"] }), now: NOW, slotKey: "s" });
    expect(off.drafts.filter((x) => x.setup === "BREAKOUT")).toEqual([]);
    expect(off.skipped.find((s) => s.reason === "FAMILY_DISABLED")).toMatchObject({ underlying: "AAA", detail: "BREAKOUT_LONG:TREND_BREAKOUT" });
  });
});

describe("measured correlation (pearson-log-returns-v1)", () => {
  it("is 1 for identical returns, -1 for mirrored returns, low for independent walks, and null with a reason when it cannot be measured", () => {
    expect(returnsCorrelation(breakoutUp("A"), scaled("B", 2), 60)).toMatchObject({ value: 1, reason: null });
    const a = series("A", Array.from({ length: 120 }, (_, i) => 100 + Math.sin(i))), b = series("B", Array.from({ length: 120 }, (_, i) => 100 - Math.sin(i)));
    expect(returnsCorrelation(a, b, 60).value).toBeLessThan(-0.99);
    expect(Math.abs(returnsCorrelation(noisyBreakout("A", 7), noisyBreakout("B", 99), 60).value!)).toBeLessThan(0.5);
    expect(returnsCorrelation(breakoutUp("A"), series("B", [1, 2, 3, 4]), 60)).toMatchObject({ value: null, overlap: 3 });
    expect(returnsCorrelation(breakoutUp("A"), series("B", Array.from({ length: 240 }, () => 5), {}), 60).reason).toMatch(/flat/);
    expect(returnsCorrelation(breakoutUp("A"), series("B", Array.from({ length: 240 }, (_, i) => 100 + i), { interval: 300 }), 60).reason).toMatch(/different bar intervals/);
    // only bars present in BOTH series count: a series ending a day earlier shares no bars
    expect(returnsCorrelation(breakoutUp("A"), series("B", Array.from({ length: 240 }, (_, i) => 100 + Math.sin(i)), { end: new Date(LAST_BAR.getTime() - 400 * 900_000) }), 60).overlap).toBe(0);
  });
  it("holds the weaker same-side proposal on a correlated instrument, links the opposite side as contradicting, and never acts on an unknown figure", () => {
    const one = { value: 0.93, overlap: 200, reason: null }, none = { value: null, overlap: 10, reason: "too few" };
    const corr = (x: string, y: string) => ([x, y].sort().join() === "A,B" || [x, y].sort().join() === "B,C" ? one : [x, y].sort().join() === "A,C" ? one : none);
    const items = [{ key: "kA", underlying: "A", side: "BUY" as const, score: 50 }, { key: "kB", underlying: "B", side: "BUY" as const, score: 70 }, { key: "kC", underlying: "C", side: "SELL" as const, score: 60 }];
    const [a, b, c] = clusterCorrelated(items, [], corr, { threshold: 0.8, minOverlap: 60 });
    expect(b).toMatchObject({ heldBy: null, held: [{ underlying: "A", key: "kA", correlation: 0.93 }] });
    expect(a!.heldBy).toMatchObject({ underlying: "B", key: "kB" });
    expect(c!.heldBy).toBeNull(); expect(c!.oppositeSide.map((p) => p.underlying).sort()).toEqual(["A", "B"]);
    // an ACTIVE candidate on a correlated instrument, same side, holds a new proposal; the same instrument is a supersession, not a correlation
    const [x] = clusterCorrelated([items[0]!], [{ candidateId: "c-1", underlying: "B", side: "BUY", rankScore: 40, source: "INDEPENDENT" }, { candidateId: "c-2", underlying: "A", side: "BUY", rankScore: 40, source: "INDEPENDENT" }], corr, { threshold: 0.8, minOverlap: 60 });
    expect(x!.heldBy).toMatchObject({ candidateId: "c-1", underlying: "B" }); expect(x!.activePeers.map((p) => p.candidateId)).toEqual(["c-1"]);
    // below the threshold, unknown, or switched off: nothing is held or linked
    expect(clusterCorrelated(items, [], () => none, { threshold: 0.8, minOverlap: 60 }).every((d) => !d.heldBy && !d.held.length && !d.oppositeSide.length)).toBe(true);
    expect(clusterCorrelated(items, [], () => ({ value: 0.79, overlap: 200, reason: null }), { threshold: 0.8, minOverlap: 60 }).every((d) => !d.heldBy)).toBe(true);
    expect(clusterCorrelated(items, [], corr, { threshold: 0, minOverlap: 60 }).every((d) => !d.heldBy && !d.oppositeSide.length)).toBe(true);
  });
  it("in a scan: two proposals on perfectly correlated instruments become ONE candidate that names the one it holds; the held one is recorded with its peer", async () => {
    const o = await runOpportunityScan({ universe: universe("AAA", "BBB"), ohlc: provider({ AAA: breakoutUp("AAA"), BBB: scaled("BBB", 2) }), regime: null, config: cfg({ universe: ["AAA", "BBB"] }), now: NOW, slotKey: "s" });
    const breakouts = o.drafts.filter((d) => d.setup === "BREAKOUT");
    expect(breakouts).toHaveLength(1);
    const leader = breakouts[0]!, other = leader.underlying === "AAA" ? "BBB" : "AAA";
    const link = (leader.evidence as Array<Record<string, unknown>>).find((e) => e["kind"] === "correlated_candidates") as { held: Array<{ underlying: string; correlation: number }>; method: string };
    expect(link.method).toBe("pearson-log-returns-v1"); expect(link.held.map((h) => h.underlying)).toContain(other);
    const held = o.skipped.find((s) => s.reason === "CORRELATED_HELD" && s.underlying === other)!;
    expect(held.evidence?.correlation).toMatchObject({ threshold: 0.8, heldBy: { underlying: leader.underlying, correlation: 1 } });
    // independent instruments are not held
    const ind = await runOpportunityScan({ universe: universe("AAA", "BBB"), ohlc: provider({ AAA: noisyBreakout("AAA", 7), BBB: noisyBreakout("BBB", 99) }), regime: null, config: cfg({ universe: ["AAA", "BBB"] }), now: NOW, slotKey: "s" });
    expect(ind.skipped.filter((s) => s.reason === "CORRELATED_HELD")).toEqual([]);
    // an ACTIVE candidate on a correlated instrument holds a new proposal: BBB is read (so its correlation is measured) but proposes nothing this time (its regime blocks it)
    const blockBbb = { name: "memory-regime", async regimeFor(u: string) { return u === "BBB" ? regime({ underlying: "BBB", regime: "HIGH_VOLATILITY" }) : null; } };
    const act = await runOpportunityScan({ active: [{ candidateId: "11111111-1111-4111-8111-111111111111", underlying: "BBB", side: "BUY", rankScore: 60, source: "INDEPENDENT" }], universe: universe("AAA", "BBB"), ohlc: provider({ AAA: breakoutUp("AAA"), BBB: scaled("BBB", 2) }), regime: blockBbb as never, config: cfg({ universe: ["AAA", "BBB"] }), now: NOW, slotKey: "s" });
    expect(act.drafts.filter((d) => d.underlying === "AAA")).toEqual([]);
    const heldA = act.skipped.find((s) => s.reason === "CORRELATED_HELD" && s.underlying === "AAA");
    expect(heldA?.evidence?.correlation?.heldBy).toMatchObject({ candidateId: "11111111-1111-4111-8111-111111111111", underlying: "BBB" });
  });
});

describe("multi-timeframe evidence and the evidence balance", () => {
  it("records each higher timeframe with its bar count; the combined reading is the one the rank uses", () => {
    const m = multiTimeframe(breakoutUp("AAA"), [1800, 3600]);
    expect(m).toMatchObject({ kind: "multi_timeframe", baseTimeframeSeconds: 900, combined: "BULLISH" });
    expect(m.timeframes.map((t) => [t.seconds, t.bars, t.trend])).toEqual([[1800, resample(breakoutUp("AAA"), 1800)!.bars.length, "BULLISH"], [3600, resample(breakoutUp("AAA"), 3600)!.bars.length, "BULLISH"]]);
    expect(m.timeframes[0]!.bars).toBe(119); // complete 30-minute buckets only: the bucket the last bar opens is not complete, so it is not a bar
    expect(multiTimeframe(breakoutUp("AAA"), [7200]).timeframes[0]).toMatchObject({ bars: 29, trend: "UNKNOWN" }); // too few higher-timeframe bars to read a trend
    expect(multiTimeframe(series("S", [1, 2, 3, 4, 5, 6, 7, 8]), [3600]).combined).toBe("UNKNOWN");
  });
  it("sorts every factor by its sign, keeps the missing evidence, lists each timeframe when there are several, and carries no verdict", () => {
    const b = evidenceBalance({
      side: "BUY",
      rank: { factors: [{ code: "SETUP_VALID", points: 30, note: "" }, { code: "HTF_NEUTRAL", points: 0, note: "" }, { code: "REGIME_OPPOSED", points: -30, note: "" }], missing: ["VOLUME_UNKNOWN"] },
      mtf: { kind: "multi_timeframe", version: "multi-timeframe-v1", baseTimeframeSeconds: 900, combined: "NEUTRAL", timeframes: [{ seconds: 3600, bars: 60, trend: "BULLISH" }, { seconds: 14400, bars: 15, trend: "BEARISH" }] },
      screen: { version: "reward-risk-screen-v1", passed: true, reason: "OK", minRewardRisk: 1.5, riskPerUnit: 1, targetRewardRisk: 2, barrier: null, structuralRewardRisk: 2 },
      correlation: { key: "k", heldBy: null, held: [], activePeers: [], oppositeSide: [{ underlying: "BBB", key: "kb", correlation: 0.9, overlap: 200 }] },
    });
    expect(b.supporting.map((x) => x.code)).toEqual(["SETUP_VALID", "TF_3600_ALIGNED", "PATH_CLEAR_TO_TARGET"]);
    expect(b.contradicting.map((x) => x.code)).toEqual(["REGIME_OPPOSED", "TF_14400_OPPOSED", "CORRELATED_OPPOSITE_SIDE"]);
    expect(b.neutral.map((x) => x.code)).toEqual(["HTF_NEUTRAL"]); expect(b.missing).toEqual(["VOLUME_UNKNOWN"]);
    expect(b.counts).toEqual({ supporting: 3, contradicting: 3, neutral: 1, missing: 1 });
    expect(Object.keys(b)).not.toContain("verdict"); expect(b.note).toMatch(/not a verdict/);
    // one timeframe: the rank's HTF factor already says it, so it is not counted twice; a switched-off screen is missing evidence
    const one = evidenceBalance({ side: "BUY", rank: { factors: [{ code: "HTF_ALIGNED", points: 20, note: "" }], missing: [] }, mtf: { kind: "multi_timeframe", version: "multi-timeframe-v1", baseTimeframeSeconds: 900, combined: "BULLISH", timeframes: [{ seconds: 3600, bars: 60, trend: "BULLISH" }] }, screen: null });
    expect(one.supporting.map((x) => x.code)).toEqual(["HTF_ALIGNED"]); expect(one.missing).toEqual(["REWARD_RISK_SCREEN_OFF"]);
  });
  it("every scanned candidate carries its multi-timeframe evidence and its balance", async () => {
    const o = await runOpportunityScan({ universe: universe("AAA"), ohlc: provider({ AAA: breakoutUp("AAA") }), regime: null, config: cfg(), now: NOW, slotKey: "s" });
    for (const d of o.drafts) {
      const kinds = (d.evidence as Array<Record<string, unknown>>).map((e) => e["kind"]);
      expect(kinds).toEqual(expect.arrayContaining(["setup", "rank", "strategy_family", "multi_timeframe", "levels", "evidence_balance", "provenance"]));
    }
  });
});

describe("levels only when justified", () => {
  const bar = (t: number, high: number) => ({ t: new Date(LAST_BAR.getTime() - (40 - t) * 900_000).toISOString(), open: high - 0.5, high, low: high - 1, close: high - 0.5, volume: 1000 });
  /** a swing high at 103.5 (bar 20) in otherwise lower bars, then price back near 100 */
  const withSwing = (): OhlcSeries => ({ symbol: "S", intervalSeconds: 900, bars: Array.from({ length: 41 }, (_, i) => bar(i, i === 20 ? 103.5 : i === 19 || i === 21 ? 102 : 100.6)) });
  const long = { setup: "PULLBACK_LONG" as const, side: "BUY" as const, entry: 100, stop: 98, riskPerUnit: 2, targets: [102, 104, 106], invalidation: { price: 98, breachWhen: "BELOW" as const, condition: "a close below 98" } };
  it("keeps targets short of the nearest opposing swing and drops (and names) the ones beyond it", () => {
    const j = justifyLevels(long, withSwing(), { lookbackBars: 60, swingK: 2 });
    expect(j.structuralLimit).toMatchObject({ level: 103.5, distanceR: 1.75 });
    expect(j.kept).toEqual([102]); expect(j.dropped).toBe(2);
    expect(j.targets[1]).toMatchObject({ price: 104, justified: false }); expect(j.targets[1]!.reason).toMatch(/beyond the opposing swing at 103.5/);
    expect(j.stop).toMatchObject({ basis: "SETUP_RULE", validated: false, condition: "a close below 98" });
  });
  it("with no opposing structure every target is justified; a short reads swing lows; a target on the wrong side is never justified", () => {
    const flatS: OhlcSeries = { symbol: "S", intervalSeconds: 900, bars: Array.from({ length: 41 }, (_, i) => bar(i, 99)) };
    expect(justifyLevels(long, flatS, { lookbackBars: 60, swingK: 2 })).toMatchObject({ kept: [102, 104, 106], dropped: 0, structuralLimit: null });
    const lows: OhlcSeries = { symbol: "S", intervalSeconds: 900, bars: Array.from({ length: 41 }, (_, i) => bar(i, i === 20 ? 96.5 : i === 19 || i === 21 ? 98 : 101)) };
    const short = { ...long, setup: "REVERSAL_SHORT" as const, side: "SELL" as const, stop: 102, targets: [98, 96, 94], invalidation: { price: 102, breachWhen: "ABOVE" as const, condition: "a close above 102" } };
    expect(justifyLevels(short, lows, { lookbackBars: 60, swingK: 2 })).toMatchObject({ kept: [98, 96], dropped: 1, structuralLimit: { level: 95.5 } }); // the swing LOW (95.5) is the barrier for a short
    expect(justifyLevels({ ...long, targets: [99] }, flatS, { lookbackBars: 60, swingK: 2 })).toMatchObject({ kept: [], dropped: 1 });
  });
  it("a scanned candidate stores exactly its justified targets", async () => {
    const o = await runOpportunityScan({ universe: universe("AAA"), ohlc: provider({ AAA: breakoutUp("AAA") }), regime: null, config: cfg(), now: NOW, slotKey: "s" });
    expect(o.drafts.length).toBeGreaterThan(0);
    for (const d of o.drafts) { const lv = (d.evidence as Array<Record<string, unknown>>).find((e) => e["kind"] === "levels") as { kept: number[] }; expect(d.targets).toEqual(lv.kept); }
  });
});
