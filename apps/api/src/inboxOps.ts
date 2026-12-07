import { advanceInbox, consumeApprovalLink, expireInbox, getApprovalLink, getCandidate, getDecision, getInboxItem, listInbox, type AdvanceResult, type Db, type InboxItem } from "@twins/database";
import { ACTION_APPROVE, type ApprovalAction } from "@twins/types";
import { buildApprovalCard, cardFingerprint, checkLink, effectiveState, hashLinkToken, type LinkRefusal, type NotificationState } from "@twins/decision";

/**
 * The trader's APPROVAL INBOX behind the session routes (migration 0086). Every function takes the VERIFIED SESSION's user id; each store call runs in that trader's own bound transaction.
 * An inbox action is never a shortcut: approve/reject go through the SAME approval service as the decision screen (fresh revalidation, the database door's checks), with an idempotency key
 * derived from the inbox item (or the link), so a double click, a retried request or a replayed link records at most one approval.
 */
export type InboxRefusal = "NOT_FOUND" | "EXPIRED" | "ALREADY_ACTIONED" | "STALE_VIEW" | "VERSION_CHANGED" | LinkRefusal | "APPROVAL_REFUSED";
export type InboxActResult = { ok: true; status: "APPROVED" | "REJECTED"; notificationId: string; decisionId: string } | { ok: false; refusal: InboxRefusal; notificationId: string | null; approvalCode?: string };
export interface InboxOps {
  inbox(userId: string, o: { limit: number; open: boolean }): Promise<InboxItem[]>;
  inboxItem(userId: string, id: string): Promise<InboxItem | null>;
  inboxMark(userId: string, id: string, to: "VIEWED" | "ACKNOWLEDGED"): Promise<AdvanceResult>;
  inboxAct(userId: string, o: { id: string; action: ApprovalAction; fingerprint: string; reason?: string }): Promise<InboxActResult>;
  redeemLink(userId: string, o: { token: string; action: ApprovalAction; reason?: string }): Promise<InboxActResult>;
}
type Approve = (u: string, o: { decisionId: string; idempotencyKey: string; reason?: string }) => Promise<unknown>;
const view = (i: InboxItem, now: Date): InboxItem => ({ ...i, status: effectiveState(i.status as NotificationState, new Date(i.expiresAt), now) });

export function createInboxOps(db: Db, approve: Approve, reject: Approve, clock: () => Date = () => new Date()): InboxOps {
  /** The fingerprint of the card as it would be built NOW from the stored decision and candidate; null when either is gone or the decision is no longer pending. */
  const currentFingerprint = async (userId: string, decisionId: string): Promise<string | null> => {
    const d = await getDecision(db, userId, decisionId); if (!d || d.workflowState !== "PENDING" || d.invalidated) return null;
    const c = await getCandidate(db, d.candidateId); if (!c) return null;
    return cardFingerprint(buildApprovalCard(d, { underlying: c.underlying, side: c.side, entryLow: c.entryLow, entryHigh: c.entryHigh, stopLoss: c.stopLoss, targets: c.targets }));
  };
  const decide = async (userId: string, item: InboxItem, action: ApprovalAction, idempotencyKey: string, reason: string | undefined): Promise<InboxActResult> => {
    try {
      await (action === ACTION_APPROVE ? approve : reject)(userId, { decisionId: item.decisionId, idempotencyKey, ...(reason ? { reason } : {}) });
    } catch (e) {
      if (e instanceof Error && e.name === "ApprovalError") {
        const code = String((e as Error & { code?: string }).code ?? "APPROVAL_REFUSED");
        // the decision can no longer be acted on (already decided, expired, not pending): the inbox item is closed with that reason; a revalidation failure leaves it open to read
        if (["ALREADY_ACTIONED", "NOT_PENDING", "EXPIRED", "NOT_QUALIFIED"].includes(code)) await advanceInbox(db, userId, item.id, "CANCELLED", code);
        return { ok: false, refusal: "APPROVAL_REFUSED", notificationId: item.id, approvalCode: code };
      }
      throw e;
    }
    await advanceInbox(db, userId, item.id, "ACTIONED", action === ACTION_APPROVE ? "APPROVED" : "REJECTED");
    return { ok: true, status: action === ACTION_APPROVE ? "APPROVED" : "REJECTED", notificationId: item.id, decisionId: item.decisionId };
  };
  const openItem = async (userId: string, id: string): Promise<InboxItem | InboxRefusal> => {
    const item = await getInboxItem(db, userId, id); if (!item) return "NOT_FOUND";
    if (item.status === "EXPIRED" || effectiveState(item.status, new Date(item.expiresAt), clock()) === "EXPIRED") { await advanceInbox(db, userId, id, "VIEWED"); return "EXPIRED"; }
    if (item.status === "ACTIONED" || item.status === "CANCELLED") return "ALREADY_ACTIONED";
    return item;
  };
  return {
    inbox: async (u, o) => { await expireInbox(db, u); const now = clock(); return (await listInbox(db, u, o)).map((i) => view(i, now)); },
    inboxItem: async (u, id) => { const i = await getInboxItem(db, u, id); return i ? view(i, clock()) : null; },
    inboxMark: (u, id, to) => advanceInbox(db, u, id, to),
    inboxAct: async (u, o) => {
      const item = await openItem(u, o.id); if (typeof item === "string") return { ok: false, refusal: item, notificationId: item === "NOT_FOUND" ? null : o.id };
      if (o.fingerprint !== item.fingerprint) return { ok: false, refusal: "STALE_VIEW", notificationId: item.id }; // the trader acted on a card other than the one stored: reload first
      if ((await currentFingerprint(u, item.decisionId)) !== item.fingerprint) { await advanceInbox(db, u, item.id, "CANCELLED", "VERSION_CHANGED"); return { ok: false, refusal: "VERSION_CHANGED", notificationId: item.id }; }
      return decide(u, item, o.action, `inbox:${item.id}`, o.reason);
    },
    redeemLink: async (u, o) => {
      const hash = hashLinkToken(o.token); if (!hash) return { ok: false, refusal: "MALFORMED", notificationId: null };
      const link = await getApprovalLink(db, u, hash); // another trader's link is NOT_FOUND: row-level security hides it
      const fp = link ? await currentFingerprint(u, link.decisionId) : null, refusal = checkLink(link, fp);
      if (refusal) { if (link && refusal === "VERSION_CHANGED") await consumeApprovalLink(db, u, hash, "VERSION_CHANGED"); return { ok: false, refusal, notificationId: link?.notificationId ?? null }; }
      if (!(await consumeApprovalLink(db, u, hash, o.action === ACTION_APPROVE ? "APPROVE_REQUESTED" : "REJECT_REQUESTED"))) return { ok: false, refusal: "ALREADY_USED", notificationId: link!.notificationId };
      const item = await openItem(u, link!.notificationId); if (typeof item === "string") return { ok: false, refusal: item, notificationId: link!.notificationId };
      return decide(u, item, o.action, `link:${hash.slice(0, 48)}`, o.reason);
    },
  };
}
