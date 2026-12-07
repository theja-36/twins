/**
 * Phase 6 (plan steps 7 and 8): STRICT relay schemas for the calculated options analytics (GET /quant/options-analytics) and the feed freshness, quality and lineage report (GET /admin/data-quality).
 * The real API output is parsed by these in tests/integration/api-contracts/feedAnalyticsShapes.test.ts. Undeclared fields are stripped.
 * Every derived value keeps `calculated: true`, its availability and its reason, so the screen can never show a calculated value as provider data or a missing one as a number.
 */
import { z } from "zod";

const txt = (n = 300) => z.string().max(n), ts = z.string().max(40), n = z.number().finite();
const Availability = z.enum(["AVAILABLE", "PARTIAL", "UNAVAILABLE"]);
const derived = <T extends z.ZodTypeAny>(value: T) => z.object({ availability: Availability, value: value.nullable(), method: txt(60), version: z.literal("options-analytics-v1"), calculated: z.literal(true), reason: txt(300).nullable(), inputs: z.record(z.string().max(40), z.union([n, txt(80), z.null()])) });
export const Freshness = z.object({
  kind: z.enum(["OPTION_QUOTES", "OPTION_CHAIN", "PRICE_BARS_15M", "LAST_PRICE", "INSTRUMENT_REFERENCE", "TELEGRAM_CAPTURE", "NEWS_FEED"]), state: z.enum(["FRESH", "STALE", "UNKNOWN", "INVALID"]),
  ageSeconds: z.number().int().nullable(), thresholdSeconds: z.number().int().nonnegative(), session: z.enum(["OPEN", "CLOSED"]), lastSessionClose: ts.nullable(), reason: txt(200), rule: txt(120), calendarConfigured: z.boolean(), version: z.literal("freshness-policy-v1"),
});
export const Lineage = z.object({ file: txt(80), present: z.boolean(), readable: z.boolean(), provider: txt(60).nullable(), format: txt(60).nullable(), asOf: ts.nullable(), bytes: z.number().int().nonnegative().nullable(), sha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(), modifiedAt: ts.nullable() });
const Grades = z.object({ A: z.number().int().nonnegative(), B: z.number().int().nonnegative(), C: z.number().int().nonnegative(), D: z.number().int().nonnegative() });
export const OptionsAnalyticsRelay = z.object({
  version: z.literal("options-analytics-v1"), status: z.enum(["OK", "NO_FEED"]), asOf: ts, riskFreeRate: z.null(), riskFreeRateReason: txt(120),
  /** step 17: the stored option-snapshot history the analytics used (null when the API has none to read) */
  history: z.object({ snapshots: z.number().int().nonnegative(), first: ts.nullable(), last: ts.nullable(), previousAt: ts.nullable() }).nullable(),
  lineage: z.array(Lineage).max(10), freshness: z.object({ bars: Freshness.nullable(), quotes: Freshness.nullable() }),
  underlyings: z.array(z.object({ underlying: txt(40), intervalSeconds: n.nullable(), bars: z.number().int().nonnegative(), hvCloseToClose: derived(n), hvParkinson: derived(n), volatilityRatio: derived(n) })).max(50),
  chains: z.array(z.object({
    key: txt(60), contracts: z.number().int().nonnegative(),
    liquidity: derived(z.object({ contracts: z.number().int().nonnegative(), twoSided: z.number().int().nonnegative(), medianSpreadPct: n, byGrade: Grades, untraded: z.number().int().nonnegative() })),
    oiBuildup: z.object({ classified: z.number().int().nonnegative(), reason: txt(200).nullable() }),
    ivRank: derived(z.object({ rank: n, percentile: n, observations: z.number().int().nonnegative(), low: n, high: n, ivSource: txt(20) })),
    greeks: z.object({ availability: z.enum(["AVAILABLE", "UNAVAILABLE"]), providerGreeks: z.number().int().nonnegative(), reason: txt(200).nullable() }),
  })).max(50),
  methods: z.array(txt(400)).max(10),
});
/**
 * Step 45 (GR-01): the provider reconciliation over STORED observations (provider-reconciliation-v1, packages/dataquality). Each pair carries BOTH sides (provider, where TWINS holds the value, the
 * data's own time, its freshness): neither is the truth. NOT_AVAILABLE (one provider, nothing stored, unreadable) is never a pass.
 */
const price = txt(40).nullable(), PriceFieldName = z.enum(["last", "open", "high", "low", "close"]);
const ReconciliationSide = z.object({
  provider: txt(60), instrument: txt(60), provenance: z.object({ class: z.enum(["LIVE", "DELAYED", "HISTORICAL", "FIXTURE", "SIMULATED", "UNSTATED"]), store: txt(60), ref: txt(120).nullable() }),
  dataTime: ts.nullable(), receivedAt: ts.nullable(), values: z.object({ last: price, open: price, high: price, low: price, close: price }), freshness: Freshness.nullable(),
});
export const StoredReconciliation = z.object({
  policy: z.literal("provider-reconciliation-v1"), freshnessPolicy: z.literal("freshness-policy-v1"), asOf: ts, state: z.enum(["NOT_AVAILABLE", "MATCH", "DIVERGENT", "NOT_COMPARABLE"]), reason: txt(300),
  store: txt(60), lookbackHours: n, providers: z.array(txt(60)).max(20), toleranceBps: n, toleranceTicks: n,
  counts: z.object({ pairs: z.number().int().nonnegative(), match: z.number().int().nonnegative(), divergent: z.number().int().nonnegative(), notComparable: z.number().int().nonnegative() }),
  pairs: z.array(z.object({
    verdict: z.enum(["MATCH", "DIVERGENT", "NOT_COMPARABLE"]), reasons: z.array(txt(80)).max(40), instrument: txt(60).nullable(), kind: z.enum(["LAST_PRICE", "OPTION_QUOTE", "BAR"]).nullable(), intervalSeconds: n.nullable(),
    toleranceBps: n, toleranceTicks: n, tickSize: txt(40).nullable(), maxSkewSeconds: n.nullable(), skewSeconds: n.nullable(),
    fields: z.array(z.object({ field: PriceFieldName, a: txt(40), b: txt(40), differenceAbs: txt(40), differenceBps: txt(40).nullable(), exceedsBps: z.boolean(), exceedsTicks: z.boolean().nullable(), beyondTolerance: z.boolean() })).max(5),
    a: ReconciliationSide.nullable(), b: ReconciliationSide.nullable(), evaluatedAt: ts,
  })).max(50),
});
export const AdminDataQualityRelay = z.object({
  version: z.literal("feed-quality-v1"), freshnessPolicy: z.literal("freshness-policy-v1"), asOf: ts, feedConfigured: z.boolean(),
  files: z.array(z.object({
    file: txt(80), kind: Freshness.shape.kind, lineage: Lineage, freshness: Freshness.nullable(),
    checks: z.array(z.object({ id: txt(80), checked: z.number().int().nonnegative(), failed: z.number().int().nonnegative(), detail: txt(200) })).max(500),
    score: n.nullable(), state: z.enum(["GOOD", "FLAGGED", "BAD", "MISSING", "UNREADABLE"]),
  })).max(20),
  reconciliation: z.object({ state: z.literal("SINGLE_SOURCE"), status: z.literal("BLOCKED_EXTERNAL_DEPENDENCY"), providers: z.array(txt(60)).max(20), reason: txt(300), /** step 45: absent or null on an API without the stored-observation reader */ stored: StoredReconciliation.nullable().optional() }),
});
