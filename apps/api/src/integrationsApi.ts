import { NO_FEED_REASON, mayUseMarketData, type MarketFeedScope } from "@twins/shared";
import { atomicSnapshotWriter, refreshOwnerFeed } from "./integrations/ownerFeed.js";
import { FEED_INSTRUMENTS } from "./integrations/service.js";
import { atomicOptionSnapshotWriter, refreshOwnerOptionFeed } from "./integrations/ownerOptionFeed.js";
import type { OptionDataQuery } from "./integrations/contract.js";
import { loadAgentRulesConfig } from "@twins/agents";
import { loadKiteWiringConfig } from "@twins/kite";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PlatformError, TRADER_PROVIDER_IDS, authorize, isAdministrator, ownerScope, toErrorBody, type Permission } from "@twins/types";
import type { AuthService } from "@twins/auth";
import { bearerSessionToken } from "./authApi.js";
import { body, query, uuid } from "./userApi.js";
import type { IntegrationService } from "./integrations/service.js";
import type { Catalogue } from "./integrations/catalogue.js";
import type { EnvelopeCipher } from "./integrations/secretCipher.js";

/**
 * Integration Control Plane routes (Stage 10.1): session-protected and owner-scoped exactly like the other private routes. Identity is the verified session (a body or query naming a user is refused). No response ever contains a secret or
 * ciphertext: credentials are WRITE-ONLY here. Permissions are finer than "settings": `integrations:read` (view), `integrations:configure` (create, configure, test, enable, disable) and `integrations:credentials` (write, rotate, revoke,
 * disconnect, reconnect). They stay owner-scoped: everyone works on their OWN connections. D25 (19 November 2026): an administrator connects the platform's providers (signals, news, AI, market data); a TRADER may
 * create a connection only to their own BROKER (TRADER_PROVIDER_IDS) and sees only those providers in the catalogue. A trader's existing non-broker connections keep working until the owner moves them.
 */
const KEY = /^[A-Za-z0-9_.:-]{8,128}$/;
const idem = (v: unknown): string => { if (typeof v !== "string" || !KEY.test(v)) throw new PlatformError("VALIDATION", "idempotencyKey must be 8-128 characters (letters, digits, _ . : -)"); return v; };
const manifestView = (m: Catalogue["manifests"][number]) => ({ id: m.id, name: m.name, version: m.version, category: m.category, classification: m.classification, hubSupport: m.hubSupport, authMethod: m.authMethod, capabilities: m.capabilities, docUrl: m.docUrl, summary: m.summary, testOnly: m.testOnly === true, externalSteps: m.externalSteps ?? [], licensingNote: m.licensingNote,
  fields: m.fields.map((f) => ({ key: f.key, label: f.label, type: f.type, required: f.required, secret: f.secret, enumValues: f.enumValues ?? null, maxLength: f.maxLength ?? null, help: f.help ?? null })),
  /* R4.1 */ login: m.login ? { codeParam: m.login.codeParam, requires: { config: [...m.login.requires.config], secret: [...m.login.requires.secret] }, produces: m.login.produces, steps: [...m.login.steps], headless: m.login.headless === true } : null, tokenExpiry: m.tokenExpiry ? { field: m.tokenExpiry.field, dailyCutoffIst: m.tokenExpiry.dailyCutoffIst } : null });
/** What one refresh reads: 15-minute bars over the last 20 calendar days (about 250 trading bars, what the scanner looks back over), and a newest bar no older than four days (so a weekend refresh still writes Friday's bars; the engines apply their own, stricter staleness rule when they read them). */
export const OWNER_FEED_INTERVAL_SECONDS = 900, OWNER_FEED_LOOKBACK_BARS = 20 * 96, OWNER_FEED_MAX_BAR_AGE_SECONDS = 4 * 86_400;
/**
 * What one option-data refresh reads (owner decision D15): the two indices the scanner covers, their two nearest option expiries, 15 strikes each side of the money (at most 252 instruments,
 * one quote request). The freshness limits are the research agents' own (`quotes.unavailableMinutes`, `quotes.futureToleranceMinutes`), so the feed never writes a quote the agents would refuse as too old.
 * The chain's width and the option-to-index time window are the Kite wiring's values (operator-overridable; their defaults are placeholders, not tuned product decisions).
 */
export const OPTION_FEED_UNDERLYINGS = ["NIFTY", "BANKNIFTY"] as const, OPTION_FEED_EXPIRIES = 2, OPTION_FEED_QUOTE_STRIKES_EACH_SIDE = 15;
export function optionFeedQuery(env: Record<string, string | undefined> = process.env): OptionDataQuery {
  const w = loadKiteWiringConfig(loadAgentRulesConfig(env), env);
  return { underlyings: OPTION_FEED_UNDERLYINGS, optionExpiries: OPTION_FEED_EXPIRIES, quoteStrikesEachSide: Math.max(OPTION_FEED_QUOTE_STRIKES_EACH_SIDE, w.chainStrikesEachSide), chainStrikesEachSide: w.chainStrikesEachSide, underlyingWindowMs: w.underlyingWindowMs, maxQuoteAgeMs: w.quoteMaxAgeMs, futureToleranceMs: w.futureToleranceMs };
}
export function registerIntegrationRoutes(app: FastifyInstance, deps: { auth: AuthService; service: IntegrationService; catalogue: Catalogue; cipher: EnvelopeCipher; /** Owner feed (D3 / D13): the market feed scope and the directory its snapshots are written to. Absent: the refresh route answers that no feed is configured. */ ownerFeed?: { scope: MarketFeedScope; dir: string | null; now?: () => Date; /** What the option-data refresh asks for. Default: built from this process's settings on each press (a malformed setting refuses the press, it does not stop the server). */ optionQuery?: () => OptionDataQuery } }): void {
  const { auth, service } = deps;
  const send = (reply: FastifyReply, e: unknown): FastifyReply => { const { status, body: b } = toErrorBody(e); return reply.code(status).send(b); };
  const admins = new WeakMap<object, boolean>(); // per request: whether the verified session is an administrator (D25)
  const who = async (req: FastifyRequest, perm: Permission): Promise<string> => { const a = await auth.authenticate(bearerSessionToken(req.headers.authorization)); const userId = ownerScope(a.principal); authorize(a.principal, perm, userId); admins.set(req, isAdministrator(a.principal)); return userId; };
  const traderMay = (req: FastifyRequest, providerId: string): boolean => admins.get(req) === true || TRADER_PROVIDER_IDS.has(providerId);
  const get = <P = Record<string, string>>(path: string, perm: Permission, h: (u: string, req: FastifyRequest<{ Params: P; Querystring: Record<string, string>; Body: unknown }>, reply: FastifyReply) => Promise<unknown>): void => { app.get<{ Params: P; Querystring: Record<string, string> }>(path, async (req, reply) => { try { return await h(await who(req as never, perm), req as never, reply); } catch (e) { return send(reply, e); } }); };
  const post = <P = Record<string, string>>(path: string, perm: Permission, h: (u: string, req: FastifyRequest<{ Params: P; Querystring: Record<string, string>; Body: unknown }>, reply: FastifyReply) => Promise<unknown>): void => { app.post<{ Params: P; Body: unknown }>(path, async (req, reply) => { try { return await h(await who(req as never, perm), req as never, reply); } catch (e) { return send(reply, e); } }); };
  type Id = { id: string };

  get("/integrations/catalogue", "integrations:read", async (_u, req) => { query(req, []); return { manifests: deps.catalogue.manifests.filter((m) => traderMay(req, m.id)).map(manifestView), secretStore: { configured: deps.cipher.configured }, grantsApproval: false }; });
  get("/integrations/instances", "integrations:read", async (u, req) => { query(req, []); return { instances: await service.list(u) }; });
  get<Id>("/integrations/instances/:id", "integrations:read", async (u, req) => { query(req, []); return { instance: await service.get(u, uuid(req.params.id, "id")) }; });
  get<Id>("/integrations/instances/:id/history", "integrations:read", async (u, req) => { query(req, []); return service.history(u, uuid(req.params.id, "id")); });
  // 26 Nov 2026: MY BROKER ACCOUNT, read-only, the caller's OWN connection only (another user's connection is 404 under row-level security). No credential in the answer; not cached.
  get<Id>("/integrations/instances/:id/broker-account", "integrations:read", async (u, req, reply) => { query(req, []); const r = await service.brokerAccount(u, uuid(req.params.id, "id")); reply.header("cache-control", "no-store"); return r; });
  // R4: provider readiness (documented capability + the user's own connection facts) and read-only market-data verification from the user's own connections
  get("/integrations/readiness", "integrations:read", async (u, req) => { query(req, []); return { providers: await service.readiness(u) }; });
  // OWNER FEED (owner decisions D3 and D13). The feed owner, and nobody else, refreshes the engines' price snapshots from their OWN connection by pressing a button: this route is that button.
  // Nothing schedules it. The gate is checked BEFORE the connection or its credential is touched; the three confirmed indices are the only instruments read; the result says what was written and what was not.
  post("/integrations/market-feed/refresh", "integrations:configure", async (u, req, reply) => {
    const b = body(req as never, ["instanceId"], ["instanceId"]), id = b["instanceId"], f = deps.ownerFeed;
    if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new PlatformError("VALIDATION", "choose one of your own market-data connections", ["invalid: instanceId"]);
    if (!f || f.scope.mode !== "OWNER_ONLY") throw new PlatformError("CONFLICT", "no market feed owner is configured on this server", ["no_feed_owner"]);
    if (!mayUseMarketData(f.scope, u)) throw new PlatformError("FORBIDDEN", "market-derived data is licensed to another account", [NO_FEED_REASON]);
    if (!f.dir) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the feed directory is not configured on this server", ["feed_directory_not_configured"]);
    const source = await service.feedSource(u, id);
    await service.feedRefreshStarting(u, id); // audited before the provider is contacted
    const out = await refreshOwnerFeed({ scope: f.scope, userId: u, source, instruments: Object.keys(FEED_INSTRUMENTS), intervalSeconds: OWNER_FEED_INTERVAL_SECONDS, lookbackBars: OWNER_FEED_LOOKBACK_BARS, maxBarAgeSeconds: OWNER_FEED_MAX_BAR_AGE_SECONDS, now: (f.now ?? (() => new Date()))(), write: atomicSnapshotWriter(f.dir) });
    if (out.status === "REFUSED") throw new PlatformError("CONFLICT", "the feed could not be refreshed", [out.reason.toLowerCase()]);
    await service.feedRefreshFinished(u, id, out); // the connection's history says what was read and written; "last data" moves only when something usable arrived
    return reply.code(200).send(out);
  });
  // OWNER FEED, OPTION DATA (owner decision D15: "yes, as a separate button"). The feed owner, and nobody else, reads the instrument list and the near-the-money option quotes from their OWN connection by
  // pressing this button. It is NOT part of the price-bar refresh above and neither runs the other. Nothing schedules it. The gate is checked BEFORE the connection or its credential is touched.
  post("/integrations/option-data/refresh", "integrations:configure", async (u, req, reply) => {
    const b = body(req as never, ["instanceId"], ["instanceId"]), id = b["instanceId"], f = deps.ownerFeed;
    if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new PlatformError("VALIDATION", "choose one of your own market-data connections", ["invalid: instanceId"]);
    if (!f || f.scope.mode !== "OWNER_ONLY") throw new PlatformError("CONFLICT", "no market feed owner is configured on this server", ["no_feed_owner"]);
    if (!mayUseMarketData(f.scope, u)) throw new PlatformError("FORBIDDEN", "market-derived data is licensed to another account", [NO_FEED_REASON]);
    if (!f.dir) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the feed directory is not configured on this server", ["feed_directory_not_configured"]);
    let q: OptionDataQuery;
    try { q = (f.optionQuery ?? (() => optionFeedQuery()))(); } catch { throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the option feed's settings are not valid on this server", ["option_feed_misconfigured"]); }
    const source = await service.optionFeedSource(u, id);
    await service.optionRefreshStarting(u, id); // audited before the provider is contacted
    const out = await refreshOwnerOptionFeed({ scope: f.scope, userId: u, source, query: q, now: (f.now ?? (() => new Date()))(), write: atomicOptionSnapshotWriter(f.dir) });
    if (out.status === "REFUSED") throw new PlatformError("CONFLICT", "the option data could not be refreshed", [out.reason.toLowerCase()]);
    await service.optionRefreshFinished(u, id, out); // the connection's history says what was read and written, or that the provider failed
    return reply.code(200).send(out);
  });
  get("/integrations/market-data/checks", "integrations:read", async (u, req) => { query(req, []); return { checks: await service.marketDataChecks(u, 20) }; });
  post("/integrations/market-data/checks", "integrations:configure", async (u, req, reply) => { const b = body(req as never, ["instrument", "instanceIds"], ["instrument", "instanceIds"]); return reply.code(200).send(await service.checkMarketData(u, { instrument: b["instrument"], instanceIds: b["instanceIds"] })); });

  post("/integrations/instances", "integrations:configure", async (u, req, reply) => {
    const b = body(req as never, ["providerId", "name", "config"], ["providerId", "name"]);
    if (typeof b["providerId"] !== "string") throw new PlatformError("VALIDATION", "providerId must be text");
    if (!traderMay(req, b["providerId"])) throw new PlatformError("FORBIDDEN", "only your own broker can be connected from a trader account; platform sources are connected by an administrator", ["trader_broker_only"]);
    const r = await service.create(u, { providerId: b["providerId"], name: b["name"] as string, config: b["config"] });
    return reply.code(r.created ? 201 : 200).send({ instance: r.instance, created: r.created });
  });
  post<Id>("/integrations/instances/:id/config", "integrations:configure", async (u, req, reply) => { const b = body(req as never, ["config"], ["config"]); return reply.code(200).send({ instance: await service.configure(u, uuid(req.params.id, "id"), b["config"]) }); });
  post<Id>("/integrations/instances/:id/credentials", "integrations:credentials", async (u, req, reply) => {
    const b = body(req as never, ["secret", "idempotencyKey"], ["secret", "idempotencyKey"]), r = await service.putCredential(u, uuid(req.params.id, "id"), { secret: b["secret"], idempotencyKey: idem(b["idempotencyKey"]) });
    return reply.code(200).send({ instance: r.instance, version: r.version, created: r.created }); // metadata only: the secret is not echoed, not even masked
  });
  post<Id>("/integrations/instances/:id/credentials/revoke", "integrations:credentials", async (u, req, reply) => { body(req as never, []); return reply.code(200).send({ instance: await service.revokeCredentials(u, uuid(req.params.id, "id")) }); });
  post<Id>("/integrations/instances/:id/test", "integrations:configure", async (u, req, reply) => { body(req as never, []); return reply.code(200).send(await service.test(u, uuid(req.params.id, "id"))); });
  // R4.1: provider sign-in from the hub (Kite login, Upstox OAuth 2.0). `start` returns the provider's own sign-in address and a state; `complete` exchanges the one-time code on the server. Neither response carries a credential.
  post<Id>("/integrations/instances/:id/login/start", "integrations:credentials", async (u, req, reply) => { body(req as never, []); return reply.code(200).send(await service.loginStart(u, uuid(req.params.id, "id"))); });
  post<Id>("/integrations/instances/:id/login/complete", "integrations:credentials", async (u, req, reply) => { const b = body(req as never, ["code", "state"], ["code", "state"]); return reply.code(200).send(await service.loginComplete(u, uuid(req.params.id, "id"), { code: b["code"], state: b["state"] })); });
  post<Id>("/integrations/instances/:id/enable", "integrations:configure", async (u, req, reply) => { body(req as never, []); return reply.code(200).send({ instance: await service.enable(u, uuid(req.params.id, "id")) }); });
  post<Id>("/integrations/instances/:id/disable", "integrations:configure", async (u, req, reply) => { body(req as never, []); return reply.code(200).send({ instance: await service.disable(u, uuid(req.params.id, "id")) }); });
  post<Id>("/integrations/instances/:id/disconnect", "integrations:credentials", async (u, req, reply) => { body(req as never, []); return reply.code(200).send({ instance: await service.disconnect(u, uuid(req.params.id, "id")) }); });
  post<Id>("/integrations/instances/:id/reconnect", "integrations:credentials", async (u, req, reply) => { body(req as never, []); return reply.code(200).send({ instance: await service.reconnect(u, uuid(req.params.id, "id")) }); });
}
