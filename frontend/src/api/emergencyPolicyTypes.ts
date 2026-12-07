/** Phase 9 step 37 (EX-12): data types for the Emergency policy screen, derived from the relay schemas. Types only: browser code imports THIS file, never the BFF module itself. */
import type { ApprovePolicyResultT, ApprovePolicyT, EmergencyPolicyT } from "@/bff/schemas.emergencyPolicy";

export type { ApprovePolicyResultT, ApprovePolicyT, EmergencyPolicyT };
export const EMERGENCY_MODE_CHOICES = ["KILL_SWITCH", "DAILY_LOSS_HALT", "DRAWDOWN_HALT"] as const;
export const EMERGENCY_ACTION_CHOICES = ["LEAVE_PROTECTION", "TIGHTEN_TO_BREAKEVEN", "CLOSE_ALL"] as const;
export type EmergencyModeT = (typeof EMERGENCY_MODE_CHOICES)[number];
export type EmergencyActionT = (typeof EMERGENCY_ACTION_CHOICES)[number];
