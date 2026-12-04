"use client";
/**
 * One decision (terminal version of /decisions/[id]; classic src/components/decisions/DecisionDetail.tsx). The engine's explanation as stored, with the OUTCOME (an eligibility verdict)
 * and the WORKFLOW STATE kept apart; the approve / reject / cancel actions through the approvals area's `DecideActions` (the classic write, line for line); the explicit paper-order request
 * through `DecisionExecution` (the classic ExecutionPanel write, line for line). Every figure comes from a hook; nothing here sizes, prices or places a broker order. Paper only.
 * FE-07: the progress reads the decision's linked paper orders and positions instead of a fixed "outcome link not verified".
 */
import Link from "next/link";
import { useState } from "react";
import type { Role } from "@twins/api-contracts";
import { useDecisionOrders, usePaperPositions } from "@/api/controlHooks";
import { useCandidate } from "@/api/hooks";
import { useDecisionDetail } from "@/api/strategyHooks";
import type { DecisionDetail as DecisionDetailT } from "@/api/strategyTypes";
import { formatDecimal, formatIst, formatMoney, formatQty } from "@/lib/format";
import { entryText, label, num, targetsText } from "@/components/desk/parts";
import { Badge, Callout, DataTable, EmptyState, ErrorState, Freshness, Grid, KeyValue, Loading, Metric, Metrics, ModePill, PageHeader, Panel, TabPanel, Tabs, Unavailable } from "@/ds/components";
import { DecideActions } from "../approvals/DecideActions";
import { StateBadge, VerdictBadge, mayOpen, mayOpenDetail } from "../approvals/shared";
import { iso } from "../opportunities/shared";
import { DecisionExecution } from "./DecisionExecution";
import { Comparables, PaperActivity, Progress, Provenance, TextList, TwinsPlan, progress } from "./DecisionRecords";
import "./detail.css";

type Decision = DecisionDetailT["decision"];
/** A research link is offered ONLY when the decision itself records both a research package and the same candidate in its verified provenance (classic rule). */
const linkedResearch = (d: Decision): boolean => d.explanation.provenance.researchPackageId !== null && d.explanation.provenance.candidateId === d.candidateId;

export function DecisionDetail({ id, role }: { id: string; role: Role }) {
  const q = useDecisionDetail(id), data = q.data, d = data?.decision, st = (q.error as { status?: number } | null)?.status;
  const back = mayOpen(role, "/decisions") ? { href: "/decisions", text: "← Decision history" } : mayOpen(role, "/approvals") ? { href: "/approvals", text: "← Approval Center" } : null;
  const links = (
    <div className="ds-toolbar">
      {back && <Link className="ds-btn ds-btn-sm ds-btn-ghost" href={back.href}>{back.text}</Link>}
      {d && mayOpenDetail(role, "/opportunities") && <Link className="ds-btn ds-btn-sm" href={`/opportunities/${d.candidateId}`}>Candidate detail</Link>}
      {d && linkedResearch(d) && mayOpenDetail(role, "/research") && <Link className="ds-btn ds-btn-sm" href={`/research/${d.candidateId}`} title="Opens the research for this candidate. It shows the candidate's latest package, which may be newer than the one this decision used.">Research workspace</Link>}
    </div>
  );
  return (
    <div className="dt-page" data-testid="decision-detail">
      <PageHeader title="Decision detail" subtitle={d ? <span className="dt-facts"><span>The rationale, risk assessment and evidence behind one decision. Paper only.</span><span>Valid until <strong>{formatIst(d.validUntil)}</strong></span><span>Created {formatIst(d.createdAt)}</span></span> : "The rationale, risk assessment and evidence behind one decision. Paper only."}
        meta={d ? <div className="dt-row"><StateBadge state={d.workflowState} /><VerdictBadge outcome={d.outcome} />{d.explanation.provenance.dataSource === "FIXTURE" && <Badge tone="warn">Contains test data</Badge>}<ModePill mode="PAPER" /></div> : <ModePill mode="PAPER" />}
        actions={links} />
      {q.isLoading ? <Loading /> : q.error && !data ? (
        st === 404 ? <EmptyState title="Decision not found">This decision does not exist, or it is not yours.</EmptyState>
          : st === 403 ? <Unavailable title="Not available" reason="This decision is not available to you." />
            : <ErrorState detail={(q.error as { message?: string }).message ?? "The service did not answer."} onRetry={() => void q.refetch()} />
      ) : d && data ? <>
        {q.error ? <Callout tone="warn"><strong>Showing the last loaded data.</strong> The latest refresh failed: {(q.error as { message?: string }).message ?? "the service did not answer"}.</Callout> : null}
        <Body data={data} role={role} updatedAt={q.dataUpdatedAt} />
      </> : <Loading />}
    </div>
  );
}

function Body({ data, role, updatedAt }: { data: DecisionDetailT; role: Role; updatedAt: number }) {
  const d = data.decision, x = d.explanation, s = d.stopLossValidation, z = d.permittedSize, pe = data.probabilityEvent ?? null, plan = data.twinsPlan ?? null, strength = data.strength ?? null;
  // FE-07: the linked paper records are read with the page (the same decision-filtered reads the classic Paper activity makes on request), so the progress states what exists.
  const orders = useDecisionOrders(d.id, true), positions = usePaperPositions({ decisionId: d.id }, true);
  const [tab, setTab] = useState<"timeline" | "paper" | "comparables" | "provenance">("timeline");
  return (
    <div className="dt-stack">
      {x.provenance.dataSource === "FIXTURE" && <Callout tone="warn"><strong>Contains test data.</strong> This decision was produced from synthetic fixture data, not a market.</Callout>}
      {d.invalidated && <Callout tone="bad"><strong>Invalidated.</strong> This decision was invalidated ({label(d.invalidated.reasonCode)}) on {formatIst(d.invalidated.at)}.</Callout>}
      <Grid main>
        <div className="dt-stack">
          <Trade d={d} />
          <Panel title="Where this decision stands" meta="from this decision's own records"><Progress steps={progress(d, data.approval, orders, positions)} /></Panel>
          <Panel title="Why this outcome" meta={<Freshness at={iso(updatedAt)} staleAfterSec={300} />}>
            <div className="dt-stack">
              <p className="ds-strong">{x.headline}</p>
              <div className="dt-cols">
                <div><h3 className="dt-h">Supporting</h3><TextList items={x.supporting} none="None recorded." /></div>
                <div><h3 className="dt-h">Contradictory</h3><TextList items={x.contradictory} none="None recorded." /></div>
                <div><h3 className="dt-h">Missing evidence</h3><TextList items={x.missing} none="None recorded." /></div>
                <div><h3 className="dt-h">Risk restrictions</h3><TextList items={x.riskRestrictions} none="None recorded." /></div>
              </div>
              <KeyValue rows={[["Size restriction", x.sizeRestriction ?? <span key="s" className="ds-muted">none stated</span>], ["Expiry", x.expiry]]} />
              <div className="dt-cols">
                <div><h3 className="dt-h">What would change it</h3><TextList items={x.whatWouldChange} none="None recorded." /></div>
                <div><h3 className="dt-h">Reassess when</h3><TextList items={x.reassess} none="None recorded." /></div>
                <div><h3 className="dt-h">Invalidated by</h3><TextList items={x.invalidatedBy} none="None recorded." /></div>
              </div>
              {x.reasons.length > 0 && <><h3 className="dt-h">Reasons</h3><DataTable caption="Reasons" rows={x.reasons} rowKey={(r) => `${r.code}${r.detail}`} columns={[{ key: "c", header: "Code", render: (r) => <code className="ds-mono">{r.code}</code> }, { key: "k", header: "Category", render: (r) => label(r.category) }, { key: "d", header: "Detail", render: (r) => r.detail }]} /></>}
              {x.restrictions.length > 0 && <><h3 className="dt-h">Restrictions</h3><DataTable caption="Restrictions" rows={x.restrictions} rowKey={(r) => `${r.code}${r.detail}`} columns={[{ key: "c", header: "Code", render: (r) => <code className="ds-mono">{r.code}</code> }, { key: "k", header: "Category", render: (r) => label(r.category) }, { key: "d", header: "Detail", render: (r) => r.detail }]} /></>}
            </div>
          </Panel>
          <Panel title="Decision records">
            <Tabs label="Decision records" value={tab} onChange={setTab} tabs={[{ id: "timeline", label: "Timeline", count: data.events.length }, { id: "paper", label: "Paper activity" }, { id: "comparables", label: "Comparables" }, { id: "provenance", label: "Provenance" }]} />
            <TabPanel id={tab}>
              <div className="dt-tabbody">
                {tab === "timeline" && <DataTable caption="Decision timeline" rows={data.events} rowKey={(e) => `${e.at}${e.toState}`} empty={<EmptyState title="No state changes are recorded." />} columns={[
                  { key: "a", header: "When", render: (e) => formatIst(e.at), sort: (e) => e.at }, { key: "f", header: "From", render: (e) => (e.fromState ? label(e.fromState) : "—") }, { key: "t", header: "To", render: (e) => label(e.toState) },
                  { key: "b", header: "By", render: (e) => e.actor }, { key: "r", header: "Reason", render: (e) => e.reason ?? "—" }]} />}
                {tab === "paper" && <PaperActivity orders={orders} positions={positions} />}
                {tab === "comparables" && <Comparables id={d.id} />}
                {tab === "provenance" && <Provenance d={d} approval={data.approval} canOpenDecision={mayOpenDetail(role, "/decisions")} />}
              </div>
            </TabPanel>
          </Panel>
        </div>
        <aside className="dt-stack" aria-label="Decision, size and checks">
          <Panel title="Your decision">
            <DecideActions d={d} />
            <p className="ds-xsmall ds-muted dt-mt" data-testid="paper-note">Paper only. A QUALIFIED outcome is an eligibility verdict, not an approval; approving or rejecting re-checks the risk controls and never places a broker order.</p>
          </Panel>
          {d.workflowState === "APPROVED" && !d.invalidated && <Panel title="Paper order"><DecisionExecution d={d} /></Panel>}
          <Panel title="Stop-loss validation">
            {s ? <KeyValue rows={[["Result", label(s.result)], ["Reason code", s.reasonCode ? <code key="c" className="ds-mono">{s.reasonCode}</code> : <span key="c" className="ds-muted">none</span>], ["Detail", s.detail ?? <span key="d" className="ds-muted">none</span>], ["Rule version", s.ruleVersion]]} /> : <p className="ds-small ds-muted">No stop-loss validation is recorded.</p>}
          </Panel>
          {pe && <Panel title="What a probability here would mean"><div data-testid="probability-event" className="dt-stack">
            <p className="ds-small">{pe.statement}</p>
            <KeyValue rows={[["Resolved by", pe.resolution], ["Probability", <span key="p" data-testid="probability-value">not estimated. {pe.probabilityReason}</span>]]} />
            <p className="ds-xsmall ds-muted">This defines the one event any probability about this decision would be about ({pe.version}). It is not a probability, and nothing on this page uses it to qualify, size or approve.</p>
          </div></Panel>}
          {strength && <Panel title="Signal strength"><div data-testid="signal-strength" className="dt-stack">
            <p className="ds-small"><span className="ds-num ds-strong">{strength.score}</span> of 100 <Badge>{strength.calibrationStatus === "CALIBRATED" ? "calibrated" : "not calibrated"}</Badge></p>
            <p className="ds-xsmall ds-muted">The strength the automatic rules compare with their minimum ({strength.model}). It is a strength, not a probability of profit: a strong signal can still lose.</p>
          </div></Panel>}
          {plan && <Panel title="TWINS plan"><TwinsPlan plan={plan} /></Panel>}
          <Panel title="Permitted size (as recorded)">
            {z ? <div className="dt-stack"><KeyValue rows={[["Lots", <span key="l" className="ds-num">{formatQty(z.lots)}</span>], ["Quantity", <span key="q" className="ds-num">{formatQty(z.quantity)}</span>], ["Maximum loss at stop", <span key="m" className="ds-num">{formatMoney(z.maxLossAtStop)}</span>], ["Risk per lot", <span key="r" className="ds-num">{formatMoney(z.riskPerLot)}</span>], ["Gross exposure", <span key="g" className="ds-num">{formatMoney(z.grossExposure)}</span>], ["Size multiplier", <span key="s" className="ds-num">{formatDecimal(z.sizeMultiplier)}</span>], ["Binding constraint", label(z.binding)]]} />
              <p className="ds-xsmall ds-muted">This screen calculates and changes no size: the size and the loss at the stop were calculated by the server from your capital, your risk policy and the instrument&apos;s charges. Approving re-checks them.</p></div>
              : <p className="ds-small ds-muted">No permitted size is recorded: this decision cannot be traded.</p>}
          </Panel>
        </aside>
      </Grid>
    </div>
  );
}

/** The trade this decision is about, from its candidate (read with the trader's own session; a candidate not shared with them is "not available", never guessed). */
function Trade({ d }: { d: Decision }) {
  const cq = useCandidate(d.candidateId), c = cq.data?.candidate, z = d.permittedSize;
  const contract = c && c.strike !== null && c.optionType ? `${c.strike} ${c.optionType}${c.expiry ? ` · ${c.expiry}` : ""}` : null;
  return (
    <Panel title="The trade" meta={<Freshness at={iso(cq.dataUpdatedAt)} staleAfterSec={300} />}>
      <div className="dt-stack" data-testid="decision-hero">
        {c ? <>
          <div className="dt-row"><Badge tone={c.side === "BUY" ? "ok" : "bad"}>{c.side === "BUY" ? "Buy" : "Sell"}</Badge><strong>{c.underlying}</strong><span className="ds-muted ds-small">{c.exchange}{contract ? ` · ${contract}` : ""}</span></div>
          <p className="ds-small ds-muted">{c.setup ? `${label(c.setup)} · ` : ""}{label(c.source)} · valid until <strong>{formatIst(d.validUntil)}</strong></p>
          <KeyValue rows={[["Entry", <span key="e" className="ds-num">{entryText(c)}</span>], ["Stop-loss", <span key="s" className="ds-num">{num(c.stopLoss)}</span>], ["Targets", <span key="t" className="ds-num">{targetsText(c.targets)}</span>]]} />
        </> : <p className="ds-small ds-muted" role="status">{cq.isLoading ? "Loading the trade…" : "The trade's instrument and levels are not available to you (its opportunity record could not be read)."}</p>}
        <Metrics label="Size and risk as recorded">
          <Metric label="Size" value={z ? `${formatQty(z.lots)} lot(s)` : null} sub={z ? `${formatQty(z.quantity)} units` : undefined} source="decision.permittedSize (server-calculated)" missingReason="no size: not tradable" />
          <Metric label="Maximum loss at stop" value={z ? formatMoney(z.maxLossAtStop) : null} sub="after charges, as sized" tone="down" source="decision.permittedSize.maxLossAtStop" missingReason="no size recorded" />
          <Metric label="Gross exposure" value={z ? formatMoney(z.grossExposure) : null} source="decision.permittedSize.grossExposure" missingReason="no size recorded" />
          <Metric label="Stop-loss check" value={d.stopLossValidation ? label(d.stopLossValidation.result) : null} sub={d.stopLossValidation?.ruleVersion} source="decision.stopLossValidation" missingReason="no validation recorded" />
        </Metrics>
      </div>
    </Panel>
  );
}
