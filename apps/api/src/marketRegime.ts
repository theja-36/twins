import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { AuthService } from "@twins/auth";
import { parseLastPriceFile, parseOhlcFile } from "@twins/agents";
import { prepareSeries, regimeAt, viewAt, REGIME_VERSION } from "@twins/quant";
import { loadExchangeCalendar, type MarketFeedScope } from "@twins/shared";
import { PlatformError, authorize, ownerScope, toErrorBody, type Permission } from "@twins/types";
import { bearerSessionToken } from "./authApi.js";
import { marketFeedGate } from "./telegramIntelApi.js";
import { query } from "./userApi.js";
import { optionChainView, termStructureView } from "./termStructureView.js";
import { optionsAnalyticsView, readFeedFile, type OptionHistory } from "./feedAnalytics.js";

/**
 * MARKET REGIME (closes G-16 for the market screen). For each series in the market feed's own OHLC snapshot (`<snapshot dir>/ohlc.json`, written by the owner's feed refresh), the CAUSAL regime of
 * the latest bar (`quant-regime-v1`: the same rule that labels every backtest and replay), with its evidence, and the snapshot's last price with its age. Read-only; no network; nothing is
 * estimated: a series with too little history says INSUFFICIENT_DATA, and a missing or malformed snapshot says so. Administrator-only (D25) and, being market-derived, behind the market-feed licence gate (D26).
 */
export interface RegimeView {
  status: "OK" | "NO_SNAPSHOT" | "UNREADABLE"; version: string; source: string | null; asOf: string | null;
  instruments: Array<{ instrument: string; intervalSeconds: number; bars: number; lastBarAt: string | null; regime: string; evidence: Record<string, number | null>; lastPrice: { price: number; asOf: string; ageSeconds: number } | null }>;
}
const read = (p: string): unknown | "MISSING" | "BAD" => { try { const st = lstatSync(p); if (!st.isFile() || st.isSymbolicLink() || st.size > 64 * 1024 * 1024) return "BAD"; return JSON.parse(readFileSync(p, "utf8")); } catch (e) { return (e as { code?: string }).code === "ENOENT" ? "MISSING" : "BAD"; } };

export async function marketRegime(dir: string, now: Date): Promise<RegimeView> {
  const base = { version: REGIME_VERSION, source: null, asOf: null, instruments: [] };
  const raw = read(join(dir, "ohlc.json")); if (raw === "MISSING") return { status: "NO_SNAPSHOT", ...base }; if (raw === "BAD") return { status: "UNREADABLE", ...base };
  let ohlc; try { ohlc = parseOhlcFile(raw); } catch { return { status: "UNREADABLE", ...base }; }
  const pr = read(join(dir, "last-price.json")); let prices: ReturnType<typeof parseLastPriceFile> | null = null; if (pr !== "MISSING" && pr !== "BAD") { try { prices = parseLastPriceFile(pr); } catch { prices = null; } }
  const doc = raw as { series: Record<string, unknown>; as_of: string }, out: RegimeView["instruments"] = [];
  for (const key of Object.keys(doc.series).sort().slice(0, 50)) {
    const [market, symbol] = key.split(":") as [string, string], s = await ohlc.candles({ market, symbol, limit: 5000, to: now.toISOString() }); if (!s) continue;
    const series = prepareSeries(key, s.intervalSeconds, s.bars.map((b) => ({ t: b.t, o: String(b.open), h: String(b.high), l: String(b.low), c: String(b.close), v: b.volume === undefined || b.volume === null ? null : String(b.volume) })));
    const n = s.bars.length, r = n > 0 ? regimeAt(viewAt(series, n - 1)) : { regime: "INSUFFICIENT_DATA", evidence: { trendAtr: null, slopeAtr: null, volPercentile: null } };
    const lp = prices ? await prices.price({ market, symbol }) : null;
    out.push({ instrument: key, intervalSeconds: s.intervalSeconds, bars: n, lastBarAt: n > 0 ? (s.bars[n - 1] as { t: string }).t : null, regime: r.regime, evidence: r.evidence, lastPrice: lp ? { price: lp.price, asOf: lp.asOf, ageSeconds: Math.max(0, Math.round((now.getTime() - Date.parse(lp.asOf)) / 1000)) } : null });
  }
  return { status: "OK", version: REGIME_VERSION, source: ohlc.name, asOf: new Date(Date.parse(doc.as_of)).toISOString(), instruments: out };
}

/**
 * GET /quant/market-regime. Intelligence is the administrator's (D25): `quant:read`, owner-scoped like every Quant route, so a trader receives 404. Market-derived, so with a feed owner configured
 * every other account is refused by the market-feed licence gate (D26) before anything is read.
 */
export function registerMarketRegimeRoute(app: FastifyInstance, deps: { auth: AuthService; snapshotDir: string; marketFeed?: MarketFeedScope; now?: () => Date; feedDir?: string; /** step 17: the stored option-snapshot history (market_option_snapshots), when the API has the database */ optionHistory?: (feedFile: string, asOf: Date) => Promise<OptionHistory> }): void {
  const gate = deps.marketFeed ? marketFeedGate(deps.marketFeed) : null;
  const get = (path: string, perm: Permission, h: (req: FastifyRequest) => Promise<unknown>): void => {
    app.get(path, async (req, reply) => {
      try { const a = await deps.auth.authenticate(bearerSessionToken(req.headers.authorization)), userId = ownerScope(a.principal); authorize(a.principal, perm, userId); gate?.(userId); return await h(req); }
      catch (e) { const { status, body } = toErrorBody(e); return reply.code(status).send(body); }
    });
  };
  get("/quant/market-regime", "quant:read", async (req) => { query(req as never, []); return marketRegime(deps.snapshotDir, (deps.now ?? (() => new Date()))()); });
  // Phase 2: the IV term structure of the owner feed's option-chain snapshot (the same feed files the worker reads; the API is given the feed directory by the launcher).
  // Phase 3: one expiry of the same snapshot, strike by strike, with the chain analytics; `key` is MARKET:SYMBOL:YYYY-MM-DD from the list the answer carries
  get("/quant/options-chain", "quant:read", async (req) => { const q = query(req as never, ["key"]) as Record<string, string | undefined>; const k = q["key"]; if (k !== undefined && !/^[A-Z]{2,6}:[A-Z0-9&._-]{1,30}:\d{4}-\d{2}-\d{2}$/.test(k)) throw new PlatformError("VALIDATION", "invalid key", ["key:INVALID"]); const feed = deps.feedDir ?? process.env["TWINS_OWNER_FEED_DIR"]; return optionChainView([...(feed ? [join(feed, "owner-feed.option-chain.json")] : []), join(deps.snapshotDir, "option-chain.json")], (deps.now ?? (() => new Date()))(), k ?? null); });
  // Phase 6 step 7: calculated options and volatility analytics of the same feed files (historical volatility, liquidity; OI buildup, IV rank and Greeks with their availability)
  get("/quant/options-analytics", "quant:read", async (req) => { query(req as never, []); const dir = deps.feedDir ?? (process.env["TWINS_OWNER_FEED_DIR"] || null), t = (deps.now ?? (() => new Date()))();
    // step 17: the history BEFORE the current snapshot's own data time (the previous observation, and past IVs)
    const asOf = deps.optionHistory ? readFeedFile(dir, "owner-feed.option-quotes.json").lineage.asOf : null;
    return optionsAnalyticsView(dir, t, loadExchangeCalendar(), deps.optionHistory && asOf ? await deps.optionHistory("owner-feed.option-quotes.json", new Date(asOf)) : null); });
  get("/quant/options-term-structure", "quant:read", async (req) => { query(req as never, []); const feed = deps.feedDir ?? process.env["TWINS_OWNER_FEED_DIR"]; return termStructureView([...(feed ? [join(feed, "owner-feed.option-chain.json")] : []), join(deps.snapshotDir, "option-chain.json")], (deps.now ?? (() => new Date()))()); });
}
