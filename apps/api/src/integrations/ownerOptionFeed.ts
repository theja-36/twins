import { createHash } from "node:crypto";
import { SNAPSHOT_SPECS } from "@twins/agents";
import { mayUseMarketData, type MarketFeedScope } from "@twins/shared";
import { OPTION_DOCUMENT_KINDS, type ErrorCode, type OptionDataQuery, type OptionDataResult, type OptionDocumentKind, type OptionKindReport, type OptionUnderlyingReport } from "./contract.js";
import { writeAtomically } from "./ownerFeed.js";

/**
 * THE OWNER FEED'S OPTION DATA (`owner-option-feed-v1`; master roadmap WS-11; owner decision D15 "yes, as a separate button", 19 November 2026). Turns ONE read of the feed owner's OWN
 * broker connection into the four snapshot documents the research agents already read: the instrument reference, instrument quotes, option quotes and the option chain (with open interest).
 * It is a different action from the price-bar refresh (`ownerFeed.ts`): a different button, a different route, different files. Neither runs the other.
 *
 * THIS MODULE CONTACTS NOTHING. It is handed a `source` (the authenticated connection, or a test double) and a `write` function. What it guarantees, whatever the source returns:
 *   - ONLY UNDER THE GATE. Refused unless a feed owner is configured and the caller IS that owner; checked before the source is touched.
 *   - ONE READ. `source.read` is called once. A provider failure is reported by class and stage only; nothing is written and the previous snapshots stay (they age out by their own time).
 *   - WHAT THE ENGINES WILL ACCEPT. Every document is parsed again here with the engines' own strict parser; one that fails is not written and is reported.
 *   - NO STALE PASS-OFF. A quote, option-quote or chain document whose own time is older than the quote age limit, or ahead of the clock, is not written, whatever the source claims.
 *   - NOTHING DERIVED, NOTHING KEPT. No implied volatility or greek is computed here; each refresh REPLACES the files, and no history of quotes is accumulated.
 */
export const OWNER_OPTION_FEED_VERSION = "owner-option-feed-v1";
export const OPTION_SNAPSHOT_FILES: Readonly<Record<OptionDocumentKind, string>> = { "instrument-reference": "owner-feed.instrument-reference.json", quotes: "owner-feed.quotes.json", "option-quotes": "owner-feed.option-quotes.json", "option-chain": "owner-feed.option-chain.json" };
/** The feed owner's authenticated connection, reduced to the one read this feed makes. A real one is built from the owner's hub connection; this module never constructs one. */
export interface OwnerOptionSource { readonly provider: string; read(q: OptionDataQuery): Promise<OptionDataResult> }
export interface OwnerOptionFeedRequest { scope: MarketFeedScope; userId: string; source: OwnerOptionSource | null; query: OptionDataQuery; now: Date; write: (kind: OptionDocumentKind, json: string) => Promise<void> }
export type OwnerOptionFeedResult =
  | { status: "REFUSED"; reason: "NO_FEED_OWNER" | "NOT_THE_FEED_OWNER" | "NO_SOURCE" | "BAD_REQUEST"; version: typeof OWNER_OPTION_FEED_VERSION }
  | { status: "PROVIDER_ERROR"; version: typeof OWNER_OPTION_FEED_VERSION; provider: string; asOf: string; stage: Extract<OptionDataResult, { ok: false }>["stage"]; errorCode: ErrorCode; written: [] }
  | { status: "WRITTEN" | "NOTHING_USABLE"; version: typeof OWNER_OPTION_FEED_VERSION; provider: string; asOf: string; requests: number; referenceAsOf: string; instruments: { inScope: number; rejected: number };
      underlyings: OptionUnderlyingReport[]; kinds: OptionKindReport[]; written: OptionDocumentKind[]; /** SHA-256 of each document exactly as written: what a later research package or audit can be tied to. */ snapshots: Partial<Record<OptionDocumentKind, string>> };

const UNDERLYING = /^[A-Z0-9&._-]{1,30}$/, QUOTE_KINDS: readonly OptionDocumentKind[] = ["quotes", "option-quotes", "option-chain"];
const refused = (reason: Extract<OwnerOptionFeedResult, { status: "REFUSED" }>["reason"]): OwnerOptionFeedResult => ({ status: "REFUSED", reason, version: OWNER_OPTION_FEED_VERSION });
const intIn = (v: unknown, min: number, max: number): boolean => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const queryOk = (q: OptionDataQuery): boolean => Array.isArray(q.underlyings) && q.underlyings.length >= 1 && q.underlyings.length <= 3 && new Set(q.underlyings).size === q.underlyings.length && q.underlyings.every((u) => typeof u === "string" && UNDERLYING.test(u))
  && intIn(q.optionExpiries, 1, 2) && intIn(q.chainStrikesEachSide, 1, 50) && intIn(q.quoteStrikesEachSide, q.chainStrikesEachSide, 50) && q.underlyingWindowMs > 0 && q.maxQuoteAgeMs > 0 && q.futureToleranceMs >= 0;

export async function refreshOwnerOptionFeed(r: OwnerOptionFeedRequest): Promise<OwnerOptionFeedResult> {
  if (r.scope.mode !== "OWNER_ONLY") return refused("NO_FEED_OWNER");
  if (!mayUseMarketData(r.scope, r.userId)) return refused("NOT_THE_FEED_OWNER");
  if (!r.source) return refused("NO_SOURCE");
  if (!queryOk(r.query)) return refused("BAD_REQUEST");
  const asOf = r.now.toISOString(), nowMs = r.now.getTime(), base = { version: OWNER_OPTION_FEED_VERSION, provider: r.source.provider, asOf } as const;
  let got: OptionDataResult;
  try { got = await r.source.read(r.query); } catch { return { status: "PROVIDER_ERROR", ...base, stage: "REQUEST", errorCode: "NETWORK", written: [] }; } // a source that throws is reported by class only; its message is never kept
  if (!got.ok) return { status: "PROVIDER_ERROR", ...base, stage: got.stage, errorCode: got.errorCode, written: [] };

  const texts: Array<{ kind: OptionDocumentKind; json: string }> = [], kinds: OptionKindReport[] = [];
  for (const kind of OPTION_DOCUMENT_KINDS) {
    const reported = got.kinds.find((k) => k.kind === kind), doc = got.documents[kind];
    const row: OptionKindReport = reported ? { kind, status: reported.status, requested: reported.requested, included: reported.included, asOf: reported.asOf, missing: reported.missing.slice(0, 8).map((m) => ({ reason: String(m.reason).slice(0, 60), count: m.count })) } : { kind, status: "not_requested", requested: 0, included: 0, asOf: null, missing: [] };
    const omit = (reason: string): void => { kinds.push({ ...row, status: "omitted", included: 0, asOf: null, missing: [{ reason, count: 1 }, ...row.missing].slice(0, 8) }); };
    if (!doc) { kinds.push(row.status === "included" ? { ...row, status: "omitted", included: 0, asOf: null } : row); continue; } // "included" without a document is not included
    const spec = SNAPSHOT_SPECS.find((s) => s.kind === kind);
    try { if (!spec) throw new Error("no parser"); spec.parse(doc); } catch { omit("INVALID_DOCUMENT"); continue; } // the engines' own parser: a document they would refuse is never written
    const at = Date.parse(String(doc["as_of"]));
    if (!Number.isFinite(at)) { omit("NO_DOCUMENT_TIME"); continue; }
    if (at > nowMs + r.query.futureToleranceMs) { omit("DOCUMENT_TIME_IN_FUTURE"); continue; }
    if (QUOTE_KINDS.includes(kind) && nowMs - at > r.query.maxQuoteAgeMs) { omit("STALE_DOCUMENT"); continue; }
    texts.push({ kind, json: JSON.stringify(doc) });
    kinds.push({ ...row, status: "included", asOf: new Date(at).toISOString() });
  }
  const report = { ...base, requests: got.requests, referenceAsOf: got.referenceAsOf, instruments: got.instruments, underlyings: got.underlyings.slice(0, 3).map((u) => ({ underlying: String(u.underlying).slice(0, 30), status: u.status, detail: u.detail === null ? null : String(u.detail).slice(0, 60), expiries: u.expiries.slice(0, 2), contracts: u.contracts })), kinds } as const;
  if (texts.length === 0) return { status: "NOTHING_USABLE", ...report, written: [], snapshots: {} };
  const snapshots: Partial<Record<OptionDocumentKind, string>> = {};
  for (const t of texts) { await r.write(t.kind, t.json); snapshots[t.kind] = createHash("sha256").update(t.json).digest("hex"); }
  return { status: "WRITTEN", ...report, written: texts.map((t) => t.kind), snapshots };
}

/** Writes each option snapshot to a temporary file in `dir` and renames it into place (the same rule as the price-bar feed), readable by the service account only. */
export const atomicOptionSnapshotWriter = (dir: string): OwnerOptionFeedRequest["write"] => (kind, json) => writeAtomically(dir, OPTION_SNAPSHOT_FILES[kind], json);
