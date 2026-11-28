"use client";
import Link from "next/link";
import { useState } from "react";
import { useDecisionOrders, usePaperPositions } from "@/api/controlHooks";
import { useCandidate } from "@/api/hooks";
import { Card, MetricStrip, TabPanels, TradeIdentity, TradeLevels, WorkArea } from "@/ui/trading";
import { DecisionActions } from "./DecisionActions";
import { ExecutionPanel } from "./ExecutionPanel";
import { useDecisionComparables, useDecisionDetail } from "@/api/strategyHooks";
import type { DecisionDetail as DecisionDetailT } from "@/api/strategyTypes";
import { ApiError, deriveState } from "@/state/dataState";
import { formatDecimal, formatIst, formatMoney, formatQty } from "@/lib/format";
import { DecisionStatusBadge, OrderStatusBadge, PnlValue, PositionStatusBadge, PriceValue, ProvenanceBadge, QtyValue } from "@/ui/badges";
import { Banner, Button, PageHead } from "@/ui/primitives";
import { CheckGroup, Facts, StepTrack, type StepState } from "@/ui/workstation";
import { DataRegion, PlannedPanel } from "@/ui/state";
import { DataTable } from "@/ui/table";
import { LoadedAt, Section, label } from "@/components/desk/parts";
import { Explain } from "@/ui/primitives";

type Decision = DecisionDetailT["decision"];
const dash = "not provided";
/** A research link is offered ONLY when the decision itself records both a research package and the same candidate in its verified provenance. Nothing is inferred or constructed. */
const linkedResearch = (d: Decision): boolean => d.explanation.provenance.researchPackageId !== null && d.explanation.provenance.candidateId === d.candidateId;
function TextList({ items, none }: { items: readonly string[]; none: string }) { return items.length ? <ul className="small bullets">{items.map((t, i) => <li key={i}>{t}</li>)}</ul> : <p className="small muted m-0">{none}</p>; }

/** Where this decision stands, mapped from its own recorded state only: research linked or not, the engine's verdict, the human approval, then the paper order. Nothing is predicted. */
function lifecycle(d: Decision, approval: DecisionDetailT["approval"]): Array<{ name: string; state: StepState; note: string }> {
  const w = d.workflowState, approved = w === "APPROVED", pending = w === "PENDING";
  const appr: StepState = pending ? "current" : approved ? "done" : "stopped";
  return [
    { name: "Research", state: d.explanation.provenance.researchPackageId ? "done" : "na", note: d.explanation.provenance.researchPackageId ? "package linked" : "no package recorded" },
    { name: "Eligibility verdict", state: "done", note: `${label(d.outcome)} · not an approval` },
    { name: "Your approval", state: d.invalidated ? "stopped" : appr, note: d.invalidated ? "invalidated" : pending ? "waiting for you" : approved ? (approval ? `approved ${formatIst(approval.at)}` : "approved") : label(w).toLowerCase() },
    { name: "Paper order", state: approved && !d.invalidated ? "current" : "todo", note: approved && !d.invalidated ? "request it in the rail" : "after approval" },
    { name: "Position and outcome", state: "todo", note: "simulated; outcome link not verified" },
  ];
}

function Comparables({ id }: { id: string }) {
  const [asked, setAsked] = useState(false), q = useDecisionComparables(id, asked), c = q.data?.comparables;
  const st = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: c?.state === "AVAILABLE" && c.patterns.length === 0, privateRoute: true });
  return (
    <Section id="cmp-h" title="Comparables" aside={asked ? <LoadedAt updatedAt={q.dataUpdatedAt} /> : undefined}>
      {!asked ? (<><Explain className="small muted">Comparable past patterns are optional and are only read when you ask. They are research context, not a prediction and not an approval.</Explain><Button onClick={() => setAsked(true)}>Load comparables</Button></>) : (
        <DataRegion state={st} what="comparables" emptyHint="The backend answered, but it lists no comparable patterns for this decision." onRetry={() => void q.refetch()}>
          {c?.state === "NOT_AVAILABLE" && <PlannedPanel title="Comparables" kind="UNAVAILABLE">{label(c.reason)}: {c.detail}</PlannedPanel>}
          {c?.state === "AVAILABLE" && (<><dl className="kv"><dt>Verdict</dt><dd>{label(c.verdict)}</dd><dt>Version</dt><dd>{c.version}</dd><dt>Summary</dt><dd>{c.summary}</dd><dt>Note</dt><dd>{c.note}</dd></dl><h3 className="small">Pattern references</h3><ul className="small bullets">{c.patterns.map((p, i) => <li key={i}><code>{p}</code></li>)}</ul></>)}
        </DataRegion>
      )}
    </Section>
  );
}

/** Paper orders and positions that carry THIS decision's id, read only when asked; both use the API's own `decisionId` filter (every position records the decision it came from). */
function LinkedPaper({ id }: { id: string }) {
  const [asked, setAsked] = useState(false), oq = useDecisionOrders(id, asked), pq = usePaperPositions({ decisionId: id }, asked), orders = oq.data?.orders ?? [], positions = pq.data?.positions ?? [];
  const os = deriveState({ loading: oq.isLoading, error: oq.error, hasData: !!oq.data, empty: orders.length === 0, privateRoute: true });
  return (
    <Section id="lp-h" title="Linked paper orders and positions" aside={asked ? <LoadedAt updatedAt={oq.dataUpdatedAt} /> : undefined}>
      {!asked ? (<><Explain className="small muted">The simulated orders and positions that carry this decision's id are read only when you ask. They are paper records, not broker activity.</Explain><Button onClick={() => setAsked(true)}>Load linked paper activity</Button></>) : (
        <>
          <Explain className="small muted">Orders and positions both use the API's own filter by this decision (the latest 200 rows of each).</Explain>
          <p className="small muted m-0">The paper result of these positions is under Post-trade outcome.</p>
          <DataRegion state={os} what="linked orders" emptyHint="No simulated order carries this decision's id in the rows loaded." onRetry={() => void oq.refetch()}>
            <DataTable wide caption="Linked paper orders" rows={orders} rowKey={(o) => o.id} columns={[
              { key: "p", header: "Purpose", render: (o) => label(o.purpose) }, { key: "s", header: "Side", render: (o) => o.side }, { key: "st", header: "Status", render: (o) => <OrderStatusBadge status={o.status} /> },
              { key: "q", header: "Quantity", align: "right", render: (o) => <QtyValue value={o.quantity} /> }, { key: "f", header: "Filled", align: "right", render: (o) => <QtyValue value={o.filledQuantity} /> },
              { key: "a", header: "Avg fill price", align: "right", render: (o) => (o.avgFillPrice === null ? <span className="muted">no fill yet</span> : <PriceValue value={o.avgFillPrice} />) }, { key: "c", header: "Created", render: (o) => <span className="xs">{formatIst(o.createdAt)}</span> },
            ]} />
          </DataRegion>
          {pq.data && (positions.length === 0 ? <p className="small muted mt-2.5" role="status">No paper position carries this decision's id.</p> : (
            <DataTable wide caption="Linked paper positions" rows={positions} rowKey={(p) => p.id} columns={[
              { key: "i", header: "Instrument", render: (p) => <b>{p.instrument}</b> }, { key: "st", header: "Status", render: (p) => <PositionStatusBadge status={p.status} /> }, { key: "q", header: "Quantity", align: "right", render: (p) => <QtyValue value={p.quantity} /> },
              { key: "sl", header: "Stop-loss", align: "right", render: (p) => <PriceValue value={p.stopLoss} /> }, { key: "r", header: "Realised", align: "right", render: (p) => <PnlValue value={p.realizedPnl} /> },
            ]} />
          ))}
        </>
      )}
    </Section>
  );
}

/** The trade this decision is about, from its candidate (read with the trader's own session; a candidate not shared with them is "not available", never guessed). */
function TradeHero({ d }: { d: Decision }) {
  const cq = useCandidate(d.candidateId), c = cq.data?.candidate, z = d.permittedSize;
  const contract = c && c.strike !== null && c.optionType ? `${c.strike} ${c.optionType}${c.expiry ? ` · ${c.expiry}` : ""}` : null;
  return (
    <Card title="The trade" testId="decision-hero" actions={<LoadedAt updatedAt={cq.dataUpdatedAt} />}>
      <div className="hero">
        {c ? <TradeIdentity side={c.side} instrument={c.underlying} exchange={c.exchange} contract={contract} status={<><DecisionStatusBadge state={d.workflowState} /><span className="badge b-neutral">{label(d.outcome)}</span></>}
            meta={<>{c.setup ? `${label(c.setup)} · ` : ""}{label(c.source)} · valid until <b>{formatIst(d.validUntil)}</b></>} />
          : <p className="small muted m-0" role="status">{cq.isLoading ? "Loading the trade…" : "The trade's instrument and levels are not available to you (its opportunity record could not be read)."}</p>}
        {c && <TradeLevels side={c.side} entryLow={c.entryLow} entryHigh={c.entryHigh} stopLoss={c.stopLoss} targets={c.targets} caption="Entry, stop and targets" />}
        <MetricStrip label="Size and risk as recorded" items={[
          { label: "Size", value: z ? <span className="num">{formatQty(z.lots)} lot(s)</span> : "—", sub: z ? `${formatQty(z.quantity)} units` : "no size: not tradable", tone: z ? "default" : "muted", testId: "hero-size" },
          { label: "Maximum loss at stop", value: z ? formatMoney(z.maxLossAtStop) : "—", sub: "after charges, as sized", tone: z ? "neg" : "muted", testId: "hero-maxloss" },
          { label: "Gross exposure", value: z ? formatMoney(z.grossExposure) : "—", tone: z ? "default" : "muted" },
          { label: "Stop-loss check", value: d.stopLossValidation ? label(d.stopLossValidation.result) : "—", sub: d.stopLossValidation?.ruleVersion ?? undefined, tone: d.stopLossValidation?.result === "VALID" ? "pos" : d.stopLossValidation ? "warn" : "muted" },
        ]} />
      </div>
    </Card>
  );
}

const LEVEL_TEXT: Record<"PARTIAL_EXIT" | "REVIEW_CHECKPOINT" | "HARD_EXIT_OBJECTIVE", string> = { PARTIAL_EXIT: "partial exit", REVIEW_CHECKPOINT: "review checkpoint", HARD_EXIT_OBJECTIVE: "final exit objective" };
const CONT_TEXT: Record<"BOUND" | "WOULD_BIND" | "ABSENT", string> = { BOUND: "bound to this position", WOULD_BIND: "the version an execution now would bind", ABSENT: "none approved: the fixed rules only" };
/** PL-02 (Phase 9 step 39): the case's own plan (twins-plan-v1) beside the source's levels, which it never changes; every field is from a stored record or listed as absent. */
function TwinsPlanView({ plan }: { plan: NonNullable<DecisionDetailT["twinsPlan"]> }) {
  const s = plan.sourcePlan, c = plan.continuation;
  return (
    <div data-testid="twins-plan">
      <dl className="kv-compact">
        <dt>Source plan</dt><dd className="xs" data-testid="tp-source">entry {s.entry.kind}{s.entry.low !== null || s.entry.high !== null ? ` ${s.entry.low ?? "?"}${s.entry.high !== null && s.entry.high !== s.entry.low ? `–${s.entry.high}` : ""}` : ""} · stop {s.stop ?? "none"} · targets {s.targets.join(", ") || "none"}</dd>
        <dt>Entry</dt><dd className="xs">{plan.entry.permittedRange ? `only between ${plan.entry.permittedRange.low ?? "?"} and ${plan.entry.permittedRange.high ?? "?"}` : "at the market"}; {plan.entry.chase}</dd>
        <dt>Initial stop</dt><dd className="xs">{plan.initialStop.level ?? "none"}{plan.initialStop.validation ? ` (${plan.initialStop.validation.toLowerCase()} by the stop-loss rule)` : ""}</dd>
        <dt>Partial exits</dt><dd className="xs" data-testid="tp-partials">{plan.partialExits.lotFeasible ? plan.partialExits.rungs.map((r) => `${r.lots} lot(s) at ${r.target}`).join(", ") : `none (${plan.partialExits.reason})`}</dd>
        <dt>Continuation</dt><dd className="xs" data-testid="tp-continuation">{c.policyVersion !== null ? `management policy v${c.policyVersion}, ${CONT_TEXT[c.status]}` : CONT_TEXT.ABSENT}</dd>
        <dt>Thesis</dt><dd className="xs">{plan.invalidation ? `invalid ${plan.invalidation.breachWhen === "BELOW" ? "at or below" : "at or above"} ${plan.invalidation.level}: ${plan.invalidation.onBreach === "EXIT_REMAINING" ? "exit what remains" : "alert only"}` : "no invalidation level recorded"}</dd>
        <dt>Time exit</dt><dd className="xs">{[plan.timeExit.sessionCloseIst ? `square-off ${plan.timeExit.sessionCloseIst}` : null, plan.timeExit.maxHoldMinutes ? `at most ${plan.timeExit.maxHoldMinutes} min` : null, plan.timeExit.expiry ? `expiry ${plan.timeExit.expiry}${plan.timeExit.expiryExitIst ? ` ${plan.timeExit.expiryExitIst}` : ""}` : null].filter(Boolean).join(" · ") || "none in its rules"}</dd>
        <dt>Emergency</dt><dd className="xs" data-testid="tp-fallback">{plan.fallback ? `emergency policy v${plan.fallback.emergencyPolicyVersion}` : "no emergency policy: an emergency changes nothing"}</dd>
      </dl>
      <DataTable caption="Plan levels" rows={plan.levels} rowKey={(l) => String(l.index)} columns={[{ key: "p", header: "Level", align: "right", render: (l) => <span className="num">{l.price}</span> }, { key: "t", header: "Type", render: (l) => (l.types.length ? l.types.map((t) => LEVEL_TEXT[t]).join(" + ") : <span className="muted">no action</span>) }, { key: "n", header: "What happens", wrap: true, render: (l) => <span className="xs">{l.note}{l.review ? `; ${l.review}` : ""}</span> }]} />
      {plan.absent.length > 0 && <p className="xs muted m-0" data-testid="tp-absent">Absent: {plan.absent.join("; ")}.</p>}
      <Explain>{plan.version}: TWINS&apos;s own plan for this case, built from the stored candidate, decision, rules and the owner&apos;s policies. The source&apos;s levels are shown as recorded and are never changed.</Explain>
    </div>
  );
}

function Body({ d, ev, approval, pe, plan, strength, updatedAt }: { d: Decision; ev: DecisionDetailT["events"]; approval: DecisionDetailT["approval"]; pe: NonNullable<DecisionDetailT["probabilityEvent"]> | null; plan: NonNullable<DecisionDetailT["twinsPlan"]> | null; strength: NonNullable<DecisionDetailT["strength"]> | null; updatedAt: number }) {
  const x = d.explanation, p = x.provenance, s = d.stopLossValidation, z = d.permittedSize;
  const rail = (
    <>
      <Section id="act-h" title="Your decision"><DecisionActions d={d} /><p className="xs muted m-0 mt-3" data-testid="paper-note">Paper only. A QUALIFIED outcome is an eligibility verdict, not an approval; approving or rejecting re-checks the risk controls and never places a broker order.</p></Section>
      {d.workflowState === "APPROVED" && !d.invalidated && <Section id="ex-req" title="Paper order"><ExecutionPanel d={d} /></Section>}
      <Section id="sl-h" title="Stop-loss validation">
        {s ? <dl className="kv-compact"><dt>Result</dt><dd>{label(s.result)}</dd><dt>Reason code</dt><dd>{s.reasonCode ? <code>{s.reasonCode}</code> : <span className="muted">none</span>}</dd><dt>Detail</dt><dd>{s.detail ?? <span className="muted">none</span>}</dd><dt>Rule version</dt><dd>{s.ruleVersion}</dd></dl> : <p className="small muted m-0">No stop-loss validation is recorded.</p>}
      </Section>
      {pe && <Section id="pe-h" title="What a probability here would mean">
        <div data-testid="probability-event"><p className="small m-0 mb-2">{pe.statement}</p>
          <dl className="kv-compact"><dt>Resolved by</dt><dd className="xs">{pe.resolution}</dd><dt>Probability</dt><dd data-testid="probability-value">not estimated. {pe.probabilityReason}</dd></dl>
          <Explain>This defines the one event any probability about this decision would be about ({pe.version}). It is not a probability, and nothing on this page uses it to qualify, size or approve.</Explain></div>
      </Section>}
      {strength && <Section id="st-h" title="Signal strength"><div data-testid="signal-strength"><p className="small m-0"><span className="num"><b>{strength.score}</b></span> of 100 <span className="badge b-neutral">{strength.calibrationStatus === "CALIBRATED" ? "calibrated" : "not calibrated"}</span></p><Explain>The strength the automatic rules compare with their minimum ({strength.model}). It is a strength, not a probability of profit: a strong signal can still lose.</Explain></div></Section>}
      {plan && <Section id="tp-h" title="TWINS plan"><TwinsPlanView plan={plan} /></Section>}
      <Section id="ps-h" title="Permitted size (as recorded)">
        {z ? <><dl className="kv-compact"><dt>Lots</dt><dd className="num">{formatQty(z.lots)}</dd><dt>Quantity</dt><dd className="num">{formatQty(z.quantity)}</dd><dt>Maximum loss at stop</dt><dd className="num">{formatMoney(z.maxLossAtStop)}</dd><dt>Risk per lot</dt><dd className="num">{formatMoney(z.riskPerLot)}</dd><dt>Gross exposure</dt><dd className="num">{formatMoney(z.grossExposure)}</dd><dt>Size multiplier</dt><dd className="num">{formatDecimal(z.sizeMultiplier)}</dd><dt>Binding constraint</dt><dd>{label(z.binding)}</dd></dl>
          <Explain>This screen calculates and changes no size: the size and the loss at the stop were calculated by the server from your capital, your risk policy and the instrument's charges. Approving re-checks them.</Explain></> : <p className="small muted m-0">No permitted size is recorded: this decision cannot be traded.</p>}
      </Section>
    </>
  );
  const main = (
    <>
      <TradeHero d={d} />
      <StepTrack label="Where this decision stands" steps={lifecycle(d, approval)} />
      <Section id="ex-h" title="Why this outcome" aside={<LoadedAt updatedAt={updatedAt} />}>
        <p className="m-0 mb-3"><b>{x.headline}</b></p>
        <CheckGroup groups={[
          { title: "Supporting", tone: "for", items: x.supporting, none: "None recorded." }, { title: "Contradictory", tone: "against", items: x.contradictory, none: "None recorded." },
          { title: "Missing evidence", tone: "missing", items: x.missing, none: "None recorded." }, { title: "Risk restrictions", tone: "limit", items: x.riskRestrictions, none: "None recorded." },
        ]} />
        <Facts className="mt-4" items={[["Size restriction", x.sizeRestriction ?? <span className="muted">none stated</span>], ["Expiry", x.expiry]]} />
        <div className="grid g3 mt-4">
          <div><h3 className="small">What would change it</h3><TextList items={x.whatWouldChange} none="None recorded." /></div>
          <div><h3 className="small">Reassess when</h3><TextList items={x.reassess} none="None recorded." /></div>
          <div><h3 className="small">Invalidated by</h3><TextList items={x.invalidatedBy} none="None recorded." /></div>
        </div>
        {x.reasons.length > 0 && <h3 className="small subhead">Reasons</h3>}
        {x.reasons.length > 0 && <DataTable wide caption="Reasons" rows={x.reasons} rowKey={(r) => `${r.code}${r.detail}`} columns={[{ key: "c", header: "Code", render: (r) => <code>{r.code}</code> }, { key: "k", header: "Category", render: (r) => label(r.category) }, { key: "d", header: "Detail", render: (r) => r.detail }]} />}
        {x.restrictions.length > 0 && <h3 className="small subhead">Restrictions</h3>}
        {x.restrictions.length > 0 && <DataTable wide caption="Restrictions" rows={x.restrictions} rowKey={(r) => `${r.code}${r.detail}`} columns={[{ key: "c", header: "Code", render: (r) => <code>{r.code}</code> }, { key: "k", header: "Category", render: (r) => label(r.category) }, { key: "d", header: "Detail", render: (r) => r.detail }]} />}
      </Section>
      <TabPanels label="Decision records" tabs={[
        { id: "timeline", title: "Timeline", count: ev.length, content: (
          <Section id="tl-h" title="Timeline">
            {ev.length === 0 ? <p className="muted" role="status">No state changes are recorded.</p> : <DataTable wide caption="Decision timeline" rows={ev} rowKey={(e) => `${e.at}${e.toState}`} columns={[{ key: "a", header: "When", render: (e) => formatIst(e.at) }, { key: "f", header: "From", render: (e) => (e.fromState ? label(e.fromState) : "—") }, { key: "t", header: "To", render: (e) => label(e.toState) }, { key: "b", header: "By", render: (e) => e.actor }, { key: "r", header: "Reason", render: (e) => e.reason ?? "—" }]} />}
          </Section>) },
        { id: "paper", title: "Paper activity", content: <><LinkedPaper id={d.id} /><PostTrade id={d.id} /></> },
        { id: "comparables", title: "Comparables", content: <Comparables id={d.id} /> },
        { id: "provenance", title: "Provenance", content: (
          <Section id="pv-h" title="Provenance">
            <dl className="kv"><dt>Candidate source</dt><dd>{label(p.candidateSource)}</dd><dt>Data source</dt><dd><ProvenanceBadge kind={p.dataSource} /></dd><dt>Research package used</dt><dd>{p.researchPackageId ? <code>{p.researchPackageId}</code> : <span className="muted">none linked</span>}</dd>
              <dt>Risk assessment</dt><dd>{d.riskAssessmentId ? <code>{d.riskAssessmentId}</code> : <span className="muted">none</span>}</dd><dt>Simulation</dt><dd>{d.simulationId ? <code>{d.simulationId}</code> : <span className="muted">none</span>}</dd>
              <dt>Component versions</dt><dd>{Object.keys(d.versions).length ? Object.entries(d.versions).map(([k, v]) => `${k} ${v}`).join(" · ") : dash}</dd><dt>Evidence references</dt><dd>{d.evidenceRefs.length ? d.evidenceRefs.join(", ") : dash}</dd>
              <dt>Created</dt><dd>{formatIst(d.createdAt)}</dd><dt>Valid from</dt><dd>{formatIst(d.validFrom)}</dd><dt>Supersedes</dt><dd>{d.supersedesId ? <Link href={`/decisions/${d.supersedesId}`}>An earlier decision</Link> : <span className="muted">none</span>}</dd>
              <dt>Approval record</dt><dd>{approval ? `${label(approval.action)} at ${formatIst(approval.at)}` : <span className="muted">none recorded</span>}</dd></dl>
          </Section>) },
      ]} />
    </>
  );
  return (
    <>
      {p.dataSource === "FIXTURE" && <Banner label="FIXTURE">This decision was produced from synthetic fixture data, not a market.</Banner>}
      {d.invalidated && <Banner label="INVALIDATED">This decision was invalidated ({label(d.invalidated.reasonCode)}) on {formatIst(d.invalidated.at)}.</Banner>}
      <WorkArea railLabel="Decision, size and checks" rail={rail} main={main} />
    </>
  );
}

/** One decision: the engine's explanation as stored, with outcome and workflow state kept apart, and the approve / reject / cancel actions (server-enforced). Nothing here places a broker order. */
/** The paper result of THIS decision: each simulated position opened from it (the API filters by the decision id the position records), with its realised result and exit reason exactly as stored. */
function PostTrade({ id }: { id: string }) {
  const [asked, setAsked] = useState(false), pq = usePaperPositions({ decisionId: id }, asked), rows = pq.data?.positions ?? [];
  return (
    <Section id="pt-h" title="Post-trade outcome (paper)" aside={asked ? <LoadedAt updatedAt={pq.dataUpdatedAt} /> : undefined}>
      {!asked ? <Button onClick={() => setAsked(true)}>Show the paper outcome</Button> : <DataRegion state={deriveState({ loading: pq.isLoading, error: pq.error, hasData: !!pq.data, empty: rows.length === 0, privateRoute: true })} what="the outcome" emptyHint="No paper position was opened from this decision, so it has no outcome yet." onRetry={() => void pq.refetch()}>
        <DataTable wide caption="Paper outcome of this decision" rows={rows} rowKey={(p) => p.id} columns={[{ key: "s", header: "Status", render: (p) => <PositionStatusBadge status={p.status} /> }, { key: "i", header: "Instrument", render: (p) => `${p.instrument} ${p.side}` },
          { key: "r", header: "Realised", align: "right", render: (p) => <PnlValue value={p.realizedPnl} /> }, { key: "u", header: "Unrealised (marked)", align: "right", render: (p) => (p.unrealizedPnl === null ? <span className="muted">{p.status === "OPEN" ? "no fresh price" : "closed"}</span> : <PnlValue value={p.unrealizedPnl} />) },
          { key: "x", header: "Exit", render: (p) => (p.exitReason ? label(p.exitReason) : <span className="muted">open</span>) }, { key: "c", header: "Closed", hideOnMobile: true, render: (p) => (p.closedAt ? <span className="xs">{formatIst(p.closedAt)}</span> : <span className="muted">—</span>) }]} />
        <p className="xs muted m-0 mt-1">Simulated (paper) results after the recorded costs. Not broker activity and not a promise of future results.</p>
      </DataRegion>}
    </Section>
  );
}

export function DecisionDetail({ id }: { id: string }) {
  const q = useDecisionDetail(id), d = q.data?.decision, notFound = q.error instanceof ApiError && q.error.status === 404;
  const st = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: false, privateRoute: true });
  return (
    <>
      <PageHead eyebrow="Research workspace" title="Decision detail" subtitle="The rationale, risk assessment and evidence behind one decision." status={d ? <><DecisionStatusBadge state={d.workflowState} /><span className="badge b-neutral" title="The engine's eligibility verdict, not an approval">{label(d.outcome)}</span><ProvenanceBadge kind={d.explanation.provenance.dataSource} /></> : undefined} facts={d ? <><span>Valid until <b>{formatIst(d.validUntil)}</b></span><span>Created {formatIst(d.createdAt)}</span></> : undefined} links={<><Link href="/decisions">← Decision history</Link>{d && <Link href={`/opportunities/${d.candidateId}`}>Candidate detail</Link>}{d && linkedResearch(d) && <Link href={`/research/${d.candidateId}`} title="Opens the research for this candidate. It shows the candidate's latest package, which may be newer than the one this decision used.">Research workspace</Link>}</>} />
      <div className="grid">
        {notFound && <p className="muted" role="status">This decision does not exist, or it is not yours.</p>}
        <DataRegion state={st} what="the decision" deniedNote="This decision is not available to you." onRetry={() => void q.refetch()}>
          {d && q.data ? <Body d={d} ev={q.data.events} approval={q.data.approval} pe={q.data.probabilityEvent ?? null} plan={q.data.twinsPlan ?? null} strength={q.data.strength ?? null} updatedAt={q.dataUpdatedAt} /> : null}
        </DataRegion>
      </div>
    </>
  );
}
