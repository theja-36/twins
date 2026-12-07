/**
 * Stage 10 against REAL PostgreSQL and REAL files: the session-protected provider status route, the label wiring of the paper price source, user isolation of the shared route, and that no credential value is ever returned.
 * The files here are test constructs written into a temp directory; the labels asserted are about HOW a declared source is classified, not claims about any provider's data.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { buildProviderStatus, registerProviderStatusRoutes } from "../../../apps/api/src/providerStatus";
import { buildUserOps } from "../../../apps/api/src/userOps";
import { fileLastPriceProvider } from "../../../packages/agents/src/index";
import { priceProviderFrom, requestPaperExecution } from "../../../packages/execution/src/index";
import { approveDecision } from "../../../packages/decision/src/index";
import { RUNTIME_FORMAT, emptyRuntime, writeRuntimeStatus } from "../../../packages/kite/src/index";
import { priceLabelForSource } from "../../../apps/api/src/providerRegistry";
import { readSource } from "../../../apps/api/src/providerStatus";
import { closeClients, db, evalDeps, execDeps, NOW as TEST_NOW, owner, pipeline, px } from "../support/tradingPipeline";

const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const app = Fastify(), snap = mkdtempSync(join(tmpdir(), "twins-snap-")), prov = mkdtempSync(join(tmpdir(), "twins-prov-")), NOW = new Date();
/** The route's clock. A real clock except where a test freezes it: ages are rounded to the second, so two reads ~0.2 s apart can straddle a rounding edge (27 Nov 2026: reproduced, 0 s -> 1 s). */
let clock: () => Date = () => new Date();
const SECRET = "KITE-SECRET-VALUE-0123456789";
const env = { TWINS_KITE_API_KEY: "KITEKEY0123456789", TWINS_KITE_API_SECRET: SECRET };
const tokenFor = async (id: string): Promise<string> => { const t = newSessionToken(); await store.createSession({ userId: id as never, tokenHash: hashSessionToken(t), createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000) }); return t; };
const get = (url: string, token?: string) => app.inject({ method: "GET", url, ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}) });
let trader: string, admin: string;
const lastPrice = (source: string, asOf = NOW.toISOString()) => JSON.stringify({ format: "twins-last-price-v1", source, as_of: asOf, prices: { "NSE:ACME": { price: 100, as_of: asOf } } });

beforeAll(async () => {
  const o = await owner(), a = randomUUID(), t = randomUUID();
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
  await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true), ($3, $4, 'x', 'TRADER', true)", [a, `${a}@example.invalid`, t, `${t}@example.invalid`]); await o.query("commit");
  writeFileSync(join(snap, "last-price.json"), lastPrice("DEMO-SYNTHETIC-FIXTURE"));
  registerAuthRoutes(app, { auth }); registerProviderStatusRoutes(app, { auth, status: () => buildProviderStatus({ env, snapshotDir: snap, providersDir: prov, now: () => clock() }) }); await app.ready();
  [admin, trader] = [await tokenFor(a), await tokenFor(t)];
});
afterAll(async () => { await app.close(); await closeClients(); });

describe("GET /data-providers", () => {
  it("requires a session; D33: an administrator reads it and a trader gets 404 (provider status is administrator intelligence); the body carries no credential value", async () => {
    expect((await get("/data-providers")).statusCode).toBe(401); expect((await get("/data-providers", "tws_" + "A".repeat(43))).statusCode).toBe(401);
    expect((await get("/data-providers", trader)).statusCode).toBe(404);
    for (const t of [admin]) { const r = await get("/data-providers", t); expect(r.statusCode, r.body).toBe(200); expect(r.body).not.toContain(SECRET); expect(r.body).not.toContain("KITEKEY0123456789"); expect(r.json().grantsApproval).toBe(false); }
    expect((await get("/data-providers?x=1", admin)).statusCode).toBe(422); // no query parameters exist
  });
  it("reports credential presence by name, a FIXTURE snapshot as FIXTURE (never LIVE), and everything else absent as UNAVAILABLE", async () => {
    const v = (await get("/data-providers", admin)).json() as { providers: Array<{ id: string; label: string; connection: string; configuration: string; credentials: Array<{ env: string; state: string }>; feeds: Array<{ kind: string; label: string; source: string | null; status: string }> }>; counts: Record<string, number> };
    const k = v.providers.find((p) => p.id === "kite-market-data")!; expect(k.credentials.find((c) => c.env === "TWINS_KITE_API_SECRET")?.state).toBe("set"); expect(k.configuration).toBe("CONFIGURED");
    const lp = k.feeds.find((f) => f.kind === "last-price")!; expect(lp).toMatchObject({ status: "OK", source: "DEMO-SYNTHETIC-FIXTURE", label: "FIXTURE" }); expect(k.label).not.toBe("LIVE");
    expect(v.providers.find((p) => p.id === "gdelt-news")!.label).toBe("UNAVAILABLE"); expect(v.providers.find((p) => p.id === "telegram-intake")!.configuration).toBe("CREDENTIALS_MISSING");
    expect(v.counts["LIVE"]).toBe(0);
  });
  it("a file that declares a real source, fresh, is LIVE; the same file past its freshness window is DELAYED; invalid JSON is INVALID; the route never throws on bad files", async () => {
    const dir = mkdtempSync(join(tmpdir(), "twins-snap2-")), run = async () => (await buildProviderStatus({ env, snapshotDir: dir, providersDir: prov })).providers.find((p) => p.id === "kite-market-data")!.feeds.find((f) => f.kind === "last-price")!;
    writeFileSync(join(dir, "last-price.json"), lastPrice("kite-websocket")); const live = await run(); expect(live).toMatchObject({ status: "OK", label: "LIVE" });
    writeFileSync(join(dir, "last-price.json"), lastPrice("kite-websocket", new Date(Date.now() - 3 * 3_600_000).toISOString())); expect((await run()).label).toBe("DELAYED");
    writeFileSync(join(dir, "last-price.json"), lastPrice("kite-websocket", new Date(Date.now() - 48 * 3_600_000).toISOString())); expect((await run()).label).toBe("UNAVAILABLE");
    writeFileSync(join(dir, "last-price.json"), "{not json"); expect(await run()).toMatchObject({ status: "MALFORMED", label: "UNAVAILABLE" });
    writeFileSync(join(dir, "last-price.json"), lastPrice("kite-websocket", new Date(Date.now() + 3_600_000).toISOString())); expect((await run()).label).toBe("UNAVAILABLE"); // a future timestamp is invalid, not fresh
  });
  it("a provider file written by the exporter is picked up with its source, age and count", async () => {
    writeFileSync(join(prov, "news.json"), JSON.stringify({ format: "twins-news-v1", source: "gdelt-doc", as_of: new Date().toISOString(), items: [{}, {}, {}] }));
    const n = (await get("/data-providers", admin)).json().providers.find((p: { id: string }) => p.id === "gdelt-news"); expect(n.label).toBe("LIVE"); expect(n.connection).toBe("CONNECTED"); expect(n.feeds[0]).toMatchObject({ source: "gdelt-doc", entries: 3 }); expect(n.lastIngestedAt).not.toBeNull();
  });
});

describe("the paper price source label", () => {
  const preview = async (src: string) => { const dir = mkdtempSync(join(tmpdir(), "twins-px-")), f = join(dir, "last-price.json"); writeFileSync(f, lastPrice(src)); const ops = buildUserOps(db, { TWINS_AGENT_LAST_PRICE_FILE: f }); const p = await pipeline(); return ops.executionPreview(p.userId, p.decisionId); };
  it("comes from the file's declared source: FIXTURE for a fixture or unrecognised source, LIVE only for a registered real price source", async () => {
    expect((await preview("DEMO-SYNTHETIC-FIXTURE"))!.priceSource).toMatchObject({ dataSource: "FIXTURE" });
    expect((await preview("some-vendor"))!.priceSource).toMatchObject({ dataSource: "FIXTURE" });
    expect((await preview("kite-websocket"))!.priceSource).toMatchObject({ dataSource: "LIVE" });
    expect((await preview("kite-websocket-fixture"))!.priceSource).toMatchObject({ dataSource: "FIXTURE" });
  });
  it("with no price file there is no price source at all (nothing is invented)", async () => { const p = await pipeline(); expect((await buildUserOps(db, {}).executionPreview(p.userId, p.decisionId))!.priceSource).toBeNull(); });
});

describe("Stage 10.1: runtime status, latest quote with both timestamps, field availability", () => {
  const dirs = () => ({ snap: mkdtempSync(join(tmpdir(), "twins-s101-")), prov: mkdtempSync(join(tmpdir(), "twins-p101-")) });
  const kite = async (snapshotDir: string, providersDir: string) => (await buildProviderStatus({ env, snapshotDir, providersDir })).providers.find((p) => p.id === "kite-market-data")!;
  it("a published snapshot yields the latest quote with the exchange timestamp, the ingestion time, its age, the source and a truthful label; the price text is exactly as published", async () => {
    const d = dirs(), exchange = new Date(Date.now() - 20_000).toISOString();
    writeFileSync(join(d.snap, "last-price.json"), JSON.stringify({ format: "twins-last-price-v1", source: "kite-websocket", as_of: exchange, prices: { "NSE:BANKNIFTY": { price: 51234.55, as_of: exchange }, "NSE:NIFTY": { price: 24512.35, as_of: exchange } } }));
    const q = (await kite(d.snap, d.prov)).latestQuote!; expect(q).toMatchObject({ key: "NSE:NIFTY", price: "24512.35", exchangeTimestamp: exchange, source: "kite-websocket", label: "LIVE" }); expect(q.ageSeconds).toBeGreaterThanOrEqual(19); expect(q.ageSeconds).toBeLessThan(40); expect(Date.parse(q.ingestedAt)).toBeGreaterThan(0); expect(q.ingestedAt).not.toBe(q.exchangeTimestamp);
  });
  it("a fixture source shows a FIXTURE quote; a stale real one DELAYED; a malformed, future-dated or priceless file shows NO quote (never a guess)", async () => {
    const d = dirs(), w = (doc: unknown) => writeFileSync(join(d.snap, "last-price.json"), typeof doc === "string" ? doc : JSON.stringify(doc)), t = (ms: number) => new Date(Date.now() + ms).toISOString();
    w({ format: "twins-last-price-v1", source: "DEMO-SYNTHETIC-FIXTURE", as_of: t(-5000), prices: { "NSE:NIFTY": { price: 100, as_of: t(-5000) } } }); expect((await kite(d.snap, d.prov)).latestQuote).toMatchObject({ label: "FIXTURE" });
    w({ format: "twins-last-price-v1", source: "kite-rest", as_of: t(-3 * 3_600_000), prices: { "NSE:NIFTY": { price: 100, as_of: t(-3 * 3_600_000) } } }); expect((await kite(d.snap, d.prov)).latestQuote).toMatchObject({ label: "DELAYED" });
    w("{bad"); expect((await kite(d.snap, d.prov)).latestQuote).toBeNull(); w({ format: "twins-last-price-v1", source: "kite-rest", as_of: t(-1000), prices: { "NSE:NIFTY": { price: "100", as_of: t(-1000) } } }); expect((await kite(d.snap, d.prov)).latestQuote).toBeNull();
    w({ format: "twins-last-price-v1", source: "kite-rest", as_of: t(-1000), prices: { "NSE:NIFTY": { price: 100, as_of: "yesterday" } } }); expect((await kite(d.snap, d.prov)).latestQuote).toBeNull();
  });
  it("field availability lists only what the provider populated: a depth or open-interest field that is null stays unavailable", async () => {
    const d = dirs(), t = new Date(Date.now() - 1000).toISOString();
    writeFileSync(join(d.snap, "quotes.json"), JSON.stringify({ format: "twins-quotes-v1", source: "kite-websocket", as_of: t, quotes: { "NSE:A": { bid: 1, ask: 2, last: 1.5, volume: 10, avg_volume: null, open_interest: null, bid_depth: null, ask_depth: null, as_of: t }, "NSE:B": { bid: 1, ask: 2, last: 1.6, volume: 5, avg_volume: null, open_interest: null, bid_depth: null, ask_depth: null, as_of: t } } }));
    expect((await kite(d.snap, d.prov)).quoteFields).toEqual({ available: ["last", "bid", "ask", "volume"], unavailable: ["avg_volume", "open_interest", "bid_depth", "ask_depth"], instruments: 2 });
    expect((await kite(mkdtempSync(join(tmpdir(), "x-")), d.prov)).quoteFields).toBeNull();
  });
  it("the connection's recorded runtime status is shown (state, last error code, rate limit, instrument master); a missing or corrupt file means no runtime, not a guess", async () => {
    const d = dirs(), f = join(d.prov, "kite-runtime.json"); expect((await kite(d.snap, d.prov)).runtime).toBeNull();
    const doc = { ...emptyRuntime(new Date(), null), state: "DEGRADED" as const, lastErrorCode: "RATE_LIMITED", lastErrorAt: new Date().toISOString(), consecutiveFailures: 3, rateLimit: { lastSeenAt: new Date().toISOString(), count: 5 }, instrumentMaster: { loadedAt: new Date().toISOString(), instruments: 5629, indices: 3 } };
    writeRuntimeStatus(f, doc); const r = (await kite(d.snap, d.prov)).runtime!; expect(r).toMatchObject({ state: "DEGRADED", lastErrorCode: "RATE_LIMITED", consecutiveFailures: 3, rateLimit: { count: 5 }, instrumentMaster: { instruments: 5629, indices: 3 } }); expect(r.ageSeconds).toBeLessThan(10);
    writeFileSync(f, JSON.stringify({ format: RUNTIME_FORMAT, provider: "kite", state: "LIVE", updatedAt: new Date().toISOString() })); expect((await kite(d.snap, d.prov)).runtime).toBeNull();
    writeFileSync(f, "{corrupt"); expect((await kite(d.snap, d.prov)).runtime).toBeNull();
  });
  it("tenant isolation: the status carries no user identifier, and two reads give identical bodies apart from the timestamp", async () => {
    // the same state read twice at the SAME instant must give the same body: the clock is frozen so that only per-request data could differ (the property under test), never a rounded age
    const at = new Date(); clock = () => at;
    try {
      const a = (await get("/data-providers", admin)).json(), b = (await get("/data-providers", admin)).json(); delete a.generatedAt; delete b.generatedAt; expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    } finally { clock = () => new Date(); }
  });
});

describe("Stage 10.1: dependent decisions follow the price source's truth", () => {
  const withFile = (source: string, ageMs: number) => { const dir = mkdtempSync(join(tmpdir(), "twins-dep-")), f = join(dir, "last-price.json"), at = new Date(TEST_NOW.getTime() - ageMs).toISOString(); writeFileSync(f, JSON.stringify({ format: "twins-last-price-v1", source, as_of: at, prices: {} })); return { f, at }; };
  it("a stale price from a real-labelled source leaves the entry order OPEN and unfilled (no fill, no position); a fresh one fills and the fill records the source label; a FIXTURE file records FIXTURE", async () => {
    for (const [source, age, expectFill, label] of [["kite-websocket", 3_600_000, false, "LIVE"], ["kite-websocket", 0, true, "LIVE"], ["DEMO-SYNTHETIC-FIXTURE", 0, true, "FIXTURE"]] as const) {
      const p = await pipeline(), { f, at } = withFile(source, age); writeFileSync(f, JSON.stringify({ format: "twins-last-price-v1", source, as_of: at, prices: { [`NSE:${p.u}`]: { price: 100, as_of: at } } }));
      px.current = { price: 100, asOf: TEST_NOW.toISOString() }; await approveDecision(evalDeps(), { userId: p.userId, decisionId: p.decisionId, idempotencyKey: `dep-${p.decisionId.slice(0, 8)}-${source}`.slice(0, 60) });
      const prices = priceProviderFrom(fileLastPriceProvider(f), priceLabelForSource(readSource(f))); expect(prices.dataSource).toBe(label);
      const out = await requestPaperExecution({ ...execDeps(), prices, config: { ...execDeps().config, maxPriceAgeSeconds: 60 } }, { userId: p.userId, decisionId: p.decisionId, mode: "PAPER", idempotencyKey: `dep-exec-${p.decisionId.slice(0, 8)}-${source}`.slice(0, 60) });
      const o = await owner(), fills = (await o.query("select f.price_source from paper_fills f join paper_orders po on po.id = f.order_id where po.decision_id = $1", [p.decisionId])).rows as Array<{ price_source: string }>;
      if (expectFill) { expect(out).toMatchObject({ status: "FILLED" }); expect(fills.map((x) => x.price_source)).toEqual([label]); } else { expect(out).toMatchObject({ status: "ORDER_OPEN" }); expect(fills).toHaveLength(0); expect((await o.query("select count(*)::int n from paper_positions where decision_id = $1", [p.decisionId])).rows[0].n).toBe(0); }
    }
  });
});
