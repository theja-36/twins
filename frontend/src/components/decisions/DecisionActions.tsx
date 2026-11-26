"use client";
import { useRef, useState, type ReactNode } from "react";
import { Icon } from "@/ui/icons";
import { newIdempotencyKey, refusalCopy, useApprovalAction, type ApprovalVerb } from "@/api/approvalHooks";
import { Banner, Button } from "@/ui/primitives";
import { Dialog } from "@/ui/dialog";

interface Subject { id: string; workflowState: string; outcome: string; validUntil: string; invalidated?: unknown }
const MIN = 5, MAX = 300;
const COPY: Record<ApprovalVerb, { open: string; title: string; confirm: string; body: string }> = {
  approve: { open: "Approve for paper", title: "Approve this decision?", confirm: "Confirm approval", body: "Risk and safety controls are re-checked at the moment you confirm. Approval records your decision only. It does not place any order: a paper order is requested separately, and nothing here ever reaches a broker." },
  reject: { open: "Reject", title: "Reject this decision?", confirm: "Confirm rejection", body: "The decision is closed and cannot be approved afterwards. A reason is required and is kept in the audit history." },
  cancel: { open: "Cancel approval", title: "Withdraw this approval?", confirm: "Confirm withdrawal", body: "The approval is withdrawn and the decision is invalidated. A reason is required and is kept in the audit history. Any paper order that already exists is not touched here." },
};

/**
 * Approve / reject / cancel for ONE decision, with a confirmation dialog. The buttons shown follow the state the server last reported (PENDING: approve and reject; APPROVED: cancel), but the server decides every request:
 * ownership, state, expiry, risk re-validation and idempotency are enforced there, so a stale screen can only get a clear refusal, never a wrong transition.
 */
export function DecisionActions({ d, onResult, layout = "row", middle }: { d: Subject; onResult?: (r: { ok: boolean; text: string }) => void; layout?: "row" | "reference"; middle?: ReactNode }) {
  const [verb, setVerb] = useState<ApprovalVerb | null>(null), [reason, setReason] = useState(""), [done, setDone] = useState<string | null>(null);
  const key = useRef<string>(""), inflight = useRef(false);
  const m = useApprovalAction();
  const need = verb === "reject" || verb === "cancel", n = reason.trim().length, bad = need && (n < MIN || n > MAX);
  const open = (v: ApprovalVerb) => { key.current = newIdempotencyKey(); setReason(""); setDone(null); m.reset(); setVerb(v); };
  const close = () => { if (!m.isPending) setVerb(null); };
  const submit = () => {
    if (!verb || bad || m.isPending || inflight.current) return;
    inflight.current = true; const v = verb;
    m.mutate({ id: d.id, verb: v, idempotencyKey: key.current, ...(reason.trim() ? { reason: reason.trim() } : {}) }, {
      onSettled: () => { inflight.current = false; },
      onError: (e) => { const c = refusalCopy(e); onResult?.({ ok: false, text: `${c.title}. ${c.detail}` }); },
      onSuccess: (r) => { const t = (v === "approve" ? "Approved. No paper order has been requested yet." : v === "reject" ? "Rejected. The decision is closed." : r.result === "UNCHANGED" ? "Nothing to withdraw: the approval was already gone." : "Approval withdrawn. The decision is invalidated."); setDone(t); onResult?.({ ok: true, text: t }); setVerb(null); },
    });
  };
  const err = m.isError ? refusalCopy(m.error) : null;
  const withdrawn = !!d.invalidated, pending = d.workflowState === "PENDING" && !withdrawn, approved = d.workflowState === "APPROVED" && !withdrawn;
  const can: ApprovalVerb[] = pending ? (d.outcome === "QUALIFIED" ? ["approve", "reject"] : ["reject"]) : approved ? ["cancel"] : [];
  return (
    <div className="grid" data-testid="decision-actions">
      {done && <p role="status" className="small" data-testid="action-done"><b>{done}</b></p>}
      {can.length === 0 && !done && <p className="small muted" role="status">No action is available: this decision is {withdrawn ? "withdrawn (invalidated)" : d.workflowState.toLowerCase()}.</p>}
      {pending && d.outcome !== "QUALIFIED" && <p className="small muted">Only a QUALIFIED decision can be approved; this one can only be rejected.</p>}
      {can.length > 0 && layout === "row" && <div className="row">{can.map((v) => <Button key={v} onClick={() => open(v)}>{COPY[v].open}</Button>)}</div>}
      {layout === "reference" && (can.length > 0 || middle) && (
        /* v10 reference decision row: the cautious action first, the information action in the middle, the primary last (each still opens the same confirmation) */
        <div className="ractrow" role="group" aria-label="Decide">
          {can.filter((v) => v !== "approve").map((v) => <Button key={v} className="rreject" onClick={() => open(v)}><Icon name="close" />{COPY[v].open}</Button>)}
          {middle}
          {can.includes("approve") && <Button variant="primary" onClick={() => open("approve")}><Icon name="check" />{COPY.approve.open}</Button>}
        </div>
      )}
      <Dialog open={verb !== null} onClose={close} title={verb ? COPY[verb].title : ""} actions={verb ? <Button variant="primary" disabled={bad || m.isPending} aria-busy={m.isPending} onClick={submit}>{m.isPending ? "Working…" : COPY[verb].confirm}</Button> : undefined}>
        {verb && <>
          <p>{COPY[verb].body}</p>
          <p className="xs muted">Valid until {d.validUntil}. Paper only. Live trading is disabled.</p>
          <label htmlFor="act-reason" className="small block mt-3"><b>Reason{need ? " (required)" : " (optional)"}</b></label>
          <textarea id="act-reason" className="input block w-full mt-1 resize-v" rows={3} maxLength={MAX} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={need && n > 0 && bad} aria-describedby="act-reason-h" disabled={m.isPending} />
          <p id="act-reason-h" className="xs muted">{need ? `${MIN} to ${MAX} characters.` : `Up to ${MAX} characters.`} {n}/{MAX}</p>
          {err && <Banner tone={err.tone === "failure" ? "warn" : "info"} label={err.tone === "conflict" ? "CONFLICT" : err.tone === "validation" ? "INVALID" : "FAILED"}><span role="alert"><b>{err.title}.</b> {err.detail}</span></Banner>}
        </>}
      </Dialog>
      {err && verb === null && <Banner label="FAILED"><span role="alert"><b>{err.title}.</b> {err.detail}</span></Banner>}
    </div>
  );
}
