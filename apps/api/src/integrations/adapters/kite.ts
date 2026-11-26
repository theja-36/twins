import { INTERVAL_SECONDS, KiteClient, KiteError, SUPPORTED_UNDERLYINGS, Session, getAccountSnapshot, getCandles, loginUrl, mapCandles, parseQuoteTimestamp, readOptionSnapshot, type KiteErrorCode, type KiteInstrument, type KiteInterval, type KiteUnderlying, type KiteWiringConfig } from "@twins/kite";
import { buildObservation, canonicalIndex } from "@twins/shared";
import { readKitePortfolio } from "../brokerAccount.js";
import type { AccountCapable, AccountResult, CandleCapable, CandlesResult, ErrorCode, ExchangeResult, LoginCapable, MarketDataCapable, ObserveResult, OptionDataCapable, OptionDataQuery, OptionDataResult, OptionKindReport, ProviderAdapter, ProviderManifest, TestContext, TestResult } from "../contract.js";

/**
 * Zerodha Kite Connect adapter (Stage 10.3): wraps the existing read-only KiteClient behind the common contract. It authenticates with the profile call (the only way a token becomes "verified") and, on the Connect plan only,
 * checks that a NIFTY 50 quote arrives with a FRESH upstream timestamp. The access token is a daily value (owner browser login); an expired one is reported as CREDENTIAL_EXPIRED, never retried. Nothing here can place an order.
 *
 * R4.1 (https://kite.trade/docs/connect/v3/user/, read 2026-11-15): the daily token can be obtained FROM THE HUB. The documented flow is: open https://kite.zerodha.com/connect/login?v=3&api_key=…
 * (an optional `redirect_params`, "URL encoded query params string", is sent back to the registered redirect URL); a successful login "comes back with a request_token as a URL query parameter";
 * POST /session/token with api_key, request_token and checksum = SHA-256(api_key + request_token + api_secret) returns the access_token, which "'ll expire at 6 AM on the next day". The API key
 * is documented as "The public API key", so it is CONFIGURATION here (it must appear in the sign-in address); the api_secret ("Never expose your api_secret") and the access_token are secrets.
 * A connection stored before R4.1 kept the API key inside its encrypted credential: that still works (the adapter reads the configuration first, then the credential).
 * The token answer also carries e-mail, user name, user id, refresh_token ("only available to certain approved platforms"), public_token and enctoken: NONE of them is read or kept.
 */
export const KITE_MANIFEST: ProviderManifest = {
  id: "kite", version: "1", name: "Zerodha Kite Connect", category: "MARKET_DATA", classification: "OFFICIAL_API", hubSupport: "FULL", authMethod: "API_KEY_SECRET",
  docUrl: "https://kite.trade/docs/connect/v3/",
  summary: "Official broker API for NSE index and derivative quotes. Read-only in TWINS: no order endpoint is reachable. The access token is issued daily through the owner's browser login.",
  fields: [
    { key: "plan", label: "Kite plan", type: "enum", required: true, secret: false, enumValues: ["personal", "connect"], help: "Market data needs the paid Connect plan; the free Personal plan has none." },
    { key: "api_key", label: "API key", type: "string", required: true, secret: false, pattern: "[A-Za-z0-9]{6,64}", maxLength: 64, help: "From your Kite Connect app. Zerodha documents it as the public API key; it appears in the sign-in address." },
    { key: "api_secret", label: "API secret", type: "string", required: false, secret: true, pattern: "[A-Za-z0-9]{6,64}", maxLength: 64, hint: "LAST4", help: "From your Kite Connect app. Needed to sign in from here. Stored encrypted; never shown again." },
    { key: "access_token", label: "Access token (daily)", type: "string", required: false, secret: true, pattern: "[A-Za-z0-9_-]{16,128}", maxLength: 128, hint: "LAST4", help: "Leave empty and use Sign in with Kite. Fill it only if you already hold today's token. It stops working at 06:00 IST." },
  ],
  capabilities: ["API_KEY", "OAUTH", "TEST_CONNECTION", "DISCONNECT", "CREDENTIAL_ROTATION", "STREAMING", "POLLING"],
  licensingNote: "Requires a Kite Connect subscription for market data; cost is set by Zerodha and is not tracked here.",
  tokenExpiry: { field: "access_token", dailyCutoffIst: "06:00", source: "https://kite.trade/docs/connect/v3/user/" },
  login: { codeParam: "request_token", requires: { config: ["api_key"], secret: ["api_secret"] }, produces: "access_token", steps: ["In the Kite developer console, set your app's redirect URL to the address shown below.", "Store the API secret.", "Choose Sign in with Kite and log in on Zerodha's page (password and TOTP are entered there, never here).", "Zerodha sends you back here and the hub exchanges the one-time token for today's access token."] },
};
const REQUEST_TOKEN = /^[A-Za-z0-9]{8,64}$/; // the same shape the Kite client enforces
/** The API key is configuration since R4.1; a credential stored earlier holds it inside the envelope. */
const apiKeyOf = (ctx: Pick<TestContext, "config" | "secret">): string | undefined => { const c = ctx.config["api_key"]; return typeof c === "string" && c ? c : ctx.secret["api_key"] || undefined; };

const MAX_QUOTE_AGE_MS = 15 * 60_000;
const MAP: Partial<Record<KiteErrorCode, ErrorCode>> = {
  SESSION_INVALID: "CREDENTIAL_EXPIRED", NO_SESSION: "AUTH_FAILED", AUTH_FAILED: "AUTH_FAILED", RATE_LIMITED: "RATE_LIMITED", TIMEOUT: "TIMEOUT", NETWORK: "NETWORK", SERVER_ERROR: "SERVER_ERROR",
  MALFORMED_RESPONSE: "BAD_RESPONSE", RESPONSE_TOO_LARGE: "BAD_RESPONSE", PLAN_RESTRICTED: "PERMISSION_DENIED", BAD_REQUEST: "PERMISSION_DENIED", CONFIG: "AUTH_FAILED",
  INSTRUMENTS_INVALID: "BAD_RESPONSE", UNSUPPORTED_CONTRACT: "BAD_RESPONSE", UNSUPPORTED_UNDERLYING: "NOT_SUPPORTED", INVALID_REQUEST: "NOT_SUPPORTED", // an instrument list that cannot be trusted is a bad answer, not a server fault
};
export const mapKiteError = (e: unknown): ErrorCode => (e instanceof KiteError ? MAP[e.code] ?? "SERVER_ERROR" : "NETWORK");

/** Kite documents `timestamp` as "The exchange timestamp of the quote packet" (market-quotes page, read 2026-11-15): it is the EXCHANGE time. Absent -> null; present but unparsable -> INVALID. */
const kiteExchangeTime = (v: unknown): string | null | "INVALID" => (v === undefined || v === null ? null : parseQuoteTimestamp(v) ?? "INVALID");

/**
 * The three indices the owner feed may read, with Kite's instrument tokens. Each token is the one recorded for that key in the real instruments dump of 2026-10-31 (the same evidence
 * `CANONICAL_INDICES` cites); no other instrument can be requested through `candles`.
 */
export const KITE_INDEX_INSTRUMENTS: Readonly<Record<string, KiteInstrument>> = Object.fromEntries(([["NSE:NIFTY 50", 256265, "NIFTY 50", "NIFTY", "NSE"], ["NSE:NIFTY BANK", 260105, "NIFTY BANK", "BANKNIFTY", "NSE"], ["BSE:SENSEX", 265, "SENSEX", "SENSEX", "BSE"]] as const)
  .map(([id, token, tradingSymbol, underlying, exchange]) => [id, { token, exchangeToken: 0, tradingSymbol, underlying, kind: "index", exchange, segment: "INDICES", expiry: null, strike: null, optionType: null, lotSize: null, tickSize: 0.05 } satisfies KiteInstrument]));
const KITE_INTERVAL = Object.fromEntries(Object.entries(INTERVAL_SECONDS).map(([k, v]) => [v, k])) as Record<number, KiteInterval>;
/** The instrument list is one large CSV (every exchange): it gets more time than a quote, and still one attempt. */
const OPTION_READ_TIMEOUT_MS = 20_000;
/** Reasons are grouped and counted: the report says WHY entries were left out without listing hundreds of contracts. */
const groupMissing = (missing: ReadonlyArray<{ key: string; reason: string }>): OptionKindReport["missing"] => { const m = new Map<string, number>(); for (const x of missing) { const r = x.reason.slice(0, 60); m.set(r, (m.get(r) ?? 0) + 1); } return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8).map(([reason, count]) => ({ reason, count })); };
export function createKiteAdapter(opts: { fetch?: typeof fetch; baseUrl?: string } = {}): ProviderAdapter & MarketDataCapable & LoginCapable & CandleCapable & OptionDataCapable & AccountCapable {
  const clientFor = (ctx: TestContext): KiteClient | null => {
    const apiKey = apiKeyOf(ctx), token = ctx.secret["access_token"];
    if (!apiKey || !token) return null;
    const session = new Session(ctx.now); session.setToken(token);
    return new KiteClient({ apiKey, session, plan: ctx.config["plan"] === "connect" ? "connect" : "personal", maxRetries: 0, timeoutMs: 8000, ...(opts.fetch ? { fetch: opts.fetch } : {}), ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}) });
  };
  return {
    manifest: KITE_MANIFEST,
    /** R4.1: Zerodha's public sign-in address. Built from the public API key and an opaque state only; no secret is involved. */
    loginUrl(config, state): string | null {
      const k = config["api_key"]; if (typeof k !== "string" || !/^[A-Za-z0-9]{6,64}$/.test(k) || !/^[A-Za-z0-9._-]{8,200}$/.test(state)) return null;
      return `${loginUrl(k)}&redirect_params=${encodeURIComponent(`state=${state}`)}`;
    },
    /** R4.1: the documented token exchange (ONE POST /session/token, never retried). Returns only the access token; every other field of the answer is discarded. */
    async exchange(ctx: TestContext, code: string): Promise<ExchangeResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0, apiKey = apiKeyOf(ctx), apiSecret = ctx.secret["api_secret"];
      if (!apiKey || !apiSecret) return { ok: false, errorCode: "AUTH_FAILED", latencyMs: ms() };
      if (!REQUEST_TOKEN.test(code)) return { ok: false, errorCode: "BAD_RESPONSE", latencyMs: ms() };
      try {
        if (ctx.signal.aborted) return { ok: false, errorCode: "TIMEOUT", latencyMs: ms() };
        const session = new Session(ctx.now), client = new KiteClient({ apiKey, apiSecret, session, plan: "personal", maxRetries: 0, timeoutMs: 8000, ...(opts.fetch ? { fetch: opts.fetch } : {}), ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}) });
        await client.exchangeRequestToken(code);
        const token = session.usableToken();
        return token ? { ok: true, secret: { access_token: token }, latencyMs: ms() } : { ok: false, errorCode: "BAD_RESPONSE", latencyMs: ms() };
      } catch (e) { return { ok: false, errorCode: mapKiteError(e), latencyMs: ms() }; }
    },
    /** D13: historical bars for one allow-listed index (ONE GET /instruments/historical, never retried). Needs the paid data plan on the user's own Kite app; without it Kite answers a permission error, which is reported as such. */
    /**
     * The user's OWN account, read-only (26 Nov 2026): GET /user/profile and /user/margins (packages/kite/src/account.ts) and GET /portfolio/holdings and /portfolio/positions
     * (../brokerAccount.ts). Account reads need no market-data plan. Each part succeeds or fails on its own; a token the server rejects stops every later request.
     */
    async account(ctx: TestContext): Promise<AccountResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0, client = clientFor(ctx);
      if (!client) return { ok: false, errorCode: "AUTH_FAILED", latencyMs: ms() };
      if (ctx.signal.aborted) return { ok: false, errorCode: "TIMEOUT", latencyMs: ms() };
      try {
        const base = await getAccountSnapshot(client, ctx.now), portfolio = await readKitePortfolio(client, ctx.now);
        if (!base.profile.ok && base.profile.code === "SESSION_INVALID") return { ok: false, errorCode: "CREDENTIAL_EXPIRED", latencyMs: ms() };
        return { ok: true, snapshot: { provenance: "BROKER_ACCOUNT_READ", fetchedAt: portfolio.fetchedAt, note: base.note, profile: base.profile, margins: base.margins, holdings: portfolio.holdings, positions: portfolio.positions }, latencyMs: ms() };
      } catch (e) { return { ok: false, errorCode: mapKiteError(e), latencyMs: ms() }; }
    },
    async candles(ctx: TestContext, canonicalId: string, q: { intervalSeconds: number; from: Date; to: Date }): Promise<CandlesResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0, instrument = KITE_INDEX_INSTRUMENTS[canonicalId], interval = KITE_INTERVAL[q.intervalSeconds];
      if (!instrument || !interval) return { ok: false, errorCode: "NOT_SUPPORTED", latencyMs: ms() };
      const client = clientFor(ctx);
      if (!client) return { ok: false, errorCode: "AUTH_FAILED", latencyMs: ms() };
      try {
        if (ctx.signal.aborted) return { ok: false, errorCode: "TIMEOUT", latencyMs: ms() };
        const mapped = mapCandles(await getCandles(client, instrument, { interval, from: q.from, to: q.to }, ctx.now));
        if (!mapped.ok) return { ok: false, errorCode: "BAD_RESPONSE", latencyMs: ms() };
        const all = mapped.value.series.bars, open = mapped.value.lastBarMayBeOpen && all.length > 0, kept = open ? all.slice(0, -1) : all; // the bar still forming is never handed on
        return { ok: true, bars: kept.map((b) => ({ t: b.t, o: b.open, h: b.high, l: b.low, c: b.close, v: b.volume })), openBarDropped: open, latencyMs: ms() };
      } catch (e) { return { ok: false, errorCode: mapKiteError(e), latencyMs: ms() }; }
    },
    /**
     * D15: the option-data read (GET /instruments, GET /quote for the indices, GET /quote for the near-the-money options; none retried). Needs the paid data plan, like every market-data read.
     * Only the supported index underlyings can be named; nothing here can reach an order endpoint (the client's allow-list refuses every other path).
     */
    async optionData(ctx: TestContext, q: OptionDataQuery): Promise<OptionDataResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0;
      if (q.underlyings.length === 0 || q.underlyings.some((u) => !(SUPPORTED_UNDERLYINGS as readonly string[]).includes(u))) return { ok: false, errorCode: "NOT_SUPPORTED", stage: "REQUEST", latencyMs: ms() };
      const apiKey = apiKeyOf(ctx), token = ctx.secret["access_token"];
      if (!apiKey || !token) return { ok: false, errorCode: "AUTH_FAILED", stage: "REQUEST", latencyMs: ms() };
      if (ctx.signal.aborted) return { ok: false, errorCode: "TIMEOUT", stage: "REQUEST", latencyMs: ms() };
      let client: KiteClient;
      try {
        const session = new Session(ctx.now); session.setToken(token);
        client = new KiteClient({ apiKey, session, plan: ctx.config["plan"] === "connect" ? "connect" : "personal", maxRetries: 0, timeoutMs: OPTION_READ_TIMEOUT_MS, ...(opts.fetch ? { fetch: opts.fetch } : {}), ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}) });
      } catch (e) { return { ok: false, errorCode: mapKiteError(e), stage: "REQUEST", latencyMs: ms() }; }
      const wiring: KiteWiringConfig = { quoteMaxAgeMs: q.maxQuoteAgeMs, futureToleranceMs: q.futureToleranceMs, underlyingWindowMs: q.underlyingWindowMs, chainStrikesEachSide: q.chainStrikesEachSide, provenance: { quoteMaxAgeMs: "product_rule", futureToleranceMs: "product_rule", underlyingWindowMs: "unapproved_default", chainStrikesEachSide: "unapproved_default" } };
      const r = await readOptionSnapshot(client, { underlyings: q.underlyings as KiteUnderlying[], optionExpiries: q.optionExpiries, quoteStrikesEachSide: q.quoteStrikesEachSide, wiring, now: ctx.now });
      if (!r.ok) return { ok: false, errorCode: r.stage === "REQUEST" ? "NOT_SUPPORTED" : mapKiteError(r.error), stage: r.stage, latencyMs: ms() }; // a request this adapter will not send is NOT_SUPPORTED; the provider's own message is never passed on
      const v = r.value;
      return { ok: true, documents: v.documents, kinds: v.kinds.map((k) => ({ kind: k.kind as OptionKindReport["kind"], status: k.status, requested: k.requested, included: k.included, asOf: k.asOf, missing: groupMissing(k.missing) })), underlyings: v.selection, referenceAsOf: v.referenceAsOf, instruments: v.instruments, requests: v.requests, latencyMs: ms() };
    },
    /** R4-E: ONE full quote for an allow-listed index, as a canonical observation. Read-only (GET /quote). The quote's day OHLC is NOT carried into the observation: Kite's `ohlc.close` is the PREVIOUS session's close. */
    async observe(ctx: TestContext, canonicalId: string): Promise<ObserveResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0, inst = canonicalIndex(canonicalId), key = inst?.providers.kite?.key;
      if (!inst || !key) return { ok: false, errorCode: "NOT_SUPPORTED", latencyMs: ms() };
      if (ctx.config["plan"] !== "connect") return { ok: false, errorCode: "PERMISSION_DENIED", latencyMs: ms() }; // the Personal plan has no market data
      const client = clientFor(ctx); if (!client) return { ok: false, errorCode: "AUTH_FAILED", latencyMs: ms() };
      try {
        if (ctx.signal.aborted) return { ok: false, errorCode: "TIMEOUT", latencyMs: ms() };
        const data = await client.getJson<Record<string, unknown>>("/quote", { i: key });
        const keys = data && typeof data === "object" ? Object.keys(data) : [];
        const q = (data?.[key] ?? null) as Record<string, unknown> | null;
        const observation = buildObservation({
          identity: { provider: "kite", providerInstrumentId: q ? key : (keys[0] ?? "").slice(0, 60), canonicalInstrumentId: inst.id, exchange: inst.exchange, segment: inst.segment, symbol: inst.symbol },
          expected: { canonicalInstrumentId: inst.id, exchange: inst.exchange, providerInstrumentId: key },
          type: "QUOTE", values: { last: q?.["last_price"] }, currency: null, exchangeTimestamp: q ? kiteExchangeTime(q["timestamp"]) : null, providerTimestamp: null, provenance: "LIVE", responseRef: null,
        }, { now: ctx.now(), maxAgeMs: 60_000 });
        return { ok: true, observation, latencyMs: ms() };
      } catch (e) { return { ok: false, errorCode: mapKiteError(e), latencyMs: ms() }; }
    },
    async test(ctx: TestContext): Promise<TestResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0;
      const fail = (errorCode: ErrorCode, authenticated = false): TestResult => ({ ok: false, errorCode, latencyMs: ms(), authenticated, receivingData: null });
      const apiKey = apiKeyOf(ctx), token = ctx.secret["access_token"];
      if (!apiKey || !token) return fail("AUTH_FAILED");
      try {
        const session = new Session(ctx.now);
        session.setToken(token);
        const plan = ctx.config["plan"] === "connect" ? "connect" : "personal";
        const client = new KiteClient({ apiKey, session, plan, maxRetries: 0, timeoutMs: 8000, ...(opts.fetch ? { fetch: opts.fetch } : {}), ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}) });
        if (ctx.signal.aborted) return fail("TIMEOUT");
        await client.verifySession();
        if (plan !== "connect") return { ok: true, errorCode: null, latencyMs: ms(), authenticated: true, receivingData: null, evidence: { plan } }; // authenticated only: the plan has no market data
        const data = await client.getJson<Record<string, unknown>>("/quote", { i: "NSE:NIFTY 50" });
        const q = data?.["NSE:NIFTY 50"] as Record<string, unknown> | undefined;
        const asOf = q ? parseQuoteTimestamp(q["timestamp"]) : null;
        const quoteTimestamp = !q || q["timestamp"] === undefined || q["timestamp"] === null ? "ABSENT" : asOf === null ? "UNPARSABLE" : "EXCHANGE";
        if (!q || asOf === null) return { ok: true, errorCode: null, latencyMs: ms(), authenticated: true, receivingData: false, evidence: { plan, quoteTimestamp } };
        const age = ctx.now().getTime() - Date.parse(asOf);
        // fresh = a plausible upstream time within the window; a quote far in the past (closed market) is "authenticated, not receiving live data"
        return { ok: true, errorCode: null, latencyMs: ms(), authenticated: true, receivingData: age >= -120_000 && age <= MAX_QUOTE_AGE_MS, evidence: { plan, quoteTimestamp } };
      } catch (e) {
        return fail(mapKiteError(e));
      }
    },
  };
}
