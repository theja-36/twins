/**
 * Phase C (2 Dec 2026), pure rules, every number worked out by hand beside it:
 *  - TR-09 / RK-21: a ranged plan is SIZED, and its "maximum loss at the stop" stated, at the WORST permitted entry (BUY the highest, SELL the lowest), never the midpoint;
 *  - TR-08: the bound on a MARKET entry (`marketEntryWithinPlan`);
 *  - RK-14: the administrator's per-trader ceilings clamp the policy an evaluation uses (`applyTraderCeilings`).
 * Fees are set to zero and slippage to 0 bps in the sizing cases so that the loss at the stop is exactly (entry - stop) x quantity.
 */
import { describe, expect, it } from "vitest";
import { applyTraderCeilings, entryWindowClosed, sizePosition, worstPermittedEntry, type FeeSchedule } from "../../../packages/planning/src/index";
import { buildApprovalCard } from "../../../packages/decision/src/index";
import { marketEntryWithinPlan, priceOnTickGrid } from "../../../packages/execution/src/index";
import { base, FEES } from "./fixtures";

const NO_FEES: FeeSchedule = { ...FEES, brokerage: { kind: "FLAT", perOrder: "0" }, exchangeChargePct: "0", sebiPct: "0", stampDutyBuyPct: "0", sttSellPct: "0", sttBuyPct: "0", gstPctOnServices: "0", otherPerOrder: "0" };

describe("TR-09 / RK-21: the sizing entry is the worst permitted entry", () => {
  it("BUY takes the highest level, SELL the lowest, one level is both, none is null (the order of the two fields does not matter)", () => {
    expect(worstPermittedEntry("BUY", 100, 102)).toBe(102); expect(worstPermittedEntry("SELL", 100, 102)).toBe(100);
    expect(worstPermittedEntry("BUY", 102, 100)).toBe(102); expect(worstPermittedEntry("SELL", 102, 100)).toBe(100);
    expect(worstPermittedEntry("BUY", 100, null)).toBe(100); expect(worstPermittedEntry("SELL", null, 101)).toBe(101); expect(worstPermittedEntry("BUY", null, null)).toBeNull();
  });
  it("plan BUY 100 to 102, stop 98, budget 1 % of 1,000,000 = 10,000, lots of 25: sized at 102 the loss at the stop holds for a fill at 102; sized at the midpoint it did not", () => {
    const at = (entry: number) => sizePosition(base({ entry, stop: 98, fees: NO_FEES, slippageBps: { entry: 0, exit: 0 } }));
    const worst = at(worstPermittedEntry("BUY", 100, 102) as number);
    // 4 per unit x 25 = 100 per lot; 10,000 / 100 = 100 lots = 2,500 units; loss at the stop 2,500 x 4 = 10,000.00
    expect(worst).toMatchObject({ status: "SIZED", entry: "102", lots: 100, quantity: 2500, maxLossAtStop: "10000.00" });
    // the midpoint (the behaviour before Phase C): 3 per unit x 25 = 75 per lot; floor(10,000 / 75) = 133 lots = 3,325 units, stated loss 9,975.00 ...
    const mid = at(101);
    expect(mid).toMatchObject({ lots: 133, quantity: 3325, maxLossAtStop: "9975.00" });
    // ... but a LIMIT at 102 (permitted by the plan) then lost 3,325 x 4 = 13,300: 33 % above the 10,000 budget. Sized at 102 the same fill loses 2,500 x 4 = 10,000.
    expect(3325 * (102 - 98)).toBe(13_300); expect(2500 * (102 - 98)).toBeLessThanOrEqual(10_000);
  });
  it("SELL 100 to 102, stop 104: sized at 100 (4 per unit), not at 101 (3 per unit)", () => {
    const s = sizePosition(base({ side: "SELL", entry: worstPermittedEntry("SELL", 100, 102) as number, stop: 104, targets: [94, 90], fees: NO_FEES, slippageBps: { entry: 0, exit: 0 } }));
    expect(s).toMatchObject({ status: "SIZED", entry: "100", lots: 100, quantity: 2500, maxLossAtStop: "10000.00" }); // (104 - 100) x 2,500
  });
  it("the approval card states the range and the worst entry the size was computed at", () => {
    const d = { id: "d1", candidateId: "c1", permittedSize: { lots: 100, quantity: 2500, maxLossAtStop: "10000.00" }, validUntil: new Date("2031-01-06T06:00:00Z"), evidenceRefs: [], explanation: null } as never;
    const card = buildApprovalCard(d, { underlying: "ACME", side: "BUY", entryLow: 100, entryHigh: 102, stopLoss: 98, targets: [110] });
    expect(card.lines).toContain("entry 100 to 102 (sized at the worst permitted entry 102), stop 98, targets 110");
    expect(card.lines.join("\n")).toContain("maximum loss at the stop 10000.00 (computed at the worst permitted entry 102 plus slippage; a stop entry without a limit can gap beyond it)");
    expect(card.lines.join("\n")).not.toMatch(/entry 101\b/); // the midpoint is never shown as the entry
    const one = buildApprovalCard(d, { underlying: "ACME", side: "SELL", entryLow: 100, entryHigh: 100, stopLoss: 104, targets: [96] });
    expect(one.lines).toContain("entry 100, stop 104, targets 96");
  });
});

describe("TR-08: marketEntryWithinPlan", () => {
  const BUY = { entryLow: 100, entryHigh: 102, stopLoss: 98 }, SELL = { entryLow: 100, entryHigh: 102, stopLoss: 104 };
  it("BUY: at or below 102 and above 98 passes; above 102 or at or below 98 is refused", () => {
    for (const p of [102, 101, 100, 99, 98.01]) expect(marketEntryWithinPlan("BUY", p, BUY), String(p)).toBeNull();
    for (const p of [102.0001, 103, 150]) expect(marketEntryWithinPlan("BUY", p, BUY), String(p)).toBe("market_price_beyond_planned_entry");
    for (const p of [98, 97.99, 50]) expect(marketEntryWithinPlan("BUY", p, BUY), String(p)).toBe("market_price_at_or_beyond_stop");
  });
  it("SELL: at or above 100 and below 104 passes; below 100 or at or above 104 is refused", () => {
    for (const p of [100, 101, 102, 103.99]) expect(marketEntryWithinPlan("SELL", p, SELL), String(p)).toBeNull();
    for (const p of [99.9999, 95]) expect(marketEntryWithinPlan("SELL", p, SELL), String(p)).toBe("market_price_beyond_planned_entry");
    for (const p of [104, 110]) expect(marketEntryWithinPlan("SELL", p, SELL), String(p)).toBe("market_price_at_or_beyond_stop");
  });
  it("a plan without an entry level or a stop, or a malformed price, cannot be bounded: refused", () => {
    expect(marketEntryWithinPlan("BUY", 101, { entryLow: null, entryHigh: null, stopLoss: 98 })).toBe("market_entry_needs_planned_entry_and_stop");
    expect(marketEntryWithinPlan("BUY", 101, { entryLow: 100, entryHigh: 102, stopLoss: null })).toBe("market_entry_needs_planned_entry_and_stop");
    expect(marketEntryWithinPlan("BUY", Number.NaN, BUY)).toBe("market_entry_needs_planned_entry_and_stop");
  });
});

describe("RK-14: the administrator's ceilings clamp the policy an evaluation uses", () => {
  const own = { riskPercent: "1", maxDailyLoss: "20000", maxLots: 1000, version: 3 };
  it("each limit becomes the lower of the trader's own value and the ceiling; the rest of the policy is untouched", () => {
    const r = applyTraderCeilings(own, { maxRiskPct: 0.5, maxDailyLoss: 5000, maxLots: 40 });
    expect(r).toEqual({ policy: { riskPercent: "0.5", maxDailyLoss: "5000", maxLots: 40, version: 3 }, applied: ["riskPercent", "maxDailyLoss", "maxLots"] });
  });
  it("a ceiling never loosens: looser or absent ceilings change nothing", () => {
    expect(applyTraderCeilings(own, { maxRiskPct: 2, maxDailyLoss: 50_000, maxLots: 5000 })).toEqual({ policy: own, applied: [] });
    expect(applyTraderCeilings(own, { maxRiskPct: null, maxDailyLoss: null, maxLots: null })).toEqual({ policy: own, applied: [] });
    expect(applyTraderCeilings(own, null)).toEqual({ policy: own, applied: [] });
  });
  it("clamped, the size follows: 0.5 % of 1,000,000 = 5,000 budget at 4 per unit x 25 = 100 per lot gives 50 lots; a 40-lot ceiling gives 40", () => {
    const pol = applyTraderCeilings(own, { maxRiskPct: 0.5, maxDailyLoss: null, maxLots: null }).policy;
    expect(sizePosition(base({ entry: 102, stop: 98, fees: NO_FEES, policy: { riskPercent: pol.riskPercent, maxRiskPerTrade: null, maxLots: pol.maxLots, maxPositionNotionalPct: null } }))).toMatchObject({ lots: 50, quantity: 1250, maxLossAtStop: "5000.00" });
    const lots = applyTraderCeilings(own, { maxRiskPct: null, maxDailyLoss: null, maxLots: 40 }).policy;
    expect(sizePosition(base({ entry: 102, stop: 98, fees: NO_FEES, policy: { riskPercent: lots.riskPercent, maxRiskPerTrade: null, maxLots: lots.maxLots, maxPositionNotionalPct: null } }))).toMatchObject({ lots: 40, quantity: 1000, maxLossAtStop: "4000.00" });
  });
});

describe("TR-34 and TR-27: pure rules", () => {
  it("priceOnTickGrid: exact multiples only; a missing, zero or malformed tick fails closed", () => {
    for (const p of ["100", "100.05", "100.50", "0.05", "99999.95"]) expect(priceOnTickGrid(p, "0.05"), p).toBe(true);
    for (const p of ["100.01", "100.052", "100.04999999"]) expect(priceOnTickGrid(p, "0.05"), p).toBe(false);
    expect(priceOnTickGrid("100.10", "0.1")).toBe(true); expect(priceOnTickGrid("100.15", "0.1")).toBe(false);
    for (const t of [null, undefined, "0", "-0.05", "x"]) expect(priceOnTickGrid("100", t as never), String(t)).toBe(false);
  });
  it("entryWindowClosed (IST = UTC + 5:30): open 09:15 to before 15:15 on weekdays", () => {
    const ist = (date: string, hhmm: string) => new Date(Date.parse(`${date}T${hhmm}:00+05:30`));
    expect(entryWindowClosed(ist("2031-01-06", "09:14"))).toBe("OUTSIDE_SESSION"); // Monday
    expect(entryWindowClosed(ist("2031-01-06", "09:15"))).toBeNull(); expect(entryWindowClosed(ist("2031-01-06", "15:14"))).toBeNull();
    expect(entryWindowClosed(ist("2031-01-06", "15:15"))).toBe("CLOSING_WINDOW"); expect(entryWindowClosed(ist("2031-01-06", "15:29"))).toBe("CLOSING_WINDOW");
    expect(entryWindowClosed(ist("2031-01-06", "15:30"))).toBe("OUTSIDE_SESSION");
    expect(entryWindowClosed(ist("2031-01-05", "11:00"))).toBe("MARKET_CLOSED"); // Sunday
  });
});
