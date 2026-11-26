"use client";
import Link from "next/link";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { DECISION_HISTORY_LIMIT, useDecisionHistory } from "@/api/strategyHooks";
import type { DecisionRowT } from "@/api/strategyTypes";
import { WORKFLOW_STATES } from "@/lib/workflowStates";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { DecisionStatusBadge } from "@/ui/badges";
import { Banner, Button, PageHead } from "@/ui/primitives";
import { HomeTabs } from "@/components/desk/HomeTabs";
import { DataRegion } from "@/ui/state";
import { DataTable } from "@/ui/table";
import { Timeline, byDay, timeOf } from "@/ui/workstation";
import { Card, MetricStrip, TabPanels, WorkArea } from "@/ui/trading";
import { LoadedAt, Section, label } from "@/components/desk/parts";
import { Explain } from "@/ui/primitives";

/**
 * Decision History: the latest decisions (the API returns at most 200, newest first, and has NO offset, so there is no paging here and older decisions cannot be reached).
 * The state filter is the API's own parameter; the text filter only narrows the loaded rows. OUTCOME (the engine's eligibility verdict) and WORKFLOW STATE are separate columns and neither is an approval by itself.
 */
/** What the workflow state means for the human decision (the engine's verdict is a separate field). */
const HUMAN: Record<(typeof WORKFLOW_STATES)[number], string> = { PENDING: "Waiting for you", APPROVED: "Approved by you", REJECTED: "Rejected by you", EXPIRED: "Expired undecided", SUPERSEDED: "Superseded", CANCELLED: "Cancelled" };

export function DecisionsScreen() {
  const router = useRouter(), path = usePathname(), params = useSearchParams();
  const state = WORKFLOW_STATES.find((s) => s === params.get("state")), [text, setText] = useState("");
  const q = useDecisionHistory(state ? { state } : {});
  const all = useMemo(() => q.data?.decisions ?? [], [q.data]), needle = text.trim().toLowerCase();
  const rows = useMemo(() => (needle ? all.filter((d) => `${d.outcome} ${d.explanation.headline}`.toLowerCase().includes(needle)) : all), [all, needle]);
  const dataState = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: all.length === 0, privateRoute: true });
  const setState = (v: string): void => { const n = new URLSearchParams(params.toString()); if (v) n.set("state", v); else n.delete("state"); const s = n.toString(); router.replace(s ? `${path}?${s}` : path); };
  return (
    <>
      <HomeTabs current="activity" />
      <PageHead eyebrow="Research workspace" title="Decision history" subtitle="Every decision on your account and how it ended." status={<span className="badge b-neutral">Read-only</span>} actions={<Link className="btn" href="/approvals">Approval Center</Link>}><p>Your decisions and how each one stands. Read-only: nothing on this screen approves, rejects, cancels or places anything.</p></PageHead>
      <div className="grid">
        <Banner tone="info" label="PAPER">A QUALIFIED outcome is an eligibility verdict, not an approval.</Banner>
        <MetricStrip label="Loaded decisions by state" items={WORKFLOW_STATES.map((w) => ({ label: HUMAN[w], value: q.data ? <span className="num">{all.filter((d) => d.workflowState === w).length}</span> : <span className="muted">—</span>, sub: label(w).toLowerCase(), tone: w === "PENDING" && all.some((d) => d.workflowState === "PENDING") ? "warn" as const : "default" as const }))} />
        <div className="fbar">
            <form className="cluster end" onSubmit={(e) => e.preventDefault()} aria-label="Decision filters">
          <div className="field"><label htmlFor="d-state">Workflow state</label>
            <select id="d-state" className="input" value={state ?? ""} onChange={(e) => setState(e.target.value)}><option value="">Any state</option>{WORKFLOW_STATES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></div>
          <div className="field"><label htmlFor="d-text">Find in loaded rows</label>
            <input id="d-text" className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Outcome or headline" autoComplete="off" maxLength={40} /><div className="xs muted">Narrows the {all.length} loaded rows only; it does not search the backend.</div></div>
          {(state || text) && <Button onClick={() => { setText(""); router.replace(path); }}>Clear filters</Button>}
        </form>
        </div>
        <WorkArea railLabel="How to read a decision" rail={<>
          <Section id="dh-k" title="Verdict is not approval">
            <dl className="kv small">
              <dt>Engine verdict</dt><dd>eligibility (QUALIFIED, NO TRADE…)</dd>
              <dt>Your decision</dt><dd>the workflow state</dd>
              <dt>Paper order</dt><dd>a separate request</dd>
            </dl>
            <p className="xs muted m-0 mt-2">Evidence references, linked paper orders and the full timeline are on each decision.</p>
          </Section>
        </>} main={
          <Card title="Your decisions" count={q.data ? rows.length : undefined} actions={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
            <TabPanels label="Decision views" tabs={[
              { id: "table", title: "Table", content: <>
          <Explain className="small m-0 mb-3">Showing the latest decisions, up to {DECISION_HISTORY_LIMIT}, newest first. The API has no paging, so older decisions are not reachable from this screen.{all.length >= DECISION_HISTORY_LIMIT && <> <b>The limit of {DECISION_HISTORY_LIMIT} was reached, so older decisions exist that are not shown.</b></>}</Explain>
          <DataRegion state={dataState} what="decisions" deniedNote="Decision history is private to a trading account and is not available to this sign-in." emptyHint={state ? "No decisions in this state. Clear the filter to see more." : "No decisions have been recorded for you yet."} onRetry={() => void q.refetch()}>
            {rows.length === 0 ? <p className="muted" role="status">No loaded row matches “{text}”. Clear the text filter.</p> : (
              <DataTable<DecisionRowT> wide caption="Decisions" rows={rows} rowKey={(d) => d.id} columns={[
                { key: "c", header: "Created", render: (d) => <><Link href={`/decisions/${d.id}`}><b>{formatIst(d.createdAt)}</b></Link><span className="only-phone mt-1"><DecisionStatusBadge state={d.workflowState} /> <span className="xs muted">{label(d.outcome)}</span></span></> },
                { key: "s", header: "Workflow state", render: (d) => <DecisionStatusBadge state={d.workflowState} /> },
                { key: "o", header: "Outcome", hideOnMobile: true, render: (d) => <span className="badge b-neutral" title="The engine's eligibility verdict. It is not an approval.">{label(d.outcome)}</span> },
                { key: "h", header: "Headline", wrap: true, hideOnMobile: true, render: (d) => d.explanation.headline },
                { key: "u", header: "Valid until", hideOnMobile: true, render: (d) => <span className="xs">{formatIst(d.validUntil)}</span> },
                { key: "i", header: "Invalidated", hideOnMobile: true, render: (d) => d.invalidated ? <span className="badge b-na" title={`Invalidated ${formatIst(d.invalidated.at)}`}>{label(d.invalidated.reasonCode)}</span> : <span className="muted">no</span> },
                { key: "k", header: "Candidate", hideOnMobile: true, render: (d) => <Link href={`/opportunities/${d.candidateId}`}>Open candidate</Link> },
              ]} />
            )}
          </DataRegion>
              </> },
              { id: "timeline", title: "Timeline by day", content: <>
            {q.data && rows.length > 0 ? <Timeline label="Decisions by day" groups={byDay(rows.slice(0, 40), (d) => formatIst(d.createdAt)).map((g) => ({ day: g.day, items: g.rows.map((d) => ({
              key: d.id, time: timeOf(formatIst(d.createdAt)).replace(" IST", ""), tone: d.workflowState === "PENDING" ? "accent" as const : d.invalidated ? "warn" as const : "neutral" as const,
              title: <Link href={`/decisions/${d.id}`}>{d.explanation.headline}</Link>,
              meta: <><span>Engine verdict <span className="badge b-neutral">{label(d.outcome)}</span></span><span>Your decision <DecisionStatusBadge state={d.workflowState} /></span>{d.invalidated && <span className="badge b-na">invalidated: {label(d.invalidated.reasonCode)}</span>}{d.supersedesId && <Link href={`/decisions/${d.supersedesId}`}>supersedes an earlier decision</Link>}</>,
            })) }))} /> : <p className="small muted m-0" role="status">{q.isLoading ? "Loading…" : "Nothing to show for these filters."}</p>}
            {rows.length > 40 && <p className="xs muted m-0 mt-2">The timeline shows the newest 40; every loaded row is in the table below.</p>}
              </> },
            ]} />
          </Card>
        } />
        <p className="small muted">Post-trade outcomes are not shown here: the link between a decision and its recorded outcome is not verified yet. Strategy performance lives in <Link href="/insights">Learning Insights</Link>.</p>
      </div>
    </>
  );
}
