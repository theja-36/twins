"use client";
/**
 * Phase 10 step 42 (0100): the administrator's AUTO-RELEASE rule at the review gate. While it is ON, a signal whose STRENGTH (the candidate's confidence strength, 0-100) is at or above the minimum
 * reaches traders without a manual review; below it, or when its research is not supportive or neutral, or was halted, it waits in the queue above exactly as before. A person's review always wins.
 * The strength is not a probability of profit and is not calibrated. Each change is a new version, written against the version shown; the server decides and this card shows the answer.
 */
import Link from "next/link";
import { useState } from "react";
import { useApproveAutoRelease, useAutoRelease } from "@/api/autoRulesHooks";
import { SUGGESTED_MIN_STRENGTH, type AutoReleaseT } from "@/api/autoRulesTypes";
import { ApiError } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Button, Field } from "@/ui/primitives";

const whole = (v: string, lo: number, hi: number): number | null => (/^\d{1,3}$/.test(v) && Number(v) >= lo && Number(v) <= hi ? Number(v) : null);

function RuleForm({ d, onSaved }: { d: AutoReleaseT; onSaved: (text: string) => void }) {
  const approve = useApproveAutoRelease(), seen = d.current?.version ?? 0;
  const [on, setOn] = useState(d.current?.enabled ?? false), [min, setMin] = useState(String(d.current?.minStrength ?? SUGGESTED_MIN_STRENGTH)), [note, setNote] = useState(""), [sure, setSure] = useState(false);
  const m = whole(min, 1, 100), ok = m !== null && note.trim().length >= 10 && sure && !approve.isPending;
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (!ok || m === null) return; approve.mutate({ enabled: on, minStrength: m, note: note.trim(), expectedVersion: seen }, { onSuccess: (r) => onSaved(`Saved: version ${r.rule.version}, ${r.rule.enabled ? `on at ${r.rule.minStrength} and above` : "off"}.`) }); };
  return (
    <form className="stack g14 m-0" onSubmit={submit} aria-label="Change the automatic release rule" data-testid="auto-release-form">
      <label className="small row g8"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} data-testid="auto-release-on" />Release strong signals to traders automatically, without my review</label>
      <Field id="ar-min" label="Minimum strength (1-100)" inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value)} error={m === null ? "a whole number from 1 to 100" : null} hint="A signal at or above this strength is released; below it, it waits for you." />
      <Field id="ar-note" label="Why (10-300 characters)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      <label className="small row g8"><input type="checkbox" className="confirm-box" checked={sure} onChange={(e) => setSure(e.target.checked)} data-testid="auto-release-confirm" />{on ? `I approve that signals at strength ${m ?? "…"} and above reach traders without my review.` : "I approve that every signal waits for my review."}</label>
      <div><Button type="submit" variant="primary" disabled={!ok}>{`Save as version ${seen + 1}`}</Button></div>
      {approve.error && <p className="small m-0" role="alert" data-testid="auto-release-error">{approve.error.status === 409 ? "Not saved: the rule changed since this page loaded. Reload it and decide again." : `Not saved: ${approve.error.message}`}</p>}
    </form>
  );
}

/** For administrators. Renders nothing for anyone the server refuses (a trader). The confirmation is kept here: the form starts afresh for each new version. */
export function AutoReleaseRule() {
  const q = useAutoRelease(), [saved, setSaved] = useState<string | null>(null);
  if (!q.data) return q.error && !(q.error instanceof ApiError && (q.error.status === 403 || q.error.status === 404)) ? <p className="small" role="alert">The automatic release rule could not be loaded.</p> : null;
  const d = q.data, cur = d.current;
  return (
    <details className="more" data-testid="auto-release-fold">
      <summary>Automatic release: {d.status === "ON" && cur ? `on, strength ${cur.minStrength} and above` : "off (every signal waits for your review)"}</summary>
      <div className="grid" data-testid="auto-release">
        <ul className="plain small m-0">{d.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        <p className="small m-0" data-testid="auto-release-current">{cur ? <>In force: version {cur.version}, {cur.enabled ? <b>on at {cur.minStrength} and above</b> : <b>off</b>}, since {formatIst(cur.approvedAt)}{cur.approvedByMe ? " (by you)" : ""}. “{cur.note}”</> : <>No rule yet: every signal waits for your review.</>}</p>
        {saved && <p className="small m-0" role="status" data-testid="auto-release-saved">{saved}</p>}
        <RuleForm key={cur?.version ?? 0} d={d} onSaved={setSaved} />
        {d.recent.length > 0 && (
          <details className="more">
            <summary>Released automatically ({d.recent.length})</summary>
            <ul className="plain small" aria-label="Signals released automatically">
              {d.recent.map((r) => <li key={r.candidateId}><Link href={`/opportunities/${r.candidateId}`}>{r.underlying}</Link> <span className="muted">· {r.side === "BUY" ? "buy" : "sell"} · strength {r.strength} ≥ {r.minStrength} · rule v{r.ruleVersion} · {formatIst(r.releasedAt)}</span></li>)}
            </ul>
          </details>
        )}
      </div>
    </details>
  );
}
