/**
 * v8 P&L calendar: the STRICT relay schema for GET /analytics/daily-pnl, the trader's net P&L per India (IST) day, summed by the database from the latest version of each closed paper
 * outcome (the API's user routes, userApi.ts). `mode` must be exactly "PAPER" and `timeZone` exactly "Asia/Kolkata": a response that does not say so is refused whole (a neutral 502).
 * Each amount is a decimal STRING exactly as the database summed it (never a float). Undeclared fields are stripped.
 */
import { z } from "zod";

const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/), DECIMAL = z.string().regex(/^-?\d{1,18}(\.\d{1,12})?$/), count = z.number().int().min(0).max(100_000);
/** Real and test (FIXTURE) money are separate fields and are never added together; `partial`, `missing` (no net P&L, left out) and `corrected` are counts. */
export const DailyPnlDay = z.object({ day: DAY, netPnl: DECIMAL.nullable(), trades: count, fixtureNetPnl: DECIMAL.nullable(), fixtureTrades: count, partial: count, missing: count, corrected: count });
const DayAmount = z.object({ day: DAY, netPnl: DECIMAL });
/** The month summary as the server computed it from the real (non-test) days only. */
export const DailyPnlSummary = z.object({ netPnl: DECIMAL.nullable(), profitDays: count, lossDays: count, flatDays: count, best: DayAmount.nullable(), worst: DayAmount.nullable() });
export const DailyPnlRelay = z.object({ from: DAY, to: DAY, timeZone: z.literal("Asia/Kolkata"), mode: z.literal("PAPER"), accountId: z.string().max(64).nullable(), days: z.array(DailyPnlDay).max(93), summary: DailyPnlSummary });
export const DAILY_PNL_RELAY_SCHEMAS = { "analytics.dailyPnl": DailyPnlRelay } as const;
export type DailyPnlT = z.infer<typeof DailyPnlRelay>;
export type DailyPnlDayT = z.infer<typeof DailyPnlDay>;
