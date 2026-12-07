/** D27 distribution rule (pure): who receives an opportunity, and why not. The cycle's use of it is proven against PostgreSQL in tests/integration/distribution/traderDistribution.test.ts. */
import { describe, expect, it } from "vitest";
import { checkPolicyChange, distributionDecision, loadDistributionDefault, type TraderPolicy } from "../../../packages/planning/src/index";

const P = (o: Partial<TraderPolicy> = {}): TraderPolicy => ({ userId: "u", version: 3, signalsEnabled: true, sources: null, underlyings: null, maxRiskPct: null, maxDailyLoss: null, maxLots: null, paperAllowed: true, ...o });
const C = { source: "TELEGRAM", underlying: "NIFTY" }, OWN = { riskPercent: 1, maxDailyLoss: 20000, maxLots: 10 };

describe("distributionDecision", () => {
  it("no policy: the platform default decides (all = the behaviour before D27; none = nothing until an administrator sets a policy)", () => {
    expect(distributionDecision(undefined, C, OWN, "all")).toEqual({ outcome: "DISTRIBUTED", reason: "default_all", policyVersion: null });
    expect(distributionDecision(P({ version: null }), C, OWN, "none")).toEqual({ outcome: "WITHHELD", reason: "default_none", policyVersion: null });
  });
  it("a policy that allows it distributes it and names the policy version", () => {
    expect(distributionDecision(P(), C, OWN, "none")).toEqual({ outcome: "DISTRIBUTED", reason: "policy_allows", policyVersion: 3 });
  });
  it("each refusal is named, in a fixed order: signals off, paper not allowed, origin, underlying, then the trader's own policy above a ceiling", () => {
    expect(distributionDecision(P({ signalsEnabled: false }), C, OWN, "all").reason).toBe("signals_disabled");
    expect(distributionDecision(P({ paperAllowed: false }), C, OWN, "all").reason).toBe("paper_not_allowed");
    expect(distributionDecision(P({ sources: ["INDEPENDENT"] }), C, OWN, "all").reason).toBe("source_not_allowed");
    expect(distributionDecision(P({ underlyings: ["BANKNIFTY"] }), C, OWN, "all").reason).toBe("underlying_not_allowed");
    for (const o of [{ maxRiskPct: 0.5 }, { maxDailyLoss: 10000 }, { maxLots: 5 }]) expect(distributionDecision(P(o), C, OWN, "all")).toEqual({ outcome: "WITHHELD", reason: "risk_policy_above_trader_ceiling", policyVersion: 3 });
    expect(distributionDecision(P({ maxRiskPct: 1, maxDailyLoss: 20000, maxLots: 10 }), C, OWN, "all").outcome).toBe("DISTRIBUTED"); // equal to a ceiling is within it
    expect(distributionDecision(P({ maxRiskPct: 0.5 }), C, null, "all").outcome).toBe("DISTRIBUTED"); // no own policy yet: the evaluation reports NOT_CONFIGURED and sizes nothing
  });
  it("the default is strict", () => {
    expect(loadDistributionDefault({})).toBe("all"); expect(loadDistributionDefault({ TWINS_DISTRIBUTION_DEFAULT: "none" })).toBe("none");
    expect(() => loadDistributionDefault({ TWINS_DISTRIBUTION_DEFAULT: "ALL" })).toThrow();
  });
});

describe("a trader's own policy under the administrator's ceilings (D5 + D27)", () => {
  const ceil = { maxRiskPct: 2, maxRiskAmount: null, maxExposurePct: 100, maxGroupRiskPct: 3 };
  const pol = { riskPercent: "1", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 5, maxLots: 10, minRewardToRisk: "1.5", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null };
  it("a policy above an administrator ceiling is refused field by field; within them it passes; with none set nothing changes", () => {
    expect(checkPolicyChange(pol, null, ceil, { maxRiskPct: 0.5, maxDailyLoss: 10000, maxLots: 5 })).toEqual([
      { field: "riskPercent", code: "ABOVE_TRADER_CEILING", limit: "0.5" }, { field: "maxDailyLoss", code: "ABOVE_TRADER_CEILING", limit: "10000" }, { field: "maxLots", code: "ABOVE_TRADER_CEILING", limit: "5" }]);
    expect(checkPolicyChange(pol, null, ceil, { maxRiskPct: 1, maxDailyLoss: null, maxLots: 10 })).toEqual([]);
    expect(checkPolicyChange(pol, null, ceil, null)).toEqual([]);
  });
});

describe("D39: the capital ceiling", () => {
  it("withholds while the trader's own declared capital is above it; never when it is at or below, unknown, or no ceiling is set", () => {
    const own = (capital: number | null) => ({ ...OWN, capital });
    expect(distributionDecision(P({ maxCapital: 500000 }), C, own(600000), "all")).toEqual({ outcome: "WITHHELD", reason: "capital_above_trader_ceiling", policyVersion: 3 });
    expect(distributionDecision(P({ maxCapital: 500000 }), C, own(500000), "all").outcome).toBe("DISTRIBUTED");
    expect(distributionDecision(P({ maxCapital: 500000 }), C, own(null), "all").outcome).toBe("DISTRIBUTED"); // no capital profile: evaluation itself stops at NOT_CONFIGURED
    expect(distributionDecision(P({ maxCapital: null }), C, own(10_000_000), "all").outcome).toBe("DISTRIBUTED");
    expect(distributionDecision(P({ maxRiskPct: 0.5, maxCapital: 100 }), C, own(1000), "all").reason, "the risk ceiling is checked first").toBe("risk_policy_above_trader_ceiling");
  });
});
