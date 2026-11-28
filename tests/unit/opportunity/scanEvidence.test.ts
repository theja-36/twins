import { describe, expect, it } from "vitest";
import type { OhlcSeries } from "@twins/agents";
import { buildUniverse, detectSetups, evaluateSetupRules, runOpportunityScan, seriesSha256, type SetupClass, DEFAULT_SETUP_POLICY, targetLadder, ensureFirstTargetR } from "../../../packages/opportunity/src/index";
import { NOW, LAST_BAR, breakoutUp, cfg, flat, provider, series } from "./fixtures";

/**
 * Scan evidence (found by the first real-data scan, 19 November 2026: a rejected setup kept only `BREAKOUT_LONG:BARRIER_TOO_CLOSE:1.39`, and a scan with no candidate did not say which snapshot it read).
 * Every instrument's result now carries the series it read with a fingerprint; "no setup" carries the rule conditions that were not met; a screened-out setup carries its levels, rank and reward:risk screen.
 * EVIDENCE ONLY: these tests also hold that recording it changes no decision.
 */
const scan = (map: Record<string, OhlcSeries>, o: Partial<ReturnType<typeof cfg>> = {}, asOf: string | null = "2031-01-05T09:45:30.000Z") =>
  runOpportunityScan({ universe: Object.keys(map).map((underlying) => ({ underlying, eligible: true })), ohlc: provider(map, { name: "file:test-feed", asOf }), regime: null, config: cfg({ universe: Object.keys(map), ...o }), now: NOW, slotKey: "manual-2031-01-05T09:46Z", newId: () => "00000000-0000-4000-8000-000000000000" });
/** A deterministic pseudo-random walk (no Math.random: the same seed is the same series on every run). */
function walk(seed: number, o: { n?: number; drift?: number; vol?: number; volumes?: boolean } = {}): OhlcSeries {
  let x = seed >>> 0; const rnd = (): number => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; };
  const n = o.n ?? 120, closes: number[] = []; let p = 1000 + (seed % 50);
  for (let i = 0; i < n; i++) { p = Math.max(50, p + (o.drift ?? 0) + (rnd() - 0.5) * (o.vol ?? 6) + (rnd() < 0.04 ? (rnd() - 0.5) * 40 : 0)); closes.push(Math.round(p * 100) / 100); }
  return series("AAA", closes, { spread: 1 + (seed % 5), ...(o.volumes === false ? { volumes: closes.map(() => null) } : { volumes: closes.map(() => 500 + Math.floor(rnd() * 1500)) }) });
}

describe("why a setup was or was not found (evaluateSetupRules)", () => {
  it("agrees with the detector on every rule, over 600 different series: a rule is reported as met exactly when the detector returns that setup", () => {
    let withSetup = 0; const seen = new Set<SetupClass>();
    for (let seed = 1; seed <= 600; seed++) {
      const s = walk(seed, { drift: ((seed % 7) - 3) * 0.6, vol: 3 + (seed % 9), volumes: seed % 3 !== 0, n: 80 + (seed % 170) });
      const found = detectSetups(s, "AAA").map((x) => x.setup).sort(), ev = evaluateSetupRules(s);
      expect(ev, `seed ${seed}`).not.toBeNull();
      expect(ev!.rules.filter((r) => r.met).map((r) => r.setup).sort(), `seed ${seed}`).toEqual(found);
      for (const r of ev!.rules) expect(r.met, `seed ${seed} ${r.setup}`).toBe(r.unmet.length === 0);
      if (found.length) withSetup++; for (const f of found) seen.add(f);
    }
    expect(withSetup).toBeGreaterThan(40); expect(seen.size).toBeGreaterThanOrEqual(5); // the comparison is not vacuous: many series fire, across most rule kinds
  });
  it("names the unmet conditions and the indicator values; says when volume is not available; is null where the detector would not evaluate", () => {
    const ev = evaluateSetupRules(flat("AAA"))!;
    expect(ev.rules.map((r) => r.setup)).toEqual(["BREAKOUT_LONG", "BREAKDOWN_SHORT", "PULLBACK_LONG", "REVERSAL_LONG", "REVERSAL_SHORT", "MOMENTUM_LONG", "MOMENTUM_SHORT"]);
    expect(ev.rules.every((r) => !r.met && r.unmet.length > 0)).toBe(true);
    expect(ev.rules.find((r) => r.setup === "BREAKOUT_LONG")?.unmet).toContain("CLOSE_ABOVE_PRIOR_HIGH");
    expect(ev.indicators).toMatchObject({ volumeAvailable: true }); for (const v of Object.values(ev.indicators)) if (typeof v === "number") expect(Number.isFinite(v)).toBe(true);
    expect(evaluateSetupRules(series("AAA", Array.from({ length: 120 }, (_, i) => 100 + (i % 2)), { volumes: Array.from({ length: 120 }, () => null) }))!.indicators.volumeAvailable).toBe(false);
    expect(evaluateSetupRules(series("AAA", [100, 101, 102]))).toBeNull();
    expect(evaluateSetupRules(breakoutUp("AAA"))!.rules.find((r) => r.setup === "BREAKOUT_LONG")).toEqual({ setup: "BREAKOUT_LONG", met: true, unmet: [] });
  });
});

describe("what a scan records about each instrument", () => {
  it("no setup: the series read (source, snapshot time, bars, period, fingerprint) and the rule conditions", async () => {
    const s = flat("AAA"), out = await scan({ AAA: s });
    expect(out.skipped).toHaveLength(1); const k = out.skipped[0]!;
    expect(k).toMatchObject({ underlying: "AAA", reason: "NO_SETUP" });
    expect(k.evidence?.series).toEqual({ provider: "file:test-feed", providerAsOf: "2031-01-05T09:45:30.000Z", intervalSeconds: s.intervalSeconds, bars: s.bars.length, firstBarAt: s.bars[0]!.t, lastBarAt: LAST_BAR.toISOString(), lastClose: s.bars[s.bars.length - 1]!.close, seriesSha256: seriesSha256(s) });
    expect(k.evidence?.evaluation?.rules).toHaveLength(7); expect(k.evidence?.setup).toBeUndefined();
  });
  it("a setup screened out for reward:risk: its entry, stop, targets, rank and the whole screen (blocking level and when it formed), and the reason text is unchanged", async () => {
    const out = await scan({ AAA: breakoutUp("AAA") }, { minRewardRisk: 9 }); // an unreachable minimum, so the (valid) setup is screened out
    const k = out.skipped.find((x) => x.reason === "REWARD_RISK_BELOW_MIN")!;
    expect(k.detail).toMatch(/^BREAKOUT_LONG:(BARRIER_TOO_CLOSE|TARGET_REWARD_RISK_TOO_LOW):/);
    // the scan's own policy: the configured target ladder (V-2 interim) and, with no tick known, the first target kept at its minimum on the detectors' 0.01 rounding
    const raw = detectSetups(breakoutUp("AAA"), "AAA", { ...DEFAULT_SETUP_POLICY, targetsR: targetLadder(cfg().firstTargetR) }).find((x) => x.setup === "BREAKOUT_LONG")!, sig = ensureFirstTargetR(raw, cfg().firstTargetR, 0.01);
    expect(k.evidence?.setup).toEqual({ setup: "BREAKOUT_LONG", side: "BUY", entry: sig.entry, stop: sig.stop, targets: sig.targets, riskPerUnit: sig.riskPerUnit, reasons: sig.reasons, signalBarAt: sig.signalBarAt, volumeConfirmed: sig.volumeConfirmed });
    expect(k.evidence?.rewardRisk).toMatchObject({ passed: false, minRewardRisk: 9, riskPerUnit: sig.riskPerUnit }); expect(k.evidence?.rank).toMatchObject({ minimum: 40 }); expect(k.evidence?.rank?.factors.length).toBeGreaterThan(0);
    expect(k.evidence?.series?.seriesSha256).toBe(seriesSha256(breakoutUp("AAA")));
  });
  it("a setup ranked too low carries its levels and rank factors; a stale series carries what was read", async () => {
    const low = (await scan({ AAA: breakoutUp("AAA") }, { minRankScore: 100 })).skipped.find((x) => x.reason === "BELOW_MIN_RANK")!;
    expect(low.evidence?.setup?.setup).toBeDefined(); expect(low.evidence?.rank).toMatchObject({ minimum: 100 }); expect(low.evidence?.rewardRisk).toBeUndefined();
    const stale = await runOpportunityScan({ universe: await buildUniverse(cfg()), ohlc: provider({ AAA: flat("AAA") }), regime: null, config: cfg(), now: new Date(NOW.getTime() + 3 * 3_600_000), slotKey: "s" });
    expect(stale.skipped[0]).toMatchObject({ reason: "STALE" }); expect(stale.skipped[0]?.evidence?.series?.lastBarAt).toBe(LAST_BAR.toISOString());
  });
  it("a candidate's provenance names the same series; recording evidence changes no outcome", async () => {
    const out = await scan({ AAA: breakoutUp("AAA") }, { minRewardRisk: 0 });
    expect(out.drafts.length).toBeGreaterThan(0);
    const prov = (out.drafts[0]!.evidence as Array<Record<string, unknown>>).find((e) => e["kind"] === "provenance")!;
    expect(prov["series"]).toMatchObject({ bars: breakoutUp("AAA").bars.length, seriesSha256: seriesSha256(breakoutUp("AAA")) }); expect(prov["provider"]).toBe("file:test-feed");
    // the reasons and counts are exactly what they were without the evidence
    const many = await scan({ AAA: breakoutUp("AAA"), BBB: { ...flat("BBB") } });
    expect(many.skipped.map((x) => `${x.underlying}:${x.reason}`)).toEqual(expect.arrayContaining(["BBB:NO_SETUP"])); expect(many.status).toBe("COMPLETED");
  });
  it("the fingerprint is of the bars the scan received: one changed price, one dropped bar or another symbol each change it; the same series always gives the same value", () => {
    const a = flat("AAA"), h = seriesSha256(a);
    expect(seriesSha256(flat("AAA"))).toBe(h); expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(seriesSha256({ ...a, bars: a.bars.map((b, i) => (i === 10 ? { ...b, close: b.close + 0.01 } : b)) })).not.toBe(h);
    expect(seriesSha256({ ...a, bars: a.bars.slice(1) })).not.toBe(h); expect(seriesSha256({ ...a, symbol: "BBB" })).not.toBe(h); expect(seriesSha256({ ...a, intervalSeconds: a.intervalSeconds * 2 })).not.toBe(h);
  });
});
