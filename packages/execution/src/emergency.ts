import { validateStopLoss } from "@twins/stop-loss";
import { str, ZERO, type Dec } from "@twins/planning";
import type { PositionRules } from "./position";

/**
 * EX-12 (Phase 9 step 37): the EMERGENCY-POSITION POLICY (owner decision D-021; the open-position contract D-035). PURE: it reads no clock, price or database.
 *
 * What it is. An administrator (the owner) writes a versioned policy that says, for each emergency mode, what happens to OPEN paper positions:
 *   KILL_SWITCH      the platform kill switch (system_controls KILL_SWITCH_ACTIVE) is on
 *   DAILY_LOSS_HALT  the trader's own daily-loss halt is in force (risk_control_events, USER scope)
 *   DRAWDOWN_HALT    the trader's own drawdown halt is in force (risk_control_events, USER scope)
 * and the action is one of a CLOSED set:
 *   LEAVE_PROTECTION      the position keeps its own stop, targets and time exits, exactly as before the emergency
 *   TIGHTEN_TO_BREAKEVEN  a position in profit has its stop moved to its average entry (only ever tighter; validated by the mandatory stop-loss rule); one not in profit is left as it is
 *   CLOSE_ALL             the whole remaining quantity is exited at the next fresh price (reason EMERGENCY_EXIT)
 *
 * What it never does (D-035: "no emergency action is invented when the emergency policy is missing").
 *   - With NO policy recorded, an emergency reports POLICY_MISSING, raises one alert, and leaves every existing protection in place: nothing is closed and no stop is moved.
 *   - It never widens a stop, adds quantity or opens anything. New entries are already refused by the kill switch and the halts; this policy only says what happens to what is already open.
 *   - When several modes are in force at once, the MOST protective configured action applies (CLOSE_ALL, then TIGHTEN_TO_BREAKEVEN, then LEAVE_PROTECTION): each one is the owner's own choice.
 *   - When the emergency state cannot be read, nothing is done and that is reported (UNREADABLE); an unreadable state is never taken as a reason to close.
 */
export const EMERGENCY_POLICY_VERSION = "emergency-position-policy-v1";
export const EMERGENCY_MODES = ["KILL_SWITCH", "DAILY_LOSS_HALT", "DRAWDOWN_HALT"] as const;
export type EmergencyMode = (typeof EMERGENCY_MODES)[number];
export const EMERGENCY_ACTIONS = ["LEAVE_PROTECTION", "TIGHTEN_TO_BREAKEVEN", "CLOSE_ALL"] as const;
export type EmergencyAction = (typeof EMERGENCY_ACTIONS)[number];
/** The monitoring-note names (trade_monitoring_events kind ALERT, payload.note) and the exit reason. */
export const EMERGENCY_POLICY_MISSING = "EMERGENCY_POLICY_MISSING";
export const EMERGENCY_ACTION_NOTE = "EMERGENCY_ACTION";
export const EMERGENCY_EXIT = "EMERGENCY_EXIT";

export interface EmergencyPolicy { version: number; actions: Record<EmergencyMode, EmergencyAction>; approvedBy: string; approvedAt: string; note: string }
/** One mode in force, with the key of THIS activation (the kill switch's control version, or the halt's control event id): an action is taken once per position per activation. */
export interface ActiveEmergency { mode: EmergencyMode; activation: string }

export type EmergencyDirective =
  | { status: "NONE" }
  | { status: "UNREADABLE"; detail: string }
  | { status: "POLICY_MISSING"; modes: ActiveEmergency[] }
  | { status: "ACT"; action: EmergencyAction; mode: EmergencyMode; activation: string; modes: ActiveEmergency[]; policyVersion: number };

const RANK: Record<EmergencyAction, number> = { LEAVE_PROTECTION: 0, TIGHTEN_TO_BREAKEVEN: 1, CLOSE_ALL: 2 };
export const isEmergencyAction = (v: unknown): v is EmergencyAction => typeof v === "string" && (EMERGENCY_ACTIONS as readonly string[]).includes(v);

/** A policy body is valid only when it names an action from the closed set for EVERY mode: a partial policy is refused, never filled in. */
export function validatePolicyActions(v: unknown): { ok: true; actions: Record<EmergencyMode, EmergencyAction> } | { ok: false; problems: string[] } {
  if (!v || typeof v !== "object" || Array.isArray(v)) return { ok: false, problems: ["actions: an object with an action for each mode"] };
  const o = v as Record<string, unknown>, problems: string[] = [];
  for (const k of Object.keys(o)) if (!(EMERGENCY_MODES as readonly string[]).includes(k)) problems.push(`actions.${k}: not a mode (${EMERGENCY_MODES.join(", ")})`);
  for (const m of EMERGENCY_MODES) if (!isEmergencyAction(o[m])) problems.push(`actions.${m}: one of ${EMERGENCY_ACTIONS.join(", ")}`);
  return problems.length ? { ok: false, problems } : { ok: true, actions: Object.fromEntries(EMERGENCY_MODES.map((m) => [m, o[m]])) as Record<EmergencyMode, EmergencyAction> };
}

/** What the emergency state means for open positions now. `active` null = the state could not be read. */
export function emergencyDirective(active: readonly ActiveEmergency[] | null, policy: EmergencyPolicy | null, unreadableDetail = "the emergency state could not be read"): EmergencyDirective {
  if (active === null) return { status: "UNREADABLE", detail: unreadableDetail };
  if (active.length === 0) return { status: "NONE" };
  const modes = [...active].sort((a, b) => EMERGENCY_MODES.indexOf(a.mode) - EMERGENCY_MODES.indexOf(b.mode) || a.activation.localeCompare(b.activation));
  if (!policy) return { status: "POLICY_MISSING", modes };
  let best = modes[0] as ActiveEmergency;
  for (const m of modes) if (RANK[policy.actions[m.mode]] > RANK[policy.actions[best.mode]]) best = m;
  return { status: "ACT", action: policy.actions[best.mode], mode: best.mode, activation: best.activation, modes, policyVersion: policy.version };
}

export type EmergencyPositionStep =
  | { kind: "LEAVE"; detail: string }
  | { kind: "EXIT"; quantity: Dec; detail: string }
  | { kind: "MOVE_STOP"; stop: Dec; detail: string }
  | { kind: "STOP_MOVE_REFUSED"; proposed: Dec; reason: string };

/** The step one position takes under an ACT directive, at a fresh price. Pure; the monitor records and executes it. */
export function emergencyStepFor(action: EmergencyAction, p: { side: "BUY" | "SELL"; quantity: Dec; avgEntry: Dec; stop: Dec }, price: Dec, r: Pick<PositionRules, "instrumentKind" | "stopBasis">): EmergencyPositionStep {
  if (p.quantity <= ZERO) return { kind: "LEAVE", detail: "nothing open" };
  if (action === "CLOSE_ALL") return { kind: "EXIT", quantity: p.quantity, detail: `emergency policy: close all (${str(p.quantity, 8)} at the next fresh price)` };
  if (action === "LEAVE_PROTECTION") return { kind: "LEAVE", detail: `emergency policy: the stop ${str(p.stop, 4)}, targets and time exits stay as they are` };
  const buy = p.side === "BUY", inProfit = buy ? price > p.avgEntry : price < p.avgEntry;
  if (!inProfit) return { kind: "LEAVE", detail: `emergency policy: breakeven only for a position in profit; price ${str(price, 4)} vs entry ${str(p.avgEntry, 4)}, the stop ${str(p.stop, 4)} stays` };
  if (buy ? p.avgEntry <= p.stop : p.avgEntry >= p.stop) return { kind: "LEAVE", detail: `emergency policy: the stop ${str(p.stop, 4)} is already at or beyond breakeven` };
  const v = validateStopLoss({ instrumentType: r.instrumentKind, side: buy ? "buy" : "sell", stopLoss: str(p.avgEntry, 4), entryPrice: str(price, 4), levelBasis: r.stopBasis });
  return v.result === "VALID" ? { kind: "MOVE_STOP", stop: p.avgEntry, detail: `emergency policy: stop moved to breakeven ${str(p.avgEntry, 4)} (was ${str(p.stop, 4)})` } : { kind: "STOP_MOVE_REFUSED", proposed: p.avgEntry, reason: `${v.result}${v.reasonCode ? `:${v.reasonCode}` : ""}` };
}

/** The current state for a screen: the mode list, the policy (or POLICY_MISSING), and what each mode would do. */
export function describeEmergencyPolicy(policy: EmergencyPolicy | null): { version: typeof EMERGENCY_POLICY_VERSION; status: "CONFIGURED" | "POLICY_MISSING"; modes: Array<{ mode: EmergencyMode; action: EmergencyAction | null }> } {
  return { version: EMERGENCY_POLICY_VERSION, status: policy ? "CONFIGURED" : "POLICY_MISSING", modes: EMERGENCY_MODES.map((m) => ({ mode: m, action: policy ? policy.actions[m] : null })) };
}
