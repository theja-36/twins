"use client";
/**
 * Phase 10 step 42 (0100): the trader's OWN AUTO-EXECUTION rule, PAPER only. While it is on, each of their pending signals whose STRENGTH is at or above their minimum is approved and paper-traded for
 * them through the same approval and execution checks as a click (risk policy, daily loss limit, kill switch, emergency policy), up to their daily limit; below it they approve by hand as now.
 * The strength is not a probability of profit and is not calibrated: an automatic paper trade can lose. Each change is a new version, written against the version shown.
 * The form lives on Capital & Risk (where limits change); Settings shows the summary only.
 */
import Link from "next/link";
import { useState } from "react";
import { useAutoExecution, useSetAutoExecution } from "@/api/autoRulesHooks";
import { SUGGESTED_MIN_STRENGTH, type AutoExecutionT } from "@/api/autoRulesTypes";
import { Button, Field } from "@/ui/primitives";
import { KV2, Note } from "@/ui/reference";

const whole = (v: string, lo: number, hi: number): number | null => (/^\d{1,3}$/.test(v) && Number(v) >= lo && Number(v) <= hi ? Number(v) : null);
const status = (d: AutoExecutionT) => (d.current?.enabled ? <b>On, strength {d.current.minStrength} and above</b> : "Off: you approve each signal");

function RuleForm({ d, onSaved }: { d: AutoExecutionT; onSaved: (text: string) => void }) {
  const set = useSetAutoExecution(), seen = d.current?.version ?? 0;
  const [on, setOn] = useState(d.current?.enabled ?? false), [min, setMin] = useState(String(d.current?.minStrength ?? SUGGESTED_MIN_STRENGTH)), [max, setMax] = useState(String(d.current?.maxTradesPerDay ?? 3)), [sure, setSure] = useState(false);
  const m = whole(min, 1, 100), n = whole(max, 1, 20), ok = m !== null && n !== null && (sure || !on) && !set.isPending;
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (!ok || m === null || n === null) return;
    set.mutate({ enabled: on, minStrength: m, maxTradesPerDay: n, expectedVersion: seen }, { onSuccess: (r) => onSaved(`Saved: ${r.rule.enabled ? `on at ${r.rule.minStrength} and above, at most ${r.rule.maxTradesPerDay} a day` : "off"} (version ${r.rule.version}).`) }); };
  return (
    <form className="stack g14 m-0" onSubmit={submit} aria-label="Change your automatic paper trading rule" data-testid="auto-exec-form">
      <label className="small row g8"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} data-testid="auto-exec-on" />Approve and paper-trade strong signals for me automatically</label>
      <Field id="ae-min" label="Minimum strength (1-100)" inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value)} error={m === null ? "a whole number from 1 to 100" : null} />
      <Field id="ae-max" label="Most automatic trades in a day (1-20)" inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value)} error={n === null ? "a whole number from 1 to 20" : null} />
      {on && <label className="small row g8"><input type="checkbox" className="confirm-box" checked={sure} onChange={(e) => setSure(e.target.checked)} data-testid="auto-exec-confirm" />I understand that signals at strength {m ?? "…"} and above will be approved and paper-traded for me without asking, and that a strong signal can still lose.</label>}
      <div><Button type="submit" variant="primary" disabled={!ok}>{on ? "Save and turn on" : "Save (off)"}</Button></div>
      {set.error && <p className="small m-0" role="alert" data-testid="auto-exec-error">{set.error.status === 409 ? "Not saved: your rule changed since this page loaded. Reload it and decide again." : `Not saved: ${set.error.message}`}</p>}
    </form>
  );
}

/** The rule and its form (Capital & Risk). The confirmation is kept here: the form starts afresh for each new version. */
export function AutoExecutionCard() {
  const q = useAutoExecution(), [saved, setSaved] = useState<string | null>(null);
  if (q.isLoading) return <p className="small muted m-0">Loading…</p>;
  if (!q.data) return <Note tone="bad">Your automatic trading rule could not be loaded.</Note>;
  const d = q.data, cur = d.current;
  return (
    <div className="stack g14" data-testid="auto-exec">
      <KV2 label="Automatic paper trading" cols={1} items={[["Status", status(d)], ["Daily limit", cur ? <span className="num">{cur.maxTradesPerDay} a day</span> : <span className="muted">not set</span>], ["Used today", <span className="num">{d.usedToday}</span>], ["Mode", <span className="badge b-neutral">PAPER</span>]]} />
      <ul className="plain small m-0">{d.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      {saved && <p className="small m-0" role="status" data-testid="auto-exec-saved">{saved}</p>}
      <RuleForm key={cur?.version ?? 0} d={d} onSaved={setSaved} />
    </div>
  );
}

/** Settings: the rule in force only, and where to change it. */
export function AutoExecutionSummary() {
  const q = useAutoExecution();
  if (q.isLoading) return <p className="small muted m-0">Loading…</p>;
  if (!q.data) return <Note tone="bad">Your automatic trading rule could not be loaded.</Note>;
  const d = q.data;
  return (
    <div data-testid="auto-exec-summary">
      <KV2 label="Automatic paper trading" cols={1} items={[["Status", status(d)], ["Used today", <span className="num">{d.usedToday}</span>], ["Mode", <span className="badge b-neutral">PAPER</span>]]} />
      <Note tone={d.current?.enabled ? "ok" : "neutral"}>{d.current?.enabled ? "Strong signals are approved and paper-traded for you." : "You approve each signal yourself."} <Link href="/capital-risk#cr-a">Change it on Capital &amp; Risk</Link>.</Note>
    </div>
  );
}
