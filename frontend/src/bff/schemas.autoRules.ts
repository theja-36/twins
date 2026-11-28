/**
 * Phase 10 step 42 (migration 0100): STRICT relay schemas for the two automatic rules, built from the real routes (proved by tests/integration/distribution/autoRelease.test.ts and
 * tests/integration/trading/autoExecution.test.ts).
 *  - the administrator's AUTO-RELEASE rule at the review gate: a signal at or above the minimum strength reaches traders without a manual review;
 *  - a trader's OWN AUTO-EXECUTION rule, PAPER only: a signal at or above their minimum strength is approved and paper-traded for them, up to a daily limit.
 * Undeclared fields are stripped: an administrator's or another trader's id never reaches the browser. Each write takes exactly its fields and the version the person saw.
 */
import { z } from "zod";

const txt = (n = 400) => z.string().max(n), ts = z.string().max(40), int = z.number().int().nonnegative();
const Strength = z.number().int().min(1).max(100), Score = z.number().finite().min(0).max(100);
const ReleaseRule = z.object({ version: z.number().int().positive(), enabled: z.boolean(), minStrength: Strength, approvedAt: ts, approvedByMe: z.boolean(), note: txt(300) });
const Released = z.object({ candidateId: z.string().max(64), underlying: txt(60), source: txt(40), side: txt(10), strength: Score, minStrength: Strength, ruleVersion: z.number().int().positive(), releasedAt: ts });
export const AutoReleaseRelay = z.object({ version: z.literal("auto-release-v1"), strengthModel: txt(60), status: z.enum(["ON", "OFF"]), current: ReleaseRule.nullable(), history: z.array(ReleaseRule).max(20), recent: z.array(Released).max(20), notes: z.array(txt(400)).max(10) });
export const ApproveAutoReleaseBody = z.strictObject({ enabled: z.boolean(), minStrength: Strength, note: z.string().trim().min(10).max(300), expectedVersion: int });
export const ApproveAutoReleaseRelay = z.object({ rule: ReleaseRule, version: z.literal("auto-release-v1") });

const ExecRule = z.object({ version: z.number().int().positive(), enabled: z.boolean(), minStrength: Strength, maxTradesPerDay: z.number().int().min(1).max(20), createdAt: ts });
export const AutoExecutionRelay = z.object({ version: z.literal("auto-execution-v1"), mode: z.literal("PAPER"), current: ExecRule.nullable(), usedToday: int, notes: z.array(txt(400)).max(10) });
export const SetAutoExecutionBody = z.strictObject({ enabled: z.boolean(), minStrength: Strength, maxTradesPerDay: z.number().int().min(1).max(20), expectedVersion: int });
export const SetAutoExecutionRelay = z.object({ rule: ExecRule, mode: z.literal("PAPER") });

export type AutoReleaseT = z.infer<typeof AutoReleaseRelay>; export type ApproveAutoReleaseT = z.infer<typeof ApproveAutoReleaseBody>; export type ApproveAutoReleaseResultT = z.infer<typeof ApproveAutoReleaseRelay>;
export type AutoExecutionT = z.infer<typeof AutoExecutionRelay>; export type SetAutoExecutionT = z.infer<typeof SetAutoExecutionBody>; export type SetAutoExecutionResultT = z.infer<typeof SetAutoExecutionRelay>;
export const AUTO_RULES_RELAY_SCHEMAS = { "admin.autoRelease.get": AutoReleaseRelay, "trader.autoExecution.get": AutoExecutionRelay } as const;
export const AUTO_RULES_WRITE_BODIES = { "admin.autoRelease.approve": ApproveAutoReleaseBody, "trader.autoExecution.set": SetAutoExecutionBody } as const;
export const AUTO_RULES_WRITE_RESPONSES = { "admin.autoRelease.approve": ApproveAutoReleaseRelay, "trader.autoExecution.set": SetAutoExecutionRelay } as const;
