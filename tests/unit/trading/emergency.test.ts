/**
 * Phase 9 step 37 (EX-12): the emergency-position policy, PURE (emergency-position-policy-v1). Hand-worked cases: what an emergency means with and without a policy, the most protective of
 * several configured actions, the step one position takes on each side, and the refusal of a partial or unknown policy body.
 */
import { describe, expect, it } from "vitest";
import { describeEmergencyPolicy, emergencyDirective, emergencyStepFor, validatePolicyActions, type EmergencyPolicy } from "../../../packages/execution/src/emergency";
import { dec } from "../../../packages/planning/src/index";

const pol = (k: string, d: string, w: string): EmergencyPolicy => ({ version: 4, actions: { KILL_SWITCH: k, DAILY_LOSS_HALT: d, DRAWDOWN_HALT: w } as never, approvedBy: "u", approvedAt: "2026-11-28T00:00:00.000Z", note: "n" });
const ks = { mode: "KILL_SWITCH" as const, activation: "kill-switch-v7" }, dd = { mode: "DRAWDOWN_HALT" as const, activation: "evt-1" }, dl = { mode: "DAILY_LOSS_HALT" as const, activation: "evt-2" };
const eq = { instrumentKind: "equity" as const, stopBasis: "price" as const };

describe("emergencyDirective", () => {
  it("nothing in force: NONE; an unreadable state: UNREADABLE (never a reason to act)", () => {
    expect(emergencyDirective([], pol("CLOSE_ALL", "CLOSE_ALL", "CLOSE_ALL"))).toEqual({ status: "NONE" });
    expect(emergencyDirective(null, pol("CLOSE_ALL", "CLOSE_ALL", "CLOSE_ALL"), "the kill switch could not be read")).toEqual({ status: "UNREADABLE", detail: "the kill switch could not be read" });
  });
  it("in force with NO policy: POLICY_MISSING with the modes, never an action (D-035)", () => {
    expect(emergencyDirective([dd, ks], null)).toEqual({ status: "POLICY_MISSING", modes: [ks, dd] }); // in the mode order
  });
  it("one mode: its configured action; several: the MOST protective configured one, reported with the mode and activation it came from", () => {
    expect(emergencyDirective([ks], pol("LEAVE_PROTECTION", "CLOSE_ALL", "TIGHTEN_TO_BREAKEVEN"))).toMatchObject({ status: "ACT", action: "LEAVE_PROTECTION", mode: "KILL_SWITCH", activation: "kill-switch-v7", policyVersion: 4 });
    expect(emergencyDirective([ks, dd], pol("LEAVE_PROTECTION", "CLOSE_ALL", "TIGHTEN_TO_BREAKEVEN"))).toMatchObject({ action: "TIGHTEN_TO_BREAKEVEN", mode: "DRAWDOWN_HALT", activation: "evt-1" });
    expect(emergencyDirective([ks, dd, dl], pol("LEAVE_PROTECTION", "CLOSE_ALL", "TIGHTEN_TO_BREAKEVEN"))).toMatchObject({ action: "CLOSE_ALL", mode: "DAILY_LOSS_HALT", modes: [ks, dl, dd] });
    expect(emergencyDirective([ks, dd], pol("CLOSE_ALL", "LEAVE_PROTECTION", "CLOSE_ALL"))).toMatchObject({ action: "CLOSE_ALL", mode: "KILL_SWITCH" }); // a tie keeps the first mode
  });
});

describe("emergencyStepFor (one position, at a fresh price)", () => {
  const buy = { side: "BUY" as const, quantity: dec("150"), avgEntry: dec("100"), stop: dec("98") }, sell = { side: "SELL" as const, quantity: dec("150"), avgEntry: dec("100"), stop: dec("102") };
  it("CLOSE_ALL: the whole remaining quantity; LEAVE_PROTECTION: nothing", () => {
    expect(emergencyStepFor("CLOSE_ALL", buy, dec("99"), eq)).toMatchObject({ kind: "EXIT", quantity: dec("150") });
    expect(emergencyStepFor("LEAVE_PROTECTION", buy, dec("99"), eq)).toMatchObject({ kind: "LEAVE" });
    expect(emergencyStepFor("CLOSE_ALL", { ...buy, quantity: dec("0") }, dec("99"), eq)).toMatchObject({ kind: "LEAVE", detail: "nothing open" });
  });
  it("TIGHTEN_TO_BREAKEVEN: a BUY at 101 -> stop 100; at 100 or below: left; a SELL at 99 -> stop 100; a stop already at breakeven: left", () => {
    expect(emergencyStepFor("TIGHTEN_TO_BREAKEVEN", buy, dec("101"), eq)).toMatchObject({ kind: "MOVE_STOP", stop: dec("100") });
    expect(emergencyStepFor("TIGHTEN_TO_BREAKEVEN", buy, dec("100"), eq)).toMatchObject({ kind: "LEAVE", detail: expect.stringContaining("in profit") });
    expect(emergencyStepFor("TIGHTEN_TO_BREAKEVEN", buy, dec("97"), eq)).toMatchObject({ kind: "LEAVE" });
    expect(emergencyStepFor("TIGHTEN_TO_BREAKEVEN", sell, dec("99"), eq)).toMatchObject({ kind: "MOVE_STOP", stop: dec("100") });
    expect(emergencyStepFor("TIGHTEN_TO_BREAKEVEN", sell, dec("101"), eq)).toMatchObject({ kind: "LEAVE" });
    expect(emergencyStepFor("TIGHTEN_TO_BREAKEVEN", { ...buy, stop: dec("100") }, dec("103"), eq)).toMatchObject({ kind: "LEAVE", detail: expect.stringContaining("already at or beyond breakeven") });
  });
  it("the breakeven is checked by the mandatory stop-loss rule against the CURRENT price: just in profit (100.001) the rule accepts a stop at 100 (stop-loss-v1 needs the safe side only)", () => {
    expect(emergencyStepFor("TIGHTEN_TO_BREAKEVEN", buy, dec("100.001"), eq)).toMatchObject({ kind: "MOVE_STOP", stop: dec("100") });
  });
});

describe("validatePolicyActions and describeEmergencyPolicy", () => {
  it("every mode needs an action from the closed set; an unknown mode is refused; nothing is filled in", () => {
    expect(validatePolicyActions({ KILL_SWITCH: "CLOSE_ALL", DAILY_LOSS_HALT: "LEAVE_PROTECTION", DRAWDOWN_HALT: "TIGHTEN_TO_BREAKEVEN" })).toEqual({ ok: true, actions: { KILL_SWITCH: "CLOSE_ALL", DAILY_LOSS_HALT: "LEAVE_PROTECTION", DRAWDOWN_HALT: "TIGHTEN_TO_BREAKEVEN" } });
    expect(validatePolicyActions({ KILL_SWITCH: "CLOSE_ALL" })).toMatchObject({ ok: false, problems: ["actions.DAILY_LOSS_HALT: one of LEAVE_PROTECTION, TIGHTEN_TO_BREAKEVEN, CLOSE_ALL", "actions.DRAWDOWN_HALT: one of LEAVE_PROTECTION, TIGHTEN_TO_BREAKEVEN, CLOSE_ALL"] });
    expect(validatePolicyActions({ KILL_SWITCH: "PANIC", DAILY_LOSS_HALT: "CLOSE_ALL", DRAWDOWN_HALT: "CLOSE_ALL", OUTAGE: "CLOSE_ALL" })).toMatchObject({ ok: false, problems: ["actions.OUTAGE: not a mode (KILL_SWITCH, DAILY_LOSS_HALT, DRAWDOWN_HALT)", "actions.KILL_SWITCH: one of LEAVE_PROTECTION, TIGHTEN_TO_BREAKEVEN, CLOSE_ALL"] });
    for (const bad of [null, [], "CLOSE_ALL", 3]) expect(validatePolicyActions(bad).ok).toBe(false);
  });
  it("describes POLICY_MISSING with no action per mode, or the configured actions", () => {
    expect(describeEmergencyPolicy(null)).toEqual({ version: "emergency-position-policy-v1", status: "POLICY_MISSING", modes: [{ mode: "KILL_SWITCH", action: null }, { mode: "DAILY_LOSS_HALT", action: null }, { mode: "DRAWDOWN_HALT", action: null }] });
    expect(describeEmergencyPolicy(pol("CLOSE_ALL", "LEAVE_PROTECTION", "TIGHTEN_TO_BREAKEVEN")).modes.map((m) => m.action)).toEqual(["CLOSE_ALL", "LEAVE_PROTECTION", "TIGHTEN_TO_BREAKEVEN"]);
  });
});
