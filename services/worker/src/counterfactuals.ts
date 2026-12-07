/**
 * OL-02 (Phase 9 step 28): the counterfactual cycle. For each active trader, the decisions that ENDED without a trade and whose entry window has closed are evaluated by
 * `counterfactual-plan-v1` on the completed bars of their instrument (the same OHLC snapshot the opportunity scanner reads), and the result is recorded in counterfactual_reviews
 * (owner-scoped, append-only). Nothing else is written: no outcome, no attribution, no decision, no position.
 *   - an option plan's levels are on the premium, and premium bars are not stored: it is recorded as NO_MARKET_DATA with that reason (never priced on the index instead);
 *   - a plan whose bars end before an outcome is left for a later run (nothing is concluded early).
 * Off by default: TWINS_COUNTERFACTUALS_ENABLED = "true" | "false" (strict). It changes nothing a trader sees until a screen reads it.
 */
import { decisionsWithoutTrade, listActiveAccounts, recordCounterfactual, type Db } from "@twins/database";
import { COUNTERFACTUAL_VERSION, counterfactualOfPlan, type CandleSource, type Counterfactual } from "@twins/quant";

export const COUNTERFACTUAL_QUESTION = `${COUNTERFACTUAL_VERSION}: what the plan would have done had this decision been taken`;
export interface CounterfactualConfig { enabled: boolean; intervalMs: number; horizonBars: number; batch: number }
export function loadCounterfactualConfig(env: Record<string, string | undefined> = process.env): CounterfactualConfig {
  const e = env["TWINS_COUNTERFACTUALS_ENABLED"];
  if (e !== undefined && e !== "" && e !== "true" && e !== "false") throw new Error('TWINS_COUNTERFACTUALS_ENABLED must be exactly "true" or "false"');
  return { enabled: e === "true", intervalMs: 15 * 60_000, horizonBars: 96, batch: 50 };
}
export interface CounterfactualReport { skipped?: "DISABLED"; users: number; examined: number; recorded: number; pending: number; byStatus: Record<string, number> }

export async function runCounterfactualCycle(d: { db: Pick<Db, "execute" | "transaction">; candles: CandleSource | null; config: CounterfactualConfig; now: () => Date; users?: readonly string[] }): Promise<CounterfactualReport> {
  const r: CounterfactualReport = { users: 0, examined: 0, recorded: 0, pending: 0, byStatus: {} };
  if (!d.config.enabled) return { ...r, skipped: "DISABLED" };
  const all = [...new Set((await listActiveAccounts(d.db)).map((a) => a.userId))], users = d.users ? all.filter((u) => d.users?.includes(u)) : all;
  for (const userId of users) {
    r.users += 1;
    for (const dec of await decisionsWithoutTrade(d.db, userId, { endedBefore: d.now(), question: COUNTERFACTUAL_QUESTION, limit: d.config.batch })) {
      r.examined += 1;
      const plan = { side: dec.side, entryKind: dec.entryKind, entryLow: dec.entryLow, entryHigh: dec.entryHigh, stop: dec.stopLoss, targets: dec.targets, from: dec.validFrom, entryUntil: dec.validUntil };
      let cf: Counterfactual;
      if (dec.strike !== null || dec.optionType !== null) cf = { ...counterfactualOfPlan(plan, null, d.config.horizonBars), status: "NO_MARKET_DATA", reason: "OPTION_PREMIUM_BARS_NOT_STORED" };
      else cf = counterfactualOfPlan(plan, d.candles ? await d.candles.candles({ market: dec.exchange, symbol: dec.underlying, limit: 2000, to: d.now().toISOString() }).catch(() => null) : null, d.config.horizonBars);
      if (cf.status === "PENDING") { r.pending += 1; continue; }
      const id = await recordCounterfactual(d.db, userId, { decisionId: dec.decisionId, candidateId: dec.candidateId, question: COUNTERFACTUAL_QUESTION, result: { ...cf, decision: { workflowState: dec.workflowState, outcome: dec.outcome }, source: d.candles?.name ?? null, kind: "COUNTERFACTUAL" } });
      if (id) { r.recorded += 1; r.byStatus[cf.status] = (r.byStatus[cf.status] ?? 0) + 1; }
    }
  }
  return r;
}
