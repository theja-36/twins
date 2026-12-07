/**
 * RA-07 (Phase 9 step 31): event scenarios MEASURED from history (`event-scenario-v1`). Hand-made bars and events; every expected figure is calculated by hand in the comments.
 * Nothing here is market data: the point is that a shock is only ever a measured move, and that without enough measured history there is no scenario at all.
 */
import { describe, expect, it } from "vitest";
import { EVENT_SCENARIO_POLICY, dayBarsOf, measureEventScenarios, portfolioStress, type EventRecord, type MarketBar } from "../../../packages/planning/src/index";

const bar = (date: string, o: number, c: number, h = Math.max(o, c), l = Math.min(o, c)): MarketBar => ({ t: `${date}T09:15:00+05:30`, open: o, high: h, low: l, close: c });
// D1 100 -> D2 97 (-3%, opened 99: gap -1%) -> D3 97 -> D4 97 -> D5 99.91 (+3% on 97, opened 98.94: gap +2%) -> D6 98.9109 (-1%) -> D7 100.889118 (+2%) -> D8 100.889118
const BARS: MarketBar[] = [bar("2031-01-06", 100, 100), bar("2031-01-07", 99, 97), bar("2031-01-08", 97, 97), bar("2031-01-09", 97, 97), bar("2031-01-10", 98.94, 99.91), bar("2031-01-13", 99.91, 98.9109), bar("2031-01-14", 98.9109, 100.889118), bar("2031-01-15", 100.889118, 100.889118)];
const ev = (id: string, at: string, o: Partial<EventRecord> = {}): EventRecord => ({ id, name: "RBI policy decision", at, impact: "HIGH", category: "RBI policy", ...o });
const EVENTS: EventRecord[] = [
  ev("rbi-1", "2031-01-07T10:00:00+05:30"), // before the close: reacted to the same day, D2
  ev("rbi-2", "2031-01-09T16:00:00+05:30"), // after the 15:30 close: the next trading day, D5
  ev("rbi-3", "2031-01-14T11:00:00+05:30"), ev("rbi-3b", "2031-01-14T11:30:00+05:30"), // two on one day count once: D7
  ev("cpi-1", "2031-01-12T17:30:00+05:30", { name: "CPI inflation", category: null, impact: "MEDIUM" }), // a Sunday evening: the next trading day, D6
  ev("rbi-x", "2031-03-02T10:00:00+05:30"), // no bar within five days: counted, never measured
];

describe("event-scenario-v1: shocks are measured moves", () => {
  it("reaction days, the per-kind worst moves and gaps, and scenarios only for kinds with enough measured days", () => {
    const r = measureEventScenarios({ instrument: "NSE:NIFTY", events: EVENTS, bars: BARS, minOccurrences: 3 });
    expect(r).toMatchObject({ version: "event-scenario-v1", state: "OK", minOccurrences: 3, history: { from: "2031-01-06", to: "2031-01-15", days: 8 } });
    const rbi = r.groups.find((g) => g.key === "RBI_POLICY")!, cpi = r.groups.find((g) => g.key === "CPI_INFLATION")!;
    // RBI: 5 events, 3 measured reaction days D2 (-3, gap -1), D5 (+3, gap +2), D7 (+2, gap 0): worst fall -3, largest rise +3, worst gap down -1, largest gap up +2; median |move| of 3, 3, 2 = 3
    expect(rbi).toMatchObject({ name: "RBI policy", impact: "HIGH", occurrences: 5, measured: 3, status: "SCENARIO", worstDownPct: -3, worstUpPct: 3, worstGapDownPct: -1, worstGapUpPct: 2, medianAbsMovePct: 3 });
    expect(rbi.days.map((d) => [d.date, d.movePct, d.gapPct, d.events])).toEqual([["2031-01-07", -3, -1, ["rbi-1"]], ["2031-01-10", 3, 2, ["rbi-2"]], ["2031-01-14", 2, 0, ["rbi-3", "rbi-3b"]]]);
    expect(cpi).toMatchObject({ name: "CPI inflation", impact: "MEDIUM", occurrences: 1, measured: 1, status: "INSUFFICIENT_HISTORY", worstDownPct: -1, days: [{ date: "2031-01-13", movePct: -1 }] }); // one day is not enough: no CPI scenario
    expect(r.scenarios).toEqual([
      { id: "EVENT_RBI_POLICY_DOWN", label: "RBI policy: worst measured fall (3 events)", marketMovePct: -3, volShockPoints: 0, gapThroughPct: 1 }, // the worst gap down, as a positive percent
      { id: "EVENT_RBI_POLICY_UP", label: "RBI policy: largest measured rise (3 events)", marketMovePct: 3, volShockPoints: 0, gapThroughPct: 2 },
    ]);
    // baseline: the measured days with no event of any kind: D3, D4, D8 (all 0%); D1 has no previous close
    expect(r.baseline).toEqual({ days: 3, medianAbsMovePct: 0, p90AbsMovePct: 0 });
  });
  it("the default minimum is ten measured days: three are INSUFFICIENT_HISTORY and there is no scenario", () => {
    expect(EVENT_SCENARIO_POLICY.minOccurrences).toBe(10);
    const r = measureEventScenarios({ instrument: "NSE:NIFTY", events: EVENTS, bars: BARS });
    expect(r).toMatchObject({ state: "INSUFFICIENT_HISTORY", scenarios: [] }); expect(r.groups.every((g) => g.status === "INSUFFICIENT_HISTORY")).toBe(true);
  });
  it("never invented: no events, or no price history, means no scenario and says which", () => {
    expect(measureEventScenarios({ instrument: "NSE:NIFTY", events: [], bars: BARS })).toMatchObject({ state: "NO_EVENTS", groups: [], scenarios: [] });
    expect(measureEventScenarios({ instrument: "NSE:NIFTY", events: EVENTS, bars: [] })).toMatchObject({ state: "NO_PRICE_HISTORY", scenarios: [] });
    expect(measureEventScenarios({ instrument: "NSE:NIFTY", events: EVENTS, bars: BARS.slice(0, 1) })).toMatchObject({ state: "NO_PRICE_HISTORY" }); // one day has no previous close
    expect(measureEventScenarios({ instrument: "NSE:NIFTY", events: [{ id: "bad", name: "", at: "not a time", impact: "HIGH" }], bars: BARS })).toMatchObject({ state: "NO_EVENTS" });
  });
  it("intraday bars become one bar per local date: first open, highest high, lowest low, last close", () => {
    const x = (t: string, o: number, h: number, l: number, c: number): MarketBar => ({ t, open: o, high: h, low: l, close: c });
    expect(dayBarsOf([x("2031-01-07T04:00:00Z", 100, 101, 99.5, 100.5), x("2031-01-07T09:45:00Z", 100.5, 102, 98, 99), x("2031-01-08T03:45:00Z", 99, 99.2, 98.8, 99.1), x("bad", 1, 1, 1, 1)]))
      .toEqual([{ date: "2031-01-07", open: 100, high: 102, low: 98, close: 99 }, { date: "2031-01-08", open: 99, high: 99.2, low: 98.8, close: 99.1 }]); // 09:45Z is 15:15 IST, still the 7th
  });
  it("the measured scenarios stress a position exactly like the standard ones: long 100 at 100, stop 99", () => {
    const { scenarios } = measureEventScenarios({ instrument: "NSE:NIFTY", events: EVENTS, bars: BARS, minOccurrences: 3 });
    const s = portfolioStress({ positions: [{ instrument: "NIFTY-FUT", exchange: "NSE", side: "BUY", quantity: "100", stopLoss: "99", instrumentKind: "equity", mark: { price: "100", asOf: "2031-01-15T10:00:00Z", source: "FIXTURE" } }], availableCapital: "100000", maxDailyLoss: "1000", scenarios });
    // DOWN -3%: the move is -300, the stop caps it at 1 x 100 + 1% gap-through x 100 x 100 = 200, so -200 (-0.2% of capital, inside the 1% limit); UP +3%: +300
    expect(s.report?.results.map((x) => [x.id, x.pnl, x.pnlPctOfCapital, x.breachesLimit])).toEqual([["EVENT_RBI_POLICY_DOWN", -200, -0.2, false], ["EVENT_RBI_POLICY_UP", 300, 0.3, false]]);
  });
});
