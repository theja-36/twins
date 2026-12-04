"use client";
/**
 * Emergency policy (classic src/components/admin/EmergencyPolicyScreen.tsx, Phase 9 step 37, EX-12): what happens to OPEN paper positions in an emergency, decided by the owner.
 * With no policy, an emergency changes nothing (it is reported and alerted). The approval form is the classic ApproveCard's logic line for line: the same hook
 * (useApproveEmergencyPolicy), an action required for EVERY mode, a reason of at least 10 characters after trimming, the same confirmation sentence, and the same body
 * { actions: { KILL_SWITCH, DAILY_LOSS_HALT, DRAWDOWN_HALT }, note, expectedVersion } carrying the version shown, so a policy changed meanwhile is never overwritten (409).
 */
import { useState } from "react";
import { useApproveEmergencyPolicy, useEmergencyPolicy } from "@/api/emergencyPolicyHooks";
import { EMERGENCY_ACTION_CHOICES, EMERGENCY_MODE_CHOICES, type EmergencyActionT, type EmergencyModeT, type EmergencyPolicyT } from "@/api/emergencyPolicyTypes";
import { formatIst } from "@/lib/format";
import { Async, Badge, Button, Callout, DataTable, EmptyState, Freshness, Grid, KeyValue, Panel, TextField } from "@/ds/components";
import { at } from "./parts";

/** The classic wording, unchanged (tests and the e2e suite find controls by it). */
export const MODE_TEXT: Record<EmergencyModeT, string> = { KILL_SWITCH: "Kill switch on", DAILY_LOSS_HALT: "A trader's daily-loss halt", DRAWDOWN_HALT: "A trader's drawdown halt" };
export const ACTION_TEXT: Record<EmergencyActionT, string> = { LEAVE_PROTECTION: "Leave protection as it is", TIGHTEN_TO_BREAKEVEN: "Stop to breakeven (in profit only)", CLOSE_ALL: "Close every open position" };
type Policy = NonNullable<EmergencyPolicyT["current"]>;

export function EmergencyPolicyTab() {
  const q = useEmergencyPolicy(), approve = useApproveEmergencyPolicy(); // the write lives here: the form is re-created for each new version, its result must outlive it
  return (
    <Async q={q}>{(d) => (
      <>
        {d.status === "POLICY_MISSING" ? (
          <Callout tone="warn"><div><strong>No emergency policy</strong>
            <div data-testid="emergency-missing">No policy has been approved. In an emergency TWINS changes nothing: each open position keeps its own stop, targets and time exits, and the emergency is reported as POLICY_MISSING and alerted.</div></div></Callout>
        ) : null}
        <Grid main>
          <div className="ds-grid">
            <Panel title="In force now" meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={900} />} actions={<Badge tone={d.status === "CONFIGURED" ? "ok" : "warn"}>{d.status === "CONFIGURED" ? `Version ${d.current?.version ?? "?"}` : "No policy"}</Badge>}>
              <div className="dc-stack" data-testid="emergency-current">
                <p className="dc-p" data-testid="emergency-kill-switch">Kill switch: {d.killSwitchActive === null ? "could not be read" : d.killSwitchActive ? <b>ON</b> : "off"}.</p>
                <DataTable caption="What each emergency does to open positions" rows={d.modes} rowKey={(m) => m.mode} columns={[
                  { key: "m", header: "When", render: (m) => <b>{MODE_TEXT[m.mode]}</b> },
                  { key: "a", header: "Open positions", render: (m) => (m.action ? <span data-testid={`emergency-action-${m.mode}`}>{ACTION_TEXT[m.action]}</span> : <span className="ds-muted" data-testid={`emergency-action-${m.mode}`}>nothing is changed (no policy)</span>) },
                ]} />
              </div>
              {d.current && <p className="dc-note">Version {d.current.version}, approved {formatIst(d.current.approvedAt)}{d.current.approvedByMe ? " by you" : ""}: {d.current.note}</p>}
            </Panel>
            {approve.isSuccess && <p className="dc-ok" role="status" data-testid="emergency-approved">Version {approve.data.policy.version} is in force. The monitor applies it on its next run.</p>}
            <ApproveForm key={d.current?.version ?? 0} d={d} approve={approve} />
            <Panel title="Versions" flush>
              <DataTable<Policy> caption="Versions" rows={d.history} rowKey={(p) => String(p.version)} empty={<EmptyState title="No version has been approved yet." />} columns={[
                { key: "v", header: "Version", num: true, render: (p) => p.version, sort: (p) => p.version },
                { key: "t", header: "Approved", render: (p) => `${formatIst(p.approvedAt)}${p.approvedByMe ? " (you)" : ""}`, sort: (p) => p.approvedAt },
                ...EMERGENCY_MODE_CHOICES.map((m) => ({ key: m, header: MODE_TEXT[m], render: (p: Policy) => ACTION_TEXT[p.actions[m]] })),
                { key: "n", header: "Why", render: (p) => p.note },
              ]} />
            </Panel>
          </div>
          <div className="ds-grid">
            <Panel title="How this works"><ul className="dc-list" data-testid="emergency-about">{d.notes.map((n) => <li key={n}>{n}</li>)}</ul></Panel>
            <Panel title="The modes"><div data-testid="emergency-modes-meaning"><KeyValue rows={EMERGENCY_MODE_CHOICES.map((m) => [MODE_TEXT[m], d.modeMeaning[m] ?? ""])} /></div></Panel>
          </div>
        </Grid>
      </>
    )}</Async>
  );
}

/** The classic ApproveCard, re-laid out: identical state, validation, body and messages. */
function ApproveForm({ d, approve }: { d: EmergencyPolicyT; approve: ReturnType<typeof useApproveEmergencyPolicy> }) {
  const seen = d.current?.version ?? 0;
  const [choice, setChoice] = useState<Partial<Record<EmergencyModeT, EmergencyActionT>>>(() => ({ ...(d.current?.actions ?? {}) }));
  const [note, setNote] = useState(""), [sure, setSure] = useState(false);
  const complete = EMERGENCY_MODE_CHOICES.every((m) => choice[m]), ok = complete && note.trim().length >= 10 && sure && !approve.isPending;
  const submit = (e: React.FormEvent) => {
    e.preventDefault(); if (!ok) return;
    approve.mutate({ actions: { KILL_SWITCH: choice.KILL_SWITCH as EmergencyActionT, DAILY_LOSS_HALT: choice.DAILY_LOSS_HALT as EmergencyActionT, DRAWDOWN_HALT: choice.DRAWDOWN_HALT as EmergencyActionT }, note: note.trim(), expectedVersion: seen });
  };
  return (
    <Panel title={seen ? `Approve version ${seen + 1}` : "Approve the first policy"}>
      <form className="dc-form" onSubmit={submit} aria-label="Approve an emergency policy" data-testid="emergency-approve">
        {EMERGENCY_MODE_CHOICES.map((m) => (
          <fieldset key={m} className="dc-fieldset"><legend className="dc-legend">{MODE_TEXT[m]}</legend>
            <div className="dc-radios" role="radiogroup" aria-label={MODE_TEXT[m]}>
              {EMERGENCY_ACTION_CHOICES.map((a) => (
                <label key={a} className="dc-radio"><input type="radio" name={`ep-${m}`} value={a} checked={choice[m] === a} onChange={() => setChoice((c) => ({ ...c, [m]: a }))} />{ACTION_TEXT[a]}</label>
              ))}
            </div>
            {choice[m] && <p className="dc-meaning">{d.actionMeaning[choice[m] as EmergencyActionT]}</p>}
          </fieldset>
        ))}
        <TextField id="ep-note" label="Why (10-300 characters)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        <label className="dc-check"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} data-testid="emergency-confirm" />I approve this as the emergency-position policy for every trader&apos;s open paper positions.</label>
        <div><Button type="submit" variant="primary" disabled={!ok}>{seen ? `Approve version ${seen + 1}` : "Approve version 1"}</Button></div>
        {approve.error && <p className="dc-err" role="alert" data-testid="emergency-error">{approve.error.status === 409 ? "Not approved: the policy changed since this page loaded. Reload it and decide again." : `Not approved: ${approve.error.message}`}</p>}
      </form>
    </Panel>
  );
}
