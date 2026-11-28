/**
 * Stage 09.3B.4: STRICT relay schemas for the decision reads (GET /decisions, /decisions/:id, /decisions/:id/comparables), built on the shapes proven against REAL engine output
 * (schemas.verified093b.ts, tests/integration/api-contracts/realOutputShapes.test.ts). Rules: undeclared fields are stripped; a declared field that breaks the contract refuses the whole response (neutral 502);
 * money stays an exact decimal STRING; the OUTCOME is an opaque string (an eligibility verdict, never an approval) and is never merged with the WORKFLOW STATE; nothing here computes or defaults.
 */
import { z } from "zod";
import { WORKFLOW_STATES } from "@/lib/workflowStates";
import { Comparables, DecisionExplanation, PermittedSize, StopLossValidation } from "./schemas.verified093b";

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
export const DecisionDetailRelay = z.object({
  decision: DecisionFull,
  events: z.array(z.object({ fromState: txt(40).nullable(), toState: txt(40), actor: txt(80), reason: txt(400).nullable(), at: ts })).max(200),
  approval: z.object({ action: txt(40), at: ts }).nullable(), watching: z.boolean(),
  /** PB-01 (Phase 9 step 36): the precise event a probability would be about; `probability` is always null (not estimated). Absent from a service before step 36. */
  probabilityEvent: z.object({ version: z.literal("probability-event-v1"), event: z.literal("FIRST_TARGET_BEFORE_STOP"), measurable: z.boolean(), notMeasurableReason: z.enum(["NO_STOP", "NO_TARGET"]).nullable(), instrument: txt(120), priceBasis: z.enum(["UNDERLYING", "OPTION_PREMIUM"]),
    side: z.enum(["BUY", "SELL"]), stop: z.number().finite().nullable(), firstTarget: z.number().finite().nullable(), window: z.object({ from: ts, until: ts }), deadline: txt(300), resolution: txt(300), statement: txt(600), probability: z.null(), probabilityReason: txt(300) }).nullable().optional(),
});
export const ComparablesRelay = z.object({ decisionId: id, comparables: Comparables });
export const ExecutionPreviewRelay = z.object({ decisionId: id, mode: z.literal("PAPER"), simulated: z.literal(true), approved: z.boolean(), invalidated: z.boolean(), expired: z.boolean(), executionEnabled: z.boolean(), instrument: txt(120), exchange: txt(20), side: z.enum(["BUY", "SELL"]), quantity: txt(40).nullable(), lots: z.number().int().nullable(), orderType: z.literal("MARKET"), maxLossAtStop: txt(40).nullable(), slippageBps: z.number(), maxPriceAgeSeconds: z.number(), fillFraction: z.number(), priceSource: z.object({ name: txt(80), dataSource: z.enum(["FIXTURE", "LIVE", "HISTORICAL"]) }).nullable(), requestState: txt(40).nullable() });
export const DECISION_RELAY_SCHEMAS = { "decisions.executionPreview": ExecutionPreviewRelay, "decisions.list": DecisionListRelay, "decisions.get": DecisionDetailRelay, "decisions.comparables": ComparablesRelay } as const;
