/**
 * Phase 9 step 38 (EX-06, RE-06): STRICT relay schemas for the owner's management policy (built from the real routes, proved by tests/integration/trading/managementPolicy.test.ts).
 * Undeclared fields are stripped: an administrator's id never reaches the browser. The write takes exactly its three fields and every rule from its closed set.
 */
import { z } from "zod";

const txt = (n = 400) => z.string().max(n), ts = z.string().max(40), int = z.number().int().nonnegative();
export const ON_REVIEW_PASS = ["NONE", "BREAKEVEN", "LOCK_R"] as const;
export const ON_REVIEW_FAIL = ["HOLD_UNDER_RULES", "EXIT_REMAINING"] as const;
export const ON_INVALIDATION = ["ALERT_ONLY", "EXIT_REMAINING"] as const;
const LockR = z.string().regex(/^(0\.\d{1,2}|1(\.0{1,2})?)$/);
const Rules = z.strictObject({ onReviewPass: z.enum(ON_REVIEW_PASS), lockR: LockR.nullable(), onReviewFail: z.enum(ON_REVIEW_FAIL), onInvalidation: z.enum(ON_INVALIDATION), minMinutesLeft: z.number().int().min(1).max(1440).nullable() })
  .refine((r) => (r.onReviewPass === "LOCK_R") === (r.lockR !== null), { message: "lockR goes with LOCK_R only" });
const Policy = z.object({ version: z.number().int().positive(), rules: Rules, approvedAt: ts, approvedByMe: z.boolean(), note: txt(300) });
const Meaning = z.object({ onReviewPass: z.record(z.enum(ON_REVIEW_PASS), txt(300)), onReviewFail: z.record(z.enum(ON_REVIEW_FAIL), txt(300)), onInvalidation: z.record(z.enum(ON_INVALIDATION), txt(300)), checks: z.record(z.enum(["THESIS_INTACT", "TIME_LEFT"]), txt(300)) });
export const ManagementPolicyRelay = z.object({ version: z.literal("management-policy-v1"), status: z.enum(["CONFIGURED", "FIXED_RULES_ONLY"]), rules: Rules.nullable(), current: Policy.nullable(), history: z.array(Policy).max(20), meaning: Meaning, notes: z.array(txt(400)).max(10) });
export const ApproveManagementBody = z.strictObject({ rules: Rules, note: z.string().trim().min(10).max(300), expectedVersion: int });
export const ApproveManagementRelay = z.object({ policy: Policy, policyVersion: z.literal("management-policy-v1") });
export type ManagementPolicyT = z.infer<typeof ManagementPolicyRelay>; export type ApproveManagementT = z.infer<typeof ApproveManagementBody>; export type ApproveManagementResultT = z.infer<typeof ApproveManagementRelay>;
export const MANAGEMENT_POLICY_RELAY_SCHEMAS = { "admin.managementPolicy.get": ManagementPolicyRelay } as const;
export const MANAGEMENT_POLICY_WRITE_BODIES = { "admin.managementPolicy.approve": ApproveManagementBody } as const;
export const MANAGEMENT_POLICY_WRITE_RESPONSES = { "admin.managementPolicy.approve": ApproveManagementRelay } as const;
