import { describe, expect, it } from "vitest";
import { validateOpportunityEngine } from "../../../scripts/research/opportunityValidation";
import { DEFAULT_OPPORTUNITY_CONFIG } from "../../../packages/opportunity/src/index";
import { breakoutUp } from "../opportunity/fixtures";

/** Phase 9: the historical validation of the opportunity engine, on SYNTHETIC series (no provider, no file). The real run's numbers are in docs/twins/PHASE7_STEP9_OPPORTUNITY_ENGINE.md. */
const scaled = (sym: string, k: number) => { const b = breakoutUp("AAA"); return { ...b, symbol: sym, bars: b.bars.map((x) => ({ ...x, open: x.open * k, high: x.high * k, low: x.low * k, close: x.close * k })) }; };
describe("opportunity-validation-v1", () => {
  it("replays like the cycle, labels outcomes with the platform's evaluator, holds correlated duplicates, and recomputes every candidate's lineage", async () => {
    const out = await validateOpportunityEngine({ series: { AAA: breakoutUp("AAA"), BBB: scaled("BBB", 2) }, market: "NSE", config: { ...DEFAULT_OPPORTUNITY_CONFIG, enabled: true, universe: ["AAA", "BBB"] }, warmupBars: 236, minRewardToRisk: ["1", "1.5"] });
    expect(out.version).toBe("opportunity-validation-v1");
    expect(out.sample).toMatchObject({ symbols: ["AAA", "BBB"], bars: 240, slots: 5, intervalSeconds: 900 });
    expect(out.quality.candidates).toBeGreaterThan(0);
    const total = Object.values(out.quality.byBucket).reduce((a, b) => a + b, 0); expect(total).toBe(out.quality.candidates);
    // two identical-return instruments: the second index's proposals are held, never created
    expect(out.duplicateExposure.held).toBeGreaterThan(0);
    // lineage: what every candidate says it read is exactly what it read
    expect(out.lineage).toEqual({ checked: out.quality.candidates, seriesMatch: out.quality.candidates, configMatch: out.quality.candidates, versionsMatch: out.quality.candidates, familyPresent: out.quality.candidates, levelsMatch: out.quality.candidates, balancePresent: out.quality.candidates });
    // the deterministic risk engine judges the FIRST target; with the V-2 interim (first target at 1.5R, the policy minimum) no candidate is refused for it at either minimum
    expect(out.risk["tick 0.01, minimum R 1.5"]!.blocks["REWARD_TO_RISK_TOO_LOW"] ?? 0).toBe(0);
    expect(out.risk["tick 0.01, minimum R 1"]!.blocks["REWARD_TO_RISK_TOO_LOW"] ?? 0).toBe(0);
    for (const r of Object.keys(out.risk["tick 0.01, minimum R 1.5"]!.firstTargetR)) expect(Number(r)).toBeGreaterThanOrEqual(1.5);
    expect(out.caveats.join(" ")).toMatch(/not a win rate/);
  });
});
