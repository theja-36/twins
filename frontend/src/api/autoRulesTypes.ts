/** Phase 10 step 42 (0100): data types for the two automatic rules, derived from the relay schemas. Types only: browser code imports THIS file, never the BFF module itself. */
import type { ApproveAutoReleaseResultT, ApproveAutoReleaseT, AutoExecutionT, AutoReleaseT, SetAutoExecutionResultT, SetAutoExecutionT } from "@/bff/schemas.autoRules";

export type { ApproveAutoReleaseResultT, ApproveAutoReleaseT, AutoExecutionT, AutoReleaseT, SetAutoExecutionResultT, SetAutoExecutionT };
/** The minimum strength the owner asked for (28 November 2026): 85. It is only the form's starting value; the person decides. */
export const SUGGESTED_MIN_STRENGTH = 85;
