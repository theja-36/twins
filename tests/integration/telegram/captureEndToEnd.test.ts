/**
 * ADR-030 END TO END across process boundaries, on real PostgreSQL. MOCK: only Telegram itself (a scripted fake TDLib inside the REAL capture client modules). REAL: the capture client's
 * HTTP to TWINS (internal ingest + control endpoints, the internal token), the API's validation and registry gate, the durable intake outbox, the worker's pipeline, the signal parser,
 * the news evidence ledger, the entity annotation, the Hub routes and the audit trail.
 *   1. an administrator registers a SIGNAL channel (by id) and a NEWS channel (by @username); the capture client verifies both through the control channel (the username is resolved
 *      to its chat id) and TWINS makes them ACTIVE; the client then watches exactly those chats;
 *   2. live messages: the signal message becomes an options claim; the news message (a photo with a caption, forwarded from another channel) becomes news evidence with its t.me
 *      reference, Telegram's publication time, media metadata and forward origin, annotated with entities and an event; its EDIT becomes a second evidence row linked to the original;
 *      a message from an unregistered chat never leaves the client;
 *   3. an administrator's bounded history import runs through the control channel and the same ingest path; the channel's figures in the Hub are the ledgers' real counts.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { seedFinancialReference } from "../../../packages/entities/src/index";
import { createRegistryIntakePolicy, PgIntakeOutbox } from "../../../packages/ingestion/src/index";
import { createTelegramIntakePolicy } from "../../../adapters/telegram/src/index";
import { createStructuredLogger } from "../../../packages/shared/src/index";
import { createIntakeService } from "../../../apps/api/src/intakeService";
import { DEFAULT_CAPTURE_CAPS, registerInternalIngest } from "../../../apps/api/src/internalIngest";
import { registerInternalCapture } from "../../../apps/api/src/internalCapture";
import { createTelegramChannelService, registerTelegramChannelRoutes } from "../../../apps/api/src/telegramChannelsApi";
import { processSignalQueueJob } from "../../../services/worker/src/index";
import { closeClients, db, owner } from "../support/tradingPipeline";

const run = promisify(execFile);
const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const TOKEN = randomBytes(24).toString("hex"), silent = createStructuredLogger(() => undefined), queued: string[] = [];
const chatNo = () => `-100${String(Math.floor(1e9 + Math.random() * 8.9e9))}`;
const SIGNAL = chatNo(), NEWS = chatNo(), STRANGER = chatNo(), NAME = `e2e${randomBytes(5).toString("hex")}`, NOW = Math.floor(Date.now() / 1000);
let app: ReturnType<typeof Fastify>, base = "", ADM: { id: string; token: string };
const q = async <T = Record<string, unknown>>(text: string, args: unknown[] = []): Promise<T[]> => ((await (await owner()).query(text, args)).rows as T[]);
const hub = (method: "GET" | "POST", url: string, payload?: unknown) => app.inject({ method, url, headers: { authorization: `Bearer ${ADM.token}` }, ...(payload !== undefined ? { payload: payload as object } : {}) });
async function client(step: "verify" | "live" | "backfill"): Promise<{ watching?: string[]; controlResults: string[]; delivered: number; rejected: number; sentRequests: string[]; historyRequests?: number }> {
  const { stdout } = await run("python3", ["-E", "-s", "-B", "services/telegram-capture/tests/e2e_harness.py", step], { timeout: 60_000, env: {
    PATH: process.env["PATH"] ?? "", E2E_SIGNAL_CHAT: SIGNAL, E2E_NEWS_CHAT: NEWS, E2E_STRANGER_CHAT: STRANGER, E2E_NEWS_USERNAME: NAME, E2E_NOW: String(NOW), E2E_TOKEN: TOKEN,
    E2E_INGEST_URL: `${base}/internal/ingest/telegram-user`, LIVE_TRADING: "false", TRADING_MODE: "paper" } });
  return JSON.parse(stdout.trim().split("\n").at(-1) as string);
}
/** The worker drains what the API accepted (the real outbox job path). */
async function drain(): Promise<void> {
  while (queued.length) {
    const outboxId = queued.shift() as string;
    await processSignalQueueJob({ id: `e2e-${outboxId}`, data: { jobType: "telegram_outbox", outboxId } } as never, "e2e", db, { logger: silent, intakePolicy: createRegistryIntakePolicy(db as never, createTelegramIntakePolicy({ allowedChatIds: "", optionsOnly: "false" }), { ttlMs: 0 }) });
  }
}

beforeAll(async () => {
  const o = await owner(); const id = randomUUID();
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [id, `${id}@example.invalid`]); await o.query("commit");
  const t = newSessionToken(); await store.createSession({ userId: id as never, tokenHash: hashSessionToken(t), createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000) }); ADM = { id, token: t };
  await o.query("update telegram_channels set state = 'REMOVED', state_changed_at = now() where state <> 'REMOVED'"); // platform-wide registry: earlier test channels retired (never deleted)
  await seedFinancialReference(db as never, []);
  app = Fastify();
  registerInternalIngest(app, { token: TOKEN, policy: createRegistryIntakePolicy(db as never, createTelegramIntakePolicy({ allowedChatIds: "", optionsOnly: "false" }), { ttlMs: 0 }), log: silent,
    intake: createIntakeService({ outbox: new PgIntakeOutbox(db as never), enqueue: async (outboxId) => { queued.push(outboxId); } }), exchange: "NSE", instrumentType: "equity", caps: DEFAULT_CAPTURE_CAPS, requestBudgetMs: 10_000 });
  registerInternalCapture(app, { token: TOKEN, db: db as never, log: silent });
  registerTelegramChannelRoutes(app, { auth, service: createTelegramChannelService(db as never) });
  base = await app.listen({ port: 0, host: "127.0.0.1" });
}, 60_000);
afterAll(async () => { await app.close(); await closeClients(); });

describe("Telegram end to end: registry → capture client → API → outbox → worker → ledgers", () => {
  let signalId = "", newsId = "";
  it("1. registration and verification through the control channel; the client then watches exactly the active channels", async () => {
    const s = await hub("POST", "/integrations/telegram/channels", { channel: SIGNAL, purpose: "SIGNAL" }), n = await hub("POST", "/integrations/telegram/channels", { channel: `@${NAME}`, purpose: "NEWS" });
    expect([s.statusCode, n.statusCode]).toEqual([200, 200]); signalId = s.json().channel.id; newsId = n.json().channel.id;
    const r = await client("verify");
    expect(r.controlResults).toEqual(["OK", "OK"]); expect(r.rejected).toBe(0);
    expect(r.watching).toEqual([NEWS, SIGNAL].sort());
    expect(r.sentRequests).toEqual(expect.arrayContaining(["getChat", "getSupergroup", "searchPublicChat"]));
    const list = (await hub("GET", "/integrations/telegram/channels")).json();
    expect(list.channels.find((c: { id: string }) => c.id === newsId)).toMatchObject({ state: "ACTIVE", chatId: NEWS, username: NAME, purpose: "NEWS" });
    expect(list.channels.find((c: { id: string }) => c.id === signalId)).toMatchObject({ state: "ACTIVE", chatId: SIGNAL, purpose: "SIGNAL" });
    expect(list.capture).toMatchObject({ status: "CONNECTED", clientVersion: "capture-e2e" });
  }, 120_000);

  it("2. live messages: the signal reaches the parser; the news message and its edit become versioned, annotated evidence; an unregistered chat never leaves the client", async () => {
    const r = await client("live");
    expect(r.delivered).toBe(3); expect(r.rejected).toBe(0); // signal, news, the edit; not the stranger
    expect(queued.length).toBe(3);
    await drain();
    expect((await q("select count(*)::int n from telegram_intake_outbox where channel_id = $1", [`tg_chat_${STRANGER}`]))[0]!["n"]).toBe(0);
    const claims = await q<{ result_kind: string }>("select c.result_kind from options_claims c join telegram_messages m on m.id = c.telegram_message_id join telegram_sources s on s.id = m.telegram_source_id where s.chat_id = $1", [SIGNAL]);
    expect(claims.map((c) => c.result_kind)).toEqual(["claim"]);
    expect((await q("select count(*)::int n from options_claims c join telegram_messages m on m.id = c.telegram_message_id join telegram_sources s on s.id = m.telegram_source_id where s.chat_id = $1", [NEWS]))[0]!["n"]).toBe(0);
    const ev = await q<{ id: string; source_url: string; headline: string; source_timestamp: Date; news_event_id: string | null; raw_payload: Record<string, unknown> }>(
      "select e.id, e.source_url, e.headline, e.source_timestamp, e.news_event_id, e.raw_payload from news_evidence e join news_sources s on s.id = e.news_source_id where s.name = $1 order by e.received_at", [`telegram:${NEWS}`]);
    expect(ev).toHaveLength(2);
    expect(ev[0]).toMatchObject({ source_url: `https://t.me/${NAME}/201`, headline: "RBI keeps the repo rate unchanged" });
    expect(ev[0]!.source_timestamp.getTime()).toBe((NOW - 3600) * 1000);
    expect(ev[0]!.news_event_id).not.toBeNull();
    expect(ev[0]!.raw_payload).toMatchObject({ collector: "telegram-capture", verification: "UNVERIFIED", media: { kind: "photo" }, forward: { kind: "channel", messageId: 55 } });
    expect(ev[1]).toMatchObject({ source_url: `https://t.me/${NAME}/201?edit=${NOW - 600}`, headline: "RBI keeps the repo rate unchanged at 5.5%", raw_payload: { versionOf: ev[0]!.id } });
    expect((await q("select e.canonical_name n from entity_relationships r join entities e on e.id = r.object_id where r.subject_type = 'news_evidence' and r.subject_id = $1", [ev[0]!.id])).map((x) => x["n"])).toEqual(expect.arrayContaining(["Reserve Bank of India"]));
  }, 120_000);

  it("3. a bounded history import requested in the Hub runs through the control channel; the Hub shows the ledgers' real counts; everything is audited", async () => {
    expect((await hub("POST", `/integrations/telegram/channels/${newsId}/backfill`, { maxMessages: 10, maxDays: 2 })).statusCode).toBe(200);
    const r = await client("backfill");
    expect(r.controlResults).toEqual(["RUNNING", "DONE"]); expect(r.historyRequests).toBeGreaterThanOrEqual(1); expect(r.rejected).toBe(0);
    await drain();
    const detail = (await hub("GET", `/integrations/telegram/channels/${newsId}`)).json();
    expect(detail.channel.backfill).toMatchObject({ state: "DONE", result: { read: 10, sent: 10 } });
    expect(detail.channel.stats).toMatchObject({ newsEvidence: 12, messages: 12 });
    expect(detail.history.map((h: { event: string }) => h.event)).toEqual(expect.arrayContaining(["TELEGRAM_CHANNEL_ADDED", "TELEGRAM_CHANNEL_VERIFIED", "TELEGRAM_CHANNEL_BACKFILL_REQUESTED", "TELEGRAM_CHANNEL_BACKFILL"]));
    const sig = (await hub("GET", `/integrations/telegram/channels/${signalId}`)).json().channel.stats;
    expect(sig).toMatchObject({ messages: 1, claimsParsed: 1, newsEvidence: 0 });
    expect((await q("select count(*)::int n from news_evidence e join news_sources s on s.id = e.news_source_id where s.name = $1", [`telegram:${SIGNAL}`]))[0]!["n"]).toBe(0);
  }, 120_000);
});
