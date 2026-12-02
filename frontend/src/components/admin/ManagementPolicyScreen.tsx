"use client";
import { useState } from "react";
import { useApproveManagementPolicy, useManagementPolicy } from "@/api/managementPolicyHooks";
import { ON_INVALIDATION_CHOICES, ON_REVIEW_FAIL_CHOICES, ON_REVIEW_PASS_CHOICES, type ManagementPolicyT } from "@/api/managementPolicyTypes";
import { formatIst } from "@/lib/format";
import { deriveState } from "@/state/dataState";
import { Banner, Button, Field, PageHead } from "@/ui/primitives";
import { DataRegion } from "@/ui/state";
import { DataTable } from "@/ui/table";
import { Card, WorkArea } from "@/ui/trading";

type Rules = NonNullable<ManagementPolicyT["rules"]>;
type Policy = NonNullable<ManagementPolicyT["current"]>;
export const PASS_TEXT: Record<Rules["onReviewPass"], string> = { NONE: "Keep the fixed rules", BREAKEVEN: "Stop to the entry", LOCK_R: "Lock in part of the risk" };
export const FAIL_TEXT: Record<Rules["onReviewFail"], string> = { HOLD_UNDER_RULES: "Keep the fixed rules", EXIT_REMAINING: "Exit what remains" };
export const INVALIDATION_TEXT: Record<Rules["onInvalidation"], string> = { ALERT_ONLY: "Alert only", EXIT_REMAINING: "Exit what remains" };
const summary = (r: Rules): string => `passed review: ${PASS_TEXT[r.onReviewPass].toLowerCase()}${r.lockR ? ` (${r.lockR}R)` : ""}; failed review: ${FAIL_TEXT[r.onReviewFail].toLowerCase()}; invalidation: ${INVALIDATION_TEXT[r.onInvalidation].toLowerCase()}; minimum time left: ${r.minMinutesLeft === null ? "not checked" : `${r.minMinutesLeft} min`}`;

/**
 * Phase 9 step 38 (EX-06, RE-06): what TWINS may do to an open paper position at each target's continuation review and on a thesis invalidation, decided by the owner. A version binds the positions
 * opened after it; with none, the fixed rules alone manage every position. The screen sends the version it showed, so a policy someone else changed meanwhile is never overwritten.
 */
export function ManagementPolicyScreen() {
  const q = useManagementPolicy(), d = q.data, approve = useApproveManagementPolicy();
  return (
    <>
      <PageHead eyebrow="Monitoring" title="Management policy" art="strategy-learning" subtitle="What TWINS may do to an open paper position when a target is reached and its thesis is re-checked." />
      <WorkArea railLabel="How this works" rail={<>
        <Card title="How this works" testId="mgmt-about"><ul className="checklist small">{(d?.notes ?? []).map((n) => <li key={n}>{n}</li>)}</ul></Card>
        <Card title="The review's checks" testId="mgmt-checks"><dl className="kv stack small">{d && Object.entries(d.meaning.checks).map(([k, v]) => <div key={k}><dt>{k === "THESIS_INTACT" ? "Thesis intact" : "Time left"}</dt><dd>{v}</dd></div>)}</dl></Card>
      </>} main={
        <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: false })} what="the management policy" onRetry={() => void q.refetch()}>
          {d && <>
            {d.status === "FIXED_RULES_ONLY" ? <Banner tone="info" label="Fixed rules only"><span data-testid="mgmt-none">No management policy has been approved. Every position is managed by the fixed rules: half booked at the first target, the stop to breakeven after it, and a one-risk trail.</span></Banner> : null}
            <Card title="New positions bind" testId="mgmt-current">
              {d.current ? <p className="small m-0" data-testid="mgmt-rules">Version {d.current.version}: {summary(d.current.rules)}.</p> : <p className="small m-0" data-testid="mgmt-rules">The fixed rules only.</p>}
              {d.current && <p className="xs muted m-0 mt-2">Approved {formatIst(d.current.approvedAt)}{d.current.approvedByMe ? " by you" : ""}: {d.current.note}</p>}
            </Card>
            {approve.isSuccess && <p className="small m-0" role="status" data-testid="mgmt-approved">Version {approve.data.policy.version} is approved. Positions opened from now on are bound to it; open positions keep theirs.</p>}
            <ApproveCard key={d.current?.version ?? 0} d={d} approve={approve} />
            <DataTable<Policy> caption="Versions" rows={d.history} rowKey={(p) => String(p.version)} columns={[
              { key: "v", header: "Version", align: "right", render: (p) => <span className="num">{p.version}</span> }, { key: "t", header: "Approved", render: (p) => `${formatIst(p.approvedAt)}${p.approvedByMe ? " (you)" : ""}` },
              { key: "r", header: "Rules", wrap: true, render: (p) => summary(p.rules) }, { key: "n", header: "Why", hideOnMobile: true, render: (p) => p.note },
            ]} />
          </>}
        </DataRegion>
      } />
    </>
  );
}

function Choice<T extends string>({ name, legend, value, options, text, onChange, meaning }: { name: string; legend: string; value: T | null; options: readonly T[]; text: Record<T, string>; onChange: (v: T) => void; meaning: Record<T, string> }) {
  return (
    <fieldset className="m-0"><legend className="small"><b>{legend}</b></legend>
      <div className="row g8 wrap" role="radiogroup" aria-label={legend}>{options.map((o) => <label key={o} className="small row g8"><input type="radio" name={name} value={o} checked={value === o} onChange={() => onChange(o)} />{text[o]}</label>)}</div>
      {value && <p className="xs muted m-0">{meaning[value]}</p>}
    </fieldset>
  );
}

function ApproveCard({ d, approve }: { d: ManagementPolicyT; approve: ReturnType<typeof useApproveManagementPolicy> }) {
  const seen = d.current?.version ?? 0, cur = d.current?.rules;
  const [pass, setPass] = useState<Rules["onReviewPass"] | null>(cur?.onReviewPass ?? null), [fail, setFail] = useState<Rules["onReviewFail"] | null>(cur?.onReviewFail ?? null), [inv, setInv] = useState<Rules["onInvalidation"] | null>(cur?.onInvalidation ?? null);
  const [lockR, setLockR] = useState(cur?.lockR ?? "0.5"), [minutes, setMinutes] = useState(cur?.minMinutesLeft === null || cur?.minMinutesLeft === undefined ? "" : String(cur.minMinutesLeft)), [note, setNote] = useState(""), [sure, setSure] = useState(false);
  const lockOk = pass !== "LOCK_R" || /^(0\.\d{1,2}|1(\.0{1,2})?)$/.test(lockR) && Number(lockR) > 0, minOk = minutes === "" || (/^\d{1,4}$/.test(minutes) && Number(minutes) >= 1 && Number(minutes) <= 1440);
  const ok = !!pass && !!fail && !!inv && lockOk && minOk && note.trim().length >= 10 && sure && !approve.isPending;
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (!ok || !pass || !fail || !inv) return; approve.mutate({ rules: { onReviewPass: pass, lockR: pass === "LOCK_R" ? lockR : null, onReviewFail: fail, onInvalidation: inv, minMinutesLeft: minutes === "" ? null : Number(minutes) }, note: note.trim(), expectedVersion: seen }); };
  return (
    <Card title={seen ? `Approve version ${seen + 1}` : "Approve the first policy"} testId="mgmt-approve">
      <form className="stack g14 m-0" onSubmit={submit} aria-label="Approve a management policy">
        <Choice name="mp-pass" legend="When the review passes" value={pass} options={ON_REVIEW_PASS_CHOICES} text={PASS_TEXT} onChange={setPass} meaning={d.meaning.onReviewPass} />
        {pass === "LOCK_R" && <Field id="mp-lock" label="Share of the initial risk to lock in (0.01 to 1)" value={lockR} onChange={(e) => setLockR(e.target.value)} error={lockOk ? null : "a number above 0 and at most 1, two decimals at most"} />}
        <Choice name="mp-fail" legend="When the review fails" value={fail} options={ON_REVIEW_FAIL_CHOICES} text={FAIL_TEXT} onChange={setFail} meaning={d.meaning.onReviewFail} />
        <Choice name="mp-inv" legend="When the thesis is invalidated" value={inv} options={ON_INVALIDATION_CHOICES} text={INVALIDATION_TEXT} onChange={setInv} meaning={d.meaning.onInvalidation} />
        <Field id="mp-min" label="Minimum minutes left to the holding deadline (blank: not checked)" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} error={minOk ? null : "whole minutes from 1 to 1440"} />
        <Field id="mp-note" label="Why (10-300 characters)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        <label className="small row g8"><input type="checkbox" className="confirm-box" checked={sure} onChange={(e) => setSure(e.target.checked)} data-testid="mgmt-confirm" />I approve this as the management policy for paper positions opened from now on.</label>
        <div><Button type="submit" variant="primary" disabled={!ok}>{seen ? `Approve version ${seen + 1}` : "Approve version 1"}</Button></div>
        {approve.error && <p className="small m-0" role="alert" data-testid="mgmt-error">{approve.error.status === 409 ? "Not approved: the policy changed since this page loaded. Reload it and decide again." : `Not approved: ${approve.error.message}`}</p>}
      </form>
    </Card>
  );
}
