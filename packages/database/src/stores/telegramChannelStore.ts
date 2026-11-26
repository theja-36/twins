import { sql } from "drizzle-orm";
import type { Db } from "../client";

/**
 * Telegram channel registry and capture status (migration 0083, ADR-030). Platform-level (one authorised Telegram account per deployment): administrators manage it through the API, the
 * capture client reads it through the internal capture endpoints, the API and worker intake gates read the ACTIVE set. Only identifiers, states, counts and fixed codes are stored here:
 * never message text, a session, a phone number or a login code.
 */
type X = Pick<Db, "execute">;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());

export const TELEGRAM_CHANNEL_PURPOSES = ["SIGNAL", "NEWS"] as const;
export type TelegramChannelPurpose = (typeof TELEGRAM_CHANNEL_PURPOSES)[number];
export const TELEGRAM_CHANNEL_STATES = ["PENDING_VERIFICATION", "ACTIVE", "PAUSED", "DISCONNECTED", "ACCESS_DENIED", "REMOVED"] as const;
export type TelegramChannelState = (typeof TELEGRAM_CHANNEL_STATES)[number];
export type BackfillState = "NONE" | "REQUESTED" | "RUNNING" | "DONE" | "FAILED";
/** At most this many live (not REMOVED) channels: the capture client watches them all in one session. */
export const MAX_TELEGRAM_CHANNELS = 50;
export const CHAT_ID_RE = /^-100[0-9]{9,13}$/;
export const USERNAME_RE = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;

export interface TelegramChannelRow {
  id: string; chatId: string | null; username: string | null; title: string | null; purpose: TelegramChannelPurpose; state: TelegramChannelState; sourceClass: "UNVERIFIED";
  verifyRequestedAt: string | null; verifiedAt: string | null; verification: Record<string, unknown>;
  backfillState: BackfillState; backfillMaxMessages: number | null; backfillMaxDays: number | null; backfillRequestedAt: string | null; backfillResult: Record<string, unknown>;
  lastErrorCode: string | null; lastErrorAt: string | null; note: string | null; createdBy: string; createdAt: string; stateChangedBy: string | null; stateChangedAt: string; updatedAt: string;
}
const map = (r: Record<string, unknown>): TelegramChannelRow => ({
  id: r["id"] as string, chatId: (r["chat_id"] as string | null) ?? null, username: (r["username"] as string | null) ?? null, title: (r["title"] as string | null) ?? null,
  purpose: r["purpose"] as TelegramChannelPurpose, state: r["state"] as TelegramChannelState, sourceClass: "UNVERIFIED",
  verifyRequestedAt: iso(r["verify_requested_at"]), verifiedAt: iso(r["verified_at"]), verification: (r["verification"] ?? {}) as Record<string, unknown>,
  backfillState: r["backfill_state"] as BackfillState, backfillMaxMessages: r["backfill_max_messages"] === null ? null : Number(r["backfill_max_messages"]), backfillMaxDays: r["backfill_max_days"] === null ? null : Number(r["backfill_max_days"]),
  backfillRequestedAt: iso(r["backfill_requested_at"]), backfillResult: (r["backfill_result"] ?? {}) as Record<string, unknown>,
  lastErrorCode: (r["last_error_code"] as string | null) ?? null, lastErrorAt: iso(r["last_error_at"]), note: (r["note"] as string | null) ?? null,
  createdBy: r["created_by"] as string, createdAt: iso(r["created_at"]) as string, stateChangedBy: (r["state_changed_by"] as string | null) ?? null, stateChangedAt: iso(r["state_changed_at"]) as string, updatedAt: iso(r["updated_at"]) as string,
});

export async function listTelegramChannels(db: X, o: { includeRemoved?: boolean } = {}): Promise<TelegramChannelRow[]> {
  return rowsOf(await db.execute(o.includeRemoved ? sql`select * from telegram_channels order by created_at desc limit 500` : sql`select * from telegram_channels where state <> 'REMOVED' order by created_at desc limit 500`)).map(map);
}
export async function getTelegramChannel(db: X, id: string): Promise<TelegramChannelRow | null> {
  const r = rowsOf(await db.execute(sql`select * from telegram_channels where id = ${id}::uuid`))[0]; return r ? map(r) : null;
}
export async function countLiveTelegramChannels(db: X): Promise<number> {
  return Number(rowsOf(await db.execute(sql`select count(*)::int n from telegram_channels where state <> 'REMOVED'`))[0]?.["n"] ?? 0);
}
export type CreateChannelResult = { created: true; channel: TelegramChannelRow } | { created: false; reason: "DUPLICATE" | "LIMIT" };
/** Registers a channel (PENDING_VERIFICATION, a verification requested). A live registration of the same chat id or username is a DUPLICATE (never a second purpose). */
export async function createTelegramChannel(db: X, o: { chatId: string | null; username: string | null; purpose: TelegramChannelPurpose; note: string | null; createdBy: string }): Promise<CreateChannelResult> {
  if (o.chatId !== null && !CHAT_ID_RE.test(o.chatId)) throw new Error("bad chat id");
  if (o.username !== null && !USERNAME_RE.test(o.username)) throw new Error("bad username");
  if ((await countLiveTelegramChannels(db)) >= MAX_TELEGRAM_CHANNELS) return { created: false, reason: "LIMIT" };
  const r = rowsOf(await db.execute(sql`insert into telegram_channels (chat_id, username, purpose, note, created_by, state_changed_by, verify_requested_at)
    values (${o.chatId}, ${o.username}, ${o.purpose}, ${o.note}, ${o.createdBy}::uuid, ${o.createdBy}::uuid, now()) on conflict do nothing returning *`))[0];
  return r ? { created: true, channel: map(r) } : { created: false, reason: "DUPLICATE" };
}
const TRANSITIONS: Record<string, { from: readonly TelegramChannelState[]; to: TelegramChannelState }> = {
  pause: { from: ["ACTIVE"], to: "PAUSED" }, resume: { from: ["PAUSED"], to: "ACTIVE" },
  disconnect: { from: ["PENDING_VERIFICATION", "ACTIVE", "PAUSED", "ACCESS_DENIED"], to: "DISCONNECTED" },
  remove: { from: ["PENDING_VERIFICATION", "ACTIVE", "PAUSED", "DISCONNECTED", "ACCESS_DENIED"], to: "REMOVED" },
};
export type ChannelAction = keyof typeof TRANSITIONS;
export const CHANNEL_ACTIONS = Object.keys(TRANSITIONS) as ChannelAction[];
/** Applies an administrator's state change when it is permitted from the current state. Returns the previous and new state, or null when not permitted (nothing changes). */
export async function changeTelegramChannelState(db: X, id: string, action: ChannelAction, by: string): Promise<{ from: TelegramChannelState; channel: TelegramChannelRow } | null> {
  const t = TRANSITIONS[action]; if (!t) return null;
  const before = await getTelegramChannel(db, id); if (!before || !t.from.includes(before.state)) return null;
  const r = rowsOf(await db.execute(sql`update telegram_channels set state = ${t.to}, state_changed_by = ${by}::uuid, state_changed_at = now() where id = ${id}::uuid and state = ${before.state} returning *`))[0];
  return r ? { from: before.state, channel: map(r) } : null;
}
/** Asks the capture client to verify again (a DISCONNECTED or ACCESS_DENIED channel goes back to PENDING_VERIFICATION; an ACTIVE or PAUSED one keeps its state). */
export async function requestTelegramVerification(db: X, id: string, by: string): Promise<TelegramChannelRow | null> {
  const r = rowsOf(await db.execute(sql`update telegram_channels set verify_requested_at = now(),
      state = case when state in ('DISCONNECTED', 'ACCESS_DENIED') then 'PENDING_VERIFICATION' else state end,
      state_changed_by = case when state in ('DISCONNECTED', 'ACCESS_DENIED') then ${by}::uuid else state_changed_by end,
      state_changed_at = case when state in ('DISCONNECTED', 'ACCESS_DENIED') then now() else state_changed_at end
    where id = ${id}::uuid and state <> 'REMOVED' returning *`))[0];
  return r ? map(r) : null;
}
/** Asks for a bounded history import (only for a verified channel; one request at a time). */
export async function requestTelegramBackfill(db: X, id: string, o: { maxMessages: number; maxDays: number }): Promise<TelegramChannelRow | null> {
  if (!Number.isInteger(o.maxMessages) || o.maxMessages < 1 || o.maxMessages > 500 || !Number.isInteger(o.maxDays) || o.maxDays < 1 || o.maxDays > 30) throw new Error("bad backfill bounds");
  const r = rowsOf(await db.execute(sql`update telegram_channels set backfill_state = 'REQUESTED', backfill_max_messages = ${o.maxMessages}, backfill_max_days = ${o.maxDays}, backfill_requested_at = now(), backfill_result = '{}'::jsonb
    where id = ${id}::uuid and state in ('ACTIVE', 'PAUSED') and backfill_state not in ('REQUESTED', 'RUNNING') returning *`))[0];
  return r ? map(r) : null;
}

/** The intake gates' view: chat id -> purpose for ACTIVE channels only. */
export async function activeTelegramChannelPurposes(db: X): Promise<Map<string, TelegramChannelPurpose>> {
  const out = new Map<string, TelegramChannelPurpose>();
  for (const r of rowsOf(await db.execute(sql`select chat_id, purpose from telegram_channels where state = 'ACTIVE' and chat_id is not null`))) out.set(String(r["chat_id"]), r["purpose"] as TelegramChannelPurpose);
  return out;
}
/** Purpose of a chat id that is registered (any live state), or null. Used by the worker to keep a NEWS channel's messages out of the signal parser even after it is paused. */
export async function telegramChannelPurposeOf(db: X, chatId: string): Promise<TelegramChannelPurpose | null> {
  const r = rowsOf(await db.execute(sql`select purpose from telegram_channels where chat_id = ${chatId} and state <> 'REMOVED' limit 1`))[0];
  return r ? (r["purpose"] as TelegramChannelPurpose) : null;
}

// ---------- the capture client's side (internal endpoints) ----------
export interface CaptureTask { channelId: string; chatId: string | null; username: string | null; kind: "VERIFY" | "BACKFILL"; maxMessages?: number; maxDays?: number }
export interface CaptureTasks { watch: Array<{ chatId: string; purpose: TelegramChannelPurpose }>; tasks: CaptureTask[] }
/** What the capture client must do: watch every ACTIVE channel; verify every channel with a pending request; run requested backfills (at most 3 at a time). */
export async function captureTasks(db: X): Promise<CaptureTasks> {
  const watch = rowsOf(await db.execute(sql`select chat_id, purpose from telegram_channels where state = 'ACTIVE' and chat_id is not null order by created_at limit ${MAX_TELEGRAM_CHANNELS}`)).map((r) => ({ chatId: String(r["chat_id"]), purpose: r["purpose"] as TelegramChannelPurpose }));
  const verify = rowsOf(await db.execute(sql`select id, chat_id, username from telegram_channels where state <> 'REMOVED' and verify_requested_at is not null and (verified_at is null or verified_at < verify_requested_at) order by verify_requested_at limit 10`))
    .map((r) => ({ channelId: r["id"] as string, chatId: (r["chat_id"] as string | null) ?? null, username: (r["username"] as string | null) ?? null, kind: "VERIFY" as const }));
  const backfill = rowsOf(await db.execute(sql`select id, chat_id, username, backfill_max_messages, backfill_max_days from telegram_channels where state in ('ACTIVE', 'PAUSED') and chat_id is not null and backfill_state = 'REQUESTED' order by backfill_requested_at limit 3`))
    .map((r) => ({ channelId: r["id"] as string, chatId: (r["chat_id"] as string | null) ?? null, username: (r["username"] as string | null) ?? null, kind: "BACKFILL" as const, maxMessages: Number(r["backfill_max_messages"]), maxDays: Number(r["backfill_max_days"]) }));
  return { watch, tasks: [...verify, ...backfill] };
}
export const VERIFY_OUTCOMES = ["OK", "NOT_FOUND", "NOT_A_MEMBER", "NOT_A_CHANNEL", "PROTECTED_CONTENT", "ACCESS_DENIED", "FLOOD_WAIT", "ERROR"] as const;
export type VerifyOutcome = (typeof VERIFY_OUTCOMES)[number];
/**
 * Records a verification the capture client ran. OK: the resolved chat id and title are kept and a PENDING_VERIFICATION channel becomes ACTIVE (a PAUSED one stays PAUSED). A refusal
 * (not found, not a member, not a channel, protected content, access denied) moves it to ACCESS_DENIED with that code. FLOOD_WAIT / ERROR leave the request pending (retried later).
 * A chat id that is already registered live for ANOTHER channel is refused (DUPLICATE): one chat, one purpose.
 */
export async function recordTelegramVerification(db: X, id: string, r: { outcome: VerifyOutcome; chatId: string | null; title: string | null; detail: Record<string, string | number | boolean | null> }): Promise<{ channel: TelegramChannelRow | null; result: "RECORDED" | "DUPLICATE" | "RETRY" | "NOT_FOUND" }> {
  const cur = await getTelegramChannel(db, id); if (!cur || cur.state === "REMOVED") return { channel: null, result: "NOT_FOUND" };
  if (r.outcome === "FLOOD_WAIT" || r.outcome === "ERROR") {
    const row = rowsOf(await db.execute(sql`update telegram_channels set last_error_code = ${`VERIFY_${r.outcome}`}, last_error_at = now() where id = ${id}::uuid returning *`))[0];
    return { channel: row ? map(row) : null, result: "RETRY" };
  }
  const verification = JSON.stringify({ outcome: r.outcome, checkedAt: new Date().toISOString(), ...r.detail });
  if (r.outcome === "OK") {
    if (r.chatId === null || !CHAT_ID_RE.test(r.chatId) || (cur.chatId !== null && cur.chatId !== r.chatId)) return { channel: cur, result: "RETRY" };
    const clash = rowsOf(await db.execute(sql`select 1 from telegram_channels where chat_id = ${r.chatId} and state <> 'REMOVED' and id <> ${id}::uuid`))[0];
    if (clash) {
      const row = rowsOf(await db.execute(sql`update telegram_channels set state = 'ACCESS_DENIED', verified_at = now(), verification = ${JSON.stringify({ outcome: "DUPLICATE_CHAT", checkedAt: new Date().toISOString() })}::jsonb, last_error_code = 'DUPLICATE_CHAT', last_error_at = now() where id = ${id}::uuid returning *`))[0];
      return { channel: row ? map(row) : null, result: "DUPLICATE" };
    }
    const row = rowsOf(await db.execute(sql`update telegram_channels set chat_id = coalesce(chat_id, ${r.chatId}), title = ${r.title ? r.title.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 128) : null}, verified_at = now(), verification = ${verification}::jsonb,
        state = case when state = 'PENDING_VERIFICATION' then 'ACTIVE' else state end, state_changed_at = case when state = 'PENDING_VERIFICATION' then now() else state_changed_at end, last_error_code = null
      where id = ${id}::uuid returning *`))[0];
    return { channel: row ? map(row) : null, result: "RECORDED" };
  }
  const row = rowsOf(await db.execute(sql`update telegram_channels set state = 'ACCESS_DENIED', state_changed_at = now(), verified_at = now(), verification = ${verification}::jsonb, last_error_code = ${`VERIFY_${r.outcome}`}, last_error_at = now() where id = ${id}::uuid returning *`))[0];
  return { channel: row ? map(row) : null, result: "RECORDED" };
}
export async function recordTelegramBackfill(db: X, id: string, r: { state: "RUNNING" | "DONE" | "FAILED"; detail: Record<string, string | number | boolean | null> }): Promise<TelegramChannelRow | null> {
  const row = rowsOf(await db.execute(sql`update telegram_channels set backfill_state = ${r.state}, backfill_result = ${JSON.stringify({ ...r.detail, at: new Date().toISOString() })}::jsonb,
      last_error_code = case when ${r.state} = 'FAILED' then 'BACKFILL_FAILED' else last_error_code end, last_error_at = case when ${r.state} = 'FAILED' then now() else last_error_at end
    where id = ${id}::uuid and backfill_state in ('REQUESTED', 'RUNNING') returning *`))[0];
  return row ? map(row) : null;
}
export const CAPTURE_AUTH_STATES = ["NOT_CONNECTED", "WAITING_FOR_LOGIN", "READY", "LOGGED_OUT", "FLOOD_WAIT", "ERROR"] as const;
export type CaptureAuthState = (typeof CAPTURE_AUTH_STATES)[number];
export interface CaptureStateRow { authorizationState: CaptureAuthState; floodWaitUntil: string | null; lastErrorCode: string | null; clientVersion: string | null; channelsWatched: number; lastSeenAt: string | null; updatedAt: string }
export async function getCaptureState(db: X): Promise<CaptureStateRow> {
  const r = rowsOf(await db.execute(sql`select * from telegram_capture_state where id = 1`))[0] ?? {};
  return { authorizationState: (r["authorization_state"] as CaptureAuthState) ?? "NOT_CONNECTED", floodWaitUntil: iso(r["flood_wait_until"]), lastErrorCode: (r["last_error_code"] as string | null) ?? null, clientVersion: (r["client_version"] as string | null) ?? null,
    channelsWatched: Number(r["channels_watched"] ?? 0), lastSeenAt: iso(r["last_seen_at"]), updatedAt: iso(r["updated_at"]) ?? new Date(0).toISOString() };
}
export async function recordCaptureState(db: X, s: { authorizationState: CaptureAuthState; floodWaitUntil: Date | null; lastErrorCode: string | null; clientVersion: string | null; channelsWatched: number }): Promise<void> {
  await db.execute(sql`update telegram_capture_state set authorization_state = ${s.authorizationState}, flood_wait_until = ${s.floodWaitUntil ? s.floodWaitUntil.toISOString() : null}::timestamptz, last_error_code = ${s.lastErrorCode},
    client_version = ${s.clientVersion}, channels_watched = ${Math.max(0, Math.min(500, Math.trunc(s.channelsWatched)))}, last_seen_at = now(), updated_at = now() where id = 1`);
}

/** Per-channel ingestion figures from the existing ledgers (real counts; nothing estimated). */
export interface ChannelStats { messages: number; lastMessageAt: string | null; edits: number; deletions: number; claims: number; claimsParsed: number; claimsRejected: number; candidates: number; newsEvidence: number; newsAnnotated: number; lastNewsAt: string | null }
export async function telegramChannelStats(db: X, chatIds: readonly string[]): Promise<Map<string, ChannelStats>> {
  const out = new Map<string, ChannelStats>(); if (chatIds.length === 0) return out;
  const ids = `{${chatIds.filter((c) => CHAT_ID_RE.test(c)).join(",")}}`;
  const msg = rowsOf(await db.execute(sql`select s.chat_id, count(m.id)::int messages, max(m.message_timestamp) last_at, count(m.id) filter (where m.edit_date is not null)::int edits
    from telegram_sources s left join telegram_messages m on m.telegram_source_id = s.id where s.chat_id = any(${ids}::text[]) group by s.chat_id`));
  const del = rowsOf(await db.execute(sql`select s.chat_id, count(e.id)::int deletions from telegram_sources s join telegram_message_events e on e.telegram_source_id = s.id where s.chat_id = any(${ids}::text[]) and e.event_type = 'deleted_observed' group by s.chat_id`)).reduce((m, r) => m.set(String(r["chat_id"]), Number(r["deletions"])), new Map<string, number>());
  const claims = rowsOf(await db.execute(sql`select s.chat_id, count(c.id)::int claims, count(c.id) filter (where c.result_kind = 'claim')::int parsed, count(c.id) filter (where c.result_kind <> 'claim')::int rejected
    from telegram_sources s join telegram_messages m on m.telegram_source_id = s.id join options_claims c on c.telegram_message_id = m.id where s.chat_id = any(${ids}::text[]) group by s.chat_id`)).reduce((m, r) => m.set(String(r["chat_id"]), r), new Map<string, Record<string, unknown>>());
  const cands = rowsOf(await db.execute(sql`select s.chat_id, count(distinct k.candidate_id)::int n from telegram_sources s join telegram_messages m on m.telegram_source_id = s.id join options_claims c on c.telegram_message_id = m.id join telegram_claim_candidacy k on k.claim_id = c.id and k.outcome = 'CREATED' where s.chat_id = any(${ids}::text[]) group by s.chat_id`)).reduce((m, r) => m.set(String(r["chat_id"]), Number(r["n"])), new Map<string, number>());
  const news = rowsOf(await db.execute(sql`select substr(s.name, 10) chat_id, count(e.id)::int n, count(e.id) filter (where e.news_event_id is not null)::int annotated, max(e.source_timestamp) last_at
    from news_sources s join news_evidence e on e.news_source_id = s.id where s.name = any(${`{${chatIds.filter((c) => CHAT_ID_RE.test(c)).map((c) => `telegram:${c}`).join(",")}}`}::text[]) group by s.name`)).reduce((m, r) => m.set(String(r["chat_id"]), r), new Map<string, Record<string, unknown>>());
  for (const c of chatIds) {
    const m = msg.find((r) => String(r["chat_id"]) === c), cl = claims.get(c), nw = news.get(c);
    out.set(c, { messages: Number(m?.["messages"] ?? 0), lastMessageAt: iso(m?.["last_at"]), edits: Number(m?.["edits"] ?? 0), deletions: del.get(c) ?? 0, claims: Number(cl?.["claims"] ?? 0), claimsParsed: Number(cl?.["parsed"] ?? 0),
      claimsRejected: Number(cl?.["rejected"] ?? 0), candidates: cands.get(c) ?? 0, newsEvidence: Number(nw?.["n"] ?? 0), newsAnnotated: Number(nw?.["annotated"] ?? 0), lastNewsAt: iso(nw?.["last_at"]) });
  }
  return out;
}
/** Name of the news source a Telegram NEWS channel writes evidence under (one per chat id). */
export const telegramNewsSourceName = (chatId: string): string => `telegram:${chatId}`;
