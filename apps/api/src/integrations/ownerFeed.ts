import { createHash } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { LAST_PRICE_FORMAT, ohlcProblem, parseLastPriceFile, parseOhlcFile, type OhlcSeries } from "@twins/agents";
import { mayUseMarketData, type MarketFeedScope } from "@twins/shared";

/**
 * The OWNER FEED (`owner-feed-v1`; owner decision D3 "staged, mine first", stage 2). Turns price bars read from the feed owner's OWN broker connection into the two snapshot documents the research
 * engines already read (`twins-ohlc-v1`, `twins-last-price-v1`), so the scanner, the price agents and paper execution run on that person's data.
 *
 * THIS MODULE CONTACTS NOTHING. It is handed a `source` (the authenticated connection, or a test double) and a `write` function. What it guarantees:
 *   - ONLY UNDER THE GATE. It refuses unless a feed owner is configured (OWNER_ONLY) and the caller IS that owner. Without the gate, snapshots built from one account's data would be shown to everyone.
 *   - NOTHING REPAIRED. A series the engines' own validator rejects (unsorted or duplicate times, a high below a low, a non-positive price) is dropped whole and reported; a provider error is
 *     reported by class only (its message is never kept); no bar is interpolated, resampled or carried forward.
 *   - NO STALE PASS-OFF. A series whose newest completed bar is older than `maxBarAgeSeconds` is not written. If nothing usable was read, NO file is written at all: the previous snapshot stays
 *     and ages out by its own `as_of`, which the engines already treat as stale.
 *   - WHAT THE ENGINES WILL ACCEPT. Each document is parsed with the engines' own parser before it is written.
 *   - TRANSIENT. Each refresh REPLACES the snapshot; no history of bars is accumulated here (a broker's data is licensed for the account holder's own use, not for building a database).
 */
export const OWNER_FEED_VERSION = "owner-feed-v1";
export const OHLC_SNAPSHOT_FORMAT = "twins-ohlc-v1";
export interface FeedBar { /** Bar open time, ISO-8601 with an offset. */ t: string; o: number; h: number; l: number; c: number; v: number | null }
/** The feed owner's authenticated market-data connection, reduced to what the feed needs. A real one is built from the owner's hub connection; this module never constructs one. */
export interface OwnerFeedSource { readonly provider: string; bars(q: { instrument: string; intervalSeconds: number; from: Date; to: Date }): Promise<FeedBar[]> }
export type SnapshotName = "ohlc" | "last-price";
export interface OwnerFeedRequest {
  scope: MarketFeedScope; userId: string; source: OwnerFeedSource | null;
  /** Instruments as the engines key them: `EXCHANGE:SYMBOL`, for example `NSE:NIFTY`. */
  instruments: readonly string[];
  intervalSeconds: number; lookbackBars: number; maxBarAgeSeconds: number; now: Date;
  write: (name: SnapshotName, json: string) => Promise<void>;
}
export type InstrumentStatus = "OK" | "NO_DATA" | "MALFORMED" | "STALE" | "PROVIDER_ERROR" | "BAD_INSTRUMENT";
export interface InstrumentReport { instrument: string; status: InstrumentStatus; bars: number; lastBarAt: string | null; detail: string | null }
export type OwnerFeedResult =
  | { status: "REFUSED"; reason: "NO_FEED_OWNER" | "NOT_THE_FEED_OWNER" | "NO_SOURCE" | "BAD_REQUEST"; version: typeof OWNER_FEED_VERSION }
  | { status: "WRITTEN" | "NOTHING_USABLE"; version: typeof OWNER_FEED_VERSION; provider: string; asOf: string; written: SnapshotName[]; instruments: InstrumentReport[]; /** SHA-256 of each document exactly as written (absent when nothing was written): what a later scan or audit can be tied to. */ snapshots?: Partial<Record<SnapshotName, string>> };

const KEY = /^[A-Z0-9]{2,20}:[A-Z0-9&._-]{1,30}$/;
const refused = (reason: Extract<OwnerFeedResult, { status: "REFUSED" }>["reason"]): OwnerFeedResult => ({ status: "REFUSED", reason, version: OWNER_FEED_VERSION });

export async function refreshOwnerFeed(r: OwnerFeedRequest): Promise<OwnerFeedResult> {
  if (r.scope.mode !== "OWNER_ONLY") return refused("NO_FEED_OWNER");
  if (!mayUseMarketData(r.scope, r.userId)) return refused("NOT_THE_FEED_OWNER");
  if (!r.source) return refused("NO_SOURCE");
  if (!Number.isInteger(r.intervalSeconds) || r.intervalSeconds < 60 || !Number.isInteger(r.lookbackBars) || r.lookbackBars < 2 || r.lookbackBars > 5000 || !(r.maxBarAgeSeconds > 0) || r.instruments.length === 0 || r.instruments.length > 200) return refused("BAD_REQUEST");
  const nowMs = r.now.getTime(), from = new Date(nowMs - r.intervalSeconds * 1000 * r.lookbackBars), reports: InstrumentReport[] = [];
  const series: Record<string, { interval_seconds: number; bars: FeedBar[] }> = {}, prices: Record<string, { price: number; as_of: string }> = {};
  for (const instrument of [...new Set(r.instruments)]) {
    const rep = (status: InstrumentStatus, bars = 0, lastBarAt: string | null = null, detail: string | null = null): void => { reports.push({ instrument, status, bars, lastBarAt, detail }); };
    if (!KEY.test(instrument)) { rep("BAD_INSTRUMENT"); continue; }
    let raw: FeedBar[];
    try { raw = await r.source.bars({ instrument, intervalSeconds: r.intervalSeconds, from, to: r.now }); } catch { rep("PROVIDER_ERROR"); continue; } // the provider's own message is never kept
    if (!Array.isArray(raw) || raw.length === 0) { rep("NO_DATA"); continue; }
    const bars = raw.map((b) => ({ t: b?.t, o: b?.o, h: b?.h, l: b?.l, c: b?.c, v: b?.v ?? null })) as FeedBar[];
    const candidate: OhlcSeries = { symbol: instrument.split(":")[1] as string, intervalSeconds: r.intervalSeconds, bars: bars.map((b) => ({ t: b.t, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v })) };
    const problem = ohlcProblem(candidate);
    if (problem !== null) { rep("MALFORMED", bars.length, null, problem); continue; }
    const last = bars[bars.length - 1] as FeedBar, lastOpen = Date.parse(last.t), lastEnd = lastOpen + r.intervalSeconds * 1000;
    if (lastOpen > nowMs + 5000) { rep("MALFORMED", bars.length, new Date(lastOpen).toISOString(), "bar dated in the future"); continue; }
    // a bar is complete at its end: the age that matters is counted from there
    if ((nowMs - lastEnd) / 1000 > r.maxBarAgeSeconds) { rep("STALE", bars.length, new Date(lastOpen).toISOString(), `newest bar ended ${Math.round((nowMs - lastEnd) / 1000)} seconds ago`); continue; }
    series[instrument] = { interval_seconds: r.intervalSeconds, bars };
    prices[instrument] = { price: last.c, as_of: new Date(Math.min(lastEnd, nowMs)).toISOString() };
    rep("OK", bars.length, new Date(lastOpen).toISOString());
  }
  const asOf = r.now.toISOString(), base = { version: OWNER_FEED_VERSION, provider: r.source.provider, asOf, instruments: reports } as const;
  if (Object.keys(series).length === 0) return { status: "NOTHING_USABLE", ...base, written: [] };
  const source = `${r.source.provider}-owner-feed`;
  const ohlc = { format: OHLC_SNAPSHOT_FORMAT, source, as_of: asOf, series }, lastPrice = { format: LAST_PRICE_FORMAT, source, as_of: asOf, prices };
  parseOhlcFile(ohlc); parseLastPriceFile(lastPrice); // the engines' own parsers: if they would refuse a document, it is not written (this throws, and nothing was written yet)
  const ohlcText = JSON.stringify(ohlc), priceText = JSON.stringify(lastPrice), sha = (t: string): string => createHash("sha256").update(t).digest("hex");
  await r.write("ohlc", ohlcText); await r.write("last-price", priceText);
  return { status: "WRITTEN", ...base, written: ["ohlc", "last-price"], snapshots: { ohlc: sha(ohlcText), "last-price": sha(priceText) } };
}

export const SNAPSHOT_FILES: Readonly<Record<SnapshotName, string>> = { ohlc: "owner-feed.ohlc.json", "last-price": "owner-feed.last-price.json" };
/** Writes each snapshot to a temporary file in `dir` and renames it into place, so a reader never sees a half-written document. Files are readable by the service account only. */
export function atomicSnapshotWriter(dir: string): OwnerFeedRequest["write"] { return (name, json) => writeAtomically(dir, SNAPSHOT_FILES[name], json); }
/** One file, written whole or not at all: a temporary file in the same directory, then a rename. `file` is a fixed name chosen by the caller, never a path from a request. */
export async function writeAtomically(dir: string, file: string, json: string): Promise<void> {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.json$/.test(file)) throw new Error("refused file name");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const target = join(dir, file), tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, json, { mode: 0o600 }); await rename(tmp, target);
}
