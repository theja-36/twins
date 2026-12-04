"use client";
/**
 * The administrator's automatic release rule at the review gate (replaces the classic AutoReleaseRule). Paper auto-release is financially relevant, so this is a strict reproduction:
 * the same hooks (useAutoRelease, useApproveAutoRelease), the same body { enabled, minStrength, note, expectedVersion } carrying the version shown, the same validation (whole number 1-100,
 * a reason of 10+ characters) and the same confirmation checkbox with the classic wording. The server decides; a stale write (409) is explained. Nothing else is changed.
 */
import { useState, type FormEvent } from "react";
import { useApproveAutoRelease, useAutoRelease } from "@/api/autoRulesHooks";
import { SUGGESTED_MIN_STRENGTH, type AutoReleaseT } from "@/api/autoRulesTypes";
import { ApiError } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Badge, Button, Callout, EmptyState, Freshness, Panel, TextField } from "@/ds/components";
import { FeedAsync, iso } from "./shared";

const whole = (v: string, lo: number, hi: number): number | null => (/^\d{1,3}$/.test(v) && Number(v) >= lo && Number(v) <= hi ? Number(v) : null);

function RuleForm({ d, onSaved }: { d: AutoReleaseT; onSaved: (text: string) => void }) {
  const approve = useApproveAutoRelease(), seen = d.current?.version ?? 0;
  const [on, setOn] = useState(d.current?.enabled ?? false), [min, setMin] = useState(String(d.current?.minStrength ?? SUGGESTED_MIN_STRENGTH)), [note, setNote] = useState(""), [sure, setSure] = useState(false);
  const m = whole(min, 1, 100), ok = m !== null && note.trim().length >= 10 && sure && !approve.isPending;
  const submit = (e: FormEvent) => { e.preventDefault(); if (!ok || m === null) return; approve.mutate({ enabled: on, minStrength: m, note: note.trim(), expectedVersion: seen }, { onSuccess: (r) => onSaved(`Saved: version ${r.rule.version}, ${r.rule.enabled ? `on at ${r.rule.minStrength} and above` : "off"}.`) }); };
  return (
    <form className="opp-stack" onSubmit={submit} aria-label="Change the automatic release rule" data-testid="auto-release-form">
      <label className="opp-check"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} data-testid="auto-release-on" />Release strong signals to traders automatically, without my review</label>
      <TextField id="ar-min" label="Minimum strength (1-100)" inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value)} error={m === null ? "a whole number from 1 to 100" : null} hint="A signal at or above this strength is released; below it, it waits for you." />
      <TextField id="ar-note" label="Why (10-300 characters)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      <label className="opp-check"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} data-testid="auto-release-confirm" />{on ? `I approve that signals at strength ${m ?? "…"} and above reach traders without my review.` : "I approve that every signal waits for my review."}</label>
      <div><Button type="submit" variant="primary" disabled={!ok}>{`Save as version ${seen + 1}`}</Button></div>
      {approve.error && <p className="ds-error-text" role="alert" data-testid="auto-release-error">{approve.error.status === 409 ? "Not saved: the rule changed since this page loaded. Reload it and decide again." : `Not saved: ${approve.error.message}`}</p>}
    </form>
  );
}

export function AutoReleaseTab({ onOpen }: { onOpen: (id: string) => void }) {
  const q = useAutoRelease(), [saved, setSaved] = useState<string | null>(null);
  if (q.error instanceof ApiError && q.error.status === 404) return <EmptyState title="The automatic release rule is not available to this account" />;
  return (
    <FeedAsync q={q}>{(d) => {
      const cur = d.current;
      return (
        <div className="opp-stack" data-testid="auto-release">
          <Panel title={`Automatic release: ${d.status === "ON" && cur ? `on, strength ${cur.minStrength} and above` : "off (every signal waits for your review)"}`}
            meta={<span className="ds-status"><Badge tone="info">Paper trading only</Badge><Badge tone={d.status === "ON" ? "warn" : "off"}>{d.status === "ON" ? "On" : "Off"}</Badge><Freshness at={iso(q.dataUpdatedAt)} staleAfterSec={120} /></span>}>
            <div className="opp-stack">
              <ul className="opp-plain">{d.notes.map((n) => <li key={n}>{n}</li>)}</ul>
              <p className="opp-p" data-testid="auto-release-current">{cur ? <>In force: version {cur.version}, {cur.enabled ? <strong>on at {cur.minStrength} and above</strong> : <strong>off</strong>}, since {formatIst(cur.approvedAt)}{cur.approvedByMe ? " (by you)" : ""}. “{cur.note}”</> : <>No rule yet: every signal waits for your review.</>}</p>
              {saved && <Callout><span role="status" data-testid="auto-release-saved">{saved}</span></Callout>}
            </div>
          </Panel>
          <Panel title="Change the rule"><RuleForm key={cur?.version ?? 0} d={d} onSaved={setSaved} /></Panel>
          <Panel title={`Released automatically (${d.recent.length})`}>
            {d.recent.length === 0 ? <EmptyState title="No signal has been released automatically." /> : (
              <ul className="opp-plain" aria-label="Signals released automatically">
                {d.recent.map((r) => <li key={r.candidateId}><button type="button" className="ds-btn ds-btn-sm ds-btn-ghost" onClick={() => onOpen(r.candidateId)}>{r.underlying}</button> <span className="ds-muted">· {r.side === "BUY" ? "buy" : "sell"} · strength {r.strength} ≥ {r.minStrength} · rule v{r.ruleVersion} · {formatIst(r.releasedAt)}</span></li>)}
              </ul>
            )}
          </Panel>
        </div>
      );
    }}</FeedAsync>
  );
}
