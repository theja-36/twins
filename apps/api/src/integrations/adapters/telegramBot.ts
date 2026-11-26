import { readBoundedText } from "@twins/shared";
import type { ErrorCode, ProviderAdapter, ProviderManifest, TestContext, TestResult } from "../contract.js";

/**
 * Telegram Bot API adapter (Stage 10.5), written against the official Bot API (https://core.telegram.org/bots/api): `getMe` (connection test), `setWebhook` (https url, `secret_token` 1-256 chars of A-Z a-z 0-9 _ -, `allowed_updates`,
 * `max_connections` 1-100), `getWebhookInfo`, `deleteWebhook`; Telegram echoes the secret in the `X-Telegram-Bot-Api-Secret-Token` header of every webhook delivery. The host is FIXED (api.telegram.org). The token is part of the request path (the
 * API's design), so it is never put in an error, a log, a result or a URL string that leaves this file. Bounded retries for these idempotent calls only; no retry after a timeout the caller aborted.
 */
export const TELEGRAM_MANIFEST: ProviderManifest = {
  id: "telegram-intake", version: "1", name: "Telegram bot (message intake)", category: "TELEGRAM", classification: "OFFICIAL_API", hubSupport: "FULL", authMethod: "API_KEY", docUrl: "https://core.telegram.org/bots/api",
  summary: "Receives messages from the chats you approve through a bot you create with @BotFather. Messages enter TWINS's existing Telegram intake as untrusted evidence; they never place orders and never bypass approval or risk controls.",
  fields: [
    { key: "label", label: "Connection label", type: "string", required: true, secret: false, pattern: "[A-Za-z0-9 _.-]{1,60}", maxLength: 60, help: "A name for this connection." },
    { key: "chat_ids", label: "Approved chat ids (comma-separated)", type: "string", required: true, secret: false, pattern: "-?[0-9]{1,20}(,-?[0-9]{1,20}){0,19}", maxLength: 420, help: "Only messages from these chats are accepted; everything else is ignored." },
    { key: "bot_token", label: "Bot token", type: "string", required: true, secret: true, maxLength: 80, hint: "LAST4", pattern: "[0-9]{5,15}:[A-Za-z0-9_-]{30,60}", help: "From @BotFather. Stored encrypted; never shown again." },
  ],
  capabilities: ["API_KEY", "TEST_CONNECTION", "DISCONNECT", "CREDENTIAL_ROTATION", "WEBHOOK", "POLLING"],
  licensingNote: "The Telegram Bot API is free. You are responsible for having the right to ingest the chats you approve.",
};

const HOST = "https://api.telegram.org";
export interface TelegramResult<T> { ok: true; value: T }
export interface TelegramFailure { ok: false; code: ErrorCode; status: number | null }
export interface WebhookInfo { url: string; pendingUpdateCount: number; lastErrorAt: string | null; lastErrorMessage: string | null; maxConnections: number | null; allowedUpdates: string[] }
export interface TelegramOptions { token: string; signal?: AbortSignal; fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; maxAttempts?: number }
const TOKEN = /^[0-9]{5,15}:[A-Za-z0-9_-]{30,60}$/;
export const isBotToken = (s: string): boolean => TOKEN.test(s);
export const WEBHOOK_SECRET = /^[A-Za-z0-9_-]{1,256}$/;
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

export function createTelegramClient(o: TelegramOptions) {
  if (!TOKEN.test(o.token)) throw new Error("bot token has an unexpected shape");
  const doFetch = o.fetch ?? fetch, sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))), attempts = Math.min(Math.max(o.maxAttempts ?? 2, 1), 3);
  async function call(method: string, body?: Record<string, unknown>): Promise<TelegramResult<unknown> | TelegramFailure> {
    let last: TelegramFailure = { ok: false, code: "NETWORK", status: null };
    for (let a = 1; a <= attempts; a++) {
      let res: Response;
      try { res = await doFetch(`${HOST}/bot${o.token}/${method}`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body ?? {}), redirect: "error", ...(o.signal ? { signal: o.signal } : {}) }); }
      catch (e) { last = { ok: false, code: o.signal?.aborted || (e as { name?: string })?.name === "AbortError" ? "TIMEOUT" : "NETWORK", status: null }; if (last.code === "TIMEOUT" || a === attempts) return last; await sleep(250 * 2 ** (a - 1)); continue; }
      const s = res.status;
      if (s === 401 || s === 404) return { ok: false, code: s === 401 ? "CREDENTIAL_EXPIRED" : "AUTH_FAILED", status: s }; // 401: revoked/regenerated token; 404: a token Telegram does not know
      if (s === 403) return { ok: false, code: "PERMISSION_DENIED", status: s };
      if (s === 429 || s >= 500) { last = { ok: false, code: s === 429 ? "RATE_LIMITED" : "SERVER_ERROR", status: s }; if (a === attempts) return last; const ra = Number(res.headers.get("retry-after")); await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 5000) : 250 * 2 ** (a - 1)); continue; }
      let j: Record<string, unknown> | null;
      const b = await readBoundedText(res, 1_000_000); if (!b.ok) return { ok: false, code: b.reason === "too_large" ? "BAD_RESPONSE" : "NETWORK", status: s }; // R4: bounded while reading
      try { j = rec(JSON.parse(b.text)); } catch { return { ok: false, code: "BAD_RESPONSE", status: s }; }
      if (!j || typeof j["ok"] !== "boolean") return { ok: false, code: "BAD_RESPONSE", status: s };
      if (j["ok"] !== true) return { ok: false, code: s >= 400 && s < 500 ? "BAD_RESPONSE" : "BAD_RESPONSE", status: s };
      return { ok: true, value: j["result"] };
    }
    return last;
  }
  return {
    async me(): Promise<TelegramResult<{ id: number; username: string | null; isBot: boolean }> | TelegramFailure> {
      const r = await call("getMe"); if (!r.ok) return r; const u = rec(r.value);
      if (!u || typeof u["id"] !== "number" || u["is_bot"] !== true) return { ok: false, code: "BAD_RESPONSE", status: null }; // a real bot account is required
      return { ok: true, value: { id: u["id"], username: typeof u["username"] === "string" ? u["username"] : null, isBot: true } };
    },
    async setWebhook(o2: { url: string; secret: string; allowedUpdates: readonly string[]; maxConnections: number }): Promise<TelegramResult<true> | TelegramFailure> {
      if (!/^https:\/\/[^\s]{4,400}$/.test(o2.url) || !WEBHOOK_SECRET.test(o2.secret) || o2.maxConnections < 1 || o2.maxConnections > 100) return { ok: false, code: "BAD_RESPONSE", status: null };
      const r = await call("setWebhook", { url: o2.url, secret_token: o2.secret, allowed_updates: o2.allowedUpdates, max_connections: o2.maxConnections, drop_pending_updates: false }); return r.ok ? (r.value === true ? { ok: true, value: true } : { ok: false, code: "BAD_RESPONSE", status: null }) : r;
    },
    async deleteWebhook(): Promise<TelegramResult<true> | TelegramFailure> { const r = await call("deleteWebhook", { drop_pending_updates: false }); return r.ok ? (r.value === true ? { ok: true, value: true } : { ok: false, code: "BAD_RESPONSE", status: null }) : r; },
    async webhookInfo(): Promise<TelegramResult<WebhookInfo> | TelegramFailure> {
      const r = await call("getWebhookInfo"); if (!r.ok) return r; const w = rec(r.value);
      if (!w || typeof w["url"] !== "string" || typeof w["pending_update_count"] !== "number") return { ok: false, code: "BAD_RESPONSE", status: null };
      const le = typeof w["last_error_date"] === "number" && w["last_error_date"] > 0 ? new Date(w["last_error_date"] * 1000).toISOString() : null;
      return { ok: true, value: { url: w["url"], pendingUpdateCount: w["pending_update_count"], lastErrorAt: le, lastErrorMessage: typeof w["last_error_message"] === "string" ? w["last_error_message"].slice(0, 200) : null, maxConnections: typeof w["max_connections"] === "number" ? w["max_connections"] : null, allowedUpdates: Array.isArray(w["allowed_updates"]) ? w["allowed_updates"].filter((x): x is string => typeof x === "string").slice(0, 20) : [] } };
    },
  };
}

export function createTelegramAdapter(opts: { fetch?: typeof fetch } = {}): ProviderAdapter {
  return {
    manifest: TELEGRAM_MANIFEST,
    async test(ctx: TestContext): Promise<TestResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0, token = ctx.secret["bot_token"];
      if (!token || !TOKEN.test(token)) return { ok: false, errorCode: "AUTH_FAILED", latencyMs: ms(), authenticated: false, receivingData: null };
      const r = await createTelegramClient({ token, signal: ctx.signal, maxAttempts: 1, ...(opts.fetch ? { fetch: opts.fetch } : {}) }).me();
      if (!r.ok) return { ok: false, errorCode: r.code, latencyMs: ms(), authenticated: false, receivingData: null };
      return { ok: true, errorCode: null, latencyMs: ms(), authenticated: true, receivingData: null }; // a valid token proves the bot exists, not that messages arrive: only a verified webhook delivery proves that
    },
  };
}
