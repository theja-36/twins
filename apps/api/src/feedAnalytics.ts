import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { checkMarketBarQuality } from "@twins/ingestion";
import {
  assessFreshness, chainLiquidity, chainReferenceIv, classifyOiBuildup, historicalVolatility, ivRankPercentile, volatilityRatio, OPTIONS_ANALYTICS_VERSION, FRESHNESS_POLICY_VERSION, FEED_FILE_KINDS,
  type Bar, type Derived, type ExchangeCalendar, type FreshnessVerdict, type SourceKind,
} from "@twins/shared";
import type { StoredReconciliationReport } from "@twins/dataquality";

/**
 * Phase 6, plan steps 7 and 8: what TWINS can calculate from the owner feed's files, and how far each file can be trusted. Read-only, with no network access.
 * - `optionsAnalyticsView` (GET /quant/options-analytics, administrators): historical volatility and the volatility ratio of each underlying; spread and liquidity of each option chain; OI buildup, IV rank and
 *   Greeks with their availability. Every value is calculated (options-analytics-v1) and names its inputs; nothing is presented as provider data.
 * - `feedQualityView` (GET /admin/data-quality, administrators): per feed file, its LINEAGE (file, provider, format, the data's own time, size, SHA-256), its FRESHNESS (freshness-policy-v1), its QUALITY
 *   checks (counts of what failed, never repaired), and RECONCILIATION. With one market-data provider, reconciliation is BLOCKED_EXTERNAL_DEPENDENCY: it needs a second provider.
 *   Step 45 (GR-01): `reconciliation.stored` is the provider-reconciliation-v1 check over the observations TWINS already holds (packages/dataquality, read-only, no provider call). It is NOT_AVAILABLE
 *   until two providers have stored observations of the same instrument: one provider is never a pass.
 */
type Doc = Record<string, unknown> & { as_of?: unknown; source?: unknown; format?: unknown };
export interface FileLineage { file: string; present: boolean; readable: boolean; provider: string | null; format: string | null; asOf: string | null; bytes: number | null; sha256: string | null; modifiedAt: string | null }
const MAX_BYTES = 64 * 1024 * 1024;
export function readFeedFile(dir: string | null, name: string): { lineage: FileLineage; doc: Doc | null } {
  const empty: FileLineage = { file: name, present: false, readable: false, provider: null, format: null, asOf: null, bytes: null, sha256: null, modifiedAt: null };
  if (!dir) return { lineage: empty, doc: null };
  const p = join(dir, basename(name));
  try {
    const st = lstatSync(p); if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_BYTES) return { lineage: { ...empty, present: true }, doc: null };
    const buf = readFileSync(p), sha256 = createHash("sha256").update(buf).digest("hex");
    const base = { ...empty, present: true, bytes: st.size, sha256, modifiedAt: st.mtime.toISOString() };
    let doc: Doc; try { doc = JSON.parse(buf.toString("utf8")) as Doc; } catch { return { lineage: base, doc: null }; }
    if (typeof doc !== "object" || doc === null || Array.isArray(doc)) return { lineage: base, doc: null };
    const asOf = typeof doc.as_of === "string" && Number.isFinite(Date.parse(doc.as_of)) ? new Date(Date.parse(doc.as_of)).toISOString() : null;
    return { lineage: { ...base, readable: true, provider: typeof doc.source === "string" ? doc.source.slice(0, 60) : null, format: typeof doc.format === "string" ? doc.format.slice(0, 60) : null, asOf }, doc };
  } catch { return { lineage: empty, doc: null }; }
}
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const NSE_SESSION_SECONDS = 375 * 60;
const barsOf = (s: unknown): { intervalSeconds: number | null; bars: Bar[] } => {
  const o = s as { interval_seconds?: unknown; bars?: unknown } | null;
  const bars = Array.isArray(o?.bars) ? (o!.bars as Array<Record<string, unknown>>).slice(-5000).map((b) => ({ t: String(b["t"] ?? ""), o: num(b["o"]) ?? NaN, h: num(b["h"]) ?? NaN, l: num(b["l"]) ?? NaN, c: num(b["c"]) ?? NaN })) : [];
  return { intervalSeconds: num(o?.interval_seconds), bars };
};

// ── step 7: options analytics ────────────────────────────────────────────────────────────────────────────────────────
export interface UnderlyingVolatility { underlying: string; intervalSeconds: number | null; bars: number; hvCloseToClose: Derived<number>; hvParkinson: Derived<number>; volatilityRatio: Derived<number> }
export interface ChainAnalyticsView { key: string; contracts: number; liquidity: ReturnType<typeof chainLiquidity>; oiBuildup: { classified: number; reason: string | null }; ivRank: Derived<unknown>; greeks: { availability: "UNAVAILABLE" | "AVAILABLE"; providerGreeks: number; reason: string | null } }
/** Step 17 (GR-12): the stored snapshot HISTORY the analytics may use (from `market_option_snapshots`); absent when the API has no database access to it. */
export interface OptionHistory { previous: { at: string; rows: Record<string, { premium: number | null; openInterest: number | null }> } | null; ivHistory: Array<{ dataAsOf: string; chainIv: Record<string, number | null> }>; coverage: { snapshots: number; first: string | null; last: string | null } }
export interface OptionsAnalyticsView {
  version: typeof OPTIONS_ANALYTICS_VERSION; status: "OK" | "NO_FEED"; asOf: string; riskFreeRate: null; riskFreeRateReason: string; history: (OptionHistory["coverage"] & { previousAt: string | null }) | null;
  lineage: FileLineage[]; freshness: { bars: FreshnessVerdict | null; quotes: FreshnessVerdict | null };
  underlyings: UnderlyingVolatility[]; chains: ChainAnalyticsView[]; methods: string[];
}
export const HV_WINDOW = 100, RATIO_SHORT = 25, RATIO_LONG = 250;
export function optionsAnalyticsView(feedDir: string | null, now: Date, calendar: ExchangeCalendar, history?: OptionHistory | null): OptionsAnalyticsView {
  const ohlc = readFeedFile(feedDir, "owner-feed.ohlc.json"), quotes = readFeedFile(feedDir, "owner-feed.option-quotes.json");
  const underlyings: UnderlyingVolatility[] = [];
  const series = (ohlc.doc?.["series"] ?? {}) as Record<string, unknown>;
  for (const u of Object.keys(series).sort().slice(0, 50)) {
    const { intervalSeconds, bars } = barsOf(series[u]);
    const ppy = intervalSeconds && intervalSeconds > 0 && NSE_SESSION_SECONDS % intervalSeconds === 0 ? 252 * (NSE_SESSION_SECONDS / intervalSeconds) : NaN; // bars per 6h15m session x 252 sessions
    underlyings.push({ underlying: u.slice(0, 40), intervalSeconds, bars: bars.length,
      hvCloseToClose: historicalVolatility(bars, { method: "CLOSE_TO_CLOSE", window: HV_WINDOW, periodsPerYear: ppy }), hvParkinson: historicalVolatility(bars, { method: "PARKINSON", window: HV_WINDOW, periodsPerYear: ppy }),
      volatilityRatio: volatilityRatio(bars, { short: RATIO_SHORT, long: RATIO_LONG, periodsPerYear: ppy }) });
  }
  const q = (quotes.doc?.["quotes"] ?? {}) as Record<string, Record<string, unknown>>, groups = new Map<string, Array<Record<string, unknown>>>();
  for (const k of Object.keys(q).slice(0, 5000)) { const parts = k.split(":"); if (parts.length !== 5) continue; const key = parts.slice(0, 3).join(":"); groups.set(key, [...(groups.get(key) ?? []), { ...q[k]!, __key: k }]); }
  const prev = history?.previous && quotes.lineage.asOf && Date.parse(history.previous.at) < Date.parse(quotes.lineage.asOf) ? history.previous : null;
  const chains: ChainAnalyticsView[] = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(0, 50).map(([key, rows]) => {
    const providerGreeks = rows.filter((r) => ["delta", "gamma", "theta", "vega"].every((g) => num(r[g]) !== null)).length;
    // step 17: the previous observation of each contract comes from the stored snapshot history; without one, every contract's buildup still needs a second observation
    const buildups = rows.map((r) => { const p = prev?.rows[String(r["__key"])]; return classifyOiBuildup(p && prev ? { at: prev.at, price: p.premium, openInterest: p.openInterest } : null, { at: quotes.lineage.asOf ?? "", price: num(r["premium"]), openInterest: num(r["open_interest"]) }); });
    return { key: key.slice(0, 60), contracts: rows.length,
      liquidity: chainLiquidity(rows.map((r) => ({ bid: num(r["bid"]), ask: num(r["ask"]), openInterest: num(r["open_interest"]), volume: num(r["volume"]) }))),
      oiBuildup: { classified: buildups.filter((b) => b.value !== null).length, reason: buildups.find((b) => b.value === null)?.reason ?? null },
      // step 17: the chain's reference IV (one rule for the history and the current snapshot), ranked against the stored history; without the provider's IV (Kite: none) "no current implied volatility"
      ivRank: ivRankPercentile((history?.ivHistory ?? []).flatMap((h) => { const v = h.chainIv[key]; return typeof v === "number" ? [{ at: h.dataAsOf, iv: v }] : []; }), (() => { const iv = chainReferenceIv(rows.map((r) => [String(r["__key"]), { iv: num(r["iv"]) }] as const)); return iv !== null && quotes.lineage.asOf ? { at: quotes.lineage.asOf, iv } : null; })(), { minObservations: 60, lookbackDays: 365, ivSource: "PROVIDER" }),
      greeks: providerGreeks > 0 ? { availability: "AVAILABLE" as const, providerGreeks, reason: null } : { availability: "UNAVAILABLE" as const, providerGreeks: 0, reason: "the provider supplies no Greeks, and TWINS's model needs a risk-free rate and a carry convention (decision D9)" } };
  });
  return {
    version: OPTIONS_ANALYTICS_VERSION, status: ohlc.doc || quotes.doc ? "OK" : "NO_FEED", asOf: now.toISOString(), riskFreeRate: null, riskFreeRateReason: "not configured: owner decision D9",
    history: history ? { ...history.coverage, previousAt: prev?.at ?? null } : null,
    lineage: [ohlc.lineage, quotes.lineage],
    freshness: { bars: ohlc.doc ? assessFreshness({ kind: "PRICE_BARS_15M", asOf: ohlc.lineage.asOf, now, calendar }) : null, quotes: quotes.doc ? assessFreshness({ kind: "OPTION_QUOTES", asOf: quotes.lineage.asOf, now, calendar }) : null },
    underlyings, chains,
    methods: [
      `Historical volatility: close-to-close (sample standard deviation of log returns, including overnight gaps) and Parkinson (high-low), over the last ${HV_WINDOW} bars, annualised by bars per 6h15m NSE session x 252 sessions.`,
      `Volatility ratio: close-to-close volatility over the last ${RATIO_SHORT} bars divided by that over the last ${RATIO_LONG}.`,
      "Liquidity: the bid-ask spread as a percent of the mid; grade A up to 1%, B up to 3%, C up to 8%, D above.",
      "OI buildup compares each contract with the previous STORED snapshot (option-snapshot-v1, kept by the worker once per data time); IV rank needs 60 stored observations of the chain's reference IV (the first contract in key order with a provider IV) within 365 days; Greeks need the provider's Greeks or a risk-free rate for TWINS's model (D9).",
    ],
  };
}

// ── step 8: freshness, quality, lineage and reconciliation of the feed files ──────────────────────────────────────────
export interface QualityCheck { id: string; checked: number; failed: number; detail: string }
export interface FeedFileQuality { file: string; kind: SourceKind; lineage: FileLineage; freshness: FreshnessVerdict | null; checks: QualityCheck[]; score: number | null; state: "GOOD" | "FLAGGED" | "BAD" | "MISSING" | "UNREADABLE" }
export interface FeedQualityView {
  version: "feed-quality-v1"; freshnessPolicy: typeof FRESHNESS_POLICY_VERSION; asOf: string; feedConfigured: boolean; files: FeedFileQuality[];
  /** `state`, `status`, `providers` and `reason` describe the FEED FILES (one provider). `stored` (step 45) is the check over stored observations; null: this caller has no reader for them. */
  reconciliation: { state: "SINGLE_SOURCE"; status: "BLOCKED_EXTERNAL_DEPENDENCY"; providers: string[]; reason: string; stored: StoredReconciliationReport | null };
}
const FEED_FILES = FEED_FILE_KINDS; // one map, shared with the scheduler's feed alert (packages/shared/src/ops/freshness.ts)
const check = (id: string, items: readonly unknown[], bad: (x: unknown) => boolean, detail: string): QualityCheck => ({ id, checked: items.length, failed: items.filter(bad).length, detail });
function checksFor(name: string, doc: Doc): QualityCheck[] {
  const out: QualityCheck[] = [];
  if (name === "owner-feed.ohlc.json") {
    for (const [u, s] of Object.entries((doc["series"] ?? {}) as Record<string, unknown>).slice(0, 50)) {
      const { intervalSeconds, bars } = barsOf(s);
      out.push(check(`${u}:bar_valid`, bars, (b) => { const x = b as Bar, at = new Date(Date.parse(x.t)); return !checkMarketBarQuality({ observedAt: at, receivedAt: at, timeframe: `${intervalSeconds ?? "?"}s`, open: x.o, high: x.h, low: x.l, close: x.c }).valid; }, "open, high, low and close present, finite, not negative, high not below low (the ingestion bar check)"));
      out.push(check(`${u}:ohlc_range`, bars, (b) => { const x = b as Bar; return !(x.o >= x.l && x.o <= x.h && x.c >= x.l && x.c <= x.h); }, "open and close inside the bar's high-low range"));
      const ts = bars.map((b) => Date.parse(b.t)), dup = ts.filter((t, i) => ts.indexOf(t) !== i).length, order = ts.filter((t, i) => i > 0 && t < ts[i - 1]!).length;
      out.push({ id: `${u}:time_order`, checked: bars.length, failed: dup + order, detail: "times unique and increasing" });
    }
  } else if (name === "owner-feed.option-quotes.json" || name === "owner-feed.quotes.json") {
    const rows = Object.values((doc["quotes"] ?? {}) as Record<string, Record<string, unknown>>).slice(0, 20000);
    out.push(check("two_sided", rows, (r) => !(num((r as Record<string, unknown>)["bid"])! > 0 && num((r as Record<string, unknown>)["ask"])! > 0), "a bid and an ask above zero"));
    out.push(check("not_crossed", rows, (r) => { const x = r as Record<string, unknown>, b = num(x["bid"]), a = num(x["ask"]); return b !== null && a !== null && a < b; }, "the ask not below the bid"));
    out.push(check("non_negative", rows, (r) => Object.entries(r as Record<string, unknown>).some(([k, v]) => ["open_interest", "volume", "premium", "last_price"].includes(k) && typeof v === "number" && v < 0), "no negative price, volume or open interest"));
  } else if (name === "owner-feed.option-chain.json") {
    for (const [k, c] of Object.entries((doc["chains"] ?? {}) as Record<string, { rows?: Array<Record<string, unknown>> }>).slice(0, 200)) {
      const rows = Array.isArray(c?.rows) ? c.rows : [], keys = rows.map((r) => `${String(r["strike"])}:${String(r["option_type"])}`);
      out.push({ id: `${k}:unique_strikes`, checked: rows.length, failed: keys.filter((x, i) => keys.indexOf(x) !== i).length, detail: "one row per strike and side" });
      out.push(check(`${k}:open_interest`, rows, (r) => num((r as Record<string, unknown>)["open_interest"]) === null, "open interest reported"));
    }
  } else if (name === "owner-feed.last-price.json") {
    const v = Object.values((doc["prices"] ?? doc["last_price"] ?? {}) as Record<string, unknown>);
    out.push(check("positive_price", v, (x) => { const p = typeof x === "object" && x !== null ? num((x as Record<string, unknown>)["price"]) : num(x); return !(p !== null && p > 0); }, "every price a positive number"));
  } else if (name === "owner-feed.instrument-reference.json") {
    const v = Object.values((doc["instruments"] ?? {}) as Record<string, Record<string, unknown>>).slice(0, 50000);
    out.push(check("lot_size", v, (x) => !(num((x as Record<string, unknown>)["lot_size"])! > 0), "a positive lot size"));
  }
  return out;
}
export function feedQualityView(feedDir: string | null, now: Date, calendar: ExchangeCalendar, stored: StoredReconciliationReport | null = null): FeedQualityView {
  const files: FeedFileQuality[] = FEED_FILES.map(([name, kind]) => {
    const { lineage, doc } = readFeedFile(feedDir, name);
    if (!lineage.present) return { file: name, kind, lineage, freshness: null, checks: [], score: null, state: "MISSING" };
    if (!doc) return { file: name, kind, lineage, freshness: null, checks: [], score: null, state: "UNREADABLE" };
    const checks = checksFor(name, doc), total = checks.reduce((a, c) => a + c.checked, 0), failed = checks.reduce((a, c) => a + c.failed, 0);
    const score = total > 0 ? Math.round(((total - failed) / total) * 10_000) / 100 : null;
    return { file: name, kind, lineage, freshness: assessFreshness({ kind, asOf: lineage.asOf, now, calendar }), checks, score, state: score === null ? "FLAGGED" : score >= 99 ? "GOOD" : score >= 90 ? "FLAGGED" : "BAD" };
  });
  const providers = [...new Set(files.map((f) => f.lineage.provider).filter((p): p is string => p !== null))];
  return { version: "feed-quality-v1", freshnessPolicy: FRESHNESS_POLICY_VERSION, asOf: now.toISOString(), feedConfigured: feedDir !== null, files,
    reconciliation: { state: "SINGLE_SOURCE", status: "BLOCKED_EXTERNAL_DEPENDENCY", providers, reason: "every feed file comes from one market-data provider; a reconciliation needs a second provider's data for the same instruments (owner action O7)", stored } };
}
