import { z } from "zod";

/**
 * Phase 8 step 10 (GR-05, migration 0091): the administrator's approval before distribution. The relay checks shape only; who may review, which candidates may be reviewed, that a review is final
 * and that an approval waits for the safety state are the backend's and the database door's rules, answered with codes. Nothing else is forwarded.
 */
const uuid = z.string().uuid();
const iso = z.string().datetime({ offset: true });
const source = z.enum(["TELEGRAM", "INDEPENDENT", "ADMIN_IDEA"]);
const price = z.number().finite().nullable();
export const ReviewCandidate = z.object({
  candidateId: uuid, source, state: z.string().regex(/^[A-Z_]{3,40}$/), underlying: z.string().max(40), exchange: z.string().max(10), side: z.enum(["BUY", "SELL"]), setup: z.string().max(60).nullable(),
  entryLow: price, entryHigh: price, stopLoss: price, targets: z.array(z.number().finite()).max(10), rankScore: z.number().finite().nullable(), dataSource: z.enum(["FIXTURE", "LIVE", "HISTORICAL"]),
  createdAt: iso, expiresAt: iso,
});
export const ReviewQueueRelay = z.object({
  mode: z.enum(["required", "off"]),
  pending: z.array(ReviewCandidate).max(200),
  reviewed: z.array(z.object({
    reviewId: uuid, candidateId: uuid, decision: z.enum(["APPROVED", "REJECTED"]), reason: z.string().max(300).nullable(), reviewedBy: uuid, reviewedAt: iso, candidateState: z.string().regex(/^[A-Z_]{3,40}$/),
    candidateSource: source, candidate: ReviewCandidate.nullable(),
  })).max(200),
  note: z.string().max(300),
});
export const ReviewBody = z.object({ decision: z.enum(["APPROVED", "REJECTED"]), reason: z.string().trim().min(3).max(300).nullable().optional() }).strict()
  .refine((b) => b.decision !== "REJECTED" || (typeof b.reason === "string" && b.reason.trim().length >= 5), { message: "a rejection needs a reason of at least 5 characters", path: ["reason"] });
export const ReviewRelay = z.object({ state: z.literal("APPLIED"), reviewId: uuid, candidateId: uuid, decision: z.enum(["APPROVED", "REJECTED"]), note: z.string().max(300) });
export const ADMIN_REVIEW_RELAY_SCHEMAS = { "admin.opportunities.reviewQueue": ReviewQueueRelay } as const;
export const ADMIN_REVIEW_WRITE_BODIES = { "admin.opportunities.review": ReviewBody } as const;
export const ADMIN_REVIEW_WRITE_RESPONSES = { "admin.opportunities.review": ReviewRelay } as const;
