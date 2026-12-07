import type { KiteClient } from "./client";
import { KiteError } from "./errors";
import { parseInstrumentsCsv, SUPPORTED_UNDERLYINGS, type InstrumentCatalog, type KiteInstrument, type KiteUnderlying } from "./instruments";
import { getFullQuotes, MAX_FULL_QUOTES } from "./marketData";
import { restSource, type QuoteSource } from "./quoteBook";
import { istDate } from "./timestamps";
import { buildSnapshotDocuments, type KindReport } from "./twinsExport";
import type { KiteWiringConfig } from "./wiringConfig";

/**
 * ONE READ OF OPTION DATA (master roadmap WS-11; owner decision D15 "a separate button"): the instrument list, then the index quotes, then ONE full-quote request for the near-the-money
 * options of the nearest expiries. Three read-only requests at most (the third is skipped when no index quote is usable), never retried here beyond what the client was built with.
 * The result is the four snapshot documents the research agents already read (instrument reference, quotes, option quotes, option chain), each built and validated by the existing export.
 *
 *   - NOTHING IS DERIVED. Kite's quote carries no implied volatility and no greeks: they stay null. Open interest and volume are the exchange's own figures.
 *   - NOTHING STALE IS PASSED OFF. A quote without an upstream timestamp, or older than the agents' own "unavailable" limit, is left out and reported; a chain with a hole is not a chain and is left out whole.
 *   - THE STRIKE WINDOW FOLLOWS THE INDEX. Without a usable index quote there is no "near the money", so no option is requested for that underlying.
 *   - THE INSTRUMENT LIST IS REPORTED AS READ NOW: the dump carries no time of its own, so the reference's `as_of` is the moment it was fetched.
 */
export const OPTION_SNAPSHOT_KINDS = ["instrument-reference", "quotes", "option-quotes", "option-chain"] as const;
export type OptionSnapshotKind = (typeof OPTION_SNAPSHOT_KINDS)[number];
export type OptionSnapshotStage = "REQUEST" | "INSTRUMENTS" | "INDEX_QUOTES" | "OPTION_QUOTES";
export interface OptionSnapshotRequest {
  underlyings: readonly KiteUnderlying[];
  /** Nearest listed option expiries per underlying (today or later, exchange date). 1 or 2. */
  optionExpiries: number;
  /** Strikes each side of the money whose quotes are requested. At least the chain's own width (`wiring.chainStrikesEachSide`). */
  quoteStrikesEachSide: number;
  wiring: KiteWiringConfig;
  now: () => Date;
}
export interface UnderlyingSelection { underlying: KiteUnderlying; status: "OK" | "NO_INDEX_QUOTE" | "NO_EXPIRY_LISTED"; /** Why the index quote was unusable (a fixed code), or null. */ detail: string | null; expiries: string[]; contracts: number }
export interface OptionSnapshot {
  documents: Partial<Record<OptionSnapshotKind, Record<string, unknown>>>;
  kinds: KindReport[];
  selection: UnderlyingSelection[];
  referenceAsOf: string;
  /** In-scope rows of the instrument list, and in-scope rows refused as malformed (never repaired). */
  instruments: { inScope: number; rejected: number };
  /** Requests actually sent: 2 when no index quote was usable, otherwise 3. */
  requests: number;
}
export type OptionSnapshotResult = { ok: true; value: OptionSnapshot } | { ok: false; stage: OptionSnapshotStage; error: unknown };

export const MAX_QUOTE_STRIKES_EACH_SIDE = 20;
/** Worst case of one option request: every underlying's index and nearest future, plus both option types of the whole strike window of every expiry. */
export const optionRequestCeiling = (underlyings: number, expiries: number, strikesEachSide: number): number => underlyings * (2 + expiries * (2 * strikesEachSide + 1) * 2);

function checkRequest(r: OptionSnapshotRequest): void {
  const u = r.underlyings;
  if (!Array.isArray(u) || u.length === 0 || new Set(u).size !== u.length || u.some((x) => !(SUPPORTED_UNDERLYINGS as readonly string[]).includes(x))) throw new KiteError("CONFIG");
  if (!Number.isInteger(r.optionExpiries) || r.optionExpiries < 1 || r.optionExpiries > 2) throw new KiteError("CONFIG");
  if (!Number.isInteger(r.quoteStrikesEachSide) || r.quoteStrikesEachSide < r.wiring.chainStrikesEachSide || r.quoteStrikesEachSide > MAX_QUOTE_STRIKES_EACH_SIDE) throw new KiteError("CONFIG");
  if (optionRequestCeiling(u.length, r.optionExpiries, r.quoteStrikesEachSide) > MAX_FULL_QUOTES) throw new KiteError("CONFIG"); // the option read is ONE request: a window that cannot fit is refused, never split silently
}

/** The option contracts of one expiry inside the strike window around `spot`. */
function windowOf(catalog: InstrumentCatalog, underlying: KiteUnderlying, expiry: string, spot: number, eachSide: number): KiteInstrument[] {
  const options = catalog.instruments.filter((i) => i.underlying === underlying && i.kind === "option" && i.expiry === expiry);
  const strikes = [...new Set(options.map((i) => i.strike as number))].sort((a, b) => a - b);
  if (strikes.length === 0) return [];
  const atm = strikes.reduce((best, s) => (Math.abs(s - spot) < Math.abs(best - spot) ? s : best), strikes[0] as number), at = strikes.indexOf(atm);
  const keep = new Set(strikes.slice(Math.max(0, at - eachSide), at + eachSide + 1));
  return options.filter((i) => keep.has(i.strike as number));
}

export async function readOptionSnapshot(client: KiteClient, r: OptionSnapshotRequest): Promise<OptionSnapshotResult> {
  let stage: OptionSnapshotStage = "REQUEST";
  try {
    checkRequest(r);
    stage = "INSTRUMENTS";
    const csv = await client.getText("/instruments"), referenceAsOf = r.now().toISOString();
    const catalog = parseInstrumentsCsv(csv); // an unusable list THROWS: nothing is requested, and nothing is written, on a bad reference
    const indexOf = new Map(r.underlyings.map((u) => [u, catalog.require({ underlying: u, kind: "index" })] as const));
    const sourceOver = async (instruments: readonly KiteInstrument[]): Promise<QuoteSource> => restSource(await getFullQuotes(client, instruments, r.now), { now: () => r.now().getTime(), maxAgeMs: r.wiring.quoteMaxAgeMs, futureToleranceMs: r.wiring.futureToleranceMs });

    stage = "INDEX_QUOTES";
    const first = await sourceOver([...indexOf.values()]), today = istDate(r.now()); // the exchange's calendar date: an expiry dated today is still listed today
    const wanted: KiteInstrument[] = [], chains: Array<{ underlying: KiteUnderlying; expiry: string }> = [], selection: UnderlyingSelection[] = [];
    for (const underlying of r.underlyings) {
      const index = indexOf.get(underlying) as KiteInstrument, spot = first.read(index);
      if (spot.status !== "usable" || spot.quote.last === null) { selection.push({ underlying, status: "NO_INDEX_QUOTE", detail: spot.status === "unusable" ? spot.reason : "no_last_price", expiries: [], contracts: 0 }); continue; }
      const expiries = catalog.listedExpiries(underlying, "option").filter((e) => e >= today).slice(0, r.optionExpiries);
      if (expiries.length === 0) { selection.push({ underlying, status: "NO_EXPIRY_LISTED", detail: null, expiries: [], contracts: 0 }); continue; }
      const futureExpiry = catalog.listedExpiries(underlying, "future").filter((e) => e >= today)[0], future = futureExpiry ? catalog.lookup({ underlying, kind: "future", expiry: futureExpiry }) : null;
      const options = expiries.flatMap((expiry) => windowOf(catalog, underlying, expiry, spot.quote.last as number, r.quoteStrikesEachSide));
      wanted.push(index, ...(future ? [future] : []), ...options);
      for (const expiry of expiries) chains.push({ underlying, expiry });
      selection.push({ underlying, status: "OK", detail: null, expiries, contracts: options.length });
    }

    let source = first, requests = 2;
    if (wanted.length > 0) {
      if (wanted.length > MAX_FULL_QUOTES) throw new KiteError("INVALID_REQUEST");
      stage = "OPTION_QUOTES";
      source = await sourceOver(wanted); requests = 3; // the indices are read again here, so an option and its index come from the same response
    }
    const built = buildSnapshotDocuments({
      catalog, source, generationId: `owner-options-${referenceAsOf}`, now: r.now(), referenceAsOf, quoteInstruments: wanted, chains,
      strikesEachSide: r.wiring.chainStrikesEachSide, candleKeys: [], candles: new Map(), underlyingToleranceMs: r.wiring.underlyingWindowMs,
    });
    const documents: OptionSnapshot["documents"] = {};
    for (const k of OPTION_SNAPSHOT_KINDS) { const d = built.documents[k]; if (d) documents[k] = d; }
    return { ok: true, value: { documents, kinds: built.report.kinds.filter((k) => (OPTION_SNAPSHOT_KINDS as readonly string[]).includes(k.kind)), selection, referenceAsOf, instruments: { inScope: catalog.stats.inScope, rejected: catalog.stats.rejected.length }, requests } };
  } catch (error) { return { ok: false, stage, error }; }
}
