import { describe, expect, it } from "vitest";
import { realisedEquityCurve } from "../../../packages/execution/src/portfolio";
import { DEFAULT_RISK_EXTRAS, drawdownPolicyFor, haltTriggers } from "../../../packages/planning/src/index";
import { DEFAULT_DRAWDOWN_POLICY, evaluateDrawdown, validateDrawdownPolicy } from "../../../packages/risk/src/drawdown/governor";

/**
 * B-13 (Phase 5 step 6). The paper portfolio provider always passed `equityCurve: null`, so the drawdown limit (`packages/risk/src/drawdown/governor.ts`, read by the planning pre-flight and the halt triggers)
 * could never act: every evaluation recorded DRAWDOWN_UNEVALUATED. The curve is now the account's REALISED equity: the capital profile's total, then each closed paper trade's recorded net result in close order.
 */
const FROM = new Date("2031-01-01T00:00:00Z");
const close = (day: number, pnl: string) => ({ closedAt: new Date(Date.UTC(2031, 0, day, 10)), pnl });

describe("realised equity curve", () => {
  it("starts at the capital profile's total at its effective time and steps by each recorded result, in close order", () => {
    expect(realisedEquityCurve("1000000", FROM, [])).toEqual([{ at: "2031-01-01T00:00:00.000Z", equity: 1000000 }]);
    expect(realisedEquityCurve("1000000", FROM, [close(2, "12000.50"), close(3, "-40000"), close(4, "-0.25")])).toEqual([
      { at: "2031-01-01T00:00:00.000Z", equity: 1000000 }, { at: "2031-01-02T10:00:00.000Z", equity: 1012000.5 }, { at: "2031-01-03T10:00:00.000Z", equity: 972000.5 }, { at: "2031-01-04T10:00:00.000Z", equity: 972000.25 },
    ]);
  });
  it("is null without a usable capital (no curve is guessed) and skips an unreadable result instead of inventing one", () => {
    for (const c of ["0", "-5", "abc", ""]) expect(realisedEquityCurve(c, FROM, [close(2, "100")]), c).toBeNull();
    expect(realisedEquityCurve("1000", FROM, [close(2, "x"), close(3, "-100")]).map((p) => p.equity)).toEqual([1000, 900]);
  });
  it("the drawdown limit now acts on it: the default policy reduces size from 5% below the peak and halts new entries from 8%", () => {
    const after = (...pnls: string[]) => realisedEquityCurve("1000000", FROM, pnls.map((p, i) => close(i + 2, p)))!;
    expect(evaluateDrawdown(after("20000", "-30000"), DEFAULT_DRAWDOWN_POLICY, null).level).toBe("NORMAL"); // 1 020 000 peak, 990 000 now: 2.9%
    expect(evaluateDrawdown(after("20000", "-75000"), DEFAULT_DRAWDOWN_POLICY, null).level).toBe("REDUCE_ONLY"); // 5.4% below the peak
    const halted = after("-50000", "-35000"); // 8.5% below the starting capital
    expect(evaluateDrawdown(halted, DEFAULT_DRAWDOWN_POLICY, null).level).toBe("HALT_NEW_ENTRIES");
    const h = haltTriggers({ openPositions: [], realizedLossToday: "0", equityCurve: halted, asOf: "x" }, { maxDailyLoss: "20000", maxDrawdownPct: null }, DEFAULT_RISK_EXTRAS, new Date("2031-01-06T05:00:00Z"));
    expect(h.map((x) => x.kind)).toEqual(["DRAWDOWN_HALT"]); expect(h[0]!.expiresAt).toBeNull(); // only a person with a recorded reason clears it
    // the trader's own tighter limit is honoured: a 4% limit halts at 4.2%
    const tight = haltTriggers({ openPositions: [], realizedLossToday: "0", equityCurve: after("-42000"), asOf: "x" }, { maxDailyLoss: "20000", maxDrawdownPct: "4" }, DEFAULT_RISK_EXTRAS, new Date("2031-01-06T05:00:00Z"));
    expect(tight.map((x) => x.kind)).toEqual(["DRAWDOWN_HALT"]);
  });
  it("a trader's own limit gives valid thresholds at any width: the limit is the halt, and the lower thresholds stay strictly below it (equal thresholds used to make the governor throw at 5% and under)", () => {
    const B = DEFAULT_DRAWDOWN_POLICY;
    for (const lim of ["0.5", "2", "3", "4", "5", "6", "7.9"]) { const p = drawdownPolicyFor(B, lim); expect(() => validateDrawdownPolicy(p), lim).not.toThrow(); expect(p.haltPct, lim).toBe(Number(lim)); expect(p.cautionPct < p.reducePct && p.reducePct < p.haltPct, lim).toBe(true); }
    expect(drawdownPolicyFor(B, "6")).toEqual({ ...B, haltPct: 6 }); // a limit between reduce and halt keeps the platform's reduce and caution, as before
    expect(drawdownPolicyFor(B, "4")).toMatchObject({ haltPct: 4, reducePct: 2.5, cautionPct: 1.5 });
    for (const lim of [null, "8", "12", "abc", "0", "-1"]) expect(drawdownPolicyFor(B, lim), String(lim)).toBe(B); // looser, equal or unreadable: the platform's thresholds
    // what the old per-threshold minimum produced for a 4% limit, and why it threw
    expect(() => validateDrawdownPolicy({ ...B, haltPct: 4, reducePct: Math.min(B.reducePct, 4), cautionPct: Math.min(B.cautionPct, 4) })).toThrow(/caution < reduce < halt/);
  });
});
