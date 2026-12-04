"use client";
/**
 * TRADER · Opportunities (terminal). Replaces the classic Signals screen (src/components/signals/SignalsScreen.tsx): the opportunities the administrator distributed to THIS trader,
 * with status filters and counts, a search and an order, a detail drawer (overview, levels as sent, the size and risk the engine recorded for the trader's own account, the research
 * evidence, the decision and its warnings) and the same approve / reject / cancel as the Decisions area (../approvals/DecideActions.tsx: the classic request, unchanged).
 * The approval inbox (0086) stays on this page, as in the classic screen. Paper orders (market, limit or stop entry) are requested on the full decision (/decisions/[id]) after approval.
 * Every figure is the server's: nothing is sized, summed or recalculated here. Paper only.
 */
import Link from "next/link";
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import type { PublicUser } from "@twins/api-contracts";
import { useOwnTraderPolicy, useSignals } from "@/api/hooks";
import { useDecisionDetail } from "@/api/strategyHooks";
import { useResearchWorkspace } from "@/api/researchHooks";
import type { ResearchPresent } from "@/api/researchTypes";
import type { TraderSignalT as TraderSignal } from "@/api/traderTypes";
import { formatIst, formatMoney } from "@/lib/format";
import { SOURCE_LABEL, instrumentLabel } from "@/components/desk/parts";
import { Async, Badge, Button, Callout, DataTable, Drawer, EmptyState, Freshness, KeyValue, Loading, Metric, Metrics, PageHeader, Panel, SearchInput, SelectField, TabPanel, Tabs, Toolbar, type Tone } from "@/ds/components";
import { DecideActions } from "../approvals/DecideActions";
import { Validity, mayOpen, mayOpenDetail, words } from "../approvals/shared";
import { ApprovalInboxPanel } from "./Inbox";

export const PATHS = ["/signals"];

const NEXT: Record<string, { text: string; tone: Tone; pill: string }> = {
  PENDING: { text: "Waiting for your approval", tone: "warn", pill: "Pending approval" }, APPROVED: { text: "Approved: paper order next", tone: "ok", pill: "Approved" },
  REJECTED: { text: "You rejected it", tone: "bad", pill: "Rejected" }, EXPIRED: { text: "Expired", tone: "off", pill: "Expired" },
  SUPERSEDED: { text: "Replaced by a newer decision", tone: "off", pill: "Superseded" }, CANCELLED: { text: "Cancelled", tone: "off", pill: "Cancelled" },
};
const EVALUATING = { text: "Being evaluated for your account", tone: "info" as Tone, pill: "Being evaluated" };
export const stateOf = (s: TraderSignal) => (s.decision ? NEXT[s.decision.workflowState] ?? { text: words(s.decision.workflowState), tone: "off" as Tone, pill: words(s.decision.workflowState) } : EVALUATING);
const entryText = (s: TraderSignal): string => (s.entryLow !== null && s.entryHigh !== null && s.entryLow !== s.entryHigh ? `${s.entryLow} to ${s.entryHigh}` : String(s.entryLow ?? s.entryHigh ?? "—"));
/** Direction in words from the side and the option type (a call bought or a put sold is bullish): a naming rule, not a calculation. */
const direction = (s: TraderSignal): "Bullish" | "Bearish" => ((s.side === "BUY") === (s.optionType !== "PE") ? "Bullish" : "Bearish");
const tagOf = (s: TraderSignal): string => `${s.side}${s.optionType ? ` ${s.optionType}` : ""}`;
const validOf = (s: TraderSignal): string => s.decision?.validUntil ?? s.expiresAt;

type View = "all" | "pending" | "approved" | "rejected" | "archived";
const ARCHIVED = new Set(["EXPIRED", "SUPERSEDED", "CANCELLED"]);
const inView = (v: View, s: TraderSignal): boolean => {
  const w = s.decision?.workflowState;
  return v === "all" ? true : v === "pending" ? w === "PENDING" : v === "approved" ? w === "APPROVED" : v === "rejected" ? w === "REJECTED" : !!w && ARCHIVED.has(w);
};
type Order = "newest" | "oldest" | "expiring";
const cmp = (x: string, y: string): number => (x === y ? 0 : x < y ? -1 : 1);

export function SignalsArea({ user }: { user: PublicUser; path: string }) {
  const q = useSignals(100), pol = useOwnTraderPolicy(), list = useMemo(() => q.data?.signals ?? [], [q.data]), p = pol.data?.policy ?? null;
  const [view, setView] = useState<View>("all"), [text, setText] = useState(""), [order, setOrder] = useState<Order>("newest"), [open, setOpen] = useState<string | null>(null);
  const needle = text.trim().toLowerCase();
  const shown = useMemo(() => {
    const f = list.filter((s) => inView(view, s) && (!needle || `${s.underlying} ${s.setup ?? ""} ${SOURCE_LABEL[s.source] ?? s.source} ${s.exchange}`.toLowerCase().includes(needle)));
    // equal times keep the server's own order (newest first), so the list never reshuffles
    const by = order === "newest" ? (a: TraderSignal, b: TraderSignal) => cmp(b.distributedAt, a.distributedAt) : order === "oldest" ? (a: TraderSignal, b: TraderSignal) => cmp(a.distributedAt, b.distributedAt)
      : (a: TraderSignal, b: TraderSignal) => cmp(validOf(a), validOf(b));
    return [...f].sort(by);
  }, [list, view, needle, order]);
  const count = (v: View): number | null => (q.data ? list.filter((s) => inView(v, s)).length : null);
  const pending = count("pending") ?? 0, fixture = list.some((s) => s.dataSource === "FIXTURE"), sel = list.find((s) => s.candidateId === open) ?? null;
  const receiving = !p ? "everything your administrator distributes" : !p.signalsEnabled ? "nothing: your administrator has paused your signals" : [p.sources ? p.sources.map((x) => (x === "TELEGRAM" ? "Telegram" : "independent")).join(" and ") : "every origin", p.underlyings ? p.underlyings.join(", ") : "every instrument"].join(" · ");
  const canApprovals = mayOpen(user.role, "/approvals"), canSettings = mayOpen(user.role, "/settings");
  return (
    <>
      <PageHeader title="Opportunities" subtitle="The signals your administrator sent you. Review, analyse and act on each one; each is sized for your own paper account."
        meta={<span className="ds-status"><Badge tone="info">Paper trading only</Badge>{fixture && <Badge tone="warn">Contains test data</Badge>}</span>}
        actions={<>
          <Button onClick={() => void q.refetch()}><RefreshCw size={14} aria-hidden />Refresh</Button>
          {pending > 0 && canApprovals && <Link className="ds-btn ds-btn-primary" href="/approvals">Review decisions ({pending})</Link>}
        </>} />
      <Callout><span data-testid="sig-policy">You receive {pol.data ? receiving : pol.isLoading ? "…" : "what your administrator distributes (your settings could not be read)"}. Set by your administrator; each signal is sized with your own capital and limits, and your own risk policy can only make it smaller.</span></Callout>
      <Metrics label="Signals sent to you">
        <Metric label="Sent to you" source="Signals sent to you (server)" value={q.data ? String(list.length) : null} sub="latest 100" missingReason={q.isLoading ? "Loading" : "Signals not loaded"} />
        <Metric label="Waiting for your approval" source="Signals sent to you (server)" value={q.data ? String(pending) : null} missingReason={q.isLoading ? "Loading" : "Signals not loaded"} />
        <Metric label="Approved" source="Signals sent to you (server)" value={count("approved") === null ? null : String(count("approved"))} sub="paper order is a separate step" missingReason={q.isLoading ? "Loading" : "Signals not loaded"} />
      </Metrics>
      <Panel title="Signals" meta={<Freshness at={q.dataUpdatedAt ? new Date(q.dataUpdatedAt).toISOString() : null} staleAfterSec={300} />} flush>
        <div className="ds-panel-body ds-grid">
          <Tabs label="Show signals" value={view} onChange={(v) => { setView(v); setOpen(null); }} tabs={[
            { id: "all", label: "All signals", count: count("all") }, { id: "pending", label: "Pending", count: count("pending") }, { id: "approved", label: "Approved", count: count("approved") },
            { id: "rejected", label: "Rejected", count: count("rejected") }, { id: "archived", label: "Archived", count: count("archived") },
          ]} />
          <Toolbar>
            <SearchInput label="Search signals" value={text} onChange={(e) => setText(e.target.value)} />
            <SelectField id="sig-order" label="Order" value={order} onChange={(e) => setOrder(e.target.value as Order)} options={[{ value: "newest", label: "Newest" }, { value: "oldest", label: "Oldest" }, { value: "expiring", label: "Expiring first" }]} />
          </Toolbar>
        </div>
        <TabPanel id={view}>
          <Async q={q} isEmpty={(d) => d.signals.length === 0} empty={<EmptyState title="No signals yet" action={canSettings ? <Link className="ds-btn ds-btn-sm" href="/settings">Check my settings</Link> : undefined}>They appear here when your administrator sends one; make sure your paper account, capital and risk limits are set in Settings.</EmptyState>}>{() => (
            <DataTable<TraderSignal> caption="Signals sent to you" rows={shown} rowKey={(s) => s.candidateId} onOpen={(s) => setOpen(s.candidateId)} selected={open}
              empty={<p className="ds-state" role="status">No signal in this view. Choose another tab or clear the search.</p>} columns={[
                { key: "i", header: "Instrument", render: (s) => <><span className="ds-strong">{instrumentLabel(s)}</span> <Badge tone={s.side === "BUY" ? "ok" : "bad"}>{tagOf(s)}</Badge></>, sort: (s) => s.underlying },
                { key: "d", header: "Direction", render: (s) => <Badge tone={direction(s) === "Bullish" ? "ok" : "bad"}>{direction(s)}</Badge> },
                { key: "o", header: "Origin", render: (s) => <span className="ds-small">{SOURCE_LABEL[s.source] ?? s.source}</span> },
                { key: "e", header: "Entry", num: true, render: (s) => entryText(s) },
                { key: "sl", header: "Stop", num: true, render: (s) => (s.stopLoss === null ? "—" : String(s.stopLoss)) },
                { key: "st", header: "Status", render: (s) => <span data-testid="signal-status"><Badge tone={stateOf(s).tone}>{stateOf(s).pill}</Badge></span>, sort: (s) => s.decision?.workflowState ?? "" },
                { key: "v", header: "Valid until", render: (s) => <Validity until={validOf(s)} />, sort: (s) => validOf(s) },
                { key: "t", header: "Sent", render: (s) => <span className="ds-small ds-num">{formatIst(s.distributedAt)}</span>, sort: (s) => s.distributedAt },
              ]} />
          )}</Async>
        </TabPanel>
      </Panel>
      <ApprovalInboxPanel user={user} />
      <Drawer open={!!sel} title={sel ? `${instrumentLabel(sel)} · ${tagOf(sel)}` : ""} onClose={() => setOpen(null)} footer={sel ? <SignalLinks s={sel} user={user} /> : undefined}>
        {sel && <SignalDetail s={sel} user={user} />}
      </Drawer>
    </>
  );
}

function SignalLinks({ s, user }: { s: TraderSignal; user: PublicUser }) {
  const d = s.decision;
  return <>
    {mayOpenDetail(user.role, "/research") && <Link className="ds-btn" href={`/research/${s.candidateId}`}>Research</Link>}
    {d && mayOpenDetail(user.role, "/decisions") && <Link className="ds-btn ds-btn-primary" href={`/decisions/${d.id}`}>{d.workflowState === "PENDING" ? "Review and decide" : "Open decision"}</Link>}
  </>;
}

/** The detail drawer: overview, levels as sent, size and risk, evidence, decision and warnings, then the decision itself. */
function SignalDetail({ s, user }: { s: TraderSignal; user: PublicUser }) {
  const d = s.decision, st = stateOf(s), learn = mayOpen(user.role, "/learn"), qc = useQueryClient();
  return (
    <div className="ds-grid" data-testid="signal-review">
      <p className="ds-status"><span data-testid="signal-status"><Badge tone={st.tone}>{st.text}</Badge></span><span className="ds-small ds-muted">{SOURCE_LABEL[s.source] ?? s.source} · sent {formatIst(s.distributedAt)}</span>{s.dataSource === "FIXTURE" && <Badge tone="warn">Contains test data</Badge>}</p>
      <Panel title="Signal overview">
        <KeyValue rows={[["Exchange", s.exchange], ["Segment", s.optionType ? "Options" : "Cash"], ["Strike", s.strike !== null ? `₹${s.strike}${s.optionType ? ` ${s.optionType}` : ""}` : "no contract chosen"], ["Expiry", s.expiry ?? "—"],
          ["Direction", direction(s)], ["Setup", s.setup ? `${words(s.setup)} setup` : "Setup not provided"], ["Source", SOURCE_LABEL[s.source] ?? s.source], ["Signal state", words(s.state)]]} />
        {s.dataSource === "FIXTURE" && <p className="ds-hint ds-mt-2">Synthetic fixture data, not a market.</p>}
      </Panel>
      <Panel title="Entry, targets and stop loss" flush>
        <DataTable<[string, string]> caption="Levels as sent" rows={[["Entry", entryText(s)], ["Stop loss", s.stopLoss === null ? "—" : String(s.stopLoss)], ...s.targets.map((t, i) => [`Target ${i + 1}`, String(t)] as [string, string]), ["Valid until", formatIst(validOf(s))]]}
          rowKey={(r) => r[0]} columns={[{ key: "f", header: "Field", render: (r) => r[0] }, { key: "v", header: "As sent", num: true, render: (r) => r[1] }]} />
        <p className="ds-hint ds-panel-body">Levels exactly as recorded. Nothing is recalculated in the browser; size and the stop check come from your decision.</p>
      </Panel>
      {d ? <DecisionSize id={d.id} /> : <Panel title="Risk and capital"><p className="ds-small ds-muted">Not sized yet: the decision cycle sizes this signal with your own capital and limits, then it appears here.</p></Panel>}
      <Evidence candidateId={s.candidateId} />
      <Panel title="Decision and warnings">
        <KeyValue rows={[["Your decision", d ? words(d.workflowState) : "not created yet"], ["Engine verdict", d ? words(d.outcome) : "—"], ["Valid until", <Validity key="v" until={validOf(s)} />]]} />
        <div className="ds-mt-2">{d?.workflowState === "PENDING" ? (d.outcome === "QUALIFIED" ? <Callout>Eligible for your approval. Risk checks run again at the moment you confirm.</Callout> : <Callout tone="warn">Only a QUALIFIED decision can be approved; this one can only be rejected.</Callout>) : <p className="ds-small ds-muted">{st.text}.</p>}</div>
      </Panel>
      <Panel title="Your decision">
        <div className="ds-grid">
          {d ? <DecideActions d={d} onResult={() => { void qc.invalidateQueries({ queryKey: ["signals"] }); void qc.invalidateQueries({ queryKey: ["inbox"] }); }} /> : <p className="ds-small ds-muted">No decision exists yet, so there is nothing to approve.</p>}
          <p className="ds-small">Approval records your decision only and places no order: the paper order (market, limit or stop entry) is a separate step on the full decision.{learn && <> Learn: <Link href="/learn#lesson-card">the parts of a recommendation</Link> · <Link href="/learn#lesson-rr">reward and risk</Link> · <Link href="/learn#lesson-approval">what approval does</Link>.</>}</p>
        </div>
      </Panel>
    </div>
  );
}

/** The size and risk the engine recorded for this trader's own account (the decision record). */
function DecisionSize({ id }: { id: string }) {
  const q = useDecisionDetail(id), x = q.data?.decision, z = x?.permittedSize ?? null, sl = x?.stopLossValidation ?? null;
  return (
    <Panel title="Risk and capital" meta={<Freshness at={q.dataUpdatedAt ? new Date(q.dataUpdatedAt).toISOString() : null} staleAfterSec={300} />}>
      {q.isLoading ? <Loading rows={2} label="Loading the size" /> : q.error || !x ? <Callout tone="warn">The decision record could not be read; open the decision for its size.</Callout> : <div className="ds-grid">
        <Metrics label="Size and risk as recorded">
          <Metric label="Quantity (lots)" source="Decision record (server)" value={z ? String(z.lots) : null} missingReason="No size: not tradable as recorded" />
          <Metric label="Units" source="Decision record (server)" value={z ? String(z.quantity) : null} missingReason="No size recorded" />
          <Metric label="Max loss at stop" source="Decision record (server)" value={z ? formatMoney(z.maxLossAtStop) : null} missingReason="No size recorded" />
          <Metric label="Gross exposure" source="Decision record (server)" value={z ? formatMoney(z.grossExposure) : null} missingReason="No size recorded" />
        </Metrics>
        <p className="ds-small"><Badge tone={sl?.result === "VALID" ? "ok" : sl ? "warn" : "off"}>{sl ? `Stop-loss check: ${words(sl.result)}` : "No stop-loss validation"}</Badge> <span className="ds-muted">{sl?.ruleVersion ? `(${sl.ruleVersion}) ` : ""}{z ? `limited by ${words(z.binding).toLowerCase()}` : "no size: not tradable as recorded"}</span></p>
      </div>}
    </Panel>
  );
}

/** The research package in counts (a count of stored reports; no score is derived). */
function Evidence({ candidateId }: { candidateId: string }) {
  const q = useResearchWorkspace(candidateId), present = q.data && q.data.package !== null ? (q.data as ResearchPresent) : null, b = present?.package ?? null;
  const done = b ? b.reports.filter((r) => r.executionStatus === "COMPLETED") : [];
  return (
    <Panel title="Intelligence and evidence" meta={<Freshness at={q.dataUpdatedAt ? new Date(q.dataUpdatedAt).toISOString() : null} staleAfterSec={900} />}>
      {q.isLoading ? <Loading rows={2} label="Loading the research" /> : !b || !present ? <p className="ds-small ds-muted">No research package is stored for this signal yet.</p> : <div className="ds-grid">
        <KeyValue rows={[["Assessment", words(present.assessment.replace(/^RESEARCH_/, ""))], ["Checks completed", `${done.length} of ${b.reports.length}`], ["Supporting", String(done.filter((r) => r.verdict === "SUPPORTIVE").length)],
          ["Against", String(done.filter((r) => ["CAUTION", "ADVERSE", "BLOCKING"].includes(r.verdict)).length)], ["Required missing", String(b.missingRequired.length)], ["Stored", formatIst(present.createdAt)]]} />
        <Callout tone={b.halt ? "warn" : "info"}>{b.halt ? "The research stopped: a required check has no result or a check blocks it." : "Research is evidence, not approval."}</Callout>
      </div>}
    </Panel>
  );
}
