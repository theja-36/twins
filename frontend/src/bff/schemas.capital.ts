/**
 * Stage 09.5 (Capital & Risk): STRICT relay schemas for the three read-only capital and risk routes, built from the REAL output proved by tests/integration/api-contracts/paperAndControlShapes.test.ts
 * (CAPITAL_KEYS, CAPITAL_ROW_KEYS, POLICY_KEYS, POLICY_ROW_KEYS, CONTROL_KEYS). Undeclared fields are STRIPPED: `createdBy` (an internal actor label) never reaches the browser.
 * Money, percentages and ratios are exact decimal STRINGS (a number, or text that is not a decimal, refuses the whole response with a neutral 502). A value the backend states as null stays null:
 * nothing here computes, defaults or infers a limit.
 */
import { z } from "zod";

const txt = (n = 400) => z.string().max(n), id = z.string().max(64), ts = z.string().max(40);
const Dec = z.string().max(40).regex(/^-?\d+(\.\d+)?$/, "must be a decimal string");
const DecNull = Dec.nullable();

export const CapitalProfileRow = z.object({ id, accountId: id, version: z.number().int().positive(), totalCapital: Dec, availableCapital: Dec, maxPositionNotionalPct: DecNull, currency: txt(8), effectiveFrom: ts });
export const CapitalProfileRelay = z.object({ accountId: id, isolation: z.literal("PER_USER_ACCOUNT"), effective: CapitalProfileRow.nullable(), versions: z.array(CapitalProfileRow).max(200) });
export const RiskPolicyRow = z.object({
  id, accountId: id, version: z.number().int().positive(), riskPercent: Dec, maxRiskPerTrade: DecNull, maxDailyLoss: Dec, maxConcurrentPositions: z.number().int().nonnegative(), maxLots: z.number().int().nonnegative(), minRewardToRisk: Dec,
  allowedUnderlyings: z.array(txt(40)).max(200), maxDrawdownPct: DecNull, maxPortfolioExposurePct: DecNull, maxCorrelatedRiskPct: DecNull, effectiveFrom: ts,
});
/** The platform's ceilings a trader's own policy must stay within (D5). Numbers from the server's settings; shown, never computed here. */
export const RiskCeilings = z.object({ maxRiskPct: z.number().positive().max(5), maxRiskAmount: z.number().positive().nullable(), maxExposurePct: z.number().positive().max(100), maxGroupRiskPct: z.number().positive().max(100) });
export const RiskPolicyRelay = z.object({ accountId: id, policy: RiskPolicyRow.nullable(), ceilings: RiskCeilings });
export const CONTROL_SCOPES = ["USER", "MARKET", "SOURCE", "STRATEGY"] as const;
export const CONTROL_KINDS = ["RESTRICTION", "DAILY_LOSS_HALT", "DRAWDOWN_HALT", "KILL_SWITCH"] as const;
export const RiskControlRow = z.object({ id, userId: id.nullable(), scope: z.enum(CONTROL_SCOPES), scopeKey: txt(120).nullable(), kind: z.enum(CONTROL_KINDS), reason: txt(600), setAt: ts, expiresAt: ts.nullable() });
export const RiskControlsRelay = z.object({ controls: z.array(RiskControlRow).max(200) });
/** The user's "alerts read up to" marker (WS-5): one UTC time or null. Strict: nothing else may come back with it. */
export const AlertReadMarkerRelay = z.object({ scope: z.literal("TRADER_ALERTS"), seenThrough: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/).nullable() }).strict();
/** B-11: the stress test of the trader's own open paper positions (GET /risk/stress). Numbers are the stress library's money and percent figures; every assumption and left-out position travels with them. */
const Num = z.number().finite();
const StressScenario = z.object({ id: txt(60), label: txt(200), pnl: Num, pnlPctOfCapital: Num, worstPosition: z.object({ symbol: txt(80), pnl: Num }).nullable(), breachesLimit: z.boolean() }); // step 31: event scenario ids and labels are longer
const StressCore = {
  version: z.literal("portfolio-stress-v1"), method: z.literal("scenario-stress-v1"),
  state: z.enum(["OK", "NO_OPEN_POSITIONS", "NOTHING_STRESSABLE", "UNAVAILABLE"]), reason: txt(200).nullable(), capital: Num.nullable(), maxLossPct: Num.nullable(),
  report: z.object({ version: z.literal("scenario-stress-v1"), capital: Num, maxLossPct: Num, results: z.array(StressScenario).max(20), worst: StressScenario.nullable(), anyBreach: z.boolean(), limitations: z.array(txt(400)).max(10), grantsApproval: z.literal(false) }).nullable(),
  stressed: z.array(z.object({ instrument: txt(80), exchange: txt(20), side: z.enum(["BUY", "SELL"]), quantity: Num, price: Num, priceAsOf: ts, priceSource: txt(80), stop: Num.nullable() })).max(500),
  excluded: z.array(z.object({ instrument: txt(80), exchange: txt(20), reason: z.enum(["NO_FRESH_MARK", "OPTION_NEEDS_RATE", "UNKNOWN_INSTRUMENT_KIND", "INVALID_POSITION"]) })).max(500),
  assumptions: z.array(txt(300)).max(10),
};
/**
 * RA-07 (Phase 9 step 31): the EVENT scenarios of `event-scenario-v1`, measured from the configured calendar's past events and a platform dataset of market history, then run on the same
 * positions. NOT_AVAILABLE names each missing input; a measured shock always travels with the days it was measured on. Absent from a service before step 31.
 */
const Int = z.number().int().nonnegative();
const EventDay = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), prevClose: Num, movePct: Num, gapPct: Num, events: z.array(txt(80)).max(20) });
const EventGroup = z.object({ key: txt(40), name: txt(120), impact: txt(20), occurrences: Int, measured: Int, status: z.enum(["SCENARIO", "INSUFFICIENT_HISTORY"]), worstDownPct: Num.nullable(), worstUpPct: Num.nullable(), worstGapDownPct: Num.nullable(), worstGapUpPct: Num.nullable(), medianAbsMovePct: Num.nullable(), days: z.array(EventDay).max(30) });
const EventMeasurement = z.object({ version: z.literal("event-scenario-v1"), instrument: txt(40), state: z.enum(["OK", "NO_EVENTS", "NO_PRICE_HISTORY", "INSUFFICIENT_HISTORY"]), minOccurrences: Int, history: z.object({ from: txt(10).nullable(), to: txt(10).nullable(), days: Int }),
  groups: z.array(EventGroup).max(30), scenarios: z.array(z.object({ id: txt(60), label: txt(200), marketMovePct: Num, volShockPoints: Num, gapThroughPct: Num })).max(60), baseline: z.object({ days: Int, medianAbsMovePct: Num.nullable(), p90AbsMovePct: Num.nullable() }), limitations: z.array(txt(400)).max(10) });
export const EventStressRelay = z.object({
  version: z.literal("event-scenario-v1"), state: z.enum(["OK", "NOT_AVAILABLE"]), instrument: txt(40), missing: z.array(z.enum(["NO_EVENT_CALENDAR", "EVENT_CALENDAR_UNREADABLE", "NO_PRICE_HISTORY", "NOT_MARKET_HISTORY", "NO_EVENTS", "INSUFFICIENT_HISTORY"])).max(6),
  calendar: z.object({ source: txt(80), asOf: ts.nullable(), events: Int }).nullable(), dataset: z.object({ id, datasetKey: txt(80), version: txt(40), provider: txt(80), provenance: z.enum(["REAL", "DELAYED", "FIXTURE", "SIMULATED"]), bars: Int }).nullable(),
  measurement: EventMeasurement.nullable(), stress: z.object(StressCore).nullable(),
});
export const RiskStressRelay = z.object({ accountId: id, mode: z.literal("PAPER"), asOf: ts, ...StressCore, events: EventStressRelay.optional() });
export const CAPITAL_RELAY_SCHEMAS = { "capital.profile": CapitalProfileRelay, "risk.policy": RiskPolicyRelay, "risk.controls": RiskControlsRelay, "risk.stress": RiskStressRelay, "alerts.readMarker": AlertReadMarkerRelay } as const;

/**
 * D5: the trader's OWN capital profile and risk policy, saved from the screen. Strict bodies (an unknown field is refused here and again upstream); every amount is a plain decimal string.
 * The server applies the rules (platform ceilings; a later policy may only tighten). The browser cannot name a user: the session decides whose account it is.
 */
const PlainDec = z.string().max(20).regex(/^(0|[1-9][0-9]{0,12})(\.[0-9]{1,4})?$/, "must be a plain decimal");
export const CapitalSetBody = z.object({ accountId: z.string().uuid(), totalCapital: PlainDec, availableCapital: PlainDec, maxPositionNotionalPct: PlainDec.nullable().optional() }).strict();
export const PolicySetBody = z.object({
  accountId: z.string().uuid(), riskPercent: PlainDec, maxRiskPerTrade: PlainDec.nullable().optional(), maxDailyLoss: PlainDec, maxConcurrentPositions: z.number().int().min(1).max(1000), maxLots: z.number().int().min(1).max(100_000),
  minRewardToRisk: PlainDec, allowedUnderlyings: z.array(z.string().regex(/^[A-Z][A-Z0-9&_-]{0,29}$/)).max(50).optional(), maxDrawdownPct: PlainDec.nullable().optional(), maxPortfolioExposurePct: PlainDec.nullable().optional(), maxCorrelatedRiskPct: PlainDec.nullable().optional(),
}).strict();
export const SettingSavedRelay = z.object({ accountId: id, version: z.number().int().positive() });
/** The trader's own paper account: one per trader; the name is optional; the browser cannot choose a mode, a currency or a user. */
export const OpenPaperAccountBody = z.object({ name: z.string().min(2).max(40).regex(/^[\p{L}\p{N} ._-]+$/u).optional() }).strict();
export const PaperAccountRelay = z.object({ accountId: id, created: z.boolean(), tradingMode: z.literal("paper") });
export const CAPITAL_WRITE_BODIES = { "accounts.openPaper": OpenPaperAccountBody, "capital.profileSet": CapitalSetBody, "risk.policySet": PolicySetBody } as const;
export const CAPITAL_WRITE_RESPONSES = { "accounts.openPaper": PaperAccountRelay, "capital.profileSet": SettingSavedRelay, "risk.policySet": SettingSavedRelay } as const;

