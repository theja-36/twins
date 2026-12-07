import { describe, expect, it } from "vitest";
import { checkCapitalChange, checkPolicyChange, platformRiskCeilings, type PolicyChange } from "../../../packages/planning/src/index";

/** D5 rules, pure. SYNTHETIC values. */
const CEIL = platformRiskCeilings({ maxRiskPct: 1, maxRiskAmount: null });
const P = (o: Partial<PolicyChange> = {}): PolicyChange => ({ riskPercent: "0.5", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 5, maxLots: 100, minRewardToRisk: "1.5", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, ...o });
const codes = (x: Array<{ field: string; code: string }>) => x.map((p) => `${p.field}:${p.code}`);

describe("the platform's ceilings come from the operator's setting and the platform defaults", () => {
  it("risk per trade is capped by the sizing setting and never above 5; exposure and group risk by the platform's own limits", () => {
    expect(CEIL).toEqual({ maxRiskPct: 1, maxRiskAmount: null, maxExposurePct: 100, maxGroupRiskPct: 3 });
    expect(platformRiskCeilings({ maxRiskPct: 9, maxRiskAmount: 5000 })).toMatchObject({ maxRiskPct: 5, maxRiskAmount: 5000 });
  });
  it("a first policy above any ceiling is refused, naming the ceiling", () => {
    expect(checkPolicyChange(P({ riskPercent: "1.5", maxPortfolioExposurePct: "120", maxCorrelatedRiskPct: "4" }), null, CEIL)).toEqual([
      { field: "maxPortfolioExposurePct", code: "INVALID" }]); // 120% is not a percentage at all: form first
    expect(codes(checkPolicyChange(P({ riskPercent: "1.5", maxCorrelatedRiskPct: "4" }), null, CEIL))).toEqual(["riskPercent:ABOVE_PLATFORM_CEILING", "maxCorrelatedRiskPct:ABOVE_PLATFORM_CEILING"]);
    expect(codes(checkPolicyChange(P({ maxRiskPerTrade: "6000" }), null, platformRiskCeilings({ maxRiskPct: 1, maxRiskAmount: 5000 })))).toEqual(["maxRiskPerTrade:ABOVE_PLATFORM_CEILING"]);
    expect(checkPolicyChange(P(), null, CEIL)).toEqual([]);
  });
});

describe("a later policy may only tighten", () => {
  const cur = P({ maxRiskPerTrade: "4000", allowedUnderlyings: ["NIFTY", "BANKNIFTY"], maxDrawdownPct: "10" });
  it("every looser field is named, with the limit in force", () => {
    expect(checkPolicyChange(P({ riskPercent: "0.6", maxDailyLoss: "30000", maxConcurrentPositions: 6, maxLots: 101, minRewardToRisk: "1.2", maxRiskPerTrade: null, allowedUnderlyings: ["NIFTY", "SENSEX"], maxDrawdownPct: null }), cur, CEIL)).toEqual([
      { field: "riskPercent", code: "LOOSENS_LIMIT", limit: "0.5" }, { field: "maxDailyLoss", code: "LOOSENS_LIMIT", limit: "20000" }, { field: "maxConcurrentPositions", code: "LOOSENS_LIMIT", limit: "5" },
      { field: "maxLots", code: "LOOSENS_LIMIT", limit: "100" }, { field: "minRewardToRisk", code: "LOOSENS_LIMIT", limit: "1.5" }, { field: "maxRiskPerTrade", code: "LOOSENS_LIMIT", limit: "4000" },
      { field: "maxDrawdownPct", code: "LOOSENS_LIMIT", limit: "10" }, { field: "allowedUnderlyings", code: "LOOSENS_LIMIT", limit: "NIFTY,BANKNIFTY" },
    ]);
  });
  it("an empty underlying list after a restricted one is a loosening; a shorter list is a tightening; setting a limit where there was none tightens", () => {
    expect(codes(checkPolicyChange({ ...cur, allowedUnderlyings: [] }, cur, CEIL))).toEqual(["allowedUnderlyings:LOOSENS_LIMIT"]);
    expect(checkPolicyChange({ ...cur, allowedUnderlyings: ["NIFTY"], maxPortfolioExposurePct: "50", riskPercent: "0.25", minRewardToRisk: "2" }, cur, CEIL)).toEqual([]);
  });
  it("the same values again are allowed (nothing loosens)", () => { expect(checkPolicyChange(cur, cur, CEIL)).toEqual([]); });
});

describe("form rules", () => {
  it("capital: positive total, available within it, an optional percentage", () => {
    expect(checkCapitalChange({ totalCapital: "100", availableCapital: "100", maxPositionNotionalPct: null })).toEqual([]);
    expect(codes(checkCapitalChange({ totalCapital: "0", availableCapital: "1e3", maxPositionNotionalPct: "101" }))).toEqual(["totalCapital:INVALID", "availableCapital:INVALID", "maxPositionNotionalPct:INVALID"]);
  });
  it("policy: decimals, whole counts and symbols are checked before any limit", () => {
    expect(codes(checkPolicyChange(P({ riskPercent: "-1", maxLots: 0, allowedUnderlyings: ["nifty"] }), null, CEIL))).toEqual(["riskPercent:INVALID", "maxLots:INVALID", "allowedUnderlyings:INVALID"]);
  });
});
