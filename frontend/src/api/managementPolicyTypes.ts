/** Phase 9 step 38 (EX-06, RE-06): data types for the Management policy screen, derived from the relay schemas. Types only: browser code imports THIS file, never the BFF module itself. */
import type { ApproveManagementResultT, ApproveManagementT, ManagementPolicyT } from "@/bff/schemas.managementPolicy";

export type { ApproveManagementResultT, ApproveManagementT, ManagementPolicyT };
export const ON_REVIEW_PASS_CHOICES = ["NONE", "BREAKEVEN", "LOCK_R"] as const;
export const ON_REVIEW_FAIL_CHOICES = ["HOLD_UNDER_RULES", "EXIT_REMAINING"] as const;
export const ON_INVALIDATION_CHOICES = ["ALERT_ONLY", "EXIT_REMAINING"] as const;
