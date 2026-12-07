import type { Candle, OhlcProvider } from "../agents/ohlcProviders";
import type { RegimeProvider } from "../agents/marketContext";
import { analyzeMarketRegime, type DataSource, type MarketRegimeObject, type Timeframe, type TimedBar } from "./market";

/**
 * A REGIME PROVIDER over an OHLC provider (26 Nov 2026, final completion mission; closes the research side of G-16 / roadmap G-3). Until now the worker gave
 * `market-context-v1` no regime provider at all, so the agent reported UNAVAILABLE `PROVIDER_NOT_CONFIGURED` on every run, although the owner feed's bars were
 * available. This reads the same OHLC snapshot the other market agents read and runs the existing, deterministic `analyzeMarketRegime`.
 *
 * Rules:
 *  - Only the timeframes the snapshot really has are passed (5m, 15m, 1h by interval). A 1h series is additionally RESAMPLED from 15m bars when the snapshot
 *    has no 1h series: four consecutive 15-minute bars of the same clock hour (complete hours only; open of the first, high/low over all, close of the last).
 *    That is arithmetic on real bars, never an estimate; it is marked by the flag `1h_resampled_from_15m`.
 *  - Unknown underlyings, an empty series or a provider failure give null (the agent then reports UNAVAILABLE). Stale bars stay stale: analyzeMarketRegime
 *    flags them and the agent refuses a stale regime. Implied volatility, event risk and correlated indices are not known here and stay null / UNKNOWN.
 *  - Evidence only (`grantsApproval: false`). It is wired into the RESEARCH agent; the evaluation, decision and management cycles keep `regime: null` until
 *    the owner decides otherwise (a regime there changes sizing and gating).
 */
export const UNDERLYING_MARKETS: Readonly<Record<string, string>> = { NIFTY: "NSE", BANKNIFTY: "NSE", SENSEX: "BSE" };
const TIMEFRAME_OF: Readonly<Record<number, Timeframe>> = { 300: "5m", 900: "15m", 3600: "1h" };
export const RESAMPLED_FLAG = "1h_resampled_from_15m";

const toTimed = (c: Candle): TimedBar => ({ at: new Date(c.t), open: c.open, high: c.high, low: c.low, close: c.close });

/** Complete clock hours only: exactly four 15-minute bars starting at :00, :15, :30, :45 of the same hour. The resampled bar is stamped with its LAST constituent's time. */
export function resample15mTo1h(bars: readonly TimedBar[]): TimedBar[] {
  const groups = new Map<number, TimedBar[]>();
  for (const b of bars) { const h = Math.floor(b.at.getTime() / 3_600_000); const g = groups.get(h) ?? []; g.push(b); groups.set(h, g); }
  const out: TimedBar[] = [];
  for (const h of [...groups.keys()].sort((a, b) => a - b)) {
    const g = (groups.get(h) as TimedBar[]).slice().sort((a, b) => a.at.getTime() - b.at.getTime());
    const minutes = g.map((b) => new Date(b.at).getUTCMinutes());
    if (g.length !== 4 || minutes.join(",") !== "0,15,30,45") continue;
    out.push({ at: (g[3] as TimedBar).at, open: (g[0] as TimedBar).open, high: Math.max(...g.map((b) => b.high)), low: Math.min(...g.map((b) => b.low)), close: (g[3] as TimedBar).close });
  }
  return out;
}

export function ohlcRegimeProvider(ohlc: OhlcProvider, o: { dataSource: DataSource; markets?: Readonly<Record<string, string>>; limit?: number }): RegimeProvider {
  const markets = o.markets ?? UNDERLYING_MARKETS, limit = o.limit ?? 400;
  return {
    name: `ohlc-regime(${ohlc.name})`,
    async regimeFor(underlying: string, now: Date): Promise<MarketRegimeObject | null> {
      const u = underlying.trim().toUpperCase(), market = markets[u];
      if (!market) return null;
      const s = await ohlc.candles({ market, symbol: u, limit, to: now.toISOString() });
      const tf = s ? TIMEFRAME_OF[s.intervalSeconds] : undefined;
      if (!s || !tf || s.bars.length === 0) return null;
      const bars = s.bars.map(toTimed), timeframes: Array<{ timeframe: Timeframe; bars: TimedBar[] }> = [{ timeframe: tf, bars }];
      let resampled = false;
      if (tf === "15m") { const hourly = resample15mTo1h(bars); if (hourly.length > 0) { timeframes.push({ timeframe: "1h", bars: hourly }); resampled = true; } }
      const r = analyzeMarketRegime({ underlying: u, timeframes, now, dataSource: o.dataSource, impliedVol: null, hoursToHighImpactEvent: null, siblingDirections: null });
      return resampled ? { ...r, flags: [...r.flags, RESAMPLED_FLAG] } : r;
    },
  };
}
