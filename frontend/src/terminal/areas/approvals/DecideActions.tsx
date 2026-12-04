"use client";
/**
 * Approve / reject / cancel ONE decision (terminal). The SAME write as the classic src/components/decisions/DecisionActions.tsx, line for line in what it sends:
 *  - the hook `useApprovalAction` (POST /api/session/decisions/:id/{approve|reject|cancel}, body built by `approvalBody`);
 *  - one idempotency key minted per dialog opening with `newIdempotencyKey` and REUSED on every retry of that attempt; an in-flight guard so a double click sends one request;
 *  - reject and cancel need a reason of 5 to 300 characters (trimmed); approve takes an optional reason;
 *  - the buttons follow the state the server last reported (PENDING + QUALIFIED: approve and reject; PENDING otherwise: reject; APPROVED: cancel; invalidated: nothing);
 *  - refusals are worded by `refusalCopy`, so an EXPIRED, NOT_PENDING or failed risk re-check is shown as the server's conflict and nothing claims success.
 * The validity countdown is information only: the server re-checks ownership, state, expiry and risk at the moment of action. Approval records a PAPER decision only and orders nothing.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Check, X } from "lucide-react";
import { newIdempotencyKey, refusalCopy, useApprovalAction, type ApprovalVerb } from "@/api/approvalHooks";
import { formatIst } from "@/lib/format";
import { Button, Callout } from "@/ds/components";
import { isPast, Validity } from "./shared";

export interface Subject { id: string; workflowState: string; outcome: string; validUntil: string; invalidated?: unknown }
const MIN = 5, MAX = 300;
/** Classic wording, kept exactly (safety-relevant confirmation copy). */
export const COPY: Record<ApprovalVerb, { open: string; title: string; confirm: string; body: string }> = {
  approve: { open: "Approve for paper", title: "Approve this decision?", confirm: "Confirm approval", body: "Risk and safety controls are re-checked at the moment you confirm. Approval records your decision only. It does not place any order: a paper order is requested separately, and nothing here ever reaches a broker." },
  reject: { open: "Reject", title: "Reject this decision?", confirm: "Confirm rejection", body: "The decision is closed and cannot be approved afterwards. A reason is required and is kept in the audit history." },
  cancel: { open: "Cancel approval", title: "Withdraw this approval?", confirm: "Confirm withdrawal", body: "The approval is withdrawn and the decision is invalidated. A reason is required and is kept in the audit history. Any paper order that already exists is not touched here." },
};
/** The verbs the state the server last reported allows (identical to the classic rule). */
export function allowedVerbs(d: Subject): ApprovalVerb[] {
  const withdrawn = !!d.invalidated, pending = d.workflowState === "PENDING" && !withdrawn, approved = d.workflowState === "APPROVED" && !withdrawn;
  return pending ? (d.outcome === "QUALIFIED" ? ["approve", "reject"] : ["reject"]) : approved ? ["cancel"] : [];
}

export function DecideActions({ d, onResult, compact, extra }: { d: Subject; onResult?: (r: { ok: boolean; text: string }) => void; compact?: boolean; extra?: ReactNode }) {
  const [verb, setVerb] = useState<ApprovalVerb | null>(null), [reason, setReason] = useState(""), [done, setDone] = useState<string | null>(null);
  const key = useRef<string>(""), inflight = useRef(false), m = useApprovalAction(), uid = useId(), boxRef = useRef<HTMLDivElement>(null);
  const need = verb === "reject" || verb === "cancel", n = reason.trim().length, bad = need && (n < MIN || n > MAX);
  const open = (v: ApprovalVerb) => { key.current = newIdempotencyKey(); setReason(""); setDone(null); m.reset(); setVerb(v); };
  const close = useCallback(() => { if (!m.isPending) setVerb(null); }, [m.isPending]);
  useEffect(() => { if (verb === null) return; boxRef.current?.focus(); const h = (e: KeyboardEvent) => { if (e.key === "Escape") close(); }; window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, [verb, close]);
  const submit = () => {
    if (!verb || bad || m.isPending || inflight.current) return;
    inflight.current = true; const v = verb;
    m.mutate({ id: d.id, verb: v, idempotencyKey: key.current, ...(reason.trim() ? { reason: reason.trim() } : {}) }, {
      onSettled: () => { inflight.current = false; },
      onError: (e) => { const c = refusalCopy(e); onResult?.({ ok: false, text: `${c.title}. ${c.detail}` }); },
      onSuccess: (r) => { const t = (v === "approve" ? "Approved. No paper order has been requested yet." : v === "reject" ? "Rejected. The decision is closed." : r.result === "UNCHANGED" ? "Nothing to withdraw: the approval was already gone." : "Approval withdrawn. The decision is invalidated."); setDone(t); onResult?.({ ok: true, text: t }); setVerb(null); },
    });
  };
  const err = m.isError ? refusalCopy(m.error) : null, can = allowedVerbs(d), withdrawn = !!d.invalidated;
  const pendingNotQualified = d.workflowState === "PENDING" && !withdrawn && d.outcome !== "QUALIFIED";
  return (
    <div className="ds-grid" data-testid="decision-actions">
      {done && <p role="status" className="ds-small ds-strong" data-testid="action-done">{done}</p>}
      {can.length === 0 && !done && <p className="ds-small ds-muted" role="status">No action is available: this decision is {withdrawn ? "withdrawn (invalidated)" : d.workflowState.toLowerCase()}.</p>}
      {pendingNotQualified && !compact && <p className="ds-small ds-muted">Only a QUALIFIED decision can be approved; this one can only be rejected.</p>}
      {(can.length > 0 || extra) && (
        <div className="ds-toolbar" role="group" aria-label="Decide">
          {can.filter((v) => v !== "approve").map((v) => <Button key={v} size={compact ? "sm" : undefined} variant={v === "reject" ? "danger" : "default"} onClick={() => open(v)}>{v === "reject" && <X aria-hidden />}{COPY[v].open}</Button>)}
          {extra}
          {can.includes("approve") && <Button size={compact ? "sm" : undefined} variant="primary" onClick={() => open("approve")}><Check aria-hidden />{COPY.approve.open}</Button>}
        </div>
      )}
      {err && verb === null && <Callout tone="bad"><span role="alert"><strong>{err.title}.</strong> {err.detail}</span></Callout>}
      {verb && (
        <>
          <div className="ds-scrim" onClick={close} aria-hidden />
          <div className="ds-dialog" role="dialog" aria-modal="true" aria-labelledby={`${uid}-t`} tabIndex={-1} ref={boxRef}>
            <div className="ds-dialog-body">
              <h2 className="ds-dialog-title" id={`${uid}-t`}>{COPY[verb].title}</h2>
              <p>{COPY[verb].body}</p>
              <div className="ds-small ds-muted">Valid until <Validity until={d.validUntil} />. Paper only. Live trading is disabled.</div>
              {verb === "approve" && isPast(d.validUntil) && <Callout tone="warn">By this device&apos;s clock the validity window passed at {formatIst(d.validUntil)}. The server checks it and refuses an expired decision; nothing is approved then.</Callout>}
              <div className="ds-field">
                <label className="ds-label" htmlFor={`${uid}-r`}>Reason{need ? " (required)" : " (optional)"}</label>
                <textarea id={`${uid}-r`} className="ds-textarea" rows={3} maxLength={MAX} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={need && n > 0 && bad} aria-describedby={`${uid}-h`} disabled={m.isPending} />
                <span className="ds-hint" id={`${uid}-h`}>{need ? `${MIN} to ${MAX} characters.` : `Up to ${MAX} characters.`} {n}/{MAX}</span>
              </div>
              {err && <Callout tone={err.tone === "failure" ? "bad" : "warn"}><span role="alert"><strong>{err.title}.</strong> {err.detail}</span></Callout>}
              <div className="ds-toolbar ds-toolbar-end">
                <Button onClick={close} disabled={m.isPending}>Close</Button>
                <Button variant="primary" disabled={bad || m.isPending} aria-busy={m.isPending} onClick={submit}>{m.isPending ? "Working…" : COPY[verb].confirm}</Button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
