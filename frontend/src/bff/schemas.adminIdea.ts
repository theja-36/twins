import { z } from "zod";

/**
 * Phase 7 step 9 (GR-04): an administrator's own idea, the third candidate origin. The body is checked here for shape only; every rule (the protective stop, the profit-side targets, the minimum reward:risk,
 * the structure screen on fresh bars, the safety state, who may submit) is the backend's, which answers a refusal with the rule codes. The relay forwards nothing else.
 */
const price = z.number().positive().finite().max(10_000_000);
export const AdminIdeaBody = z.object({
  underlying: z.string().regex(/^[A-Za-z0-9&_-]{1,20}$/), exchange: z.string().regex(/^[A-Za-z]{2,10}$/).optional(), side: z.enum(["BUY", "SELL"]), entryKind: z.enum(["at", "above", "below", "range"]),
  entryLow: price, entryHigh: price, stopLoss: price, targets: z.array(price).min(1).max(3), invalidationPrice: price, invalidationCondition: z.string().min(10).max(300), thesis: z.string().min(20).max(1000),
  timeframe: z.enum(["INTRADAY", "POSITIONAL", "SCALPING"]), ttlMinutes: z.number().int().min(5).max(10_080), family: z.enum(["TREND_BREAKOUT", "TREND_PULLBACK", "MEAN_REVERSION", "MOMENTUM"]).nullable().optional(),
}).strict();
export const AdminIdeaRelay = z.object({
  state: z.enum(["CREATED", "DUPLICATE"]), candidateId: z.string().uuid(), origin: z.literal("ADMIN_IDEA"), validationStatus: z.enum(["UNVERIFIED", "PARTIALLY_VERIFIED"]), missingInformation: z.array(z.string().max(80)).max(20),
  structureChecked: z.boolean(), structureReason: z.string().max(200).nullable(), note: z.string().max(300),
});
export const ADMIN_IDEA_WRITE_BODIES = { "admin.opportunities.ideaCreate": AdminIdeaBody } as const;
export const ADMIN_IDEA_WRITE_RESPONSES = { "admin.opportunities.ideaCreate": AdminIdeaRelay } as const;
