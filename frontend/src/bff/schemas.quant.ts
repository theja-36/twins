/**
 * R5: STRICT relay schemas for the Quant Lab. Responses: only declared fields pass. Requests: the BFF rebuilds the upstream body from the parsed values; nothing here can name a user or an owner.
 * Free-form research values (a strategy definition, a statistics object, a run summary) pass as BOUNDED JSON: limited depth, key count, array length and string length. Nothing here is an order.
 */
import { z } from "zod";

const txt = (n = 300) => z.string().max(n), id = z.string().uuid(), ts = z.string().max(40), sha = z.string().regex(/^[0-9a-f]{64}$/);
const INSTRUMENT = /^[A-Z]{2,10}:[A-Z0-9 &_.-]{1,60}$/, DECIMAL = /^-?\d{1,14}(\.\d{1,8})?$/, POSITIVE = /^\d{1,14}(\.\d{1,8})?$/;
type J = string | number | boolean | null | J[] | { [k: string]: J };
const jsonAt = (depth: number): z.ZodType<J> => (depth <= 0 ? z.union([z.string().max(600), z.number(), z.boolean(), z.null()]) : z.lazy(() => z.union([z.string().max(600), z.number(), z.boolean(), z.null(), z.array(jsonAt(depth - 1)).max(200), z.record(z.string().max(80), jsonAt(depth - 1)).refine((o) => Object.keys(o).length <= 120, "too many keys")])));
const Json = jsonAt(5), JsonObject = z.record(z.string().max(80), Json).refine((o) => Object.keys(o).length <= 200, "too many keys");
const PROVENANCE = z.enum(["REAL", "DELAYED", "FIXTURE", "SIMULATED"]), INTERVAL = z.union([z.literal(60), z.literal(180), z.literal(300), z.literal(600), z.literal(900), z.literal(1800), z.literal(3600), z.literal(86400)]);
export const STATES = ["RESEARCH", "CANDIDATE", "VALIDATION_PENDING", "VALIDATED", "REJECTED", "APPROVED_FOR_PAPER", "SUSPENDED", "RETIRED"] as const;
export const CATEGORIES = ["TREND_FOLLOWING", "MOMENTUM", "MEAN_REVERSION", "BREAKOUT", "PULLBACK", "SUPPORT_RESISTANCE", "VOLATILITY_EXPANSION", "VOLATILITY_CONTRACTION", "OPENING_RANGE", "INTRADAY_STRUCTURE", "SWING", "OPTIONS_DIRECTIONAL", "OPTIONS_VOLATILITY", "PRICE_ACTION", "VOLUME", "OPEN_INTEREST", "REGIME_DEPENDENT", "EVENT_DRIVEN", "SIGNAL_REPLAY"] as const;

const ParamSpec = z.object({ min: z.number(), max: z.number(), default: z.number(), integer: z.boolean(), help: txt(200) });
export const QuantOverviewRelay = z.object({
  usage: z.object({ datasets: z.number().int(), bars: z.number().int(), strategies: z.number().int(), openRuns: z.number().int() }), limits: z.record(z.string().max(40), z.number()),
  families: z.array(z.object({ family: txt(41), category: txt(40), version: txt(60), description: txt(300), params: z.record(z.string().max(31), ParamSpec) })).max(60), categories: z.array(txt(40)).max(40), states: z.array(txt(30)).max(12),
  versions: z.record(z.string().max(20), txt(60)), validationThresholds: z.record(z.string().max(40), z.number()),
  setupEvidence: z.array(z.object({ setup: txt(40), family: txt(41), status: z.enum(["NOT_TESTED", "IN_RESEARCH", "VALIDATED", "APPROVED_FOR_PAPER", "REJECTED"]), strategies: z.array(z.object({ name: txt(80), state: z.enum(STATES), version: z.number().int(), latestVerdict: z.enum(["PASS", "FAIL", "INSUFFICIENT_EVIDENCE"]).nullable() })).max(50) })).max(20).default([]), tradingMode: z.literal("PAPER_RESEARCH_ONLY"),
});
const UNIVERSE = z.enum(["SINGLE_SERIES", "POINT_IN_TIME", "CURRENT_CONSTITUENTS", "UNSTATED"]);
const Dataset = z.object({ /** Phase 2 (0089) */ universeBasis: UNIVERSE.default("UNSTATED"), universeNote: z.string().max(400).nullable().default(null), universeAsOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null), id, visibility: z.enum(["PRIVATE", "PLATFORM"]), mine: z.boolean(), datasetKey: txt(61), version: txt(41), provider: txt(41), provenance: PROVENANCE, licenceNote: txt(400), retrievedAt: ts.nullable(), contentSha256: sha, barCount: z.number().int().nonnegative(), quality: z.enum(["OK", "WARNINGS"]), createdAt: ts,
  series: z.array(z.object({ instrument: z.string().regex(INSTRUMENT), intervalSeconds: z.number().int(), bars: z.number().int(), first: ts.nullable(), last: ts.nullable(), adjustment: z.enum(["RAW", "ADJUSTED_BY_SUPPLIER", "NOT_STATED"]), warnings: z.array(z.object({ code: txt(40), count: z.number().int(), sample: z.array(txt(40)).max(5) })).max(10),
    /** R5 continued: the instrument-master finding stored with the series at import */ master: z.object({ instrument: z.string().regex(INSTRUMENT), status: z.enum(["IN_MASTER", "PARTLY_COVERED", "NOT_IN_MASTER"]), lotSize: z.number().int().nullable(), tickSize: txt(20).nullable(), segment: txt(31).nullable(), detail: txt(300) }).optional() })).max(16) });
export { Dataset as QuantDatasetRelay, Strategy as QuantStrategyRelay, Fee as QuantFeeBody };
const Strategy = z.object({ id, name: txt(80), category: z.enum(CATEGORIES), hypothesis: txt(1000), state: z.enum(STATES), currentVersion: z.number().int().nonnegative(), createdAt: ts, updatedAt: ts });
/** Step 15: an enforced regime rule (`quant-regime-rule-v1`, labels of `quant-regime-v1`). */
const REGIME_RULE = z.object({ regimeVersion: z.literal("quant-regime-v1"), timeframeSeconds: INTERVAL, exclude: z.array(z.enum(["STRONG_UPTREND", "STRONG_DOWNTREND", "SIDEWAYS", "HIGH_VOLATILITY", "LOW_VOLATILITY", "UNCERTAIN"])).min(1).max(5) }).strict();
const Definition = z.object({ /** SIGNAL_REPLAY versions only */ signalSetId: id.optional(), signalSetSha256: sha.optional(), sourceLabel: txt(120).optional(), family: txt(41), ruleVersion: txt(60), category: txt(40), description: txt(300), parameters: z.record(z.string().max(31), z.number()), universe: z.array(z.string().regex(INSTRUMENT)).max(20), timeframeSeconds: z.array(z.number().int()).max(8), entry: txt(600), exits: txt(600), sizingAssumptions: txt(400), riskConstraints: txt(400), requiredData: z.array(txt(200)).max(10), invalidConditions: z.array(txt(200)).max(10), notes: txt(1000), regimeRule: REGIME_RULE.optional() });
const Version = z.object({ id, strategyId: id, version: z.number().int().positive(), family: txt(41), definition: Definition, definitionSha256: sha, createdAt: ts });
const Criterion = z.object({ id: txt(40), title: txt(200), mandatory: z.boolean(), pass: z.boolean().nullable(), observed: txt(300), required: txt(300) });
const Report = z.object({ id, strategyVersionId: id, strategyVersion: z.number().int().nullable(), runId: id, policyVersion: txt(60), verdict: z.enum(["PASS", "FAIL", "INSUFFICIENT_EVIDENCE"]), criteria: z.array(Criterion).max(40), createdAt: ts });
const Run = z.object({ id, configId: id, status: z.enum(["QUEUED", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"]), cancelRequested: z.boolean(), progress: z.number().int().min(0).max(100), attempts: z.number().int(), engineVersion: txt(60).nullable(), /** GR-10 (0092): the build that produced the result; absent or null before 0092 */ codeCommit: z.string().regex(/^[0-9a-f]{7,40}$/).nullable().optional(), errorCode: txt(60).nullable(), resultChecksum: sha.nullable(), summary: JsonObject, queuedAt: ts, startedAt: ts.nullable(), completedAt: ts.nullable() });
/** GR-10: the other completed runs of the same configuration and whether each produced the same result (checksum). */
const Rerun = z.object({ runId: id, codeCommit: z.string().regex(/^[0-9a-f]{7,40}$/).nullable(), engineVersion: txt(60).nullable(), resultChecksum: sha.nullable(), completedAt: ts.nullable(), sameResult: z.boolean().nullable() });
const Config = z.object({ id, strategyVersionId: id, datasetId: id, name: txt(80), spec: JsonObject, specSha256: sha, createdAt: ts });
const Trade = z.object({ seq: z.number().int().nonnegative(), segment: txt(41), instrument: z.string().regex(INSTRUMENT), side: z.enum(["BUY", "SELL"]), signalAt: ts, entryAt: ts, exitAt: ts, entryPrice: z.string().regex(DECIMAL), exitPrice: z.string().regex(DECIMAL), quantity: z.string().regex(DECIMAL), exitReason: txt(20), ambiguous: z.boolean(), grossPnl: z.string().regex(DECIMAL), totalCosts: z.string().regex(DECIMAL), netPnl: z.string().regex(DECIMAL), detail: JsonObject });
export const QUANT_RELAY_SCHEMAS = {
  "quant.overview": QuantOverviewRelay, "quant.datasets": z.object({ datasets: z.array(Dataset).max(200) }), "quant.dataset": z.object({ dataset: Dataset }),
  "quant.strategies": z.object({ strategies: z.array(Strategy).max(200) }),
  "quant.strategy": z.object({ strategy: Strategy, versions: z.array(Version).max(100), events: z.array(z.object({ at: ts, from: z.enum(STATES).nullable(), to: z.enum(STATES), reason: txt(400), actor: txt(80), validationReportId: id.nullable() })).max(100), reports: z.array(Report).max(50) }),
  "quant.configs": z.object({ configs: z.array(Config).max(200) }),
  "quant.runs": z.object({ runs: z.array(Run.extend({ configName: txt(80), strategyVersionId: id, datasetId: id })).max(200) }),
  "quant.run": z.object({ run: Run, config: Config, metrics: z.record(z.string().max(81), JsonObject).refine((o) => Object.keys(o).length <= 200, "too many scopes"), report: Report.nullable(), reruns: z.array(Rerun).max(10).optional() }),
  "quant.runTrades": z.object({ trades: z.array(Trade).max(200), nextAfter: z.number().int().nullable() }),
} as const;

const Bar = z.object({ t: z.string().max(35), o: z.string().regex(POSITIVE), h: z.string().regex(POSITIVE), l: z.string().regex(POSITIVE), c: z.string().regex(POSITIVE), v: z.string().regex(POSITIVE).nullable().optional(), oi: z.string().regex(POSITIVE).nullable().optional() }).strict();
export const QuantDatasetBody = z.object({ dataset: z.object({ format: z.literal("twins-quant-bars-v1"), datasetKey: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,60}$/), version: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,40}$/), provider: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,40}$/), provenance: PROVENANCE, licenceNote: z.string().min(1).max(400), retrievedAt: z.string().max(35).nullable().optional(), universe: z.object({ basis: UNIVERSE, note: z.string().min(1).max(400).nullable().optional(), asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() }).strict().optional(),
  series: z.array(z.object({ instrument: z.string().regex(INSTRUMENT), intervalSeconds: INTERVAL, adjustment: z.enum(["RAW", "ADJUSTED_BY_SUPPLIER"]).optional(), bars: z.array(Bar).min(1).max(100_000) }).strict()).min(1).max(16) }).strict() }).strict();
export const QuantStrategyBody = z.object({ name: z.string().trim().min(1).max(80), category: z.enum(CATEGORIES), hypothesis: z.string().min(10).max(1000) }).strict();
export const QuantVersionBody = z.object({ definition: z.object({ family: z.string().regex(/^[A-Z][A-Z0-9_]{1,40}$/), parameters: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,30}$/), z.number().finite()).refine((o) => Object.keys(o).length <= 12, "too many parameters"), universe: z.array(z.string().regex(INSTRUMENT)).min(1).max(20), timeframeSeconds: z.array(INTERVAL).min(1).max(8), sizingAssumptions: z.string().max(400).optional(), riskConstraints: z.string().max(400).optional(), invalidConditions: z.array(z.string().min(1).max(200)).max(10).optional(), notes: z.string().max(1000).optional(), regimeRule: REGIME_RULE.optional() }).strict() }).strict();
export const QuantTransitionBody = z.object({ to: z.enum(STATES), reason: z.string().min(5).max(400) }).strict();
const pct = z.string().regex(/^\d{1,4}(\.\d{1,8})?$/);
const Fee = z.object({ feeVersion: z.string().min(1).max(60), sourceKind: z.enum(["OFFICIAL", "OPERATOR_FILE", "FIXTURE"]), sourceRef: z.string().max(300).nullable(), effectiveFrom: z.string().max(35), effectiveTo: z.string().max(35).nullable(), segment: z.string().regex(/^[A-Z][A-Z0-9_]{1,30}$/),
  brokerage: z.union([z.object({ kind: z.literal("NONE") }).strict(), z.object({ kind: z.literal("FLAT"), perOrder: pct }).strict(), z.object({ kind: z.literal("PCT"), percent: pct, capPerOrder: pct.nullable() }).strict()]),
  exchangeChargePct: pct, sebiPct: pct, stampDutyBuyPct: pct, sttSellPct: pct, sttBuyPct: pct, gstPctOnServices: pct, otherPerOrder: pct }).strict();
export const QuantSpec = z.object({
  instruments: z.array(z.string().regex(INSTRUMENT)).min(1).max(8), intervalSeconds: INTERVAL, from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), capital: z.string().regex(POSITIVE),
  sizing: z.union([z.object({ kind: z.literal("FIXED_LOTS"), lots: z.number().int().min(1).max(10_000) }).strict(), z.object({ kind: z.literal("RISK_PCT"), riskPct: pct, maxNotionalPct: pct }).strict()]),
  execution: z.object({ slippageBps: z.number().min(0).max(500), spreadBps: z.number().min(0).max(500), targetIndex: z.number().int().min(0).max(2), maxHoldBars: z.number().int().min(1).max(100_000).nullable(), squareOffIntraday: z.boolean(), allowShort: z.boolean(), embargoBars: z.number().int().min(0).max(10_000) }).strict(),
  terms: z.record(z.string().regex(INSTRUMENT), z.object({ lotSize: z.number().int().min(1).max(1_000_000), tickSize: z.string().regex(POSITIVE), segment: z.string().regex(/^[A-Z][A-Z0-9_]{1,30}$/), source: z.string().min(1).max(200) }).strict()).refine((o) => Object.keys(o).length <= 8, "too many instruments"),
  fees: z.array(Fee).min(1).max(24),
  split: z.union([z.object({ kind: z.literal("NONE") }).strict(), z.object({ kind: z.literal("HOLDOUT"), trainPct: z.number().min(1).max(98), validationPct: z.number().min(0).max(98), testPct: z.number().min(1).max(98) }).strict(), z.object({ kind: z.literal("WALK_FORWARD"), mode: z.enum(["ROLLING", "ANCHORED"]), trainBars: z.number().int().min(20).max(1_000_000), testBars: z.number().int().min(5).max(1_000_000), folds: z.number().int().min(1).max(60) }).strict()]),
  parameterGrid: z.array(z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,30}$/), z.number().finite()).refine((o) => Object.keys(o).length <= 12, "too many parameters")).max(30), seed: z.number().int().min(0).nullable(),
}).strict();
export const QuantRunBody = z.object({ strategyVersionId: id, datasetId: id, name: z.string().min(1).max(80), spec: QuantSpec }).strict();
const Empty = z.object({}).strict();
export const QUANT_WRITE_BODIES = { "quant.datasetImport": QuantDatasetBody, "quant.strategyCreate": QuantStrategyBody, "quant.strategyVersion": QuantVersionBody, "quant.strategyTransition": QuantTransitionBody, "quant.runCreate": QuantRunBody, "quant.runCancel": Empty } as const;
export const QUANT_WRITE_RESPONSES = { "quant.datasetImport": z.object({ dataset: Dataset, created: z.boolean() }), "quant.strategyCreate": z.object({ strategy: Strategy, created: z.boolean() }), "quant.strategyVersion": z.object({ version: Version, created: z.boolean() }), "quant.strategyTransition": z.object({ strategy: Strategy }), "quant.runCreate": z.object({ config: Config, run: Run }), "quant.runCancel": z.object({ run: Run }) } as const;
/** Request-size ceilings for the routes whose bodies are legitimately larger than the BFF's default of 4 096 characters. Every other write keeps the default. */
export const QUANT_BODY_LIMITS: Readonly<Record<string, number>> = { "quant.datasetImport": 12_000_000, "quant.runCreate": 40_000, "quant.strategyVersion": 12_000 };
export type QuantOverviewT = z.infer<typeof QuantOverviewRelay>;
export type QuantDatasetT = z.infer<typeof Dataset>; export type QuantStrategyT = z.infer<typeof Strategy>; export type QuantVersionT = z.infer<typeof Version>; export type QuantReportT = z.infer<typeof Report>;
export type QuantRunT = z.infer<typeof Run>; export type QuantConfigT = z.infer<typeof Config>; export type QuantTradeT = z.infer<typeof Trade>; export type QuantSpecT = z.infer<typeof QuantSpec>;
export type QuantStrategyDetailT = z.infer<(typeof QUANT_RELAY_SCHEMAS)["quant.strategy"]>; export type QuantRunDetailT = z.infer<(typeof QUANT_RELAY_SCHEMAS)["quant.run"]>;

/** A backtest run drawn on a chart: the run's first instrument as candles (at most 5 000) and each trade's entry and exit. Prices stay exact decimal text; the browser only plots them. */
const ChartTrade = z.object({ seq: z.number().int().nonnegative(), segment: txt(41), side: z.enum(["BUY", "SELL"]), entryAt: ts, entryPrice: z.string().regex(POSITIVE), exitAt: ts, exitPrice: z.string().regex(POSITIVE), exitReason: txt(40), netPnl: z.string().regex(DECIMAL), entryBarAt: ts.optional(), exitBarAt: ts.optional() }).strict();
const Line = z.array(z.number().finite().nullable()).max(5000);
/** Phase 05: indicator series aligned one-to-one with the bars (null where history is too short), computed on the server. */
const ChartIndicators = z.object({ sma20: Line, sma50: Line, ema20: Line, bbUpper: Line, bbMiddle: Line, bbLower: Line, rsi14: Line, macd: Line, macdSignal: Line, macdHist: Line, atr14: Line, vwap: Line }).strict();
const ChartLevel = z.object({ price: z.number().finite(), kind: z.enum(["SUPPORT", "RESISTANCE"]), touches: z.number().int().min(1), lastAt: ts }).strict();
export const QUANT_CHART_RELAY_SCHEMAS = {
  "quant.runChart": z.object({ runId: id, instrument: z.string().regex(INSTRUMENT).nullable(), intervalSeconds: z.number().int().positive().nullable(), provenance: z.enum(["REAL", "DELAYED", "FIXTURE", "SIMULATED"]).nullable(), truncated: z.boolean(), bars: z.array(Bar).max(5000), trades: z.array(ChartTrade).max(2000),
    baseIntervalSeconds: z.number().int().positive().optional(), timeframes: z.array(z.number().int().positive()).max(10).optional(), partialLast: z.boolean().optional(), indicatorsVersion: txt(40).optional(), indicators: ChartIndicators.optional(), levels: z.array(ChartLevel).max(20).optional() }).strict(),
} as const;
export type QuantRunChartT = z.infer<(typeof QUANT_CHART_RELAY_SCHEMAS)["quant.runChart"]>;
