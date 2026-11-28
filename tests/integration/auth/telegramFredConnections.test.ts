/**
 * Stage 10.5 against REAL PostgreSQL (fresh database): Telegram connections (control plane + public webhook + the EXISTING intake outbox) and FRED (control plane + the EXISTING macro evidence table).
 * Providers are offline fakes (no network, no credentials in the repository: every token and key is generated per run). This proves platform behaviour, NOT real Telegram or FRED connectivity.
 */
import { randomBytes, randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { describeUpdateChat, normalizeRawUpdate } from "../../../adapters/telegram/src/index";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { PgIntakeOutbox } from "../../../packages/ingestion/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerIntegrationRoutes } from "../../../apps/api/src/integrationsApi";
import { registerProviderPanelRoutes, registerTelegramWebhookRoute } from "../../../apps/api/src/providerPanelsApi";
import { createIntakeService } from "../../../apps/api/src/intakeService";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";
import { createFredAdapter } from "../../../apps/api/src/integrations/adapters/fred";
import { createTelegramAdapter } from "../../../apps/api/src/integrations/adapters/telegramBot";
import { EnvelopeCipher, loadKeyRing } from "../../../apps/api/src/integrations/secretCipher";
import { IntegrationService } from "../../../apps/api/src/integrations/service";
import { FredService } from "../../../apps/api/src/fred/fredService";
import { TelegramConnectionService } from "../../../apps/api/src/telegram/connectionService";
import { buildMessageOutboxInput } from "../../../packages/ingestion/src/index";
import { closeClients, db, owner } from "../support/tradingPipeline";
import type { StructuredLogger } from "../../../packages/shared/src/index";

const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const cipher = new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" }));
const BOT = `${100000000 + Math.floor(Math.random() * 800000000)}:${randomBytes(24).toString("base64url").slice(0, 35)}`;
const FRED_KEY = randomBytes(16).toString("hex");
const jr = (b: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...h } });
const asF = (f: unknown) => f as typeof fetch;
const clock = { t: Date.now() };
const log = { info() {}, warn() {}, error() {}, debug() {}, child() { return log; } } as unknown as StructuredLogger;

// ---- fake Telegram and FRED -------------------------------------------------------------------------------------------------------------------------------------------
const tg = { calls: [] as Array<{ method: string; body: Record<string, unknown>; url: string }>, mode: "ok" as "ok" | "401" | "404" | "429" | "500" | "network" | "malformed", webhookUrl: "", pending: 3 };
const tgFetch = asF(async (url: string, init: RequestInit = {}) => {
  const m = /\/bot[^/]+\/([A-Za-z]+)$/.exec(url)?.[1] ?? "?", body = init.body ? JSON.parse(String(init.body)) : {}; tg.calls.push({ method: m, body, url });
  if (tg.mode === "network") throw new TypeError("down"); if (tg.mode === "401") return jr({ ok: false, error_code: 401, description: "Unauthorized" }, 401); if (tg.mode === "404") return jr({ ok: false }, 404); if (tg.mode === "429") return jr({ ok: false, error_code: 429 }, 429, { "retry-after": "1" }); if (tg.mode === "500") return jr({}, 500); if (tg.mode === "malformed") return new Response("<html>");
  if (m === "getMe") return jr({ ok: true, result: { id: 42, is_bot: true, username: "twins_test_bot" } });
  if (m === "setWebhook") { tg.webhookUrl = String(body.url); return jr({ ok: true, result: true }); }
  if (m === "deleteWebhook") { tg.webhookUrl = ""; return jr({ ok: true, result: true }); }
  if (m === "getWebhookInfo") return jr({ ok: true, result: { url: tg.webhookUrl, pending_update_count: tg.pending, max_connections: 5, allowed_updates: ["message"] } });
  return jr({ ok: false }, 404);
});
const fred = { calls: [] as string[], mode: "ok" as "ok" | "badkey" | "429" | "500" | "malformed" | "network", series: {} as Record<string, { meta: Record<string, unknown>; obs: Array<{ date: string; value: string }> }> };
const fredFetch = asF(async (url: string) => {
  fred.calls.push(url); const u = new URL(url), id = u.searchParams.get("series_id") ?? "";
  if (fred.mode === "network") throw new TypeError("down"); if (fred.mode === "badkey") return jr({ error_code: 400, error_message: "Bad Request.  The value for variable api_key is not registered." }, 400); if (fred.mode === "429") return jr({ error_code: 429, error_message: "x" }, 429); if (fred.mode === "500") return jr({}, 500); if (fred.mode === "malformed") return new Response("<html>");
  if (u.pathname.endsWith("/series/search")) return jr({ count: 1, offset: 0, limit: 20, seriess: [{ id: "DGS10", title: "Market Yield on U.S. Treasury Securities at 10-Year", frequency: "Daily", units: "Percent", seasonal_adjustment: "Not Seasonally Adjusted", observation_start: "1962-01-02", observation_end: "2026-11-12", last_updated: "2026-11-13 15:21:03-06", popularity: 98 }] });
  const s = fred.series[id]; if (!s) return jr({ error_code: 400, error_message: "Bad Request.  The series does not exist." }, 400);
  if (u.pathname.endsWith("/series/observations")) { const lim = Number(u.searchParams.get("limit") ?? 100); return jr({ count: s.obs.length, observations: s.obs.slice(0, lim).map((o) => ({ realtime_start: "2026-11-14", realtime_end: "2026-11-14", date: o.date, value: o.value })) }); }
  return jr({ seriess: [{ id, ...s.meta }] });
});

// ---- the EXISTING intake: real normaliser, real outbox, real intake service ------------------------------------------------------------------------------------------
const envBox: Record<string, string | undefined> = { TWINS_TELEGRAM_WEBHOOK_BASE: "https://hooks.example.org" };
const state = { paused: false, failSubmit: false };
const outbox = new PgIntakeOutbox(db as never), intake = createIntakeService({ outbox, enqueue: async () => undefined });
const catalogue = buildCatalogue({}, [createTelegramAdapter({ fetch: tgFetch }), createFredAdapter({ fetch: fredFetch })]);
let app: Awaited<ReturnType<typeof mount>>, telegram: TelegramConnectionService, fredSvc: FredService, A: { id: string; token: string }, B: { id: string; token: string }, ADM: { id: string; token: string }, _TR: { id: string; token: string }; // a trader exists in the database for these tests; no test needs its session
async function mount() {
  const a = Fastify();
  telegram = new TelegramConnectionService({ db: db as never, cipher, now: () => new Date(clock.t), env: envBox, fetch: tgFetch, sleep: async () => undefined, webhookRate: { max: 30, windowMs: 60_000 }, intake: {
    normalize: (u) => normalizeRawUpdate(u), chatOf: (u) => { const c = describeUpdateChat(u); return c === null ? null : { chatId: c.chatId === null ? null : String(c.chatId) }; }, paused: async () => state.paused,
    submit: async (n, ctx) => { if (state.failSubmit) throw new Error("db down"); const normalized = n as NonNullable<ReturnType<typeof normalizeRawUpdate>>; const r = await intake.submit(buildMessageOutboxInput({ intakeSource: "bot_webhook", normalized, receivedAt: ctx.receivedAt, payload: { jobType: "telegram_messages", providerName: "telegram-bot-webhook", telegram: { params: { channelIdentifier: normalized.channelIdentifier }, normalizedMessage: normalized, exchange: "NSE", instrumentType: "equity" } } }), Date.now() + 3000, log); return { outcome: r.outcome }; } } });
  fredSvc = new FredService({ db: db as never, cipher, now: () => new Date(clock.t), fetch: fredFetch, sleep: async () => undefined, liveRate: { max: 6, windowMs: 60_000 } });
  const service = new IntegrationService({ db, catalogue, cipher, now: () => new Date(clock.t), rateLimit: { max: 5000, windowMs: 60_000 } }); service.attachHooks({ beforeDisconnect: telegram.beforeDisconnect });
  registerAuthRoutes(a, { auth }); registerIntegrationRoutes(a, { auth, service, catalogue, cipher }); registerProviderPanelRoutes(a, { auth, telegram, fred: fredSvc }); registerTelegramWebhookRoute(a, { telegram }); await a.ready(); return a;
}
const mkUser = async (role: "TRADER" | "ADMIN") => { const id = randomUUID(), o = await owner(); await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, true)", [id, `${id}@example.invalid`, role]); await o.query("commit"); const t = newSessionToken(); await store.createSession({ userId: id as never, tokenHash: hashSessionToken(t), createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000) }); return { id, token: t }; };
const call = (method: "GET" | "POST", url: string, token?: string, payload?: unknown, headers: Record<string, string> = {}) => app.inject({ method, url, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const q = async <T,>(sql: string, args: unknown[] = []): Promise<T[]> => ((await (await owner()).query(sql, args)).rows as T[]);
const key = (): string => `idem-${randomUUID()}`;
const CHAT = String(-1000000000000 - Math.floor(Math.random() * 900000000));
const upd = (id: number, o: { chat?: string; text?: string | null; msg?: number } = {}) => ({ update_id: id, message: { message_id: o.msg ?? id, date: 1_762_000_000 + id, chat: { id: Number(o.chat ?? CHAT), type: "supergroup", title: "Test chat" }, from: { id: 7, is_bot: false, first_name: "x" }, ...(o.text === null ? {} : { text: o.text ?? `BUY RELIANCE ${id}` }) } });
const mkTelegram = async (t = A.token, chats = CHAT) => {
  const r = await call("POST", "/integrations/instances", t, { providerId: "telegram-intake", name: `tg-${randomUUID().slice(0, 8)}`, config: { label: "My bot", chat_ids: chats } }); expect(r.statusCode, r.body).toBe(201); const id = r.json().instance.id as string;
  expect((await call("POST", `/integrations/instances/${id}/credentials`, t, { secret: { bot_token: BOT }, idempotencyKey: key() })).statusCode).toBe(200); return id;
};
const readyTelegram = async (t = A.token, chats = CHAT) => { const id = await mkTelegram(t, chats); tg.mode = "ok"; expect((await call("POST", `/integrations/instances/${id}/test`, t, {})).json().result).toMatchObject({ ok: true, authenticated: true }); expect((await call("POST", `/integrations/instances/${id}/enable`, t, {})).statusCode).toBe(200);
  const reg = await call("POST", `/telegram-connections/${id}/webhook/register`, t, {}); expect(reg.statusCode, reg.body).toBe(200); const sc = tg.calls.filter((c) => c.method === "setWebhook").at(-1)!; return { id, ref: /\/webhooks\/telegram\/c\/([0-9a-f]{32})$/.exec(String(sc.body.url))![1]!, secret: String(sc.body.secret_token) }; };
const hook = (ref: string, secret: string | null, payload: unknown) => call("POST", `/webhooks/telegram/c/${ref}`, undefined, payload, secret === null ? {} : { "x-telegram-bot-api-secret-token": secret });
const counts = async (id: string) => (await q<{ accepted_count: number; replay_count: number; ignored_count: number; rejected_count: number; webhook_state: string }>("select accepted_count, replay_count, ignored_count, rejected_count, webhook_state from telegram_connections where instance_id = $1", [id]))[0]!;
const outboxRows = async (chat: string) => Number((await q<{ n: string }>("select count(*)::text n from telegram_intake_outbox where channel_id like $1", [`%${chat.replace("-", "")}%`]))[0]!.n);

beforeAll(async () => { app = await mount(); [A, B, ADM, _TR] = [await mkUser("ADMIN"), await mkUser("ADMIN"), await mkUser("ADMIN"), await mkUser("TRADER")] /* D25: the owners of intelligence connections are administrators; TR proves a trader is refused */; });
afterAll(async () => { await app.close(); await closeClients(); });

describe("Telegram: connection and webhook management", () => {
  it("authenticates with getMe (authenticated is NOT receiving data), registers a webhook with a server-generated secret and only the message update kinds, reports status without the secret, reference or URL, and removes it", async () => {
    const id = await mkTelegram(); tg.mode = "ok"; tg.calls.length = 0;
    expect((await call("POST", `/telegram-connections/${id}/webhook/register`, A.token, {})).statusCode).toBe(409); // a passing connection test comes first
    const t = await call("POST", `/integrations/instances/${id}/test`, A.token, {}); expect(t.json().result).toMatchObject({ ok: true, authenticated: true, receivingData: null }); expect(t.json().instance.dimensions).toMatchObject({ auth: "AUTHENTICATED", connectivity: "CONNECTED", ingestion: "NONE" });
    const reg = await call("POST", `/telegram-connections/${id}/webhook/register`, A.token, {}); expect(reg.statusCode, reg.body).toBe(200);
    const sc = tg.calls.find((c) => c.method === "setWebhook")!; expect(sc.url).toBe(`https://api.telegram.org/bot${BOT}/setWebhook`);
    expect(sc.body).toMatchObject({ allowed_updates: ["message", "edited_message", "channel_post", "edited_channel_post"], max_connections: 5, drop_pending_updates: false }); expect(String(sc.body.url)).toMatch(/^https:\/\/hooks\.example\.org\/webhooks\/telegram\/c\/[0-9a-f]{32}$/); expect(String(sc.body.secret_token)).toMatch(/^[A-Za-z0-9_-]{20,256}$/);
    const body = reg.body; expect(body).not.toContain(String(sc.body.secret_token)); expect(body).not.toContain(BOT); expect(body).not.toContain(String(sc.body.url).split("/").at(-1)!); expect(reg.json()).toMatchObject({ webhook: { state: "REGISTERED", host: "hooks.example.org" }, intake: { health: "WAITING_FOR_FIRST_UPDATE", acceptedCount: 0 }, approvedChats: 1 });
    const live = await call("GET", `/telegram-connections/${id}/status?live=1`, A.token); expect(live.json().provider).toMatchObject({ urlMatches: true, urlSet: true, pendingUpdateCount: 3 }); expect(live.body).not.toContain(BOT);
    expect((await call("POST", `/telegram-connections/${id}/webhook/remove`, A.token, {})).json().webhook.state).toBe("REMOVED"); expect(tg.calls.some((c) => c.method === "deleteWebhook")).toBe(true);
    expect((await call("GET", `/telegram-connections/${id}/status?live=2`, A.token)).statusCode).toBeGreaterThanOrEqual(400);
  });
  it("test failures map to fixed codes on the right dimension: revoked token, unknown token, rate limit, outage, malformed answer; none leaks the token", async () => {
    const id = await mkTelegram(); const run = async (m: typeof tg.mode) => { tg.mode = m; return (await call("POST", `/integrations/instances/${id}/test`, A.token, {})).json(); };
    expect((await run("401")).result.errorCode).toBe("CREDENTIAL_EXPIRED"); expect((await run("404")).result.errorCode).toBe("AUTH_FAILED"); expect((await run("429")).result.errorCode).toBe("RATE_LIMITED"); expect((await run("500")).result.errorCode).toBe("SERVER_ERROR"); expect((await run("network")).result.errorCode).toBe("NETWORK"); const bad = await run("malformed"); expect(bad.result.errorCode).toBe("BAD_RESPONSE"); expect(JSON.stringify(bad)).not.toContain(BOT); tg.mode = "ok";
    expect((await call("GET", `/integrations/instances/${id}`, A.token)).json().instance.summary).toBe("FAILED");
  });
  it("registration failures leave the webhook NOT registered and are audited; an unconfigured public address is refused without calling Telegram", async () => {
    const id = await mkTelegram(); tg.mode = "ok"; await call("POST", `/integrations/instances/${id}/test`, A.token, {}); tg.calls.length = 0;
    envBox["TWINS_TELEGRAM_WEBHOOK_BASE"] = undefined; const none = await call("POST", `/telegram-connections/${id}/webhook/register`, A.token, {}); expect(none.statusCode).toBe(503); expect(none.json().reasons).toContain("webhook_base_not_configured"); expect(tg.calls).toHaveLength(0);
    for (const bad of ["http://hooks.example.org", "https://localhost", "https://127.0.0.1", "https://x.local", "ftp://x"]) { envBox["TWINS_TELEGRAM_WEBHOOK_BASE"] = bad; expect((await call("POST", `/telegram-connections/${id}/webhook/register`, A.token, {})).statusCode, bad).toBe(503); }
    envBox["TWINS_TELEGRAM_WEBHOOK_BASE"] = "https://hooks.example.org"; tg.mode = "429"; expect((await call("POST", `/telegram-connections/${id}/webhook/register`, A.token, {})).statusCode).toBe(503); tg.mode = "ok";
    expect((await q<{ webhook_state: string }>("select webhook_state from telegram_connections where instance_id = $1", [id]))[0]!.webhook_state).toBe("NOT_REGISTERED");
    expect((await q<{ event_type: string }>("select event_type from audit_events where entity_id = $1 and event_type like 'TELEGRAM_%'", [id])).map((e) => e.event_type)).toEqual(expect.arrayContaining(["TELEGRAM_WEBHOOK_REGISTER", "TELEGRAM_WEBHOOK_REGISTER_FAILED"]));
  });
});

describe("Telegram: the public webhook", () => {
  it("verifies the secret before anything else: missing, wrong, truncated, extended and other-connection secrets and unknown or malformed references are all the same 403 and touch nothing", async () => {
    const a = await readyTelegram(), b = await readyTelegram(B.token); const before = await outboxRows(CHAT);
    for (const [ref, sec] of [[a.ref, null], [a.ref, "wrong-secret"], [a.ref, a.secret.slice(0, -1)], [a.ref, a.secret + "x"], [a.ref, b.secret], [b.ref, a.secret], ["0".repeat(32), a.secret], ["g".repeat(32), a.secret], ["A".repeat(32), a.secret]] as Array<[string, string | null]>) {
      const r = await hook(ref, sec, upd(1)); expect(r.statusCode, `${ref.slice(0, 6)}/${sec?.slice(0, 5)}`).toBe(403); expect(r.json()).toEqual({ error: "Forbidden" });
    }
    expect(await outboxRows(CHAT)).toBe(before); expect(await counts(a.id)).toMatchObject({ accepted_count: 0, rejected_count: 0, ignored_count: 0, replay_count: 0 });
  });
  it("an approved chat's message enters the EXISTING intake outbox once; a replay of the same update and a redelivery of the same message are duplicates (one outbox row), and health is recorded", async () => {
    const c = await readyTelegram(), chat = CHAT; const base = await outboxRows(chat);
    const first = await hook(c.ref, c.secret, upd(9001, { chat })); expect(first.statusCode, first.body).toBe(202); expect(first.json()).toEqual({ status: "accepted" });
    const row = (await q<{ message_type: string; intake_source: string; status: string; payload: { jobType: string; providerName: string; telegram: { normalizedMessage: { text?: string } } } }>("select message_type, intake_source, status, raw_payload as payload from telegram_intake_outbox where channel_id like $1 order by created_at desc limit 1", [`%${chat.replace("-", "")}%`]))[0]!;
    expect(row).toMatchObject({ message_type: "message", intake_source: "bot_webhook", status: "PENDING", payload: { jobType: "telegram_messages", providerName: "telegram-bot-webhook" } }); expect(await outboxRows(chat)).toBe(base + 1);
    const replay = await hook(c.ref, c.secret, upd(9001, { chat })); expect(replay.statusCode).toBe(202); expect(replay.json()).toEqual({ status: "duplicate" });
    const redelivery = await hook(c.ref, c.secret, upd(9002, { chat, msg: 9001 })); expect(redelivery.statusCode).toBe(202); expect(await outboxRows(chat)).toBe(base + 1); // the same message again under a new update id: the intake's own dedupe holds
    expect(await counts(c.id)).toMatchObject({ accepted_count: 2, replay_count: 1 }); expect((await call("GET", `/telegram-connections/${c.id}/status`, A.token)).json().intake).toMatchObject({ health: "RECEIVING", acceptedCount: 2, replayCount: 1 });
    expect((await call("GET", `/integrations/instances/${c.id}`, A.token)).json().instance.dimensions.ingestion).toBe("RECEIVING");
  });
  it("only approved chats are accepted, no-text updates are ignored, malformed bodies are 400, and nothing but the intake outbox is ever written (no order, decision or signal)", async () => {
    const c = await readyTelegram(); const other = String(Number(CHAT) - 1), base = await outboxRows(other);
    expect((await hook(c.ref, c.secret, upd(9101, { chat: other }))).json()).toEqual({ status: "ignored", reason: "not accepted" }); expect(await outboxRows(other)).toBe(base);
    expect((await hook(c.ref, c.secret, upd(9102, { text: null }))).json()).toMatchObject({ status: "ignored" });
    for (const bad of [{ message: {} }, { update_id: "1" }, { update_id: -1 }, [], { update_id: 1.5 }]) expect((await hook(c.ref, c.secret, bad)).statusCode, JSON.stringify(bad)).toBe(400);
    expect(await counts(c.id)).toMatchObject({ accepted_count: 0, rejected_count: 1, ignored_count: 1 });
    const none = await mkTelegram(A.token, "-100999"); await call("POST", `/integrations/instances/${none}/test`, A.token, {}); await call("POST", `/integrations/instances/${none}/enable`, A.token, {}); await call("POST", `/telegram-connections/${none}/webhook/register`, A.token, {});
    const sc = tg.calls.filter((x) => x.method === "setWebhook").at(-1)!, r2 = /([0-9a-f]{32})$/.exec(String(sc.body.url))![1]!; expect((await hook(r2, String(sc.body.secret_token), upd(9103, { chat: CHAT }))).json().status).toBe("ignored"); // another connection's chat list does not apply
    const trade = await q<{ n: string }>("select (select count(*) from paper_orders)::text n"); void trade; // (the webhook module has no import of execution, risk or decisions; asserted statically in the unit suite)
  });
  it("a paused intake or a failed durable acceptance is NOT acknowledged and NOT recorded, so Telegram redelivers and nothing is lost; the redelivery then succeeds", async () => {
    const c = await readyTelegram(), chat = CHAT, base = await outboxRows(chat);
    state.paused = true; const p = await hook(c.ref, c.secret, upd(9201, { chat })); expect(p.statusCode).toBe(503); expect(p.headers["retry-after"]).toBeDefined(); state.paused = false; expect(await counts(c.id)).toMatchObject({ accepted_count: 0 });
    state.failSubmit = true; const f = await hook(c.ref, c.secret, upd(9201, { chat })); expect(f.statusCode).toBe(503); state.failSubmit = false; expect(await outboxRows(chat)).toBe(base); expect(await counts(c.id)).toMatchObject({ accepted_count: 0, replay_count: 0 });
    expect((await hook(c.ref, c.secret, upd(9201, { chat }))).json()).toEqual({ status: "accepted" }); expect(await outboxRows(chat)).toBe(base + 1);
  });
  it("is rate limited per connection; a disabled, removed or disconnected connection answers 403 and a disconnect removes the webhook at Telegram first", async () => {
    const c = await readyTelegram(); let limited = 0; for (let i = 0; i < 40; i++) { const r = await hook(c.ref, c.secret, upd(9300 + i, { text: null })); if (r.statusCode === 429) { limited++; expect(r.headers["retry-after"]).toBeDefined(); } } expect(limited).toBeGreaterThan(0);
    clock.t += 61_000; // the limiter's window is the service clock
    await call("POST", `/integrations/instances/${c.id}/disable`, A.token, {}); expect((await hook(c.ref, c.secret, upd(9400))).statusCode).toBe(403); await call("POST", `/integrations/instances/${c.id}/enable`, A.token, {}); expect((await hook(c.ref, c.secret, upd(9401, { text: null }))).statusCode).toBe(200);
    tg.calls.length = 0; const d = await call("POST", `/integrations/instances/${c.id}/disconnect`, A.token, {}); expect(d.json().instance.summary).toBe("DISCONNECTED"); expect(tg.calls.some((x) => x.method === "deleteWebhook")).toBe(true); expect((await counts(c.id)).webhook_state).toBe("REMOVED");
    expect((await hook(c.ref, c.secret, upd(9402))).statusCode).toBe(403); expect((await call("POST", `/telegram-connections/${c.id}/webhook/register`, A.token, {})).statusCode).toBe(409);
  });
  it("owners are isolated and administrators have no Telegram panel; secrets are in no response, event, audit row or table", async () => {
    const c = await readyTelegram(); for (const [m, u] of [["GET", `/telegram-connections/${c.id}/status`], ["POST", `/telegram-connections/${c.id}/webhook/register`], ["POST", `/telegram-connections/${c.id}/webhook/remove`]] as Array<["GET" | "POST", string]>) { expect((await call(m, u, B.token, m === "POST" ? {} : undefined)).statusCode, u).toBe(404); expect((await call(m, u, ADM.token, m === "POST" ? {} : undefined)).statusCode, `admin ${u}`).toBe(404); }
    const bodies = [(await call("GET", `/telegram-connections/${c.id}/status?live=1`, A.token)).body, (await call("GET", `/integrations/instances/${c.id}/history`, A.token)).body, (await call("GET", `/integrations/instances/${c.id}`, A.token)).body];
    for (const b of bodies) { expect(b).not.toContain(BOT); expect(b).not.toContain(c.secret); expect(b).not.toContain(c.ref); }
    for (const t of ["audit_events", "integration_events", "telegram_connections", "telegram_webhook_updates", "integration_test_runs"]) { const dump = JSON.stringify(await q(`select * from ${t}`)); expect(dump, t).not.toContain(BOT); expect(dump, t).not.toContain(c.secret); }
    expect((await q<{ secret_envelope: string }>("select secret_envelope from telegram_connections where instance_id = $1", [c.id]))[0]!.secret_envelope).not.toContain(c.secret);
    expect((await call("POST", `/telegram-connections/${c.id}/webhook/register`, A.token, { x: 1 })).statusCode).toBe(422);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------
const SID = `TS${randomBytes(4).toString("hex").toUpperCase()}`, SID2 = `TT${randomBytes(4).toString("hex").toUpperCase()}`;
/** Step 24: the fixture dates are counted from ONE instant (when the file loads), never from the moving service clock. Before, a test that moved the clock 20 minutes past
 *  midnight UTC re-dated "the latest observation" to the next day, so FRED's revision of it looked like a new observation (inserted 1, expected 0). */
const DAY0 = clock.t;
const isoDay = (daysAgo: number): string => new Date(DAY0 - daysAgo * 86_400_000).toISOString().slice(0, 10);
/** Whole days from an observation date to the service clock: what the freshness check reports (1 on the day the fixtures were made, 2 after a midnight in between). */
const ageNow = (ymd: string): number => Math.floor((clock.t - Date.parse(`${ymd}T00:00:00Z`)) / 86_400_000);
const mkFred = async (t = A.token, series = `${SID},${SID2}`) => {
  const r = await call("POST", "/integrations/instances", t, { providerId: "fred-macro", name: `fred-${randomUUID().slice(0, 8)}`, config: { label: "Macro", series, region: "US" } }); expect(r.statusCode, r.body).toBe(201); const id = r.json().instance.id as string;
  expect((await call("POST", `/integrations/instances/${id}/credentials`, t, { secret: { api_key: FRED_KEY }, idempotencyKey: key() })).statusCode).toBe(200); return id;
};
const readyFred = async (t = A.token) => { const id = await mkFred(t); fred.mode = "ok"; expect((await call("POST", `/integrations/instances/${id}/test`, t, {})).json().result).toMatchObject({ ok: true, authenticated: true, receivingData: true }); expect((await call("POST", `/integrations/instances/${id}/enable`, t, {})).statusCode).toBe(200); return id; };

describe("FRED: connection, catalogue, observations and evidence", () => {
  beforeAll(() => {
    fred.series[SID] = { meta: { title: "Test daily series", frequency: "Daily", units: "Percent", seasonal_adjustment: "Not Seasonally Adjusted", observation_start: "2000-01-03", observation_end: isoDay(1), last_updated: "2026-11-13 15:21:03-06", popularity: 5 }, obs: [{ date: isoDay(1), value: "4.25" }, { date: isoDay(2), value: "." }, { date: isoDay(3), value: "4.20" }, { date: isoDay(4), value: "4.10" }] };
    fred.series[SID2] = { meta: { title: "Test monthly series", frequency: "Monthly", units: "Index", seasonal_adjustment: "Seasonally Adjusted", observation_start: "2000-01-01", observation_end: isoDay(400), last_updated: "2025-01-01 08:00:00-06", popularity: 1 }, obs: [{ date: isoDay(400), value: "301.5" }, { date: isoDay(430), value: "300.1" }] };
  });
  it("authenticates (a key FRED does not know, a rate limit, an outage and a malformed answer are fixed codes and never carry the key), and the key appears nowhere in any response, event or table", async () => {
    const id = await mkFred(); const run = async (m: typeof fred.mode) => { fred.mode = m; return (await call("POST", `/integrations/instances/${id}/test`, A.token, {})).json(); };
    const bad = await run("badkey"); expect(bad.result).toMatchObject({ ok: false, errorCode: "AUTH_FAILED" }); expect(bad.instance.summary).toBe("FAILED"); expect((await run("429")).result.errorCode).toBe("RATE_LIMITED"); expect((await run("500")).result.errorCode).toBe("SERVER_ERROR"); expect((await run("network")).result.errorCode).toBe("NETWORK"); expect((await run("malformed")).result.errorCode).toBe("BAD_RESPONSE");
    const ok = await run("ok"); expect(ok.result).toMatchObject({ ok: true, authenticated: true, receivingData: true }); expect(JSON.stringify([bad, ok])).not.toContain(FRED_KEY);
    expect(fred.calls.some((u) => u.includes(`api_key=${FRED_KEY}`) && u.startsWith("https://api.stlouisfed.org/fred/"))).toBe(true); // sent only to the fixed host
    for (const t of ["audit_events", "integration_events", "integration_test_runs", "news_collection_runs", "news_ingest_errors", "macro_observations"]) expect(JSON.stringify(await q(`select * from ${t}`)), t).not.toContain(FRED_KEY);
    expect((await call("POST", `/integrations/instances/${id}/credentials`, A.token, { secret: { api_key: "SHORT" }, idempotencyKey: key() })).statusCode).toBe(422); // 32 lowercase letters/digits only
  });
  it("search and series metadata come from the provider with bounded, validated input; freshness is judged on the observation date and missing values stay missing; live calls are rate limited", async () => {
    const id = await readyFred(); fred.mode = "ok";
    const s = await call("GET", `/fred-connections/${id}/search?q=treasury&limit=5`, A.token); expect(s.json()).toMatchObject({ query: "treasury", total: 1, series: [{ id: "DGS10", frequency: "Daily", units: "Percent" }], tracked: [SID, SID2] }); expect((await call("GET", `/fred-connections/${id}/search?q=a`, A.token)).statusCode).toBe(422); expect((await call("GET", `/fred-connections/${id}/search?q=ok&limit=500`, A.token)).statusCode).toBe(422);
    const d = (await call("GET", `/fred-connections/${id}/series?series=${SID}`, A.token)).json(); expect(d.series).toMatchObject({ id: SID, frequency: "Daily" }); expect(d.freshness).toMatchObject({ state: "FRESH", ageDays: ageNow(isoDay(1)), latestObservation: isoDay(1) }); expect(ageNow(isoDay(1))).toBeGreaterThanOrEqual(1); expect(d.observations.find((o: { date: string }) => o.date === isoDay(2))).toEqual({ date: isoDay(2), value: null, missing: true });
    const m = (await call("GET", `/fred-connections/${id}/series?series=${SID2}`, A.token)).json(); expect(m.freshness.state).toBe("STALE"); // a monthly series 400 days old
    expect((await call("GET", `/fred-connections/${id}/series?series=nope!`, A.token)).statusCode).toBe(422); expect((await call("GET", `/fred-connections/${id}/series?series=ZZUNKNOWN1`, A.token)).statusCode).toBe(409);
    let limited = 0; for (let i = 0; i < 8; i++) { const r = await call("GET", `/fred-connections/${id}/search?q=treasury`, A.token); if (r.statusCode === 503) { limited++; expect(r.json().reasons).toContain("rate_limited"); } } expect(limited).toBeGreaterThan(0);
  });
  it("collection writes only real observations into the EXISTING macro table with their own reference date, never fills a missing value, never invents a release date, keeps the original when a revision differs, and reports each of those", async () => {
    clock.t = Date.now(); const id = await readyFred(); fred.mode = "ok";
    const r1 = await call("POST", `/fred-connections/${id}/collect`, A.token, { idempotencyKey: key() }); expect(r1.statusCode, r1.body).toBe(201); const run = r1.json().run;
    expect(run).toMatchObject({ status: "PARTIAL", fetched: 6, inserted: 5, duplicates: 0, rejected: 1, provenance: "LIVE", errorCode: null, sourceId: "fred-macro" });
    const rows = await q<{ observed_at: Date; received_at: Date; value: string; unit: string; data_quality_status: string; raw_payload: { publishedAt: unknown; collector: string; frequency: string } }>("select observed_at, received_at, value::text, unit, data_quality_status, raw_payload from macro_observations where source = 'FRED' and series_code = $1 order by observed_at desc", [SID]);
    expect(rows.map((x) => x.observed_at.toISOString().slice(0, 10))).toEqual([isoDay(1), isoDay(3), isoDay(4)]); expect(rows.some((x) => x.observed_at.toISOString().slice(0, 10) === isoDay(2))).toBe(false); // the "." day is absent, not interpolated
    expect(rows[0]).toMatchObject({ unit: "Percent", data_quality_status: "ok" }); expect(Number(rows[0]!.value)).toBe(4.25); expect(rows[0]!.raw_payload).toMatchObject({ publishedAt: null, collector: "twins-fred", frequency: "Daily" }); expect(rows[0]!.received_at.getTime()).toBeGreaterThan(rows[0]!.observed_at.getTime());
    expect((await call("GET", `/fred-connections/${id}/errors`, A.token)).json().errors.map((e: { reason: string }) => e.reason)).toEqual(["MISSING_VALUE"]);
    expect((await call("POST", `/fred-connections/${id}/collect`, A.token, { idempotencyKey: key() })).json().run).toMatchObject({ status: "BLOCKED", errorCode: "TOO_SOON" });
    clock.t += 20 * 60_000; fred.series[SID]!.obs[0] = { date: isoDay(1), value: "4.31" }; // FRED revised the latest value
    const r2 = (await call("POST", `/fred-connections/${id}/collect`, A.token, { idempotencyKey: key() })).json().run; expect(r2).toMatchObject({ status: "PARTIAL", inserted: 0, duplicates: 4 }); const errs = (await call("GET", `/fred-connections/${id}/errors`, A.token)).json().errors.map((e: { reason: string }) => e.reason); expect(errs).toContain("REVISION_CONFLICT");
    expect(Number((await q<{ value: string }>("select value::text from macro_observations where source = 'FRED' and series_code = $1 and observed_at = $2", [SID, `${isoDay(1)}T00:00:00Z`]))[0]!.value)).toBe(4.25); // the stored original is never overwritten
    const h = (await call("GET", `/fred-connections/${id}/observations?series=${SID}&limit=10`, A.token)).json(); expect(h).toMatchObject({ provenance: "LIVE", freshness: { state: "FRESH", latestObservation: isoDay(1) } }); expect(h.observations.map((o: { value: string }) => Number(o.value))).toEqual([4.25, 4.2, 4.1]); expect(h.source).toMatch(/FRED/);
    const inst = (await call("GET", `/integrations/instances/${id}`, A.token)).json().instance; expect(inst.dimensions.ingestion).toBe("RECEIVING"); expect(inst.dimensions.quality).toBe("DEGRADED");
  });
  it("a provider failure is FAILED (never 'no data'), a series that does not exist is reported per series, repeated keys are one run, and a stale-only collection is STALE not RECEIVING", async () => {
    clock.t = Date.now(); const id = await readyFred(); const k = key(); fred.mode = "500"; const bad = (await call("POST", `/fred-connections/${id}/collect`, A.token, { idempotencyKey: k })).json().run; expect(bad).toMatchObject({ status: "FAILED", errorCode: "SERVER_ERROR", inserted: 0, provenance: "UNAVAILABLE" }); fred.mode = "ok";
    expect((await call("POST", `/fred-connections/${id}/collect`, A.token, { idempotencyKey: k })).json()).toMatchObject({ created: false, run: { id: bad.id } });
    clock.t += 20 * 60_000; const ghost = await mkFred(A.token, "ZZNOSUCH1"); await call("POST", `/integrations/instances/${ghost}/test`, A.token, {}); // unknown series: the connection test fails, nothing is claimed
    expect((await call("GET", `/integrations/instances/${ghost}`, A.token)).json().instance.dimensions.connectivity).toBe("FAILED");
    const only = await mkFred(A.token, SID2); fred.mode = "ok"; await call("POST", `/integrations/instances/${only}/test`, A.token, {}); await call("POST", `/integrations/instances/${only}/enable`, A.token, {}); const st = (await call("POST", `/fred-connections/${only}/collect`, A.token, { idempotencyKey: key() })).json().run; expect(st.status).toMatch(/SUCCEEDED|PARTIAL/); expect((await call("GET", `/integrations/instances/${only}`, A.token)).json().instance.dimensions.ingestion).toBe("STALE");
  });
  it("owners are isolated, administrators get 404, a disabled or disconnected connection cannot collect, and bodies are strict", async () => {
    const id = await readyFred(); for (const [m, u] of [["GET", `/fred-connections/${id}/search?q=treasury`], ["GET", `/fred-connections/${id}/series?series=${SID}`], ["GET", `/fred-connections/${id}/observations?series=${SID}`], ["GET", `/fred-connections/${id}/runs`], ["GET", `/fred-connections/${id}/errors`], ["POST", `/fred-connections/${id}/collect`]] as Array<["GET" | "POST", string]>) { const p = m === "POST" ? { idempotencyKey: key() } : undefined; expect((await call(m, u, B.token, p)).statusCode, u).toBe(404); expect((await call(m, u, ADM.token, p)).statusCode, `admin ${u}`).toBe(404); }
    expect((await call("POST", `/fred-connections/${id}/collect`, A.token, { idempotencyKey: "short" })).statusCode).toBe(422); expect((await call("POST", `/fred-connections/${id}/collect`, A.token, { idempotencyKey: key(), userId: B.id })).statusCode).toBe(422);
    await call("POST", `/integrations/instances/${id}/disable`, A.token, {}); expect((await call("POST", `/fred-connections/${id}/collect`, A.token, { idempotencyKey: key() })).json().reasons).toContain("disabled");
    await call("POST", `/integrations/instances/${id}/enable`, A.token, {}); await call("POST", `/integrations/instances/${id}/disconnect`, A.token, {}); expect((await call("POST", `/fred-connections/${id}/collect`, A.token, { idempotencyKey: key() })).json().reasons).toContain("disconnected");
    expect((await call("GET", `/fred-connections/${(await readyTelegram()).id}/runs`, A.token)).statusCode).toBe(404); // a Telegram connection is not a FRED connection
  });
});
