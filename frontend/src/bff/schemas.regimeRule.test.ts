/**
 * Step 15: strategy REGIME RULES through the relay, against REAL service output. `e2e/fixtures/r15.regime.sample.json` was captured from the real quant service on PostgreSQL
 * (tests/integration/acceptance/workflow7.test.ts, R5_CAPTURE=1); its content is SYNTHETIC (FIXTURE). The rule, the regime reading and the two new gate statuses must reach the screens unchanged,
 * and a version body may carry a rule only in its exact shape.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { QUANT_RELAY_SCHEMAS, QuantVersionBody } from "./schemas.quant";
import { QUANT_INTEL_RELAY_SCHEMAS as S } from "./schemas.quantIntel";
import { regimeReadingText, regimeRuleText } from "@/lib/regimeRule";

const cap = JSON.parse(readFileSync("e2e/fixtures/r15.regime.sample.json", "utf8")) as Record<string, unknown>;
const body = (regimeRule: unknown) => ({ definition: { family: "SETUP_BREAKOUT_LONG", parameters: {}, universe: ["NSE:SYNTH"], timeframeSeconds: [300], regimeRule } });

describe("real service output with a regime rule passes the relay", () => {
  it("the version's rule survives the strategy detail relay (it is not stripped)", () => {
    const st = QUANT_RELAY_SCHEMAS["quant.strategy"].parse(cap["strategy"]) as { versions: Array<{ version: number; definition: { regimeRule?: { exclude: string[]; timeframeSeconds: number } } }> };
    const v2 = st.versions.find((v) => v.version === 2), v1 = st.versions.find((v) => v.version === 1);
    expect(v2?.definition.regimeRule).toMatchObject({ regimeVersion: "quant-regime-v1", timeframeSeconds: 300 }); expect(v1?.definition.regimeRule).toBeUndefined();
    expect(regimeRuleText(v2?.definition.regimeRule as never)).toMatch(/^Not entered when the regime on 5-minute bars is .+, or cannot be read\.$/);
  });
  it("the opportunity links carry REGIME_EXCLUDED and REGIME_UNKNOWN with the reading the gate recorded", () => {
    const d = S["quant.opportunityLinks"].parse(cap["opportunityLinks"]) as { links: Array<{ status: string; detail: Record<string, unknown> }> };
    const ex = d.links.find((l) => l.status === "REGIME_EXCLUDED"), un = d.links.find((l) => l.status === "REGIME_UNKNOWN");
    expect(ex?.detail["regime"]).toMatchObject({ status: "OK", verdict: "EXCLUDED", timeframeSeconds: 300 }); expect(un?.detail["regime"]).toMatchObject({ verdict: "UNKNOWN" });
    expect(regimeReadingText(ex?.detail["regime"] as never)).toMatch(/: excluded by the strategy's rule$/); expect(regimeReadingText(un?.detail["regime"] as never)).toMatch(/^regime not read .*: the strategy's rule refuses without a reading$/);
  });
  it("the learning views pass, and the improvement proposal's suggested rule is the rule version 2 holds", () => {
    const l = S["quant.learning"].parse(cap["learning"]) as { findings: Array<{ kind: string; evidence: Record<string, unknown> }> };
    const imp = l.findings.find((f) => f.kind === "IMPROVEMENT_PROPOSAL");
    const st = QUANT_RELAY_SCHEMAS["quant.strategy"].parse(cap["strategy"]) as { versions: Array<{ version: number; definition: { regimeRule?: unknown } }> };
    expect(imp?.evidence["suggestedRegimeRule"]).toEqual(st.versions.find((v) => v.version === 2)?.definition.regimeRule);
    expect(S["quant.strategyLearning"].safeParse(cap["strategyLearning"]).success).toBe(true);
  });
});

describe("a version body carries a rule only in its exact shape", () => {
  it("accepts the canonical rule", () => { expect(QuantVersionBody.safeParse(body({ regimeVersion: "quant-regime-v1", timeframeSeconds: 300, exclude: ["STRONG_UPTREND", "HIGH_VOLATILITY"] })).success).toBe(true); });
  it.each([
    ["another regime version", { regimeVersion: "market-regime-v1", timeframeSeconds: 300, exclude: ["SIDEWAYS"] }],
    ["INSUFFICIENT_DATA", { regimeVersion: "quant-regime-v1", timeframeSeconds: 300, exclude: ["INSUFFICIENT_DATA"] }],
    ["no label", { regimeVersion: "quant-regime-v1", timeframeSeconds: 300, exclude: [] }],
    ["an unknown interval", { regimeVersion: "quant-regime-v1", timeframeSeconds: 420, exclude: ["SIDEWAYS"] }],
    ["an extra field", { regimeVersion: "quant-regime-v1", timeframeSeconds: 300, exclude: ["SIDEWAYS"], note: "x" }],
  ])("refuses %s", (_w, rule) => { expect(QuantVersionBody.safeParse(body(rule)).success).toBe(false); });
});

describe("the words", () => {
  it("names a rule and a reading plainly", () => {
    expect(regimeRuleText({ regimeVersion: "quant-regime-v1", timeframeSeconds: 900, exclude: ["STRONG_UPTREND", "SIDEWAYS", "HIGH_VOLATILITY"] })).toBe("Not entered when the regime on 15-minute bars is strong uptrend, sideways or high volatility, or cannot be read.");
    expect(regimeReadingText({ status: "OK", regime: "SIDEWAYS", barAt: "2031-01-06T04:55:00.000Z", timeframeSeconds: 300, verdict: "ALLOWED" })).toBe("regime sideways on 5-minute bars: allowed by the strategy's rule");
    expect(regimeReadingText({ status: "NO_SOURCE", regime: null, barAt: null, timeframeSeconds: 300, verdict: "UNKNOWN" })).toBe("regime not read (no live bar source): the strategy's rule refuses without a reading");
    expect(regimeReadingText({ status: "OK", regime: "STRONG_UPTREND", barAt: null, timeframeSeconds: 300, verdict: null })).toBe("regime strong uptrend on 5-minute bars (the version has no regime rule)");
  });
});
