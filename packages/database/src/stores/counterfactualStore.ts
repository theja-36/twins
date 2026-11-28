/**
 * OL-02 (Phase 9 step 28): the decisions a trader did NOT take, and what their plans would have done (counterfactual_reviews, owner-scoped since 0061, append-only since 0033).
 * Every read and write runs as the bound trader (`withUser`), so a trader's counterfactuals are theirs alone. A counterfactual is never an outcome: it lives only here, never in
 * trade_outcomes or outcome_attributions, and no performance view reads this table.
 */
import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

type X = Pick<Db, "execute">;
const x = (tx: unknown): X => tx as X;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

export interface UntakenDecision {
  decisionId: string; candidateId: string; workflowState: string; outcome: string; validFrom: string; validUntil: string;
  underlying: string; exchange: string; strike: number | null; optionType: string | null; side: "BUY" | "SELL"; entryKind: string; entryLow: number | null; entryHigh: number | null; stopLoss: number | null; targets: number[];
}
/** Decisions that ENDED without a trade (rejected, expired, cancelled or superseded; no paper position) whose entry window has closed and that have no counterfactual for `question` yet. */
export async function decisionsWithoutTrade(db: Pick<Db, "transaction">, userId: string, o: { endedBefore: Date; question: string; limit: number }): Promise<UntakenDecision[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`
    select d.id, d.candidate_id, d.workflow_state, d.outcome, d.valid_from, d.valid_until, k.underlying, k.exchange, k.strike, k.option_type, k.side, k.entry_kind, k.entry_low, k.entry_high, k.stop_loss, k.targets
      from user_decisions d join opportunity_candidates k on k.id = d.candidate_id
     where d.user_id = ${userId}::uuid and d.workflow_state in ('REJECTED', 'EXPIRED', 'CANCELLED', 'SUPERSEDED') and d.valid_until < ${o.endedBefore}
       and not exists (select 1 from paper_positions p where p.decision_id = d.id)
       and not exists (select 1 from counterfactual_reviews r where r.decision_id = d.id and r.question = ${o.question})
     order by d.valid_until, d.id limit ${o.limit}`)).map((r) => ({
      decisionId: r["id"] as string, candidateId: r["candidate_id"] as string, workflowState: String(r["workflow_state"]), outcome: String(r["outcome"]), validFrom: iso(r["valid_from"]) ?? "", validUntil: iso(r["valid_until"]) ?? "",
      underlying: String(r["underlying"]), exchange: String(r["exchange"]), strike: num(r["strike"]), optionType: (r["option_type"] ?? null) as string | null, side: r["side"] === "SELL" ? "SELL" : "BUY", entryKind: String(r["entry_kind"]),
      entryLow: num(r["entry_low"]), entryHigh: num(r["entry_high"]), stopLoss: num(r["stop_loss"]), targets: (Array.isArray(r["targets"]) ? (r["targets"] as unknown[]) : []).map(Number).filter((n) => Number.isFinite(n)),
    })));
}
/** One counterfactual for one decision (the guard of 0061 holds the decision to its own candidate and owner). Append-only: a later version is a new row with its own question. */
export async function recordCounterfactual(db: Pick<Db, "transaction">, userId: string, c: { decisionId: string; candidateId: string; question: string; result: Record<string, unknown> }): Promise<string> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`insert into counterfactual_reviews (id, candidate_id, decision_id, user_id, question, result)
      select gen_random_uuid(), ${c.candidateId}::uuid, ${c.decisionId}::uuid, ${userId}::uuid, ${c.question}, ${JSON.stringify(c.result)}::jsonb
       where not exists (select 1 from counterfactual_reviews where decision_id = ${c.decisionId}::uuid and question = ${c.question}) returning id`));
    return (r[0]?.["id"] ?? "") as string; // "" when another run recorded it first
  });
}
export interface CounterfactualRow { id: string; decisionId: string | null; candidateId: string | null; question: string; result: Record<string, unknown>; createdAt: string }
export async function listCounterfactuals(db: Pick<Db, "transaction">, userId: string, limit: number): Promise<CounterfactualRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select id, decision_id, candidate_id, question, result, created_at from counterfactual_reviews where user_id = ${userId}::uuid order by created_at desc, id limit ${limit}`))
    .map((r) => ({ id: r["id"] as string, decisionId: (r["decision_id"] ?? null) as string | null, candidateId: (r["candidate_id"] ?? null) as string | null, question: String(r["question"]), result: (r["result"] ?? {}) as Record<string, unknown>, createdAt: iso(r["created_at"]) ?? "" })));
}
