import { AUTO_RULE_REASON_PREFIX, autoApprovalsSince, getConfidenceAssessment, latestAutoExecutionRule, listActiveAccounts, listDecisions } from "@twins/database";
import { CONFIDENCE_MODEL_VERSION } from "@twins/confidence";
import { ApprovalError, approveDecision } from "@twins/decision";
import { isQualifiedOutcome } from "@twins/types";
import { requestPaperExecution, type ExecutionDeps } from "./execute";

/**
 * Phase 10 step 42: a TRADER's own AUTO-EXECUTION rule (auto-execution-v1; migration 0100), PAPER ONLY. The trader turns it on with a minimum signal STRENGTH (the candidate's confidence strength,
 * confidence-strength-v1, the same number the evaluation recorded) and a maximum number of automatic trades per IST day. For each of that trader's PENDING, QUALIFIED, still-valid decisions with a
 * permitted size, oldest first:
 *   strength below the minimum, or the day's cap reached        nothing (the trader can still approve it by hand)
 *   otherwise                                                    the SAME approval service as a click (every revalidation: risk, stop-loss, validity window, kill switch; the database door), with
 *                                                                the reason "AUTO_RULE v<n>: ..." so the approval names the rule; then the SAME paper execution request (every check again)
 * A refusal at either step is recorded in the report and nothing is forced. Nothing here can place a real order: requestPaperExecution is paper only, and live trading stays disabled.
 */
export const AUTO_EXECUTION_VERSION = "auto-execution-v1";
export interface AutoExecutionReport { traders: number; examined: number; approved: number; executed: number; belowStrength: number; capReached: number; refused: number; refusals: Array<{ decisionId: string; step: "APPROVAL" | "EXECUTION"; code: string }> }
const istDayStart = (t: Date): Date => { const ist = new Date(t.getTime() + 330 * 60_000); return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000); };

export async function runAutoExecutionCycle(d: ExecutionDeps, scope?: { users?: readonly string[] }): Promise<AutoExecutionReport> {
  const db = d.eval.db, now = (d.eval.now ?? (() => new Date()))(), r: AutoExecutionReport = { traders: 0, examined: 0, approved: 0, executed: 0, belowStrength: 0, capReached: 0, refused: 0, refusals: [] };
  const accounts = (await listActiveAccounts(db)).filter((a) => !scope?.users || scope.users.includes(a.userId));
  for (const userId of [...new Set(accounts.map((a) => a.userId))]) {
    const rule = await latestAutoExecutionRule(db, userId); if (!rule || !rule.enabled) continue;
    r.traders++;
    let used = await autoApprovalsSince(db, userId, istDayStart(now));
    const pending = (await listDecisions(db, userId, { states: ["PENDING"], limit: 50 })).filter((x) => isQualifiedOutcome(x.outcome as never) && x.validUntil.getTime() > now.getTime() && x.permittedSize !== null && x.invalidated === null)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    for (const dec of pending) {
      r.examined++;
      if (used >= rule.maxTradesPerDay) { r.capReached++; continue; }
      const conf = await getConfidenceAssessment(db, dec.candidateId, CONFIDENCE_MODEL_VERSION);
      if (!conf || conf.score < rule.minStrength) { r.belowStrength++; continue; }
      try {
        await approveDecision(d.eval, { userId, decisionId: dec.id, idempotencyKey: `auto-approve-${dec.id}`, reason: `${AUTO_RULE_REASON_PREFIX}${rule.version}: strength ${conf.score} >= ${rule.minStrength} (PAPER, ${AUTO_EXECUTION_VERSION})` });
      } catch (e) { r.refused++; r.refusals.push({ decisionId: dec.id, step: "APPROVAL", code: e instanceof ApprovalError ? e.code : "ERROR" }); continue; }
      used++; r.approved++;
      const ex = await requestPaperExecution(d, { userId, decisionId: dec.id, mode: "PAPER", idempotencyKey: `auto-exec-${dec.id}` });
      if (ex.status === "REFUSED") { r.refused++; r.refusals.push({ decisionId: dec.id, step: "EXECUTION", code: (ex.reasons[0] ?? "refused").slice(0, 80) }); }
      else { r.executed++; d.alert?.({ kind: "AUTO_EXECUTED", severity: "INFO", userId, accountId: dec.accountId, positionId: null, decisionId: dec.id, dedupeKey: `auto-exec:${dec.id}`, detail: `paper order placed automatically under your rule v${rule.version} (strength ${conf.score} >= ${rule.minStrength})` }); }
    }
  }
  return r;
}
