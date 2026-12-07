import { createHash, randomBytes } from "node:crypto";
import type { ApprovalCard } from "./approval";

/**
 * APPROVAL AND NOTIFICATION ENGINE (26 Nov 2026, owner directive "Full advanced trading intelligence platform completion", section 9). Provider-independent, pure.
 *
 * Workflow: recommendation -> trader notification (IN-APP always; an external channel only when its adapter is LIVE) -> authenticated approval request -> approve/reject -> the existing
 * approval service re-checks eligibility, the validity window and risk (packages/decision/src/approval.ts + the database door) -> execution decision. Nothing here approves, sizes or orders.
 *
 *  - VERSION BINDING: an action names the fingerprint of the exact card the trader saw. If the recommendation changed since (size, stop, targets, expiry, supersession), the action is refused.
 *  - SINGLE-USE LINKS: an approval link carries a random 256-bit token; only its domain-separated SHA-256 is stored. Redeeming needs the trader's own signed-in session as well, and the database
 *    consumes the token at most once (UPDATE ... WHERE consumed_at IS NULL AND expires_at > now()). A link alone never approves anything.
 *  - CHANNELS: Telegram Bot and WhatsApp Business adapters are declared NOT_CONFIGURED until a provider credential exists and an end-to-end test passes; a NOT_CONFIGURED adapter is never asked
 *    to send, and its attempt is recorded as SKIPPED_NOT_CONFIGURED, never as sent. The in-app inbox is the fallback and is always recorded.
 */
export const NOTIFY_ENGINE_VERSION = "trader-notify-v1";
export const CHANNELS = ["IN_APP", "TELEGRAM_BOT", "WHATSAPP_BUSINESS", "EMAIL"] as const;
export type Channel = (typeof CHANNELS)[number];
export type ChannelReadiness = "LIVE" | "NOT_CONFIGURED";
export type SendResult = { ok: true; providerRef: string | null } | { ok: false; code: string; retryable: boolean };
export interface OutboundMessage { userId: string; notificationId: string; title: string; lines: string[]; expiresAt: string; /** present only for an external channel that carries an approval link */ linkToken?: string }
export interface ChannelAdapter { readonly channel: Channel; readiness(): ChannelReadiness; send(m: OutboundMessage): Promise<SendResult> }

/** An adapter with no provider behind it. It reports NOT_CONFIGURED and refuses to send: there is no code path that turns a missing provider into a delivered message. */
export function notConfiguredAdapter(channel: Exclude<Channel, "IN_APP">): ChannelAdapter {
  return { channel, readiness: () => "NOT_CONFIGURED", send: async () => ({ ok: false, code: "CHANNEL_NOT_CONFIGURED", retryable: false }) };
}
/** The adapters TWINS has today: none of the external ones is live. A provider adapter replaces one of these only after its own authentication and end-to-end test (see APPROVAL_AND_EXECUTION_SPEC.md). */
export const DEFAULT_EXTERNAL_ADAPTERS: readonly ChannelAdapter[] = [notConfiguredAdapter("TELEGRAM_BOT"), notConfiguredAdapter("WHATSAPP_BUSINESS"), notConfiguredAdapter("EMAIL")];

export type DeliveryOutcome = "DELIVERED" | "SENT" | "FAILED" | "SKIPPED_NOT_CONFIGURED";
export interface PlannedAttempt { channel: Channel; send: boolean; outcomeIfSkipped: DeliveryOutcome | null }
/**
 * Which channels to try, in order. IN_APP first and always (it is recorded in TWINS's own database, so it is DELIVERED on insert). Each preferred external channel follows; one whose adapter is
 * missing or NOT_CONFIGURED is recorded as SKIPPED_NOT_CONFIGURED without a send. Duplicates and unknown names are dropped.
 */
export function planDelivery(preferred: readonly string[], adapters: readonly ChannelAdapter[]): PlannedAttempt[] {
  const out: PlannedAttempt[] = [{ channel: "IN_APP", send: false, outcomeIfSkipped: "DELIVERED" }], seen = new Set<string>(["IN_APP"]);
  for (const c of preferred) {
    if (seen.has(c) || !(CHANNELS as readonly string[]).includes(c)) continue;
    seen.add(c);
    const a = adapters.find((x) => x.channel === c);
    out.push(a && a.readiness() === "LIVE" ? { channel: c as Channel, send: true, outcomeIfSkipped: null } : { channel: c as Channel, send: false, outcomeIfSkipped: "SKIPPED_NOT_CONFIGURED" });
  }
  return out;
}
export const RETRY_POLICY = { maxAttempts: 4, baseSeconds: 30, maxSeconds: 900 } as const;
/** When to retry a FAILED external send: exponential (30 s, 60 s, 120 s ...) capped at 15 minutes, never after the notification expires, never past the attempt limit, never for a non-retryable error. */
export function nextRetryAt(attempt: number, failedAt: Date, expiresAt: Date, retryable: boolean, policy = RETRY_POLICY): Date | null {
  if (!retryable || !Number.isInteger(attempt) || attempt < 1 || attempt >= policy.maxAttempts) return null;
  const at = new Date(failedAt.getTime() + Math.min(policy.baseSeconds * 2 ** (attempt - 1), policy.maxSeconds) * 1000);
  return at.getTime() < expiresAt.getTime() ? at : null;
}

/** The notification life cycle. Forward only; the database trigger enforces the same table (migration 0086). */
export const NOTIFICATION_STATES = ["DELIVERED", "VIEWED", "ACKNOWLEDGED", "ACTIONED", "EXPIRED", "CANCELLED"] as const;
export type NotificationState = (typeof NOTIFICATION_STATES)[number];
const NEXT: Record<NotificationState, readonly NotificationState[]> = {
  DELIVERED: ["VIEWED", "ACKNOWLEDGED", "ACTIONED", "EXPIRED", "CANCELLED"], VIEWED: ["ACKNOWLEDGED", "ACTIONED", "EXPIRED", "CANCELLED"], ACKNOWLEDGED: ["ACTIONED", "EXPIRED", "CANCELLED"], ACTIONED: [], EXPIRED: [], CANCELLED: [],
};
export const mayTransition = (from: NotificationState, to: NotificationState): boolean => NEXT[from].includes(to);
export const isOpenState = (s: NotificationState): boolean => NEXT[s].length > 0;
/** What the trader sees: an open notification past its expiry is EXPIRED even before a sweep writes it. */
export const effectiveState = (s: NotificationState, expiresAt: Date, now: Date): NotificationState => (isOpenState(s) && expiresAt.getTime() <= now.getTime() ? "EXPIRED" : s);

/** The fingerprint of the exact card a trader is shown: decision id, size, stop, targets, expiry and mode. Any change produces a different fingerprint (64 lower-case hex). */
export function cardFingerprint(c: Pick<ApprovalCard, "decisionId" | "candidateId" | "permittedSize" | "stopLoss" | "targets" | "validUntil" | "mode" | "title">): string {
  const p = c.permittedSize ? { lots: c.permittedSize.lots, quantity: c.permittedSize.quantity, maxLossAtStop: c.permittedSize.maxLossAtStop, grossExposure: c.permittedSize.grossExposure } : null;
  const canonical = JSON.stringify([NOTIFY_ENGINE_VERSION, c.decisionId, c.candidateId, c.title, c.mode, p, c.stopLoss, [...c.targets], c.validUntil]);
  return createHash("sha256").update(canonical).digest("hex");
}

const LINK = /^tl1_[A-Za-z0-9_-]{43}$/;
/** A new single-use approval-link token and the hash that is stored. The token itself is handed to the channel once and never stored. */
export function issueLinkToken(random: (n: number) => Buffer = randomBytes): { token: string; hash: string } {
  const token = `tl1_${random(32).toString("base64url")}`;
  return { token, hash: hashLinkToken(token) as string };
}
/** Domain-separated SHA-256 of a well-formed token; null for anything else (so a malformed value never reaches the database). */
export function hashLinkToken(token: unknown): string | null {
  if (typeof token !== "string" || !LINK.test(token)) return null;
  return createHash("sha256").update(`twins.approval-link.v1|${token}`).digest("hex");
}
export type LinkRefusal = "MALFORMED" | "NOT_FOUND" | "ALREADY_USED" | "EXPIRED" | "VERSION_CHANGED";
/**
 * The checks on a stored link, in order. Expiry is the DATABASE's answer (`expires_at <= now()` read with the row), the same clock the single-use UPDATE uses, so the two can never disagree;
 * that UPDATE stays the final word on ALREADY_USED and EXPIRED. This function gives the reason a refused redemption is reported with.
 */
export function checkLink(row: { consumedAt: Date | null; expired: boolean; fingerprint: string } | null, currentFingerprint: string | null): LinkRefusal | null {
  if (!row) return "NOT_FOUND";
  if (row.consumedAt) return "ALREADY_USED";
  if (row.expired) return "EXPIRED";
  if (currentFingerprint === null || currentFingerprint !== row.fingerprint) return "VERSION_CHANGED";
  return null;
}
