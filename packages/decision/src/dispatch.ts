import { addApprovalLink, dueInboxRetries, getInboxItem, recordInboxDelivery, recordInboxItem, type Db, type NewInboxItem } from "@twins/database";
import type { ApprovalNotification } from "./approval";
import { cardFingerprint, DEFAULT_EXTERNAL_ADAPTERS, issueLinkToken, nextRetryAt, NOTIFY_ENGINE_VERSION, planDelivery, RETRY_POLICY, type Channel, type ChannelAdapter } from "./notify";

/**
 * Turns the decision cycle's approval requests into the trader's inbox (migration 0086). Before 26 Nov 2026 they were only logged. For each request:
 *   1. the in-app item is recorded in the trader's own bound transaction, with the card and its fingerprint (version binding) and the decision's own expiry;
 *   2. each preferred external channel is attempted ONLY when its adapter is LIVE; otherwise the attempt is recorded SKIPPED_NOT_CONFIGURED (today every external adapter is NOT_CONFIGURED);
 *   3. a LIVE external channel gets a single-use link whose hash is stored with the item; the token goes to that channel once and is never stored or logged.
 * Idempotent: the dedupe key (approval-request:<decision id>) makes a repeated cycle a DUPLICATE, with no second send.
 */
export interface DispatchDeps { db: Pick<Db, "transaction">; adapters?: readonly ChannelAdapter[]; preferredChannels?: (userId: string) => readonly string[]; now?: () => Date; log?: (event: string, fields: Record<string, unknown>) => void }
export interface DispatchSummary { created: number; duplicates: number; failed: number; externalSent: number; externalSkipped: number }
export async function dispatchApprovalNotifications(d: DispatchDeps, notifications: readonly ApprovalNotification[]): Promise<DispatchSummary> {
  const adapters = d.adapters ?? DEFAULT_EXTERNAL_ADAPTERS, now = d.now ?? (() => new Date()), log = d.log ?? (() => undefined);
  const s: DispatchSummary = { created: 0, duplicates: 0, failed: 0, externalSent: 0, externalSkipped: 0 };
  for (const n of notifications) {
    try {
      const expiresAt = new Date(n.card.validUntil), at = now();
      if (!(expiresAt.getTime() > at.getTime())) { log("inbox.skipped_expired", { decisionId: n.decisionId }); continue; }
      const fingerprint = cardFingerprint(n.card), plan = planDelivery(d.preferredChannels?.(n.userId) ?? [], adapters);
      const attempts: NewInboxItem["attempts"] = [], live = plan.filter((p) => p.send);
      let link: NewInboxItem["link"] = null, token: string | null = null;
      if (live.length > 0) { const t = issueLinkToken(); token = t.token; link = { hash: t.hash, channel: live[0]!.channel as Exclude<Channel, "IN_APP">, expiresAt: new Date(Math.min(expiresAt.getTime(), at.getTime() + 7 * 86_400_000 - 60_000)) }; }
      for (const p of plan) {
        if (!p.send) { attempts.push({ channel: p.channel, outcome: p.outcomeIfSkipped ?? "SKIPPED_NOT_CONFIGURED", errorCode: p.outcomeIfSkipped === "DELIVERED" ? null : "CHANNEL_NOT_CONFIGURED" }); if (p.channel !== "IN_APP") s.externalSkipped++; continue; }
        const a = adapters.find((x) => x.channel === p.channel)!;
        const r = await a.send({ userId: n.userId, notificationId: n.dedupeKey, title: n.card.title, lines: n.card.lines, expiresAt: n.card.validUntil, ...(token && link?.channel === p.channel ? { linkToken: token } : {}) }).catch(() => ({ ok: false as const, code: "ADAPTER_ERROR", retryable: true }));
        if (r.ok) { attempts.push({ channel: p.channel, outcome: "SENT", providerRef: r.providerRef }); s.externalSent++; }
        else attempts.push({ channel: p.channel, outcome: "FAILED", errorCode: /^[A-Z][A-Z0-9_]{2,60}$/.test(r.code) ? r.code : "ADAPTER_ERROR", nextRetryAt: nextRetryAt(1, at, expiresAt, r.retryable) });
      }
      const out = await recordInboxItem(d.db, n.userId, { decisionId: n.decisionId, dedupeKey: n.dedupeKey, title: n.card.title, card: n.card as unknown as Record<string, unknown>, fingerprint, engineVersion: NOTIFY_ENGINE_VERSION, expiresAt, attempts, link });
      if (out.status === "CREATED") s.created++; else s.duplicates++;
      log("inbox.recorded", { decisionId: n.decisionId, notificationId: out.id, status: out.status, channels: attempts.map((a) => `${a.channel}:${a.outcome}`).join(",") });
    } catch (e) {
      s.failed++;
      log("inbox.record_failed", { decisionId: n.decisionId, error: e instanceof Error ? e.name : "error" });
    }
  }
  return s;
}

/**
 * RETRY AND DEAD-LETTER (migration 0088). For each FAILED external attempt whose retry time has come: the item is re-read in the trader's own bound transaction; a closed or expired item, a channel
 * whose adapter is not LIVE, or an attempt past the limit is recorded DEAD_LETTERED with its reason (never retried again); otherwise the adapter is asked once more, with a NEW single-use link,
 * and the outcome is recorded as the next attempt (SENT, or FAILED with the next back-off, or DEAD_LETTERED when no retry remains). Nothing is sent by a NOT_CONFIGURED adapter.
 */
export interface RetrySummary { examined: number; sent: number; failed: number; deadLettered: number; errors: number }
export async function retryInboxDeliveries(d: DispatchDeps & { db: Pick<Db, "transaction" | "execute">; limit?: number }): Promise<RetrySummary> {
  const adapters = d.adapters ?? DEFAULT_EXTERNAL_ADAPTERS, now = d.now ?? (() => new Date()), log = d.log ?? (() => undefined);
  const s: RetrySummary = { examined: 0, sent: 0, failed: 0, deadLettered: 0, errors: 0 };
  for (const r of await dueInboxRetries(d.db, d.limit ?? 50)) {
    s.examined++;
    const next = r.attempt + 1, at = now();
    const dead = async (code: string) => { await recordInboxDelivery(d.db, r.userId, r.notificationId, { channel: r.channel, attempt: next, outcome: "DEAD_LETTERED", errorCode: code }); s.deadLettered++; log("inbox.retry_dead_lettered", { notificationId: r.notificationId, channel: r.channel, attempt: next, code }); };
    try {
      const item = await getInboxItem(d.db, r.userId, r.notificationId);
      if (!item || !["DELIVERED", "VIEWED", "ACKNOWLEDGED"].includes(item.status) || new Date(item.expiresAt).getTime() <= at.getTime()) { await dead("NOTIFICATION_CLOSED"); continue; }
      if (next > RETRY_POLICY.maxAttempts) { await dead("RETRY_LIMIT_REACHED"); continue; }
      const a = adapters.find((x) => x.channel === r.channel);
      if (!a || a.readiness() !== "LIVE") { await dead("CHANNEL_NOT_CONFIGURED"); continue; }
      const expiresAt = new Date(item.expiresAt), t = issueLinkToken();
      await addApprovalLink(d.db, r.userId, r.notificationId, { hash: t.hash, channel: r.channel, expiresAt: new Date(Math.min(expiresAt.getTime(), at.getTime() + 7 * 86_400_000 - 60_000)) });
      const card = item.card as { title?: string; lines?: string[] };
      const res = await a.send({ userId: r.userId, notificationId: r.notificationId, title: card.title ?? item.title, lines: card.lines ?? [], expiresAt: item.expiresAt, linkToken: t.token }).catch(() => ({ ok: false as const, code: "ADAPTER_ERROR", retryable: true }));
      if (res.ok) { await recordInboxDelivery(d.db, r.userId, r.notificationId, { channel: r.channel, attempt: next, outcome: "SENT", providerRef: res.providerRef }); s.sent++; continue; }
      const code = /^[A-Z][A-Z0-9_]{2,60}$/.test(res.code) ? res.code : "ADAPTER_ERROR", retryAt = nextRetryAt(next, at, expiresAt, res.retryable);
      if (retryAt) { await recordInboxDelivery(d.db, r.userId, r.notificationId, { channel: r.channel, attempt: next, outcome: "FAILED", errorCode: code, nextRetryAt: retryAt }); s.failed++; }
      else await dead(res.retryable ? "RETRY_LIMIT_REACHED" : code);
    } catch (e) { s.errors++; log("inbox.retry_failed", { notificationId: r.notificationId, error: e instanceof Error ? e.name : "error" }); }
  }
  return s;
}
