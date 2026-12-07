import { ProviderDataError, ProviderRateLimitError, ProviderUnavailableError, type MarketBarRequest, type MarketDataProvider, type NormalizedMarketBar, type ProviderHealthSnapshot, type InstrumentRef } from "@twins/types";

/**
 * Phase C, MD-08: the SECOND-PROVIDER ingestion path. Upstox historical candles (v3) as a `MarketDataProvider`, so the existing pipeline (`ingestMarketBars`: validation, de-duplication, conflict
 * flag, quality tag) stores them in `market_observations` under the source name `upstox`, beside the owner feed's Kite bars. OFF BY DEFAULT: nothing registers it unless the worker is configured
 * (`services/worker/src/marketIngestion.ts`), and it is useful only after the owner's Upstox connection exists (MD-07).
 *
 * READ-ONLY and strict, following the hub adapter's reading of the official pages (apps/api/src/integrations/adapters/upstox.ts, read 2026-11-15):
 *   GET https://api.upstox.com/v3/historical-candle/{instrument_key}/{unit}/{interval}/{to_date}/{from_date}, `Authorization: Bearer`, each candle
 *   [timestamp, open, high, low, close, volume, open_interest]; ONLY an ISO-8601 time with an explicit offset is accepted. The host is fixed, the method is GET, redirects are refused, the body is
 *   size-capped. A malformed candle refuses the WHOLE response (ProviderDataError): nothing is repaired, coerced or skipped silently.
 * The instrument-key map is INJECTED: the worker passes only the keys the canonical registry marks `verified` (none are, until the owner's first authorised run confirms them against the Upstox
 * instrument master), so an unconfirmed key is never requested. The access token is read through an injected function on every call (it lapses at 03:30 IST daily); it is never logged.
 */
export const UPSTOX_PROVIDER_NAME = "upstox";
const HOST = "https://api.upstox.com", MAX_BYTES = 4_000_000;
const KEY = /^[A-Z][A-Z_]{1,15}\|[A-Za-z0-9 &._-]{1,60}$/, TOKEN = /^[A-Za-z0-9._-]{20,2048}$/;
const ISO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?([+-]\d{2}:\d{2}|Z)$/;
/** The timeframes this path stores, and the Upstox unit/interval for each. */
export const UPSTOX_TIMEFRAMES: Readonly<Record<string, { unit: "minutes" | "days"; interval: number; seconds: number }>> = { "15m": { unit: "minutes", interval: 15, seconds: 900 }, "1d": { unit: "days", interval: 1, seconds: 86_400 } };

export interface UpstoxBarsOptions {
  /** "EXCHANGE:SYMBOL" (the `instruments` row identity) -> Upstox `instrument_key`. Only these instruments can be requested. */
  keys: Readonly<Record<string, string>>;
  /** Today's access token, or null when none is usable (then nothing is requested). */
  accessToken: () => Promise<string | null>;
  fetch?: typeof fetch;
  now?: () => Date;
}

const istDay = (d: Date): string => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const nonNegative = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** PURE. Strictly maps the documented candle arrays to normalized bars; throws ProviderDataError on the first malformed candle (the whole response is refused). */
export function upstoxCandlesToBars(rows: readonly unknown[], instrument: InstrumentRef, key: string, timeframe: string): NormalizedMarketBar[] {
  if (!UPSTOX_TIMEFRAMES[timeframe]) throw new ProviderDataError(UPSTOX_PROVIDER_NAME, `unsupported timeframe ${timeframe.slice(0, 8)}`);
  const seen = new Set<number>();
  const bars = rows.map((raw, i): NormalizedMarketBar => {
    const a = Array.isArray(raw) ? raw : null;
    const fail = (why: string): never => { throw new ProviderDataError(UPSTOX_PROVIDER_NAME, `candle ${i}: ${why}`); };
    if (!a || a.length < 6) return fail("not a candle array");
    const t = a[0];
    if (typeof t !== "string" || !ISO_OFFSET.test(t) || !Number.isFinite(Date.parse(t))) return fail("time is not ISO-8601 with an offset");
    const [o, h, l, c, v, oi] = [a[1], a[2], a[3], a[4], a[5], a[6]];
    if (!positive(o) || !positive(h) || !positive(l) || !positive(c)) return fail("a price is missing or not positive");
    if (h < Math.max(o, c, l) || l > Math.min(o, c, h)) return fail("high/low do not bound open/close");
    if (!nonNegative(v)) return fail("volume is missing or negative");
    if (oi !== undefined && oi !== null && !nonNegative(oi)) return fail("open interest is negative");
    const at = Date.parse(t);
    if (seen.has(at)) return fail("duplicate bar time");
    seen.add(at);
    return { instrument, source: UPSTOX_PROVIDER_NAME, timeframe, observedAt: new Date(at), open: o, high: h, low: l, close: c, volume: v, ...(nonNegative(oi) ? { openInterest: oi } : {}), rawPayload: { instrumentKey: key, candle: a.slice(0, 7) } };
  });
  return bars.sort((x, y) => x.observedAt.getTime() - y.observedAt.getTime());
}

export class UpstoxMarketDataProvider implements MarketDataProvider {
  readonly providerName = UPSTOX_PROVIDER_NAME;
  private lastSuccessAt: Date | undefined; private lastErrorAt: Date | undefined; private lastError: string | undefined;
  constructor(private readonly o: UpstoxBarsOptions) {
    for (const [ref, key] of Object.entries(o.keys)) if (!/^[A-Z]{2,10}:[A-Z0-9&._ -]{1,30}$/.test(ref) || !KEY.test(key)) throw new ProviderDataError(UPSTOX_PROVIDER_NAME, "invalid instrument-key map");
  }

  async getHistoricalBars(request: MarketBarRequest): Promise<NormalizedMarketBar[]> {
    const tf = UPSTOX_TIMEFRAMES[request.timeframe];
    if (!tf) throw new ProviderDataError(UPSTOX_PROVIDER_NAME, `unsupported timeframe ${String(request.timeframe).slice(0, 8)}`);
    const key = this.o.keys[`${request.instrument.exchange}:${request.instrument.symbol}`];
    if (!key) throw new ProviderDataError(UPSTOX_PROVIDER_NAME, "instrument has no confirmed Upstox instrument key");
    if (!(request.from.getTime() <= request.to.getTime())) throw new ProviderDataError(UPSTOX_PROVIDER_NAME, "from is after to");
    const token = await this.o.accessToken();
    if (!token || !TOKEN.test(token)) { this.fail("no usable access token"); throw new ProviderUnavailableError(UPSTOX_PROVIDER_NAME, "no usable access token"); }
    const path = `/v3/historical-candle/${encodeURIComponent(key)}/${tf.unit}/${tf.interval}/${istDay(request.to)}/${istDay(request.from)}`;
    let res: Response;
    try { res = await (this.o.fetch ?? fetch)(`${HOST}${path}`, { method: "GET", headers: { authorization: `Bearer ${token}`, accept: "application/json" }, redirect: "error" }); }
    catch { this.fail("network"); throw new ProviderUnavailableError(UPSTOX_PROVIDER_NAME, "network error"); } // the underlying message is never kept
    if (res.status === 429) { this.fail("rate limited"); throw new ProviderRateLimitError(UPSTOX_PROVIDER_NAME); }
    if (res.status === 401 || res.status === 403) { this.fail(`http ${res.status}`); throw new ProviderUnavailableError(UPSTOX_PROVIDER_NAME, `credential refused (HTTP ${res.status})`); }
    if (res.status >= 400) { this.fail(`http ${res.status}`); throw new ProviderUnavailableError(UPSTOX_PROVIDER_NAME, `HTTP ${res.status}`); }
    const text = await res.text();
    if (text.length > MAX_BYTES) { this.fail("too large"); throw new ProviderDataError(UPSTOX_PROVIDER_NAME, "response too large"); }
    let j: unknown; try { j = JSON.parse(text); } catch { this.fail("bad json"); throw new ProviderDataError(UPSTOX_PROVIDER_NAME, "response is not JSON"); }
    const body = j as { status?: unknown; data?: { candles?: unknown } } | null;
    if (!body || body.status !== "success" || !Array.isArray(body.data?.candles)) { this.fail("bad shape"); throw new ProviderDataError(UPSTOX_PROVIDER_NAME, "response has no candles array"); }
    const bars = upstoxCandlesToBars(body.data.candles as unknown[], request.instrument, key, request.timeframe)
      .filter((b) => b.observedAt.getTime() >= request.from.getTime() && b.observedAt.getTime() <= request.to.getTime());
    this.lastSuccessAt = (this.o.now ?? (() => new Date()))();
    return bars;
  }

  /** Not offered by this ingestion path (the hub's on-demand check reads quotes). */
  async getLatestQuote(): Promise<NormalizedMarketBar | null> { throw new ProviderDataError(UPSTOX_PROVIDER_NAME, "latest quote is not offered by the ingestion adapter"); }

  /** From this process's own calls only: no probe request is made. */
  async getHealth(): Promise<ProviderHealthSnapshot> {
    const checkedAt = (this.o.now ?? (() => new Date()))();
    const failing = this.lastErrorAt !== undefined && (this.lastSuccessAt === undefined || this.lastErrorAt > this.lastSuccessAt);
    return { providerName: UPSTOX_PROVIDER_NAME, providerType: "market", status: failing ? "down" : this.lastSuccessAt ? "healthy" : "degraded", checkedAt,
      ...(this.lastSuccessAt ? { lastSuccessAt: this.lastSuccessAt } : {}), ...(this.lastErrorAt ? { lastErrorAt: this.lastErrorAt } : {}), ...(this.lastError ? { lastErrorMessage: this.lastError } : {}) };
  }
  private fail(why: string): void { this.lastErrorAt = (this.o.now ?? (() => new Date()))(); this.lastError = why; }
}
