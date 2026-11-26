"use client";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import type { PublicUser } from "@twins/api-contracts";
import { useApprovals, useDecisions, useOpenPositions, useSignals } from "@/api/hooks";
import { usePortfolio, useSelectedAccount } from "@/api/controlHooks";
import { useOutcomes } from "@/api/analyticsHooks";
import { deriveState } from "@/state/dataState";
import { formatIst, formatMoney } from "@/lib/format";
import { istDay, marketByClock } from "@/lib/marketClock";
import { DecisionStatusBadge, MoneyValue, PnlValue, PriceValue, ProvenanceBadge, QtyValue } from "@/ui/badges";
import { ResultBars } from "@/ui/charts";
import { Icon } from "@/ui/icons";
import { PageHead, Stat } from "@/ui/primitives";
import { HomeTabs } from "@/components/desk/HomeTabs";
import { DataRegion } from "@/ui/state";
import { DataTable } from "@/ui/table";
import { KeyFigures, Meter } from "@/ui/workstation";
import { WorkflowStrip } from "./WorkflowStrip";
import { LoadedAt, Section, SOURCE_LABEL, instrumentLabel, label } from "./parts";

/** Kept here for existing imports; the shell's market indicator uses the same rule (src/lib/marketClock.ts). */
export { marketByClock };

/** The headline is read only when the explanation actually carries one as text (the approvals contract does not type it); otherwise the row says so. */
const headlineOf = (e: unknown): string | null => (typeof e === "object" && e !== null && typeof (e as { headline?: unknown }).headline === "string" ? (e as { headline: string }).headline : null);

/**
 * Personal overview (the trader's Home; Phase 3 layout: action first). Key-figure cards on top (each a link); then, in priority order, what waits for the trader's approval, their open
 * positions with the unrealised result, the recorded results of closed trades as bars and the latest signals on the left; capital and recent activity on the right. Only server figures: nothing is summed or derived
 * in the browser (the capital bar is scaled by the stylesheet from two backend values), every card says where its number comes from when that matters, and an empty card offers its
 * one next action. The market session is shown in the top bar, by the clock.
 */
export function OverviewScreen({ user }: { user: PublicUser }) {
  const qc = useQueryClient(), sel = useSelectedAccount(), pf = usePortfolio(sel.accountId), appr = useApprovals(), dec = useDecisions(6), pos = useOpenPositions(5), sig = useSignals(100), out = useOutcomes({ limit: 25 });
  const today = istDay(new Date());
  const pending = appr.data?.pending ?? [], decisions = dec.data?.decisions ?? [], positions = pos.data?.positions ?? [], list = sig.data?.signals ?? [], facts = pf.data?.facts ?? null, marks = pf.data?.open ?? null;
  const todays = list.filter((c) => istDay(new Date(c.distributedAt)) === today), waiting = list.filter((c) => c.decision?.workflowState === "PENDING");
  const fixture = list.some((x) => x.dataSource === "FIXTURE");
  const name = new Map(list.map((c) => [c.candidateId, instrumentLabel(c)] as const));
  const s = (q: { isLoading: boolean; error: unknown; data: unknown }, empty: boolean) => deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty, privateRoute: true });
  const dash = <span className="muted">—</span>, noAccount = !!sel.query.data && sel.accounts.length === 0, next = pending[0];
  const results = (out.data?.data ?? []).filter((r) => r.netPnl !== null && r.closedAt !== null).map((r) => ({ at: r.closedAt as string, value: r.netPnl as string, label: r.instrument }));
  const outFixture = (out.data?.data ?? []).some((r) => r.dataSource === "FIXTURE");
  const refresh = () => { for (const k of ["portfolio", "approvals", "decisions", "positions", "signals", "analytics"]) void qc.invalidateQueries({ queryKey: [k] }); void pf.refetch(); void out.refetch(); };
  return (
    <>
      <HomeTabs current="overview" pending={pending.length} />
      <PageHead title="Personal overview" subtitle="Your capital, results, open positions and decisions at a glance." art="trading-candles"
        status={<><ProvenanceBadge kind="PAPER" />{fixture && <ProvenanceBadge kind="FIXTURE" />}</>} facts={<span>{user.displayName ?? user.email} · paper trading only</span>}
        actions={<>
          <button type="button" className="btn" onClick={refresh}><Icon name="refresh" />Refresh</button>
          {pending.length > 0 ? <Link className="btn primary" href="/approvals">Review decisions <span className="count" aria-label={`${pending.length} pending`}>{pending.length}</span></Link> : <Link className="btn primary" href="/signals">See signals</Link>}
        </>} />
      <div className="grid">
        {noAccount && <p className="panel small m-0" data-testid="home-next"><b>First step:</b> <Link href="/settings">open a paper account and set your capital</Link>.</p>}
        <KeyFigures label="Today">
          <Stat href="/settings" icon="layers" tone="blue" label="Available capital" value={facts?.availableCapital ? <span className="num">{formatMoney(facts.availableCapital)}</span> : dash} sub={facts?.totalCapital ? `of ${formatMoney(facts.totalCapital)} total` : sel.account ? "not set" : "no paper account"} />
          <Stat href="/performance" icon="trend" tone="green" label="Realised P&L" value={facts ? <PnlValue value={facts.realizedPnl} /> : dash} sub="since the account opened" />
          <Stat href="/portfolio" icon="doc" tone="grey" label="Open positions" value={facts ? facts.openPositions : pos.data ? positions.length : dash}
            sub={marks && marks.positions > 0 ? (marks.unrealizedPnl !== null ? <>Unrealised <PnlValue value={marks.unrealizedPnl} /> · {marks.marked} of {marks.positions} valued</> : "none valued: no fresh price") : "paper"} />
          <Stat hot={pending.length > 0} href="/approvals" icon="clock" tone="amber" label="Pending approvals" value={appr.data ? pending.length : dash}
            sub={next ? <>Next: {headlineOf(next.explanation) ?? name.get(next.candidateId) ?? "a decision"} · until {formatIst(next.validUntil).replace(/^.*, /, "")}</> : "waiting for you"} />
          <Stat href="/signals" icon="pulse" tone="blue" label="Signals today" value={sig.data ? todays.length : dash} sub={sig.data ? `${waiting.length} waiting for you` : undefined} />
        </KeyFigures>
        <div className="home-grid">
          <div className="home-main">
            <Section id="dec-h" title="Waiting for your approval" aside={<LoadedAt updatedAt={appr.dataUpdatedAt} />}>
              <DataRegion state={s(appr, pending.length === 0)} what="pending decisions" emptyHint="Nothing waits for you." onRetry={() => void appr.refetch()}>
                <ul className="queue" aria-label="Decisions waiting for you">
                  {pending.slice(0, 4).map((p) => (
                    <li key={p.id}>
                      <div className="min-w-0"><Link className="q-title" href={`/decisions/${p.id}`}>{headlineOf(p.explanation) ?? (name.get(p.candidateId) ?? "A decision")}</Link>
                        <div className="q-meta"><DecisionStatusBadge state={p.workflowState} /><span>{label(p.outcome)}</span><span>Valid until {formatIst(p.validUntil)}</span>{p.expired && <b className="t-alert">Expired</b>}</div></div>
                      <div className="q-act"><Link className="btn" href={`/decisions/${p.id}`}>Review</Link></div>
                    </li>
                  ))}
                </ul>
                {pending.length > 4 && <p className="small m-0 mt-2"><Link href="/approvals">All {pending.length} in the Approval Center</Link></p>}
              </DataRegion>
            </Section>
            <Section id="pos-h" title="Open positions" aside={<span className="aside-group"><LoadedAt updatedAt={pos.dataUpdatedAt} /><Link className="linkarrow" href="/paper">Orders and fills<Icon name="arrow" /></Link></span>}>
              <DataRegion state={s(pos, positions.length === 0)} what="open positions" emptyHint="No open paper position." onRetry={() => void pos.refetch()}>
                <DataTable caption="Open paper positions" rows={positions} rowKey={(p) => p.id} columns={[
                  { key: "i", header: "Instrument", render: (p) => <b>{p.instrument}</b> }, { key: "q", header: "Quantity", align: "right", render: (p) => <QtyValue value={p.quantity} /> },
                  { key: "e", header: "Entry", align: "right", hideOnMobile: true, render: (p) => <PriceValue value={p.avgEntryPrice} /> }, { key: "sl", header: "Stop", align: "right", hideOnMobile: true, render: (p) => <PriceValue value={p.stopLoss} /> },
                  { key: "u", header: "Unrealised", align: "right", render: (p) => (p.unrealizedPnl === null ? <span className="muted" title="No fresh price">—</span> : <PnlValue value={p.unrealizedPnl} />) },
                ]} />
              </DataRegion>
            </Section>
            <section className="panel" aria-labelledby="pnl-h">
              <div className="phead"><div><h2 id="pnl-h">P&amp;L</h2><p className="card-sub m-0 mt-1">Net result of each closed paper trade, after estimated charges.</p></div><span className="aside-group">{outFixture && <ProvenanceBadge kind="FIXTURE" />}<Link className="iconbtn" href="/performance?section=outcomes" aria-label="Open all outcomes" title="Open all outcomes"><Icon name="expand" /></Link></span></div>
              <DataRegion state={s(out, results.length === 0)} what="closed trades" emptyHint="No paper position has closed yet. Each closed trade appears here as one bar." onRetry={() => void out.refetch()}>
                <ResultBars points={results} label={`Net result of the last ${results.length} closed paper trades`} />
                <div className="chart-legend" aria-hidden="true"><span><i className="g" />Profit</span><span><i className="l" />Loss</span><span>One bar per closed trade, by close time</span></div>
              </DataRegion>
            </section>
            <Section id="opp-h" title="Latest signals" aside={<span className="aside-group"><LoadedAt updatedAt={sig.dataUpdatedAt} /><Link className="linkarrow" href="/signals">All signals<Icon name="arrow" /></Link></span>}>
              <DataRegion state={s(sig, list.length === 0)} what="signals" emptyHint="No signals yet. They appear when your administrator sends one." onRetry={() => void sig.refetch()}>
                <DataTable caption="Latest signals" rows={list.slice(0, 6)} rowKey={(c) => c.candidateId} columns={[
                  { key: "i", header: "Instrument", render: (c) => <Link href="/signals"><b>{instrumentLabel(c)}</b></Link> },
                  { key: "o", header: "Origin", render: (c) => <span className="badge b-neutral">{SOURCE_LABEL[c.source] ?? c.source}</span> },
                  { key: "st", header: "Status", hideOnMobile: true, render: (c) => (c.decision ? label(c.decision.workflowState) : "Being evaluated") },
                  { key: "e", header: "Entry", align: "right", hideOnMobile: true, render: (c) => (c.entryLow === null ? dash : <PriceValue value={String(c.entryLow)} />) },
                ]} />
              </DataRegion>
            </Section>
          </div>
          <div className="home-side">
            <section className="panel" aria-labelledby="cap-h" data-testid="home-capital">
              <div className="phead"><div><h2 id="cap-h">Capital</h2><p className="card-sub m-0 mt-1">Your paper-trading capital. Set it in Settings.</p></div><Link className="linkarrow" href="/settings">Manage<Icon name="arrow" /></Link></div>
              <DataRegion state={s(pf, !facts)} what="capital" emptyHint={sel.account ? "Your capital is not set yet." : "Open a paper account first."} onRetry={() => void pf.refetch()}>
                {facts && <>
                  <div className="cap-total"><span className="muted small">Total capital</span><b className="num">{facts.totalCapital ? formatMoney(facts.totalCapital) : "not set"}</b></div>
                  <Meter label="Allocated to open positions" used={facts.allocatedNotional} limit={facts.totalCapital} usedText={<MoneyValue value={facts.allocatedNotional} />} limitText={facts.totalCapital ? <MoneyValue value={facts.totalCapital} /> : "not set"} />
                  <ul className="legend-rows" aria-label="Capital">
                    <li><i className="lg-used" aria-hidden="true" /><span>Allocated</span><b className="num"><MoneyValue value={facts.allocatedNotional} /></b></li>
                    <li><i className="lg-avail" aria-hidden="true" /><span>Available</span><b className="num">{facts.availableCapital ? <MoneyValue value={facts.availableCapital} /> : "—"}</b></li>
                    <li><i className="lg-free" aria-hidden="true" /><span>Unallocated</span><b className="num">{facts.unallocatedCapital ? <MoneyValue value={facts.unallocatedCapital} /> : "—"}</b></li>
                  </ul>
                </>}
              </DataRegion>
            </section>
            <Section id="rdec-h" title="Recent activity" aside={<Link className="linkarrow" href="/decisions">Full history<Icon name="arrow" /></Link>}>
              <DataRegion state={s(dec, decisions.length === 0)} what="activity" emptyHint="Nothing has happened yet. Decisions appear here as opportunities are evaluated." onRetry={() => void dec.refetch()}>
                <ul className="activity-rows" aria-label="Recent decisions">
                  {decisions.map((d) => <li key={d.id}><span className="act-ic" aria-hidden="true"><Icon name="doc" /></span><div className="min-w-0"><Link href={`/decisions/${d.id}`}>{name.get(d.candidateId) ?? "Decision"}</Link><span className="xs muted">{label(d.outcome)} · {formatIst(d.createdAt)}</span></div><DecisionStatusBadge state={d.workflowState} /></li>)}
                </ul>
              </DataRegion>
            </Section>
            <Section id="flow-h" title="How a trade moves" folded><WorkflowStrip counts={{ ...(sig.data ? { opportunities: list.length } : {}), ...(appr.data ? { approvals: pending.length } : {}), ...(pos.data ? { positions: positions.length } : {}) }} /></Section>
          </div>
        </div>
      </div>
    </>
  );
}
