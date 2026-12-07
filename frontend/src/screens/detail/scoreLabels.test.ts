/** 5 Dec 2026: the trader's decision page shows the server's success-score label and never a percentage unless a calibrated win probability is set; the candidate page reads learned_rule evidence defensively. */
import { describe, expect, it } from "vitest";
import { strengthText } from "./DecisionPage";
import { readLearnedRule } from "./CandidatePage";

const ss = (o: Partial<{ value: number; winProbability: number | null; label: string; kind: "STRENGTH_UNCALIBRATED" | "STRENGTH_CALIBRATED" }>) => ({ value: 82, scale: "0-100" as const, kind: "STRENGTH_UNCALIBRATED" as const, model: "confidence-strength-v1", winProbability: null, label: "Strength 82/100 (not a win probability; not yet calibrated on real outcomes)", ...o });
describe("strengthText", () => {
  it("shows the server's label", () => expect(strengthText({ score: 82, model: "m", calibrationStatus: "UNCALIBRATED", successScore: ss({}) } as never)).toBe("Strength 82/100 (not a win probability; not yet calibrated on real outcomes)"));
  it("never shows a percentage without a win probability", () => {
    const t = strengthText({ score: 82.4, model: "m", calibrationStatus: "UNCALIBRATED", successScore: ss({ label: "82% likely" }) } as never);
    expect(t).not.toMatch(/%/); expect(t).toBe("Strength 82/100 (not a win probability; not yet calibrated)");
  });
  it("shows a percentage only when the server reports a calibrated win probability", () => expect(strengthText({ score: 82, model: "m", calibrationStatus: "CALIBRATED", successScore: ss({ kind: "STRENGTH_CALIBRATED", winProbability: 0.61, label: "Strength 82/100; calibrated win probability 61%" }) } as never)).toMatch(/61%/));
  it("an older service without successScore reads the strength", () => expect(strengthText({ score: 77.9, model: "m", calibrationStatus: "UNCALIBRATED" } as never)).toBe("Strength 77/100 (not a win probability; not yet calibrated)"));
});
describe("readLearnedRule", () => {
  it("reads the scanner's learned_rule evidence and ignores other kinds", () => {
    expect(readLearnedRule({ kind: "setup" })).toBeNull();
    const x = readLearnedRule({ kind: "learned_rule", ruleSetVersion: 3, algorithm: "signal-rule-learning-v1", features: { direction: "BULLISH", timeOfDay: "OPENING" }, rules: [{ ruleKey: "k", conditions: { direction: "BULLISH" }, holdout: { trades: 17, winRate: 0.6, expectancyR: 0.27 } }, "junk"], note: "n" });
    expect(x).toMatchObject({ setVersion: 3, rules: [{ conditions: "Direction: Bullish", trades: 17, winRate: 0.6, expectancyR: 0.27 }], note: "n" });
    expect(readLearnedRule({ kind: "learned_rule", rules: "bad", features: 1 })).toMatchObject({ setVersion: null, rules: [], features: [] });
  });
});
