"use client";
import { useState } from "react";
import { useApproveEmergencyPolicy, useEmergencyPolicy } from "@/api/emergencyPolicyHooks";
import { EMERGENCY_ACTION_CHOICES, EMERGENCY_MODE_CHOICES, type EmergencyActionT, type EmergencyModeT, type EmergencyPolicyT } from "@/api/emergencyPolicyTypes";
import { formatIst } from "@/lib/format";
import { deriveState } from "@/state/dataState";
import { Banner, Button, Field, PageHead } from "@/ui/primitives";
import { DataRegion } from "@/ui/state";
import { DataTable } from "@/ui/table";
import { Card, WorkArea } from "@/ui/trading";

export const MODE_TEXT: Record<EmergencyModeT, string> = { KILL_SWITCH: "Kill switch on", DAILY_LOSS_HALT: "A trader's daily-loss halt", DRAWDOWN_HALT: "A trader's drawdown halt" };
export const ACTION_TEXT: Record<EmergencyActionT, string> = { LEAVE_PROTECTION: "Leave protection as it is", TIGHTEN_TO_BREAKEVEN: "Stop to breakeven (in profit only)", CLOSE_ALL: "Close every open position" };
type Policy = NonNullable<EmergencyPolicyT["current"]>;

/**
 * Phase 9 step 37 (EX-12): what happens to OPEN paper positions in an emergency, decided by the owner. With no policy, an emergency changes nothing (it is reported and alerted). A new version
 * is approved here with a reason; the screen sends the version it showed, so a policy someone else changed meanwhile is never overwritten.
 */
export function EmergencyPolicyScreen() {
  const q = useEmergencyPolicy(), d = q.data, approve = useApproveEmergencyPolicy(); // the write lives here: the approval card is re-created for each new version, its result must outlive it
  return (
    <>
      <PageHead eyebrow="Monitoring" title="Emergency policy" art="system-health" subtitle="What happens to open paper positions when the kill switch is on or a trader's loss halt is in force." />
      <WorkArea railLabel="How this works" rail={<>
        <Card title="How this works" testId="emergency-about">
          <ul className="checklist small">{(d?.notes ?? []).map((n) => <li key={n}>{n}</li>)}</ul>
        </Card>
        <Card title="The modes" testId="emergency-modes-meaning">
          <dl className="kv stack small">{EMERGENCY_MODE_CHOICES.map((m) => <div key={m}><dt>{MODE_TEXT[m]}</dt><dd>{d?.modeMeaning[m] ?? ""}</dd></div>)}</dl>
        </Card>
      </>} main={
        <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: false })} what="the emergency policy" onRetry={() => void q.refetch()}>
          {d && <>
            {d.status === "POLICY_MISSING" ? (
              <Banner tone="warn" label="No emergency policy">
                <span data-testid="emergency-missing">No policy has been approved. In an emergency TWINS changes nothing: each open position keeps its own stop, targets and time exits, and the emergency is reported as POLICY_MISSING and alerted.</span>
              </Banner>
            ) : null}
            <Card title="In force now" testId="emergency-current">
              <p className="small m-0 mb-2" data-testid="emergency-kill-switch">Kill switch: {d.killSwitchActive === null ? "could not be read" : d.killSwitchActive ? <b>ON</b> : "off"}.</p>
              <DataTable caption="What each emergency does to open positions" rows={d.modes} rowKey={(m) => m.mode} columns={[
                { key: "m", header: "When", render: (m) => <b>{MODE_TEXT[m.mode]}</b> },
                { key: "a", header: "Open positions", render: (m) => (m.action ? <span data-testid={`emergency-action-${m.mode}`}>{ACTION_TEXT[m.action]}</span> : <span className="muted" data-testid={`emergency-action-${m.mode}`}>nothing is changed (no policy)</span>) },
              ]} />
              {d.current && <p className="xs muted m-0 mt-2">Version {d.current.version}, approved {formatIst(d.current.approvedAt)}{d.current.approvedByMe ? " by you" : ""}: {d.current.note}</p>}
            </Card>
            {approve.isSuccess && <p className="small m-0" role="status" data-testid="emergency-approved">Version {approve.data.policy.version} is in force. The monitor applies it on its next run.</p>}
            <ApproveCard key={d.current?.version ?? 0} d={d} approve={approve} />
            <DataTable<Policy> caption="Versions" rows={d.history} rowKey={(p) => String(p.version)} columns={[
              { key: "v", header: "Version", align: "right", render: (p) => <span className="num">{p.version}</span> }, { key: "t", header: "Approved", render: (p) => `${formatIst(p.approvedAt)}${p.approvedByMe ? " (you)" : ""}` },
              ...EMERGENCY_MODE_CHOICES.map((m) => ({ key: m, header: MODE_TEXT[m], hideOnMobile: true, render: (p: Policy) => ACTION_TEXT[p.actions[m]] })),
              { key: "n", header: "Why", render: (p) => p.note },
            ]} />
          </>}
        </DataRegion>
      } />
    </>
  );
}

function ApproveCard({ d, approve }: { d: EmergencyPolicyT; approve: ReturnType<typeof useApproveEmergencyPolicy> }) {
  const seen = d.current?.version ?? 0;
  const [choice, setChoice] = useState<Partial<Record<EmergencyModeT, EmergencyActionT>>>(() => ({ ...(d.current?.actions ?? {}) }));
  const [note, setNote] = useState(""), [sure, setSure] = useState(false);
  const complete = EMERGENCY_MODE_CHOICES.every((m) => choice[m]), ok = complete && note.trim().length >= 10 && sure && !approve.isPending;
  const submit = (e: React.FormEvent) => {
    e.preventDefault(); if (!ok) return;
    approve.mutate({ actions: { KILL_SWITCH: choice.KILL_SWITCH as EmergencyActionT, DAILY_LOSS_HALT: choice.DAILY_LOSS_HALT as EmergencyActionT, DRAWDOWN_HALT: choice.DRAWDOWN_HALT as EmergencyActionT }, note: note.trim(), expectedVersion: seen });
  };
  return (
    <Card title={seen ? `Approve version ${seen + 1}` : "Approve the first policy"} testId="emergency-approve">
      <form className="stack g14 m-0" onSubmit={submit} aria-label="Approve an emergency policy">
        {EMERGENCY_MODE_CHOICES.map((m) => (
          <fieldset key={m} className="m-0"><legend className="small"><b>{MODE_TEXT[m]}</b></legend>
            <div className="row g8 wrap" role="radiogroup" aria-label={MODE_TEXT[m]}>
              {EMERGENCY_ACTION_CHOICES.map((a) => (
                <label key={a} className="small row g8"><input type="radio" name={`ep-${m}`} value={a} checked={choice[m] === a} onChange={() => setChoice((c) => ({ ...c, [m]: a }))} />{ACTION_TEXT[a]}</label>
              ))}
            </div>
            {choice[m] && <p className="xs muted m-0">{d.actionMeaning[choice[m] as EmergencyActionT]}</p>}
          </fieldset>
        ))}
        <Field id="ep-note" label="Why (10-300 characters)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        <label className="small row g8"><input type="checkbox" className="confirm-box" checked={sure} onChange={(e) => setSure(e.target.checked)} data-testid="emergency-confirm" />I approve this as the emergency-position policy for every trader's open paper positions.</label>
        <div><Button type="submit" variant="primary" disabled={!ok}>{seen ? `Approve version ${seen + 1}` : "Approve version 1"}</Button></div>
        {approve.error && <p className="small m-0" role="alert" data-testid="emergency-error">{approve.error.status === 409 ? "Not approved: the policy changed since this page loaded. Reload it and decide again." : `Not approved: ${approve.error.message}`}</p>}
      </form>
    </Card>
  );
}
