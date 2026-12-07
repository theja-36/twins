import { chainProblem, optionQuoteProblem, quoteProblem, SNAPSHOT_SPECS } from "@twins/agents";
import { buildObservation, canonicalIndex, istDate, readBoundedText } from "@twins/shared";
import type { CandleBar, CandleCapable, CandlesResult, ErrorCode, MarketDataCapable, ObserveResult, OptionDataCapable, OptionDataQuery, OptionDataResult, OptionKindReport, OptionUnderlyingReport, ProviderAdapter, ProviderManifest, RenewCapable, RenewResult, TestContext, TestResult } from "../contract.js";
import { parseDhanValidity } from "./dhan.js";

/**
 * DHAN DATA API (owner request, 7 Dec 2026: "the admin connects ANY ONE of three: Kite, Upstox or Dhan"). READ-ONLY market data for the owner feed, written against Dhan's official
 * documentation as published on 2026-12-07 (dhanhq.co/docs/v2 now redirects to docs.dhanhq.co/api/v2; the text was read from its own export, docs.dhanhq.co/docs-export.md):
 *  - Authentication (/api/v2/authentication): an access token is generated on web.dhan.co (Profile, Trading & Data APIs) and is "valid for 24 hours". Renew Token: GET /v2/RenewToken with the
 *    headers `access-token` and `dhanClientId` "renews a currently active token generated from Dhan Web" for "another 24 hours of validity"; "Renewing an expired token returns an error". Its
 *    sample answer carries `accessToken` and `expiryTime` ("2025-01-01T09:00:00.000", no time zone: read here as IST, the earliest plausible instant). The page does NOT say whether the old
 *    token stops working at once, so a renewed token is stored only after it has been proven.
 *  - User Profile: GET /v2/profile with the header `access-token`, "to check validity of access token and account setup". The current page shows no answer. The page read on 2026-11-15
 *    (./dhan.ts) showed `dhanClientId`, `tokenValidity` ("30/03/2025 15:37", read as IST) and `dataPlan`; each is used only when present.
 *  - Intraday Historical Data: POST /v2/charts/intraday, header `access-token`, body { securityId, exchangeSegment, instrument, interval (1, 5, 15, 25 or 60), oi, fromDate, toDate } with
 *    dates as YYYY-MM-DD; "only 90 days of data can be polled at once". The answer is one list per field (open, high, low, close, volume, timestamp, open_interest) "with one entry per candle,
 *    in the same order"; "timestamp is epoch seconds". Its sample asks 2026-11-13 to 2026-11-14 and answers 1794541500 onwards, which is 09:15 IST on 13 November: the bar's OPEN time, with the
 *    last day asked being the day AFTER the newest day wanted. The page does not say whether the bar still forming is included: every bar whose end is after the read is dropped here.
 *  - Option Chain: POST /v2/optionchain/expirylist { UnderlyingScrip, UnderlyingSeg } answers { data: ["YYYY-MM-DD", ...] }; POST /v2/optionchain { UnderlyingScrip, UnderlyingSeg, Expiry }
 *    answers { data: { last_price, oc: { "<strike>": { ce, pe } } } } where a leg has last_price, oi, volume, top_bid_price, top_bid_quantity, top_ask_price, top_ask_quantity (and implied
 *    volatility and greeks, which TWINS writes as null exactly like the Kite and Upstox paths until their units are confirmed). Both send the headers `client-id` and `access-token`.
 *  - Rate Limits: Option Chain "1 request per 3 seconds" and "10 unique scrips per 8 seconds"; Data APIs 5 requests a second (100,000 a day); non-trading APIs 20 a second.
 *  - "Data APIs need an active Data API subscription on your account" (a paid plan on the owner's Dhan account; a refusal for that reason is reported as PERMISSION_DENIED).
 * WHAT THE OPTION CHAIN DOES NOT PUBLISH, and what TWINS does about it:
 *  - NO TIME. So nothing from it is stamped with TWINS's own clock. Each option read first reads the index's one-minute bars: the end of the newest COMPLETED bar is the provider's own proof
 *    that the market is producing data, and it is the `as_of` written for that underlying's index quote, option quotes and chain. When that bar is older than the quote age limit (a closed
 *    market, a holiday, a stalled feed) no option chain is requested for the underlying and nothing is written for it.
 *  - NO LOT SIZE. So no instrument reference is written from Dhan (a reference without lot sizes would stop every option signal); the kind is reported as omitted and the reference last
 *    written by Kite or Upstox stays, ageing by its own date. KNOWN GAP, not built here: Dhan's segment instrument list (GET /v2/instrument/{exchangeSegment}, for example NSE_FNO) has a
 *    LOT_SIZE column, but it is outside the five requests below. The Dhan card tells the administrator that lot sizes still come from the last Kite or Upstox refresh.
 * WHAT THIS FILE CAN REACH: only the five requests of `DHAN_DATA_ALLOWED`, on the fixed host, with exactly the fixed body keys and the index segment. Every request goes through
 * `assertDhanDataRequest` first; an order, position, funds, trade, e-DIS, kill-switch or any other path - or any other method, query or body key - is refused before anything is sent. Redirects
 * are refused and answers are size-capped while reading. It never signs in: no password, PIN or TOTP is asked for, stored or sent (Dhan's generateAccessToken call is not reachable from here).
 * WHAT IT NEVER DOES: log, echo or return the token; repair a malformed answer (a bad candle fails the whole series; a bad option leg is refused and counted); request a security ID that is
 * not confirmed against Dhan's own pages. Confirmed on 2026-12-07 (packages/shared/src/marketdata/instruments.ts): NIFTY 13, BANKNIFTY 25 and SENSEX 51, the last two from Dhan's own segment
 * list (GET /v2/instrument/IDX_I, read by the owner's session). All three are in the index segment IDX_I, SENSEX included (its row is EXCH_ID BSE, SEGMENT I): the segment sent is always IDX_I.
 */
export const DHAN_DATA_PROVIDER_ID = "dhan-data";
export const DHAN_TOKEN_VALIDITY_HOURS = 24;
const AUTH_DOC = "https://docs.dhanhq.co/api/v2/authentication";
export const DHAN_DATA_MANIFEST: ProviderManifest = {
  id: DHAN_DATA_PROVIDER_ID, version: "1", name: "Dhan (market data)", category: "MARKET_DATA", classification: "OFFICIAL_API", hubSupport: "FULL", authMethod: "API_KEY", docUrl: "https://docs.dhanhq.co/api/v2/",
  summary: "Read-only Dhan market data (index bars and option chains) through Dhan's Data API. The access token lasts 24 hours; TWINS renews it by itself while it is still valid. It cannot place orders.",
  fields: [
    { key: "client_id", label: "Dhan Client ID", type: "string", required: true, secret: false, pattern: "[0-9]{4,20}", maxLength: 20, help: "Your Dhan client ID, shown on web.dhan.co next to the access token." },
    { key: "access_token", label: "Access token", type: "string", required: true, secret: true, pattern: "[A-Za-z0-9._-]{20,2048}", maxLength: 2048, hint: "LAST4", help: "From web.dhan.co, Profile, Trading & Data APIs. Stored encrypted; never shown again." },
  ],
  capabilities: ["API_KEY", "TEST_CONNECTION", "DISCONNECT", "CREDENTIAL_ROTATION", "POLLING"],
  tokenLifetime: { field: "access_token", hours: DHAN_TOKEN_VALIDITY_HOURS, source: AUTH_DOC },
  licensingNote: "Dhan states that Data APIs need an active Data API subscription on the account (a paid plan set by Dhan; pages read 2026-12-07). Redistribution terms for the data were not stated there and are not verified here.",
};

const HOST = "api.dhan.co", MAX_BYTES = 8_000_000, INDEX_SEGMENT = "IDX_I";
const YMD = /^\d{4}-\d{2}-\d{2}$/, SCRIP = /^[0-9]{1,8}$/, INTERVALS: ReadonlySet<number> = new Set([1, 5, 15, 25, 60]);
type Pace = "account" | "data" | "chain";
export interface DhanAllowed { method: "GET" | "POST"; path: string; /** The exact body keys of a POST; null = a GET with no body. */ body: readonly string[] | null; pace: Pace }
/** The ONLY requests this connection can make: on api.dhan.co, one of these (method, path) pairs, with no query and exactly these body keys. */
export const DHAN_DATA_ALLOWED: readonly DhanAllowed[] = [
  { method: "GET", path: "/v2/profile", body: null, pace: "account" },
  { method: "GET", path: "/v2/RenewToken", body: null, pace: "account" },
  { method: "POST", path: "/v2/charts/intraday", body: ["securityId", "exchangeSegment", "instrument", "interval", "oi", "fromDate", "toDate"], pace: "data" },
  { method: "POST", path: "/v2/optionchain/expirylist", body: ["UnderlyingScrip", "UnderlyingSeg"], pace: "chain" },
  { method: "POST", path: "/v2/optionchain", body: ["UnderlyingScrip", "UnderlyingSeg", "Expiry"], pace: "chain" },
];
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const scripNumber = (v: unknown): boolean => typeof v === "number" && Number.isInteger(v) && v > 0 && v < 100_000_000;
/** The value each body key may carry: the index segment only, a numeric security ID, a documented interval, plain dates. */
const BODY_VALUE: Readonly<Record<string, (v: unknown) => boolean>> = {
  securityId: (v) => typeof v === "string" && SCRIP.test(v), exchangeSegment: (v) => v === INDEX_SEGMENT, instrument: (v) => v === "INDEX", interval: (v) => typeof v === "string" && INTERVALS.has(Number(v)), oi: (v) => v === "false",
  fromDate: (v) => typeof v === "string" && YMD.test(v), toDate: (v) => typeof v === "string" && YMD.test(v), UnderlyingScrip: scripNumber, UnderlyingSeg: (v) => v === INDEX_SEGMENT, Expiry: (v) => typeof v === "string" && YMD.test(v),
};
/** Throws unless (method, url, body) is one of the allow-listed read-only requests. Called before EVERY request; nothing else is ever sent. Returns the rule it matched. */
export function assertDhanDataRequest(method: string, url: string, body?: unknown): DhanAllowed {
  let u: URL;
  try { u = new URL(url); } catch { throw new Error("NOT_ALLOWED"); }
  if (u.protocol !== "https:" || u.hostname !== HOST || u.port !== "" || u.username !== "" || u.password !== "" || url.includes("?") || url.includes("#")) throw new Error("NOT_ALLOWED");
  const rule = DHAN_DATA_ALLOWED.find((r) => r.method === method && r.path === u.pathname);
  if (!rule || url !== `https://${HOST}${rule.path}`) throw new Error("NOT_ALLOWED");
  if (rule.body === null) { if (body !== undefined) throw new Error("NOT_ALLOWED"); return rule; }
  const b = rec(body), keys = b ? Object.keys(b) : [];
  if (!b || keys.length !== rule.body.length || keys.some((k) => !(rule.body as readonly string[]).includes(k) || !(BODY_VALUE[k] as (v: unknown) => boolean)(b[k]))) throw new Error("NOT_ALLOWED");
  return rule;
}

/* ── pacing (the documented rate limits) ────────────────────────────────── */
export interface DhanClock { now(): number; sleep(ms: number): Promise<void> }
export const dhanSystemClock: DhanClock = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };
/** The least time between two requests of one kind. Option chain: the documented "1 request per 3 seconds" (which also keeps within "10 unique scrips per 8 seconds"), with a small margin.
 *  Data APIs: 5 a second documented, 4 used. Profile and renewal (non-trading): 20 a second documented, 10 used. */
export const DHAN_MIN_GAP_MS: Readonly<Record<Pace, number>> = { chain: 3_100, data: 250, account: 100 };
/** Serialises the callers of each kind and spaces them. ONE pacer serves every request of an adapter, so the spacing also holds between two refreshes. Deterministic under an injected clock. */
export class DhanPacer {
  private readonly next: Record<Pace, number> = { chain: 0, data: 0, account: 0 };
  private readonly queue: Record<Pace, Promise<void>> = { chain: Promise.resolve(), data: Promise.resolve(), account: Promise.resolve() };
  constructor(readonly clock: DhanClock = dhanSystemClock) {}
  acquire(kind: Pace): Promise<void> {
    const run = this.queue[kind].then(async () => { const wait = this.next[kind] - this.clock.now(); if (wait > 0) await this.clock.sleep(wait); this.next[kind] = this.clock.now() + DHAN_MIN_GAP_MS[kind]; });
    this.queue[kind] = run.catch(() => undefined);
    return run;
  }
}

/* ── the client ─────────────────────────────────────────────────────────── */
type R<T> = { ok: true; value: T } | { ok: false; code: ErrorCode };
/** Dhan's documented error codes (Annexure: Trading API Error, Data API Error; Rate Limits) as TWINS's fixed codes. The provider's own text is never passed on. */
const DHAN_ERROR: Readonly<Record<string, ErrorCode>> = { "DH-901": "AUTH_FAILED", "807": "CREDENTIAL_EXPIRED", "808": "AUTH_FAILED", "809": "AUTH_FAILED", "810": "AUTH_FAILED", "DH-902": "PERMISSION_DENIED", "806": "PERMISSION_DENIED", "DH-904": "RATE_LIMITED", "805": "RATE_LIMITED", RL001: "RATE_LIMITED", "DH-908": "SERVER_ERROR", "DH-909": "SERVER_ERROR", "800": "SERVER_ERROR" };
/** Why an answer is a failure, or null when it is not one. A documented error code wins over the HTTP status; an answer that says it failed is never read as data. */
export function dhanFailure(status: number, j: Record<string, unknown> | null): ErrorCode | null {
  const raw = j?.["errorCode"], said = typeof raw === "string" && raw !== "" ? raw : typeof raw === "number" ? String(raw) : null, st = j?.["status"], failed = st === "failure" || st === "failed" || st === "error";
  if (status >= 200 && status < 300 && said === null && !failed) return null;
  const inData = failed ? Object.keys(rec(j?.["data"]) ?? {}).find((k) => DHAN_ERROR[k] !== undefined) : undefined, known = (said !== null ? DHAN_ERROR[said] : undefined) ?? (inData ? DHAN_ERROR[inData] : undefined);
  return known ?? (status === 401 ? "CREDENTIAL_EXPIRED" : status === 403 ? "PERMISSION_DENIED" : status === 429 ? "RATE_LIMITED" : status >= 500 ? "SERVER_ERROR" : "BAD_RESPONSE");
}
const EPOCH_MIN_S = 946_684_800, EPOCH_MAX_S = 4_102_444_800; // 2000-01-01 .. 2100-01-01: anything else is not "epoch seconds"
export interface DhanCandle { openMs: number; bar: Omit<CandleBar, "t"> }
/** The documented candle answer: one list per field, the same length, in the same order. Anything else (a missing list, lists of different lengths, a timestamp that is not whole epoch
 *  seconds, a non-finite price, a negative volume) is refused: the WHOLE series then fails. */
export function parseDhanCandles(j: Record<string, unknown>): DhanCandle[] | null {
  const t = j["timestamp"], o = j["open"], h = j["high"], l = j["low"], c = j["close"], v = j["volume"];
  if (!Array.isArray(t) || !Array.isArray(o) || !Array.isArray(h) || !Array.isArray(l) || !Array.isArray(c) || [o, h, l, c].some((a) => a.length !== t.length)) return null;
  if (v !== undefined && v !== null && (!Array.isArray(v) || v.length !== t.length)) return null;
  const out: DhanCandle[] = [];
  for (let i = 0; i < t.length; i += 1) {
    const ts = t[i] as unknown, oo = o[i] as unknown, hh = h[i] as unknown, ll = l[i] as unknown, cc = c[i] as unknown, vv = Array.isArray(v) ? (v[i] as unknown) : null;
    if (typeof ts !== "number" || !Number.isInteger(ts) || ts < EPOCH_MIN_S || ts > EPOCH_MAX_S || !fin(oo) || !fin(hh) || !fin(ll) || !fin(cc)) return null;
    if (vv !== null && vv !== undefined && !(fin(vv) && vv >= 0)) return null;
    out.push({ openMs: ts * 1000, bar: { o: oo, h: hh, l: ll, c: cc, v: vv === null || vv === undefined ? null : (vv as number) } });
  }
  return out;
}
/** The renewed token's `expiryTime` ("2025-01-01T09:00:00.000"). Without a zone it is read as IST: of the plausible readings, the earliest. */
export function parseDhanExpiryTime(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const m = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})?$/.exec(v.trim());
  if (!m) return null;
  const ms = Date.parse(m[1] ? v.trim() : `${v.trim()}+05:30`);
  return Number.isFinite(ms) ? ms : null;
}

export interface DhanDataClientOptions { token: string; clientId: string; pacer: DhanPacer; signal?: AbortSignal; fetch?: typeof fetch }
/** A client over the allow-list. The token is used only in the `access-token` header of an allow-listed request. */
export function createDhanDataClient(o: DhanDataClientOptions) {
  const doFetch = o.fetch ?? fetch;
  let requests = 0;
  async function call(method: "GET" | "POST", path: string, headers: Record<string, string>, body?: Record<string, unknown>): Promise<R<Record<string, unknown>>> {
    const url = `https://${HOST}${path}`, rule = assertDhanDataRequest(method, url, body); // throws before anything is sent
    await o.pacer.acquire(rule.pace);
    if (o.signal?.aborted) return { ok: false, code: "TIMEOUT" };
    requests += 1;
    let res: Response;
    try { res = await doFetch(url, { method, headers: { accept: "application/json", ...headers, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), redirect: "error", ...(o.signal ? { signal: o.signal } : {}) }); }
    catch (e) { return { ok: false, code: o.signal?.aborted || (e as { name?: string })?.name === "AbortError" ? "TIMEOUT" : "NETWORK" }; }
    const b = await readBoundedText(res, MAX_BYTES);
    if (!b.ok) return { ok: false, code: b.reason === "too_large" ? "BAD_RESPONSE" : "NETWORK" };
    let j: Record<string, unknown> | null = null; try { j = rec(JSON.parse(b.text)); } catch { j = null; }
    const failure = dhanFailure(res.status, j);
    if (failure) return { ok: false, code: failure };
    return j ? { ok: true, value: j } : { ok: false, code: "BAD_RESPONSE" };
  }
  const data = { "access-token": o.token }, chain = { "client-id": o.clientId, "access-token": o.token };
  return {
    get requests(): number { return requests; },
    /** The documented token and account check. */
    profile: (): Promise<R<Record<string, unknown>>> => call("GET", "/v2/profile", data),
    /** The documented renewal of a still-valid token. */
    renewToken: (): Promise<R<Record<string, unknown>>> => call("GET", "/v2/RenewToken", { "access-token": o.token, dhanClientId: o.clientId }),
    /** Intraday candles of one index: `toDate` is the day AFTER the newest day wanted (the documented sample). */
    async intraday(securityId: string, intervalMinutes: number, fromDate: string, toDate: string): Promise<R<DhanCandle[]>> {
      if (!SCRIP.test(securityId) || !INTERVALS.has(intervalMinutes) || !YMD.test(fromDate) || !YMD.test(toDate)) return { ok: false, code: "NOT_SUPPORTED" };
      const r = await call("POST", "/v2/charts/intraday", data, { securityId, exchangeSegment: INDEX_SEGMENT, instrument: "INDEX", interval: String(intervalMinutes), oi: "false", fromDate, toDate }); if (!r.ok) return r;
      const c = parseDhanCandles(r.value); return c ? { ok: true, value: c } : { ok: false, code: "BAD_RESPONSE" };
    },
    async expiryList(scrip: number): Promise<R<string[]>> {
      if (!scripNumber(scrip)) return { ok: false, code: "NOT_SUPPORTED" };
      const r = await call("POST", "/v2/optionchain/expirylist", chain, { UnderlyingScrip: scrip, UnderlyingSeg: INDEX_SEGMENT }); if (!r.ok) return r;
      const d = r.value["data"]; return r.value["status"] === "success" && Array.isArray(d) && d.every((x) => typeof x === "string" && YMD.test(x) && Number.isFinite(Date.parse(`${x}T00:00:00Z`))) ? { ok: true, value: d as string[] } : { ok: false, code: "BAD_RESPONSE" };
    },
    async optionChain(scrip: number, expiry: string): Promise<R<unknown>> {
      if (!scripNumber(scrip) || !YMD.test(expiry)) return { ok: false, code: "NOT_SUPPORTED" };
      const r = await call("POST", "/v2/optionchain", chain, { UnderlyingScrip: scrip, UnderlyingSeg: INDEX_SEGMENT, Expiry: expiry }); if (!r.ok) return r;
      return r.value["status"] === "success" ? { ok: true, value: r.value["data"] } : { ok: false, code: "BAD_RESPONSE" };
    },
  };
}
export type DhanDataClient = ReturnType<typeof createDhanDataClient>;

/* ── price bars ─────────────────────────────────────────────────────────── */
const IST_OFFSET_MS = 330 * 60_000, DAY_MS = 86_400_000, MINUTE_MS = 60_000;
/** An instant written in IST with an explicit "+05:30" offset (the form the engines' bars carry). */
const istIso = (ms: number): string => `${new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 19)}+05:30`;
const dayOf = (t: number): number => Math.floor((t + IST_OFFSET_MS) / DAY_MS), dateOf = (d: number): string => new Date(d * DAY_MS).toISOString().slice(0, 10);
/** Days per request, kept inside the documented "only 90 days of data can be polled at once". */
const CHUNK_DAYS = 85, MAX_CHUNKS = 25;

/**
 * Completed bars for one index between `from` and `to`: one intraday read per window of at most 85 IST days. Bars are de-duplicated by open time, sorted, limited to [from, to], and every bar
 * whose END is after `now` is dropped (it is still forming).
 */
export async function dhanBars(client: DhanDataClient, securityId: string, q: { intervalSeconds: number; from: Date; to: Date }, now: Date): Promise<CandlesResult> {
  const t0 = Date.now(), ms = () => Date.now() - t0, fail = (errorCode: ErrorCode): CandlesResult => ({ ok: false, errorCode, latencyMs: ms() });
  const minutes = q.intervalSeconds / 60, toMs = Math.min(q.to.getTime(), now.getTime());
  if (!INTERVALS.has(minutes) || !(q.from.getTime() < q.to.getTime()) || toMs < q.from.getTime()) return fail("NOT_SUPPORTED");
  const first = dayOf(q.from.getTime()), last = dayOf(toMs), windows: Array<[string, string]> = [];
  for (let start = first; start <= last; start += CHUNK_DAYS) {
    if (windows.length >= MAX_CHUNKS) return fail("NOT_SUPPORTED"); // a range this long is refused, never silently cut
    windows.push([dateOf(start), dateOf(Math.min(last, start + CHUNK_DAYS - 1) + 1)]);
  }
  const byOpen = new Map<number, Omit<CandleBar, "t">>();
  for (const [fromDate, toDate] of windows) {
    const r = await client.intraday(securityId, minutes, fromDate, toDate); if (!r.ok) return fail(r.code);
    for (const c of r.value) byOpen.set(c.openMs, c.bar);
  }
  const nowMs = now.getTime(), lenMs = q.intervalSeconds * 1000;
  const all = [...byOpen.entries()].filter(([t]) => t >= q.from.getTime() && t <= q.to.getTime()).sort((a, b) => a[0] - b[0]);
  const kept = all.filter(([t]) => t + lenMs <= nowMs);
  return { ok: true, bars: kept.map(([t, b]) => ({ t: istIso(t), ...b })), openBarDropped: kept.length < all.length, latencyMs: ms() };
}
/** The newest COMPLETED one-minute bar of an index today (IST): its close and the moment it ended, both the provider's own. null = no completed bar today. */
export async function dhanNewestMinute(client: DhanDataClient, securityId: string, now: Date): Promise<R<{ endMs: number; close: number } | null>> {
  const today = dayOf(now.getTime()), r = await client.intraday(securityId, 1, dateOf(today), dateOf(today + 1)); if (!r.ok) return r;
  let best: { endMs: number; close: number } | null = null;
  for (const c of r.value) { const endMs = c.openMs + MINUTE_MS; if (endMs <= now.getTime() && (best === null || endMs > best.endMs)) best = { endMs, close: c.bar.c }; }
  return { ok: true, value: best };
}

/* ── option data ────────────────────────────────────────────────────────── */
/** The option underlyings this connection can serve and the index each is listed under. One is read only once its Dhan security ID is confirmed (instruments.ts). */
export const DHAN_OPTION_UNDERLYINGS: Readonly<Record<string, { canonical: string; market: "NSE" }>> = { NIFTY: { canonical: "NSE:NIFTY 50", market: "NSE" }, BANKNIFTY: { canonical: "NSE:NIFTY BANK", market: "NSE" } };
export interface DhanLeg { strike: number; optionType: "CE" | "PE"; last: number | null; bid: number | null; ask: number | null; bidQty: number | null; askQty: number | null; oi: number | null; volume: number | null }
/**
 * One option-chain answer: the underlying's last price and every leg. Identity and number checks only. A leg with a number that is not a number, or negative, is refused and counted; a strike
 * listed twice is refused on both (never chosen between). A zero price means "no price" (null), as on the Kite and Upstox paths. null = the answer is not a chain at all.
 */
export function parseDhanChain(data: unknown): { spot: number; legs: DhanLeg[]; rejected: number } | null {
  const d = rec(data), oc = rec(d?.["oc"]), spot = d?.["last_price"];
  if (!d || !oc || !fin(spot) || spot <= 0) return null;
  const keys = Object.keys(oc);
  if (keys.length === 0 || keys.length > 4000) return null;
  const out: Array<DhanLeg | null> = [], seen = new Map<string, number>();
  let rejected = 0;
  const num = (v: unknown): number | null | "bad" => (v === undefined || v === null ? null : fin(v) && v >= 0 ? v : "bad");
  for (const k of keys) {
    const strike = /^\d{1,7}(\.\d{1,6})?$/.test(k) ? Number(k) : NaN, row = rec(oc[k]);
    if (!(strike > 0) || !row) { rejected += 1; continue; }
    for (const [side, optionType] of [["ce", "CE"], ["pe", "PE"]] as const) {
      if (row[side] === undefined || row[side] === null) continue;
      const leg = rec(row[side]);
      if (!leg) { rejected += 1; continue; }
      const last = num(leg["last_price"]), bid = num(leg["top_bid_price"]), ask = num(leg["top_ask_price"]), bidQty = num(leg["top_bid_quantity"]), askQty = num(leg["top_ask_quantity"]), oi = num(leg["oi"]), volume = num(leg["volume"]);
      if (last === "bad" || bid === "bad" || ask === "bad" || bidQty === "bad" || askQty === "bad" || oi === "bad" || volume === "bad") { rejected += 1; continue; }
      const id = `${strike}|${optionType}`, prev = seen.get(id);
      if (prev !== undefined) { if (out[prev] !== null) { out[prev] = null; rejected += 1; } rejected += 1; continue; }
      seen.set(id, out.length);
      const hasBid = bid !== null && bid > 0, hasAsk = ask !== null && ask > 0;
      out.push({ strike, optionType, last: last === 0 ? null : last, bid: hasBid ? bid : null, ask: hasAsk ? ask : null, bidQty: hasBid ? bidQty : null, askQty: hasAsk ? askQty : null, oi, volume });
    }
  }
  return { spot, legs: out.filter((x): x is DhanLeg => x !== null), rejected };
}
/** The legs inside the strike window around `spot` (the same rule as the Kite and Upstox paths). */
function windowOf(legs: readonly DhanLeg[], spot: number, eachSide: number): DhanLeg[] {
  const strikes = [...new Set(legs.map((x) => x.strike))].sort((a, b) => a - b);
  if (strikes.length === 0) return [];
  const atm = strikes.reduce((best, s) => (Math.abs(s - spot) < Math.abs(best - spot) ? s : best), strikes[0] as number), at = strikes.indexOf(atm);
  const keep = new Set(strikes.slice(Math.max(0, at - eachSide), at + eachSide + 1));
  return legs.filter((x) => keep.has(x.strike));
}
const groupMissing = (missing: ReadonlyArray<{ reason: string }>): OptionKindReport["missing"] => { const m = new Map<string, number>(); for (const x of missing) { const r = x.reason.slice(0, 60); m.set(r, (m.get(r) ?? 0) + 1); } return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8).map(([reason, count]) => ({ reason, count })); };
const SOURCE = "dhan-option-chain";
type Quote = { bid: number | null; ask: number | null; last: number | null; volume: number | null; avgVolume: null; openInterest: number | null; bidDepth: number | null; askDepth: number | null; asOf: string };

/**
 * ONE READ OF OPTION DATA (the Dhan equivalent of packages/kite/src/optionSnapshot.ts). Per confirmed underlying: the index's one-minute bars (is the market producing data now, and since
 * when), the expiry list, then one option chain per nearest expiry, each spaced by the documented three seconds. Three documents are written in the SAME formats and keys the Kite and Upstox
 * paths write (twins-quotes-v1, twins-option-quotes-v1, twins-option-chain-v1), each parsed with the engines' own parser before it is offered. The instrument reference is NOT written (Dhan's
 * option chain publishes no lot size). Every time written is the provider's own (the end of the index's newest completed one-minute bar); an underlying without a fresh one is left out.
 */
export async function readDhanOptionData(client: DhanDataClient, q: OptionDataQuery, nowFn: () => Date, scripOf: (underlying: string) => number | null): Promise<OptionDataResult> {
  const t0 = Date.now(), ms = () => Date.now() - t0;
  type Stage = Extract<OptionDataResult, { ok: false }>["stage"];
  const fail = (stage: Stage, errorCode: ErrorCode): OptionDataResult => ({ ok: false, errorCode, stage, latencyMs: ms() });
  if (q.underlyings.length === 0 || q.underlyings.length > 3 || q.underlyings.some((u) => !DHAN_OPTION_UNDERLYINGS[u]) || q.optionExpiries < 1 || q.optionExpiries > 2 || q.quoteStrikesEachSide < q.chainStrikesEachSide || q.quoteStrikesEachSide > 50) return fail("REQUEST", "NOT_SUPPORTED");
  const today = istDate(nowFn()).date, underlyings: OptionUnderlyingReport[] = [], read: Array<{ u: string; expiry: string; spot: number; legs: DhanLeg[]; atMs: number }> = [];
  let inScope = 0, rejected = 0;
  for (const u of q.underlyings) {
    const scrip = scripOf(u), skip = (status: OptionUnderlyingReport["status"], detail: string | null): void => { underlyings.push({ underlying: u, status, detail, expiries: [], contracts: 0 }); };
    if (scrip === null) { skip("NO_INDEX_QUOTE", "security_id_not_confirmed"); continue; } // an unconfirmed security ID is never requested
    // 1. the provider's own proof that the market is producing data: the newest completed one-minute bar of the index
    const live = await dhanNewestMinute(client, String(scrip), nowFn()); if (!live.ok) return fail("INDEX_QUOTES", live.code);
    if (live.value === null) { skip("NO_INDEX_QUOTE", "no_upstream_timestamp"); continue; }
    if (nowFn().getTime() - live.value.endMs > q.maxQuoteAgeMs) { skip("NO_INDEX_QUOTE", "stale"); continue; }
    // 2. the listed expiries, then 3. one chain per nearest expiry
    const ex = await client.expiryList(scrip); if (!ex.ok) return fail("INSTRUMENTS", ex.code);
    const expiries = [...new Set(ex.value)].filter((e) => e >= today).sort().slice(0, q.optionExpiries);
    if (expiries.length === 0) { skip("NO_EXPIRY_LISTED", null); continue; }
    let contracts = 0;
    for (const expiry of expiries) {
      const c = await client.optionChain(scrip, expiry); if (!c.ok) return fail("OPTION_QUOTES", c.code);
      const p = parseDhanChain(c.value); if (!p) return fail("OPTION_QUOTES", "BAD_RESPONSE"); // an answer that is not a chain: nothing is written
      inScope += p.legs.length + p.rejected; rejected += p.rejected;
      const legs = windowOf(p.legs, p.spot, q.quoteStrikesEachSide);
      contracts += legs.length; read.push({ u, expiry, spot: p.spot, legs, atMs: live.value.endMs });
    }
    underlyings.push({ underlying: u, status: "OK", detail: null, expiries, contracts });
  }
  const referenceAsOf = nowFn().toISOString(), nowMs = nowFn().getTime();

  const documents: Partial<Record<OptionKindReport["kind"], Record<string, unknown>>> = {}, kinds: OptionKindReport[] = [];
  const stamp = (ts: number[]): string | null => (ts.length ? new Date(Math.min(...ts)).toISOString() : null);
  const done = (r: Omit<OptionKindReport, "missing"> & { missing: Array<{ reason: string }> }, doc: Record<string, unknown>): void => {
    const spec = SNAPSHOT_SPECS.find((s) => s.kind === r.kind);
    if (r.included > 0 && spec) { try { spec.parse(doc); documents[r.kind] = doc; kinds.push({ ...r, status: "included", missing: groupMissing(r.missing) }); return; } catch { kinds.push({ ...r, status: "omitted", included: 0, asOf: null, missing: groupMissing([...r.missing, { reason: "INVALID_DOCUMENT" }]) }); return; } }
    kinds.push({ ...r, status: r.requested === 0 ? "not_requested" : "omitted", included: 0, asOf: null, missing: groupMissing(r.missing) });
  };
  kinds.push({ kind: "instrument-reference", status: "omitted", requested: 0, included: 0, asOf: null, missing: [{ reason: "LOT_SIZE_NOT_PUBLISHED_BY_DHAN_OPTION_CHAIN", count: 1 }] });

  const qDoc: Record<string, unknown> = {}, oDoc: Record<string, unknown> = {}, cDoc: Record<string, unknown> = {};
  const missQ: Array<{ reason: string }> = [], missO: Array<{ reason: string }> = [], missC: Array<{ reason: string }> = [], tsQ: number[] = [], tsO: number[] = [], tsC: number[] = [];
  const quoteEntry = (x: Quote) => ({ bid: x.bid, ask: x.ask, last: x.last, volume: x.volume, avg_volume: x.avgVolume, open_interest: x.openInterest, bid_depth: x.bidDepth, ask_depth: x.askDepth, as_of: x.asOf });
  let requestedQ = 0, requestedO = 0;
  for (const ch of read) {
    if (ch.atMs - nowMs > q.futureToleranceMs || nowMs - ch.atMs > q.maxQuoteAgeMs) { missQ.push({ reason: "stale" }); missC.push({ reason: "spot_stale" }); requestedQ += 1 + ch.legs.length; requestedO += ch.legs.length; continue; } // the read itself took too long: nothing of this chain is written
    const asOf = new Date(ch.atMs).toISOString(), indexKey = `NSE:${ch.u}`;
    if (qDoc[indexKey] === undefined) { // the index, once per underlying: the last price of its nearest expiry's answer
      requestedQ += 1;
      const spot: Quote = { bid: null, ask: null, last: ch.spot, volume: null, avgVolume: null, openInterest: null, bidDepth: null, askDepth: null, asOf }, problem = quoteProblem(spot);
      if (problem) missQ.push({ reason: `quote_${problem}` }); else { qDoc[indexKey] = quoteEntry(spot); tsQ.push(ch.atMs); }
    }
    const unusable = new Set<string>();
    for (const leg of ch.legs) {
      requestedQ += 1; requestedO += 1;
      const key = `NSE:${ch.u}:${ch.expiry}:${leg.strike}:${leg.optionType}`, id = `${leg.strike}|${leg.optionType}`;
      const quote: Quote = { bid: leg.bid, ask: leg.ask, last: leg.last, volume: leg.volume, avgVolume: null, openInterest: leg.oi, bidDepth: leg.bidQty, askDepth: leg.askQty, asOf }, problem = quoteProblem(quote); // the engines' own validator, unchanged
      if (problem) { missQ.push({ reason: `quote_${problem}` }); missO.push({ reason: `quote_${problem}` }); unusable.add(id); continue; }
      qDoc[key] = quoteEntry(quote); tsQ.push(ch.atMs);
      const o = { premium: leg.last, bid: leg.bid, ask: leg.ask, iv: null, ivPrevious: null, delta: null, gamma: null, theta: null, vega: null, openInterest: leg.oi, volume: leg.volume, underlyingPrice: ch.spot, asOf }, bad = optionQuoteProblem(o, leg.optionType);
      if (bad) { missO.push({ reason: `option_quote_${bad}` }); continue; }
      oDoc[key] = { premium: o.premium, bid: o.bid, ask: o.ask, iv: null, iv_previous: null, delta: null, gamma: null, theta: null, vega: null, open_interest: o.openInterest, volume: o.volume, underlying_price: o.underlyingPrice, as_of: asOf }; tsO.push(ch.atMs);
    }
    const inChain = windowOf(ch.legs, ch.spot, q.chainStrikesEachSide);
    if (inChain.length === 0) { missC.push({ reason: "expiry_not_listed" }); continue; }
    if (inChain.some((x) => unusable.has(`${x.strike}|${x.optionType}`))) { missC.push({ reason: "row_unusable" }); continue; } // all-or-nothing: a chain with silent holes is not a chain
    const rows = inChain.map((x) => ({ strike: x.strike, optionType: x.optionType, iv: null, openInterest: x.oi, volume: x.volume })).sort((a, b) => a.strike - b.strike || a.optionType.localeCompare(b.optionType));
    const chainDoc = { underlyingPrice: ch.spot, asOf, rows }, problem = chainProblem(chainDoc);
    if (problem) { missC.push({ reason: `chain_${problem}` }); continue; }
    cDoc[`NSE:${ch.u}:${ch.expiry}`] = { underlying_price: ch.spot, as_of: asOf, rows: rows.map((r) => ({ strike: r.strike, option_type: r.optionType, iv: null, open_interest: r.openInterest, volume: r.volume })) }; tsC.push(ch.atMs);
  }
  done({ kind: "quotes", status: "included", requested: requestedQ, included: Object.keys(qDoc).length, asOf: stamp(tsQ), missing: missQ }, { format: "twins-quotes-v1", source: SOURCE, as_of: stamp(tsQ), quotes: qDoc });
  done({ kind: "option-quotes", status: "included", requested: requestedO, included: Object.keys(oDoc).length, asOf: stamp(tsO), missing: missO }, { format: "twins-option-quotes-v1", source: SOURCE, as_of: stamp(tsO), quotes: oDoc });
  done({ kind: "option-chain", status: "included", requested: read.length, included: Object.keys(cDoc).length, asOf: stamp(tsC), missing: missC }, { format: "twins-option-chain-v1", source: SOURCE, as_of: stamp(tsC), chains: cDoc });
  return { ok: true, documents, kinds, underlyings, referenceAsOf, instruments: { inScope, rejected }, requests: client.requests, latencyMs: ms() };
}

/* ── the adapter ────────────────────────────────────────────────────────── */
const TOKEN = /^[A-Za-z0-9._-]{20,2048}$/, CLIENT_ID = /^[0-9]{4,20}$/, MINUTE_QUOTE_MAX_AGE_MS = 180_000;
/** How often the proof of a renewed token is tried again when Dhan cannot be reached (never after a refusal), and the pause before each further try. */
export const DHAN_RENEW_VERIFY_TRIES = 3, DHAN_RENEW_VERIFY_PAUSE_MS = 1_000;
const INCONCLUSIVE: ReadonlySet<ErrorCode> = new Set<ErrorCode>(["NETWORK", "TIMEOUT", "SERVER_ERROR", "RATE_LIMITED"]);
export interface DhanDataAdapterOptions { fetch?: typeof fetch; /** The clock the pacing and the renewal's retries wait on (tests inject one that never really waits). */ clock?: DhanClock }
export function createDhanDataAdapter(opts: DhanDataAdapterOptions = {}): ProviderAdapter & MarketDataCapable & CandleCapable & OptionDataCapable & RenewCapable {
  const pacer = new DhanPacer(opts.clock ?? dhanSystemClock); // ONE pacer for every request this adapter ever sends
  const clientId = (ctx: TestContext): string | null => { const id = ctx.config["client_id"]; return typeof id === "string" && CLIENT_ID.test(id) ? id : null; };
  const clientWith = (ctx: TestContext, token: string | undefined): DhanDataClient | null => { const id = clientId(ctx); return id && token && TOKEN.test(token) ? createDhanDataClient({ token, clientId: id, pacer, signal: ctx.signal, ...(opts.fetch ? { fetch: opts.fetch } : {}) }) : null; };
  const client = (ctx: TestContext): DhanDataClient | null => clientWith(ctx, ctx.secret["access_token"]);
  const idOf = (canonicalId: string): string | null => { const k = canonicalIndex(canonicalId)?.providers.dhan; return k && k.verified === true && SCRIP.test(k.key) ? k.key : null; };
  const scripOf = (underlying: string): number | null => { const spec = DHAN_OPTION_UNDERLYINGS[underlying], id = spec ? idOf(spec.canonical) : null; return id === null ? null : Number(id); };
  /** What a profile answer says: another account's token is refused; the token's own validity and the Data API plan are read when the answer carries them. */
  const readProfile = (body: Record<string, unknown>, ctx: TestContext): { ok: false; code: ErrorCode } | { ok: true; validity: number | null; plan: "ACTIVE" | "INACTIVE" | "UNKNOWN" } => {
    const id = body["dhanClientId"];
    if (id !== undefined && id !== null && String(id) !== clientId(ctx)) return { ok: false, code: "PERMISSION_DENIED" }; // the token belongs to another account: never accept it
    const validity = parseDhanValidity(body["tokenValidity"]);
    if (validity !== null && validity <= ctx.now().getTime()) return { ok: false, code: "CREDENTIAL_EXPIRED" };
    return { ok: true, validity, plan: body["dataPlan"] === "Active" ? "ACTIVE" : body["dataPlan"] === "Deactive" ? "INACTIVE" : "UNKNOWN" };
  };
  return {
    manifest: DHAN_DATA_MANIFEST,
    /** THE token check: ONE read-only call, the documented profile ("to check validity of access token and account setup"). It proves the token, not that data flows. */
    async test(ctx: TestContext): Promise<TestResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0, fail = (errorCode: ErrorCode): TestResult => ({ ok: false, errorCode, latencyMs: ms(), authenticated: false, receivingData: null }), c = client(ctx);
      if (!c) return fail("AUTH_FAILED");
      const r = await c.profile(); if (!r.ok) return fail(r.code);
      const p = readProfile(r.value, ctx); if (!p.ok) return fail(p.code);
      return { ok: true, errorCode: null, latencyMs: ms(), authenticated: true, receivingData: null, evidence: { dataPlan: p.plan, tokenExpiry: p.validity === null ? "UNKNOWN" : "VALID" }, ...(p.validity === null ? {} : { credentialExpiresAt: new Date(p.validity).toISOString() }) };
    },
    /**
     * THE RENEWAL (Dhan's documented RenewToken). Order: ask Dhan to renew with the stored token; refuse an answer that is not a token for THIS account; then PROVE the new token with the
     * profile call (tried again only while Dhan cannot be reached) before reporting it. On any failure nothing is returned to store, so the old token stays in place.
     */
    async renew(ctx: TestContext): Promise<RenewResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0, fail = (stage: "RENEW" | "VERIFY", errorCode: ErrorCode): RenewResult => ({ ok: false, errorCode, stage, latencyMs: ms() }), c = client(ctx);
      if (!c) return fail("RENEW", "AUTH_FAILED");
      const r = await c.renewToken(); if (!r.ok) return fail("RENEW", r.code);
      const token = r.value["accessToken"], id = r.value["dhanClientId"];
      if (typeof token !== "string" || !TOKEN.test(token) || (id !== undefined && id !== null && String(id) !== clientId(ctx))) return fail("RENEW", "BAD_RESPONSE"); // malformed, or another account's: nothing to store
      const fresh = clientWith(ctx, token); if (!fresh) return fail("RENEW", "BAD_RESPONSE");
      let last: ErrorCode = "NETWORK";
      for (let i = 0; i < DHAN_RENEW_VERIFY_TRIES; i += 1) {
        if (i > 0) await pacer.clock.sleep(DHAN_RENEW_VERIFY_PAUSE_MS * i);
        const v = await fresh.profile();
        if (!v.ok) { last = v.code; if (INCONCLUSIVE.has(v.code)) continue; return fail("VERIFY", v.code); } // refused: the new token is not stored
        const p = readProfile(v.value, ctx); if (!p.ok) return fail("VERIFY", p.code);
        const stated = [p.validity, parseDhanExpiryTime(r.value["expiryTime"])].filter((x): x is number => x !== null && x > ctx.now().getTime()), at = stated.length ? Math.min(...stated) : null; // the earliest time the provider stated
        return { ok: true, secret: { access_token: token }, ...(at === null ? {} : { credentialExpiresAt: new Date(at).toISOString() }), latencyMs: ms() };
      }
      return fail("VERIFY", last);
    },
    /** ONE canonical observation of a confirmed index: the close of its newest completed one-minute bar at the moment that bar ended (the provider's own time), labelled DELAYED. */
    async observe(ctx: TestContext, canonicalId: string): Promise<ObserveResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0, inst = canonicalIndex(canonicalId), key = idOf(canonicalId);
      if (!inst || key === null) return { ok: false, errorCode: "NOT_SUPPORTED", latencyMs: ms() }; // an unconfirmed security ID is never requested
      const c = client(ctx); if (!c) return { ok: false, errorCode: "AUTH_FAILED", latencyMs: ms() };
      const r = await dhanNewestMinute(c, key, ctx.now()); if (!r.ok) return { ok: false, errorCode: r.code, latencyMs: ms() };
      return { ok: true, latencyMs: ms(), observation: buildObservation({
        identity: { provider: "dhan", providerInstrumentId: key, canonicalInstrumentId: inst.id, exchange: inst.exchange, segment: inst.segment, symbol: inst.symbol },
        expected: { canonicalInstrumentId: inst.id, exchange: inst.exchange, providerInstrumentId: key },
        type: "QUOTE", values: { last: r.value?.close }, currency: null, exchangeTimestamp: r.value ? new Date(r.value.endMs).toISOString() : null, providerTimestamp: null, provenance: "DELAYED", responseRef: null,
      }, { now: ctx.now(), maxAgeMs: MINUTE_QUOTE_MAX_AGE_MS }) };
    },
    async candles(ctx: TestContext, canonicalId: string, q: { intervalSeconds: number; from: Date; to: Date }): Promise<CandlesResult> {
      const key = idOf(canonicalId);
      if (key === null) return { ok: false, errorCode: "NOT_SUPPORTED", latencyMs: 0 };
      const c = client(ctx); if (!c) return { ok: false, errorCode: "AUTH_FAILED", latencyMs: 0 };
      return dhanBars(c, key, q, ctx.now());
    },
    async optionData(ctx: TestContext, q: OptionDataQuery): Promise<OptionDataResult> {
      const c = client(ctx); if (!c) return { ok: false, errorCode: "AUTH_FAILED", stage: "REQUEST", latencyMs: 0 };
      return readDhanOptionData(c, q, ctx.now, scripOf);
    },
  };
}
