/**
 * Provider-neutral market-data normalisation and routing (Stage 10.3). PURE: no I/O. A quote keeps its exchange timestamp and its ingestion time separately; prices are decimal strings (never floats on the wire);
 * routing refuses to mix incompatible data: a fallback is used only if it passes the same instrument, timestamp, quality and freshness checks as the primary, and two fresh quotes that disagree beyond tolerance are
 * surfaced as CONFLICT (neither silently wins). Provenance is always carried.
 */
export type Provenance = "LIVE" | "DELAYED" | "FIXTURE" | "SIMULATED" | "UNAVAILABLE";
export type QuoteState = "FRESH" | "STALE" | "CONFLICT" | "UNAVAILABLE";

export interface NormalisedQuote {
  providerId: string; instrument: string; /** canonical, upper-case "EXCHANGE:SYMBOL" */
  price: string; /** positive decimal string */
  exchangeTime: string | null; /** ISO-8601 UTC, null when the provider supplies none */
  ingestedAt: string; provenance: Provenance;
}
/** provenance is REQUIRED from the adapter that produced the quote: a quote that does not say what it is is refused, never assumed LIVE (Stage 10.9). */
export interface RawQuote { providerId: string; instrument: string; price: unknown; exchangeTime: unknown; provenance?: Provenance }
const PROVENANCES: readonly Provenance[] = ["LIVE", "DELAYED", "FIXTURE", "SIMULATED", "UNAVAILABLE"];

const DECIMAL = /^[0-9]+(\.[0-9]{1,8})?$/;
export const canonicalInstrument = (s: string): string | null => { const m = /^([A-Za-z]{2,10}):([A-Za-z0-9 &_-]{1,40})$/.exec(s.trim()); return m ? `${m[1]!.toUpperCase()}:${m[2]!.trim().toUpperCase()}` : null; };

export function normaliseQuote(raw: RawQuote, now: Date): { ok: true; quote: NormalisedQuote } | { ok: false; reason: "bad_instrument" | "bad_price" | "bad_time" | "no_provenance" } {
  const instrument = canonicalInstrument(raw.instrument);
  if (!instrument) return { ok: false, reason: "bad_instrument" };
  const p = typeof raw.price === "number" && Number.isFinite(raw.price) ? raw.price.toFixed(8).replace(/\.?0+$/, "") : typeof raw.price === "string" ? raw.price.trim() : "";
  if (!DECIMAL.test(p) || Number(p) <= 0) return { ok: false, reason: "bad_price" };
  let exchangeTime: string | null = null;
  if (raw.exchangeTime !== null && raw.exchangeTime !== undefined) {
    const t = typeof raw.exchangeTime === "string" ? Date.parse(raw.exchangeTime) : NaN;
    if (!Number.isFinite(t) || t - now.getTime() > 120_000) return { ok: false, reason: "bad_time" }; // unparsable, or from the future beyond clock skew
    exchangeTime = new Date(t).toISOString();
  }
  if (raw.provenance === undefined || !PROVENANCES.includes(raw.provenance)) return { ok: false, reason: "no_provenance" };
  return { ok: true, quote: { providerId: raw.providerId, instrument, price: p, exchangeTime, ingestedAt: now.toISOString(), provenance: raw.provenance } };
}

export interface RoutingPolicy { maxAgeMs: number; conflictTolerancePct: number }
export const DEFAULT_POLICY: RoutingPolicy = { maxAgeMs: 15_000, conflictTolerancePct: 0.5 };
export interface RoutedQuote { state: QuoteState; chosen: NormalisedQuote | null; provenance: Provenance; reasons: string[] }

const isFresh = (q: NormalisedQuote, now: Date, p: RoutingPolicy): boolean => q.provenance !== "UNAVAILABLE" && q.exchangeTime !== null && now.getTime() - Date.parse(q.exchangeTime) <= p.maxAgeMs; // no exchange time => cannot prove freshness

/** `candidates` are in priority order (primary first). Only SAME-instrument candidates participate; others are ignored with a reason. SIMULATED/FIXTURE data is never promoted over, or mixed with, LIVE data. */
export function routeQuote(instrument: string, candidates: readonly NormalisedQuote[], now: Date, policy: RoutingPolicy = DEFAULT_POLICY): RoutedQuote {
  const want = canonicalInstrument(instrument), reasons: string[] = [];
  if (!want) return { state: "UNAVAILABLE", chosen: null, provenance: "UNAVAILABLE", reasons: ["bad_instrument"] };
  const same = candidates.filter((c) => { if (c.instrument === want) return true; reasons.push(`${c.providerId}:instrument_mismatch`); return false; });
  const live = same.filter((c) => c.provenance === "LIVE" || c.provenance === "DELAYED");
  const pool = live.length ? live : same;
  const fresh = pool.filter((c) => isFresh(c, now, policy));
  for (const c of pool) if (!fresh.includes(c)) reasons.push(`${c.providerId}:${c.exchangeTime === null ? "no_exchange_time" : "stale"}`);
  if (fresh.length >= 2) {
    const a = Number(fresh[0]!.price), b = Number(fresh[1]!.price);
    if (Math.abs(a - b) / Math.min(a, b) * 100 > policy.conflictTolerancePct) return { state: "CONFLICT", chosen: null, provenance: "UNAVAILABLE", reasons: [...reasons, `conflict:${fresh[0]!.providerId}/${fresh[1]!.providerId}`] };
  }
  if (fresh.length) return { state: "FRESH", chosen: fresh[0]!, provenance: fresh[0]!.provenance, reasons };
  if (pool.length) return { state: "STALE", chosen: null, provenance: "UNAVAILABLE", reasons }; // stale data is reported, never served as current
  return { state: "UNAVAILABLE", chosen: null, provenance: "UNAVAILABLE", reasons: [...reasons, "no_candidates"] };
}
