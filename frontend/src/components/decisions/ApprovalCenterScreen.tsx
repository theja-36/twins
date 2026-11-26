"use client";
import Link from "next/link";
import { useState } from "react";
import { useDecisionHistory } from "@/api/strategyHooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { DecisionStatusBadge, ProvenanceBadge } from "@/ui/badges";
import { Banner, PageHead } from "@/ui/primitives";
import { HomeTabs } from "@/components/desk/HomeTabs";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { StepTrack } from "@/ui/workstation";
import { MetricStrip, WorkArea } from "@/ui/trading";
import { DecisionActions } from "./DecisionActions";
import { LoadedAt, Section, label } from "@/components/desk/parts";
import { Icon } from "@/ui/icons";

/** What approving does and does not do, as stated by the approval contract (server re-check, audit record, no broker order, no automatic paper order). */
const MEANING: ReadonlyArray<[string, string]> = [
  ["Re-checks the risk controls", "at the moment you act, on the server"],
  ["Records your decision", "in the audit ledger, with the time"],
  ["Places no broker order", "live trading is disabled"],
  ["Requests no paper order", "that is a separate step on the decision"],
  ["Rejecting needs a reason", "kept with the record"],
];

/**
 * Approval Center: the decisions waiting for the trader, each with approve and reject behind a confirmation dialog. The server re-checks ownership, state, expiry and risk at the moment of action, enforces idempotency
 * and keeps the audit record. Approval records a decision only: it never places a broker order and does not itself request a paper order.
 */
export function ApprovalCenterScreen() {
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null), q = useDecisionHistory({ state: "PENDING" }), rows = q.data?.decisions ?? [];
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: q.data !== undefined && rows.length === 0, privateRoute: true });
  return (
    <>
      <HomeTabs current="approvals" />
      <PageHead eyebrow="Trade" title="Approval Center" subtitle="Decisions waiting for you: read each one, then approve or reject it." status={<ProvenanceBadge kind="PAPER" />} facts={q.data ? <span><b>{rows.length}</b> awaiting your decision</span> : undefined} actions={<Link className="btn" href="/decisions">Decision history</Link>}>
        <p>Decisions waiting for you. Open one to read its rationale, risk assessment and evidence, then approve or reject it. Every action asks you to confirm.</p>
      </PageHead>
      <div className="grid">
        <MetricStrip label="Approval queue" items={[
          { label: "Awaiting your decision", value: q.data ? <span className="num">{rows.length}</span> : <span className="muted">—</span>, tone: rows.length ? "warn" : "default", testId: "ac-count" },
          { label: "Next to expire", value: rows.length ? <span className="small">{formatIst(rows.reduce((a, d) => (d.validUntil < a ? d.validUntil : a), rows[0]?.validUntil ?? ""))}</span> : <span className="muted small">nothing waiting</span>, sub: rows.length ? "decide before then" : undefined },
          { label: "What approval does", value: <span className="small">records your decision</span>, sub: "no broker order, no paper order", tone: "muted" },
        ]} />
        {note && <p role={note.ok ? "status" : "alert"} className="small m-0" data-testid="center-note"><b>{note.ok ? "Done. " : "Not done. "}</b>{note.text}</p>}
        <WorkArea railLabel="What approving means" rail={<>
          <Section id="ac-m" title="What approving does">
            <ul className="checklist small">{MEANING.map(([t, d]) => <li key={t}><span className="ck" aria-hidden="true"><Icon name="check" /></span><span><b>{t}</b><span className="muted">{d}</span></span></li>)}</ul>
            <Banner tone="info" label="APPROVAL">Approving records your decision after the risk controls are re-checked, and never places a broker order or requests a paper order.</Banner>
          </Section>
          <p className="small muted m-0">Every past decision, including approved and rejected ones, is on <Link href="/decisions">Decision History</Link>.</p>
        </>} main={<>
          <Section id="ac-q" title="Awaiting your decision" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
            <DataRegion state={state} what="pending decisions" deniedNote="Approvals are private to a trading account and are not available to this sign-in." emptyHint="Nothing is waiting for your decision." onRetry={() => void q.refetch()}>
              <DataTable wide caption="Decisions awaiting approval" rows={rows} rowKey={(d) => d.id} columns={[
                { key: "h", header: "Decision", wrap: true, render: (d) => <><Link href={`/decisions/${d.id}`}><b>{formatIst(d.createdAt)}</b></Link><div className="small tx2">{d.explanation.headline}</div></> },
                { key: "s", header: "State", render: (d) => <DecisionStatusBadge state={d.workflowState} /> },
                { key: "o", header: "Verdict", hideOnMobile: true, render: (d) => <span title="The engine's eligibility verdict, not an approval">{label(d.outcome)}</span> },
                { key: "u", header: "Valid until", render: (d) => <span className="xs">{formatIst(d.validUntil)}</span> },
                { key: "a", header: "Action", render: (d) => <DecisionActions d={d} onResult={setNote} /> },
                { key: "k", header: "Candidate", hideOnMobile: true, render: (d) => <Link href={`/opportunities/${d.candidateId}`}>Open candidate</Link> },
              ]} />
            </DataRegion>
          </Section>
          <StepTrack label="Where approval sits" steps={[
            { name: "Research", state: "done", note: "evidence, not a decision" },
            { name: "Eligibility verdict", state: "done", note: "the engine's outcome, not an approval" },
            { name: "Your approval", state: "current", note: "only a human approves" },
            { name: "Paper order", state: "todo", note: "requested separately" },
            { name: "Position and outcome", state: "todo", note: "simulated" },
          ]} />
        </>} />
      </div>
    </>
  );
}
