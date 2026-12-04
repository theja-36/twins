"use client";
/**
 * TRADER · Overview (terminal). Action first: the next decision waiting for the trader (with its trade and validity), then open paper positions, the recorded results of closed trades
 * and the latest signals; capital, recent activity and how a trade moves alongside. Same hooks and the same server figures as the classic Home (src/components/desk/OverviewScreen.tsx):
 * nothing financial is summed or derived in the browser; a missing figure says "Not available" with the reason. The paper account comes from `?account=` exactly as the classic Home
 * (useSelectedAccount). Links go only to pages a trader may open (checked with the registry). Paper only. Financial risk policy impact: NO CHANGE (read-only page).
 */
import Link from "next/link";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import type { PublicUser } from "@twins/api-contracts";
import { useApprovals, useCandidate, useDecisions, useOpenPositions, useSignals } from "@/api/hooks";
import { usePortfolio, useSelectedAccount } from "@/api/controlHooks";
import { useOutcomes } from "@/api/analyticsHooks";
import { formatIst, formatMoney, formatPrice, formatQty, signOf } from "@/lib/format";
import { istDay } from "@/lib/marketClock";
import { canView, canViewDetail, findScreen } from "@/nav/registry";
import { SOURCE_LABEL, instrumentLabel, label } from "@/components/desk/parts";
import { Async, Badge, Button, Callout, DataTable, EmptyState, Freshness, Grid, IconButton, KeyValue, Metric, Metrics, PageHeader, Panel, type Tone } from "@/ds/components";
import "./trader.css";

const tone = (v: string | null | undefined): "up" | "down" | undefined => { const s = signOf(v ?? null); return s === "gain" ? "up" : s === "loss" ? "down" : undefined; };
const Pnl = ({ v }: { v: string | null }) => v === null ? <span className="ds-muted" title="No fresh price">—</span> : <span className={`ds-num ${tone(v) ? `ds-${tone(v)}` : ""}`}>{formatMoney(v)}</span>;
const STATE_TONE: Record<string, Tone> = { PENDING: "warn", APPROVED: "ok", AUTO_APPROVED: "ok", EXECUTED: "ok", REJECTED: "bad", EXPIRED: "off", CANCELLED: "off" };
const at = (ms: number) => (ms ? new Date(ms).toISOString() : null);
/** The headline is read only when the explanation actually carries one as text (the approvals relay does not declare it); otherwise the card says so. */
const headlineOf = (e: unknown): string | null => (typeof e === "object" && e !== null && typeof (e as { headline?: unknown }).headline === "string" ? (e as { headline: string }).headline : null);
const DECISION_DETAIL = (id: string) => `/decisions/${id}`;

/** The TWINS pipeline (classic WorkflowStrip): fixed text; a count only when the backend reported one; a link only where this role may open the page. */
const STAGES: ReadonlyArray<{ name: string; href: string; text: string; count?: "signals" | "approvals" | "positions" }> = [
  { name: "Signals", href: "/signals", text: "Telegram messages and independent scans become candidates; the ones sent to you arrive here.", count: "signals" },
  { name: "Evidence", href: "/market", text: "Every message is kept, unedited, as an immutable record." },
  { name: "Claims", href: "/market", text: "Instruments, entries, stops and targets are extracted and checked." },
  { name: "Research", href: "/research", text: "Specialist agents read the chart, options data, news and history." },
  { name: "Validation", href: "/research", text: "Challenger findings and contradictions are surfaced, not hidden." },
  { name: "Risk & sizing", href: "/capital-risk", text: "Your capital and limits decide whether, and how much." },
  { name: "Decision", href: "/decisions", text: "A reasoned recommendation with its evidence and expiry." },
  { name: "Approval", href: "/approvals", text: "A person approves: by a click, or by their own automatic rule (paper only). Nothing proceeds without one.", count: "approvals" },
  { name: "Paper trading", href: "/paper", text: "Simulated orders and fills. No broker is connected.", count: "positions" },
  { name: "Portfolio", href: "/portfolio", text: "Positions, exposure and realised result per account." },
  { name: "Outcomes", href: "/performance", text: "Closed trades become recorded, reproducible outcomes." },
  { name: "Learning", href: "/insights", text: "What the evidence supports about sources, patterns and models." },
];

export function TraderOverview({ user }: { user: PublicUser; path?: string }) {
  const qc = useQueryClient(), sel = useSelectedAccount(), pf = usePortfolio(sel.accountId), appr = useApprovals(), dec = useDecisions(6), pos = useOpenPositions(5), sig = useSignals(100), out = useOutcomes({ limit: 25 });
  const facts = pf.data?.facts ?? null, marks = pf.data?.open ?? null, pending = appr.data?.pending ?? [], list = sig.data?.signals ?? [];
  const today = istDay(new Date()), todays = list.filter((c) => istDay(new Date(c.distributedAt)) === today), waiting = list.filter((c) => c.decision?.workflowState === "PENDING");
  const name = new Map(list.map((c) => [c.candidateId, instrumentLabel(c)] as const)), noAccount = !!sel.query.data && sel.accounts.length === 0, next = pending[0];
  const fixture = list.some((x) => x.dataSource === "FIXTURE");
  const may = (href: string) => { const base = href.split("?")[0] ?? href, s = findScreen(base); return s ? canView(user.role, s) : false; };
  const mayDetail = (href: string) => { const s = findScreen(href); return s ? canViewDetail(user.role, s) : false; };
  const decisionHref = (id: string) => (mayDetail("/decisions") ? DECISION_DETAIL(id) : "/approvals");
  const refresh = () => { for (const k of ["portfolio", "approvals", "decisions", "positions", "signals", "analytics", "candidate"]) void qc.invalidateQueries({ queryKey: [k] }); void pf.refetch(); void out.refetch(); };
  return (
    <>
      <PageHeader title="Overview" subtitle={`${user.displayName ?? user.email} · your capital, results, decisions and open paper positions.`}
        meta={<span className="ds-status"><Badge tone="info">Paper trading only</Badge>{fixture && <Badge tone="warn">Contains test data</Badge>}</span>}
        actions={<>
          <Button onClick={refresh}><RefreshCw size={14} aria-hidden />Refresh</Button>
          {pending.length > 0 ? <Link className="ds-btn ds-btn-primary" href="/approvals">Review {pending.length} decision{pending.length === 1 ? "" : "s"}</Link> : <Link className="ds-btn ds-btn-primary" href="/signals">See opportunities</Link>}
        </>} />
      <nav className="tr-sections" aria-label="Home sections">
        <Link href="/approvals">Approvals{pending.length > 0 && <span className="ds-tab-count">{pending.length}</span>}</Link>
        <Link href="/decisions">Activity</Link>
        <Link href="/alerts">Alerts</Link>
      </nav>
      {noAccount && <div data-testid="home-next"><Callout tone="warn"><strong>First step:</strong> <Link href="/capital-risk">open a paper account and set your capital</Link>.</Callout></div>}
      <Metrics label="Today">
        <Metric label="Available capital" source="Portfolio facts (server)" value={facts?.availableCapital ? formatMoney(facts.availableCapital) : null}
          sub={<>{facts?.totalCapital ? `of ${formatMoney(facts.totalCapital)} total · ` : ""}<Link href="/capital-risk">Manage</Link></>} missingReason={pf.isLoading ? "Loading" : sel.account ? "Capital not set yet" : "No paper account"} />
        <Metric label="Realised P&L" source="Portfolio facts (server)" value={facts ? formatMoney(facts.realizedPnl) : null} tone={tone(facts?.realizedPnl)} sub={<>Since the account opened · <Link href="/performance">Performance</Link></>} missingReason={pf.isLoading ? "Loading" : "No paper account"} />
        <Metric label="Open positions" source="Portfolio facts (server)" value={facts ? String(facts.openPositions) : pos.data ? String(pos.data.positions.length) : null}
          sub={<>{marks && marks.positions > 0 ? (marks.unrealizedPnl !== null ? <>Unrealised <Pnl v={marks.unrealizedPnl} /> · {marks.marked} of {marks.positions} priced · </> : "None priced: no fresh price · ") : "Paper · "}<Link href="/portfolio">Portfolio</Link></>} missingReason="Positions not loaded" />
        <Metric label="Waiting for you" source="Approval queue (GET /approvals)" value={appr.data ? String(pending.length) : null}
          sub={next ? <span data-testid="next-sub">Next: {headlineOf((next as { explanation?: unknown }).explanation) ?? name.get(next.candidateId) ?? "a decision"} · until {formatIst(next.validUntil)}</span> : <>Nothing to decide · <Link href="/approvals">Approvals</Link></>} missingReason="Queue not loaded" />
        <Metric label="Signals today" source="Signals sent to you" value={sig.data ? String(todays.length) : null} sub={sig.data ? <>{waiting.length} awaiting a decision · <Link href="/signals">Signals</Link></> : undefined} missingReason="Signals not loaded" />
      </Metrics>
      <Grid main>
        <div className="ds-grid">
          <Panel title="Waiting for your decision" meta={<Freshness at={at(appr.dataUpdatedAt)} staleAfterSec={120} />} actions={pending.length > 0 ? <Link className="ds-btn ds-btn-sm" href="/approvals">Open queue</Link> : null}>
            <Async q={appr} isEmpty={(d) => d.pending.length === 0} empty={<EmptyState title="Nothing waits for you">New decisions appear here when a signal passes the risk checks.</EmptyState>}>{(d) => (<>
              <NextDecision items={d.pending} name={(id) => name.get(id) ?? null} href={decisionHref} />
              {d.pending.length > 4 && <p className="ds-small"><Link href="/approvals">All {d.pending.length} in the approval queue</Link></p>}
            </>)}</Async>
          </Panel>
          <Panel title="Open paper positions" meta={<Freshness at={at(pos.dataUpdatedAt)} staleAfterSec={120} />} actions={<Link className="ds-btn ds-btn-sm ds-btn-ghost" href="/paper">Orders and fills</Link>} flush>
            <Async q={pos} isEmpty={(d) => d.positions.length === 0} empty={<EmptyState title="No open paper position" />}>{(d) => (
              <DataTable caption="Open paper positions" rows={d.positions} rowKey={(p) => p.id} columns={[
                { key: "i", header: "Instrument", render: (p) => <span className="ds-strong">{p.instrument}</span>, sort: (p) => p.instrument },
                { key: "q", header: "Qty", num: true, render: (p) => formatQty(p.quantity) },
                { key: "e", header: "Entry", num: true, render: (p) => formatPrice(p.avgEntryPrice) },
                { key: "s", header: "Stop", num: true, render: (p) => (p.stopLoss === null ? "—" : formatPrice(p.stopLoss)) },
                { key: "u", header: "Unrealised", num: true, render: (p) => <Pnl v={p.unrealizedPnl} /> },
              ]} />)}</Async>
          </Panel>
          <ClosedTrades out={out} />
          <Panel title="Latest signals" meta={<Freshness at={at(sig.dataUpdatedAt)} staleAfterSec={300} />} actions={<Link className="ds-btn ds-btn-sm ds-btn-ghost" href="/signals">All opportunities</Link>} flush>
            <Async q={sig} isEmpty={(d) => d.signals.length === 0} empty={<EmptyState title="No signals yet">They appear when your administrator sends one.</EmptyState>}>{(d) => (
              <DataTable caption="Latest signals" rows={d.signals.slice(0, 6)} rowKey={(c) => c.candidateId} columns={[
                { key: "i", header: "Instrument", render: (c) => <Link href="/signals" className="ds-strong">{instrumentLabel(c)}</Link> },
                { key: "o", header: "Origin", render: (c) => <Badge>{SOURCE_LABEL[c.source] ?? c.source}</Badge> },
                { key: "s", header: "Status", render: (c) => c.decision ? <Badge tone={STATE_TONE[c.decision.workflowState] ?? "off"}>{label(c.decision.workflowState).toLowerCase()}</Badge> : <span className="ds-muted">Being evaluated</span> },
                { key: "e", header: "Entry", num: true, render: (c) => (c.entryLow === null ? "—" : formatPrice(String(c.entryLow))) },
              ]} />)}</Async>
          </Panel>
        </div>
        <div className="ds-grid">
          <Panel title="Capital" meta={sel.accounts.length > 1 && sel.account ? <span className="ds-small ds-muted">{sel.account.name}</span> : null} actions={<Link className="ds-btn ds-btn-sm ds-btn-ghost" href="/capital-risk">Manage</Link>}>
            <Async q={pf} isEmpty={(d) => !d.facts} empty={<EmptyState title={sel.account ? "Capital not set yet" : "No paper account yet"} action={<Link className="ds-btn ds-btn-sm" href="/capital-risk">Set up</Link>} />}>{() => facts && (<>
              <KeyValue rows={[["Total capital", facts.totalCapital ? formatMoney(facts.totalCapital) : "Not set"], ["Allocated to open positions", formatMoney(facts.allocatedNotional)], ["Available", facts.availableCapital ? formatMoney(facts.availableCapital) : null], ["Unallocated", facts.unallocatedCapital ? formatMoney(facts.unallocatedCapital) : null]]} />
              {facts.totalCapital && <label className="tr-meter"><span className="ds-small ds-muted">Allocated to open positions, of total capital</span><meter min={0} max={Number(facts.totalCapital)} value={Number(facts.allocatedNotional)} aria-label="Allocated to open positions, of total capital">{formatMoney(facts.allocatedNotional)}</meter></label>}
            </>)}</Async>
          </Panel>
          <Panel title="Recent activity" actions={<Link className="ds-btn ds-btn-sm ds-btn-ghost" href="/decisions">Full history</Link>} flush>
            <Async q={dec} isEmpty={(d) => d.decisions.length === 0} empty={<EmptyState title="Nothing has happened yet">Decisions appear here as signals are evaluated.</EmptyState>}>{(d) => (
              <ul className="ds-list" aria-label="Recent decisions">{d.decisions.map((x) => (
                <li key={x.id}><div className="ds-list-main"><div className="ds-list-title"><Link href={decisionHref(x.id)}>{name.get(x.candidateId) ?? "Decision"}</Link></div><div className="ds-list-sub">{label(x.outcome).toLowerCase()} · {formatIst(x.createdAt)}</div></div>
                  <span className="ds-list-aside"><Badge tone={STATE_TONE[x.workflowState] ?? "off"}>{label(x.workflowState).toLowerCase()}</Badge></span></li>
              ))}</ul>)}</Async>
          </Panel>
          <Panel title="How a trade moves">
            <ol className="tr-flow" aria-label="How TWINS works">{STAGES.map((s, i) => {
              const n = s.count === "signals" ? (sig.data ? list.length : undefined) : s.count === "approvals" ? (appr.data ? pending.length : undefined) : s.count === "positions" ? (pos.data ? pos.data.positions.length : undefined) : undefined;
              const head = <><span className="ds-muted ds-mono ds-xsmall">{String(i + 1).padStart(2, "0")}</span> <span className="ds-strong">{s.name}</span>{n !== undefined && <> <span className="ds-tab-count" title="As reported by the backend">{n}</span></>}</>;
              return <li key={s.name}>{may(s.href) ? <Link href={s.href}>{head}</Link> : <span>{head}</span>}<span className="ds-muted ds-small">{s.text}</span></li>;
            })}</ol>
          </Panel>
        </div>
      </Grid>
    </>
  );
}

type Pending = NonNullable<ReturnType<typeof useApprovals>["data"]>["pending"][number];
/** The next decision waiting for the trader: the trade (from the candidate), its verdict and validity, one action; previous / next step through the rest (classic NextDecision). */
function NextDecision({ items, name, href }: { items: readonly Pending[]; name: (candidateId: string) => string | null; href: (id: string) => string }) {
  const [i, setI] = useState(0), idx = i < items.length ? i : 0, d = items[idx] ?? null, cq = useCandidate(d?.candidateId ?? ""), c = d ? cq.data?.candidate : undefined;
  if (!d) return null;
  const title = c ? c.underlying : (name(d.candidateId) ?? "Decision");
  return (
    <div className="tr-next" data-testid="home-next-decision" aria-label={`Next decision: ${name(d.candidateId) ?? "a decision"}`} role="group">
      <div className="tr-next-head">
        <span className="ds-strong">{title}</span>
        {c ? <Badge tone={c.side === "BUY" ? "ok" : "bad"}>{`${c.side}${c.optionType ? ` ${c.optionType}` : ""}`}</Badge> : <Badge>{label(d.outcome)}</Badge>}
        <Badge tone={d.expired ? "off" : "warn"}>{d.expired ? "Expired" : "Pending approval"}</Badge>
        {c && <span className="ds-muted ds-small">{c.exchange} · {c.optionType ? "Options" : "Cash"}{c.expiry ? ` · Expiry ${c.expiry}` : ""}</span>}
      </div>
      <KeyValue rows={[
        ["Verdict", label(d.outcome)], ["Valid until", formatIst(d.validUntil)], ["Headline", headlineOf((d as { explanation?: unknown }).explanation) ?? <span className="ds-muted">Not provided with the queue</span>],
        ...(c ? [["Entry", c.entryLow === null ? "—" : c.entryHigh !== null && c.entryHigh !== c.entryLow ? `${formatPrice(String(c.entryLow))} – ${formatPrice(String(c.entryHigh))}` : formatPrice(String(c.entryLow))], ["Stop", c.stopLoss === null ? "—" : formatPrice(String(c.stopLoss))], ["Targets", c.targets.length ? c.targets.map((t) => formatPrice(String(t))).join(" · ") : "—"]] as Array<[string, string]> : []),
      ]} />
      <div className="ds-toolbar">
        <Link className="ds-btn ds-btn-primary" href={href(d.id)}>Review and decide</Link>
        {items.length > 1 && <span className="tr-pager" aria-label="Pending decisions">
          <IconButton label="Previous decision" disabled={idx === 0} onClick={() => setI(idx - 1)}><ChevronLeft size={14} /></IconButton>
          <span className="ds-small ds-muted" role="status">{idx + 1} of {items.length}</span>
          <IconButton label="Next decision" disabled={idx >= items.length - 1} onClick={() => setI(idx + 1)}><ChevronRight size={14} /></IconButton>
        </span>}
      </div>
    </div>
  );
}

/** The recorded results of closed paper trades (classic "P&L" bars), as a table of the server's own net figures: one row per closed trade, newest first as the server returns them. */
function ClosedTrades({ out }: { out: ReturnType<typeof useOutcomes> }) {
  const rows = (out.data?.data ?? []).filter((r) => r.netPnl !== null && r.closedAt !== null), fixture = (out.data?.data ?? []).some((r) => r.dataSource === "FIXTURE");
  return (
    <Panel title="Results of closed trades" meta={<span className="ds-status">{fixture && <Badge tone="warn">Contains test data</Badge>}<Freshness at={at(out.dataUpdatedAt)} staleAfterSec={900} /></span>}
      actions={<Link className="ds-btn ds-btn-sm ds-btn-ghost" href="/performance?section=outcomes" aria-label="Open all outcomes">All outcomes</Link>} flush>
      <Async q={out} isEmpty={() => rows.length === 0} empty={<EmptyState title="No paper position has closed yet">Each closed trade appears here with its recorded net result.</EmptyState>}>{() => (
        <DataTable caption={`Net result of the last ${rows.length} closed paper trades`} rows={rows} rowKey={(r) => r.id} columns={[
          { key: "c", header: "Closed", render: (r) => formatIst(r.closedAt), sort: (r) => r.closedAt },
          { key: "i", header: "Instrument", render: (r) => <><span className="ds-strong">{r.instrument}</span> <span className="ds-muted ds-xsmall">{r.side}</span></> },
          { key: "x", header: "Exit", render: (r) => <span className="ds-muted">{r.exitReason ? label(r.exitReason).toLowerCase() : "—"}</span> },
          { key: "n", header: "Net P&L", num: true, render: (r) => <Pnl v={r.netPnl} /> },
          { key: "f", header: "Record", render: (r) => <Badge tone={r.finality === "FINAL" ? "ok" : "off"}>{r.finality === "FINAL" ? "Final" : "Partial"}</Badge> },
        ]} />
      )}</Async>
    </Panel>
  );
}
