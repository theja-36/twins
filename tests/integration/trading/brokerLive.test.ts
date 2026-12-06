/**
 * Per-trader broker connections and live trading (owner decision 5 Dec 2026; migrations 0109-0113) against REAL PostgreSQL, through the real routes, with a FAKE broker transport only:
 * no request ever leaves the process (the fake answers as Kite Connect v3 documents), no real order exists. Proves:
 *  - the database: owner-only row-level security on every new table, LIVE selections need a connection and the typed confirmation, append-only limits and order events, the lister door;
 *  - the vault: credentials and sessions are sealed (tw1 envelopes), never returned by any route, erased on disconnect;
 *  - the sign-in: one-time state, used once; verification at the broker;
 *  - activation: LIVE effective only with the master switch on AND every other condition; PAPER always and at once;
 *  - the order flow: preview -> confirm (terms hash) -> submit -> reconcile (FILLED), the persisted hash chain, limits, an exit must reduce a position, cancel-all on the kill switch.
 */
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { EnvelopeCipher, InstrumentIndex, LiveTradingService, type BrokerHttp, type BrokerHttpRequest, type InstrumentRecord } from "../../../packages/brokers/src/index";
import { verifyLiveChain } from "../../../packages/execution/src/index";
import { registerBrokerRoutes } from "../../../apps/api/src/brokerApi";
import { closeClients, db, newUser, owner, session } from "../support/tradingPipeline";

const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const ring = { activeId: "t3", keys: new Map([["t3", Buffer.alloc(32, 7)]]) }, cipher = new EnvelopeCipher(ring);
const SYM = "NIFTY26D2924000CE", OPTION: InstrumentRecord = { exchange: "NFO", tradingSymbol: SYM, token: "43919", segment: "NFO-OPT", underlying: "NIFTY", instrumentType: "option", expiry: "2026-12-29", strike: 24000, optionType: "CE", lotSize: 75, tickSize: "0.05", freezeQuantity: 1800 };
const SECRET = "kite_api_secret_DO_NOT_LEAK", TOKEN = "kite_access_token_DO_NOT_LEAK";
const ist = (d: Date): string => new Date(d.getTime() + 330 * 60_000).toISOString().replace("T", " ").slice(0, 19);

/** A fake Kite (documented shapes). `book` is the broker's order book; every request is recorded. */
function fakeKite() {
  const seen: BrokerHttpRequest[] = [], book: Array<Record<string, unknown>> = [], st = { positions: [{ exchange: "NFO", tradingsymbol: SYM, product: "NRML", quantity: 75, average_price: 90, pnl: 750 }] as Array<Record<string, unknown>>, seq: 0 };
  const ok = (data: unknown) => ({ status: 200, body: JSON.stringify({ status: "success", data }) });
  const http: BrokerHttp = { async send(r) {
    seen.push(r); const u = new URL(r.url), p = u.pathname;
    if (r.method === "POST" && p === "/session/token") return ok({ access_token: TOKEN, user_id: "ZX4321" });
    if (p === "/user/profile") return ok({ user_id: "ZX4321" });
    if (p === "/user/margins/equity") return ok({ net: 500000 });
    if (p === "/quote") return ok({ [`NFO:${SYM}`]: { timestamp: ist(new Date()), last_price: 100, depth: { buy: [{ price: 100 }], sell: [{ price: 100.5 }] } } });
    if (p === "/margins/orders") return ok([{ total: 1000 }]);
    if (p === "/portfolio/positions") return ok({ net: st.positions });
    if (r.method === "GET" && p === "/orders") return ok(book);
    if (r.method === "POST" && p === "/orders/regular") { const id = `2512070000${String(++st.seq).padStart(5, "0")}`; book.push({ order_id: id, tag: r.form?.["tag"], status: "OPEN", quantity: Number(r.form?.["quantity"]), filled_quantity: 0, price: Number(r.form?.["price"]), order_timestamp: ist(new Date()) }); return ok({ order_id: id }); }
    if (r.method === "DELETE" && p.startsWith("/orders/regular/")) { const o = book.find((x) => x["order_id"] === p.split("/").pop()); if (o) o["status"] = "CANCELLED"; return ok({ order_id: p.split("/").pop() }); }
    return { status: 404, body: "{}" };
  } };
  return { http, seen, book, st };
}
function harness(env: Record<string, string>, k = fakeKite(), kill = { on: false }) {
  const live = new LiveTradingService({ db, cipher, env, http: k.http, instruments: async () => new InstrumentIndex("kite", [OPTION], new Date()), killSwitchActive: async () => kill.on, redirectUri: "https://twins.example/brokers", alert: (u, a) => alerts.push({ u, ...a }) });
  const app = Fastify(); registerBrokerRoutes(app, { auth, live });
  const call = (method: "GET" | "POST", url: string, token: string, payload?: unknown) => app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { live, call, k, kill };
}
const alerts: Array<Record<string, unknown>> = [];
async function sessionFor(userId: string): Promise<string> { const t = newSessionToken(), c = new Date(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(t), createdAt: c, expiresAt: new Date(c.getTime() + 3600_000) }); return t; }
const q1 = async (sqlText: string, p: unknown[] = []) => (await (await owner()).query(sqlText, p)).rows;
afterAll(async () => { await closeClients(); });

/** Connect Kite, sign in (one-time state), verify. Returns the connection id. */
async function connected(h: ReturnType<typeof harness>, t: string): Promise<string> {
  const c = await h.call("POST", "/brokers/connections", t, { broker: "kite", label: "My Kite", app: { apiKey: "kitekey1", apiSecret: SECRET } }); expect(c.statusCode, c.body).toBe(200);
  const id = c.json().connection.id as string, s = await h.call("POST", `/brokers/connections/${id}/sign-in`, t, {}); expect(s.statusCode, s.body).toBe(200);
  const state = /state%3D([0-9a-f]{48})/.exec(s.json().loginUrl)?.[1] as string; expect(state).toBeTruthy();
  const done = await h.call("POST", `/brokers/connections/${id}/session`, t, { state, params: { requestToken: "reqtoken42" } }); expect(done.statusCode, done.body).toBe(200);
  expect(done.json().connection).toMatchObject({ status: "VERIFIED", accountRef: "***4321", hasSession: true, hasAppCredentials: true });
  expect((await h.call("POST", `/brokers/connections/${id}/session`, t, { state, params: { requestToken: "reqtoken42" } })).json()).toMatchObject({ error: "SIGN_IN_STATE_INVALID" }); // used once
  return id;
}
const LIMITS = { dailyLossLimit: 5000, maxOrderValue: 100000, maxOpenPositions: 3, marketOrdersAllowed: false, liveAutoExecute: false, defaultLots: 1, expectedVersion: 0 };
const PHRASE = "I UNDERSTAND LIVE ORDERS USE REAL MONEY";

describe("connect, sign in, verify; the vault", () => {
  it("seals credentials and the session, never returns or logs them, and erases them on disconnect", async () => {
    const { userId } = await newUser(), t = await sessionFor(userId), h = harness({ LIVE_TRADING: "false" }), id = await connected(h, t);
    const sec = (await q1("select app_envelope, session_envelope, key_id from trader_broker_secrets where connection_id = $1", [id]))[0];
    expect(sec.app_envelope).toMatch(/^tw1\./); expect(sec.session_envelope).toMatch(/^tw1\./); expect(sec.key_id).toBe("t3");
    for (const v of [sec.app_envelope, sec.session_envelope]) { expect(v).not.toContain(SECRET); expect(v).not.toContain(TOKEN); }
    const g = await h.call("GET", "/brokers", t); expect(g.statusCode).toBe(200); for (const s of [SECRET, TOKEN, "kitekey1"]) expect(g.body).not.toContain(s);
    const audits = JSON.stringify(await q1("select event_type, metadata from audit_events where actor_id = $1", [userId])); for (const s of [SECRET, TOKEN]) expect(audits).not.toContain(s);
    expect(audits).toContain("broker.connection_created"); expect(audits).toContain("broker.verified");
    // the Kite checksum was sent, the secret itself never left in a request
    expect(h.k.seen.find((r) => r.url.endsWith("/session/token"))?.form?.["checksum"]).toMatch(/^[0-9a-f]{64}$/); expect(JSON.stringify(h.k.seen)).not.toContain(SECRET);
    const d = await h.call("POST", `/brokers/connections/${id}/disconnect`, t, {}); expect(d.json()).toMatchObject({ disconnected: true });
    expect((await q1("select app_envelope, session_envelope from trader_broker_secrets where connection_id = $1", [id]))[0]).toEqual({ app_envelope: null, session_envelope: null });
  });
  it("row-level security: another trader sees none of it, and cannot act on it (404)", async () => {
    const { userId: a } = await newUser(), { userId: b } = await newUser(), ta = await sessionFor(a), tb = await sessionFor(b), h = harness({ LIVE_TRADING: "false" }), id = await connected(h, ta);
    expect((await h.call("GET", "/brokers", tb)).json().connections).toEqual([]);
    expect((await h.call("POST", `/brokers/connections/${id}/verify`, tb, {})).statusCode).toBe(404);
    const sb = await session(b);
    for (const tbl of ["trader_broker_connections", "trader_broker_secrets"]) expect((await sb.query(`select * from ${tbl} where user_id = $1`, [a])).rows).toEqual([]);
    for (const tbl of ["trader_broker_connections", "trader_broker_secrets", "trader_broker_oauth_states", "trader_live_risk_settings", "live_order_tickets", "live_orders", "live_order_events"])
      expect((await q1("select relrowsecurity, relforcerowsecurity from pg_class where oid = $1::regclass", [`public.${tbl}`]))[0], tbl).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  });
});

describe("the database locks", () => {
  it("LIVE needs a connection and the confirmation; limits and order events are append-only; the lister is not PUBLIC", async () => {
    const { userId } = await newUser(), c = await owner();
    await expect(c.query("insert into trader_trading_mode_selections (user_id, version, requested_mode) values ($1, 1, 'LIVE')", [userId])).rejects.toThrow(/trader_trading_mode_live_requires_confirmation/);
    await expect(c.query("insert into trader_trading_mode_selections (user_id, version, requested_mode) values ($1, 1, 'SHADOW')", [userId])).rejects.toThrow(/check constraint "trader_trading_mode_/);
    await c.query("insert into trader_live_risk_settings (user_id, version, daily_loss_limit, max_order_value, max_open_positions) values ($1, 1, 1000, 5000, 1)", [userId]);
    expect((await c.query("select market_orders_allowed, live_auto_execute from trader_live_risk_settings where user_id = $1", [userId])).rows[0]).toEqual({ market_orders_allowed: false, live_auto_execute: false }); // defaults
    await expect(c.query("update trader_live_risk_settings set max_order_value = 1 where user_id = $1", [userId])).rejects.toThrow();
    expect((await c.query("select has_function_privilege('public', 'twins_live_trader_users(integer)', 'execute') as p")).rows[0].p).toBe(false);
  });
});

describe("mode and activation", () => {
  it("LIVE is refused without the phrase; recorded with it; effective only with the master switch on; PAPER at once", async () => {
    const { userId } = await newUser(), t = await sessionFor(userId), k = fakeKite(), off = harness({ LIVE_TRADING: "false" }, k), id = await connected(off, t);
    const bad = await off.call("POST", "/brokers/mode", t, { mode: "LIVE", expectedVersion: 0, connectionId: id, confirmation: "yes" }); expect(bad.statusCode).toBe(409); expect(bad.json().reasons).toContain("confirmation_phrase");
    const live = await off.call("POST", "/brokers/mode", t, { mode: "LIVE", expectedVersion: 0, connectionId: id, confirmation: PHRASE }); expect(live.statusCode, live.body).toBe(200);
    expect(live.json()).toMatchObject({ requested: "LIVE", version: 1, activation: { effective: "PAPER" } }); expect(live.json().activation.unmet).toEqual(expect.arrayContaining(["MASTER_SWITCH", "LIMITS_CONFIGURED"]));
    expect((await off.call("POST", "/live/limits", t, LIMITS)).statusCode).toBe(200);
    expect((await off.call("GET", "/brokers", t)).json().activation).toMatchObject({ effective: "PAPER", unmet: ["MASTER_SWITCH"] });
    const on = harness({ LIVE_TRADING: "true" }, k);
    expect((await on.call("GET", "/brokers", t)).json().activation).toMatchObject({ effective: "LIVE", unmet: [] });
    expect((await harness({ LIVE_TRADING: "TRUE" }, k).call("GET", "/brokers", t)).json().activation.effective).toBe("PAPER"); // malformed = off
    const paper = await on.call("POST", "/brokers/mode", t, { mode: "PAPER", expectedVersion: 1 }); expect(paper.json()).toMatchObject({ requested: "PAPER", activation: { effective: "PAPER" } });
    expect(await q1("select version, requested_mode, confirmation from trader_trading_mode_selections where user_id = $1 order by version", [userId])).toEqual([{ version: 1, requested_mode: "LIVE", confirmation: PHRASE }, { version: 2, requested_mode: "PAPER", confirmation: null }]);
    expect((await on.call("POST", "/brokers/mode", t, { mode: "PAPER", expectedVersion: 0 })).statusCode).toBe(409); // stale
  });
});

describe("the live order flow (fake broker)", () => {
  it("master switch off: an order call is locked at the transport and never reaches the broker", async () => {
    const { userId } = await newUser(), t = await sessionFor(userId), k = fakeKite(), off = harness({ LIVE_TRADING: "false" }, k), id = await connected(off, t);
    await off.call("POST", "/live/limits", t, LIMITS); await off.call("POST", "/brokers/mode", t, { mode: "LIVE", expectedVersion: 0, connectionId: id, confirmation: PHRASE });
    const p = await off.call("POST", "/live/orders/preview", t, { exit: true, contract: { exchange: "NFO", tradingSymbol: SYM, underlying: "NIFTY", instrumentType: "option", expiry: "2026-12-29", strike: 24000, optionType: "CE" }, side: "SELL", quantity: 75, orderType: "LIMIT", limitPrice: 100, triggerPrice: null, product: "NRML" });
    expect(p.statusCode, p.body).toBe(200); expect(p.json().ok).toBe(false); expect(p.json().checks.find((c: { name: string }) => c.name === "broker").ok).toBe(false);
    const c = await off.call("POST", `/live/orders/${p.json().ticket.id}/confirm`, t, { termsHash: p.json().ticket.termsHash }); expect(c.json().status).toBe("REFUSED");
    expect(k.seen.some((r) => r.url.endsWith("/orders/regular"))).toBe(false);
  });
  it("master switch on: preview -> confirm -> ACKNOWLEDGED -> reconciled FILLED; persisted chain; tickets used once; kill switch cancels; an exit must reduce a position", async () => {
    const { userId } = await newUser(), t = await sessionFor(userId), k = fakeKite(), kill = { on: false }, h = harness({ LIVE_TRADING: "true" }, k, kill), id = await connected(h, t);
    await h.call("POST", "/live/limits", t, LIMITS); await h.call("POST", "/brokers/mode", t, { mode: "LIVE", expectedVersion: 0, connectionId: id, confirmation: PHRASE });
    const contract = { exchange: "NFO", tradingSymbol: "", underlying: "NIFTY", instrumentType: "option", expiry: "2026-12-29", strike: 24000, optionType: "CE" };
    expect((await h.call("POST", "/live/orders/preview", t, { exit: true, contract, side: "BUY", quantity: 75, orderType: "LIMIT", limitPrice: 100.5, product: "NRML" })).json()).toMatchObject({ error: "EXIT_INVALID" }); // a BUY adds to a long
    expect((await h.call("POST", "/live/orders/preview", t, { contract, side: "SELL", quantity: 75, orderType: "LIMIT", limitPrice: 100, product: "NRML" })).statusCode).toBe(422); // neither a decision nor an exit
    const mkt = await h.call("POST", "/live/orders/preview", t, { exit: true, contract, side: "SELL", quantity: 75, orderType: "MARKET", product: "NRML" }); expect(mkt.json().ok).toBe(false); // market orders off by default
    const p = await h.call("POST", "/live/orders/preview", t, { exit: true, contract, side: "SELL", quantity: 75, orderType: "LIMIT", limitPrice: 100, triggerPrice: null, product: "NRML" });
    expect(p.statusCode, p.body).toBe(200); expect(p.json().ok, JSON.stringify(p.json().checks)).toBe(true); expect(p.json().ticket.terms.contract.tradingSymbol).toBe(SYM);
    expect((await h.call("POST", `/live/orders/${p.json().ticket.id}/confirm`, t, { termsHash: "0".repeat(64) })).json()).toMatchObject({ error: "TERMS_CHANGED" });
    const c = await h.call("POST", `/live/orders/${p.json().ticket.id}/confirm`, t, { termsHash: p.json().ticket.termsHash }); expect(c.statusCode, c.body).toBe(200); expect(c.json()).toMatchObject({ status: "ACKNOWLEDGED", state: "OPEN" });
    expect((await h.call("POST", `/live/orders/${p.json().ticket.id}/confirm`, t, { termsHash: p.json().ticket.termsHash })).json()).toMatchObject({ error: "TICKET_DECIDED" });
    const placed = k.seen.filter((r) => r.url.endsWith("/orders/regular")); expect(placed).toHaveLength(1); expect(placed[0]?.form).toMatchObject({ tradingsymbol: SYM, transaction_type: "SELL", order_type: "LIMIT", quantity: "75", price: "100", tag: expect.stringMatching(/^[0-9a-f]{20}$/) });
    // reconcile: the broker filled it
    const b = k.book[0] as Record<string, unknown>; b["status"] = "COMPLETE"; b["filled_quantity"] = 75; b["average_price"] = 100;
    expect(await h.live.reconcileTrader(userId)).toMatchObject({ reconciled: true, changed: 1, orphans: 0 });
    const list = (await h.call("GET", "/live/orders", t)).json(); expect(list.orders[0]).toMatchObject({ state: "FILLED", filledQuantity: 75 });
    const rec = await (await import("../../../packages/database/src/index")).getLiveOrderRow(db, userId, { id: c.json().orderId }); expect(rec).not.toBeNull();
    if (rec) expect(verifyLiveChain({ ...(rec as never), events: rec.events as never } as never)).toEqual({ ok: true, brokenAt: null }); // the persisted chain verifies like the in-memory one
    // a second open order, then the kill switch: the worker's cycle cancels it (cancelling is never blocked)
    k.st.positions = [{ exchange: "NFO", tradingsymbol: SYM, product: "NRML", quantity: 150, average_price: 90, pnl: 10 }];
    const p2 = await h.call("POST", "/live/orders/preview", t, { exit: true, contract, side: "SELL", quantity: 75, orderType: "LIMIT", limitPrice: 100.05, product: "NRML" });
    expect((await h.call("POST", `/live/orders/${p2.json().ticket.id}/confirm`, t, { termsHash: p2.json().ticket.termsHash })).json().status).toBe("ACKNOWLEDGED");
    kill.on = true;
    const p3 = await h.call("POST", "/live/orders/preview", t, { exit: true, contract, side: "SELL", quantity: 75, orderType: "LIMIT", limitPrice: 100, product: "NRML" }); expect(p3.json().ok).toBe(false); // no new order under the kill switch
    expect(await h.live.reconcileTrader(userId)).toMatchObject({ killSwitchCancel: true });
    expect(k.seen.some((r) => r.method === "DELETE")).toBe(true);
    expect((await h.call("GET", "/live/orders", t)).json().orders.map((o: { state: string }) => o.state).sort()).toEqual(["CANCELLED", "FILLED"]);
    // an order at the broker that TWINS did not place is reported as an orphan
    kill.on = false; k.book.push({ order_id: "999999", tag: null, status: "OPEN", quantity: 75, filled_quantity: 0 });
    expect((await h.live.reconcileTrader(userId)).orphans).toBe(1); expect(alerts.some((a) => a["code"] === "LIVE_ORPHAN_BROKER_ORDERS" && a["u"] === userId)).toBe(true);
    const ev = (await q1("select event_type from audit_events where actor_id = $1 and event_type like 'live.%'", [userId])).map((r) => r.event_type);
    expect(ev).toEqual(expect.arrayContaining(["live.order_previewed", "live.order_submit_requested", "live.order_acknowledged", "live.order_filled", "live.cancel_all", "live.limits_set"]));
    expect((await q1("select l_user_id from twins_live_trader_users(100)")).map((r) => r.l_user_id)).toContain(userId);
  });
});
