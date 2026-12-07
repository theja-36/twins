import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { AuthService, memoryAuthStore } from "@twins/auth";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { createKiteAdapter, KITE_INDEX_INSTRUMENTS } from "../../../apps/api/src/integrations/adapters/kite";
import { SNAPSHOT_FILES, type FeedBar, type OwnerFeedSource } from "../../../apps/api/src/integrations/ownerFeed";
import { FEED_INSTRUMENTS } from "../../../apps/api/src/integrations/service";
import { OWNER_FEED_INTERVAL_SECONDS, registerIntegrationRoutes } from "../../../apps/api/src/integrationsApi";
import { parseOhlcFile } from "../../../packages/agents/src/index";
import { CANONICAL_INDICES, type MarketFeedScope } from "../../../packages/shared/src/index";
import { traderSession } from "../../support/traderSession";

/**
 * Owner decisions D3 and D13: the owner feed bound to the owner's own broker connection. NO PROVIDER IS CONTACTED: Kite is a fake HTTP layer returning hand-made candles, and the route tests use a
 * fake connection. What is proven: exactly one read-only call per instrument, to the documented address, for the confirmed indices only; the forming bar is dropped; and the refresh route checks
 * the gate before any connection or credential is touched.
 */
const NOW = new Date("2026-11-02T05:00:00Z"); // Monday 10:30 IST
const jr = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const ctx = (signal = new AbortController().signal) => ({ config: { plan: "connect" }, secret: { api_key: "abcdefghij", access_token: "acc_token_0123456789abcdef" }, now: () => NOW, signal });
const row = (hhmm: string, o: number): unknown[] => [`2026-11-02T${hhmm}:00+0530`, o, o + 12, o - 8, o + 5, 0];
const CANDLES = [row("09:15", 24_500), row("09:30", 24_505), row("09:45", 24_510), row("10:00", 24_515), row("10:15", 24_520), row("10:30", 24_525)]; // the 10:30 bar is still forming at 10:30
const Q = { intervalSeconds: 900, from: new Date(NOW.getTime() - 86_400_000), to: NOW };

describe("Kite price bars for the owner feed (fake HTTP)", () => {
  it("one GET to the documented address with the user's own token; bars mapped exactly; the bar still forming is dropped", async () => {
    const calls: Array<{ url: string; method: string; auth: string | null }> = [];
    const f = (async (u: string | URL, init?: RequestInit) => { calls.push({ url: String(u), method: init?.method ?? "GET", auth: new Headers(init?.headers).get("authorization") }); return jr({ status: "success", data: { candles: CANDLES } }); }) as typeof fetch;
    const r = await createKiteAdapter({ fetch: f }).candles(ctx(), "NSE:NIFTY 50", Q);
    if (!r.ok) throw new Error(r.errorCode);
    expect(calls).toHaveLength(1); expect(calls[0]?.method).toBe("GET"); expect(new URL(calls[0]!.url).pathname).toBe("/instruments/historical/256265/15minute"); expect(calls[0]?.auth).toBe("token abcdefghij:acc_token_0123456789abcdef");
    expect(r.openBarDropped).toBe(true); expect(r.bars).toHaveLength(5);
    expect({ ...r.bars[0], t: Date.parse(r.bars[0]!.t) }).toEqual({ t: Date.parse("2026-11-02T09:15:00+05:30"), o: 24_500, h: 24_512, l: 24_492, c: 24_505, v: null }); // an index has no traded volume: null, never 0
    expect(r.bars[0]?.t).toMatch(/[+-]\d{2}:\d{2}$|Z$/); // the time carries its offset, as the engines require
    expect(Date.parse(r.bars.at(-1)!.t)).toBe(Date.parse("2026-11-02T10:15:00+05:30"));
  });
  it("only the three confirmed indices can be asked for, and their tokens are the ones recorded with the canonical keys", async () => {
    let called = false; const a = createKiteAdapter({ fetch: (async () => { called = true; return jr({}); }) as typeof fetch });
    for (const id of ["NSE:RELIANCE", "NSE:NIFTY", "NFO:NIFTY26NOVFUT", ""]) expect(await a.candles(ctx(), id, Q)).toMatchObject({ ok: false, errorCode: "NOT_SUPPORTED" });
    expect(await a.candles(ctx(), "NSE:NIFTY 50", { ...Q, intervalSeconds: 7 })).toMatchObject({ ok: false, errorCode: "NOT_SUPPORTED" });
    expect(called).toBe(false);
    expect(Object.keys(KITE_INDEX_INSTRUMENTS).sort()).toEqual(CANONICAL_INDICES.map((i) => i.id).sort());
    for (const i of CANONICAL_INDICES) expect(i.providers.kite?.basis, i.id).toContain(`token ${KITE_INDEX_INSTRUMENTS[i.id]?.token}`); // same evidence, not a second opinion
    expect(Object.values(FEED_INSTRUMENTS).sort()).toEqual(CANONICAL_INDICES.map((i) => i.id).sort());
  });
  it("a refusal, a malformed answer, a missing token and an aborted call are failures with a class, never bars", async () => {
    const a = (f: unknown) => createKiteAdapter({ fetch: f as typeof fetch });
    expect(await a(async () => jr({ status: "error", error_type: "PermissionException", message: "SECRET detail" }, 403)).candles(ctx(), "NSE:NIFTY 50", Q)).toMatchObject({ ok: false });
    expect(await a(async () => jr({ status: "success", data: { candles: [["not a time", 1, 2, 0, 1, 0]] } })).candles(ctx(), "NSE:NIFTY 50", Q)).toMatchObject({ ok: false, errorCode: "BAD_RESPONSE" });
    expect(await a(async () => jr({ status: "success", data: {} })).candles(ctx(), "NSE:NIFTY 50", Q)).toMatchObject({ ok: false });
    let called = false; const noToken = createKiteAdapter({ fetch: (async () => { called = true; return jr({}); }) as typeof fetch });
    expect(await noToken.candles({ ...ctx(), secret: { api_key: "abcdefghij" } }, "NSE:NIFTY 50", Q)).toMatchObject({ ok: false, errorCode: "AUTH_FAILED" }); expect(called).toBe(false);
    const ac = new AbortController(); ac.abort();
    expect(await noToken.candles(ctx(ac.signal), "NSE:NIFTY 50", Q)).toMatchObject({ ok: false, errorCode: "TIMEOUT" }); expect(called).toBe(false);
  });
});

describe("the refresh route: the feed owner's own action, and nobody else's", () => {
  const ID = "00000000-0000-4000-8000-000000000042"; // D47: traders have no password; sessions come from tests/support/traderSession
  const bars = (n: number): FeedBar[] => Array.from({ length: n }, (_, i) => { const o = 24_000 + i; return { t: new Date(NOW.getTime() - (n - i) * 900_000).toISOString(), o, h: o + 5, l: o - 5, c: o + 1, v: null }; });
  async function build(o: { scope?: (owner: string) => MarketFeedScope; dir?: string | null; auditFails?: boolean } = {}) {
    const store = memoryAuthStore(), auth = new AuthService({ store, audit: async () => undefined, config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
    const mk = (email: string) => traderSession(store, email);
    const owner = await mk("owner@example.com"), other = await mk("other@example.com"), calls: string[] = [];
    const source: OwnerFeedSource = { provider: "kite", bars: async (q) => { calls.push(`bars:${q.instrument}:${q.intervalSeconds}`); return q.instrument === "BSE:SENSEX" ? [] : bars(80); } };
    const recorded: Array<Record<string, unknown>> = [];
    const service = { feedSource: async (u: string, id: string) => { calls.push(`feedSource:${u === owner.id ? "owner" : "other"}:${id}`); return source; },
      feedRefreshStarting: async (u: string, id: string) => { if (o.auditFails) throw new Error("audit store down"); calls.push(`audit:started:${u === owner.id ? "owner" : "other"}:${id}`); },
      feedRefreshFinished: async (u: string, id: string, r: Record<string, unknown>) => { calls.push(`audit:finished:${u === owner.id ? "owner" : "other"}:${id}`); recorded.push(r); } } as never;
    const dir = o.dir === undefined ? join(mkdtempSync(join(tmpdir(), "twins-feed-route-")), "feed") : o.dir, scope = (o.scope ?? ((id) => ({ mode: "OWNER_ONLY", ownerUserId: id })))(owner.id);
    const app = Fastify(); registerAuthRoutes(app, { auth });
    registerIntegrationRoutes(app, { auth, service, catalogue: {} as never, cipher: {} as never, ownerFeed: { scope, dir, now: () => NOW } });
    return { owner, other, calls, recorded, dir, post: (t: string, body: unknown) => app.inject({ method: "POST", url: "/integrations/market-feed/refresh", headers: { authorization: `Bearer ${t}` }, payload: body as never }) };
  }
  it("the owner's refresh reads the three indices once each and writes the snapshots; what could not be read is said", async () => {
    const b = await build(), r = await b.post(b.owner.token, { instanceId: ID });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ status: "WRITTEN", provider: "kite", asOf: NOW.toISOString(), written: ["ohlc", "last-price"] });
    expect(Object.fromEntries((r.json() as { instruments: Array<{ instrument: string; status: string }> }).instruments.map((i) => [i.instrument, i.status]))).toEqual({ "NSE:NIFTY": "OK", "NSE:BANKNIFTY": "OK", "BSE:SENSEX": "NO_DATA" });
    // the audit row is written BEFORE the provider is read, and what came back is recorded AFTER
    expect(b.calls).toEqual([`feedSource:owner:${ID}`, `audit:started:owner:${ID}`, `bars:NSE:NIFTY:${OWNER_FEED_INTERVAL_SECONDS}`, `bars:NSE:BANKNIFTY:${OWNER_FEED_INTERVAL_SECONDS}`, `bars:BSE:SENSEX:${OWNER_FEED_INTERVAL_SECONDS}`, `audit:finished:owner:${ID}`]);
    const snap = (r.json() as { snapshots: Record<string, string> }).snapshots, sha = (f: string) => createHash("sha256").update(readFileSync(join(b.dir as string, f))).digest("hex");
    expect(snap).toEqual({ ohlc: sha(SNAPSHOT_FILES.ohlc), "last-price": sha(SNAPSHOT_FILES["last-price"]) }); // the hashes are of the documents exactly as written
    expect(b.recorded).toHaveLength(1); expect(b.recorded[0]).toMatchObject({ status: "WRITTEN", snapshots: snap });
    expect(readdirSync(b.dir as string).sort()).toEqual([SNAPSHOT_FILES["last-price"], SNAPSHOT_FILES.ohlc].sort());
    const provider = parseOhlcFile(JSON.parse(readFileSync(join(b.dir as string, SNAPSHOT_FILES.ohlc), "utf8")));
    expect(await provider.candles({ market: "NSE", symbol: "NIFTY", limit: 500, to: NOW.toISOString() })).not.toBeNull(); expect(await provider.candles({ market: "BSE", symbol: "SENSEX", limit: 500, to: NOW.toISOString() })).toBeNull();
    expect(JSON.stringify(r.json())).not.toMatch(/token|secret|api_key/i);
  });
  it("if the read cannot be audited it is not made: the provider is never contacted and nothing is written", async () => {
    const b = await build({ auditFails: true }), r = await b.post(b.owner.token, { instanceId: ID });
    expect(r.statusCode).toBe(500); expect(b.calls).toEqual([`feedSource:owner:${ID}`]); expect(() => readdirSync(b.dir as string)).toThrow();
  });
  it("a refresh that reads nothing usable is still recorded, as such, with no snapshot hashes", async () => {
    const b = await build(); const src = b.calls; void src;
    const store = memoryAuthStore(), auth = new AuthService({ store, audit: async () => undefined, config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
    const u = await traderSession(store, "solo@example.com"), token = u.token, rec: Array<Record<string, unknown>> = [];
    const app = Fastify(); registerAuthRoutes(app, { auth });
    registerIntegrationRoutes(app, { auth, service: { feedSource: async () => ({ provider: "kite", bars: async () => { throw new Error("provider down: token=abc"); } }), feedRefreshStarting: async () => undefined, feedRefreshFinished: async (_u: string, _i: string, r: Record<string, unknown>) => { rec.push(r); } } as never, catalogue: {} as never, cipher: {} as never, ownerFeed: { scope: { mode: "OWNER_ONLY", ownerUserId: (u as { id: string }).id }, dir: join(mkdtempSync(join(tmpdir(), "twins-feed-route-")), "feed"), now: () => NOW } });
    const r = await app.inject({ method: "POST", url: "/integrations/market-feed/refresh", headers: { authorization: `Bearer ${token}` }, payload: { instanceId: ID } });
    expect(r.statusCode).toBe(200); expect(r.json()).toMatchObject({ status: "NOTHING_USABLE", written: [] }); expect((r.json() as { snapshots?: unknown }).snapshots).toBeUndefined();
    expect(rec).toHaveLength(1); expect(rec[0]).toMatchObject({ status: "NOTHING_USABLE" }); expect(JSON.stringify(rec)).not.toContain("token=abc");
  });
  it("another user is refused BEFORE any connection is looked up, and nothing is written", async () => {
    const b = await build(), r = await b.post(b.other.token, { instanceId: ID });
    expect(r.statusCode).toBe(403); expect(r.json()).toMatchObject({ error: "FORBIDDEN", reasons: ["no_licensed_market_feed_for_this_account"] });
    expect(b.calls).toEqual([]); expect(() => readdirSync(b.dir as string)).toThrow();
  });
  it.each([
    ["no feed owner is configured", { scope: () => ({ mode: "UNSCOPED", ownerUserId: null }) as MarketFeedScope }, 409, "no_feed_owner"],
    ["the feed directory is not configured", { dir: null }, 503, "feed_directory_not_configured"],
  ])("refuses when %s, without touching the connection", async (_n, o, status, reason) => {
    const b = await build(o as never), r = await b.post(b.owner.token, { instanceId: ID });
    expect(r.statusCode).toBe(status); expect((r.json() as { reasons: string[] }).reasons).toEqual([reason]); expect(b.calls).toEqual([]);
  });
  it("needs a session and exactly one field, a connection id", async () => {
    const b = await build();
    expect((await b.post("not-a-token", { instanceId: ID })).statusCode).toBe(401);
    for (const body of [{}, { instanceId: "42" }, { instanceId: ID, instruments: ["NSE:RELIANCE"] }, { instanceId: ID, userId: b.other.id }]) expect((await b.post(b.owner.token, body)).statusCode, JSON.stringify(body)).toBe(422);
    expect(b.calls).toEqual([]); // the caller cannot choose instruments or act for someone else
  });
});
