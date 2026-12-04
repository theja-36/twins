"use client";
/**
 * The administrator's approval before distribution (replaces the classic AdminReviewQueue). The same hooks (useReviewQueue, useReviewCandidate) and exactly the same bodies:
 * approve → { decision: "APPROVED" }; reject → { decision: "REJECTED", reason } after a reason of at least 5 characters. The classic wording is kept; approving additionally asks once
 * in a ConfirmDialog because a review is final. An approval only lets the distribution step offer the candidate to traders whose own policy allows it.
 */
import { useState } from "react";
import { useReviewCandidate, useReviewQueue, type ReviewCandidateT } from "@/api/adminReviewHooks";
import { ApiError } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { label, num, targetsText } from "@/components/desk/parts";
import { Badge, Button, Callout, ConfirmDialog, EmptyState, Freshness, Panel, TextField } from "@/ds/components";
import { DataTag, FeedAsync, SideTag, SourceTag, iso } from "./shared";

const WHY: Record<string, string> = {
  ALREADY_REVIEWED: "This candidate already has a review. A review is final.",
  CANDIDATE_NOT_ACTIVE: "This candidate is no longer waiting for a decision: it expired, ended or was superseded.",
  safety_refused: "The platform's safety state refuses new approvals now (kill switch or intake control). A rejection is still possible.",
  no_licensed_market_feed_for_this_account: "The market feed on this platform is set up for another account.",
};
const why = (e: ApiError): string => e.reasons.map((r) => WHY[r] ?? r.replaceAll("_", " ").toLowerCase()).join(" ") || e.message;
const entry = (c: ReviewCandidateT): string => (c.entryLow === null ? "not provided" : c.entryHigh !== null && c.entryHigh !== c.entryLow ? `${num(c.entryLow)} – ${num(c.entryHigh)}` : num(c.entryLow));
export const SAFETY_NOTE = "An approval does not size, order or approve anything for a trader: each trader’s own policy, risk checks and own approval still apply.";
type Notice = { kind: "done" | "refused"; text: string };

function Row({ c, onResult, onOpen }: { c: ReviewCandidateT; onResult: (n: Notice) => void; onOpen: (id: string) => void }) {
  const review = useReviewCandidate(), [rejecting, setRejecting] = useState(false), [confirming, setConfirming] = useState(false), [reason, setReason] = useState(""), [problem, setProblem] = useState<string | null>(null);
  const send = (decision: "APPROVED" | "REJECTED", r?: string) => review.mutate(r === undefined ? { candidateId: c.candidateId, decision } : { candidateId: c.candidateId, decision, reason: r }, {
    onSuccess: (a) => onResult({ kind: "done", text: `${c.underlying}: ${a.decision === "APPROVED" ? "approved" : "rejected"}. ${a.note}` }),
    onError: (e) => onResult({ kind: "refused", text: `${c.underlying}: not recorded. ${why(e)}` }),
    onSettled: () => setConfirming(false),
  });
  const id = `rv-${c.candidateId.slice(0, 8)}`;
  const reject = () => { const r = reason.trim(); if (r.length < 5) { setProblem("Say in at least 5 characters why it should not reach any trader."); return; } setProblem(null); send("REJECTED", r); };
  return (
    <li className="opp-review" data-testid="review-row" aria-labelledby={`${id}-h`}>
      <div className="opp-row">
        <button type="button" className="ds-btn ds-btn-sm ds-btn-ghost" id={`${id}-h`} onClick={() => onOpen(c.candidateId)}><strong>{c.underlying}</strong></button>
        <SourceTag source={c.source} /><SideTag side={c.side} />{c.dataSource === "FIXTURE" && <DataTag dataSource="FIXTURE" />}
      </div>
      <p className="opp-p ds-muted ds-small">{c.setup ? label(c.setup).toLowerCase() : "no setup named"} · entry {entry(c)} · stop {num(c.stopLoss)} · targets {targetsText(c.targets)} · expires {formatIst(c.expiresAt)}</p>
      {rejecting ? (
        <div className="opp-stack">
          <TextField id={`${id}-r`} label="Why should it reach no trader?" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoComplete="off" error={problem} />
          <div className="opp-row"><Button variant="danger" onClick={reject} disabled={review.isPending}>Reject for every trader</Button><Button onClick={() => { setRejecting(false); setProblem(null); }} disabled={review.isPending}>Back</Button></div>
        </div>
      ) : (
        <div className="opp-row">
          <Button variant="primary" onClick={() => { setProblem(null); setConfirming(true); }} disabled={review.isPending}>Approve for distribution</Button>
          <Button onClick={() => setRejecting(true)} disabled={review.isPending}>Reject…</Button>
        </div>
      )}
      <ConfirmDialog open={confirming} title={`Approve ${c.underlying} for distribution?`} confirmLabel="Approve for distribution" busy={review.isPending}
        body={<>A review is final. {SAFETY_NOTE}</>} onConfirm={() => send("APPROVED")} onClose={() => setConfirming(false)} />
    </li>
  );
}

export function ReviewTab({ onOpen }: { onOpen: (id: string) => void }) {
  const q = useReviewQueue(), [notice, setNotice] = useState<Notice | null>(null);
  if (q.error instanceof ApiError && q.error.status === 404) return <EmptyState title="The approval queue is not available to this account">Only the administrator the market feed is set up for reviews candidates before distribution.</EmptyState>;
  return (
    <FeedAsync q={q}>{(d) => (
      <div className="opp-stack" data-testid="admin-review">
        <Panel title={`Approval before distribution: ${d.pending.length === 0 ? "nothing waiting" : `${d.pending.length} waiting`}${d.mode === "off" ? " (gate off)" : ""}`}
          meta={<span className="ds-status"><Badge tone={d.mode === "required" ? "info" : "off"}>{d.mode === "required" ? "Gate on" : "Gate off"}</Badge><Freshness at={iso(q.dataUpdatedAt)} staleAfterSec={60} /></span>}>
          <div className="opp-stack">
            <p className="opp-p">{d.note} {SAFETY_NOTE}</p>
            {notice && (notice.kind === "done"
              ? <Callout><span role="status" data-testid="review-done">{notice.text}</span></Callout>
              : <Callout tone="bad"><span role="alert" data-testid="review-refused"><strong>Not recorded.</strong> {notice.text}</span></Callout>)}
            {d.pending.length === 0 ? <EmptyState title="No candidate is waiting for your review." /> : <ul className="opp-plain" aria-label="Candidates waiting for your review">{d.pending.map((c) => <Row key={c.candidateId} c={c} onResult={setNotice} onOpen={onOpen} />)}</ul>}
          </div>
        </Panel>
        <Panel title={`Recent reviews (${d.reviewed.length})`}>
          {d.reviewed.length === 0 ? <EmptyState title="No review recorded yet." /> : (
            <ul className="opp-plain" aria-label="Recent reviews">
              {d.reviewed.map((r) => (
                <li key={r.reviewId} className="opp-row">
                  <Badge tone={r.decision === "APPROVED" ? "ok" : "bad"}>{r.decision === "APPROVED" ? "Approved" : "Rejected"}</Badge>
                  <button type="button" className="ds-btn ds-btn-sm ds-btn-ghost" onClick={() => onOpen(r.candidateId)}>{r.candidate?.underlying ?? "candidate"}</button>
                  <span className="ds-muted ds-small">{formatIst(r.reviewedAt)}{r.reason ? ` · “${r.reason}”` : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    )}</FeedAsync>
  );
}
