/**
 * ADR-030 (complete data integration) against REAL PostgreSQL with the REAL worker path, the real Hub routes and the real internal capture endpoints. Telegram itself is never contacted:
 * the capture client's side is played by HTTP calls to the internal endpoints (exactly what services/telegram-capture sends), and messages enter as the internal endpoint queues them.
 * MOCK vs REAL: everything here is a controlled fixture; no real Telegram channel, account or message is involved.
 * Proves:
 *   1. the channel registry's rules (purpose for life, chat id set once, removed stays removed, one live registration per chat, never deleted) and the administrator-only Hub routes;
 *   2. the capture client's control channel: token, proxy-header refusal, watch list = ACTIVE channels, verification (OK -> ACTIVE; refusal -> ACCESS_DENIED; duplicate chat), history import
 *      bookkeeping, capture status shown in the Hub, every result audited;
 *   3. the worker: a SIGNAL channel's message reaches the signal parser (claim); a NEWS channel's message becomes news EVIDENCE (t.me reference, original publication time, annotated
 *      with entities and an event) and never a claim; an edit is a NEW evidence row linked to the original; the options-only gate does not apply to news; a paused channel is not ingested;
 *   4. the exporter classes Telegram news UNVERIFIED (never official by name) and two Telegram channels never corroborate each other;
 *   5. the shared source monitoring reports the real counts.
 */
import { randomBytes, randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { seedFinancialReference } from "../../../packages/entities/src/index";
import { buildLedgerNews, verificationOf } from "../../../packages/agents/src/index";
import { createTelegramChannelService, registerTelegramChannelRoutes } from "../../../apps/api/src/telegramChannelsApi";
import { registerInternalCapture } from "../../../apps/api/src/internalCapture";
import { processTelegramJob } from "../../../services/worker/src/index";
import { createTelegramIntakePolicy, normalizeUserCaptureMessage, type UserCaptureMessage } from "../../../adapters/telegram/src/index";
import { createRegistryIntakePolicy } from "../../../packages/ingestion/src/index";
import { createStructuredLogger } from "../../../packages/shared/src/index";
import { closeClients, db, owner } from "../support/tradingPipeline";

const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const CAP_TOKEN = randomBytes(24).toString("hex");
const silent = createStructuredLogger(() => undefined);
let app: ReturnType<typeof Fastify>, ADM: { id: string; token: string }, TR: { id: string; token: string };
const mkUser = async (role: "TRADER" | "ADMIN") => { const id = randomUUID(), o = await owner(); await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, true)", [id, `${id}@example.invalid`, role]); await o.query("commit"); const t = newSessionToken(); await store.createSession({ userId: id as never, tokenHash: hashSessionToken(t), createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000) }); return { id, token: t }; };
const call = (method: "GET" | "POST", url: string, token?: string, payload?: unknown, headers: Record<string, string> = {}) => app.inject({ method, url, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const capture = (method: "GET" | "POST", url: string, payload?: unknown, headers: Record<string, string> = {}) => call(method, url, CAP_TOKEN, payload, headers);
const q = async <T = Record<string, unknown>>(text: string, args: unknown[] = []): Promise<T[]> => ((await (await owner()).query(text, args)).rows as T[]);
const freshChat = (): string => `-100${String(Math.floor(1e9 + Math.random() * 8.9e9))}`;
const NOW_S = () => Math.floor(Date.now() / 1000);

function messageJob(chat: string, message: UserCaptureMessage) {
  const normalized = normalizeUserCaptureMessage({ id: Number(chat), type: "channel" }, message);
  if (!normalized) throw new Error("fixture must have text");
  return { id: `dp-${randomUUID()}`, data: JSON.parse(JSON.stringify({ jobType: "telegram_messages", providerName: "telegram-user-capture",
    telegram: { params: { channelIdentifier: normalized.channelIdentifier }, normalizedMessage: normalized, exchange: "NSE", instrumentType: "equity", capture: { captureMethod: "api_live", observedAt: new Date().toISOString() } } })) } as never;
}
/** The worker's own default: the environment allowlist (here: none) OR the registry's ACTIVE channels. */
const registryPolicy = (optionsOnly = false) => createRegistryIntakePolicy(db as never, createTelegramIntakePolicy({ allowedChatIds: "", optionsOnly: optionsOnly ? "true" : "false" }), { ttlMs: 0 });
const runJob = (job: never, optionsOnly = false) => processTelegramJob(job, "dp", db, { logger: silent, intakePolicy: registryPolicy(optionsOnly) });
async function activeChannel(purpose: "SIGNAL" | "NEWS", username: string | null = null): Promise<{ id: string; chat: string }> {
  const chat = freshChat(), add = await call("POST", "/integrations/telegram/channels", ADM.token, { channel: chat, purpose });
  expect(add.statusCode, add.body).toBe(200); const id = add.json().channel.id as string;
  if (username) await (await owner()).query("update telegram_channels set username = $2 where id = $1", [id, username]);
  const r = await capture("POST", "/internal/capture/results", { kind: "VERIFY", channelId: id, outcome: "OK", chatId: chat, title: `${purpose} channel`, isChannel: true, isMember: true, hasProtectedContent: false });
  expect(r.json()).toMatchObject({ result: "RECORDED", state: "ACTIVE" });
  return { id, chat };
}

beforeAll(async () => {
  app = Fastify(); registerTelegramChannelRoutes(app, { auth, service: createTelegramChannelService(db as never) }); registerInternalCapture(app, { token: CAP_TOKEN, db: db as never, log: silent }); await app.ready();
  [ADM, TR] = [await mkUser("ADMIN"), await mkUser("TRADER")];
  // the registry is platform-wide (one Telegram account per deployment, at most 50 live channels): channels left by an earlier run of this file are retired (REMOVED, never deleted)
  await (await owner()).query("update telegram_channels set state = 'REMOVED', state_changed_at = now() where state <> 'REMOVED'");
  await seedFinancialReference(db as never, []);
});
afterAll(async () => { await app.close(); await closeClients(); });

describe("1. the channel registry and the administrator-only Hub routes", () => {
  it("a trader gets NOT_FOUND; an administrator registers by id, @username or t.me link; a chat is a signal OR a news channel, never both; bad input is refused", async () => {
    expect((await call("GET", "/integrations/telegram/channels", TR.token)).statusCode).toBe(404);
    expect((await call("POST", "/integrations/telegram/channels", TR.token, { channel: freshChat(), purpose: "NEWS" })).statusCode).toBe(404);
    expect((await call("GET", "/integrations/telegram/channels")).statusCode).toBe(401);
    const chat = freshChat(), name = `tw${randomBytes(4).toString("hex")}`;
    const a = await call("POST", "/integrations/telegram/channels", ADM.token, { channel: chat, purpose: "SIGNAL", note: "the desk's main channel" });
    expect(a.statusCode, a.body).toBe(200); expect(a.json().channel).toMatchObject({ chatId: chat, purpose: "SIGNAL", state: "PENDING_VERIFICATION", sourceClass: "UNVERIFIED", verifyPending: true });
    expect((await call("POST", "/integrations/telegram/channels", ADM.token, { channel: chat, purpose: "NEWS" })).json()).toMatchObject({ reasons: ["duplicate"] });
    expect((await call("POST", "/integrations/telegram/channels", ADM.token, { channel: `https://t.me/${name}`, purpose: "NEWS" })).json().channel).toMatchObject({ username: name, chatId: null, purpose: "NEWS" });
    for (const bad of ["RBI official", "-42", "@ab", "https://evil.example/x", "t.me/+invitehash"]) expect((await call("POST", "/integrations/telegram/channels", ADM.token, { channel: bad, purpose: "NEWS" })).statusCode, bad).toBe(422);
    expect((await call("POST", "/integrations/telegram/channels", ADM.token, { channel: freshChat(), purpose: "BOTH" })).statusCode).toBe(422);
    expect((await q("select count(*)::int n from audit_events where entity_type = 'telegram_channel' and event_type = 'TELEGRAM_CHANNEL_ADDED' and entity_id = $1", [a.json().channel.id]))[0]!["n"]).toBe(1);
  });
  it("the database holds the rules: purpose and creation fixed, chat id set once, a removed channel stays removed, nothing is deleted", async () => {
    const { id, chat } = await activeChannel("SIGNAL"), o = await owner();
    const refused = async (text: string, args: unknown[]) => { await o.query("begin"); try { await o.query(text, args); return "allowed"; } catch (e) { return (e as { code?: string }).code ?? "error"; } finally { await o.query("rollback"); } };
    expect(await refused("update telegram_channels set purpose = 'NEWS' where id = $1", [id])).toBe("23514");
    expect(await refused("update telegram_channels set chat_id = $2 where id = $1", [id, freshChat()])).toBe("23514");
    expect(await refused("delete from telegram_channels where id = $1", [id])).toBe("23514");
    expect(await refused("truncate telegram_channels", [])).not.toBe("allowed");
    const st = (action: string, note?: string) => call("POST", `/integrations/telegram/channels/${id}/state`, ADM.token, { action, ...(note ? { note } : {}) });
    expect((await st("resume")).json()).toMatchObject({ reasons: ["bad_state"] });
    expect((await st("pause")).json()).toMatchObject({ previousState: "ACTIVE", channel: { state: "PAUSED" } });
    expect((await st("resume")).json().channel.state).toBe("ACTIVE");
    expect((await st("remove")).statusCode).toBe(422); // a reason is required
    expect((await st("remove", "registered by mistake")).json().channel.state).toBe("REMOVED");
    expect(await refused("update telegram_channels set state = 'ACTIVE' where id = $1", [id])).toBe("23514");
    expect((await call("POST", "/integrations/telegram/channels", ADM.token, { channel: chat, purpose: "NEWS" })).statusCode).toBe(200); // registered again (as news): the old row is kept as history
    const history = (await call("GET", `/integrations/telegram/channels/${id}`, ADM.token)).json().history as Array<{ event: string; by: string }>;
    expect(history.map((h) => h.event)).toEqual(expect.arrayContaining(["TELEGRAM_CHANNEL_ADDED", "TELEGRAM_CHANNEL_VERIFIED", "TELEGRAM_CHANNEL_STATE"]));
  });
});

describe("2. the capture client's control channel (internal, token-protected)", () => {
  it("refuses a wrong token and anything that came through a proxy; records the client's status; lists ACTIVE channels to watch and pending tasks", async () => {
    expect((await call("GET", "/internal/capture/tasks", "wrong-token")).statusCode).toBe(401);
    expect((await capture("GET", "/internal/capture/tasks", undefined, { "x-forwarded-for": "1.2.3.4" })).statusCode).toBe(404);
    const { chat } = await activeChannel("NEWS"), pending = await call("POST", "/integrations/telegram/channels", ADM.token, { channel: freshChat(), purpose: "SIGNAL" });
    const t = await capture("GET", "/internal/capture/tasks?auth=READY&version=capture-2&watching=3");
    expect(t.statusCode).toBe(200);
    expect(t.json().watch).toEqual(expect.arrayContaining([{ chatId: chat, purpose: "NEWS" }]));
    expect((t.json().tasks as Array<{ channelId: string; kind: string }>).some((x) => x.channelId === pending.json().channel.id && x.kind === "VERIFY")).toBe(true);
    expect((await call("GET", "/integrations/telegram/channels", ADM.token)).json().capture).toMatchObject({ authorizationState: "READY", clientVersion: "capture-2", channelsWatched: 3, status: "CONNECTED" });
    await capture("GET", "/internal/capture/tasks?auth=FLOOD_WAIT&floodUntil=" + String(NOW_S() + 600) + "&error=FLOOD_WAIT");
    expect((await call("GET", "/integrations/telegram/channels", ADM.token)).json().capture.status).toBe("FLOOD_WAIT");
    await capture("GET", "/internal/capture/tasks?auth=READY");
  });
  it("a refused verification is ACCESS_DENIED with its code; a chat already registered for another channel is refused; a history import is bounded and audited", async () => {
    const add = await call("POST", "/integrations/telegram/channels", ADM.token, { channel: freshChat(), purpose: "SIGNAL" }), id = add.json().channel.id as string;
    expect((await capture("POST", "/internal/capture/results", { kind: "VERIFY", channelId: id, outcome: "NOT_A_MEMBER", chatId: add.json().channel.chatId })).json()).toMatchObject({ state: "ACCESS_DENIED" });
    expect((await call("GET", `/integrations/telegram/channels/${id}`, ADM.token)).json().channel).toMatchObject({ state: "ACCESS_DENIED", lastErrorCode: "VERIFY_NOT_A_MEMBER" });
    expect((await call("POST", `/integrations/telegram/channels/${id}/verify`, ADM.token, {})).json().channel.state).toBe("PENDING_VERIFICATION"); // asked again
    const { chat } = await activeChannel("SIGNAL"), byName = await call("POST", "/integrations/telegram/channels", ADM.token, { channel: `@tw${randomBytes(4).toString("hex")}`, purpose: "NEWS" });
    expect((await capture("POST", "/internal/capture/results", { kind: "VERIFY", channelId: byName.json().channel.id, outcome: "OK", chatId: chat })).json()).toMatchObject({ result: "DUPLICATE", state: "ACCESS_DENIED" });
    const news = await activeChannel("NEWS");
    expect((await call("POST", `/integrations/telegram/channels/${news.id}/backfill`, ADM.token, { maxMessages: 900, maxDays: 3 })).statusCode).toBe(422);
    expect((await call("POST", `/integrations/telegram/channels/${news.id}/backfill`, ADM.token, { maxMessages: 120, maxDays: 7 })).json().channel.backfill).toMatchObject({ state: "REQUESTED", maxMessages: 120, maxDays: 7 });
    expect((await call("POST", `/integrations/telegram/channels/${news.id}/backfill`, ADM.token, { maxMessages: 10, maxDays: 1 })).json()).toMatchObject({ reasons: ["bad_state"] });
    const tasks = (await capture("GET", "/internal/capture/tasks")).json().tasks as Array<{ channelId: string; kind: string; maxMessages?: number }>;
    expect(tasks.find((x) => x.channelId === news.id && x.kind === "BACKFILL")).toMatchObject({ maxMessages: 120, chatId: news.chat });
    expect((await capture("POST", "/internal/capture/results", { kind: "BACKFILL", channelId: news.id, state: "RUNNING" })).json().state).toBe("RUNNING");
    expect((await capture("POST", "/internal/capture/results", { kind: "BACKFILL", channelId: news.id, state: "DONE", read: 120, sent: 118, skipped: 2, duplicates: 5 })).json().state).toBe("DONE");
    expect((await capture("POST", "/internal/capture/results", { kind: "BACKFILL", channelId: news.id, state: "DONE" })).statusCode).toBe(409); // nothing pending any more
    expect((await q("select metadata from audit_events where entity_id = $1 and event_type = 'TELEGRAM_CHANNEL_BACKFILL' order by chain_index desc limit 1", [news.id]))[0]!["metadata"]).toMatchObject({ state: "DONE", read: 120, sent: 118 });
  });
});

describe("3. the worker: signal channels to the parser, news channels to the evidence ledger", () => {
  it("a SIGNAL channel's message reaches the existing signal parser (an options claim); a PAUSED channel is not ingested", async () => {
    const { id, chat } = await activeChannel("SIGNAL"), mid = Math.floor(Math.random() * 1e8) + 1;
    const r = await runJob(messageJob(chat, { id: mid, date: NOW_S() - 60, text: "BUY NIFTY 24500 CE 27 NOV 2026 ABOVE 120 SL 90 TGT 150" }));
    expect(r.outcome).not.toBe("chat_not_approved"); expect(r.outcome).not.toMatch(/^news_/);
    expect((await q("select c.result_kind from options_claims c join telegram_messages m on m.id = c.telegram_message_id join telegram_sources s on s.id = m.telegram_source_id where s.chat_id = $1", [chat])).length).toBe(1);
    await call("POST", `/integrations/telegram/channels/${id}/state`, ADM.token, { action: "pause" });
    expect((await runJob(messageJob(chat, { id: mid + 1, date: NOW_S() - 30, text: "BUY NIFTY 24600 CE 27 NOV 2026 ABOVE 100 SL 80 TGT 140" }))).outcome).toBe("chat_not_approved");
  });
  it("a NEWS channel's message becomes news evidence (t.me reference, original time, entities and event), never a claim; an edit is a new row linked to the original; options-only does not block news", async () => {
    const name = `tw${randomBytes(5).toString("hex")}`, { chat } = await activeChannel("NEWS", name), mid = Math.floor(Math.random() * 1e8) + 1, posted = NOW_S() - 3600;
    const first = await runJob(messageJob(chat, { id: mid, date: posted, text: "RBI keeps the repo rate unchanged\nThe Monetary Policy Committee voted to hold.", media: { kind: "photo" }, forward: { kind: "channel", chatId: Number(freshChat()), messageId: 77 } }), true);
    expect(first.outcome).toBe("news_evidence_recorded");
    const ev = await q<{ id: string; source_url: string; headline: string; body_excerpt: string; source_timestamp: Date; news_event_id: string | null; raw_payload: Record<string, unknown> }>(
      "select e.id, e.source_url, e.headline, e.body_excerpt, e.source_timestamp, e.news_event_id, e.raw_payload from news_evidence e join news_sources s on s.id = e.news_source_id where s.name = $1 order by e.received_at", [`telegram:${chat}`]);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ source_url: `https://t.me/${name}/${mid}`, headline: "RBI keeps the repo rate unchanged", body_excerpt: "The Monetary Policy Committee voted to hold." });
    expect(ev[0]!.source_timestamp.getTime()).toBe(posted * 1000);
    expect(ev[0]!.news_event_id).not.toBeNull(); // annotated: entities and an event
    expect(ev[0]!.raw_payload).toMatchObject({ collector: "telegram-capture", verification: "UNVERIFIED", version: 0, media: { kind: "photo" }, forward: { kind: "channel", messageId: 77 } });
    expect((await q("select e.canonical_name n from entity_relationships r join entities e on e.id = r.object_id where r.subject_type = 'news_evidence' and r.subject_id = $1", [ev[0]!.id])).map((x) => x["n"])).toEqual(expect.arrayContaining(["Reserve Bank of India"]));
    expect((await q("select count(*)::int n from options_claims c join telegram_messages m on m.id = c.telegram_message_id join telegram_sources s on s.id = m.telegram_source_id where s.chat_id = $1", [chat]))[0]!["n"]).toBe(0);
    // the same message again: a duplicate, no second row
    expect((await runJob(messageJob(chat, { id: mid, date: posted, text: "RBI keeps the repo rate unchanged\nThe Monetary Policy Committee voted to hold." }))).outcome).toBe("news_evidence_duplicate");
    // an edit: a NEW evidence row (?edit=<unix>), the original untouched, linked by versionOf
    const edited = NOW_S() - 600;
    expect((await runJob(messageJob(chat, { id: mid, date: posted, editDate: edited, text: "RBI keeps the repo rate unchanged at 5.5%\nThe MPC voted 5-1 to hold." }))).outcome).toBe("news_evidence_recorded");
    const after = await q<{ id: string; source_url: string; headline: string; raw_payload: Record<string, unknown> }>("select e.id, e.source_url, e.headline, e.raw_payload from news_evidence e join news_sources s on s.id = e.news_source_id where s.name = $1 order by e.received_at", [`telegram:${chat}`]);
    expect(after).toHaveLength(2); expect(after[0]!.headline).toBe("RBI keeps the repo rate unchanged");
    expect(after[1]).toMatchObject({ source_url: `https://t.me/${name}/${mid}?edit=${edited}`, headline: "RBI keeps the repo rate unchanged at 5.5%", raw_payload: { versionOf: after[0]!.id, version: edited } });
    // a message with no text is not evidence
    const blank = await runJob(messageJob(chat, { id: mid + 5, date: posted, text: "   \n  " }));
    expect(["news_evidence_skipped", "rejected_data_quality"]).toContain(blank.outcome);
    expect((await q("select count(*)::int n from news_evidence e join news_sources s on s.id = e.news_source_id where s.name = $1", [`telegram:${chat}`]))[0]!["n"]).toBe(2);
  });
  it("the exporter classes Telegram news UNVERIFIED (never official by its name) and two Telegram channels do not corroborate each other", async () => {
    const row = { evidenceId: randomUUID(), sourceName: "telegram:-1001234567890", url: "https://t.me/RBI_official_news/5", headline: "RBI keeps the repo rate unchanged", publishedAt: new Date().toISOString(), eventType: "interest_rate_decision", companies: [] };
    expect(verificationOf({ url: row.url, clusterHosts: ["t.me"] })).toBe("UNVERIFIED");
    expect(verificationOf({ url: row.url, clusterHosts: ["t.me", "t.me"] })).toBe("UNVERIFIED");
    expect(verificationOf({ url: row.url, clusterHosts: ["t.me", "pib.gov.in"] })).toBe("CORROBORATED"); // an official source in the same event corroborates it
    const doc = buildLedgerNews([{ ...row, clusterHosts: ["t.me"] }], { asOf: new Date(), windowHours: 24 }).document as { items: Array<Record<string, unknown>> };
    expect(doc.items[0]).toMatchObject({ source_reliability: 0.3, impact: "LOW", sentiment_label: "NEUTRAL" });
  });
});

describe("4. shared source monitoring", () => {
  it("reports real counts from the ledgers (and reliability as not available)", async () => {
    const m = (await call("GET", "/integrations/monitoring", ADM.token)).json();
    const real = (await q<{ total: number; active: number; news: number }>("select count(*) filter (where state <> 'REMOVED')::int total, count(*) filter (where state = 'ACTIVE')::int active, count(*) filter (where state <> 'REMOVED' and purpose = 'NEWS')::int news from telegram_channels"))[0]!;
    expect(m.telegram).toMatchObject({ channels: real.total, active: real.active, news: real.news });
    expect(m.ingestion.evidenceTotal).toBe((await q<{ n: number }>("select count(*)::int n from news_evidence"))[0]!.n);
    expect(m.reliability).toBe("NOT_AVAILABLE");
    expect((await call("GET", "/integrations/monitoring", TR.token)).statusCode).toBe(404);
  });
});

describe("5. the registry intake gate", () => {
  it("approves the allowlist OR an ACTIVE registry channel; gives the purpose; fails closed when the registry cannot be read", async () => {
    const { chat } = await activeChannel("NEWS");
    const p = createRegistryIntakePolicy(db as never, createTelegramIntakePolicy({ allowedChatIds: "-1009999999999", optionsOnly: "false" }), { ttlMs: 0 });
    await p.refresh();
    expect([p.isChatApproved(chat), p.purposeOf(chat), p.isChatApproved("-1009999999999"), p.purposeOf("-1009999999999"), p.isChatApproved(freshChat())]).toEqual([true, "NEWS", true, "SIGNAL", false]);
    const broken = createRegistryIntakePolicy({ execute: async () => { throw new Error("down"); } } as never, createTelegramIntakePolicy({ allowedChatIds: "", optionsOnly: "false" }), { ttlMs: 0 });
    await broken.refresh(); expect(broken.isChatApproved(chat)).toBe(false);
    void sql;
  });
});
