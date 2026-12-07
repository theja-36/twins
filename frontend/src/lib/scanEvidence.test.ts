import { describe, expect, it } from "vitest";
import { REASON_TEXT, evidenceLines } from "./scanEvidence";

/** The plain-language reading of a scan's recorded evidence. The two records below are what the scanner records for the first real-data scan (19 November 2026): the figures on screen must be exactly those, with nothing recalculated. */
const NIFTY = { underlying: "NIFTY", reason: "REWARD_RISK_BELOW_MIN", detail: "BREAKOUT_LONG:BARRIER_TOO_CLOSE:1.39", evidence: {
  series: { provider: "file:kite-owner-feed", providerAsOf: "2026-11-19T06:41:57.448Z", intervalSeconds: 900, bars: 250, firstBarAt: "2026-11-04T07:45:00.000Z", lastBarAt: "2026-11-19T06:15:00.000Z", lastClose: 25369.35, seriesSha256: "8ef85d2cd68a1f9b96ebf7fde0220aae8dd0b4c1d8ddee31ae734155a9d00a76" },
  higherTimeframeTrend: "BULLISH", setup: { setup: "BREAKOUT_LONG", side: "BUY", entry: 25369.35, stop: 25292.21, targets: [25446.49, 25523.62, 25600.76], riskPerUnit: 77.14, reasons: ["CLOSE_ABOVE_PRIOR_HIGH", "VOLUME_UNKNOWN"], signalBarAt: "2026-11-19T06:15:00.000Z", volumeConfirmed: null },
  rank: { score: 50, minimum: 40, factors: [{ code: "SETUP_VALID", points: 30, note: "x" }] },
  rewardRisk: { version: "reward-risk-screen-v1", minRewardRisk: 1.5, riskPerUnit: 77.14, barrier: { level: 25476.95, distanceR: 1.39, swingAt: "2026-11-17T08:30:00.000Z" }, structuralRewardRisk: 1.39, targetRewardRisk: 2, passed: false, reason: "BARRIER_TOO_CLOSE" } } };
const BANKNIFTY = { underlying: "BANKNIFTY", reason: "NO_SETUP", evidence: { series: { provider: "file:kite-owner-feed", providerAsOf: "2026-11-19T06:41:57.448Z", intervalSeconds: 900, bars: 250, firstBarAt: "2026-11-04T07:45:00.000Z", lastBarAt: "2026-11-19T06:15:00.000Z", lastClose: 62537.6, seriesSha256: "80140071ffb673cfcf08cc1957bad5b59a39bd155c69e63f1ce7ed6ccb83ebea" },
  evaluation: { version: "opportunity-setups-v1", signalBarAt: "2026-11-19T06:15:00.000Z", lastClose: 62537.6, indicators: { atr: 145.01 }, rules: [{ setup: "BREAKOUT_LONG", met: false, unmet: ["CLOSE_ABOVE_PRIOR_HIGH"] }, { setup: "MOMENTUM_SHORT", met: false, unmet: ["FAST_BELOW_SLOW", "CLOSE_BELOW_FAST", "RSI_BETWEEN_25_AND_45", "CHANGE5_AT_MOST_MINUS_ATR"] }, { setup: "MOMENTUM_LONG", met: false, unmet: ["CHANGE5_AT_LEAST_ATR"] }] } } };

describe("scan evidence in plain words", () => {
  it("a setup screened out for reward:risk: its levels, the blocking level and when it formed, the figures recorded and the minimum", () => {
    const e = evidenceLines(NIFTY)!;
    expect(e.reason).toBe("NIFTY: setup found, reward too small for the risk");
    expect(e.lines[0]).toBe("Breakout, long. Entry 25,369.35, stop-loss 25,292.21, targets 25,446.49 / 25,523.62 / 25,600.76 (risk 77.14 per unit).");
    expect(e.lines).toContain("Volume could not confirm it: this instrument reports no volume.");
    expect(e.lines.find((l) => l.startsWith("The nearest opposing level"))).toMatch(/^The nearest opposing level is 25,476\.95 \(formed .*14:00 IST\)\. That leaves 1\.39 times the risk; the minimum is 1\.5\.$/);
    expect(e.lines).toContain("The target itself is 2 times the risk, but the level above sits before it."); expect(e.lines).toContain("Rank 50 (minimum 40).");
    expect(e.lines.at(-1)).toMatch(/^Read 250 15-minute bars, the last starting .*11:45 IST, from kite-owner-feed \(snapshot of .*12:11 IST\)\. Fingerprint 8ef85d2cd68a…$/);
  });
  it("no setup: each rule with what was not met, the nearest misses first", () => {
    const e = evidenceLines(BANKNIFTY)!;
    expect(e.reason).toBe("BANKNIFTY: no setup found");
    expect(e.lines.slice(0, 3)).toEqual(["Breakout, long: the close was not above the prior 20-bar high.", "Momentum, long: the five-bar rise was less than one ATR.", "Momentum, short: the 20-bar average was not below the 50-bar average; the close was not below the 20-bar average; RSI was outside 25 to 45; the five-bar fall was less than one ATR."]);
  });
  it("a scan recorded before evidence existed, an unknown reason or condition, and malformed evidence are shown honestly: the reason always, nothing invented", () => {
    expect(evidenceLines({ underlying: "NIFTY", reason: "NO_SETUP" })).toEqual({ reason: "NIFTY: no setup found", lines: [] });
    expect(evidenceLines({ underlying: "NIFTY", reason: "A_NEW_REASON", detail: "x" })).toEqual({ reason: "NIFTY: a new reason", lines: [] });
    expect(evidenceLines({ underlying: "X", reason: "NO_SETUP", evidence: { evaluation: { rules: [{ setup: "NEW_RULE", unmet: ["SOME_NEW_CONDITION"] }] } } })!.lines).toEqual(["new rule: some new condition."]);
    expect(evidenceLines({ underlying: "X", reason: "REWARD_RISK_BELOW_MIN", evidence: { setup: { entry: "25369", stop: null }, rewardRisk: "bad", series: [1, 2], rank: { score: "high" } } })).toEqual({ reason: "X: setup found, reward too small for the risk", lines: [] });
    for (const bad of [null, "NIFTY", 7, [], {}, { underlying: "NIFTY" }, { reason: "NO_SETUP" }, { underlying: 5, reason: "NO_SETUP" }]) expect(evidenceLines(bad), JSON.stringify(bad)).toBeNull();
  });
});
describe("every scanner skip reason has words", () => {
  it("the engine's full list (packages/opportunity/src/scan.ts SkipReason, 27 Nov 2026) is labelled, none shown raw", () => {
    const all = ["INELIGIBLE", "NO_DATA", "PROVIDER_ERROR", "MALFORMED", "SYMBOL_MISMATCH", "STALE", "FROM_FUTURE", "INSUFFICIENT_HISTORY", "REGIME_BLOCKED", "NO_SETUP", "BELOW_MIN_RANK", "OVER_SCAN_CAP", "MARKET_CLOSED", "EVENT_WINDOW", "REWARD_RISK_BELOW_MIN", "FAMILY_DISABLED", "NO_JUSTIFIED_TARGET", "CORRELATED_HELD", "TICK_ALIGNMENT_VOID", "SAME_EXPOSURE_MERGED"];
    expect(all.filter((r) => !REASON_TEXT[r])).toEqual([]);
    expect(REASON_TEXT["SAME_EXPOSURE_MERGED"]).toMatch(/same bar with the same entry and stop/);
  });
});
