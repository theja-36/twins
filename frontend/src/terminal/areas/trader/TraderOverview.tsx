"use client";
/**
 * TRADER · Overview (terminal). Action first: what waits for the trader's decision, then open paper positions, then the latest signals; capital and recent activity alongside.
 * Same hooks and the same server figures as the classic Home (src/components/desk/OverviewScreen.tsx): nothing financial is summed or derived in the browser; a missing figure says
 * "Not available" with the reason. Paper only: the mode pill in the frame and the page meta say so.
 */
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import type { PublicUser } from "@twins/api-contracts";
import { useApprovals, useDecisions, useOpenPositions, useSignals } from "@/api/hooks";
import { usePortfolio, useSelectedAccount } from "@/api/controlHooks";
import { formatIst, formatMoney, formatQty } from "@/lib/format";
import { istDay } from "@/lib/marketClock";
import { SOURCE_LABEL, instrumentLabel, label } from "@/components/desk/parts";
import { Async, Badge, Button, Callout, DataTable, EmptyState, Freshness, Grid, KeyValue, Metric, Metrics, PageHeader, Panel, type Tone } from "@/ds/components";

const sign = (v: string | null | undefined): "up" | "down" | undefined => { const n = v === null || v === undefined ? NaN : Number(v); return Number.isFinite(n) && n !== 0 ? (n > 0 ? "up" : "down") : undefined; };
const Pnl = ({ v }: { v: string | null }) => v === null ? <span className="ds-muted" title="No fresh price">—</span> : <span className={`ds-num ${sign(v) ? `ds-${sign(v)}` : ""}`}>{formatMoney(v)}</span>;
const STATE_TONE: Record<string, Tone> = { PENDING: "warn", APPROVED: "ok", AUTO_APPROVED: "ok", EXECUTED: "ok", REJECTED: "bad", EXPIRED: "off", CANCELLED: "off" };
const at = (ms: number) => (ms ? new Date(ms).toISOString() : null);

export function TraderOverview({ user }: { user: PublicUser }) {
  const qc = useQueryClient(), sel = useSelectedAccount(), pf = usePortfolio(sel.accountId), appr = useApprovals(), dec = useDecisions(6), pos = useOpenPositions(5), sig = useSignals(100);
  const facts = pf.data?.facts ?? null, marks = pf.data?.open ?? null, pending = appr.data?.pending ?? [], list = sig.data?.signals ?? [];
  const today = istDay(new Date()), todays = list.filter((c) => istDay(new Date(c.distributedAt)) === today), waiting = list.filter((c) => c.decision?.workflowState === "PENDING");
  const name = new Map(list.map((c) => [c.candidateId, instrumentLabel(c)] as const)), noAccount = !!sel.query.data && sel.accounts.length === 0;
  const fixture = list.some((x) => x.dataSource === "FIXTURE");
  const refresh = () => { for (const k of ["portfolio", "approvals", "decisions", "positions", "signals"]) void qc.invalidateQueries({ queryKey: [k] }); };
  return (
    <>
      <PageHeader title="Overview" subtitle={`${user.displayName ?? user.email} · your capital, decisions and open paper positions.`}
        meta={<span className="ds-status"><Badge tone="info">Paper trading only</Badge>{fixture && <Badge tone="warn">Contains test data</Badge>}</span>}
        actions={<>
          <Button onClick={refresh}><RefreshCw size={14} aria-hidden />Refresh</Button>
          {pending.length > 0 ? <Link className="ds-btn ds-btn-primary" href="/approvals">Review {pending.length} decision{pending.length === 1 ? "" : "s"}</Link> : <Link className="ds-btn ds-btn-primary" href="/signals">See opportunities</Link>}
        </>} />
      {noAccount && <Callout tone="warn"><strong>First step:</strong> <Link href="/capital-risk">open a paper account and set your capital</Link>.</Callout>}
      <Metrics label="Today">
        <Metric label="Available capital" source="Portfolio facts (server)" value={facts?.availableCapital ? formatMoney(facts.availableCapital) : null}
          sub={facts?.totalCapital ? `of ${formatMoney(facts.totalCapital)} total` : undefined} missingReason={pf.isLoading ? "Loading" : sel.account ? "Capital not set yet" : "No paper account"} />
        <Metric label="Realised P&L" source="Portfolio facts (server)" value={facts ? formatMoney(facts.realizedPnl) : null} tone={sign(facts?.realizedPnl)} sub="Since the account opened" missingReason={pf.isLoading ? "Loading" : "No paper account"} />
        <Metric label="Open positions" source="Portfolio facts (server)" value={facts ? String(facts.openPositions) : pos.data ? String(pos.data.positions.length) : null}
          sub={marks && marks.positions > 0 ? (marks.unrealizedPnl !== null ? <>Unrealised <Pnl v={marks.unrealizedPnl} /> · {marks.marked} of {marks.positions} priced</> : "None priced: no fresh price") : "Paper"} />
        <Metric label="Waiting for you" source="Approval queue" value={appr.data ? String(pending.length) : null} sub={pending[0] ? `Next expires ${formatIst(pending[0].validUntil)}` : "Nothing to decide"} missingReason="Queue not loaded" />
        <Metric label="Signals today" source="Signals sent to you" value={sig.data ? String(todays.length) : null} sub={sig.data ? `${waiting.length} awaiting a decision` : undefined} missingReason="Signals not loaded" />
      </Metrics>
      <Grid main>
        <div className="ds-grid">
          <Panel title="Waiting for your decision" meta={<Freshness at={at(appr.dataUpdatedAt)} staleAfterSec={120} />} actions={pending.length > 0 ? <Link className="ds-btn ds-btn-sm" href="/approvals">Open queue</Link> : null} flush>
            <Async q={appr} isEmpty={(d) => d.pending.length === 0} empty={<EmptyState title="Nothing waits for you">New decisions appear here when a signal passes the risk checks.</EmptyState>}>{(d) => (
              <DataTable caption="Decisions waiting for approval" rows={d.pending.slice(0, 5)} rowKey={(p) => p.id} columns={[
                { key: "i", header: "Trade", render: (p) => <Link href="/approvals" className="ds-strong">{name.get(p.candidateId) ?? "Decision"}</Link> },
                { key: "v", header: "Valid until", render: (p) => <span className="ds-num">{formatIst(p.validUntil)}</span>, sort: (p) => p.validUntil },
              ]} />)}</Async>
          </Panel>
          <Panel title="Open paper positions" meta={<Freshness at={at(pos.dataUpdatedAt)} staleAfterSec={120} />} actions={<Link className="ds-btn ds-btn-sm ds-btn-ghost" href="/paper">Orders and fills</Link>} flush>
            <Async q={pos} isEmpty={(d) => d.positions.length === 0} empty={<EmptyState title="No open paper position" />}>{(d) => (
              <DataTable caption="Open paper positions" rows={d.positions} rowKey={(p) => p.id} columns={[
                { key: "i", header: "Instrument", render: (p) => <span className="ds-strong">{p.instrument}</span>, sort: (p) => p.instrument },
                { key: "q", header: "Qty", num: true, render: (p) => formatQty(p.quantity) },
                { key: "e", header: "Entry", num: true, render: (p) => formatMoney(p.avgEntryPrice) },
                { key: "s", header: "Stop", num: true, render: (p) => (p.stopLoss === null ? "—" : formatMoney(p.stopLoss)) },
                { key: "u", header: "Unrealised", num: true, render: (p) => <Pnl v={p.unrealizedPnl} /> },
              ]} />)}</Async>
          </Panel>
          <Panel title="Latest signals" meta={<Freshness at={at(sig.dataUpdatedAt)} staleAfterSec={300} />} actions={<Link className="ds-btn ds-btn-sm ds-btn-ghost" href="/signals">All opportunities</Link>} flush>
            <Async q={sig} isEmpty={(d) => d.signals.length === 0} empty={<EmptyState title="No signals yet">They appear when your administrator sends one.</EmptyState>}>{(d) => (
              <DataTable caption="Latest signals" rows={d.signals.slice(0, 6)} rowKey={(c) => c.candidateId} columns={[
                { key: "i", header: "Instrument", render: (c) => <Link href="/signals" className="ds-strong">{instrumentLabel(c)}</Link> },
                { key: "o", header: "Origin", render: (c) => <Badge>{SOURCE_LABEL[c.source] ?? c.source}</Badge> },
                { key: "s", header: "Status", render: (c) => c.decision ? <Badge tone={STATE_TONE[c.decision.workflowState] ?? "off"}>{label(c.decision.workflowState).toLowerCase()}</Badge> : <span className="ds-muted">Being evaluated</span> },
                { key: "e", header: "Entry", num: true, render: (c) => (c.entryLow === null ? "—" : formatMoney(String(c.entryLow))) },
              ]} />)}</Async>
          </Panel>
        </div>
        <div className="ds-grid">
          <Panel title="Capital" actions={<Link className="ds-btn ds-btn-sm ds-btn-ghost" href="/capital-risk">Manage</Link>}>
            <Async q={pf} isEmpty={(d) => !d.facts} empty={<EmptyState title={sel.account ? "Capital not set yet" : "No paper account yet"} action={<Link className="ds-btn ds-btn-sm" href="/capital-risk">Set up</Link>} />}>{() => facts && (
              <KeyValue rows={[["Total capital", facts.totalCapital ? formatMoney(facts.totalCapital) : "Not set"], ["Allocated to open positions", formatMoney(facts.allocatedNotional)], ["Available", facts.availableCapital ? formatMoney(facts.availableCapital) : null], ["Unallocated", facts.unallocatedCapital ? formatMoney(facts.unallocatedCapital) : null]]} />
            )}</Async>
          </Panel>
          <Panel title="Recent activity" actions={<Link className="ds-btn ds-btn-sm ds-btn-ghost" href="/approvals">History</Link>} flush>
            <Async q={dec} isEmpty={(d) => d.decisions.length === 0} empty={<EmptyState title="Nothing has happened yet">Decisions appear here as signals are evaluated.</EmptyState>}>{(d) => (
              <ul className="ds-list">{d.decisions.map((x) => (
                <li key={x.id}><div className="ds-list-main"><div className="ds-list-title">{name.get(x.candidateId) ?? "Decision"}</div><div className="ds-list-sub">{label(x.outcome).toLowerCase()} · {formatIst(x.createdAt)}</div></div>
                  <span className="ds-list-aside"><Badge tone={STATE_TONE[x.workflowState] ?? "off"}>{label(x.workflowState).toLowerCase()}</Badge></span></li>
              ))}</ul>)}</Async>
          </Panel>
        </div>
      </Grid>
    </>
  );
}
