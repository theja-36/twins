"use client";
/**
 * Phase 2.1 (migration 0081): what an administrator reviewed before approving a website's terms. Entering it (the approve dialogs of the Web intelligence hub and of News Source Approvals) and reading it back
 * (the terms page, the version the page showed, when it was read, the SHA-256 the database verified, and the text itself on request, with the approval's audit references). Nothing is fetched from the website:
 * the administrator reads the terms page in their own browser and pastes what they read.
 */
import { useEffect, useState } from "react";
import { useAdminTermsEvidence, useApprovalEvidence, type TermsEvidenceBody, type TermsEvidenceT } from "@/api/newsHooks";
import { formatIst } from "@/lib/format";
import { Button, Field } from "@/ui/primitives";

const pad = (n: number): string => String(n).padStart(2, "0");
/** "YYYY-MM-DDTHH:mm" in the browser's time zone, the value a datetime-local input takes */
const localNow = (): string => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

export interface TermsEvidenceForm { text: string; setText: (v: string) => void; version: string; setVersion: (v: string) => void; at: string; setAt: (v: string) => void; valid: boolean; body: () => TermsEvidenceBody | null; reset: () => void }
export function useTermsEvidenceForm(): TermsEvidenceForm {
  const [text, setText] = useState(""), [version, setVersion] = useState(""), [at, setAt] = useState(localNow);
  const when = Date.parse(at), valid = text.trim().length >= 200 && text.length <= 200_000 && !FORBIDDEN.test(text) && version.trim().length >= 1 && version.length <= 200 && Number.isFinite(when) && when <= Date.now() + 60_000 && when >= Date.now() - 30 * 86_400_000;
  return { text, setText, version, setVersion, at, setAt, valid, body: () => (valid ? { termsText: text, termsVersion: version.trim(), reviewedAt: new Date(when).toISOString() } : null), reset: () => { setText(""); setVersion(""); setAt(localNow()); } };
}

/** The SHA-256 of what was pasted, computed in the browser (the server computes it again and the database checks it); shown so the administrator sees the fingerprint that will be recorded. */
function useSha256(text: string): string | null {
  const [h, setH] = useState<string | null>(null);
  useEffect(() => {
    let live = true; const subtle = typeof globalThis.crypto !== "undefined" ? globalThis.crypto.subtle : undefined;
    if (!subtle || !text) { setH(null); return; }
    void subtle.digest("SHA-256", new TextEncoder().encode(text)).then((b) => { if (live) setH([...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("")); }, () => { if (live) setH(null); });
    return () => { live = false; };
  }, [text]);
  return h;
}

export function TermsEvidenceFields({ form, idPrefix, termsUrl }: { form: TermsEvidenceForm; idPrefix: string; termsUrl: string | null }) {
  const sha = useSha256(form.text), n = form.text.length;
  return (
    <div className="grid" data-testid={`${idPrefix}-evidence`}>
      <p className="xs muted m-0">Open {termsUrl ? <a href={termsUrl} target="_blank" rel="noopener noreferrer nofollow">the terms page</a> : "the terms page"} in your browser, read it, and paste the full text you read. TWINS keeps it unchanged with its SHA-256, so anyone can later see exactly what was approved. TWINS does not fetch the page.</p>
      <div className="field">
        <label htmlFor={`${idPrefix}-text`}>Terms text you reviewed (200 to 200 000 characters)</label>
        <textarea id={`${idPrefix}-text`} className="input mono" rows={6} maxLength={200_000} value={form.text} onChange={(e) => form.setText(e.target.value)} aria-describedby={`${idPrefix}-text-hint`} />
        <div id={`${idPrefix}-text-hint`} className="xs muted">{n.toLocaleString("en-IN")} characters{sha ? <> · SHA-256 <span className="mono" data-testid={`${idPrefix}-sha`}>{sha.slice(0, 16)}…</span></> : null}{FORBIDDEN.test(form.text) ? " · contains control characters that cannot be stored" : ""}</div>
      </div>
      <Field id={`${idPrefix}-version`} label="Terms version or date, as the page shows it (or “not stated”)" value={form.version} maxLength={200} onChange={(e) => form.setVersion(e.target.value)} />
      <Field id={`${idPrefix}-at`} label="When you read it" type="datetime-local" value={form.at} onChange={(e) => form.setAt(e.target.value)} hint="Within the last 30 days." />
    </div>
  );
}

/** The recorded evidence of an approval, with the text and the audit references on request (owner route when `instanceId` is given, else the administrators' route). */
export function TermsEvidenceSummary({ evidence, decidedBySource, approvalId, instanceId, admin = false }: { evidence: TermsEvidenceT | null; decidedBySource: string | null; approvalId: string; instanceId?: string; admin?: boolean }) {
  const [open, setOpen] = useState(false);
  const own = useApprovalEvidence(open && !admin && instanceId ? instanceId : null, open && !admin ? approvalId : null), adm = useAdminTermsEvidence(open && admin ? approvalId : null), q = admin ? adm : own;
  if (decidedBySource === "NOT_RECORDED" && !evidence) return <p className="xs m-0" data-testid="terms-approver-not-recorded">Who approved was never recorded (an approval revoked before migration 0080); the revocation is on record.</p>;
  if (!evidence) return <p className="xs muted m-0" data-testid="terms-evidence-none">No reviewed terms text is on record for this decision.</p>;
  const by = evidence.recordedBySelf ? "you" : `administrator ${evidence.recordedByRef}`;
  return (
    <div className="grid" data-testid="terms-evidence">
      <p className="xs m-0">Reviewed terms: version “{evidence.termsVersion}” · read {formatIst(evidence.reviewedAt)} · recorded {formatIst(evidence.recordedAt)} by {by} · {evidence.chars.toLocaleString("en-IN")} characters · SHA-256 <span className="mono" data-testid="terms-evidence-sha">{evidence.termsSha256.slice(0, 16)}…</span>{decidedBySource === "AUDIT_TRAIL" ? " · approver restored from the audit trail" : ""}</p>
      <div><Button onClick={() => setOpen((v) => !v)} aria-expanded={open}>{open ? "Hide the reviewed text" : "Show the reviewed text"}</Button></div>
      {open && (q.isLoading ? <p className="xs muted m-0">Loading…</p> : q.error ? <p className="xs t-alert m-0" role="alert">The reviewed text could not be loaded.</p> : q.data?.evidence ? <>
        <p className="xs m-0">From <a href={q.data.evidence.sourceUrl} target="_blank" rel="noopener noreferrer nofollow">{q.data.evidence.sourceUrl}</a> · SHA-256 <span className="mono">{q.data.evidence.termsSha256}</span></p>
        <pre className="mono xs terms-text" tabIndex={0} aria-label="Reviewed terms text" data-testid="terms-evidence-text">{q.data.evidence.termsText}</pre>
        {q.data.audit.length > 0 && <ul className="xs m-0" aria-label="Audit trail of this approval">{q.data.audit.map((a) => <li key={`${a.eventType}-${a.chainIndex ?? a.at}`}>{a.eventType} · {formatIst(a.at)}{a.eventHash ? <> · <span className="mono">{a.eventHash.slice(0, 16)}…</span></> : null}</li>)}</ul>}
      </> : <p className="xs muted m-0">No text on record.</p>)}
    </div>
  );
}
