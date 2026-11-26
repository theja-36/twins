"use client";
import Link from "next/link";
import { useState } from "react";
import { useOwnTraderPolicy, useSignals } from "@/api/hooks";
import type { TraderSignalT as TraderSignal } from "@/api/traderTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { DecisionStatusBadge, PriceValue, ProvenanceBadge } from "@/ui/badges";
import { PageHead } from "@/ui/primitives";
import { Card, MetricStrip, WorkArea } from "@/ui/trading";
import { DataRegion } from "@/ui/state";
import { LoadedAt, Section, SOURCE_LABEL, instrumentLabel, label } from "@/components/desk/parts";
import { ApprovalInbox } from "./ApprovalInbox";

/**
 * Signals (trader workspace, D27): the opportunities the administrator distributed to THIS trader. Each card says what it is, where it came from, its levels, and where it stands for the trader's
 * own account (the engine sizes and decides it with the trader's own capital and limits). One action per card: review the decision when there is one, otherwise read the research.
 * The signal cards approve and order nothing. The Approval inbox above them (migration 0086) is the one place here that approves, after an explicit confirmation and through the same approval
 * service as the decision screen; a paper order is always a separate, explicit step after it.
 */
const NEXT: Record<string, { text: string; tone: string }> = {
  PENDING: { text: "Waiting for your approval", tone: "b-warn" }, APPROVED: { text: "Approved: paper order next", tone: "b-ok" }, REJECTED: { text: "You rejected it", tone: "b-neutral" },
  EXPIRED: { text: "Expired", tone: "b-neutral" }, SUPERSEDED: { text: "Replaced by a newer decision", tone: "b-neutral" }, CANCELLED: { text: "Cancelled", tone: "b-neutral" },
};
const levels = (s: TraderSignal): string => (s.entryLow !== null && s.entryHigh !== null && s.entryLow !== s.entryHigh ? `${s.entryLow} to ${s.entryHigh}` : String(s.entryLow ?? s.entryHigh ?? "—"));

function SignalCard({ s }: { s: TraderSignal }) {
  const d = s.decision, next = d ? NEXT[d.workflowState] ?? { text: label(d.workflowState), tone: "b-neutral" } : { text: "Being evaluated for your account", tone: "b-neutral" };
  return (
    <li className={`sigrow ${d?.workflowState === "PENDING" ? "waiting" : ""}`.trim()} data-testid="signal-card">
      <div className="sr-id">
        <span className={`tr-side ${s.side === "BUY" ? "buy" : "sell"}`}>{s.side === "BUY" ? "Buy" : "Sell"}</span>
        <div className="min-w-0"><h3 className="sig-title">{instrumentLabel(s)}</h3>
          <p className="xs muted m-0">{SOURCE_LABEL[s.source] ?? s.source}{s.setup ? ` · ${label(s.setup).toLowerCase()}` : ""} · sent {formatIst(s.distributedAt)}</p></div>
      </div>
      <dl className="sr-levels small">
        <div><dt>Entry</dt><dd className="num">{levels(s)}</dd></div>
        <div><dt>Stop</dt><dd>{s.stopLoss === null ? <span className="muted">—</span> : <PriceValue value={s.stopLoss} />}</dd></div>
        <div><dt>Targets</dt><dd className="num">{s.targets.length ? s.targets.join(", ") : "—"}</dd></div>
      </dl>
      <div className="sr-state">
        <span className={`badge ${next.tone}`} data-testid="signal-status">{next.text}</span>
        <span className="cluster">{d && <DecisionStatusBadge state={d.workflowState} />}{s.dataSource === "FIXTURE" && <ProvenanceBadge kind="FIXTURE" />}</span>
        <span className="xs muted">valid until {formatIst(d?.validUntil ?? s.expiresAt)}</span>
      </div>
      <p className="sr-act m-0">{d ? <Link className={d.workflowState === "PENDING" ? "btn primary" : "btn"} href={`/decisions/${d.id}`}>{d.workflowState === "PENDING" ? "Review and decide" : "Open decision"}</Link> : null}
        <Link className="btn" href={`/research/${s.candidateId}`}>Research</Link></p>
    </li>
  );
}

type View = "all" | "waiting" | "active" | "closed";
const VIEWS: ReadonlyArray<readonly [View, string]> = [["all", "All"], ["waiting", "Waiting for you"], ["active", "Active"], ["closed", "Closed"]];
const isWaiting = (s: TraderSignal): boolean => s.decision?.workflowState === "PENDING";
const isActive = (s: TraderSignal): boolean => !s.decision || s.decision.workflowState === "PENDING" || s.decision.workflowState === "APPROVED";

export function SignalsScreen() {
  const q = useSignals(100), pol = useOwnTraderPolicy(), list = q.data?.signals ?? [], p = pol.data?.policy ?? null, [view, setView] = useState<View>("all");
  const pending = list.filter(isWaiting).length, active = list.filter(isActive).length;
  const shown = view === "all" ? list : view === "waiting" ? list.filter(isWaiting) : view === "active" ? list.filter(isActive) : list.filter((s) => !isActive(s));
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: list.length === 0, privateRoute: true });
  const receiving = !p ? "Everything your administrator distributes" : !p.signalsEnabled ? "Nothing: your administrator has paused your signals" : [p.sources ? p.sources.map((x) => (x === "TELEGRAM" ? "Telegram" : "independent")).join(" and ") : "every origin", p.underlyings ? p.underlyings.join(", ") : "every instrument"].join(" · ");
  return (
    <>
      <PageHead eyebrow="Trade" title="Signals" subtitle="Opportunities your administrator sent you, each sized for your own paper account." status={<ProvenanceBadge kind="PAPER" />} facts={<span>Sized for your own account · nothing is ordered until you approve</span>}
        actions={pending > 0 ? <Link className="btn primary" href="/approvals">Review decisions <span className="count">{pending}</span></Link> : undefined} />
      <div className="grid">
        <MetricStrip label="Signals" items={[
          { label: "Waiting for you", value: q.data ? <span className="num">{pending}</span> : "—", sub: "approve or reject", tone: pending > 0 ? "warn" : "default" },
          { label: "Active", value: q.data ? <span className="num">{active}</span> : "—", sub: "not yet closed or expired" },
          { label: "Signals received", value: q.data ? <span className="num">{list.length}</span> : "—", sub: "in the last 100" },
          { label: "Paper trading", value: p?.paperAllowed === false ? "not allowed" : "allowed", tone: p?.paperAllowed === false ? "warn" : "pos" },
        ]} />
        <WorkArea railLabel="What you receive and how to read it" rail={<>
          <Card title="You receive" testId="sig-policy"><p className="small m-0">{pol.data ? receiving : "—"}</p><p className="xs muted m-0 mt-2">Set by your administrator. Each signal is sized with your own capital and limits; your own risk policy can only make it smaller.</p></Card>
          <Card title="How to read a signal"><ul className="linklist small">{([["lesson-card", "The parts of a recommendation"], ["lesson-rr", "Reward and risk"], ["lesson-approval", "What approval does and does not do"]] as const).map(([id, t]) => <li key={id}><Link href={`/learn#${id}`}>{t}</Link></li>)}</ul></Card>
        </>} main={<>
          <ApprovalInbox />
          <Section id="sig-h" title="Your signals" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
            {list.length > 0 && <div className="chips filterbar" role="group" aria-label="Show signals">{VIEWS.map(([v, t]) => <button key={v} type="button" className="btn" aria-pressed={view === v} onClick={() => setView(v)}>{t}</button>)}</div>}
            <DataRegion state={state} what="your signals" emptyHint="No signals yet. They appear here when your administrator sends one; make sure your paper account, capital and risk limits are set in Settings." onRetry={() => void q.refetch()}>
              {shown.length ? <ul className="plain sigrows" aria-label="Signals">{shown.map((s) => <SignalCard key={s.candidateId} s={s} />)}</ul> : <p className="small muted m-0" role="status">No signal in this view.</p>}
            </DataRegion>
            {state === "EMPTY" && <p className="m-0 mt-2"><Link className="btn" href="/settings">Check my settings</Link></p>}
          </Section>
        </>} />
      </div>
    </>
  );
}
