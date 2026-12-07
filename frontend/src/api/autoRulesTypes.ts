/** Phase 10 step 42 (0100): data types for the two automatic rules, derived from the relay schemas. Types only: browser code imports THIS file, never the BFF module itself. */
import type { ApproveAutoReleaseResultT, ApproveAutoReleaseT, AutoExecutionT, AutoReleaseT, EffectiveReleaseRuleT, SetAutoExecutionResultT, SetAutoExecutionT, SuccessScoreT } from "@/bff/schemas.autoRules";

export type { ApproveAutoReleaseResultT, ApproveAutoReleaseT, AutoExecutionT, AutoReleaseT, EffectiveReleaseRuleT, SetAutoExecutionResultT, SetAutoExecutionT, SuccessScoreT };
/** Owner decision 5 Dec 2026: signals scoring 75 or more go to traders automatically (the platform default when no rule is saved). Inclusive: score >= 75. */
export const AUTO_RELEASE_DEFAULT_MIN_SCORE = 75;
/** The form's starting value: the owner's threshold (5 December 2026: 75, replacing the 85 of 28 November). The person decides. */
export const SUGGESTED_MIN_STRENGTH = AUTO_RELEASE_DEFAULT_MIN_SCORE;
