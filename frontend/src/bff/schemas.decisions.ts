/**
 * Stage 09.3B.4: STRICT relay schemas for the decision reads (GET /decisions, /decisions/:id, /decisions/:id/comparables), built on the shapes proven against REAL engine output
 * (schemas.verified093b.ts, tests/integration/api-contracts/realOutputShapes.test.ts). Rules: undeclared fields are stripped; a declared field that breaks the contract refuses the whole response (neutral 502);
 * money stays an exact decimal STRING; the OUTCOME is an opaque string (an eligibility verdict, never an approval) and is never merged with the WORKFLOW STATE; nothing here computes or defaults.
 */
import { z } from "zod";
import { WORKFLOW_STATES } from "@/lib/workflowStates";
import { Comparables, DecisionExplanation, PermittedSize, StopLossValidation } from "./schemas.verified093b";
import { SuccessScore } from "./schemas.autoRules";

const txt = (n = 400) => z.string().max(n), id = z.string().max(64), ts = z.string().max(40);
const Invalidated = z.object({ reasonCode: txt(80), at: ts }).nullable();
/** A history row: identity, the two separate vocabularies, validity window, invalidation and the headline only (the explanation body is not sent in a list). */
export const DecisionRow = z.object({
  id, accountId: id, candidateId: id, outcome: txt(60), workflowState: z.enum(WORKFLOW_STATES), validFrom: ts, validUntil: ts, createdAt: ts, invalidated: Invalidated, supersedesId: id.nullable(),
  explanation: z.object({ headline: txt(400) }),
});
/** R2-E keyset cursor of the next page (see schemas.control.ts). */
export const DecisionListRelay = z.object({ decisions: z.array(DecisionRow).max(200), nextCursor: z.string().regex(/^d1\.(0|[1-9]\d{0,17})\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/).nullable().optional() });
export const DecisionFull = z.object({
  id, accountId: id, candidateId: id, outcome: txt(60), workflowState: z.enum(WORKFLOW_STATES), explanation: DecisionExplanation, stopLossValidation: StopLossValidation.nullable(), permittedSize: PermittedSize.nullable(),
  evidenceRefs: z.array(txt(200)).max(500), versions: z.record(z.string(), txt(80)), validFrom: ts, validUntil: ts, supersedesId: id.nullable(), createdAt: ts, invalidated: Invalidated, simulationId: id.nullable(), riskAssessmentId: id.nullable(),
});
const pnum = z.number().finite(), pnumN = pnum.nullable(), LevelType = z.enum(["PARTIAL_EXIT", "REVIEW_CHECKPOINT", "HARD_EXIT_OBJECTIVE"]), Act = z.enum(["LEAVE_PROTECTION", "TIGHTEN_TO_BREAKEVEN", "CLOSE_ALL"]);
export const TwinsPlanRelay = z.object({
  version: z.literal("twins-plan-v1"), caseRef: z.object({ candidateId: id, decisionId: id, origin: z.enum(["TELEGRAM", "INDEPENDENT", "ADMIN_IDEA"]) }),
  sourcePlan: z.object({ entry: z.object({ kind: txt(20), low: pnumN, high: pnumN }), stop: pnumN, targets: z.array(pnum).max(20), note: txt(200) }),
  entry: z.object({ trigger: txt(20), permittedRange: z.object({ low: pnumN, high: pnumN }).nullable(), validFrom: ts, validUntil: ts, chase: txt(200) }),
  initialStop: z.object({ level: pnumN, validation: txt(40).nullable() }),
  levels: z.array(z.object({ index: z.number().int().nonnegative(), price: pnum, types: z.array(LevelType).max(3), exitLots: z.number().int().nonnegative().nullable(), review: txt(200).nullable(), note: txt(200) })).max(20),
  partialExits: z.object({ lotFeasible: z.boolean(), lots: z.number().int().nonnegative().nullable(), rungs: z.array(z.object({ target: pnum, lots: z.number().int().nonnegative() })).max(20), reason: txt(200) }),
  stopAdjustment: z.object({ onlyTighter: z.literal(true), validator: z.literal("stop-loss-v1"), breakevenAfterTarget: z.number().int().nonnegative().nullable(), trailAfterR: txt(10).nullable(), management: txt(200).nullable() }),
  continuation: z.object({ status: z.enum(["BOUND", "WOULD_BIND", "ABSENT"]), policyVersion: z.number().int().positive().nullable(), onReviewPass: z.enum(["NONE", "BREAKEVEN", "LOCK_R"]).nullable(), lockR: txt(10).nullable(), onReviewFail: z.enum(["HOLD_UNDER_RULES", "EXIT_REMAINING"]).nullable(), minMinutesLeft: z.number().int().positive().nullable(), checks: z.array(z.enum(["THESIS_INTACT", "TIME_LEFT"])).max(2) }),
  invalidation: z.object({ level: pnum, breachWhen: z.enum(["BELOW", "ABOVE"]), condition: txt(200).nullable(), onBreach: z.enum(["ALERT_ONLY", "EXIT_REMAINING"]) }).nullable(),
  timeExit: z.object({ sessionCloseIst: txt(20).nullable(), maxHoldMinutes: z.number().int().positive().nullable(), expiry: txt(10).nullable(), expiryExitIst: txt(20).nullable() }),
  fallback: z.object({ emergencyPolicyVersion: z.number().int().positive(), actions: z.object({ KILL_SWITCH: Act, DAILY_LOSS_HALT: Act, DRAWDOWN_HALT: Act }) }).nullable(),
  basis: z.array(txt(300)).max(10), absent: z.array(txt(200)).max(10),
});
export const DecisionDetailRelay = z.object({
  decision: DecisionFull,
  events: z.array(z.object({ fromState: txt(40).nullable(), toState: txt(40), actor: txt(80), reason: txt(400).nullable(), at: ts })).max(200),
  approval: z.object({ action: txt(40), at: ts }).nullable(), watching: z.boolean(),
  /** PB-01 (Phase 9 step 36): the precise event a probability would be about; `probability` is always null (not estimated). Absent from a service before step 36. */
  probabilityEvent: z.object({ version: z.literal("probability-event-v1"), event: z.literal("FIRST_TARGET_BEFORE_STOP"), measurable: z.boolean(), notMeasurableReason: z.enum(["NO_STOP", "NO_TARGET"]).nullable(), instrument: txt(120), priceBasis: z.enum(["UNDERLYING", "OPTION_PREMIUM"]),
    side: z.enum(["BUY", "SELL"]), stop: z.number().finite().nullable(), firstTarget: z.number().finite().nullable(), window: z.object({ from: ts, until: ts }), deadline: txt(300), resolution: txt(300), statement: txt(600), probability: z.null(), probabilityReason: txt(300) }).nullable().optional(),
  /** PL-02 (Phase 9 step 39): the case's TWINS_PLAN (twins-plan-v1), separate from the source's plan; absent from a service before step 39. */
  twinsPlan: TwinsPlanRelay.nullable().optional(),
  /** Phase 10 step 42: the candidate's confidence STRENGTH (0-100; not a probability, uncalibrated) the automatic rules compare with their minimum; absent from a service before step 42. */
  strength: z.object({ score: z.number().finite().min(0).max(100), model: txt(60), calibrationStatus: z.enum(["UNCALIBRATED", "CALIBRATING", "CALIBRATED"]),
    /** owner decision 5 Dec 2026: the same one score per candidate as the admin queue and the auto-release rule (a strength, not a win probability); absent from a service before 0114 */
    successScore: SuccessScore.optional() }).nullable().optional(),
});
export const ComparablesRelay = z.object({ decisionId: id, comparables: Comparables });
export const ExecutionPreviewRelay = z.object({ decisionId: id, mode: z.literal("PAPER"), simulated: z.literal(true), approved: z.boolean(), invalidated: z.boolean(), expired: z.boolean(), executionEnabled: z.boolean(), instrument: txt(120), exchange: txt(20), side: z.enum(["BUY", "SELL"]), quantity: txt(40).nullable(), lots: z.number().int().nullable(), orderType: z.literal("MARKET"), maxLossAtStop: txt(40).nullable(), slippageBps: z.number(), maxPriceAgeSeconds: z.number(), fillFraction: z.number(), priceSource: z.object({ name: txt(80), dataSource: z.enum(["FIXTURE", "LIVE", "HISTORICAL"]) }).nullable(), requestState: txt(40).nullable() });
export const DECISION_RELAY_SCHEMAS = { "decisions.executionPreview": ExecutionPreviewRelay, "decisions.list": DecisionListRelay, "decisions.get": DecisionDetailRelay, "decisions.comparables": ComparablesRelay } as const;
