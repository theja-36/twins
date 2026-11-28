/** M08-07 trading budget semantics: the budget IS the account's available capital; capital committed elsewhere (total - available) never enlarges any limit. */
import { describe, expect, it } from "vitest";
import { sizePosition } from "../../../packages/planning/src";
import { base } from "./fixtures";

const sized = (o: Parameters<typeof base>[0]) => { const r = sizePosition(base(o)); if (r.status !== "SIZED") throw new Error(`not sized: ${r.reason}`); return r; };
describe("trading budget = available capital (M08-07)", () => {
  it("committed capital is excluded: the risk budget is a percent of AVAILABLE, not total", () => {
    const r = sized({ capital: { total: "1000000", available: "200000" } });
    expect(r.riskBudget.effectiveBudget).toBe("2000.00"); // 1% of 200,000
    expect(sizePosition(base({ capital: { total: "1000000", available: "1000000" } })).riskBudget.effectiveBudget).toBe("10000.00");
  });
  it("the same available capital gives the same size whatever the total", () => {
    const a = sized({ capital: { total: "300000", available: "200000" } }), b = sized({ capital: { total: "9000000", available: "200000" } });
    expect(a.lots).toBe(b.lots); expect(a.maxLossAtStop).toBe(b.maxLossAtStop);
  });
  it("the capital bound on lots uses available: a long position never costs more than what is free", () => {
    const r = sized({ capital: { total: "1000000", available: "10000" } });
    expect(Number(r.grossExposure)).toBeLessThanOrEqual(10000);
    expect(r.limitsApplied.some((l) => l.startsWith("capital="))).toBe(true);
  });
  it("maxPositionNotionalPct is a percent of AVAILABLE capital and only ever narrows", () => {
    const wide = sized({ capital: { total: "1000000", available: "400000" } });
    const capped = sized({ capital: { total: "1000000", available: "400000" }, policy: { ...base().policy, maxPositionNotionalPct: "10" } });
    expect(Number(capped.grossExposure)).toBeLessThanOrEqual(40000);
    expect(capped.lots).toBeLessThan(wide.lots);
    expect(capped.limitsApplied.some((l) => l.startsWith("position_notional_pct="))).toBe(true);
  });
  it("available above total, zero or missing capital is refused, never defaulted", () => {
    for (const capital of [{ total: "100", available: "200" }, { total: "0", available: "0" }, { total: "1000", available: "0" }]) {
      expect(sizePosition(base({ capital })).status).toBe("NOT_SIZED");
    }
  });
});

/** SZ-02 (Phase 9 step 40): funds the account's OPEN positions already hold are not available again; a short equity is cash-secured at its full notional; a sold derivative stays refused. */
describe("uncommitted funds (SZ-02)", () => {
  it("the capital bound uses the UNCOMMITTED funds: available 1,000,000 with 990,000 already in open positions leaves 10,000: 4 lots of 25 at 100 (exactly 10,000), recorded in the limits", () => {
    const all = sized({}), left = sized({ capital: { total: "1000000", available: "1000000", unallocated: "10000" } });
    expect(Number(left.grossExposure)).toBeLessThanOrEqual(10000); expect(left.lots).toBeLessThan(all.lots); expect(Number(left.entry)).toBe(100); expect(left.lots).toBe(4); // 4 x 25 x 100 = 10,000; a fifth lot would need 12,500
    expect(left.limitsApplied).toContain("funds_uncommitted=10000.00"); expect(left.riskBudget.effectiveBudget).toBe(all.riskBudget.effectiveBudget); // the risk budget is unchanged: only the funds bound narrows
  });
  it("nothing left uncommitted (or less than one lot) is refused with that reason, never sized from the full capital", () => {
    for (const u of ["0", "-5000", "2000"]) { const r = sizePosition(base({ capital: { total: "1000000", available: "1000000", unallocated: u } })); expect(r.status, u).toBe("NOT_SIZED"); expect(r.reason).toBe("ONE_LOT_EXCEEDS_CAPITAL"); expect(r.detail).toMatch(/uncommitted funds/); }
  });
  it("uncommitted funds never exceed the available capital", () => {
    const a = sized({ capital: { total: "1000000", available: "10000", unallocated: "500000" } }), b = sized({ capital: { total: "1000000", available: "10000" } });
    expect(a.lots).toBe(b.lots); expect(a.limitsApplied).toContain("funds_uncommitted=10000.00");
  });
  it("a SHORT equity is cash-secured at its full notional (an upper bound of its margin): bounded by the funds like a long; a sold option is still refused (no margin model)", () => {
    const short = sized({ side: "SELL", stop: 102, targets: [96, 94], capital: { total: "1000000", available: "1000000", unallocated: "10000" } });
    expect(Number(short.grossExposure)).toBeLessThanOrEqual(10000); expect(short.limitsApplied.some((l) => l.startsWith("capital="))).toBe(true);
    const opt = sizePosition(base({ side: "SELL", stop: 102, targets: [96], stopBasis: "premium", spec: { ...base().spec!, instrumentType: "option" } }));
    expect([opt.status, opt.reason]).toEqual(["NOT_SIZED", "MARGIN_MODEL_UNAVAILABLE"]);
  });
});
