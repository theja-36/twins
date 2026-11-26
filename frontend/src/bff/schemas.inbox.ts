/**
 * 26 Nov 2026: the trader's APPROVAL INBOX through the relay (the backend user routes, migration 0086). Reads pass only the declared fields; write bodies are STRICT (an undeclared field,
 * including any attempt to name a user, is refused here and again upstream). The backend decides everything: this layer is a second check, never the authority.
 */
import { z } from "zod";

const id = z.string().regex(/^[0-9a-f-]{36}$/), ts = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/), dec = z.string().max(40), hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const State = z.enum(["DELIVERED", "VIEWED", "ACKNOWLEDGED", "ACTIONED", "EXPIRED", "CANCELLED"]);
const Channel = z.enum(["IN_APP", "TELEGRAM_BOT", "WHATSAPP_BUSINESS", "EMAIL"]);
export const InboxCard = z.object({
  contractVersion: z.literal("approval-card-v1"), decisionId: id, candidateId: id, title: z.string().max(200), lines: z.array(z.string().max(400)).max(30),
  permittedSize: z.object({ lots: z.number().int().nonnegative(), quantity: z.number().nonnegative(), maxLossAtStop: dec, grossExposure: dec }).nullable(),
  stopLoss: z.number().nullable(), targets: z.array(z.number()).max(10), validUntil: ts, actions: z.array(z.enum(["APPROVE", "REJECT"])).max(2), mode: z.literal("PAPER"), notice: z.string().max(400), evidenceRefs: z.array(z.string().max(200)).max(50),
});
export const InboxItemRelay = z.object({
  id, kind: z.literal("APPROVAL_REQUEST"), decisionId: id, title: z.string().max(200), card: InboxCard, fingerprint: hex64, engineVersion: z.string().max(40), status: State, outcome: z.string().max(40).nullable(),
  expiresAt: ts, createdAt: ts, viewedAt: ts.nullable(), acknowledgedAt: ts.nullable(), closedAt: ts.nullable(),
  deliveries: z.array(z.object({ channel: Channel, attempt: z.number().int().min(1).max(10), outcome: z.enum(["DELIVERED", "SENT", "FAILED", "SKIPPED_NOT_CONFIGURED", "DEAD_LETTERED"]), errorCode: z.string().max(60).nullable(), nextRetryAt: ts.nullable(), at: ts })).max(40),
});
export const InboxListRelay = z.object({ items: z.array(InboxItemRelay).max(100) });
export const INBOX_RELAY_SCHEMAS = { "inbox.list": InboxListRelay, "inbox.get": InboxItemRelay };

const Reason = z.string().trim().min(5).max(300);
export const InboxMarkBody = z.object({}).strict();
export const InboxApproveBody = z.object({ fingerprint: hex64, reason: Reason.optional() }).strict();
export const InboxRejectBody = z.object({ fingerprint: hex64, reason: Reason }).strict();
export const InboxRedeemBody = z.object({ token: z.string().regex(/^tl1_[A-Za-z0-9_-]{43}$/), action: z.enum(["APPROVE", "REJECT"]), reason: Reason.optional() }).strict().refine((b) => b.action !== "REJECT" || b.reason !== undefined, { message: "a rejection needs a reason" });
export const InboxMarkRelay = z.object({ id, result: z.enum(["UPDATED", "UNCHANGED", "NOT_ALLOWED", "EXPIRED"]) });
export const InboxActRelay = z.object({ notificationId: id, decisionId: id, status: z.enum(["APPROVED", "REJECTED"]) });
export const INBOX_WRITE_BODIES = { "inbox.viewed": InboxMarkBody, "inbox.acknowledged": InboxMarkBody, "inbox.approve": InboxApproveBody, "inbox.reject": InboxRejectBody, "inbox.redeemLink": InboxRedeemBody };
export const INBOX_WRITE_RESPONSES = { "inbox.viewed": InboxMarkRelay, "inbox.acknowledged": InboxMarkRelay, "inbox.approve": InboxActRelay, "inbox.reject": InboxActRelay, "inbox.redeemLink": InboxActRelay };
export type InboxItemT = z.infer<typeof InboxItemRelay>;
