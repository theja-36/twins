import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

/**
 * The trader's APPROVAL INBOX (migration 0086, owner directive of 26 Nov 2026 sections 6 and 9). Every function runs inside one transaction bound to the trader (withUser): in an API request the trader's own
 * session binds it; in the worker the system role does. Row-level security keeps each trader to their own rows; the database trigger keeps the life cycle forward-only and the card immutable.
 */
type X = Pick<Db, "execute">;
const x = (tx: unknown): X => tx as X;
type Rows = { rows: Array<Record<string, unknown>> };
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());

export type InboxState = "DELIVERED" | "VIEWED" | "ACKNOWLEDGED" | "ACTIONED" | "EXPIRED" | "CANCELLED";
export type InboxChannel = "IN_APP" | "TELEGRAM_BOT" | "WHATSAPP_BUSINESS" | "EMAIL";
export interface InboxDelivery { channel: InboxChannel; attempt: number; outcome: "DELIVERED" | "SENT" | "FAILED" | "SKIPPED_NOT_CONFIGURED" | "DEAD_LETTERED"; errorCode: string | null; nextRetryAt: string | null; at: string }
export interface InboxItem {
  id: string; kind: "APPROVAL_REQUEST"; decisionId: string; title: string; card: Record<string, unknown>; fingerprint: string; engineVersion: string; status: InboxState; outcome: string | null;
  expiresAt: string; createdAt: string; viewedAt: string | null; acknowledgedAt: string | null; closedAt: string | null; deliveries: InboxDelivery[];
}
const COLS = sql`n.id, n.decision_id, n.title, n.card, n.fingerprint, n.engine_version, n.status, n.outcome, n.expires_at, n.created_at, n.viewed_at, n.acknowledged_at, n.closed_at,
  coalesce((select jsonb_agg(jsonb_build_object('channel', d.channel, 'attempt', d.attempt, 'outcome', d.outcome, 'errorCode', d.error_code, 'nextRetryAt', d.next_retry_at, 'at', d.at) order by d.at, d.channel, d.attempt) from trader_notification_deliveries d where d.notification_id = n.id), '[]'::jsonb) as deliveries`;
const fromRow = (r: Record<string, unknown>): InboxItem => ({
  id: r["id"] as string, kind: "APPROVAL_REQUEST", decisionId: r["decision_id"] as string, title: r["title"] as string, card: r["card"] as Record<string, unknown>, fingerprint: r["fingerprint"] as string, engineVersion: r["engine_version"] as string,
  status: r["status"] as InboxState, outcome: (r["outcome"] ?? null) as string | null, expiresAt: iso(r["expires_at"]) as string, createdAt: iso(r["created_at"]) as string, viewedAt: iso(r["viewed_at"]), acknowledgedAt: iso(r["acknowledged_at"]), closedAt: iso(r["closed_at"]),
  deliveries: ((r["deliveries"] ?? []) as Array<Record<string, unknown>>).map((d) => ({ channel: d["channel"] as InboxChannel, attempt: Number(d["attempt"]), outcome: d["outcome"] as InboxDelivery["outcome"], errorCode: (d["errorCode"] ?? null) as string | null, nextRetryAt: iso(d["nextRetryAt"]), at: iso(d["at"]) as string })),
});

export interface NewInboxItem {
  decisionId: string; dedupeKey: string; title: string; card: Record<string, unknown>; fingerprint: string; engineVersion: string; expiresAt: Date;
  attempts: Array<{ channel: InboxChannel; outcome: InboxDelivery["outcome"]; errorCode?: string | null; providerRef?: string | null; nextRetryAt?: Date | null }>;
  link?: { hash: string; channel: Exclude<InboxChannel, "IN_APP">; expiresAt: Date } | null;
}
/** Records one approval request in the trader's inbox with its delivery attempts (and, for an external channel, the hash of its single-use link). Idempotent on (trader, dedupe key). */
export async function recordInboxItem(db: Pick<Db, "transaction">, userId: string, n: NewInboxItem): Promise<{ status: "CREATED" | "DUPLICATE"; id: string }> {
  return withUser(db, userId, async (tx) => {
    const ins = (await x(tx).execute(sql`insert into trader_notifications (user_id, kind, decision_id, dedupe_key, title, card, fingerprint, engine_version, expires_at)
      values (${userId}::uuid, 'APPROVAL_REQUEST', ${n.decisionId}::uuid, ${n.dedupeKey}, ${n.title}, ${JSON.stringify(n.card)}::jsonb, ${n.fingerprint}, ${n.engineVersion}, ${n.expiresAt.toISOString()}::timestamptz)
      on conflict (user_id, dedupe_key) do nothing returning id`)) as unknown as Rows;
    if (!ins.rows[0]) {
      const cur = (await x(tx).execute(sql`select id from trader_notifications where user_id = ${userId}::uuid and dedupe_key = ${n.dedupeKey}`)) as unknown as Rows;
      return { status: "DUPLICATE" as const, id: cur.rows[0]!["id"] as string };
    }
    const id = ins.rows[0]["id"] as string;
    const attempt = new Map<string, number>();
    for (const a of n.attempts) {
      const k = (attempt.get(a.channel) ?? 0) + 1; attempt.set(a.channel, k);
      await x(tx).execute(sql`insert into trader_notification_deliveries (notification_id, user_id, channel, attempt, outcome, error_code, provider_ref, next_retry_at)
        values (${id}::uuid, ${userId}::uuid, ${a.channel}, ${k}, ${a.outcome}, ${a.errorCode ?? null}, ${a.providerRef ?? null}, ${a.nextRetryAt ? a.nextRetryAt.toISOString() : null}::timestamptz)`);
    }
    if (n.link) await x(tx).execute(sql`insert into approval_link_tokens (token_hash, notification_id, user_id, channel, fingerprint, expires_at) values (${n.link.hash}, ${id}::uuid, ${userId}::uuid, ${n.link.channel}, ${n.fingerprint}, ${n.link.expiresAt.toISOString()}::timestamptz)`);
    return { status: "CREATED" as const, id };
  });
}
/** Appends one further delivery attempt (a retry by the dispatcher). */
export async function recordInboxDelivery(db: Pick<Db, "transaction">, userId: string, notificationId: string, a: NewInboxItem["attempts"][number] & { attempt: number }): Promise<boolean> {
  return withUser(db, userId, async (tx) => {
    const r = (await x(tx).execute(sql`insert into trader_notification_deliveries (notification_id, user_id, channel, attempt, outcome, error_code, provider_ref, next_retry_at)
      select n.id, ${userId}::uuid, ${a.channel}, ${a.attempt}, ${a.outcome}, ${a.errorCode ?? null}, ${a.providerRef ?? null}, ${a.nextRetryAt ? a.nextRetryAt.toISOString() : null}::timestamptz from trader_notifications n where n.id = ${notificationId}::uuid and n.user_id = ${userId}::uuid
      on conflict (notification_id, channel, attempt) do nothing returning id`)) as unknown as Rows;
    return r.rows.length > 0;
  });
}
/** Open items past their expiry become EXPIRED (forward-only; idempotent). Returns how many changed. */
export async function expireInbox(db: Pick<Db, "transaction">, userId: string): Promise<number> {
  return withUser(db, userId, async (tx) => {
    const r = (await x(tx).execute(sql`update trader_notifications set status = 'EXPIRED', outcome = 'EXPIRED', closed_at = now() where user_id = ${userId}::uuid and status in ('DELIVERED', 'VIEWED', 'ACKNOWLEDGED') and expires_at <= now() returning id`)) as unknown as Rows;
    return r.rows.length;
  });
}
export async function listInbox(db: Pick<Db, "transaction">, userId: string, o: { limit: number; open?: boolean }): Promise<InboxItem[]> {
  return withUser(db, userId, async (tx) => {
    const open = o.open ? sql`and n.status in ('DELIVERED', 'VIEWED', 'ACKNOWLEDGED') and n.expires_at > now()` : sql``;
    const r = (await x(tx).execute(sql`select ${COLS} from trader_notifications n where n.user_id = ${userId}::uuid ${open} order by n.created_at desc, n.id limit ${Math.min(Math.max(o.limit, 1), 100)}`)) as unknown as Rows;
    return r.rows.map(fromRow);
  });
}
export async function getInboxItem(db: Pick<Db, "transaction">, userId: string, id: string): Promise<InboxItem | null> {
  return withUser(db, userId, async (tx) => { const r = (await x(tx).execute(sql`select ${COLS} from trader_notifications n where n.user_id = ${userId}::uuid and n.id = ${id}::uuid`)) as unknown as Rows; return r.rows[0] ? fromRow(r.rows[0]) : null; });
}
export type AdvanceResult = "UPDATED" | "UNCHANGED" | "NOT_FOUND" | "NOT_ALLOWED" | "EXPIRED";
/**
 * Moves one of the trader's own items forward: VIEWED and ACKNOWLEDGED stamp their time once (repeating one is UNCHANGED, never an error); ACTIONED and CANCELLED close it with an outcome code.
 * Nothing moves an item backwards, and an expired item can only be read.
 */
export async function advanceInbox(db: Pick<Db, "transaction">, userId: string, id: string, to: "VIEWED" | "ACKNOWLEDGED" | "ACTIONED" | "CANCELLED", outcome: string | null = null): Promise<AdvanceResult> {
  return withUser(db, userId, async (tx) => {
    const cur = (await x(tx).execute(sql`select status, expires_at <= now() as past from trader_notifications where id = ${id}::uuid and user_id = ${userId}::uuid for update`)) as unknown as Rows;
    const row = cur.rows[0]; if (!row) return "NOT_FOUND" as const;
    const st = row["status"] as InboxState, past = row["past"] === true;
    const rank: Record<InboxState, number> = { DELIVERED: 0, VIEWED: 1, ACKNOWLEDGED: 2, ACTIONED: 3, EXPIRED: 3, CANCELLED: 3 };
    if (st === "ACTIONED" || st === "EXPIRED" || st === "CANCELLED") return (st === "EXPIRED" ? "EXPIRED" : to === st ? "UNCHANGED" : "NOT_ALLOWED") as AdvanceResult;
    if (past) { await x(tx).execute(sql`update trader_notifications set status = 'EXPIRED', outcome = 'EXPIRED', closed_at = now() where id = ${id}::uuid`); return "EXPIRED" as const; }
    if (rank[to] <= rank[st]) return "UNCHANGED" as const;
    if (to === "VIEWED") await x(tx).execute(sql`update trader_notifications set status = 'VIEWED', viewed_at = now() where id = ${id}::uuid`);
    else if (to === "ACKNOWLEDGED") await x(tx).execute(sql`update trader_notifications set status = 'ACKNOWLEDGED', viewed_at = coalesce(viewed_at, now()), acknowledged_at = now() where id = ${id}::uuid`);
    else await x(tx).execute(sql`update trader_notifications set status = ${to}, outcome = ${outcome ?? to}, viewed_at = coalesce(viewed_at, now()), closed_at = now() where id = ${id}::uuid`);
    return "UPDATED" as const;
  });
}
export interface StoredLink { notificationId: string; decisionId: string; channel: string; fingerprint: string; expiresAt: Date; /** by the database clock */ expired: boolean; consumedAt: Date | null; consumedOutcome: string | null }
export async function getApprovalLink(db: Pick<Db, "transaction">, userId: string, hash: string): Promise<StoredLink | null> {
  return withUser(db, userId, async (tx) => {
    const r = (await x(tx).execute(sql`select t.notification_id, n.decision_id, t.channel, t.fingerprint, t.expires_at, t.expires_at <= now() as expired, t.consumed_at, t.consumed_outcome from approval_link_tokens t join trader_notifications n on n.id = t.notification_id where t.token_hash = ${hash} and t.user_id = ${userId}::uuid`)) as unknown as Rows;
    const q = r.rows[0]; if (!q) return null;
    return { notificationId: q["notification_id"] as string, decisionId: q["decision_id"] as string, channel: q["channel"] as string, fingerprint: q["fingerprint"] as string, expiresAt: new Date(q["expires_at"] as string), expired: q["expired"] === true, consumedAt: q["consumed_at"] ? new Date(q["consumed_at"] as string) : null, consumedOutcome: (q["consumed_outcome"] ?? null) as string | null };
  });
}
/** The single use: true only for the ONE caller whose update found the link unused and unexpired. Concurrent or repeated redemptions get false. */
export async function consumeApprovalLink(db: Pick<Db, "transaction">, userId: string, hash: string, outcome: string): Promise<boolean> {
  return withUser(db, userId, async (tx) => {
    const r = (await x(tx).execute(sql`update approval_link_tokens set consumed_at = now(), consumed_outcome = ${outcome} where token_hash = ${hash} and user_id = ${userId}::uuid and consumed_at is null and expires_at > now() returning token_hash`)) as unknown as Rows;
    return r.rows.length === 1;
  });
}
/** A fresh single-use link for a retried external send (the original token is never stored, so a retry cannot resend it). Bound to the item's own fingerprint; owner-only. */
export async function addApprovalLink(db: Pick<Db, "transaction">, userId: string, notificationId: string, l: { hash: string; channel: Exclude<InboxChannel, "IN_APP">; expiresAt: Date }): Promise<boolean> {
  return withUser(db, userId, async (tx) => {
    const r = (await x(tx).execute(sql`insert into approval_link_tokens (token_hash, notification_id, user_id, channel, fingerprint, expires_at) select ${l.hash}, n.id, n.user_id, ${l.channel}, n.fingerprint, ${l.expiresAt.toISOString()}::timestamptz from trader_notifications n where n.id = ${notificationId}::uuid and n.user_id = ${userId}::uuid returning token_hash`)) as unknown as Rows;
    return r.rows.length === 1;
  });
}
