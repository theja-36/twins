import { buildObservation, canonicalIndex, readBoundedText, validateCandleSeries, type CanonicalObservation, type SeriesReport } from "@twins/shared";
import type { ErrorCode, ExchangeResult, LoginCapable, MarketDataCapable, ObserveResult, ProviderAdapter, ProviderManifest, TestContext, TestResult } from "../contract.js";

/**
 * Upstox adapter (R4-D), READ-ONLY, written against the official Upstox developer pages read on 2026-11-15:
 *  - Authentication (/developer/api-documentation/authentication/, /get-token/): OAuth 2.0 authorization code at https://api.upstox.com/v2/login/authorization/dialog, exchanged server-to-server at
 *    POST /v2/login/authorization/token. The access token "expires at 3:30 AM on the day after it was generated". TWINS does NOT run that exchange: the owner completes the login outside TWINS
 *    (or generates the token in the Upstox Developer Apps dashboard, a documented manual method) and stores the access token here as a write-only, encrypted credential.
 *  - Profile (/get-profile/): GET /v2/user/profile, `Authorization: Bearer`, fields include `is_active` (boolean). Error UDAPI100058 = "No segments for these users are active".
 *    TWINS reads ONLY `is_active`; the e-mail, name, user id and broker fields are never stored, returned or logged.
 *  - Full market quote (/get-full-market-quote/): GET /v2/market-quote/quotes?instrument_key=..., at most 500 keys. The response map is keyed "SEGMENT:SYMBOL" (NOT the request key); each entry
 *    carries `instrument_token` = the request key, `last_price`, `timestamp` and `last_trade_time`. The page is AMBIGUOUS about times: `timestamp` is described as milliseconds but its example is
 *    ISO-8601 with "+05:30"; `last_trade_time` is described as milliseconds and its example is a 13-digit string. TWINS therefore uses ONLY `last_trade_time` as the exchange time, and only in the
 *    documented 13-digit epoch-millisecond form; `timestamp` is kept as a PROVIDER time when it is ISO-8601 with an explicit offset or 13 digits. Anything else is refused, never guessed.
 *  - Historical candles v3 (/v3/get-historical-candle-data/): GET /v3/historical-candle/{instrument_key}/{unit}/{interval}/{to_date}/{from_date}; each candle [timestamp, open, high, low, close,
 *    volume, open_interest]. The table says the timestamp is a number but the sample is ISO-8601 with "+05:30": ONLY an ISO string with an explicit offset is accepted.
 *  - Instruments (/instruments/): gzipped JSON master files; `instrument_key` is "<segment>|<trading_symbol>" and "remains unique for each instrument"; `exchange_token` "may be reused".
 *  - Rate limits (/rate-limiting/): "Other standard APIs" 50/s, 500/min, 2000/30 min, per user per API; market-quote APIs are not named there, so TWINS stays far below (one request per test).
 * No order, GTT or payout path exists in this file: the host is fixed, every call is a GET, redirects are refused and responses are size-capped while reading.
 */
export const UPSTOX_MANIFEST: ProviderManifest = {
  id: "upstox", version: "1", name: "Upstox", category: "MARKET_DATA", classification: "OFFICIAL_API", hubSupport: "FULL", authMethod: "API_KEY", docUrl: "https://upstox.com/developer/api-documentation/",
  summary: "Official broker API used READ-ONLY for index quotes and historical candles. The daily access token comes from your Upstox login (OAuth 2.0) or the Developer Apps dashboard and lapses at 03:30 IST; TWINS never places orders through it.",
  fields: [
    { key: "label", label: "Connection label", type: "string", required: true, secret: false, pattern: "[A-Za-z0-9 _.-]{1,60}", maxLength: 60, help: "A name for this connection." },
    { key: "client_id", label: "API key (client id)", type: "string", required: false, secret: false, pattern: "[A-Za-z0-9-]{8,64}", maxLength: 64, help: "From your Upstox app. Needed only to sign in from here; it appears in the sign-in address." },
    { key: "redirect_uri", label: "Redirect URL", type: "string", required: false, secret: false, pattern: "(https://[A-Za-z0-9.-]{1,120}|http://(localhost|127\\.0\\.0\\.1))(:[0-9]{2,5})?(/[A-Za-z0-9._~/-]{0,150})?", maxLength: 200, help: "Must match the redirect URL of your Upstox app exactly. Use this hub's address (shown in the sign-in section)." },
    { key: "client_secret", label: "API secret", type: "string", required: false, secret: true, pattern: "[A-Za-z0-9._-]{6,128}", maxLength: 128, hint: "LAST4", help: "From your Upstox app. Needed to sign in from here. Stored encrypted; never shown again." },
    { key: "access_token", label: "Access token (daily)", type: "string", required: false, secret: true, pattern: "[A-Za-z0-9._-]{20,2048}", maxLength: 2048, hint: "LAST4", help: "Leave empty and use Sign in with Upstox. Fill it only if you already hold today's token (for example from the Developer Apps dashboard). It stops working at 03:30 IST." },
  ],
  capabilities: ["API_KEY", "OAUTH", "TEST_CONNECTION", "DISCONNECT", "CREDENTIAL_ROTATION", "POLLING"],
  tokenExpiry: { field: "access_token", dailyCutoffIst: "03:30", source: "https://upstox.com/developer/api-documentation/get-token/" },
  login: { codeParam: "code", requires: { config: ["client_id", "redirect_uri"], secret: ["client_secret"] }, produces: "access_token", steps: ["In your Upstox app, set the redirect URL to the address shown below, and save the same address in this connection's configuration with the API key.", "Store the API secret.", "Choose Sign in with Upstox and log in on Upstox's page (PIN and TOTP are entered there, never here).", "Upstox sends you back here and the hub exchanges the one-time code for today's access token."] },
  licensingNote: "Upstox sets the terms for API access and market data; plan cost and redistribution terms were not stated on the pages read 2026-11-15 and are not verified here.",
};

const HOST = "https://api.upstox.com", MAX_BYTES = 4_000_000;
const KEY = /^[A-Z][A-Z_]{1,15}\|[A-Za-z0-9 &._-]{1,60}$/;
export const isUpstoxKey = (s: string): boolean => KEY.test(s);
const EPOCH_MS = /^\d{13}$/, ISO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?([+-]\d{2}:\d{2}|Z)$/;
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** Exchange time: ONLY the documented 13-digit epoch-ms string (or the same as a JSON number). */
export function upstoxExchangeTime(v: unknown): string | null | "INVALID" {
  if (v === undefined || v === null) return null;
  const t = typeof v === "number" && Number.isInteger(v) ? String(v) : v;
  return typeof t === "string" && EPOCH_MS.test(t) ? new Date(Number(t)).toISOString() : "INVALID";
}
/** Provider time: ISO-8601 with an explicit offset, or 13-digit epoch ms. Nothing else. */
export function upstoxProviderTime(v: unknown): string | null | "INVALID" {
  if (v === undefined || v === null) return null;
  if (typeof v === "string" && ISO_OFFSET.test(v) && Number.isFinite(Date.parse(v))) return new Date(Date.parse(v)).toISOString();
  return upstoxExchangeTime(v);
}

export type UpstoxResult<T> = { ok: true; value: T } | { ok: false; code: ErrorCode; status: number | null; providerCode: string | null };
export interface UpstoxOptions { token: string; signal?: AbortSignal; fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; maxReadAttempts?: number }
const PROVIDER_CODE = /^UDAPI\d{3,8}$/;

export function createUpstoxClient(o: UpstoxOptions) {
  const doFetch = o.fetch ?? fetch, sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))), attempts = Math.min(Math.max(o.maxReadAttempts ?? 2, 1), 3);
  async function get(path: string): Promise<UpstoxResult<Record<string, unknown>>> {
    let last: UpstoxResult<never> = { ok: false, code: "NETWORK", status: null, providerCode: null };
    for (let a = 1; a <= attempts; a++) {
      let res: Response;
      try { res = await doFetch(`${HOST}${path}`, { method: "GET", headers: { authorization: `Bearer ${o.token}`, accept: "application/json" }, redirect: "error", ...(o.signal ? { signal: o.signal } : {}) }); }
      catch (e) { last = { ok: false, code: o.signal?.aborted || (e as { name?: string })?.name === "AbortError" ? "TIMEOUT" : "NETWORK", status: null, providerCode: null }; if (last.code === "TIMEOUT" || a === attempts) return last; await sleep(300 * 2 ** (a - 1)); continue; }
      const s = res.status;
      if (s === 429 || s >= 500) { last = { ok: false, code: s === 429 ? "RATE_LIMITED" : "SERVER_ERROR", status: s, providerCode: null }; try { await res.body?.cancel(); } catch { /* ignore */ } if (a === attempts) return last; const ra = Number(res.headers.get("retry-after")); await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 5000) : 500 * 2 ** (a - 1)); continue; }
      const b = await readBoundedText(res, MAX_BYTES);
      if (!b.ok) return { ok: false, code: b.reason === "too_large" ? "BAD_RESPONSE" : "NETWORK", status: s, providerCode: null };
      let j: Record<string, unknown> | null = null; try { j = rec(JSON.parse(b.text)); } catch { j = null; }
      const errs = Array.isArray(j?.["errors"]) ? (j?.["errors"] as unknown[]) : [], first = rec(errs[0]), pc = typeof first?.["errorCode"] === "string" && PROVIDER_CODE.test(first["errorCode"]) ? first["errorCode"] : typeof first?.["error_code"] === "string" && PROVIDER_CODE.test(first["error_code"]) ? first["error_code"] : null;
      if (s === 401) return { ok: false, code: "CREDENTIAL_EXPIRED", status: s, providerCode: pc };
      if (s === 403) return { ok: false, code: "PERMISSION_DENIED", status: s, providerCode: pc };
      if (s >= 400) return { ok: false, code: pc === "UDAPI100058" ? "PERMISSION_DENIED" : pc === "UDAPI1087" || pc === "UDAPI100011" || pc === "UDAPI1021" ? "NOT_SUPPORTED" : "BAD_RESPONSE", status: s, providerCode: pc };
      if (!j || j["status"] !== "success") return { ok: false, code: "BAD_RESPONSE", status: s, providerCode: pc };
      return { ok: true, value: j };
    }
    return last;
  }
  return {
    /** Only `is_active` is read. */
    async profile(): Promise<UpstoxResult<{ isActive: boolean | null }>> { const r = await get("/v2/user/profile"); if (!r.ok) return r; const d = rec(r.value["data"]); if (!d) return { ok: false, code: "BAD_RESPONSE", status: null, providerCode: null }; return { ok: true, value: { isActive: typeof d["is_active"] === "boolean" ? d["is_active"] : null } }; },
    /** One full quote. The entry is located by `instrument_token` === the requested key (the map key format differs and is not trusted). More than one entry for the key is refused. */
    async quote(key: string): Promise<UpstoxResult<{ entry: Record<string, unknown> | null; returnedKeys: string[] }>> {
      if (!KEY.test(key)) return { ok: false, code: "BAD_RESPONSE", status: null, providerCode: null };
      const r = await get(`/v2/market-quote/quotes?${new URLSearchParams({ instrument_key: key }).toString()}`); if (!r.ok) return r;
      const d = rec(r.value["data"]); if (!d) return { ok: false, code: "BAD_RESPONSE", status: null, providerCode: null };
      const entries = Object.values(d).map(rec).filter((x): x is Record<string, unknown> => x !== null);
      const matching = entries.filter((e) => e["instrument_token"] === key);
      if (matching.length > 1) return { ok: false, code: "BAD_RESPONSE", status: null, providerCode: null };
      return { ok: true, value: { entry: matching[0] ?? null, returnedKeys: entries.map((e) => (typeof e["instrument_token"] === "string" ? e["instrument_token"].slice(0, 80) : "?")) } };
    },
    /** Historical candles (v3). Dates are YYYY-MM-DD; `unit`/`interval` are checked against the documented values. */
    async candles(key: string, q: { unit: "minutes" | "hours" | "days" | "weeks" | "months"; interval: number; toDate: string; fromDate: string }): Promise<UpstoxResult<unknown[]>> {
      const okInterval = q.unit === "minutes" ? q.interval >= 1 && q.interval <= 300 : q.unit === "hours" ? q.interval >= 1 && q.interval <= 5 : q.interval === 1;
      if (!KEY.test(key) || !Number.isInteger(q.interval) || !okInterval || !/^\d{4}-\d{2}-\d{2}$/.test(q.toDate) || !/^\d{4}-\d{2}-\d{2}$/.test(q.fromDate) || q.fromDate > q.toDate) return { ok: false, code: "BAD_RESPONSE", status: null, providerCode: null };
      const r = await get(`/v3/historical-candle/${encodeURIComponent(key)}/${q.unit}/${q.interval}/${q.toDate}/${q.fromDate}`); if (!r.ok) return r;
      const c = rec(r.value["data"])?.["candles"]; return Array.isArray(c) ? { ok: true, value: c } : { ok: false, code: "BAD_RESPONSE", status: null, providerCode: null };
    },
  };
}

/** Maps one documented candle array to a canonical CANDLE observation. Only ISO-8601 times with an explicit offset are accepted (see the header). */
export function upstoxCandleObservation(raw: unknown, ident: { key: string; canonicalId: string; exchange: string; segment: string; symbol: string; interval: string }, now: Date): CanonicalObservation {
  const a = Array.isArray(raw) ? raw : [];
  const t = typeof a[0] === "string" && ISO_OFFSET.test(a[0]) && Number.isFinite(Date.parse(a[0])) ? new Date(Date.parse(a[0])).toISOString() : a[0] === undefined ? null : "INVALID";
  return buildObservation({ identity: { provider: "upstox", providerInstrumentId: ident.key, canonicalInstrumentId: ident.canonicalId, exchange: ident.exchange, segment: ident.segment, symbol: ident.symbol }, expected: { canonicalInstrumentId: ident.canonicalId, exchange: ident.exchange, providerInstrumentId: ident.key }, type: "CANDLE", interval: ident.interval, values: { open: a[1], high: a[2], low: a[3], close: a[4], volume: a[5], openInterest: a[6] }, currency: null, exchangeTimestamp: t, provenance: "HISTORICAL" }, { now, maxAgeMs: Number.MAX_SAFE_INTEGER });
}
export function upstoxCandleSeries(rows: readonly unknown[], ident: Parameters<typeof upstoxCandleObservation>[1], o: { intervalSeconds: number; isTradingDay: (ymd: string) => boolean; holidaysConfigured: boolean; now: Date }): { candles: CanonicalObservation[]; invalid: number; report: SeriesReport } {
  const all = rows.map((r) => upstoxCandleObservation(r, ident, o.now)), v = validateCandleSeries(all, o);
  return { candles: v.candles, invalid: all.filter((c) => c.quality === "INVALID").length, report: v.report };
}

/** Instrument-master records (already decompressed and JSON-parsed): identity checks only. A key that appears twice is refused on both rows (the document says keys are unique). */
export interface UpstoxInstrument { instrumentKey: string; segment: string; instrumentType: string; tradingSymbol: string; exchangeToken: string; lotSize: number | null; expiryEpochMs: number | null; strike: string | null; underlyingKey: string | null }
export function parseUpstoxInstruments(records: readonly unknown[]): { valid: UpstoxInstrument[]; rejected: Array<{ index: number; reason: string }> } {
  const out: Array<UpstoxInstrument | null> = [], rejected: Array<{ index: number; reason: string }> = [], seen = new Map<string, number>();
  records.forEach((x, index) => {
    const r = rec(x), key = typeof r?.["instrument_key"] === "string" ? r["instrument_key"] : "", seg = typeof r?.["segment"] === "string" ? r["segment"] : "", type = typeof r?.["instrument_type"] === "string" ? r["instrument_type"] : "";
    const reject = (reason: string) => { rejected.push({ index, reason }); out.push(null); };
    if (!r) return reject("not_an_object");
    if (!KEY.test(key)) return reject("bad_instrument_key");
    if (!key.startsWith(`${seg}|`)) return reject("segment_mismatch");
    if (!/^[A-Z]{2,10}$/.test(type)) return reject("bad_instrument_type");
    const tok = r["exchange_token"], exchangeToken = typeof tok === "string" || (typeof tok === "number" && Number.isInteger(tok)) ? String(tok) : "";
    if (!/^\d{1,12}$/.test(exchangeToken)) return reject("bad_exchange_token");
    const derivative = type === "FUT" || type === "CE" || type === "PE";
    const lot = r["lot_size"], lotSize = typeof lot === "number" && Number.isInteger(lot) && lot > 0 ? lot : null;
    if (derivative && lotSize === null) return reject("bad_lot_size");
    const exp = r["expiry"], expiryEpochMs = typeof exp === "number" && Number.isInteger(exp) && exp > 0 ? exp : null;
    if (derivative && expiryEpochMs === null) return reject("bad_expiry");
    const sp = r["strike_price"], strike = typeof sp === "number" && Number.isFinite(sp) && sp > 0 ? String(sp) : null;
    if ((type === "CE" || type === "PE") && strike === null) return reject("bad_strike");
    const und = typeof r["underlying_key"] === "string" && KEY.test(r["underlying_key"]) ? r["underlying_key"] : null;
    if (derivative && und === null) return reject("bad_underlying");
    const prev = seen.get(key);
    if (prev !== undefined) { out[prev] = null; rejected.push({ index: prev, reason: "duplicate_instrument_key" }); return reject("duplicate_instrument_key"); }
    seen.set(key, out.length);
    out.push({ instrumentKey: key, segment: seg, instrumentType: type, tradingSymbol: typeof r["trading_symbol"] === "string" ? r["trading_symbol"].slice(0, 60) : "", exchangeToken, lotSize, expiryEpochMs, strike, underlyingKey: und });
  });
  return { valid: out.filter((x): x is UpstoxInstrument => x !== null), rejected: rejected.sort((a, b) => a.index - b.index) };
}

const MAX_QUOTE_AGE_MS = 15 * 60_000;
/**
 * R4.1: `indexKeysConfirmed`. The Upstox index instrument keys are NOT confirmed against Upstox's instrument master, so by default (the registry's `verified` flag) this adapter requests NO index
 * quote: `observe` answers NOT_SUPPORTED and the connection test proves authentication only (data flow "not measured"). Tests that exercise the quote path pass `true` explicitly.
 */
export function createUpstoxAdapter(opts: { fetch?: typeof fetch; indexKeysConfirmed?: boolean } = {}): ProviderAdapter & MarketDataCapable & LoginCapable {
  const confirmed = (id: string): boolean => opts.indexKeysConfirmed ?? canonicalIndex(id)?.providers.upstox?.verified === true;
  const client = (ctx: TestContext) => { const token = ctx.secret["access_token"]; return token && /^[A-Za-z0-9._-]{20,2048}$/.test(token) ? createUpstoxClient({ token, signal: ctx.signal, maxReadAttempts: 1, ...(opts.fetch ? { fetch: opts.fetch } : {}) }) : null; };
  const observeWith = async (c: ReturnType<typeof createUpstoxClient>, ctx: TestContext, canonicalId: string): Promise<{ observation: CanonicalObservation } | { errorCode: ErrorCode }> => {
    const inst = canonicalIndex(canonicalId), key = inst?.providers.upstox?.key;
    if (!inst || !key) return { errorCode: "NOT_SUPPORTED" };
    const r = await c.quote(key); if (!r.ok) return { errorCode: r.code };
    const e = r.value.entry;
    return { observation: buildObservation({
      identity: { provider: "upstox", providerInstrumentId: e ? key : (r.value.returnedKeys[0] ?? "").slice(0, 60), canonicalInstrumentId: inst.id, exchange: inst.exchange, segment: inst.segment, symbol: inst.symbol },
      expected: { canonicalInstrumentId: inst.id, exchange: inst.exchange, providerInstrumentId: key },
      type: "QUOTE", values: { last: e?.["last_price"] }, currency: null, exchangeTimestamp: e ? upstoxExchangeTime(e["last_trade_time"]) : null, providerTimestamp: e ? upstoxProviderTime(e["timestamp"]) : null, provenance: "LIVE", responseRef: null,
    }, { now: ctx.now(), maxAgeMs: 60_000 }) };
  };
  return {
    manifest: UPSTOX_MANIFEST,
    /**
     * R4.1, OAuth 2.0 authorization code (https://upstox.com/developer/api-documentation/authorize/ and /get-token/, read 2026-11-15). Dialog: GET /login/authorization/dialog with client_id,
     * redirect_uri ("must match the URL provided during app generation"), response_type=code and an optional state that "will be returned after authentication". The page gives the path only; the
     * host and /v2 prefix are those of the token call's documented sample (https://api.upstox.com/v2/login/authorization/token). Only public values are in the address.
     */
    loginUrl(config, state): string | null {
      const id = config["client_id"], ru = config["redirect_uri"];
      if (typeof id !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(id) || typeof ru !== "string" || !ru || !/^[A-Za-z0-9._-]{8,200}$/.test(state)) return null;
      return `${HOST}/v2/login/authorization/dialog?${new URLSearchParams({ response_type: "code", client_id: id, redirect_uri: ru, state }).toString()}`;
    },
    /**
     * R4.1: the documented token call. ONE POST (application/x-www-form-urlencoded: code, client_id, client_secret, redirect_uri, grant_type=authorization_code), never retried: "The code sent as
     * part of this request is valid for a single use". Only `access_token` is read. The answer also carries e-mail, user name, user id and an `extended_token`: none of them is read or kept.
     * This is the only non-GET request in this file and it can reach only the fixed token path.
     */
    async exchange(ctx: TestContext, code: string): Promise<ExchangeResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0, fail = (errorCode: ErrorCode): ExchangeResult => ({ ok: false, errorCode, latencyMs: ms() });
      const id = ctx.config["client_id"], ru = ctx.config["redirect_uri"], sec = ctx.secret["client_secret"];
      if (typeof id !== "string" || !id || typeof ru !== "string" || !ru || !sec) return fail("AUTH_FAILED");
      if (!/^[A-Za-z0-9_-]{4,128}$/.test(code)) return fail("BAD_RESPONSE");
      let res: Response;
      try { res = await (opts.fetch ?? globalThis.fetch)(`${HOST}/v2/login/authorization/token`, { method: "POST", headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code, client_id: id, client_secret: sec, redirect_uri: ru, grant_type: "authorization_code" }).toString(), redirect: "error", signal: ctx.signal }); }
      catch (e) { return fail(ctx.signal.aborted || (e as { name?: string })?.name === "AbortError" ? "TIMEOUT" : "NETWORK"); }
      const st = res.status, b = await readBoundedText(res, 65_536);
      if (st === 429) return fail("RATE_LIMITED");
      if (st >= 500) return fail("SERVER_ERROR");
      if (!b.ok) return fail(b.reason === "too_large" ? "BAD_RESPONSE" : "NETWORK");
      if (st >= 400) return fail(/UDAPI100099/.test(b.text) ? "RATE_LIMITED" : "AUTH_FAILED"); // wrong client id / secret (UDAPI100069), redirect mismatch (UDAPI100070), invalid or used code (UDAPI100057): nothing from the body is echoed
      let j: Record<string, unknown> | null = null; try { j = rec(JSON.parse(b.text)); } catch { j = null; }
      const token = j?.["access_token"];
      return typeof token === "string" && /^[A-Za-z0-9._-]{20,2048}$/.test(token) ? { ok: true, secret: { access_token: token }, latencyMs: ms() } : fail("BAD_RESPONSE");
    },
    async observe(ctx: TestContext, canonicalId: string): Promise<ObserveResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0, c = client(ctx);
      if (!confirmed(canonicalId)) return { ok: false, errorCode: "NOT_SUPPORTED", latencyMs: ms() }; // before any request
      if (!c) return { ok: false, errorCode: "AUTH_FAILED", latencyMs: ms() };
      const r = await observeWith(c, ctx, canonicalId);
      return "observation" in r ? { ok: true, observation: r.observation, latencyMs: ms() } : { ok: false, errorCode: r.errorCode, latencyMs: ms() };
    },
    async test(ctx: TestContext): Promise<TestResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0, c = client(ctx);
      if (!c) return { ok: false, errorCode: "AUTH_FAILED", latencyMs: ms(), authenticated: false, receivingData: null };
      const p = await c.profile();
      if (!p.ok) return { ok: false, errorCode: p.code, latencyMs: ms(), authenticated: false, receivingData: null };
      if (p.value.isActive === false) return { ok: false, errorCode: "PERMISSION_DENIED", latencyMs: ms(), authenticated: true, receivingData: null, evidence: { accountActive: false } };
      // authenticated. Data flow is measured separately and only from the documented exchange-time field.
      if (!confirmed("NSE:NIFTY 50")) return { ok: true, errorCode: null, latencyMs: ms(), authenticated: true, receivingData: null, evidence: { accountActive: p.value.isActive, quoteTimestamp: "NOT_REQUESTED" } };
      const o = await observeWith(c, ctx, "NSE:NIFTY 50");
      if (!("observation" in o)) return { ok: true, errorCode: null, latencyMs: ms(), authenticated: true, receivingData: null, evidence: { accountActive: p.value.isActive, quoteTimestamp: "ABSENT" } };
      const ob = o.observation, hasExchange = ob.exchangeTimestamp !== null, quoteTimestamp = hasExchange ? "EXCHANGE" : ob.providerTimestamp !== null ? "PROVIDER_ONLY" : ob.issues.some((i) => i.code === "INVALID_TIMESTAMP") ? "UNPARSABLE" : "ABSENT";
      if (ob.issues.some((i) => i.code === "INSTRUMENT_MISMATCH") || !hasExchange) return { ok: true, errorCode: null, latencyMs: ms(), authenticated: true, receivingData: null, evidence: { accountActive: p.value.isActive, quoteTimestamp } };
      const age = ctx.now().getTime() - Date.parse(ob.exchangeTimestamp as string);
      return { ok: true, errorCode: null, latencyMs: ms(), authenticated: true, receivingData: ob.quality !== "INVALID" && age >= -120_000 && age <= MAX_QUOTE_AGE_MS, evidence: { accountActive: p.value.isActive, quoteTimestamp } };
    },
  };
}
