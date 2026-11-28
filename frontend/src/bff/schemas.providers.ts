/** Stage 10: STRICT relay schema for GET /data-providers. Undeclared fields are stripped; a declared field that breaks the contract refuses the whole response. Labels are the four allowed words only. */
import { z } from "zod";
import { OptionsAnalyticsRelay } from "./schemas.feedAnalytics";

const txt = (n = 300) => z.string().max(n), ts = z.string().max(40);
const Label = z.enum(["LIVE", "DELAYED", "FIXTURE", "UNAVAILABLE"]);
const Feed = z.object({ kind: txt(40), file: txt(60), status: z.enum(["OK", "STALE", "EXPIRED", "MALFORMED", "UNSAFE", "MISSING"]), code: txt(80), asOf: ts.nullable(), ageSeconds: z.number().int().nonnegative().nullable(), source: txt(60).nullable(), entries: z.number().int().nonnegative().nullable(), label: Label });
const Runtime = z.object({ state: txt(40), updatedAt: ts, ageSeconds: z.number().int().nonnegative(), missing: z.array(txt(240)).max(10), lastSuccessAt: ts.nullable(), lastErrorCode: txt(60).nullable(), lastErrorAt: ts.nullable(), consecutiveFailures: z.number().int().nonnegative(),
  rateLimit: z.object({ lastSeenAt: ts.nullable(), count: z.number().int().nonnegative() }), instrumentMaster: z.object({ loadedAt: ts.nullable(), instruments: z.number().int().nonnegative().nullable(), indices: z.number().int().nonnegative().nullable() }),
  ticker: z.object({ state: txt(40).nullable(), ticksAccepted: z.number().int().nonnegative().nullable() }), generation: z.object({ lastPublished: txt(60).nullable(), lastPublishedAt: ts.nullable(), kinds: z.array(txt(40)).max(20), lastNotPublishedReason: txt(60).nullable() }) });
/** `price` is text exactly as the provider's snapshot published it: it is displayed, never parsed or computed on. */
const Quote = z.object({ key: txt(40), price: z.string().regex(/^-?\d{1,12}(\.\d{1,8})?$/), exchangeTimestamp: ts, ingestedAt: ts, ageSeconds: z.number().int().nonnegative(), source: txt(60).nullable(), label: Label });
const QuoteFields = z.object({ available: z.array(txt(30)).max(12), unavailable: z.array(txt(30)).max(12), instruments: z.number().int().nonnegative() });
export const ProviderStatusRow = z.object({
  id: txt(40), name: txt(120), domain: z.enum(["PRICES", "INSTRUMENTS", "OPTIONS", "TELEGRAM", "NEWS", "SENTIMENT", "CALENDAR", "MACRO", "REFERENCE"]), origin: z.enum(["PROVIDER_API", "OWNER_FILE", "INTERNAL"]),
  docUrl: z.string().url().max(200).nullable(), rateLimit: txt(240), fields: z.array(txt(200)).max(20), limitations: z.array(txt(300)).max(20),
  evidence: z.enum(["NOT_VERIFIED", "CODE_AND_TESTS_ONLY", "REAL_RESPONSE_SEEN", "REAL_DATA_VERIFIED"]), evidenceNote: txt(400),
  credentials: z.array(z.object({ env: txt(60), state: z.enum(["set", "unset"]) })).max(10), configuration: z.enum(["CONFIGURED", "CREDENTIALS_MISSING", "NOT_REQUIRED", "OWNER_FILE"]),
  connection: z.enum(["CONNECTED", "PARTIAL", "STALE", "INVALID", "NEVER_CONNECTED", "NOT_CONFIGURED"]), label: Label,
  lastSourceTimestamp: ts.nullable(), dataAgeSeconds: z.number().int().nonnegative().nullable(), lastIngestedAt: ts.nullable(),
  lastPass: z.object({ at: ts, outcome: txt(20), reason: txt(60).nullable() }).nullable(), consecutiveFailures: z.number().int().nonnegative().nullable(), feeds: z.array(Feed).max(10), notes: z.array(txt(300)).max(10),
  runtime: Runtime.nullable().default(null), latestQuote: Quote.nullable().default(null), quoteFields: QuoteFields.nullable().default(null),
});
export const DataProvidersRelay = z.object({ generatedAt: ts, providers: z.array(ProviderStatusRow).max(50), counts: z.object({ LIVE: z.number().int(), DELAYED: z.number().int(), FIXTURE: z.number().int(), UNAVAILABLE: z.number().int() }), grantsApproval: z.literal(false) });
/** G-16: the causal regime of each series in the market feed's own snapshot, with the evidence and the snapshot's last price and age (numbers exactly as computed by the server). */
const nn = z.number().finite().nullable();
export const MarketRegimeRelay = z.object({ status: z.enum(["OK", "NO_SNAPSHOT", "UNREADABLE"]), version: txt(40), source: txt(80).nullable(), asOf: ts.nullable(),
  instruments: z.array(z.object({ instrument: txt(60), intervalSeconds: z.number().int().positive(), bars: z.number().int().nonnegative(), lastBarAt: ts.nullable(), regime: z.enum(["STRONG_UPTREND", "STRONG_DOWNTREND", "SIDEWAYS", "HIGH_VOLATILITY", "LOW_VOLATILITY", "UNCERTAIN", "INSUFFICIENT_DATA"]),
    evidence: z.object({ trendAtr: nn, slopeAtr: nn, volPercentile: nn }), lastPrice: z.object({ price: z.number().finite().positive(), asOf: ts, ageSeconds: z.number().int().nonnegative() }).nullable() })).max(50) });
export type MarketRegimeT = z.infer<typeof MarketRegimeRelay>;
/** Phase 2: the IV term structure of the feed's option-chain snapshot. Days are from the snapshot's own time; a missing IV is a reason, never a number. */
const tsIso = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/);
export const TermStructureRelay = z.object({
  status: z.enum(["OK", "NO_SNAPSHOT", "UNREADABLE"]), version: z.string().max(40), source: z.string().max(80).nullable(), asOf: tsIso.nullable(), ageSeconds: z.number().int().nonnegative().nullable(), ivModel: z.literal("PROVIDER_IV_ONLY"),
  underlyings: z.array(z.object({ underlying: z.string().regex(/^[A-Z]{2,6}:[A-Z0-9&._-]{1,30}$/), underlyingPrice: z.number().nullable(), shape: z.enum(["CONTANGO", "BACKWARDATION", "FLAT", "HUMPED"]).nullable(), frontMinusBackPoints: z.number().nullable(), slopesPer30Days: z.array(z.number()).max(20),
    notes: z.array(z.string().max(40)).max(10), expiries: z.array(z.object({ expiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), days: z.number().nullable(), rows: z.number().int().nonnegative(), rowsWithIv: z.number().int().nonnegative(), atmIv: z.number().nullable(), usable: z.boolean(), reason: z.enum(["EXPIRED_AT_SNAPSHOT", "NO_IMPLIED_VOLATILITY", "NO_ATM_IV"]).nullable() })).max(20) })).max(20),
});
export type TermStructureT = z.infer<typeof TermStructureRelay>;
/** Phase 3: one expiry of the feed's option chain. Every number is the server's; null means not reported. */
const nnum = z.number().nullable(), wall = z.object({ strike: z.number(), openInterest: z.number(), sharePct: z.number() }).nullable();
const ChainSide = z.object({ openInterest: nnum, volume: nnum, iv: nnum, oiSharePct: nnum }).nullable();
export const OptionChainRelay = z.object({
  status: z.enum(["OK", "NO_SNAPSHOT", "UNREADABLE", "NOT_FOUND"]), source: z.string().max(80).nullable(), asOf: tsIso.nullable(), ageSeconds: z.number().int().nonnegative().nullable(),
  available: z.array(z.string().regex(/^[A-Z]{2,6}:[A-Z0-9&._-]{1,30}:\d{4}-\d{2}-\d{2}$/)).max(200), key: z.string().max(60).nullable(), underlyingPrice: nnum,
  analytics: z.object({ coverage: z.object({ rows: z.number(), strikes: z.number(), withOpenInterest: z.number(), withVolume: z.number(), withIv: z.number() }), totalCallOpenInterest: nnum, totalPutOpenInterest: nnum,
    putCallRatioOpenInterest: nnum, putCallRatioVolume: nnum, maxPain: z.object({ strike: z.number(), payout: z.number(), distancePct: nnum }).nullable(), callWall: wall, putWall: wall, atmStrike: nnum, atmIv: nnum,
    skew: z.object({ putStrike: z.number(), callStrike: z.number(), putIv: z.number(), callIv: z.number(), points: z.number() }).nullable(), expectedMovePct: nnum, notes: z.array(z.string().max(60)).max(20) }).nullable(),
  rows: z.array(z.object({ strike: z.number(), ce: ChainSide, pe: ChainSide })).max(400),
});
export type OptionChainT = z.infer<typeof OptionChainRelay>;
export const PROVIDER_RELAY_SCHEMAS = { "dataProviders.status": DataProvidersRelay, "quant.marketRegime": MarketRegimeRelay, "quant.optionsAnalytics": OptionsAnalyticsRelay, "quant.termStructure": TermStructureRelay, "quant.optionChain": OptionChainRelay } as const;
