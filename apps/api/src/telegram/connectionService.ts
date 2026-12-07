import { randomBytes, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { PlatformError } from "@twins/types";
import { getTelegramConnection, getActiveIntegrationEnvelope, getIntegrationInstance, lookupTelegramWebhook, recordTelegramUpdate, saveTelegramWebhookSecret, setTelegramWebhookState, updateIntegrationInstance, type IntegrationInstanceRow } from "@twins/database";
import type { EnvelopeCipher } from "../integrations/secretCipher.js";
import { secretAad } from "../integrations/secretCipher.js";
import { createTelegramClient, type WebhookInfo } from "../integrations/adapters/telegramBot.js";

type Db = Parameters<typeof getTelegramConnection>[0] & Parameters<typeof lookupTelegramWebhook>[0];
/** What the webhook hands to the EXISTING intake (the same normalisation, outbox and worker as the platform bot): the service never writes evidence itself. */
export interface IntakeBridge {
  /** null = ignorable (no text content). Throws on malformed updates. */
  normalize(update: unknown): unknown | null;
  chatOf(update: unknown): { chatId: string | null } | null;
  submit(normalized: unknown, ctx: { receivedAt: Date; connectionId: string }): Promise<{ outcome: "accepted" | "duplicate" }>;
  /** true while the runtime safety controls pause intake (the update is NOT acknowledged, so Telegram redelivers it later). */
  paused(): Promise<boolean>;
}
export interface TelegramServiceDeps { db: Db; cipher: EnvelopeCipher; intake: IntakeBridge; now?: () => Date; env?: Record<string, string | undefined>; fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; webhookRate?: { max: number; windowMs: number } }
const ALLOWED_UPDATES = ["message", "edited_message", "channel_post", "edited_channel_post"] as const;
const aad = (userId: string, instanceId: string): string => `twins-telegram-webhook|${userId}|${instanceId}`;
const SECRET_HEADER = "x-telegram-bot-api-secret-token";

class Window { private readonly hits = new Map<string, number[]>(); constructor(private readonly max: number, private readonly windowMs: number, private readonly now: () => number) {} allow(key: string): boolean { const t = this.now(), l = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs); if (l.length >= this.max) { this.hits.set(key, l); return false; } l.push(t); this.hits.set(key, l); if (this.hits.size > 5000) this.hits.clear(); return true; } }

/**
 * Telegram connections (Stage 10.5). Three responsibilities, all on top of the control plane:
 *  - REGISTER / REMOVE / STATUS of a user's webhook (owner-scoped; the bot token is opened only inside the call; the per-connection webhook secret is generated here, sealed, and registered with Telegram - it is never returned);
 *  - the PUBLIC webhook handler: verifies the secret (constant time) BEFORE reading anything else, rate-limits, refuses disabled/disconnected connections, enforces the approved-chat list (empty = nothing is accepted), validates, then hands the update
 *    to the EXISTING intake (same normalisation, outbox, dedupe and worker as the platform bot). A message can never place an order: this module has no access to execution, risk or decisions;
 *  - replay classification and intake health, recorded only AFTER durable acceptance (so a failed acceptance is redelivered by Telegram, never lost).
 */
export class TelegramConnectionService {
  private readonly now: () => Date; private readonly env: Record<string, string | undefined>; private readonly rate: Window;
  constructor(private readonly d: TelegramServiceDeps) { this.now = d.now ?? (() => new Date()); this.env = d.env ?? process.env; const r = d.webhookRate ?? { max: 120, windowMs: 60_000 }; this.rate = new Window(r.max, r.windowMs, () => this.now().getTime()); }
  private audit(userId: string, eventType: string, instanceId: string, meta: Record<string, string | number | boolean | null>): Promise<unknown> { return this.d.db.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), ${eventType}, 'integration_instance', ${instanceId}::uuid, 'user', ${userId}, ${JSON.stringify(meta)}::jsonb)`); }
  private async instance(userId: string, id: string): Promise<IntegrationInstanceRow> { const i = await getIntegrationInstance(this.d.db, userId, id); if (!i || i.providerId !== "telegram-intake") throw new PlatformError("NOT_FOUND", "not found"); return i; }
  private async token(userId: string, inst: IntegrationInstanceRow): Promise<string> {
    const env = await getActiveIntegrationEnvelope(this.d.db, userId, inst.id); if (!env) throw new PlatformError("CONFLICT", "add a credential first", ["no_credential"]);
    if (!this.d.cipher.configured) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "secure credential storage is not configured on this server", ["secret_store_not_configured"]);
    try { const t = this.d.cipher.open(env.envelope, secretAad({ userId, instanceId: inst.id, version: env.version, providerId: inst.providerId }))["bot_token"]; if (t) return t; } catch { /* fall through */ }
    throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the stored credential could not be opened", ["decrypt_failed"]);
  }
  private base(): string { const b = this.env["TWINS_TELEGRAM_WEBHOOK_BASE"]; if (!b || !/^https:\/\/[A-Za-z0-9.-]+(:[0-9]{2,5})?(\/[A-Za-z0-9._~-]*)*$/.test(b) || /(localhost|127\.|\.local$)/i.test(b)) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the public webhook address is not configured on this server", ["webhook_base_not_configured"]); return b.replace(/\/+$/, ""); }
  private client(token: string) { return createTelegramClient({ token, maxAttempts: 2, ...(this.d.fetch ? { fetch: this.d.fetch } : {}), ...(this.d.sleep ? { sleep: this.d.sleep } : {}) }); }
  private fail(code: string): PlatformError { return new PlatformError(code === "RATE_LIMITED" ? "DEPENDENCY_UNAVAILABLE" : "CONFLICT", "Telegram refused the request", [code.toLowerCase()]); }

  async register(userId: string, id: string) {
    const inst = await this.instance(userId, id);
    if (inst.disconnectedAt !== null) throw new PlatformError("CONFLICT", "reconnect the connection first", ["disconnected"]);
    if (inst.authState !== "AUTHENTICATED" || inst.connectivityState !== "CONNECTED") throw new PlatformError("CONFLICT", "run a successful connection test first", ["test_required"]);
    const base = this.base(), token = await this.token(userId, inst);
    const existing = await getTelegramConnection(this.d.db, userId, id), ref = existing?.publicRef ?? randomBytes(16).toString("hex"), secret = randomBytes(32).toString("base64url");
    const sealed = this.d.cipher.seal({ webhook_secret: secret }, aad(userId, id));
    await this.audit(userId, "TELEGRAM_WEBHOOK_REGISTER", id, { rotated: existing !== null });
    await saveTelegramWebhookSecret(this.d.db, userId, { instanceId: id, publicRef: ref, envelope: sealed.envelope, keyId: sealed.keyId });
    const r = await this.client(token).setWebhook({ url: `${base}/webhooks/telegram/c/${ref}`, secret, allowedUpdates: ALLOWED_UPDATES, maxConnections: 5 });
    if (!r.ok) { await this.audit(userId, "TELEGRAM_WEBHOOK_REGISTER_FAILED", id, { code: r.code }); throw this.fail(r.code); }
    await setTelegramWebhookState(this.d.db, userId, id, "REGISTERED");
    await updateIntegrationInstance(this.d.db, userId, id, { events: [{ kind: "WEBHOOK_REGISTERED", dimension: "CONNECTIVITY", from: null, to: "REGISTERED", detail: { allowed: ALLOWED_UPDATES.length }, actor: `user:${userId.slice(0, 8)}` }] });
    return this.status(userId, id, { live: false });
  }
  async remove(userId: string, id: string) {
    const inst = await this.instance(userId, id), conn = await getTelegramConnection(this.d.db, userId, id);
    if (!conn || conn.webhookState !== "REGISTERED") return this.status(userId, id, { live: false });
    await this.audit(userId, "TELEGRAM_WEBHOOK_REMOVE", id, {});
    const r = await this.client(await this.token(userId, inst)).deleteWebhook(); if (!r.ok) { await this.audit(userId, "TELEGRAM_WEBHOOK_REMOVE_FAILED", id, { code: r.code }); throw this.fail(r.code); }
    await setTelegramWebhookState(this.d.db, userId, id, "REMOVED");
    await updateIntegrationInstance(this.d.db, userId, id, { dims: { ingestionState: "NONE" }, events: [{ kind: "WEBHOOK_REMOVED", dimension: "INGESTION", from: null, to: "REMOVED", detail: {}, actor: `user:${userId.slice(0, 8)}` }] });
    return this.status(userId, id, { live: false });
  }
  /** Best-effort, called by the control plane BEFORE it revokes the credentials on disconnect: stops Telegram from delivering. A failure never blocks the disconnect (the connection is refused locally anyway). */
  beforeDisconnect = async (userId: string, inst: IntegrationInstanceRow): Promise<void> => {
    if (inst.providerId !== "telegram-intake") return;
    try { const c = await getTelegramConnection(this.d.db, userId, inst.id); if (!c || c.webhookState !== "REGISTERED") return; const r = await this.client(await this.token(userId, inst)).deleteWebhook(); await setTelegramWebhookState(this.d.db, userId, inst.id, "REMOVED"); await this.audit(userId, r.ok ? "TELEGRAM_WEBHOOK_REMOVED_ON_DISCONNECT" : "TELEGRAM_WEBHOOK_REMOVE_FAILED", inst.id, r.ok ? {} : { code: r.code }); } catch { await this.audit(userId, "TELEGRAM_WEBHOOK_REMOVE_FAILED", inst.id, { code: "UNAVAILABLE" }); }
  };
  /** Webhook and intake health. `live` also asks Telegram (getWebhookInfo, bounded) for its own view; the webhook URL itself is never returned (it carries the public reference). */
  async status(userId: string, id: string, o: { live: boolean }) {
    const inst = await this.instance(userId, id), conn = await getTelegramConnection(this.d.db, userId, id);
    let info: WebhookInfo | null = null, liveError: string | null = null;
    if (o.live && conn && inst.disconnectedAt === null) { const r = await this.client(await this.token(userId, inst)).webhookInfo(); if (r.ok) info = r.value; else liveError = r.code; }
    const chatIds = String(inst.config["chat_ids"] ?? "").split(",").map((s) => s.trim()).filter(Boolean), age = conn?.lastUpdateAt ? this.now().getTime() - Date.parse(conn.lastUpdateAt) : null;
    const expectedHost = (() => { try { return new URL(this.base()).host; } catch { return null; } })();
    return { instanceId: id, webhook: { state: conn?.webhookState ?? "NOT_REGISTERED", registeredAt: conn?.registeredAt ?? null, removedAt: conn?.removedAt ?? null, baseConfigured: expectedHost !== null, host: expectedHost },
      intake: { acceptedCount: conn?.accepted ?? 0, replayCount: conn?.replays ?? 0, ignoredCount: conn?.ignored ?? 0, rejectedCount: conn?.rejected ?? 0, lastUpdateAt: conn?.lastUpdateAt ?? null, lastUpdateAgeSeconds: age === null ? null : Math.floor(age / 1000), health: !conn || conn.webhookState !== "REGISTERED" ? "NOT_RECEIVING" : conn.lastUpdateAt === null ? "WAITING_FOR_FIRST_UPDATE" : age !== null && age > 24 * 3600_000 ? "STALE" : "RECEIVING" },
      approvedChats: chatIds.length, provider: info ? { urlMatches: expectedHost !== null && conn !== null && info.url === `${this.base()}/webhooks/telegram/c/${conn.publicRef}`, urlSet: info.url !== "", pendingUpdateCount: info.pendingUpdateCount, lastErrorAt: info.lastErrorAt, lastErrorMessage: info.lastErrorMessage, allowedUpdates: info.allowedUpdates } : null, liveError };
  }

  /** Early secret check for the route's onRequest hook (before the body is read). true = the reference is known AND the secret matches; the handler re-checks everything. */
  async verifyEarly(ref: string, headers: Record<string, string | string[] | undefined>): Promise<boolean> {
    if (!/^[0-9a-f]{32}$/.test(ref)) return false;
    let c; try { c = await lookupTelegramWebhook(this.d.db, ref); } catch { return true; } // a store outage is answered 503 by the handler, not 403
    if (!c) return false; const hv = headers[SECRET_HEADER], given = typeof hv === "string" ? hv : "";
    let expected = ""; try { expected = this.d.cipher.open(c.secretEnvelope, aad(c.userId, c.instanceId))["webhook_secret"] ?? ""; } catch { expected = ""; }
    const a = Buffer.from(given), b = Buffer.from(expected); return a.length === b.length && b.length > 0 && timingSafeEqual(a, b);
  }
  /** The PUBLIC handler. Returns the HTTP status and a fixed body. Order: shape of the reference -> rate limit -> lookup -> secret (constant time) -> active -> safety pause -> chat approval -> normalise -> hand to intake -> record. */
  async handleWebhook(ref: string, headers: Record<string, string | string[] | undefined>, body: unknown): Promise<{ status: number; body: Record<string, unknown>; retryAfter?: number }> {
    const FORBIDDEN = { status: 403, body: { error: "Forbidden" } };
    if (!/^[0-9a-f]{32}$/.test(ref)) return FORBIDDEN;
    if (!this.rate.allow(`ref:${ref}`)) return { status: 429, body: { error: "Too Many Requests" }, retryAfter: 30 };
    let c; try { c = await lookupTelegramWebhook(this.d.db, ref); } catch { return { status: 503, body: { error: "Service Unavailable" } }; }
    const hv = headers[SECRET_HEADER], given = typeof hv === "string" ? hv : "";
    let expected = ""; if (c) { try { expected = this.d.cipher.open(c.secretEnvelope, aad(c.userId, c.instanceId))["webhook_secret"] ?? ""; } catch { expected = ""; } }
    const a = Buffer.from(given), b = Buffer.from(expected), same = a.length === b.length && b.length > 0 && timingSafeEqual(a, b);
    if (!c || !same) return FORBIDDEN; // unknown reference, missing/wrong secret and undecryptable secret are indistinguishable
    if (!c.active) return FORBIDDEN; // removed, disabled or disconnected: fail closed
    const upd = typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null, uid = upd?.["update_id"];
    if (!upd || typeof uid !== "number" || !Number.isSafeInteger(uid) || uid < 0) return { status: 400, body: { error: "Bad Request" } };
    let paused = false; try { paused = await this.d.intake.paused(); } catch { paused = true; }
    if (paused) return { status: 503, body: { error: "Service Unavailable" }, retryAfter: 60 }; // not acknowledged: Telegram redelivers later, nothing is lost
    const approved = new Set(String(c.config["chat_ids"] ?? "").split(",").map((s) => s.trim()).filter(Boolean)), chat = this.d.intake.chatOf(upd);
    const rec = async (o: "ACCEPTED" | "IGNORED" | "REJECTED"): Promise<void> => { try { await recordTelegramUpdate(this.d.db, ref, uid, o); } catch { /* health bookkeeping must never turn an accepted update into a failure */ } };
    if (chat !== null && (chat.chatId === null || !approved.has(chat.chatId))) { await rec("REJECTED"); return { status: 200, body: { status: "ignored", reason: "not accepted" } }; } // approved chats only; a generic body, Telegram must not retry
    let normalized: unknown | null; try { normalized = this.d.intake.normalize(upd); } catch { await rec("REJECTED"); return { status: 400, body: { error: "Bad Request" } }; }
    if (normalized === null) { await rec("IGNORED"); return { status: 200, body: { status: "ignored", reason: "no text content" } }; }
    try { await this.d.intake.submit(normalized, { receivedAt: this.now(), connectionId: c.instanceId }); } catch { return { status: 503, body: { error: "Service Unavailable" }, retryAfter: 30 }; } // durable acceptance failed: not recorded, redelivered
    const r = await recordTelegramUpdate(this.d.db, ref, uid, "ACCEPTED").catch(() => "NEW" as const);
    if (r === "NEW") { try { const inst = await getIntegrationInstance(this.d.db, c.userId, c.instanceId); if (inst && inst.ingestionState !== "RECEIVING") await updateIntegrationInstance(this.d.db, c.userId, c.instanceId, { dims: { ingestionState: "RECEIVING", qualityState: "OK" }, events: [{ kind: "INGESTION_RECEIVING", dimension: "INGESTION", from: inst.ingestionState, to: "RECEIVING", detail: {}, actor: "system:telegram-webhook" }] }); } catch { /* best effort */ } }
    return { status: 202, body: { status: r === "REPLAY" ? "duplicate" : "accepted" } };
  }
}
