/**
 * PER-TRADER BROKER CONNECTIONS AND LIVE TRADING (owner decision, 5 Dec 2026; migrations 0109-0113). TRADER only, the trader's OWN data only (identity from the verified session; row-level
 * security in the database). Nothing here returns a credential, token or key: secrets go in, sealed, and never come back.
 *   GET  /brokers                                  the supported brokers (public metadata), the trader's connections, mode, live activation (each condition) and live limits
 *   POST /brokers/connections                      { broker, label, app }: a new connection with the trader's own API app credentials (sealed)
 *   POST /brokers/connections/:id/sign-in          the broker's sign-in URL (one-time state, 15 minutes)
 *   POST /brokers/connections/:id/session          { state?, params }: completes the sign-in (redirect parameters, a pasted token, or the stored key) and verifies at once
 *   POST /brokers/connections/:id/verify           one authenticated read at the broker
 *   POST /brokers/connections/:id/disconnect       cancels the connection's open live orders, returns the trader to PAPER, ERASES the credentials
 *   POST /brokers/mode                             { mode, expectedVersion, connectionId?, confirmation? }: PAPER always and at once; LIVE needs a verified broker signed in within 30 minutes and the typed phrase
 *   GET  /live/limits, POST /live/limits           the trader's live limits (versioned)
 *   POST /live/orders/preview                      { decisionId | exit, contract, side, quantity, orderType, limitPrice, triggerPrice, product }: a ticket with the checks and the terms hash
 *   POST /live/orders/:id/confirm                  { termsHash }: submits the previewed ticket (re-checks everything)
 *   POST /live/orders/:id/cancel                   cancels one live order (never blocked)
 *   POST /live/orders/cancel-all                   cancels every open live order of the trader (never blocked)
 *   GET  /live/orders, /live/positions, /live/funds
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PlatformError, authorize, ownerScope, toErrorBody, type Permission } from "@twins/types";
import type { AuthService } from "@twins/auth";
import { BrokerStoreError } from "@twins/database";
import { ALL_BROKER_HOSTS, BROKER_REGISTRY, EnvelopeCipher, LiveTradingError, LiveTradingService as LiveTradingServiceImpl, SecretStoreError, cachedInstrumentMasters, fetchBrokerHttp, legacyGateFacts, loadKeyRing, type LiveTradingService } from "@twins/brokers";
import { isKillSwitchActive } from "@twins/runtime-state";
import type { LiveContract, LiveOrderIntent } from "@twins/execution";
import { requireSession } from "./authApi.js";
import { body, query, uuid } from "./userApi.js";

export interface BrokerApiDeps { auth: AuthService; live: LiveTradingService }
const str = (v: unknown, name: string, re: RegExp): string => { if (typeof v !== "string" || !re.test(v)) throw new PlatformError("VALIDATION", "invalid field", [name]); return v; };
const numIn = (v: unknown, name: string, min: number, max: number, int = false): number => { if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (int && !Number.isInteger(v))) throw new PlatformError("VALIDATION", "invalid field", [name]); return v; };
const strMap = (v: unknown, name: string): Record<string, string> => {
  if (v === undefined || v === null) return {};
  if (typeof v !== "object" || Array.isArray(v)) throw new PlatformError("VALIDATION", "invalid field", [name]);
  const out: Record<string, string> = {}; for (const [k, x] of Object.entries(v as Record<string, unknown>)) { if (!/^[A-Za-z]{2,30}$/.test(k) || typeof x !== "string" || x.length > 4096) throw new PlatformError("VALIDATION", "invalid field", [`${name}.${k.slice(0, 30)}`]); out[k] = x; }
  if (Object.keys(out).length > 8) throw new PlatformError("VALIDATION", "invalid field", [name]); return out;
};
const priceOrNull = (v: unknown, name: string): number | null => (v === null || v === undefined ? null : numIn(v, name, 0.0001, 10_000_000));
function contractOf(v: unknown): LiveContract {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new PlatformError("VALIDATION", "invalid field", ["contract"]);
  const c = v as Record<string, unknown>, allowed = ["exchange", "tradingSymbol", "underlying", "instrumentType", "expiry", "strike", "optionType"];
  for (const k of Object.keys(c)) if (!allowed.includes(k)) throw new PlatformError("VALIDATION", "unknown field", [`contract.${k.slice(0, 30)}`]);
  const instrumentType = str(c["instrumentType"], "contract.instrumentType", /^(future|option|equity)$/) as LiveContract["instrumentType"];
  return { exchange: str(c["exchange"], "contract.exchange", /^(NSE|BSE|NFO|BFO)$/), tradingSymbol: c["tradingSymbol"] === undefined || c["tradingSymbol"] === "" ? "" : str(c["tradingSymbol"], "contract.tradingSymbol", /^[A-Za-z0-9 &_.-]{1,60}$/),
    underlying: str(c["underlying"], "contract.underlying", /^[A-Za-z0-9&_-]{1,30}$/).toUpperCase(), instrumentType, expiry: c["expiry"] === null || c["expiry"] === undefined ? null : str(c["expiry"], "contract.expiry", /^\d{4}-\d{2}-\d{2}$/),
    strike: c["strike"] === null || c["strike"] === undefined ? null : numIn(c["strike"], "contract.strike", 0.01, 10_000_000), optionType: c["optionType"] === null || c["optionType"] === undefined ? null : (str(c["optionType"], "contract.optionType", /^(CE|PE)$/) as "CE" | "PE") };
}

export function registerBrokerRoutes(app: FastifyInstance, d: BrokerApiDeps): void {
  const send = (reply: FastifyReply, e: unknown): FastifyReply => {
    if (e instanceof LiveTradingError) return reply.code(e.status).header("cache-control", "no-store").send({ error: e.code, message: e.message, reasons: e.reasons.slice(0, 20) });
    if (e instanceof BrokerStoreError) return reply.code(e.code === "NOT_FOUND" ? 404 : 409).header("cache-control", "no-store").send({ error: e.code, message: e.message, reasons: [] });
    if (e instanceof SecretStoreError) return reply.code(503).send({ error: "VAULT_UNAVAILABLE", message: "the credential vault is not available", reasons: [e.code] });
    const { status, body: b } = toErrorBody(e); return reply.code(status).send(b);
  };
  const who = async (req: FastifyRequest, perm: Permission): Promise<string> => { const a = await requireSession(d.auth, req); const u = ownerScope(a.principal); authorize(a.principal, perm, u); return u; };
  const route = (method: "GET" | "POST") => (path: string, perm: Permission, h: (u: string, req: FastifyRequest) => Promise<unknown>): void => {
    app.route({ method, url: path, handler: async (req, reply) => { try { const out = await h(await who(req, perm), req); return reply.header("cache-control", "no-store").send(out); } catch (e) { return send(reply, e); } } });
  };
  const get = route("GET"), post = route("POST");
  const idOf = (req: FastifyRequest): string => uuid((req.params as { id?: string }).id, "id");
  const registry = Object.values(BROKER_REGISTRY).map((m) => ({ id: m.id, name: m.name, signIn: m.signIn, appFields: m.appFields, sessionFields: m.sessionFields, supportsStopOrders: m.supportsStopOrders, marketOrdersAllowedByBroker: m.marketOrdersAllowedByBroker, notes: m.notes, docs: m.docs }));

  get("/brokers", "broker:read", async (u, req) => { query(req, []); return { brokers: registry, ...(await d.live.status(u)) }; });
  post("/brokers/connections", "broker:write", async (u, req) => {
    const b = body(req, ["broker", "label", "app"], ["broker", "label"]);
    return { connection: await d.live.connect(u, { broker: str(b["broker"], "broker", /^[a-z]{3,12}$/), label: str(b["label"], "label", /^[A-Za-z0-9 ._()-]{1,60}$/), app: strMap(b["app"], "app") }) };
  });
  post("/brokers/connections/:id/sign-in", "broker:write", async (u, req) => { body(req, []); return d.live.startSignIn(u, idOf(req)); });
  post("/brokers/connections/:id/session", "broker:write", async (u, req) => {
    const b = body(req, ["state", "params"], ["params"]);
    return { connection: await d.live.completeSignIn(u, idOf(req), { state: b["state"] === undefined || b["state"] === null ? null : str(b["state"], "state", /^[0-9a-f]{48}$/), params: strMap(b["params"], "params") }) };
  });
  post("/brokers/connections/:id/verify", "broker:write", async (u, req) => { body(req, []); return { connection: await d.live.verify(u, idOf(req)) }; });
  post("/brokers/connections/:id/disconnect", "broker:write", async (u, req) => { body(req, []); return d.live.disconnect(u, idOf(req)); });
  post("/brokers/mode", "settings:write", async (u, req) => {
    const b = body(req, ["mode", "expectedVersion", "connectionId", "confirmation"], ["mode", "expectedVersion"]);
    const mode = str(b["mode"], "mode", /^(PAPER|LIVE)$/) as "PAPER" | "LIVE";
    return d.live.selectMode(u, { mode, expectedVersion: numIn(b["expectedVersion"], "expectedVersion", 0, 1_000_000, true), connectionId: b["connectionId"] === undefined || b["connectionId"] === null ? null : uuid(String(b["connectionId"]), "connectionId"),
      confirmation: b["confirmation"] === undefined || b["confirmation"] === null ? null : str(b["confirmation"], "confirmation", /^[A-Za-z ]{1,80}$/) });
  });
  get("/live/limits", "broker:read", async (u, req) => { query(req, []); return { limits: await d.live.limits(u) }; });
  post("/live/limits", "settings:write", async (u, req) => {
    const b = body(req, ["dailyLossLimit", "maxOrderValue", "maxOpenPositions", "marketOrdersAllowed", "liveAutoExecute", "defaultLots", "expectedVersion"], ["dailyLossLimit", "maxOrderValue", "maxOpenPositions", "marketOrdersAllowed", "liveAutoExecute", "defaultLots", "expectedVersion"]);
    if (typeof b["marketOrdersAllowed"] !== "boolean" || typeof b["liveAutoExecute"] !== "boolean") throw new PlatformError("VALIDATION", "invalid field", ["marketOrdersAllowed / liveAutoExecute: true or false"]);
    return { limits: await d.live.setLimits(u, { dailyLossLimit: numIn(b["dailyLossLimit"], "dailyLossLimit", 1, 100_000_000), maxOrderValue: numIn(b["maxOrderValue"], "maxOrderValue", 1, 1_000_000_000), maxOpenPositions: numIn(b["maxOpenPositions"], "maxOpenPositions", 1, 100, true),
      marketOrdersAllowed: b["marketOrdersAllowed"], liveAutoExecute: b["liveAutoExecute"], defaultLots: numIn(b["defaultLots"], "defaultLots", 1, 50, true), expectedLatest: numIn(b["expectedVersion"], "expectedVersion", 0, 1_000_000, true) }) };
  });
  post("/live/orders/preview", "orders:write", async (u, req) => {
    const b = body(req, ["decisionId", "exit", "contract", "side", "quantity", "orderType", "limitPrice", "triggerPrice", "product"], ["contract", "side", "quantity", "orderType", "product"]);
    const terms: LiveOrderIntent = { contract: contractOf(b["contract"]), side: str(b["side"], "side", /^(BUY|SELL)$/) as "BUY" | "SELL", quantity: numIn(b["quantity"], "quantity", 1, 1_000_000, true),
      orderType: str(b["orderType"], "orderType", /^(LIMIT|SL|MARKET|SL-M)$/) as LiveOrderIntent["orderType"], limitPrice: priceOrNull(b["limitPrice"], "limitPrice"), triggerPrice: priceOrNull(b["triggerPrice"], "triggerPrice"), product: str(b["product"], "product", /^(MIS|NRML)$/) as "MIS" | "NRML" };
    const r = await d.live.preview(u, { decisionId: b["decisionId"] === undefined || b["decisionId"] === null ? null : uuid(String(b["decisionId"]), "decisionId"), exit: b["exit"] === true, terms });
    return { ok: r.ok, ticket: { id: r.ticket.id, termsHash: r.ticket.termsSha256, expiresAt: r.ticket.expiresAt, terms: r.ticket.terms }, checks: r.preview.checks, limits: r.limits, quote: r.preview.quote, funds: r.preview.funds, requiredMargin: r.preview.requiredMargin, notional: r.preview.notional, broker: r.preview.adapterName };
  });
  post("/live/orders/:id/confirm", "orders:write", async (u, req) => {
    const b = body(req, ["termsHash"], ["termsHash"]), out = await d.live.confirm(u, idOf(req), str(b["termsHash"], "termsHash", /^[0-9a-f]{64}$/));
    return out.status === "REFUSED" ? { status: out.status, reasons: out.reasons.slice(0, 20), orderId: null, state: null } : { status: out.status, reasons: [], orderId: out.order.id, state: out.order.state };
  });
  post("/live/orders/cancel-all", "orders:write", async (u, req) => { body(req, []); return d.live.cancelAll(u, "trader"); });
  post("/live/orders/:id/cancel", "orders:write", async (u, req) => { body(req, []); return d.live.cancel(u, idOf(req)); });
  get("/live/orders", "orders:read", async (u, req) => {
    query(req, []); const r = await d.live.orders(u);
    return { orders: r.orders.map((o) => ({ id: o.id, broker: o.adapterName, decisionRef: o.decisionRef, state: o.state, brokerOrderId: o.brokerOrderId, filledQuantity: o.filledQuantity, averagePrice: o.averagePrice, request: o.request, createdAt: o.createdAt, updatedAt: o.updatedAt,
      events: o.events.map((e) => ({ seq: e.seq, at: e.at, type: e.type })) })), tickets: r.tickets.map((t) => ({ id: t.id, state: t.state, origin: t.origin, decisionId: t.decisionId, termsHash: t.termsSha256, terms: t.terms, createdAt: t.createdAt, expiresAt: t.expiresAt, liveOrderId: t.liveOrderId })) };
  });
  get("/live/positions", "positions:read", async (u, req) => { query(req, []); return { positions: await d.live.positions(u) }; });
  get("/live/funds", "broker:read", async (u, req) => { query(req, []); return { funds: await d.live.funds(u) }; });
}

/** The production wiring (one service per process): the API's key ring, the real HTTPS transport to the brokers' allow-listed hosts (ORDER calls locked unless the live master switch is on),
 *  the public instrument masters (cached), and the platform kill switch read fail-closed. `TWINS_BROKER_REDIRECT_URL` is the URL registered with each trader's broker app (the TWINS Brokers page). */
let shared: { db: unknown; live: LiveTradingService } | null = null;
export function buildLiveTradingService(db: ConstructorParameters<typeof LiveTradingServiceImpl>[0]["db"], env: Record<string, string | undefined> = process.env): LiveTradingService {
  if (shared && shared.db === db) return shared.live;
  const http = fetchBrokerHttp({ allowedHosts: ALL_BROKER_HOSTS });
  const live = new LiveTradingServiceImpl({ db, env, cipher: new EnvelopeCipher(loadKeyRing(env)), http, instruments: cachedInstrumentMasters(http), killSwitchActive: () => isKillSwitchActive().catch(() => true),
    redirectUri: env["TWINS_BROKER_REDIRECT_URL"] || "https://localhost/brokers" });
  shared = { db, live }; return live;
}
/** GET /trading-mode's gate facts from the same activation (so both reads agree). */
export const liveGateFactsFor = (live: LiveTradingService) => async (userId: string): Promise<Record<string, boolean>> => legacyGateFacts((await live.activation(userId)).activation);
