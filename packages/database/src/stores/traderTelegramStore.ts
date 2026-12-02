/**
 * Phase 10 step 43 (migration 0101): a trader's OWN Telegram link. The trader asks for a one-time code in their signed-in session (only its domain-separated SHA-256 is stored; valid 10 minutes,
 * used once) and sends it to the platform's bot from a private chat; the bot redeems it through the definer door, which binds that chat and that Telegram user to the trader. Everything else runs
 * in the trader's own bound transaction (row-level security). Each link, unlink and redemption has its audit row.
 */
import { createHash, randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { runWithTelegramLink, withUser } from "../withUser";

type Dbx = Pick<Db, "execute">;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string => new Date(v as string).toISOString();

export const TELEGRAM_LINK_CODE_MINUTES = 10;
/** Letters and digits a person cannot confuse (no 0/O, 1/I/L): 8 of them after "TW-", about 39 bits. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const TELEGRAM_LINK_CODE = /^TW-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/;
/** Domain-separated SHA-256 of a well-formed code (case and spaces forgiven); null for anything else, so a malformed value never reaches the database. */
export function hashTelegramLinkCode(code: unknown): string | null {
  if (typeof code !== "string") return null;
  const c = code.trim().toUpperCase().replace(/\s+/g, "");
  const n = /^TW[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/.test(c) ? `TW-${c.slice(2)}` : c;
  return TELEGRAM_LINK_CODE.test(n) ? createHash("sha256").update(`twins-telegram-link-v1:${n}`).digest("hex") : null;
}
export function newTelegramLinkCode(pick: (n: number) => number = randomInt): string {
  let s = "TW-"; for (let i = 0; i < 8; i++) s += ALPHABET[pick(ALPHABET.length)]; return s;
}

export interface TelegramLinkRow { id: string; username: string | null; linkedAt: string }
/** A new one-time code for the signed-in trader, valid 10 minutes by the DATABASE clock. At most 5 unused, unexpired codes may exist at once (a sixth is refused). */
export async function issueTelegramLinkCode(db: Pick<Db, "transaction">, userId: string): Promise<{ code: string; expiresAt: string } | "TOO_MANY"> {
  return withUser(db, userId, async (tx) => {
    const x = tx as unknown as Dbx;
    const open = Number(rowsOf(await x.execute(sql`select count(*)::int as n from trader_telegram_link_codes where user_id = ${userId}::uuid and used_at is null and expires_at > now()`))[0]?.["n"] ?? 0);
    if (open >= 5) return "TOO_MANY" as const;
    let code = "", r: Record<string, unknown> | undefined;
    for (let i = 0; i < 3 && !r; i++) { code = newTelegramLinkCode(); r = rowsOf(await x.execute(sql`insert into trader_telegram_link_codes (user_id, code_hash, expires_at) values (${userId}::uuid, ${hashTelegramLinkCode(code)}, now() + make_interval(mins => ${TELEGRAM_LINK_CODE_MINUTES})) on conflict (code_hash) do nothing returning id, expires_at`))[0]; } // a repeated code (about 1 in 2^39) is drawn again
    if (!r) throw new Error("could not draw an unused link code");
    await x.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), 'telegram_link.code_issued', 'trader_telegram_link_code', ${r["id"] as string}::uuid, 'user', ${userId}, ${JSON.stringify({ expiresAt: iso(r["expires_at"]) })}::jsonb)`);
    return { code, expiresAt: iso(r["expires_at"]) };
  });
}
/** The trader's active link, or null. The chat id is never returned to the browser. */
export async function telegramLinkOf(db: Pick<Db, "transaction">, userId: string): Promise<TelegramLinkRow | null> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await (tx as unknown as Dbx).execute(sql`select id, username, linked_at from trader_telegram_links where user_id = ${userId}::uuid and revoked_at is null`))[0];
    return r ? { id: r["id"] as string, username: (r["username"] ?? null) as string | null, linkedAt: iso(r["linked_at"]) } : null;
  });
}
/** Revokes the trader's active link (from their session: TRADER_UNLINKED; from the chat's /stop: CHAT_STOPPED). Returns false when there was none. */
export async function revokeTelegramLink(db: Pick<Db, "transaction">, userId: string, reason: "TRADER_UNLINKED" | "CHAT_STOPPED"): Promise<boolean> {
  return withUser(db, userId, async (tx) => {
    const x = tx as unknown as Dbx;
    const r = rowsOf(await x.execute(sql`update trader_telegram_links set revoked_at = now(), revoked_reason = ${reason} where user_id = ${userId}::uuid and revoked_at is null returning id`))[0];
    if (!r) return false;
    await x.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), 'telegram_link.revoked', 'trader_telegram_link', ${r["id"] as string}::uuid, 'user', ${userId}, ${JSON.stringify({ reason })}::jsonb)`);
    return true;
  });
}
/** The bot redeems a code a private chat sent (definer door). On LINKED the audit row is written in the trader's own transaction. */
export async function redeemTelegramLinkCode(db: Pick<Db, "execute" | "transaction">, o: { code: string; chatId: number; telegramUserId: number; username: string | null }): Promise<{ status: "LINKED"; userId: string; linkId: string } | { status: "INVALID" }> {
  const hash = hashTelegramLinkCode(o.code); if (!hash || !Number.isSafeInteger(o.chatId) || !Number.isSafeInteger(o.telegramUserId)) return { status: "INVALID" };
  const username = o.username !== null && /^[A-Za-z0-9_]{1,64}$/.test(o.username) ? o.username : null;
  const r = rowsOf(await db.execute(sql`select r_status, r_user, r_link from twins_telegram_link_redeem(${hash}, ${o.chatId}::bigint, ${o.telegramUserId}::bigint, ${username})`))[0];
  if (!r || r["r_status"] !== "LINKED") return { status: "INVALID" };
  const userId = r["r_user"] as string, linkId = r["r_link"] as string;
  // step 45 (0105): the bot has no session, so the audit row is written in the trader's transaction bound through the link just made (the API role cannot name a user)
  await runWithTelegramLink({ chatId: o.chatId, telegramUserId: o.telegramUserId }, () => withUser(db, userId, async (tx) => { await (tx as unknown as Dbx).execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), 'telegram_link.linked', 'trader_telegram_link', ${linkId}::uuid, 'user', ${userId}, ${JSON.stringify({ via: "one_time_code", username })}::jsonb)`); }));
  return { status: "LINKED", userId, linkId };
}
/** The trader a button press or a message belongs to: the active link of that chat, for the Telegram user who linked it (definer door). */
export async function telegramLinkForChat(db: Pick<Db, "execute">, chatId: number, telegramUserId: number): Promise<{ userId: string; linkId: string } | null> {
  if (!Number.isSafeInteger(chatId) || !Number.isSafeInteger(telegramUserId)) return null;
  const r = rowsOf(await db.execute(sql`select r_user, r_link from twins_telegram_link_for_chat(${chatId}::bigint, ${telegramUserId}::bigint)`))[0];
  return r ? { userId: r["r_user"] as string, linkId: r["r_link"] as string } : null;
}
export interface ActiveTelegramLink { userId: string; linkId: string; chatId: number; telegramUserId: number; linkedAt: Date }
/** Step 45 (0105): every active link of an active TRADER with the Telegram user who linked it, so the bot's outbound pass binds each trader through that link (runWithTelegramLink). Identifiers only. */
export async function activeTelegramLinks(db: Pick<Db, "execute">): Promise<ActiveTelegramLink[]> {
  return rowsOf(await db.execute(sql`select r_user, r_link, r_chat, r_tg_user, r_linked_at from twins_telegram_active_link_identities()`)).map((r) => ({ userId: r["r_user"] as string, linkId: r["r_link"] as string, chatId: Number(r["r_chat"]), telegramUserId: Number(r["r_tg_user"]), linkedAt: new Date(r["r_linked_at"] as string) }));
}
/** The result messages already recorded for a link (their dedupe keys), so a result is sent at most once. */
export async function telegramMessageKeys(db: Pick<Db, "transaction">, userId: string, linkId: string): Promise<Set<string>> {
  return withUser(db, userId, async (tx) => new Set(rowsOf(await (tx as unknown as Dbx).execute(sql`select dedupe_key from trader_telegram_messages where user_id = ${userId}::uuid and link_id = ${linkId}::uuid`)).map((r) => r["dedupe_key"] as string)));
}
export async function recordTelegramMessage(db: Pick<Db, "transaction">, userId: string, m: { linkId: string; kind: "POSITION_OPENED" | "POSITION_CLOSED"; dedupeKey: string; positionId: string | null; outcome: "SENT"; telegramMessageId: number } | { linkId: string; kind: "POSITION_OPENED" | "POSITION_CLOSED"; dedupeKey: string; positionId: string | null; outcome: "FAILED"; errorCode: string }): Promise<"CREATED" | "DUPLICATE"> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await (tx as unknown as Dbx).execute(sql`insert into trader_telegram_messages (user_id, link_id, kind, dedupe_key, position_id, outcome, telegram_message_id, error_code) values (${userId}::uuid, ${m.linkId}::uuid, ${m.kind}, ${m.dedupeKey}, ${m.positionId}::uuid, ${m.outcome}, ${m.outcome === "SENT" ? m.telegramMessageId : null}::bigint, ${m.outcome === "FAILED" ? m.errorCode : null}) on conflict (link_id, dedupe_key) do nothing returning id`));
    return r.length === 1 ? "CREATED" : "DUPLICATE";
  });
}

/** Step 44 (0102): the hub connection that runs the trader bot (the platform owner's enabled, authenticated telegram-signals connection), or null. Identifiers only. */
export async function traderBotSource(db: Pick<Db, "execute">): Promise<{ instanceId: string; userId: string; version: number } | null> {
  const r = rowsOf(await db.execute(sql`select r_instance, r_user, r_version from twins_trader_bot_source()`))[0];
  return r && r["r_version"] !== null ? { instanceId: r["r_instance"] as string, userId: r["r_user"] as string, version: Number(r["r_version"]) } : null;
}
/** Step 45 (0105): the ACTIVE sealed credential of THE bot connection named by twins_trader_bot_source, read through its definer door (the bot has no session). Ciphertext only; opened by the caller. */
export async function traderBotCredential(db: Pick<Db, "execute">): Promise<{ instanceId: string; userId: string; version: number; envelope: string } | null> {
  const r = rowsOf(await db.execute(sql`select r_instance, r_user, r_version, r_envelope from twins_trader_bot_credential()`))[0];
  return r && typeof r["r_envelope"] === "string" ? { instanceId: r["r_instance"] as string, userId: r["r_user"] as string, version: Number(r["r_version"]), envelope: r["r_envelope"] as string } : null;
}
