"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useOwnTraderPolicy, useSignals } from "@/api/hooks";
import { useDecisionDetail } from "@/api/strategyHooks";
import { useResearchWorkspace } from "@/api/researchHooks";
import type { ResearchPresent } from "@/api/researchTypes";
import type { TraderSignalT as TraderSignal } from "@/api/traderTypes";
import { deriveState } from "@/state/dataState";
import { formatIst, formatMoney } from "@/lib/format";
import { ProvenanceBadge } from "@/ui/badges";
import { PageHead } from "@/ui/primitives";
import { Icon } from "@/ui/icons";
import { TradeLevels } from "@/ui/trading";
import { Chip, CompareTable, Figures, FilterTabs, KV2, MasterDetail, Note, Pager, RecordCard, RefToolbar, ReviewPanel, RSection, SearchBox, SortSelect, StatusPill, revealDetail, type Tone } from "@/ui/reference";
import { DataRegion } from "@/ui/state";
import { DecisionActions } from "@/components/decisions/DecisionActions";
import { LoadedAt, SOURCE_LABEL, instrumentLabel, label } from "@/components/desk/parts";
import { ApprovalInbox } from "./ApprovalInbox";

/**
 * SIGNALS (trader workspace, D27; Phase 4 rebuilt to the owner's reference screen): the opportunities the administrator distributed to THIS trader, one at a time on a record card with a
 * pager, beside a numbered Signal Review panel. Status tabs with counts, a search and an order sit above. Every figure is the server's: the signal as distributed, the decision the engine made
 * for the trader's own account (size, maximum loss, stop check) and the research package. Approve and Reject on the card open the same confirmation dialog as the decision screen (the server
 * re-checks risk; approval records a PAPER decision only and orders nothing; the paper order is a separate step). The Approval inbox (0086) stays below, with how each request reached the trader.
 */
const NEXT: Record<string, { text: string; tone: Tone; pill: string }> = {
  PENDING: { text: "Waiting for your approval", tone: "pending", pill: "Pending Approval" }, APPROVED: { text: "Approved: paper order next", tone: "ok", pill: "Approved" },
  REJECTED: { text: "You rejected it", tone: "bad", pill: "Rejected" }, EXPIRED: { text: "Expired", tone: "neutral", pill: "Expired" },
  SUPERSEDED: { text: "Replaced by a newer decision", tone: "neutral", pill: "Superseded" }, CANCELLED: { text: "Cancelled", tone: "neutral", pill: "Cancelled" },
};
const EVALUATING = { text: "Being evaluated for your account", tone: "info" as Tone, pill: "Being evaluated" };
const stateOf = (s: TraderSignal) => (s.decision ? NEXT[s.decision.workflowState] ?? { text: label(s.decision.workflowState), tone: "neutral" as Tone, pill: label(s.decision.workflowState) } : EVALUATING);
const entryText = (s: TraderSignal): string => (s.entryLow !== null && s.entryHigh !== null && s.entryLow !== s.entryHigh ? `${s.entryLow} to ${s.entryHigh}` : String(s.entryLow ?? s.entryHigh ?? "—"));
/** Direction in words from the side and the option type (a call bought or a put sold is bullish): a naming rule, not a calculation. */
const direction = (s: TraderSignal): "Bullish" | "Bearish" => ((s.side === "BUY") === (s.optionType !== "PE") ? "Bullish" : "Bearish");
const tagOf = (s: TraderSignal): string => `${s.side}${s.optionType ? ` ${s.optionType}` : ""}`;

type View = "all" | "pending" | "approved" | "rejected" | "archived";
const ARCHIVED = new Set(["EXPIRED", "SUPERSEDED", "CANCELLED"]);
const inView = (v: View, s: TraderSignal): boolean => {
  const w = s.decision?.workflowState;
  return v === "all" ? true : v === "pending" ? w === "PENDING" : v === "approved" ? w === "APPROVED" : v === "rejected" ? w === "REJECTED" : !!w && ARCHIVED.has(w);
};
type Order = "newest" | "oldest" | "expiring";

export function SignalsScreen() {
  const q = useSignals(100), pol = useOwnTraderPolicy(), list = useMemo(() => q.data?.signals ?? [], [q.data]), p = pol.data?.policy ?? null;
  const [view, setView] = useState<View>("all"), [text, setText] = useState(""), [order, setOrder] = useState<Order>("newest"), [pick, setPick] = useState<string | null>(null);
  const needle = text.trim().toLowerCase();
  const shown = useMemo(() => {
    const f = list.filter((s) => inView(view, s) && (!needle || `${s.underlying} ${s.setup ?? ""} ${SOURCE_LABEL[s.source] ?? s.source} ${s.exchange}`.toLowerCase().includes(needle)));
    // equal times keep the server's own order (newest first), so the list never reshuffles
    const cmp = (x: string, y: string): number => (x === y ? 0 : x < y ? -1 : 1);
    const by = order === "newest" ? (a: TraderSignal, b: TraderSignal) => cmp(b.distributedAt, a.distributedAt) : order === "oldest" ? (a: TraderSignal, b: TraderSignal) => cmp(a.distributedAt, b.distributedAt)
      : (a: TraderSignal, b: TraderSignal) => cmp(a.decision?.validUntil ?? a.expiresAt, b.decision?.validUntil ?? b.expiresAt);
    return [...f].sort(by);
  }, [list, view, needle, order]);
  const found = shown.findIndex((s) => s.candidateId === pick), at = found < 0 ? 0 : found, cur = shown[at] ?? null;
  const count = (v: View): number | null => (q.data ? list.filter((s) => inView(v, s)).length : null);
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: list.length === 0, privateRoute: true });
  const pending = count("pending") ?? 0;
  const receiving = !p ? "everything your administrator distributes" : !p.signalsEnabled ? "nothing: your administrator has paused your signals" : [p.sources ? p.sources.map((x) => (x === "TELEGRAM" ? "Telegram" : "independent")).join(" and ") : "every origin", p.underlyings ? p.underlyings.join(", ") : "every instrument"].join(" · ");
  const go = (i: number) => { const s = shown[i]; if (s) setPick(s.candidateId); };
  return (
    <>
      <PageHead eyebrow="Trade" title="Signals" subtitle="Review, analyse and act on the signals sent to you. Each one is sized for your own paper account." status={<ProvenanceBadge kind="PAPER" />}
        actions={pending > 0 ? <Link className="btn primary" href="/approvals">Review decisions <span className="count">{pending}</span></Link> : undefined} />
      <RefToolbar label="Signal filters" tabs={<FilterTabs label="Show signals" value={view} onChange={(v) => { setView(v); setPick(null); }} items={[
        { id: "all", label: "All Signals", count: count("all") }, { id: "pending", label: "Pending", count: count("pending"), tone: "pending", icon: "clock" },
        { id: "approved", label: "Approved", count: count("approved"), tone: "ok", icon: "okcircle" }, { id: "rejected", label: "Rejected", count: count("rejected"), tone: "bad", icon: "xcircle" },
        { id: "archived", label: "Archived", count: count("archived") },
      ]} />}>
        <SearchBox id="sig-q" label="Search signals" placeholder="Search signals…" value={text} onChange={(v) => { setText(v); setPick(null); }} />
        <SortSelect id="sig-order" label="Order" value={order} onChange={(v) => { setOrder(v); setPick(null); }} options={[["newest", "Newest"], ["oldest", "Oldest"], ["expiring", "Expiring first"]]} />
      </RefToolbar>
      <div className="grid">
        <Note tone="info" testId="sig-policy">You receive {pol.data ? receiving : "…"}. Set by your administrator; each signal is sized with your own capital and limits, and your own risk policy can only make it smaller.</Note>
        <DataRegion state={state} what="your signals" emptyHint="No signals yet. They appear here when your administrator sends one; make sure your paper account, capital and risk limits are set in Settings." onRetry={() => void q.refetch()}>
          {cur ? (
            <MasterDetail even listLabel="Signal" detailId="sig-review" list={<>
              <div className={`rdeck ${shown.length > 1 ? "multi" : ""}`.trim()}><SignalRecord s={cur} onMore={() => { revealDetail("sig-review"); document.getElementById("sig-review-panel")?.focus(); }} /></div>
              <Pager label="Signals" index={at} total={shown.length} onPrev={() => go(at - 1)} onNext={() => go(at + 1)} />
              <p className="xs muted m-0 rcenter"><LoadedAt updatedAt={q.dataUpdatedAt} /></p>
            </>} detail={<SignalReview s={cur} />} />
          ) : <p className="rempty" role="status">No signal in this view. Choose another tab or clear the search.</p>}
        </DataRegion>
        {state === "EMPTY" && <p className="m-0"><Link className="btn" href="/settings">Check my settings</Link></p>}
        <ApprovalInbox />
      </div>
    </>
  );
}

/** The record card: what the signal is, its levels on one scale, four figures and the decision row. */
function SignalRecord({ s, onMore }: { s: TraderSignal; onMore: () => void }) {
  const st = stateOf(s), d = s.decision;
  return (
    <RecordCard kind="Signal" label={`Signal ${instrumentLabel(s)}`} testId="signal-card" status={<StatusPill tone={st.tone}>{st.pill}</StatusPill>}
      title={<>{s.underlying} –</>} tag={tagOf(s)} tagTone={s.side === "BUY" ? "ok" : "bad"}
      chips={<><Chip icon="bars" tone="info">{s.exchange}</Chip><Chip icon="info">{s.optionType ? "Options" : "Cash"}</Chip>{s.expiry ? <Chip icon="calendar">Expiry: {s.expiry}</Chip> : null}{s.dataSource === "FIXTURE" ? <ProvenanceBadge kind="FIXTURE" /> : null}</>}
      visual={<TradeLevels side={s.side} entryLow={s.entryLow} entryHigh={s.entryHigh} stopLoss={s.stopLoss} targets={s.targets} caption="Entry, stop and targets as sent" />}
      figures={<>
        <Figures label="Signal at a glance" items={[
          { label: "Direction", value: <span className="cluster g6">{direction(s)}</span>, tone: direction(s) === "Bullish" ? "pos" : "neg" },
          { label: "Strike", value: s.strike !== null ? `₹${s.strike}${s.optionType ? ` ${s.optionType}` : ""}` : "no contract", tone: s.strike !== null ? "default" : "muted" },
          { label: "Entry", value: <span className="num">{entryText(s)}</span> },
          { label: "Stop-loss", value: s.stopLoss === null ? "—" : <span className="num">{s.stopLoss}</span>, tone: s.stopLoss === null ? "muted" : "neg" },
        ]} />
        <p className="small m-0 mt-3"><span className={`badge ${st.tone === "pending" ? "b-warn" : st.tone === "ok" ? "b-ok" : "b-neutral"}`} data-testid="signal-status">{st.text}</span> <span className="xs muted">valid until {formatIst(d?.validUntil ?? s.expiresAt)}</span></p>
      </>}
      actions={d ? <DecisionActions d={d} layout="reference" middle={<button type="button" className="btn rinfo" onClick={onMore}><Icon name="info" />More info</button>} />
        : <div className="ractrow" role="group" aria-label="Decide"><button type="button" className="btn rinfo" onClick={onMore}><Icon name="info" />More info</button></div>} />
  );
}

/** The numbered review panel beside the card: overview, levels, size and risk, evidence, decision, and the next step. */
function SignalReview({ s }: { s: TraderSignal }) {
  const d = s.decision, st = stateOf(s);
  return (
    <ReviewPanel kind="Signal Review" label={`Signal review: ${instrumentLabel(s)}`} id="sig-review-panel" testId="signal-review" status={<StatusPill tone={st.tone}>{st.pill}</StatusPill>}
      title={<>{s.underlying} –</>} titleTag={tagOf(s)} meta={<><span>{SOURCE_LABEL[s.source] ?? s.source}</span><span>sent {formatIst(s.distributedAt)}</span></>}
      footer={<div className="ractrow">{d ? <Link className="btn rinfo" href={`/decisions/${d.id}`}>{d.workflowState === "PENDING" ? "Review and decide" : "Open decision"}</Link> : null}<Link className="btn" href={`/research/${s.candidateId}`}>Research</Link></div>}>
      <RSection n={1} icon="bars" title="Signal Overview" as="h3">
        <KV2 label="Signal overview" items={[["Exchange", s.exchange], ["Strike", s.strike !== null ? `₹${s.strike}` : "no contract chosen"], ["Segment", s.optionType ? "Options" : "Cash"], ["Entry", entryText(s)], ["Expiry", s.expiry ?? "—"], ["Source", SOURCE_LABEL[s.source] ?? s.source]]} />
        <Note tone={s.dataSource === "FIXTURE" ? "pending" : "ok"}>{s.setup ? `${label(s.setup)} setup` : "Setup not provided"} · {direction(s).toLowerCase()} {s.optionType ? `${s.optionType === "CE" ? "call" : "put"} ` : ""}{s.side === "BUY" ? "bought" : "sold"}{s.dataSource === "FIXTURE" ? " · synthetic fixture data, not a market" : ""}.</Note>
      </RSection>
      <RSection n={2} icon="target" title="Entry, Target & Stop Loss" as="h3">
        <CompareTable caption="Levels as sent" columns={["Field", "As sent"]} highlight={1} rows={[
          ["Entry", entryText(s)], ["Stop loss", s.stopLoss === null ? "—" : String(s.stopLoss)], ...s.targets.map((t, i) => [`Target ${i + 1}`, String(t)] as [string, string]), ["Valid until", formatIst(d?.validUntil ?? s.expiresAt)],
        ]} />
        <Note tone="info">Levels exactly as recorded. Nothing is recalculated in the browser; size and the stop check come from your decision below.</Note>
      </RSection>
      {d ? <DecisionSections id={d.id} /> : (
        <RSection n={3} icon="coins" title="Risk & Capital" as="h3"><Note tone="neutral">Not sized yet: the decision cycle sizes this signal with your own capital and limits, then it appears here.</Note></RSection>
      )}
      <EvidenceSection candidateId={s.candidateId} n={4} />
      <RSection n={5} icon="shield" title="Decision & Warnings" as="h3">
        <KV2 label="Decision" items={[["Your decision", d ? label(d.workflowState) : "not created yet"], ["Engine verdict", d ? label(d.outcome) : "—"], ["Valid until", formatIst(d?.validUntil ?? s.expiresAt)], ["Signal state", label(s.state)]]} />
        {d?.workflowState === "PENDING" ? (d.outcome === "QUALIFIED" ? <Note tone="ok">Eligible for your approval. Risk checks run again at the moment you confirm.</Note> : <Note tone="pending">Only a QUALIFIED decision can be approved; this one can only be rejected.</Note>)
          : <Note tone="neutral">{st.text}.</Note>}
      </RSection>
      <RSection n={6} icon="gavel" title="Your Decision" as="h3">
        <p className="small m-0">Approve or reject on the signal card. Approval records your decision only and places no order: the paper order is a separate step. Learn: <Link href="/learn#lesson-card">the parts of a recommendation</Link> · <Link href="/learn#lesson-rr">reward and risk</Link> · <Link href="/learn#lesson-approval">what approval does</Link>.</p>
      </RSection>
    </ReviewPanel>
  );
}

/** [03] the size and risk the engine recorded for this trader's own account (the decision record). */
function DecisionSections({ id }: { id: string }) {
  const q = useDecisionDetail(id), x = q.data?.decision, z = x?.permittedSize ?? null, sl = x?.stopLossValidation ?? null;
  return (
    <RSection n={3} icon="coins" title="Risk & Capital" as="h3" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
      {q.isLoading ? <p className="small muted m-0" role="status">Loading the size…</p> : q.error || !x ? <Note tone="pending">The decision record could not be read; open the decision for its size.</Note> : <>
        <Figures label="Size and risk as recorded" items={[
          { label: "Quantity (lots)", value: z ? <span className="num">{z.lots}</span> : "—", tone: z ? "default" : "muted" },
          { label: "Units", value: z ? <span className="num">{z.quantity}</span> : "—", tone: z ? "default" : "muted" },
          { label: "Max loss at stop", value: z ? formatMoney(z.maxLossAtStop) : "—", tone: z ? "neg" : "muted" },
          { label: "Gross exposure", value: z ? formatMoney(z.grossExposure) : "—", tone: z ? "default" : "muted" },
        ]} />
        <Note tone={sl?.result === "VALID" ? "ok" : sl ? "pending" : "neutral"}>{sl ? `Stop-loss check: ${label(sl.result)}${sl.ruleVersion ? ` (${sl.ruleVersion})` : ""}` : "No stop-loss validation is recorded"}{z ? ` · limited by ${label(z.binding).toLowerCase()}` : " · no size: not tradable as recorded"}.</Note>
      </>}
    </RSection>
  );
}

/** [04] the research package in counts (a count of stored reports; no score is derived). */
function EvidenceSection({ candidateId, n }: { candidateId: string; n: number }) {
  const q = useResearchWorkspace(candidateId), present = q.data && q.data.package !== null ? (q.data as ResearchPresent) : null, b = present?.package ?? null;
  const done = b ? b.reports.filter((r) => r.executionStatus === "COMPLETED") : [];
  return (
    <RSection n={n} icon="brain" title="Intelligence & Evidence" as="h3" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
      {q.isLoading ? <p className="small muted m-0" role="status">Loading the research…</p> : !b || !present ? <Note tone="neutral">No research package is stored for this signal yet.</Note> : <>
        <KV2 label="Research" items={[["Assessment", label(present.assessment.replace(/^RESEARCH_/, ""))], ["Checks completed", `${done.length} of ${b.reports.length}`], ["Supporting", String(done.filter((r) => r.verdict === "SUPPORTIVE").length)], ["Against", String(done.filter((r) => ["CAUTION", "ADVERSE", "BLOCKING"].includes(r.verdict)).length)], ["Required missing", String(b.missingRequired.length)], ["Stored", formatIst(present.createdAt)]]} />
        <Note tone={b.halt ? "pending" : "info"}>{b.halt ? "The research stopped: a required check has no result or a check blocks it." : "Research is evidence, not approval."}</Note>
      </>}
    </RSection>
  );
}
