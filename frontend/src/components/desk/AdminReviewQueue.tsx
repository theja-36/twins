"use client";
/**
 * Phase 8 step 10 (GR-05): the ADMINISTRATOR'S APPROVAL before a candidate is distributed. With the gate on, no candidate reaches any trader until an administrator approves it here; a rejection
 * withholds it from every trader. One review per candidate, final. An approval only lets the distribution step offer the candidate to traders whose own policy allows it: their risk gates and their
 * own approval still apply, and nothing here sizes or orders anything. The server and the database door decide; this panel asks and shows the answer.
 */
import Link from "next/link";
import { useState } from "react";
import { useReviewCandidate, useReviewQueue, type ReviewCandidateT } from "@/api/adminReviewHooks";
import { ApiError } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Button } from "@/ui/primitives";
import { SourceBadge, label, num, targetsText } from "./parts";

const WHY: Record<string, string> = {
  ALREADY_REVIEWED: "This candidate already has a review. A review is final.",
  CANDIDATE_NOT_ACTIVE: "This candidate is no longer waiting for a decision: it expired, ended or was superseded.",
  safety_refused: "The platform's safety state refuses new approvals now (kill switch or intake control). A rejection is still possible.",
  no_licensed_market_feed_for_this_account: "The market feed on this platform is set up for another account.",
};
const why = (e: ApiError): string => e.reasons.map((r) => WHY[r] ?? r.replaceAll("_", " ").toLowerCase()).join(" ") || e.message;
const entry = (c: ReviewCandidateT): string => (c.entryLow === null ? "not provided" : c.entryHigh !== null && c.entryHigh !== c.entryLow ? `${num(c.entryLow)} – ${num(c.entryHigh)}` : num(c.entryLow));

/** The outcome of the last review, kept at the QUEUE level: a reviewed candidate leaves the server's list (and its row unmounts) as soon as the queue refreshes, but the administrator must still see what happened. */
type Notice = { kind: "done" | "refused"; text: string };
function Row({ c, onResult }: { c: ReviewCandidateT; onResult: (n: Notice) => void }) {
  const review = useReviewCandidate(), [rejecting, setRejecting] = useState(false), [reason, setReason] = useState(""), [problem, setProblem] = useState<string | null>(null);
  const send = (decision: "APPROVED" | "REJECTED", r?: string) => review.mutate(r === undefined ? { candidateId: c.candidateId, decision } : { candidateId: c.candidateId, decision, reason: r }, {
    onSuccess: (a) => onResult({ kind: "done", text: `${c.underlying}: ${a.decision === "APPROVED" ? "approved" : "rejected"}. ${a.note}` }),
    onError: (e) => onResult({ kind: "refused", text: `${c.underlying}: not recorded. ${why(e)}` }),
  });
  const id = `rv-${c.candidateId.slice(0, 8)}`;
  const reject = () => {
    const r = reason.trim();
    if (r.length < 5) { setProblem("Say in at least 5 characters why it should not reach any trader."); return; }
    setProblem(null); send("REJECTED", r);
  };
  return (
    <li className="grid" data-testid="review-row" aria-labelledby={`${id}-h`}>
      <div className="small">
        <Link href={`/opportunities/${c.candidateId}`} id={`${id}-h`}><b>{c.underlying}</b></Link> <SourceBadge source={c.source} /> <span className={`tr-side sm ${c.side === "BUY" ? "buy" : "sell"}`} title={c.side}>{c.side === "BUY" ? "Buy" : "Sell"}</span>
        {c.dataSource === "FIXTURE" && <> <span className="badge b-fix" title="Built on synthetic fixture data, not a market">FIXTURE</span></>}
        <span className="muted"> · {c.setup ? label(c.setup).toLowerCase() : "no setup named"} · entry {entry(c)} · stop {num(c.stopLoss)} · targets {targetsText(c.targets)} · expires {formatIst(c.expiresAt)}</span>
      </div>
      {rejecting ? (
        <div className="field">
          <label htmlFor={`${id}-r`}>Why should it reach no trader?</label>
          <input id={`${id}-r`} className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoComplete="off" />
          <div className="row"><Button variant="primary" onClick={reject} disabled={review.isPending}>Reject for every trader</Button><Button onClick={() => { setRejecting(false); setProblem(null); }} disabled={review.isPending}>Back</Button></div>
        </div>
      ) : (
        <div className="row">
          <Button variant="primary" onClick={() => { setProblem(null); send("APPROVED"); }} disabled={review.isPending}>Approve for distribution</Button>
          <Button onClick={() => setRejecting(true)} disabled={review.isPending}>Reject…</Button>
        </div>
      )}
      {problem && <p className="small m-0" role="alert">{problem}</p>}
    </li>
  );
}

/** The queue, for administrators. Renders nothing for anyone the server refuses (a trader, or an administrator who is not the feed owner). */
export function AdminReviewQueue() {
  const q = useReviewQueue(), [notice, setNotice] = useState<Notice | null>(null);
  if (!q.data) return q.error && !(q.error instanceof ApiError && (q.error.status === 403 || q.error.status === 404)) ? <p className="small" role="alert">The approval queue could not be loaded.</p> : null;
  const { mode, pending, reviewed, note } = q.data;
  return (
    <details className="more" data-testid="review-fold" open={mode === "required" && pending.length > 0}>
      <summary>Approval before distribution: {pending.length === 0 ? "nothing waiting" : `${pending.length} waiting`}{mode === "off" ? " (gate off)" : ""}</summary>
      <div className="grid" data-testid="admin-review">
        <p className="small m-0">{note} An approval does not size, order or approve anything for a trader: each trader&rsquo;s own policy, risk checks and own approval still apply.</p>
        {notice && (notice.kind === "done"
          ? <p className="small m-0" role="status" data-testid="review-done">{notice.text}</p>
          : <p className="small m-0" role="alert" data-testid="review-refused"><b>Not recorded.</b> {notice.text}</p>)}
        {pending.length === 0 ? <p className="small muted m-0" role="status">No candidate is waiting for your review.</p> : <ul className="plain grid" aria-label="Candidates waiting for your review">{pending.map((c) => <Row key={c.candidateId} c={c} onResult={setNotice} />)}</ul>}
        {reviewed.length > 0 && (
          <details className="more">
            <summary>Recent reviews ({reviewed.length})</summary>
            <ul className="plain small" aria-label="Recent reviews">
              {reviewed.map((r) => (
                <li key={r.reviewId}>
                  <span className={`badge ${r.decision === "APPROVED" ? "b-ok" : "b-alert"}`}>{r.decision === "APPROVED" ? "Approved" : "Rejected"}</span> <Link href={`/opportunities/${r.candidateId}`}>{r.candidate?.underlying ?? "candidate"}</Link>
                  <span className="muted"> · {formatIst(r.reviewedAt)}{r.reason ? ` · “${r.reason}”` : ""}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </details>
  );
}
