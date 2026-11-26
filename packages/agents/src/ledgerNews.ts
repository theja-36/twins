import { NEWS_FORMAT } from "./agents/newsProviders";

/**
 * Phase 3 (Part E): the evidence LEDGER as the agents' existing news input (`twins-news-v1`), so collected official feeds and website evidence reach the News / Sentiment agent (and through
 * its findings, Research Synthesis and the learning engine) WITHOUT a parallel path. Pure: rows in, document out; the CLI (`scripts/ops/ledger-news-export.ts`) reads the database read-only and
 * writes the file atomically.
 *
 * VERIFICATION, decided here and never upgraded by anything downstream:
 *   OFFICIAL      the article URL is on an issuer / regulator / exchange domain in OFFICIAL_DOMAINS     source_reliability 0.9, impact from the event type
 *   CORROBORATED  its event cluster also holds evidence from another source domain                      source_reliability 0.6, impact at most MEDIUM
 *   UNVERIFIED    everything else (a single news site, an aggregator, a scraped page)                    source_reliability 0.3, impact LOW
 * SENTIMENT is never inferred: every item is NEUTRAL with no score. In the News agent a NEUTRAL item can only add "high-impact news, direction unclear" CAUTION (near term, HIGH impact), never
 * SUPPORTIVE, ADVERSE or BLOCKING. An UNVERIFIED item (LOW impact, reliability 0.3, below the agent's 0.5 floor) changes no verdict at all: it cannot add caution by its impact, its dating
 * or its volume (the agent keeps reliable items first when it truncates and reports low-reliability overflow for information only). Collected content therefore cannot trigger, or by itself
 * stop, a trade. The writer never exports an item dated after the export time.
 * SYMBOLS: the five index underlyings from fixed aliases in the headline, and companies the entity layer resolved (their exchange symbol); none → market-wide ("*" / "ALL").
 */
export type Verification = "OFFICIAL" | "CORROBORATED" | "UNVERIFIED";
export const OFFICIAL_DOMAINS: readonly string[] = ["pib.gov.in", "rbi.org.in", "sebi.gov.in", "nseindia.com", "bseindia.com", "mospi.gov.in", "finmin.gov.in", "dea.gov.in", "cbic-gst.gov.in", "incometaxindia.gov.in"];
export const RELIABILITY: Record<Verification, number> = { OFFICIAL: 0.9, CORROBORATED: 0.6, UNVERIFIED: 0.3 };
const HIGH = new Set(["interest_rate_decision", "central_bank_statement", "regulatory_action", "exchange_halt", "bankruptcy", "inflation_release", "gdp_release", "employment_report"]);
const MEDIUM = new Set(["earnings", "merger_acquisition", "management_change", "dividend", "buyback", "index_rebalance", "currency_event", "tariff", "trade_restriction", "sanctions", "liquidity_event", "major_price_event", "oil_supply_disruption", "election", "conflict_escalation"]);
type Impact = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export const impactOf = (eventType: string | null): Impact => (eventType && HIGH.has(eventType) ? "HIGH" : eventType && MEDIUM.has(eventType) ? "MEDIUM" : "LOW");
/** The five index underlyings the instrument reference trades, matched as whole words, longest alias first (so "bank nifty" is not also "nifty"). */
export const INDEX_ALIASES: ReadonlyArray<{ symbol: string; market: string; aliases: string[] }> = [
  { symbol: "BANKNIFTY", market: "NSE", aliases: ["bank nifty", "banknifty", "nifty bank"] },
  { symbol: "FINNIFTY", market: "NSE", aliases: ["fin nifty", "finnifty", "nifty financial services"] },
  { symbol: "MIDCPNIFTY", market: "NSE", aliases: ["midcap nifty", "midcpnifty", "nifty midcap select"] },
  { symbol: "NIFTY", market: "NSE", aliases: ["nifty 50", "nifty50", "nifty"] },
  { symbol: "SENSEX", market: "BSE", aliases: ["bse sensex", "sensex"] },
];
export function indexSymbols(headline: string): Array<{ symbol: string; market: string }> {
  let text = ` ${headline.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `; const out: Array<{ symbol: string; market: string }> = [];
  const all = INDEX_ALIASES.flatMap((e) => e.aliases.map((a) => ({ e, a }))).sort((x, y) => y.a.length - x.a.length);
  for (const { e, a } of all) { const k = ` ${a} `; if (text.includes(k)) { if (!out.some((o) => o.symbol === e.symbol)) out.push({ symbol: e.symbol, market: e.market }); text = text.split(k).join(" "); } }
  return out;
}
export const hostOf = (url: string): string | null => { try { return new URL(url).hostname.toLowerCase(); } catch { return null; } };
export const isOfficialHost = (host: string | null): boolean => !!host && OFFICIAL_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));

export interface LedgerRow {
  evidenceId: string; sourceName: string; url: string; headline: string; publishedAt: string; eventType: string | null;
  /** distinct source hosts of every evidence row in this row's event cluster (this row's own host included) */
  clusterHosts: readonly string[];
  /** companies the entity layer linked: their exchange symbol ("NSE:RELIANCE") when the reference has one */
  companies: readonly string[];
}
export function verificationOf(row: Pick<LedgerRow, "url" | "clusterHosts">): Verification {
  const host = hostOf(row.url);
  if (isOfficialHost(host)) return "OFFICIAL";
  return new Set(row.clusterHosts.filter((h) => h !== host)).size > 0 ? "CORROBORATED" : "UNVERIFIED";
}

const LABEL = /[^A-Za-z0-9 &._-]/g, REF = /^[A-Za-z0-9_.:/#?=&%-]{1,200}$/, SYM = /^[A-Z0-9&._-]{1,30}$/;
export interface LedgerNewsBuild { document: Record<string, unknown>; counts: Record<Verification, number> & { items: number; marketWide: number; skipped: number } }
export function buildLedgerNews(rows: readonly LedgerRow[], o: { asOf: Date; windowHours: number }): LedgerNewsBuild {
  const counts = { OFFICIAL: 0, CORROBORATED: 0, UNVERIFIED: 0, items: 0, marketWide: 0, skipped: 0 };
  const items: Array<Record<string, unknown>> = [], seen = new Set<string>();
  for (const r of rows) {
    const id = `ledger:${r.evidenceId.replace(/[^0-9a-f]/gi, "").slice(0, 24)}`;
    const headline = r.headline.replace(/\s+/g, " ").trim().slice(0, 280);
    if (!headline || seen.has(id) || Number.isNaN(Date.parse(r.publishedAt))) { counts.skipped++; continue; }
    seen.add(id);
    const v = verificationOf(r), base = impactOf(r.eventType);
    const impact: Impact = v === "UNVERIFIED" ? "LOW" : v === "CORROBORATED" && base === "HIGH" ? "MEDIUM" : base;
    const idx = indexSymbols(headline), comp = r.companies.map((c) => { const [m, s] = c.split(":"); return { market: m ?? "", symbol: s ?? "" }; }).filter((c) => SYM.test(c.symbol) && /^[A-Z0-9]{2,20}$/.test(c.market));
    const symbols = [...new Set([...idx.map((x) => x.symbol), ...comp.map((c) => c.symbol)])].slice(0, 50), markets = [...new Set([...idx.map((x) => x.market), ...comp.map((c) => c.market)])].slice(0, 20);
    if (!symbols.length) counts.marketWide++;
    counts[v]++; counts.items++;
    items.push({
      id, published_at: new Date(r.publishedAt).toISOString(), source_label: `${r.sourceName.replace(/^web:/, "").replace(LABEL, "_").slice(0, 28)} ${v.toLowerCase().slice(0, 10)}`.trim(), headline,
      symbols: symbols.length ? symbols : ["*"], markets: markets.length ? markets : ["ALL"], sentiment_label: "NEUTRAL", impact, category: r.eventType && /^[a-z0-9_]{1,40}$/.test(r.eventType) ? r.eventType : "unclassified",
      ...(REF.test(r.url) ? { reference: r.url } : {}), source_reliability: RELIABILITY[v],
    });
  }
  return {
    document: { format: NEWS_FORMAT, source: "twins-evidence-ledger", as_of: o.asOf.toISOString(), window_hours: o.windowHours,
      verification_policy: "OFFICIAL 0.9 (issuer / regulator / exchange domain), CORROBORATED 0.6 (another source in the same event), UNVERIFIED 0.3 (impact LOW); sentiment never inferred (NEUTRAL)", counts, items },
    counts,
  };
}
