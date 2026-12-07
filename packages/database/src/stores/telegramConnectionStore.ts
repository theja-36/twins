import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

/** Persistence for Telegram connections (Stage 10.5, migration 0053). Owner paths run under `withUser`; the PUBLIC webhook path uses only the two definer functions (lookup by public reference, record one verified update). */
type X = Pick<Db, "execute">;
const x = (tx: unknown): X => tx as X;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
export interface TelegramConnectionRow { instanceId: string; publicRef: string; secretEnvelope: string; keyId: string; webhookState: "NOT_REGISTERED" | "REGISTERED" | "REMOVED"; registeredAt: string | null; removedAt: string | null; lastUpdateAt: string | null; lastUpdateId: number | null; accepted: number; replays: number; ignored: number; rejected: number }
const map = (r: Record<string, unknown>): TelegramConnectionRow => ({ instanceId: r["instance_id"] as string, publicRef: r["public_ref"] as string, secretEnvelope: r["secret_envelope"] as string, keyId: r["key_id"] as string, webhookState: r["webhook_state"] as TelegramConnectionRow["webhookState"], registeredAt: iso(r["registered_at"]), removedAt: iso(r["removed_at"]), lastUpdateAt: iso(r["last_update_at"]), lastUpdateId: r["last_update_id"] === null || r["last_update_id"] === undefined ? null : Number(r["last_update_id"]), accepted: Number(r["accepted_count"]), replays: Number(r["replay_count"]), ignored: Number(r["ignored_count"]), rejected: Number(r["rejected_count"]) });

export async function getTelegramConnection(db: Pick<Db, "transaction">, userId: string, instanceId: string): Promise<TelegramConnectionRow | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from telegram_connections where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid`)); return r[0] ? map(r[0]) : null; });
}
/** Creates the row (a fresh public reference) or, if one exists, replaces ONLY the sealed secret and resets the webhook state: the public reference is stable, the secret is rotated on every registration. */
export async function saveTelegramWebhookSecret(db: Pick<Db, "transaction">, userId: string, o: { instanceId: string; publicRef: string; envelope: string; keyId: string }): Promise<TelegramConnectionRow> {
  return withUser(db, userId, async (tx) => map(rowsOf(await x(tx).execute(sql`insert into telegram_connections (instance_id, user_id, public_ref, secret_envelope, key_id) values (${o.instanceId}::uuid, ${userId}::uuid, ${o.publicRef}, ${o.envelope}, ${o.keyId})
    on conflict (instance_id) do update set secret_envelope = excluded.secret_envelope, key_id = excluded.key_id, webhook_state = 'NOT_REGISTERED' returning *`))[0] as Record<string, unknown>));
}
export async function setTelegramWebhookState(db: Pick<Db, "transaction">, userId: string, instanceId: string, state: "REGISTERED" | "REMOVED"): Promise<void> {
  await withUser(db, userId, async (tx) => { await x(tx).execute(sql`update telegram_connections set webhook_state = ${state}, registered_at = case when ${state} = 'REGISTERED' then now() else registered_at end, removed_at = case when ${state} = 'REMOVED' then now() else removed_at end where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid`); });
}
export interface WebhookLookup { instanceId: string; userId: string; secretEnvelope: string; keyId: string; config: Record<string, unknown>; active: boolean }
export async function lookupTelegramWebhook(db: Pick<Db, "execute">, ref: string): Promise<WebhookLookup | null> {
  const r = rowsOf(await db.execute(sql`select * from twins_telegram_webhook_lookup(${ref})`))[0]; if (!r) return null;
  return { instanceId: r["instance_id"] as string, userId: r["user_id"] as string, secretEnvelope: r["secret_envelope"] as string, keyId: r["key_id"] as string, config: (r["config"] ?? {}) as Record<string, unknown>, active: r["active"] === true };
}
export async function recordTelegramUpdate(db: Pick<Db, "execute">, ref: string, updateId: number, outcome: "ACCEPTED" | "IGNORED" | "REJECTED"): Promise<"NEW" | "REPLAY" | "DENIED"> {
  const r = rowsOf(await db.execute(sql`select twins_telegram_webhook_record(${ref}, ${updateId}::bigint, ${outcome}) as r`))[0]; return (String(r?.["r"] ?? "DENIED")) as "NEW" | "REPLAY" | "DENIED";
}
