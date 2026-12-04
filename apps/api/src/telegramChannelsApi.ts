import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { sql } from "drizzle-orm";
import { authorize, ownerScope, PlatformError, requireIntelligenceOperator, toErrorBody, type Permission } from "@twins/types";
import type { AuthService } from "@twins/auth";
import {
  CHANNEL_ACTIONS, CHAT_ID_RE, MAX_TELEGRAM_CHANNELS, USERNAME_RE, changeTelegramChannelState, createTelegramChannel, getCaptureState, getTelegramChannel, listTelegramChannels, requestTelegramBackfill,
  requestTelegramVerification, sourceMonitoring, telegramChannelStats, type ChannelAction, type TelegramChannelPurpose, type TelegramChannelRow,
} from "@twins/database";
import { bearerSessionToken } from "./authApi.js";
import { body, query, uuid } from "./userApi.js";

/**
 * ADR-030: Telegram channels in the Integration Hub (Telegram Signals and Telegram News) and the shared source monitoring. ADMINISTRATORS only (D25, `requireIntelligenceOperator`; anyone else
 * gets NOT_FOUND); reads `integrations:read`, writes `integrations:configure`; every change is audited (hash-chained). The API never talks to Telegram: it records what an administrator asked
 * (register, verify, pause, resume, disconnect, remove, backfill) and the capture client carries it out through the internal capture endpoints. A channel is SIGNAL or NEWS for life.
 */
type Db = Parameters<typeof listTelegramChannels>[0] & Parameters<typeof sourceMonitoring>[0];
const CAPTURE_STALE_MS = 3 * 60_000;
const NOTE = /^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]{0,500}$/;
export const TELEGRAM_PURPOSES: readonly TelegramChannelPurpose[] = ["SIGNAL", "NEWS"];

/** "-100…" chat id, "@name", or a t.me link -> chat id or username. Anything else is refused: TWINS never guesses a channel. */
export function parseChannelRef(raw: unknown): { chatId: string | null; username: string | null } | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim();
  if (CHAT_ID_RE.test(v)) return { chatId: v, username: null };
  const m = /^(?:@|(?:https:\/\/)?t\.me\/)([A-Za-z][A-Za-z0-9_]{3,31})\/?$/.exec(v);
  if (m && USERNAME_RE.test(m[1] as string)) return { chatId: null, username: m[1] as string };
  return null;
}
export function captureStatus(c: { authorizationState: string; lastSeenAt: string | null; floodWaitUntil: string | null }, now: number): "NOT_CONNECTED" | "WAITING_FOR_LOGIN" | "CONNECTED" | "FLOOD_WAIT" | "LOGGED_OUT" | "ERROR" | "STALE" {
  if (c.lastSeenAt === null) return "NOT_CONNECTED";
  // a client that stopped on purpose (not signed in, signed out, a fatal error) or waits out a flood wait stays quiet by design: its last report is the truth, not "stale"
  if (c.authorizationState === "WAITING_FOR_LOGIN" || c.authorizationState === "LOGGED_OUT" || c.authorizationState === "ERROR") return c.authorizationState;
  if (c.authorizationState === "FLOOD_WAIT" && c.floodWaitUntil && Date.parse(c.floodWaitUntil) > now) return "FLOOD_WAIT";
  if (now - Date.parse(c.lastSeenAt) > CAPTURE_STALE_MS) return "STALE";
  if (c.authorizationState === "READY") return "CONNECTED";
  if (c.authorizationState === "FLOOD_WAIT") return c.floodWaitUntil && Date.parse(c.floodWaitUntil) > now ? "FLOOD_WAIT" : "CONNECTED";
  return c.authorizationState as "WAITING_FOR_LOGIN" | "LOGGED_OUT" | "ERROR" | "NOT_CONNECTED";
}
/**
 * TG-02b (Phase C): the capture client names a failed history import with one of these fixed codes (services/telegram-capture/twins_capture/control.py
 * BACKFILL_ERROR_CODES; INGEST_HTTP_<status> when the internal API refused a batch). "ERROR" is the code older capture clients sent: kept so a stored row still reads.
 */
export const BACKFILL_ERROR_EXPLANATIONS: Readonly<Record<string, string>> = {
  FLOOD_WAIT: "Telegram asked the account to wait; the import stopped and was not retried.",
  TELEGRAM_TIMEOUT: "Telegram did not answer in time.",
  CONNECTION_STALE: "The capture client's connection to Telegram had gone stale.",
  AUTH_FAILED: "The capture account is not signed in (or its session ended).",
  CHAT_NOT_FOUND: "Telegram does not know this channel for the capture account.",
  NOT_A_CHANNEL: "The chat is not a channel or a group (supergroup). Older basic groups are not supported; Telegram upgrades a group to a supergroup when it grows or gets public settings.",
  NOT_A_MEMBER: "The capture account is not a member of the channel.",
  PROTECTED_CONTENT: "The channel's owner forbids saving its content; TWINS does not collect it.",
  CHAT_NOT_APPROVED: "The capture client refused to read a chat that is not on its approved list.",
  REQUEST_NOT_ALLOWED: "The capture client refused a history request outside its hard limits.",
  WINDOW_OUT_OF_BOUNDS: "The requested window exceeds the hard bounds (500 messages, 30 days).",
  TELEGRAM_BAD_REQUEST: "Telegram rejected the history request as malformed (400).",
  TELEGRAM_ACCESS_DENIED: "Telegram refused access to the channel's history (403).",
  TELEGRAM_ERROR: "Telegram returned another error; the capture log has its identifier.",
  INGEST_UNREACHABLE: "The capture client could not reach the TWINS internal ingest endpoint.",
  CAPTURE_ERROR: "The capture client stopped on an internal check; the capture log has the reason.",
  UNEXPECTED_ERROR: "The capture client hit an unexpected error and stopped the import.",
  ERROR: "An older capture client reported an unspecified error (before specific codes existed).",
};
export function backfillErrorOf(result: Record<string, unknown>): { code: string; explanation: string } | null {
  const code = result["code"];
  if (typeof code !== "string" || !/^[A-Z0-9_]{2,60}$/.test(code)) return null;
  const http = /^INGEST_HTTP_(\d{3})$/.exec(code);
  return { code, explanation: BACKFILL_ERROR_EXPLANATIONS[code] ?? (http ? `The TWINS internal ingest endpoint refused a batch (HTTP ${http[1]}).` : "Unrecognised code; see the capture log.") };
}
const view = (c: TelegramChannelRow, stats: ReturnType<typeof emptyStats>) => ({
  id: c.id, chatId: c.chatId, username: c.username, title: c.title, purpose: c.purpose, state: c.state, sourceClass: c.sourceClass, verifiedAt: c.verifiedAt, verifyPending: c.verifyRequestedAt !== null && (c.verifiedAt === null || c.verifiedAt < c.verifyRequestedAt),
  verification: c.verification, backfill: { state: c.backfillState, maxMessages: c.backfillMaxMessages, maxDays: c.backfillMaxDays, requestedAt: c.backfillRequestedAt, result: c.backfillResult, error: c.backfillState === "FAILED" ? backfillErrorOf(c.backfillResult) : null },
  lastErrorCode: c.lastErrorCode, lastErrorAt: c.lastErrorAt, note: c.note, createdAt: c.createdAt, stateChangedAt: c.stateChangedAt, stats,
});
const emptyStats = () => ({ messages: 0, lastMessageAt: null as string | null, edits: 0, deletions: 0, claims: 0, claimsParsed: 0, claimsRejected: 0, candidates: 0, newsEvidence: 0, newsAnnotated: 0, lastNewsAt: null as string | null });

/** ADR-030: what the routes need. The default (`createTelegramChannelService`) reads and writes the registry and the ledgers; the contract harness passes fixed shapes. */
export interface TelegramChannelService {
  list(): Promise<unknown>; detail(id: string): Promise<unknown>; add(userId: string, b: Record<string, unknown>): Promise<unknown>; verify(userId: string, id: string): Promise<unknown>;
  state(userId: string, id: string, b: Record<string, unknown>): Promise<unknown>; backfill(userId: string, id: string, b: Record<string, unknown>): Promise<unknown>; monitoring(userId: string): Promise<unknown>;
}
export function createTelegramChannelService(db: Db, now: () => Date = () => new Date()): TelegramChannelService {
  const audit = (userId: string, event: string, channelId: string, meta: Record<string, string | number | boolean | null>): Promise<unknown> =>
    db.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), ${event}, 'telegram_channel', ${channelId}::uuid, 'user', ${userId}, ${JSON.stringify(meta)}::jsonb)`);
  const channel = async (id: string): Promise<TelegramChannelRow> => { const c = await getTelegramChannel(db, id); if (!c) throw new PlatformError("NOT_FOUND", "not found"); return c; };
  const note = (v: unknown, required = 0): string | null => {
    if (v === undefined || v === null || v === "") { if (required > 0) throw new PlatformError("VALIDATION", `say why (at least ${required} characters)`); return null; }
    if (typeof v !== "string" || !NOTE.test(v)) throw new PlatformError("VALIDATION", "the note must be plain text of at most 500 characters");
    if (v.trim().length < required) throw new PlatformError("VALIDATION", `say why (at least ${required} characters)`);
    return v.trim();
  };
  return {
    async list() {
      const list = await listTelegramChannels(db), stats = await telegramChannelStats(db, list.map((c) => c.chatId).filter((c): c is string => c !== null)), cap = await getCaptureState(db);
      return { channels: list.map((c) => view(c, (c.chatId ? stats.get(c.chatId) : undefined) ?? emptyStats())), capture: { ...cap, status: captureStatus(cap, now().getTime()) }, limits: { maxChannels: MAX_TELEGRAM_CHANNELS, live: list.length } };
    },
    async detail(id) {
      const c = await channel(id), stats = c.chatId ? (await telegramChannelStats(db, [c.chatId])).get(c.chatId) ?? emptyStats() : emptyStats();
      const rows = (await db.execute(sql`select event_type, actor_type, created_at, metadata from audit_events where entity_type = 'telegram_channel' and entity_id = ${c.id}::uuid order by created_at desc limit 50`)) as unknown as { rows?: Array<Record<string, unknown>> };
      const history = (rows.rows ?? []).map((r) => ({ event: String(r["event_type"]), by: r["actor_type"] === "user" ? "administrator" : "capture client", at: new Date(r["created_at"] as string).toISOString(), detail: (r["metadata"] ?? {}) as Record<string, unknown> }));
      return { channel: view(c, stats), history };
    },
    async add(u, b) {
      const ref = parseChannelRef(b["channel"]); if (!ref) throw new PlatformError("VALIDATION", "give the channel as its -100… id, @username or t.me link", ["bad_channel"]);
      const purpose = b["purpose"]; if (purpose !== "SIGNAL" && purpose !== "NEWS") throw new PlatformError("VALIDATION", "purpose must be SIGNAL or NEWS", ["bad_purpose"]);
      const r = await createTelegramChannel(db, { ...ref, purpose, note: note(b["note"]), createdBy: u });
      if (!r.created) throw new PlatformError("CONFLICT", r.reason === "LIMIT" ? `at most ${MAX_TELEGRAM_CHANNELS} channels` : "this channel is already registered (a channel is either a signal channel or a news channel)", [r.reason === "LIMIT" ? "limit" : "duplicate"]);
      await audit(u, "TELEGRAM_CHANNEL_ADDED", r.channel.id, { purpose, byUsername: ref.username !== null });
      return { channel: view(r.channel, emptyStats()) };
    },
    async verify(u, id) {
      const c = await requestTelegramVerification(db, id, u); if (!c) throw new PlatformError("NOT_FOUND", "not found");
      await audit(u, "TELEGRAM_CHANNEL_VERIFY_REQUESTED", c.id, { state: c.state });
      return { channel: view(c, emptyStats()) };
    },
    async state(u, id, b) {
      const action = b["action"]; if (typeof action !== "string" || !(CHANNEL_ACTIONS as string[]).includes(action)) throw new PlatformError("VALIDATION", `action must be one of ${CHANNEL_ACTIONS.join(", ")}`, ["bad_action"]);
      const why = note(b["note"], action === "disconnect" || action === "remove" ? 10 : 0);
      await channel(id);
      const r = await changeTelegramChannelState(db, id, action as ChannelAction, u); if (!r) throw new PlatformError("CONFLICT", `cannot ${action} a channel in this state`, ["bad_state"]);
      await audit(u, "TELEGRAM_CHANNEL_STATE", id, { action, from: r.from, to: r.channel.state, note: why ? why.slice(0, 200) : null });
      return { channel: view(r.channel, emptyStats()), previousState: r.from };
    },
    async backfill(u, id, b) {
      const m = b["maxMessages"], d = b["maxDays"];
      if (typeof m !== "number" || !Number.isInteger(m) || m < 1 || m > 500 || typeof d !== "number" || !Number.isInteger(d) || d < 1 || d > 30) throw new PlatformError("VALIDATION", "history import: 1-500 messages and 1-30 days", ["bad_bounds"]);
      await channel(id);
      const c = await requestTelegramBackfill(db, id, { maxMessages: m, maxDays: d }); if (!c) throw new PlatformError("CONFLICT", "a history import needs a verified (active or paused) channel with no import already waiting", ["bad_state"]);
      await audit(u, "TELEGRAM_CHANNEL_BACKFILL_REQUESTED", id, { maxMessages: m, maxDays: d });
      return { channel: view(c, emptyStats()) };
    },
    monitoring: (u) => sourceMonitoring(db, u),
  };
}

export function registerTelegramChannelRoutes(app: FastifyInstance, deps: { auth: AuthService; service: TelegramChannelService }): void {
  const { auth, service } = deps;
  const send = (reply: FastifyReply, e: unknown): FastifyReply => { const { status, body: b } = toErrorBody(e); return reply.code(status).send(b); };
  const who = async (req: FastifyRequest, perm: Permission): Promise<string> => { const a = await auth.authenticate(bearerSessionToken(req.headers.authorization)); const userId = ownerScope(a.principal); authorize(a.principal, perm, userId); requireIntelligenceOperator(a.principal); return userId; };
  type Req<P> = FastifyRequest<{ Params: P; Body: unknown }>;
  const get = <P>(path: string, perm: Permission, h: (u: string, req: Req<P>) => Promise<unknown>): void => {
    app.get<{ Params: P; Body: unknown }>(path, async (req, reply) => { try { query(req as never, []); const u = await who(req as never, perm); return reply.header("cache-control", "no-store").send(await h(u, req)); } catch (e) { return send(reply, e); } });
  };
  const post = <P>(path: string, perm: Permission, fields: readonly string[], required: readonly string[], h: (u: string, req: Req<P>, b: Record<string, unknown>) => Promise<{ status?: number; body: unknown }>): void => {
    app.post<{ Params: P; Body: unknown }>(path, async (req, reply) => { try { query(req as never, []); const u = await who(req as never, perm); const r = await h(u, req, body(req as never, fields, required)); return reply.code(r.status ?? 200).header("cache-control", "no-store").send(r.body); } catch (e) { return send(reply, e); } });
  };
  type Id = { id: string };
  get("/integrations/telegram/channels", "integrations:read", async () => service.list());
  get<Id>("/integrations/telegram/channels/:id", "integrations:read", async (_u, req) => service.detail(uuid(req.params.id, "id")));
  post("/integrations/telegram/channels", "integrations:configure", ["channel", "purpose", "note"], ["channel", "purpose"], async (u, _req, b) => ({ body: await service.add(u, b) }));
  post<Id>("/integrations/telegram/channels/:id/verify", "integrations:configure", [], [], async (u, req) => ({ body: await service.verify(u, uuid(req.params.id, "id")) }));
  post<Id>("/integrations/telegram/channels/:id/state", "integrations:configure", ["action", "note"], ["action"], async (u, req, b) => ({ body: await service.state(u, uuid(req.params.id, "id"), b) }));
  post<Id>("/integrations/telegram/channels/:id/backfill", "integrations:configure", ["maxMessages", "maxDays"], ["maxMessages", "maxDays"], async (u, req, b) => ({ body: await service.backfill(u, uuid(req.params.id, "id"), b) }));
  get("/integrations/monitoring", "integrations:read", async (u) => service.monitoring(u));
}
