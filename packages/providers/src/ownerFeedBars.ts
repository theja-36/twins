import { readFileSync } from "node:fs";
import { parseOhlcFile } from "@twins/agents";
import { ProviderDataError, ProviderUnavailableError, type MarketBarRequest, type MarketDataProvider, type NormalizedMarketBar, type ProviderHealthSnapshot } from "@twins/types";

/**
 * Phase C, MD-06: the OWNER FEED's 15-minute bars as a `MarketDataProvider`, so the existing ingestion pipeline can keep them in `market_observations` (dated, de-duplicated, conflict-flagged,
 * quality-tagged) and stored reconciliation and data quality can see them. It CONTACTS NOTHING: it reads the `twins-ohlc-v1` file the hub's "Refresh my market feed" button already writes
 * (`owner-feed.ohlc.json`) and validates it with the engines' own strict parser (`parseOhlcFile`).
 *
 * OFF BY DEFAULT and an OWNER DECISION: the owner feed was designed TRANSIENT ("a broker's data is licensed for the account holder's own use, not for building a database",
 * apps/api/src/integrations/ownerFeed.ts). Nothing registers this provider unless the worker is explicitly configured (`services/worker/src/marketIngestion.ts`).
 *
 * Rules: only COMPLETED bars are returned (bar start + interval <= now), so a bar still forming is never stored and later "conflicts" with its final values; only the requested instrument and an
 * exactly matching timeframe; the source name is the document's own `source` (the hub writes `<provider>-owner-feed`, e.g. `kite-owner-feed`), checked against a strict pattern.
 */
export const OWNER_FEED_BARS_PROVIDER = "owner-feed-bars";
const SOURCE = /^[a-z0-9][a-z0-9._-]{0,40}-owner-feed$/;
/** "15m" <-> 900 seconds etc.: the stored timeframe names the pipeline and stored reconciliation use. */
export const timeframeOfSeconds = (s: number): string | null => (s % 86_400 === 0 ? `${s / 86_400}d` : s % 3600 === 0 ? `${s / 3600}h` : s % 60 === 0 ? `${s / 60}m` : null);

export interface OwnerFeedFile { source: string; asOf: string; series: Array<{ key: string; exchange: string; symbol: string; timeframe: string; intervalSeconds: number; bars: Array<{ t: string; open: number; high: number; low: number; close: number; volume: number | null }> }> }
/** PURE. Parses the owner feed's OHLC document strictly (the engines' parser first, then the source name); throws ProviderDataError when it would be refused. */
export function parseOwnerFeedOhlc(raw: unknown): OwnerFeedFile {
  try { parseOhlcFile(raw); } catch { throw new ProviderDataError(OWNER_FEED_BARS_PROVIDER, "the owner-feed OHLC document is not valid twins-ohlc-v1"); }
  const r = raw as { source?: unknown; as_of: string; series: Record<string, { interval_seconds: number; bars: Array<{ t: string; o: number; h: number; l: number; c: number; v?: number | null }> }> };
  if (typeof r.source !== "string" || !SOURCE.test(r.source)) throw new ProviderDataError(OWNER_FEED_BARS_PROVIDER, "the document's source is not an owner-feed source name");
  const series = Object.entries(r.series).map(([key, s]) => {
    const [exchange, symbol] = key.split(":") as [string, string], timeframe = timeframeOfSeconds(s.interval_seconds);
    if (!timeframe) throw new ProviderDataError(OWNER_FEED_BARS_PROVIDER, `series ${key.slice(0, 40)}: interval has no timeframe name`);
    return { key, exchange, symbol, timeframe, intervalSeconds: s.interval_seconds, bars: s.bars.map((b) => ({ t: new Date(b.t.replace(" ", "T")).toISOString(), open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v ?? null })) };
  });
  return { source: r.source, asOf: r.as_of, series };
}

export class OwnerFeedBarsProvider implements MarketDataProvider {
  readonly providerName = OWNER_FEED_BARS_PROVIDER;
  private lastSuccessAt: Date | undefined; private lastErrorAt: Date | undefined;
  constructor(private readonly o: { file: string; now?: () => Date; read?: (path: string) => string }) {
    if (!o.file.startsWith("/")) throw new ProviderDataError(OWNER_FEED_BARS_PROVIDER, "the owner-feed file must be an absolute path");
  }
  /** The parsed file, or a ProviderUnavailableError when it does not exist yet (no refresh has succeeded). */
  read(): OwnerFeedFile {
    let text: string;
    try { text = (this.o.read ?? ((p) => readFileSync(p, "utf8")))(this.o.file); } catch { this.lastErrorAt = this.now(); throw new ProviderUnavailableError(OWNER_FEED_BARS_PROVIDER, "the owner-feed OHLC file is not readable"); }
    let raw: unknown; try { raw = JSON.parse(text); } catch { this.lastErrorAt = this.now(); throw new ProviderDataError(OWNER_FEED_BARS_PROVIDER, "the owner-feed OHLC file is not JSON"); }
    try { return parseOwnerFeedOhlc(raw); } catch (e) { this.lastErrorAt = this.now(); throw e; }
  }
  async getHistoricalBars(request: MarketBarRequest): Promise<NormalizedMarketBar[]> {
    const f = this.read(), now = this.now().getTime();
    const s = f.series.find((x) => x.exchange === request.instrument.exchange && x.symbol === request.instrument.symbol && x.timeframe === request.timeframe);
    this.lastSuccessAt = this.now();
    if (!s) return [];
    return s.bars
      .filter((b) => { const t = Date.parse(b.t); return t >= request.from.getTime() && t <= request.to.getTime() && t + s.intervalSeconds * 1000 <= now; })
      .map((b) => ({ instrument: request.instrument, source: f.source, timeframe: s.timeframe, observedAt: new Date(b.t), open: b.open, high: b.high, low: b.low, close: b.close,
        ...(b.volume === null ? {} : { volume: b.volume }), rawPayload: { file: "owner-feed.ohlc.json", documentAsOf: f.asOf } }));
  }
  async getLatestQuote(): Promise<NormalizedMarketBar | null> { throw new ProviderDataError(OWNER_FEED_BARS_PROVIDER, "latest quote is not offered by the owner-feed bar store"); }
  async getHealth(): Promise<ProviderHealthSnapshot> {
    const failing = this.lastErrorAt !== undefined && (this.lastSuccessAt === undefined || this.lastErrorAt > this.lastSuccessAt);
    return { providerName: OWNER_FEED_BARS_PROVIDER, providerType: "market", status: failing ? "down" : this.lastSuccessAt ? "healthy" : "degraded", checkedAt: this.now(), ...(this.lastSuccessAt ? { lastSuccessAt: this.lastSuccessAt } : {}), ...(this.lastErrorAt ? { lastErrorAt: this.lastErrorAt } : {}) };
  }
  private now(): Date { return (this.o.now ?? (() => new Date()))(); }
}
