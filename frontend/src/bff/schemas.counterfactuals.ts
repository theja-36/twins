/**
 * Phase 9 step 30 (OL-02): the STRICT relay schema for GET /counterfactuals, the HYPOTHETICAL results of the trader's own decisions not taken (built from the real route, proved by
 * tests/integration/auth/counterfactualsApi.test.ts). `kind` must be exactly "HYPOTHETICAL": a response that does not say so is refused whole (a neutral 502), so a hypothetical figure can never
 * reach the browser looking like an actual one. Undeclared fields are stripped.
 */
import { z } from "zod";

const txt = (n = 400) => z.string().max(n), id = z.string().max(64), ts = z.string().max(40), num = z.number().finite();
const STATUSES = ["NOT_MEASURABLE", "NO_MARKET_DATA", "NOT_ENTERED", "STOPPED", "TARGET_1", "AMBIGUOUS", "OPEN_AT_HORIZON"] as const;
const Point = z.object({ at: ts, price: num });
const Plan = z.object({ underlying: txt(40), exchange: txt(20), side: z.enum(["BUY", "SELL"]), setup: txt(60).nullable(), entryLow: num.nullable(), entryHigh: num.nullable(), stopLoss: num.nullable(), targets: z.array(num).max(10), decidedAt: ts.nullable() });
export const CounterfactualItem = z.object({
  id, decisionId: id.nullable(), evaluatedAt: ts, plan: Plan.nullable(), status: z.enum(STATUSES), reason: txt(60).nullable(), entry: Point.nullable(), exit: Point.extend({ reason: z.enum(["STOP", "TARGET_1", "HORIZON"]) }).nullable(),
  rGross: num.nullable(), barsHeld: z.number().int().nonnegative().nullable(), ambiguous: z.boolean(), intervalSeconds: z.number().int().positive().nullable(), horizonBars: z.number().int().positive().nullable(),
  decisionState: z.enum(["REJECTED", "EXPIRED", "CANCELLED", "SUPERSEDED"]).nullable(), source: txt(80).nullable(),
});
export const CounterfactualSummary = z.object({ total: z.number().int().nonnegative(), byStatus: z.partialRecord(z.enum(STATUSES), z.number().int().nonnegative()), concluded: z.number().int().nonnegative(), notEntered: z.number().int().nonnegative(), notMeasurable: z.number().int().nonnegative(), meanRGross: num.nullable(), targetShare: num.min(0).max(1).nullable(), enoughToRead: z.boolean() });
export const CounterfactualsRelay = z.object({ kind: z.literal("HYPOTHETICAL"), version: z.literal("counterfactual-plan-v1"), summary: CounterfactualSummary, counterfactuals: z.array(CounterfactualItem).max(200), notes: z.array(txt(500)).max(10) });
export type CounterfactualsT = z.infer<typeof CounterfactualsRelay>;
export type CounterfactualItemT = z.infer<typeof CounterfactualItem>;
export const COUNTERFACTUAL_RELAY_SCHEMAS = { "counterfactuals.list": CounterfactualsRelay } as const;
