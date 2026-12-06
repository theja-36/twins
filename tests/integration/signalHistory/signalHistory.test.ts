/**
 * SIGNAL HISTORY end to end against REAL PostgreSQL (5 Dec 2026): the administrator's archive import of a followed Telegram signal channel (two years, synthetic), carried out through the REAL
 * internal capture endpoints exactly as services/telegram-capture sends it; decoding and evaluation on stored synthetic premium bars; performance per pattern; rule learning with a chronological
 * holdout; activation by the platform owner; and an INDEPENDENT candidate from the opportunity scanner that the active rules back, researched by the normal pipeline.
 * Telegram, Kite and every paid provider are never contacted: the capture client is played by HTTP calls, the market-data source is a stub, bars are synthetic.
 */
import { randomBytes, randomUUID } from "node:crypto";
import Fastify from "fastify";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, getCandidateEvidence, listCandidates } from "../../../packages/database/src/index";
import { storeSeriesBars } from "../../../packages/quant/src/index";
import { runOpportunityCycle } from "../../../packages/opportunity/src/index";
import { createProductionRegistry, DEFAULT_AGENT_RULES, loadAgentEngineConfig, memoryOhlcProvider } from "../../../packages/agents/src/index";
import { createStructuredLogger } from "../../../packages/shared/src/index";
import { registerInternalCapture } from "../../../apps/api/src/internalCapture";
import { createTelegramChannelService, registerTelegramChannelRoutes } from "../../../apps/api/src/telegramChannelsApi";
import { registerSignalHistoryRoutes, type MarketBarsResolver } from "../../../apps/api/src/signalHistoryApi";
import { requireTestDatabaseUrl } from "../targetConfig";
import { cfg, series } from "../../unit/opportunity/fixtures";
import { datasetOf, expectedTrades, synthHistory, type SynthHistory, type SynthMessage } from "../../support/signalHistoryFixtures";

const URL_ = requireTestDatabaseUrl();
const db = createDb(URL_);
const pool = new pg.Pool({ connectionString: URL_, max: 3 });
const q = async <T = Record<string, unknown>>(text: string, args: unknown[] = []): Promise<T[]> => (await pool.query(text, args)).rows as T[];
const n = async (text: string, args: unknown[] = []): Promise<number> => Number((await q<{ n: string }>(text, args))[0]?.n ?? 0);
const CAP = randomBytes(24).toString("hex"), silent = createStructuredLogger(() => undefined);
const DAY = 86_400_000;

// ── the synthetic channel: two years ending a week ago, starting on a Monday ──
const now = new Date();
const startMs = now.getTime() - 727 * DAY, startDay = new Date(Date.UTC(new Date(startMs).getUTCFullYear(), new Date(startMs).getUTCMonth(), new Date(startMs).getUTCDate()));
const START = new Date(startDay.getTime() + ((8 - startDay.getUTCDay()) % 7) * DAY); // the next Monday
const H: SynthHistory = synthHistory(START, 102, 50 * (1 + Math.floor(Math.random() * 2000)));
const CHAT = `-100${String(1_000_000_000 + Math.floor(Math.random() * 8_000_000_000))}`, LABEL = `telegram:${CHAT}`;

// ── a stub authentication: tokens -> principals (real users exist for the foreign keys) ──
const principals = new Map<string, { kind: "user"; userId: string; roles: string[] }>();
const auth = { authenticate: async (t: string | null) => { const p = t ? principals.get(t) : undefined; if (!p) throw Object.assign(new Error("unauthenticated"), { code: "UNAUTHENTICATED" }); return { principal: p }; } } as never;
async function user(role: "ADMIN" | "TRADER", roles: string[]): Promise<{ id: string; token: string }> {
  const id = randomUUID(), c = await pool.connect();
  try { await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)"); await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, true)", [id, `${id}@example.invalid`, role]); await c.query("commit"); } finally { c.release(); }
  const token = randomBytes(16).toString("hex"); principals.set(token, { kind: "user", userId: id, roles }); return { id, token };
}
let app: ReturnType<typeof Fastify>, OWNER: { id: string; token: string }, ADMIN: { id: string; token: string }, TRADER: { id: string; token: string }, channelId = "";
let resolver: MarketBarsResolver = async () => ({ ok: false, reason: "sign_in_required", message: "sign in to Kite today first" });
const call = (method: "GET" | "POST", url: string, token: string | null, payload?: unknown) => app.inject({ method, url, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(payload !== undefined ? { payload: payload as never } : {}) });
const capture = (method: "GET" | "POST", url: string, payload?: unknown) => call(method, url, CAP, payload);

/** The capture client's page, in the shape services/telegram-capture/twins_capture/mapping.build_archive_payload sends. */
const pageOf = (jobId: string, no: number, msgs: SynthMessage[], reachedStart: boolean) => ({
  schemaVersion: 1, jobId, channelId, chatId: CHAT, page: no, read: msgs.length, skippedNoText: 0, nextCursor: Math.min(...msgs.map((m) => m.id)), reachedStart,
  oldestDate: Math.min(...msgs.map((m) => m.date)), newestDate: Math.max(...msgs.map((m) => m.date)),
  messages: msgs.map((m) => ({ id: m.id, date: m.date, text: m.text, ...(m.editDate ? { editDate: m.editDate } : {}), ...(m.replyToMessageId ? { replyToMessageId: m.replyToMessageId } : {}) })),
});
const newestFirst = [...H.messages].sort((a, b) => b.id - a.id);
const pages = Array.from({ length: Math.ceil(newestFirst.length / 50) }, (_, i) => newestFirst.slice(i * 50, i * 50 + 50));

/** 0115 is in the journal: the migrator (npm run db:migrate / the test setup) has applied it; refuse to run against a database that lacks it rather than patching it in here */
async function assertMigration0115(): Promise<void> {
  const ok = (await q<{ ok: boolean }>("select to_regclass('public.telegram_archive_jobs') is not null and to_regclass('public.signal_learned_rules') is not null as ok"))[0]?.ok;
  if (!ok) throw new Error("migration 0115_signal_history_learning is not applied: run npm run db:migrate first");
}
const LIVE = ["telegram_messages", "telegram_intake_outbox", "options_claims", "signals", "risk_decisions"];
const liveCounts = async () => Promise.all(LIVE.map((t) => n(`select count(*)::int as n from ${t}`)));

beforeAll(async () => {
  await assertMigration0115();
  [OWNER, ADMIN, TRADER] = [await user("ADMIN", ["ADMIN", "SUPER_ADMIN"]), await user("ADMIN", ["ADMIN"]), await user("TRADER", ["TRADER"])];
  app = Fastify();
  registerTelegramChannelRoutes(app, { auth, service: createTelegramChannelService(db as never) });
  registerInternalCapture(app, { token: CAP, db: db as never, log: silent });
  registerSignalHistoryRoutes(app, { auth, db: db as never, marketBars: (u) => resolver(u) });
  await app.ready();
  const add = await call("POST", "/integrations/telegram/channels", ADMIN.token, { channel: CHAT, purpose: "SIGNAL" });
  expect(add.statusCode, add.body).toBe(200); channelId = add.json().channel.id;
  const v = await capture("POST", "/internal/capture/results", { kind: "VERIFY", channelId, outcome: "OK", chatId: CHAT, title: "Synthetic signals", isChannel: true, isMember: true, hasProtectedContent: false });
  expect(v.json()).toMatchObject({ state: "ACTIVE" });
});
afterAll(async () => {
  await q("update signal_rule_sets set state = 'RETIRED', retired_at = now() where state = 'ACTIVE'").catch(() => undefined); // never leave an active set to other test files
  await app?.close(); await pool.end();
});

describe("1. the archive import: owner sign-in gate, resumable paging, flood-wait, idempotency, never the live path", () => {
  let jobId = "";
  it("refuses with a clear reason while the owner's Telegram account is not signed in", async () => {
    await capture("GET", "/internal/capture/tasks?auth=WAITING_FOR_LOGIN&version=capture-2&watching=0");
    const r = await call("POST", "/admin/signal-history/imports", OWNER.token, { channelId, days: 730 });
    expect(r.statusCode).toBe(409);
    expect(r.json().reasons).toEqual(expect.arrayContaining(["telegram_not_signed_in"]));
    expect(r.json().message).toMatch(/not signed in/);
    expect((await call("POST", "/admin/signal-history/imports", TRADER.token, { channelId, days: 730 })).statusCode).toBe(403);
  });
  it("starts one job per channel once the capture client is READY; the job is handed to the capture client as an ARCHIVE task", async () => {
    await capture("GET", "/internal/capture/tasks?auth=READY&version=capture-2&watching=1");
    const r = await call("POST", "/admin/signal-history/imports", ADMIN.token, { channelId, days: 730 });
    expect(r.statusCode, r.body).toBe(201); jobId = r.json().job.id;
    expect(r.json().job).toMatchObject({ state: "REQUESTED", messagesRead: 0, progress: 0 });
    const again = await call("POST", "/admin/signal-history/imports", ADMIN.token, { channelId, days: 30 });
    expect(again.statusCode).toBe(409); expect(again.json().reasons).toContain("active_job_exists");
    expect((await call("POST", "/admin/signal-history/imports", ADMIN.token, { channelId, days: 731 })).statusCode).toBe(422);
    const t = await capture("GET", "/internal/capture/tasks?auth=READY&version=capture-2&watching=1");
    const task = (t.json().tasks as Array<Record<string, unknown>>).find((x) => x["jobId"] === jobId);
    expect(task).toMatchObject({ kind: "ARCHIVE", channelId, chatId: CHAT, fromMessageId: 0 });
    expect((task?.["newestDate"] as number) - (task?.["oldestDate"] as number)).toBeLessThanOrEqual(730 * 86_400);
  });
  it("pages oldest-ward; a flood-wait parks the job until Telegram's wait ends; it then resumes from its cursor and finishes", async () => {
    const before = await liveCounts();
    const p1 = await capture("POST", "/internal/capture/archive", pageOf(jobId, 1, pages[0] as SynthMessage[], false));
    expect(p1.statusCode, p1.body).toBe(200); expect(p1.json()).toMatchObject({ continue: true, state: "RUNNING", imported: 50, duplicates: 0 });
    const fw = await capture("POST", "/internal/capture/results", { kind: "ARCHIVE", channelId, jobId, state: "FLOOD_WAIT", code: "FLOOD_WAIT", retryAfterSeconds: 600 });
    expect(fw.json()).toMatchObject({ state: "WAITING_FLOOD" });
    const waiting = (await call("GET", `/admin/signal-history/imports/${jobId}`, ADMIN.token)).json().job;
    expect(waiting).toMatchObject({ state: "WAITING_FLOOD", lastErrorCode: "FLOOD_WAIT", messagesImported: 50 });
    expect(Date.parse(waiting.floodWaitUntil) - Date.now()).toBeGreaterThan(590_000);
    expect(((await capture("GET", "/internal/capture/tasks?auth=READY")).json().tasks as Array<{ jobId?: string }>).some((x) => x.jobId === jobId)).toBe(false); // not handed out during the wait
    await q("update telegram_archive_jobs set flood_wait_until = now() - interval '1 second' where id = $1", [jobId]); // the wait has passed
    const resumed = ((await capture("GET", "/internal/capture/tasks?auth=READY")).json().tasks as Array<{ jobId?: string; fromMessageId?: number }>).find((x) => x.jobId === jobId);
    expect(resumed?.fromMessageId).toBe(Math.min(...(pages[0] as SynthMessage[]).map((m) => m.id))); // resumes exactly where it stopped
    for (let i = 1; i < pages.length; i++) {
      const r = await capture("POST", "/internal/capture/archive", pageOf(jobId, i + 1, pages[i] as SynthMessage[], i === pages.length - 1));
      expect(r.statusCode).toBe(200); expect(r.json().continue).toBe(i < pages.length - 1);
    }
    const done = (await call("GET", "/admin/signal-history/imports", ADMIN.token)).json();
    const j = (done.jobs as Array<Record<string, unknown>>).find((x) => x["id"] === jobId);
    expect(j).toMatchObject({ state: "DONE", messagesRead: H.messages.length, messagesImported: H.messages.length, duplicates: 0, pages: pages.length, lastErrorCode: "FLOOD_WAIT" });
    expect(Date.parse(j?.["oldestReachedAt"] as string)).toBe(H.first.getTime());
    expect(done.capture).toMatchObject({ authorizationState: "READY" });
    expect(await n("select count(*)::int as n from historical_source_records where channel_label = $1", [LABEL])).toBe(H.messages.length);
    expect(await liveCounts()).toEqual(before); // nothing reached telegram_messages, the outbox, claims, signals or risk
    // the page after DONE is told to stop
    expect((await capture("POST", "/internal/capture/archive", pageOf(jobId, 99, pages[0] as SynthMessage[], false))).json()).toMatchObject({ continue: false, state: "DONE" });
  });
  it("re-importing the same history stores nothing twice; a changed message becomes a revision", async () => {
    const r = await call("POST", "/admin/signal-history/imports", ADMIN.token, { channelId, days: 730 });
    expect(r.statusCode).toBe(201); const second = r.json().job.id as string;
    const changed = (pages[0] as SynthMessage[]).map((m) => (m.text.startsWith("Good morning") && m.id === Math.max(...(pages[0] as SynthMessage[]).filter((x) => x.text.startsWith("Good morning")).map((x) => x.id)) ? { ...m, text: `${m.text}!`, editDate: m.date + 30 } : m));
    let imported = 0, duplicates = 0;
    for (let i = 0; i < pages.length; i++) { const res = (await capture("POST", "/internal/capture/archive", pageOf(second, i + 1, i === 0 ? changed : (pages[i] as SynthMessage[]), i === pages.length - 1))).json(); imported += res.imported; duplicates += res.duplicates; }
    expect({ imported, duplicates }).toEqual({ imported: 1, duplicates: H.messages.length - 1 });
    const j = (await call("GET", `/admin/signal-history/imports/${second}`, ADMIN.token)).json().job;
    expect(j).toMatchObject({ state: "DONE", revisions: 1, messagesImported: 1, duplicates: H.messages.length - 1 });
    expect(await n("select count(*)::int as n from historical_source_records where channel_label = $1", [LABEL])).toBe(H.messages.length + 1);
    expect(await n("select count(*)::int as n from historical_source_records where channel_label = $1 and revision_no = 1", [LABEL])).toBe(1);
    expect((await call("POST", `/admin/signal-history/imports/${second}/cancel`, ADMIN.token, {})).statusCode).toBe(409); // already finished
  });
});

describe("2. decode + evaluate on stored bars; waiting calls name their series and are scored once it arrives", () => {
  it("evaluates, waits for the missing premium series, and refuses to fetch without the feed owner's Kite sign-in", async () => {
    for (const c of H.calls.filter((x) => x.group !== "W")) {
      await storeSeriesBars(db, { meta: { kind: "option_premium", symbol: "NIFTY", market: "NSE", strike: c.series.strike, optionType: c.series.optionType, expiry: c.series.expiry, intervalSeconds: 900, allowedGapSeconds: 345_600 }, source: "SYNTHETIC_TEST", createdBy: "service:itest", bars: c.series.bars });
    }
    const ev = await call("POST", "/admin/signal-history/evaluate", ADMIN.token, {});
    expect(ev.statusCode, ev.body).toBe(200);
    const rep = ev.json().report;
    expect(rep.decode.notEvaluable).toBeGreaterThanOrEqual(3); // two late edits and one duplicate
    const waiting = await q<{ reason: string; need: string }>("select reason, data_needed->>'source' as need from signal_history_evaluations where channel_label = $1 and state = 'WAITING_MARKET_DATA'", [LABEL]);
    expect(waiting).toHaveLength(3);
    expect(waiting.every((w) => w.reason === "NO_MARKET_DATA" && w.need === "FILE_UPLOAD")).toBe(true);
    const md = (await call("GET", "/admin/signal-history/market-data", ADMIN.token)).json();
    expect((md.needs as Array<{ kind: string; calls: number }>).filter((x) => x.kind === "OPTION_PREMIUM").length).toBeGreaterThanOrEqual(3);
    const refused = await call("POST", "/admin/signal-history/market-data/fetch", ADMIN.token, {});
    expect(refused.statusCode).toBe(409); expect(refused.json().reasons).toContain("sign_in_required");
    let fetched = 0;
    resolver = async () => ({ ok: true, fetch: async () => { fetched++; return []; } });
    const skipped = (await call("POST", "/admin/signal-history/market-data/fetch", ADMIN.token, {})).json().report;
    expect(fetched).toBe(0); // nothing an expired option needs can come from Kite: never requested
    expect((skipped.skipped as Array<{ reason: string }>).some((s) => s.reason === "EXPIRED_OPTION_HISTORY_NOT_AVAILABLE_FROM_KITE_UPLOAD_A_FILE")).toBe(true);
  });
  it("an uploaded file completes the waiting calls; performance equals the designed history", async () => {
    const bad = await call("POST", "/admin/signal-history/market-data/upload", ADMIN.token, { dataset: { format: "twins-historical-bars-v1", provider: "x", dataset_id: "y", dataset_version: "1", series: [{ kind: "option_premium", symbol: "NIFTY", interval_seconds: 900, bars: [] }] } });
    expect(bad.statusCode).toBe(422); // an option series without its contract is refused whole
    const up = await call("POST", "/admin/signal-history/market-data/upload", ADMIN.token, { dataset: datasetOf(H.calls.filter((c) => c.group === "W").map((c) => c.series), "synthetic-w") });
    expect(up.statusCode, up.body).toBe(200); expect((up.json().stored as Array<{ inserted: number }>).every((s) => s.inserted > 0)).toBe(true);
    expect((await call("POST", "/admin/signal-history/evaluate", ADMIN.token, {})).json().report.updated).toBeGreaterThanOrEqual(3);
    expect(await n("select count(*)::int as n from signal_history_evaluations where channel_label = $1 and state = 'WAITING_MARKET_DATA'", [LABEL])).toBe(0);
    const perf = (await call("GET", `/admin/signal-history/performance?channel=${encodeURIComponent(LABEL)}&dimension=timeOfDay`, ADMIN.token)).json().performance;
    const opening = (perf.dimensions.timeOfDay as Array<Record<string, unknown>>).find((g) => g["value"] === "OPENING"), e = expectedTrades(H, (c) => c.timeOfDay === "OPENING");
    expect(opening).toMatchObject({ traded: e.traded, wins: e.wins, notTraded: 4, reliability: "HIGH" });
    expect(opening?.["expectancyR"]).toBeCloseTo((e.wins * 1.95 - (e.traded - e.wins) * 1.05) / e.traded, 3);
    expect(perf.byOutcome).toMatchObject({ CANCELLED_BEFORE_ENTRY: 4 });
    const all = expectedTrades(H, () => true);
    expect(perf.overall).toMatchObject({ traded: all.traded, wins: all.wins });
    expect((await call("GET", "/admin/signal-history/performance?dimension=nonsense", ADMIN.token)).statusCode).toBe(422);
  });
});

describe("3. learn, inspect, activate; 4. an independent candidate the active rules back reaches research", () => {
  let ruleSetId = "";
  it("learns a versioned set: the lasting edge is VALIDATED, the faded one REJECTED with its reasons; re-learning changes nothing", async () => {
    const r = await call("POST", "/admin/signal-history/learning/run", ADMIN.token, {});
    expect(r.statusCode, r.body).toBe(201); expect(r.json().status).toBe("CREATED"); ruleSetId = r.json().ruleSet.id;
    expect(r.json().ruleSet).toMatchObject({ state: "PROPOSED" });
    const set = (await call("GET", `/admin/signal-history/learning/rule-sets/${ruleSetId}`, ADMIN.token)).json();
    const rules = set.rules as Array<{ ruleKey: string; status: string; reasons: string[]; holdout: { trades: number } }>;
    expect(rules.find((x) => x.ruleKey === "entryStyle=breakout&timeOfDay=OPENING")).toMatchObject({ status: "VALIDATED", reasons: [] });
    expect(rules.find((x) => x.ruleKey === "timeOfDay=MIDDAY")?.reasons).toContain("HOLDOUT_EXPECTANCY_NOT_POSITIVE");
    expect(set.ruleSet.method).toMatchObject({ holdoutFraction: 0.3, minTrainTrades: 30, minHoldoutTrades: 15 });
    expect(Date.parse(set.ruleSet.trainTo)).toBeLessThan(Date.parse(set.ruleSet.holdoutFrom));
    expect((await call("POST", "/admin/signal-history/learning/run", ADMIN.token, {})).json().status).toBe("UNCHANGED");
    expect((await call("POST", "/admin/signal-history/learning/run", ADMIN.token, { method: { minTrainTrades: 5 } })).statusCode).toBe(422); // safeguards cannot be loosened
    await expect(pool.query("update signal_learned_rules set status = 'VALIDATED' where rule_set_id = $1", [ruleSetId])).rejects.toThrow(/append-only|never/); // rules are immutable
  });
  it("only the platform owner activates; the scanner then proposes an INDEPENDENT candidate naming the rule, and research takes it", async () => {
    expect((await call("POST", `/admin/signal-history/learning/rule-sets/${ruleSetId}/activate`, ADMIN.token, { note: "validated on the holdout" })).statusCode).toBe(403);
    const act = await call("POST", `/admin/signal-history/learning/rule-sets/${ruleSetId}/activate`, OWNER.token, { note: "validated on the 2025-26 holdout; start using it" });
    expect(act.statusCode, act.body).toBe(200); expect(act.json().ruleSet.state).toBe("ACTIVE");
    const u = `L${randomUUID().replace(/-/g, "").slice(0, 7).toUpperCase()}`;
    const closes = Array.from({ length: 239 }, (_, i) => 100 + 0.02 * i); closes.push((closes[238] as number) + 3);
    const NOW = new Date("2031-01-07T04:16:00Z"); // 09:46 IST: the opening session
    const bars = series(u, closes, { end: new Date("2031-01-07T04:00:00Z"), volumes: [...Array(239).fill(1000), 2500] });
    const report = await runOpportunityCycle(`learned-${u}`, {
      db, config: cfg({ universe: [u], minRankScore: 20 }), ohlc: memoryOhlcProvider({ name: "fixture-ohlc", asOf: NOW.toISOString(), series: { [`NSE:${u}`]: bars } }), lastPrice: null, regime: null,
      registry: createProductionRegistry({ rules: DEFAULT_AGENT_RULES }), agentConfig: loadAgentEngineConfig({ TWINS_AGENT_ENGINE_ENABLED: "true" }), now: () => NOW, scope: { underlyings: [u] }, refuse: async () => undefined,
    });
    expect(report.learnedRules).toMatchObject({ mode: "boost", ruleSetVersion: act.json().ruleSet.version });
    expect(report.scan?.created).toBeGreaterThanOrEqual(1);
    const cands = await listCandidates(db, { limit: 20, scope: { underlyings: [u] } });
    const withEvidence = await Promise.all(cands.map(async (c) => ({ c, evidence: ((await getCandidateEvidence(db, c.id)) ?? []) as Array<Record<string, unknown>> })));
    const backed = withEvidence.find((x) => x.evidence.some((e) => e["kind"] === "learned_rule"));
    expect(backed).toBeDefined();
    expect(backed?.c).toMatchObject({ source: "INDEPENDENT", state: "READY_FOR_DECISION" }); // researched by the normal pipeline (risk, release and the traders' own rules follow it)
    const ev = backed?.evidence.find((e) => e["kind"] === "learned_rule");
    expect(ev).toMatchObject({ ruleSetId, featuresVersion: "learned-rule-features-v1" });
    const validated = ((await call("GET", `/admin/signal-history/learning/rule-sets/${ruleSetId}`, ADMIN.token)).json().rules as Array<{ ruleKey: string; status: string }>).filter((x) => x.status === "VALIDATED").map((x) => x.ruleKey);
    const named = (ev?.["rules"] as Array<{ ruleKey: string }>).map((x) => x.ruleKey);
    expect(named.length).toBeGreaterThan(0);
    expect(named.every((k) => validated.includes(k))).toBe(true); // only VALIDATED rules of the active set are ever used
    expect(ev?.["features"]).toMatchObject({ direction: "BULLISH", entryStyle: "breakout", timeOfDay: "OPENING" });
    const retired = await call("POST", `/admin/signal-history/learning/rule-sets/${ruleSetId}/retire`, OWNER.token, {});
    expect(retired.json().ruleSet.state).toBe("RETIRED");
    expect((await call("GET", "/admin/signal-history/learning/rule-sets", ADMIN.token)).json().active).toBeNull();
  });
});
