/**
 * Phase 9 step 37 (EX-12): STRICT relay schemas for the owner's emergency-position policy (built from the real routes, proved by tests/integration/trading/emergencyPolicy.test.ts).
 * Undeclared fields are stripped: an administrator's id never reaches the browser (only whether the viewer approved a version). The write takes exactly its three fields, and every mode
 * must name an action from the closed set: a partial policy cannot even be sent.
 */
import { z } from "zod";

const txt = (n = 400) => z.string().max(n), ts = z.string().max(40), int = z.number().int().nonnegative();
export const EMERGENCY_MODES = ["KILL_SWITCH", "DAILY_LOSS_HALT", "DRAWDOWN_HALT"] as const;
export const EMERGENCY_ACTIONS = ["LEAVE_PROTECTION", "TIGHTEN_TO_BREAKEVEN", "CLOSE_ALL"] as const;
const Mode = z.enum(EMERGENCY_MODES), Action = z.enum(EMERGENCY_ACTIONS);
const Actions = z.strictObject({ KILL_SWITCH: Action, DAILY_LOSS_HALT: Action, DRAWDOWN_HALT: Action });
const Policy = z.object({ version: z.number().int().positive(), actions: Actions, approvedAt: ts, approvedByMe: z.boolean(), note: txt(300) });
export const EmergencyPolicyRelay = z.object({
  version: z.literal("emergency-position-policy-v1"), status: z.enum(["CONFIGURED", "POLICY_MISSING"]), modes: z.array(z.object({ mode: Mode, action: Action.nullable() })).length(3),
  current: Policy.nullable(), history: z.array(Policy).max(20), modeMeaning: z.record(Mode, txt(300)), actionMeaning: z.record(Action, txt(300)), killSwitchActive: z.boolean().nullable(), notes: z.array(txt(400)).max(10),
});
export const ApprovePolicyBody = z.strictObject({ actions: Actions, note: z.string().trim().min(10).max(300), expectedVersion: int });
export const ApprovePolicyRelay = z.object({ policy: Policy, policyVersion: z.literal("emergency-position-policy-v1") });
export type EmergencyPolicyT = z.infer<typeof EmergencyPolicyRelay>; export type ApprovePolicyT = z.infer<typeof ApprovePolicyBody>; export type ApprovePolicyResultT = z.infer<typeof ApprovePolicyRelay>;
export const EMERGENCY_POLICY_RELAY_SCHEMAS = { "admin.emergencyPolicy.get": EmergencyPolicyRelay } as const;
export const EMERGENCY_POLICY_WRITE_BODIES = { "admin.emergencyPolicy.approve": ApprovePolicyBody } as const;
export const EMERGENCY_POLICY_WRITE_RESPONSES = { "admin.emergencyPolicy.approve": ApprovePolicyRelay } as const;
