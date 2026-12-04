"use client";
/**
 * The records behind one decision (terminal): its progress (FE-07: the paper order and position steps come from the decision's own linked records, not a fixed sentence), the TWINS plan,
 * comparables (read only when asked, as classic), the linked paper orders and positions and their outcome, and provenance. Read-only: nothing here writes.
 */
import Link from "next/link";
import { useState, type ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { useDecisionComparables } from "@/api/strategyHooks";
import type { DecisionDetail as DecisionDetailT } from "@/api/strategyTypes";
import type { OrdersResponse, PositionsResponse } from "@/api/controlTypes";
import { formatIst, formatMoney, formatQty, formatPrice } from "@/lib/format";
import { label } from "@/components/desk/parts";
import { Async, Badge, Button, DataTable, EmptyState, Freshness, KeyValue, type Tone } from "@/ds/components";
import { iso } from "../opportunities/shared";

type Decision = DecisionDetailT["decision"];
export type StepState = "done" | "current" | "stopped" | "todo" | "na";
export interface Step { name: string; state: StepState; note: string }
const STEP_BADGE: Record<StepState, [Tone, string]> = { done: ["ok", "Done"], current: ["info", "Now"], stopped: ["bad", "Stopped"], todo: ["off", "Not yet"], na: ["off", "Not applicable"] };
const errText = (e: unknown): string => (e as { message?: string } | null)?.message ?? "the service did not answer";
type Q<T> = Pick<UseQueryResult<T>, "isLoading" | "error" | "data">;

/**
 * Where this decision stands, from its own recorded state and its linked paper records only. Classic (FE-07) ended with a fixed "simulated; outcome link not verified";
 * here the last two steps read the orders and positions the API returns for this decision id (the same `decisionId` filter the classic Paper activity uses). Nothing is predicted.
 */
export function progress(d: Decision, approval: DecisionDetailT["approval"], orders: Q<OrdersResponse>, positions: Q<PositionsResponse>): Step[] {
  const w = d.workflowState, approved = w === "APPROVED", pending = w === "PENDING", open = approved && !d.invalidated;
  const appr: StepState = pending ? "current" : approved ? "done" : "stopped";
  const entry = (orders.data?.orders ?? []).filter((o) => o.purpose === "ENTRY"), last = entry[0];
  const order: Step = orders.isLoading ? { name: "Paper order", state: "todo", note: "checking the linked orders…" }
    : orders.error ? { name: "Paper order", state: "todo", note: `linked orders could not be read: ${errText(orders.error)}` }
      : last ? { name: "Paper order", state: last.status === "FILLED" ? "done" : last.status === "REJECTED" || last.status === "CANCELLED" || last.status === "EXPIRED" ? "stopped" : "current", note: `entry order ${label(last.status).toLowerCase()} (simulated)${entry.length > 1 ? `; ${entry.length} entry orders recorded` : ""}` }
        : open ? { name: "Paper order", state: "current", note: "none yet: request it in the rail" }
          : { name: "Paper order", state: approved || pending ? "todo" : "na", note: pending ? "after approval" : "no paper order carries this decision's id" };
  const ps = positions.data?.positions ?? [], openPs = ps.filter((p) => p.status === "OPEN"), closed = ps.filter((p) => p.status === "CLOSED");
  const position: Step = positions.isLoading ? { name: "Position and outcome", state: "todo", note: "checking the linked positions…" }
    : positions.error ? { name: "Position and outcome", state: "todo", note: `linked positions could not be read: ${errText(positions.error)}` }
      : openPs.length > 0 ? { name: "Position and outcome", state: "current", note: `${openPs.length} open (simulated)${closed.length ? `, ${closed.length} closed` : ""}; the outcome is not final` }
        : closed.length === 1 && closed[0] ? { name: "Position and outcome", state: "done", note: `closed (simulated): realised ${formatMoney(closed[0].realizedPnl)}${closed[0].exitReason ? `, ${label(closed[0].exitReason).toLowerCase()}` : ""}` }
          : closed.length > 1 ? { name: "Position and outcome", state: "done", note: `${closed.length} positions closed (simulated); each realised result is under Paper activity` }
            : { name: "Position and outcome", state: last || open ? "todo" : "na", note: "no paper position was opened from this decision" };
  return [
    { name: "Research", state: d.explanation.provenance.researchPackageId ? "done" : "na", note: d.explanation.provenance.researchPackageId ? "package linked" : "no package recorded" },
    { name: "Eligibility verdict", state: "done", note: `${label(d.outcome)} · not an approval` },
    { name: "Your approval", state: d.invalidated ? "stopped" : appr, note: d.invalidated ? "invalidated" : pending ? "waiting for you" : approved ? (approval ? `approved ${formatIst(approval.at)}` : "approved") : label(w).toLowerCase() },
    order, position,
  ];
}
export function Progress({ steps }: { steps: Step[] }) {
  return (
    <ol className="dt-steps" aria-label="Where this decision stands" data-testid="decision-progress">
      {steps.map((s, i) => { const [tone, text] = STEP_BADGE[s.state]; return (
        <li key={s.name} className="dt-step" data-state={s.state}>
          <span className="dt-step-n ds-num" aria-hidden>{i + 1}</span>
          <div><div className="ds-strong">{s.name} <Badge tone={tone}>{text}</Badge></div><div className="ds-small ds-muted" data-testid={`step-${i + 1}`}>{s.note}</div></div>
        </li>); })}
    </ol>
  );
}

export function TextList({ items, none }: { items: readonly string[]; none: string }) {
  return items.length ? <ul className="dt-list">{items.map((t, i) => <li key={i}>{t}</li>)}</ul> : <p className="ds-small ds-muted">{none}</p>;
}

const LEVEL_TEXT: Record<"PARTIAL_EXIT" | "REVIEW_CHECKPOINT" | "HARD_EXIT_OBJECTIVE", string> = { PARTIAL_EXIT: "partial exit", REVIEW_CHECKPOINT: "review checkpoint", HARD_EXIT_OBJECTIVE: "final exit objective" };
const CONT_TEXT: Record<"BOUND" | "WOULD_BIND" | "ABSENT", string> = { BOUND: "bound to this position", WOULD_BIND: "the version an execution now would bind", ABSENT: "none approved: the fixed rules only" };
/** PL-02: the case's own plan beside the source's levels (which it never changes); the classic TwinsPlanView, field for field. */
export function TwinsPlan({ plan }: { plan: NonNullable<DecisionDetailT["twinsPlan"]> }) {
  const s = plan.sourcePlan, c = plan.continuation;
  const rows: Array<[ReactNode, ReactNode]> = [
    ["Source plan", <span key="s" data-testid="tp-source">entry {s.entry.kind}{s.entry.low !== null || s.entry.high !== null ? ` ${s.entry.low ?? "?"}${s.entry.high !== null && s.entry.high !== s.entry.low ? `–${s.entry.high}` : ""}` : ""} · stop {s.stop ?? "none"} · targets {s.targets.join(", ") || "none"}</span>],
    ["Entry", `${plan.entry.permittedRange ? `only between ${plan.entry.permittedRange.low ?? "?"} and ${plan.entry.permittedRange.high ?? "?"}` : "at the market"}; ${plan.entry.chase}`],
    ["Initial stop", `${plan.initialStop.level ?? "none"}${plan.initialStop.validation ? ` (${plan.initialStop.validation.toLowerCase()} by the stop-loss rule)` : ""}`],
    ["Partial exits", <span key="p" data-testid="tp-partials">{plan.partialExits.lotFeasible ? plan.partialExits.rungs.map((r) => `${r.lots} lot(s) at ${r.target}`).join(", ") : `none (${plan.partialExits.reason})`}</span>],
    ["Continuation", <span key="c" data-testid="tp-continuation">{c.policyVersion !== null ? `management policy v${c.policyVersion}, ${CONT_TEXT[c.status]}` : CONT_TEXT.ABSENT}</span>],
    ["Thesis", plan.invalidation ? `invalid ${plan.invalidation.breachWhen === "BELOW" ? "at or below" : "at or above"} ${plan.invalidation.level}: ${plan.invalidation.onBreach === "EXIT_REMAINING" ? "exit what remains" : "alert only"}` : "no invalidation level recorded"],
    ["Time exit", [plan.timeExit.sessionCloseIst ? `square-off ${plan.timeExit.sessionCloseIst}` : null, plan.timeExit.maxHoldMinutes ? `at most ${plan.timeExit.maxHoldMinutes} min` : null, plan.timeExit.expiry ? `expiry ${plan.timeExit.expiry}${plan.timeExit.expiryExitIst ? ` ${plan.timeExit.expiryExitIst}` : ""}` : null].filter(Boolean).join(" · ") || "none in its rules"],
    ["Emergency", <span key="e" data-testid="tp-fallback">{plan.fallback ? `emergency policy v${plan.fallback.emergencyPolicyVersion}` : "no emergency policy: an emergency changes nothing"}</span>],
  ];
  return (
    <div className="dt-stack" data-testid="twins-plan">
      <KeyValue rows={rows} />
      <DataTable caption="Plan levels" rows={plan.levels} rowKey={(l) => String(l.index)} empty={<EmptyState title="No plan levels recorded." />} columns={[
        { key: "p", header: "Level", num: true, render: (l) => <span className="ds-num">{l.price}</span> },
        { key: "t", header: "Type", render: (l) => (l.types.length ? l.types.map((t) => LEVEL_TEXT[t]).join(" + ") : <span className="ds-muted">no action</span>) },
        { key: "n", header: "What happens", render: (l) => <span className="ds-xsmall">{l.note}{l.review ? `; ${l.review}` : ""}</span> },
      ]} />
      {plan.absent.length > 0 && <p className="ds-xsmall ds-muted" data-testid="tp-absent">Absent: {plan.absent.join("; ")}.</p>}
      <p className="ds-xsmall ds-muted">{plan.version}: TWINS&apos;s own plan for this case, built from the stored candidate, decision, rules and the owner&apos;s policies. The source&apos;s levels are shown as recorded and are never changed.</p>
    </div>
  );
}

/** Comparable past patterns: optional, read only when asked (as classic). Research context, not a prediction and not an approval. */
export function Comparables({ id }: { id: string }) {
  const [asked, setAsked] = useState(false), q = useDecisionComparables(id, asked);
  if (!asked) return <div className="dt-stack"><p className="ds-small ds-muted">Comparable past patterns are optional and are only read when you ask. They are research context, not a prediction and not an approval.</p><div><Button onClick={() => setAsked(true)}>Load comparables</Button></div></div>;
  return (
    <div className="dt-stack">
      <Freshness at={iso(q.dataUpdatedAt)} staleAfterSec={300} />
      <Async q={q} isEmpty={(r) => r.comparables.state === "AVAILABLE" && r.comparables.patterns.length === 0} empty={<EmptyState title="No comparables yet">The backend answered, but it lists no comparable patterns for this decision.</EmptyState>}>{(r) => {
        const c = r.comparables;
        return c.state === "NOT_AVAILABLE"
          ? <p className="ds-small" role="status"><strong>Not available.</strong> {label(c.reason)}: {c.detail}</p>
          : <><KeyValue rows={[["Verdict", label(c.verdict)], ["Version", c.version], ["Summary", c.summary], ["Note", c.note]]} /><h3 className="dt-h">Pattern references</h3><ul className="dt-list">{c.patterns.map((p, i) => <li key={i}><code className="ds-mono">{p}</code></li>)}</ul></>;
      }}</Async>
    </div>
  );
}

/** The paper orders and positions carrying THIS decision's id (the API's own `decisionId` filter, latest 200 of each), and their outcome exactly as stored. Simulated, never broker activity. */
export function PaperActivity({ orders, positions }: { orders: UseQueryResult<OrdersResponse>; positions: UseQueryResult<PositionsResponse> }) {
  return (
    <div className="dt-stack">
      <p className="ds-small ds-muted">Orders and positions both use the API&apos;s own filter by this decision (the latest 200 rows of each). They are paper records, not broker activity.</p>
      <h3 className="dt-h">Linked paper orders <Freshness at={iso(orders.dataUpdatedAt)} staleAfterSec={300} /></h3>
      <Async q={orders} isEmpty={(r) => r.orders.length === 0} empty={<EmptyState title="No linked orders">No simulated order carries this decision&apos;s id in the rows loaded.</EmptyState>}>{(r) => (
        <DataTable caption="Linked paper orders" rows={r.orders} rowKey={(o) => o.id} columns={[
          { key: "p", header: "Purpose", render: (o) => label(o.purpose) }, { key: "s", header: "Side", render: (o) => o.side }, { key: "st", header: "Status", render: (o) => <Badge tone={o.status === "FILLED" ? "ok" : o.status === "REJECTED" ? "bad" : "off"}>{label(o.status).toLowerCase()}</Badge> },
          { key: "q", header: "Quantity", num: true, render: (o) => <span className="ds-num">{formatQty(o.quantity)}</span> }, { key: "f", header: "Filled", num: true, render: (o) => <span className="ds-num">{formatQty(o.filledQuantity)}</span> },
          { key: "a", header: "Avg fill price", num: true, render: (o) => (o.avgFillPrice === null ? <span className="ds-muted">no fill yet</span> : <span className="ds-num">{formatPrice(o.avgFillPrice)}</span>) }, { key: "c", header: "Created", render: (o) => <span className="ds-xsmall">{formatIst(o.createdAt)}</span>, sort: (o) => o.createdAt },
        ]} />
      )}</Async>
      <h3 className="dt-h">Post-trade outcome (paper) <Freshness at={iso(positions.dataUpdatedAt)} staleAfterSec={300} /></h3>
      <Async q={positions} isEmpty={(r) => r.positions.length === 0} empty={<EmptyState title="No outcome yet">No paper position was opened from this decision, so it has no outcome yet.</EmptyState>}>{(r) => (<>
        <DataTable caption="Paper outcome of this decision" rows={r.positions} rowKey={(p) => p.id} columns={[
          { key: "s", header: "Status", render: (p) => <Badge tone={p.status === "OPEN" ? "info" : "off"}>{p.status.toLowerCase()}</Badge> }, { key: "i", header: "Instrument", render: (p) => `${p.instrument} ${p.side}` },
          { key: "q", header: "Quantity", num: true, render: (p) => <span className="ds-num">{formatQty(p.quantity)}</span> }, { key: "sl", header: "Stop-loss", num: true, render: (p) => <span className="ds-num">{formatPrice(p.stopLoss)}</span> },
          { key: "r", header: "Realised", num: true, render: (p) => <span className="ds-num">{formatMoney(p.realizedPnl)}</span> },
          { key: "u", header: "Unrealised (marked)", num: true, render: (p) => (p.unrealizedPnl === null ? <span className="ds-muted">{p.status === "OPEN" ? "no fresh price" : "closed"}</span> : <span className="ds-num">{formatMoney(p.unrealizedPnl)}</span>) },
          { key: "x", header: "Exit", render: (p) => (p.exitReason ? label(p.exitReason) : <span className="ds-muted">open</span>) }, { key: "c", header: "Closed", render: (p) => (p.closedAt ? <span className="ds-xsmall">{formatIst(p.closedAt)}</span> : <span className="ds-muted">—</span>) },
        ]} />
        <p className="ds-xsmall ds-muted">Simulated (paper) results after the recorded costs. Not broker activity and not a promise of future results.</p>
      </>)}</Async>
    </div>
  );
}

const dash = "not provided";
export function Provenance({ d, approval, canOpenDecision }: { d: Decision; approval: DecisionDetailT["approval"]; canOpenDecision: boolean }) {
  const p = d.explanation.provenance;
  return <KeyValue rows={[
    ["Candidate source", label(p.candidateSource)], ["Data source", <Badge key="ds" tone={p.dataSource === "FIXTURE" ? "warn" : "off"}>{p.dataSource === "FIXTURE" ? "Contains test data (FIXTURE)" : p.dataSource}</Badge>],
    ["Research package used", p.researchPackageId ? <code key="r" className="ds-mono">{p.researchPackageId}</code> : <span key="r" className="ds-muted">none linked</span>],
    ["Risk assessment", d.riskAssessmentId ? <code key="a" className="ds-mono">{d.riskAssessmentId}</code> : <span key="a" className="ds-muted">none</span>],
    ["Simulation", d.simulationId ? <code key="s" className="ds-mono">{d.simulationId}</code> : <span key="s" className="ds-muted">none</span>],
    ["Component versions", Object.keys(d.versions).length ? Object.entries(d.versions).map(([k, v]) => `${k} ${v}`).join(" · ") : dash],
    ["Evidence references", d.evidenceRefs.length ? d.evidenceRefs.join(", ") : dash],
    ["Created", formatIst(d.createdAt)], ["Valid from", formatIst(d.validFrom)],
    ["Supersedes", d.supersedesId ? (canOpenDecision ? <Link key="sp" href={`/decisions/${d.supersedesId}`}>An earlier decision</Link> : <code key="sp" className="ds-mono">{d.supersedesId}</code>) : <span key="sp" className="ds-muted">none</span>],
    ["Approval record", approval ? `${label(approval.action)} at ${formatIst(approval.at)}` : <span key="ap" className="ds-muted">none recorded</span>],
  ]} />;
}
