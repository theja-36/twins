import { createHash, randomUUID } from "node:crypto";
import { MailConfigError, type MailMessage, type MailTransport } from "./transport.js";
import { SmtpError } from "./smtp.js";
import type { MailCategory } from "./templates.js";

/**
 * RELIABLE DELIVERY (owner directive of 25 Nov 2026, "Remaining tasks", Section 5). Wraps ONE configured transport (smtp or outbox: never a second mail system) and adds:
 *   - delivery status tracking: every message gets an id and a status (SENDING, SENT, RETRYING, DEAD_LETTER, RATE_LIMITED, DUPLICATE) with its attempts and its last error (step + SMTP code);
 *   - retry with BOUNDED exponential backoff and jitter, only for transient failures (connection, timeout, TLS handshake, any 4xx reply); a permanent failure (5xx: a refused recipient,
 *     refused credentials, a refused message; or a configuration error) goes straight to the dead-letter list, because repeating it cannot succeed;
 *   - idempotency: the same message (or the same explicit key) within the window is ONE delivery, so a double click or a retried request never sends a second copy;
 *   - rate limits: one for the whole server and one per recipient (an address cannot be flooded through "Forgot password?" or repeated invitations);
 *   - a dead-letter list and counters for the administrator's status card (queue depth, failures).
 * SECRETS: a message body (a reset link, an Access Code, a verification code) is held IN MEMORY ONLY, and only while its delivery is pending; it is dropped the moment the message is sent or
 * dead-lettered, and it is never written to disk, a log, an event or the status. The status shows a MASKED recipient and never a subject or a body. A restart forgets pending retries: the
 * person asks again (a new link or code), which is the safe outcome for one-time secrets.
 * The first attempt runs inside the caller's request, so the caller still learns at once whether the message left; a transient failure then answers MailDeferredError (retrying in the background).
 */
export type DeliveryStatus = "SENDING" | "SENT" | "RETRYING" | "DEAD_LETTER" | "RATE_LIMITED" | "DUPLICATE";
export interface DeliveryRecord {
  id: string; category: MailCategory | "OTHER"; recipient: string; status: DeliveryStatus; attempts: number;
  lastError: { step: string; code: number | null; permanent: boolean } | null;
  createdAt: string; updatedAt: string; nextAttemptAt: string | null;
}
export interface DeliveryEvent { type: "mail.sent" | "mail.retry_scheduled" | "mail.dead_letter" | "mail.rate_limited" | "mail.duplicate_suppressed"; id: string; category: DeliveryRecord["category"]; attempt: number; step?: string; code?: number | null }
export interface DeliveryOptions {
  /** Attempts in all, the first included. Default 5. */
  maxAttempts?: number;
  /** First retry delay; each next one is `factor` times longer, never above `maxDelayMs`. Defaults 5 s, x3, 5 min (5 s, 15 s, 45 s, 135 s: about 3.5 minutes in all). */
  baseDelayMs?: number; factor?: number; maxDelayMs?: number;
  /** Same-message window. Default 15 minutes. */
  dedupeWindowMs?: number;
  /** Messages per minute for the whole server, and per recipient per 10 minutes. Defaults 30 and 6. */
  perMinute?: number; perRecipientPer10Min?: number;
  /** Records kept for the status card. Default 200. */
  keep?: number;
  now?: () => number;
  /** Jitter source in [0, 1). Tests pass a constant. */
  random?: () => number;
  onEvent?: (e: DeliveryEvent) => void;
}
export interface DeliverySnapshot {
  transport: MailTransport["kind"];
  counts: Record<DeliveryStatus, number>;
  queueDepth: number;
  recent: DeliveryRecord[];
  deadLetters: DeliveryRecord[];
  limits: { maxAttempts: number; perMinute: number; perRecipientPer10Min: number; retrySchedule: number[] };
}
export interface ReliableTransport extends MailTransport { status(): DeliverySnapshot; stop(): void }

export class MailDeferredError extends Error { constructor(readonly deliveryId: string) { super("mail delivery deferred: retrying in the background"); this.name = "MailDeferredError"; } }
export class MailRateLimitedError extends Error { constructor() { super("mail delivery refused: rate limit"); this.name = "MailRateLimitedError"; } }

/** Transient (worth retrying) or permanent (repeating cannot help). */
export function classify(e: unknown): { step: string; code: number | null; permanent: boolean } {
  if (e instanceof SmtpError) {
    if (e.code !== null) return { step: e.step, code: e.code, permanent: e.code >= 500 };
    const permanentSteps = new Set(["starttls_unsupported", "auth_plain_unsupported", "insecure_not_loopback", "credentials_need_tls", "reply_too_long"]);
    return { step: e.step, code: null, permanent: permanentSteps.has(e.step) };
  }
  if (e instanceof MailConfigError) return { step: "message_invalid", code: null, permanent: true };
  return { step: "transport", code: null, permanent: false }; // an I/O error (the outbox folder, a socket the SMTP client did not name): retry
}

/** "jane.doe@example.com" -> "j***@example.com": enough to recognise, not enough to collect addresses. */
export const maskRecipient = (to: string): string => { const [l = "", d = ""] = to.split("@"); return `${l.slice(0, 1)}***@${d}`; };

export function reliableTransport(inner: MailTransport, o: DeliveryOptions = {}): ReliableTransport {
  const maxAttempts = o.maxAttempts ?? 5, base = o.baseDelayMs ?? 5_000, factor = o.factor ?? 3, cap = o.maxDelayMs ?? 300_000, window = o.dedupeWindowMs ?? 15 * 60_000;
  const perMinute = o.perMinute ?? 30, perRecipient = o.perRecipientPer10Min ?? 6, keep = o.keep ?? 200, now = o.now ?? Date.now, random = o.random ?? Math.random, emit = o.onEvent ?? (() => undefined);
  const records = new Map<string, DeliveryRecord>(), pending = new Map<string, { m: MailMessage; timer: ReturnType<typeof setTimeout> | null }>();
  const keys = new Map<string, { id: string; at: number }>(), sentAt: number[] = [], perTo = new Map<string, number[]>();
  const counts: Record<DeliveryStatus, number> = { SENDING: 0, SENT: 0, RETRYING: 0, DEAD_LETTER: 0, RATE_LIMITED: 0, DUPLICATE: 0 };
  const deadLetters: DeliveryRecord[] = [];
  const schedule = Array.from({ length: Math.max(0, maxAttempts - 1) }, (_, i) => Math.min(cap, base * factor ** i));
  const iso = (t: number): string => new Date(t).toISOString();
  const keyOf = (m: MailMessage): string => createHash("sha256").update(m.idempotencyKey ? `key\0${m.idempotencyKey}` : `msg\0${m.to.toLowerCase()}\0${m.subject}\0${m.text}`).digest("hex");
  const TERMINAL = new Set<DeliveryStatus>(["SENT", "DEAD_LETTER", "RATE_LIMITED", "DUPLICATE"]); // cumulative counters; SENDING and RETRYING are counted live in status()
  const set = (r: DeliveryRecord, status: DeliveryStatus, patch: Partial<DeliveryRecord> = {}): void => { Object.assign(r, patch, { status, updatedAt: iso(now()) }); if (TERMINAL.has(status)) counts[status] += 1; };
  const remember = (r: DeliveryRecord): void => { records.set(r.id, r); while (records.size > keep) { const oldest = records.keys().next().value as string; if (pending.has(oldest)) break; records.delete(oldest); } };
  const prune = (t: number): void => {
    while (sentAt.length && (sentAt[0] as number) <= t - 60_000) sentAt.shift();
    for (const [k, v] of perTo) { const kept = v.filter((x) => x > t - 600_000); if (kept.length) perTo.set(k, kept); else perTo.delete(k); }
    for (const [k, v] of keys) if (v.at <= t - window) keys.delete(k);
  };

  async function attempt(r: DeliveryRecord): Promise<"SENT" | "RETRYING" | "DEAD_LETTER"> {
    const job = pending.get(r.id); if (!job) return r.status === "SENT" ? "SENT" : "DEAD_LETTER";
    r.attempts += 1; set(r, "SENDING", { nextAttemptAt: null });
    try {
      await inner.send(job.m);
      pending.delete(r.id); set(r, "SENT", { lastError: null }); emit({ type: "mail.sent", id: r.id, category: r.category, attempt: r.attempts });
      return "SENT";
    } catch (e) {
      const c = classify(e);
      if (c.permanent || r.attempts >= maxAttempts) {
        pending.delete(r.id); set(r, "DEAD_LETTER", { lastError: c }); deadLetters.push({ ...r }); while (deadLetters.length > 50) deadLetters.shift();
        emit({ type: "mail.dead_letter", id: r.id, category: r.category, attempt: r.attempts, step: c.step, code: c.code });
        return "DEAD_LETTER";
      }
      const delay = Math.round((schedule[r.attempts - 1] ?? cap) * (0.8 + 0.4 * random())); // +-20 % jitter, so a recovering server is not hit by every retry at once
      const at = now() + delay;
      job.timer = setTimeout(() => { job.timer = null; void attempt(r); }, delay); job.timer.unref?.();
      set(r, "RETRYING", { lastError: c, nextAttemptAt: iso(at) });
      emit({ type: "mail.retry_scheduled", id: r.id, category: r.category, attempt: r.attempts, step: c.step, code: c.code });
      return "RETRYING";
    }
  }

  return {
    kind: inner.kind,
    async send(m) {
      const t = now(); prune(t);
      const k = keyOf(m), seen = keys.get(k), prior = seen ? records.get(seen.id) : undefined;
      const r: DeliveryRecord = { id: randomUUID(), category: m.category ?? "OTHER", recipient: maskRecipient(m.to), status: "SENDING", attempts: 0, lastError: null, createdAt: iso(t), updatedAt: iso(t), nextAttemptAt: null };
      if (prior && prior.status !== "DEAD_LETTER" && prior.status !== "RATE_LIMITED") {
        // the same message is already sent or on its way: nothing more leaves. The caller is told what the first one did.
        remember(r); set(r, "DUPLICATE"); emit({ type: "mail.duplicate_suppressed", id: r.id, category: r.category, attempt: 0 });
        if (prior.status === "RETRYING" || prior.status === "SENDING") throw new MailDeferredError(prior.id);
        return;
      }
      const toKey = m.to.toLowerCase(), mine = perTo.get(toKey) ?? [];
      if (sentAt.length >= perMinute || mine.length >= perRecipient) {
        remember(r); set(r, "RATE_LIMITED"); emit({ type: "mail.rate_limited", id: r.id, category: r.category, attempt: 0 });
        throw new MailRateLimitedError();
      }
      sentAt.push(t); perTo.set(toKey, [...mine, t]); keys.set(k, { id: r.id, at: t });
      remember(r); pending.set(r.id, { m, timer: null });
      const outcome = await attempt(r);
      if (outcome === "SENT") return;
      if (outcome === "RETRYING") throw new MailDeferredError(r.id);
      throw new SmtpError(r.lastError?.step ?? "transport", r.lastError?.code ?? null);
    },
    status() {
      const all = [...records.values()];
      const live = (s: DeliveryStatus): number => all.filter((x) => x.status === s).length;
      return {
        transport: inner.kind,
        counts: { ...counts, SENDING: live("SENDING"), RETRYING: live("RETRYING") },
        queueDepth: pending.size,
        recent: all.slice(-50).reverse().map((x) => ({ ...x })),
        deadLetters: deadLetters.slice().reverse(),
        limits: { maxAttempts, perMinute, perRecipientPer10Min: perRecipient, retrySchedule: schedule },
      };
    },
    stop() { for (const j of pending.values()) if (j.timer) clearTimeout(j.timer); pending.clear(); },
  };
}

/** What any administrator may see on the observability page: the transport, the policy, counters, the queue and the latest deliveries WITHOUT a recipient (the masked address stays in
 *  the in-memory record for the owner's log-free troubleshooting, not on a shared page). */
export function mailStatusView(s: DeliverySnapshot | null, mailer: { transport: MailTransport["kind"]; accessCodeInEmail?: boolean } | null): Record<string, unknown> {
  if (!mailer) return { transport: "none", configured: false };
  if (!s) return { transport: mailer.transport, configured: true, tracked: false, accessCodeInEmail: mailer.accessCodeInEmail ?? false };
  const strip = (r: DeliveryRecord): Omit<DeliveryRecord, "recipient"> => { const { recipient: _r, ...rest } = r; return rest; };
  return { transport: s.transport, configured: true, tracked: true, accessCodeInEmail: mailer.accessCodeInEmail ?? false, counts: s.counts, queueDepth: s.queueDepth, limits: s.limits, recent: s.recent.slice(0, 20).map(strip), deadLetters: s.deadLetters.slice(0, 20).map(strip) };
}
