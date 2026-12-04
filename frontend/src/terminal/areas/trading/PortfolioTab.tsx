"use client";
/**
 * Trading · Portfolio (replaces classic PortfolioScreen). Read-only, PAPER: the account facts exactly as the backend reports them. Money stays the decimal string sent; an absent capital figure
 * is "not provided", never zero. Open positions are valued only from a fresh server-side mark (the same rule as Orders & fills). Nothing here places, changes or closes anything.
 */
import Link from "next/link";
import { usePaperPositions, usePortfolio, useSelectedAccount } from "@/api/controlHooks";
import { formatIst, formatMoney } from "@/lib/format";
import { Badge, DataTable, EmptyState, Freshness, Grid, KeyValue, Metric, Metrics, Panel, Callout } from "@/ds/components";
import { Pnl, Price, Qty, Region, Side } from "./parts";

const NA_CAPITAL = "The backend returned no value: no capital profile is in force for this account right now. Nothing is estimated.";
const at = (ms: number) => (ms ? new Date(ms).toISOString() : null);
const Maybe = ({ v }: { v: string | null }) => (v === null ? <span><Badge>Not provided</Badge> <span className="ds-small ds-muted">not provided</span></span> : <span className="ds-num">{formatMoney(v)}</span>);

function Holdings({ accountId }: { accountId: string }) {
  const q = usePaperPositions({ status: "OPEN" }), rows = (q.data?.positions ?? []).filter((p) => !accountId || p.accountId === accountId);
  return (
    <Panel title="Holdings" meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={120} />} actions={<Link className="ds-btn ds-btn-sm ds-btn-ghost" href="/paper">Manage in Orders &amp; fills</Link>} flush>
      <Region q={q} what="open positions" isEmpty={() => rows.length === 0} empty={<EmptyState title="No open paper position">No open paper position in this account.</EmptyState>}>{() => (
        <DataTable caption="Holdings" rows={rows} rowKey={(p) => p.id} columns={[
          { key: "i", header: "Instrument", sort: (p) => p.instrument, render: (p) => <span><strong>{p.instrument}</strong> <Side side={p.side} /></span> },
          { key: "q", header: "Quantity", num: true, sort: (p) => Number(p.quantity), render: (p) => <Qty v={p.quantity} /> },
          { key: "e", header: "Avg entry", num: true, render: (p) => <Price v={p.avgEntryPrice} /> },
          { key: "m", header: "Mark", num: true, render: (p) => (p.mark ? <span><Price v={p.mark.price} /> <span className="ds-xsmall ds-muted">{p.mark.source.toLowerCase()}</span></span> : <span className="ds-muted">no fresh price</span>) },
          { key: "sl", header: "Stop", num: true, render: (p) => <Price v={p.stopLoss} /> },
          { key: "u", header: "Unrealised", num: true, sort: (p) => (p.unrealizedPnl === null ? null : Number(p.unrealizedPnl)), render: (p) => (p.unrealizedPnl === null ? <span className="ds-muted" title="No fresh price">—</span> : <Pnl v={p.unrealizedPnl} />) },
        ]} />)}</Region>
    </Panel>
  );
}

export function PortfolioTab() {
  const sel = useSelectedAccount(), q = usePortfolio(sel.accountId), f = q.data?.facts ?? null, open = q.data?.open ?? null;
  return (
    <div className="ds-grid">
      <Callout tone="info"><span><strong>Paper trading only.</strong> Live trading is disabled. These figures describe simulated paper trading; they are not a broker balance.</span></Callout>
      <Region q={sel.query} what="accounts" deniedNote="Portfolio data is private to a trading account." isEmpty={() => sel.accounts.length === 0}
        empty={<EmptyState title="No trading account yet" action={<Link className="ds-btn ds-btn-sm" href="/capital-risk">Open a paper account</Link>}>No trading account is set up for you yet. You can open your own paper account on Capital &amp; risk.</EmptyState>}>{() => sel.account && (
        <div className="ds-grid">
          {f && (
            <Metrics label="Portfolio at a glance">
              <Metric label="Open positions" source="Portfolio facts (server)" value={String(f.openPositions)} sub="Paper" />
              <Metric label="Allocated notional" source="Portfolio facts (server)" value={f.allocatedNotional === null ? null : formatMoney(f.allocatedNotional)} sub="at entry price" missingReason="not provided" />
              <Metric label="Realised result" source="Portfolio facts (server)" value={formatMoney(f.realizedPnl)} tone={Number(f.realizedPnl) > 0 ? "up" : Number(f.realizedPnl) < 0 ? "down" : undefined} sub="Since the account opened" />
              {open && <Metric label="Unrealised result" source="Portfolio open marks (server)" value={open.unrealizedPnl === null ? null : formatMoney(open.unrealizedPnl)} tone={open.unrealizedPnl !== null && Number(open.unrealizedPnl) !== 0 ? (Number(open.unrealizedPnl) > 0 ? "up" : "down") : undefined}
                missingReason="no mark" sub={open.positions === 0 ? "no open position" : `${open.marked} of ${open.positions} positions marked${open.sources.length ? ` · ${open.sources.join(", ").toLowerCase()} prices` : ""}${open.oldestMarkAt ? ` · oldest ${formatIst(open.oldestMarkAt)}` : ""}`} />}
              <Metric label="Available capital" source="Capital profile (server)" value={f.availableCapital === null ? null : formatMoney(f.availableCapital)} sub={f.totalCapital ? `of ${formatMoney(f.totalCapital)} total` : "capital not set"} missingReason="capital not set" />
            </Metrics>
          )}
          {open && open.unmarked > 0 && <p className="ds-small ds-muted" data-testid="pf-unmarked">{open.unmarked} open position{open.unmarked === 1 ? " has" : "s have"} no fresh price, so {open.unmarked === 1 ? "it is" : "they are"} counted but not valued.</p>}
          <Grid main>
            <Holdings accountId={sel.accountId} />
            <Panel title={`Account facts: ${sel.account.name}`} meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={300} />}>
              <Region q={q} what="portfolio facts" deniedNote="This account is not available to you.">{(d) => d.facts ? (
                <div className="ds-grid">
                  <KeyValue rows={[
                    ["Total capital", <Maybe key="t" v={d.facts.totalCapital} />], ["Available capital", <Maybe key="a" v={d.facts.availableCapital} />], ["Unallocated capital", <Maybe key="u" v={d.facts.unallocatedCapital} />],
                    ["Allocated of total capital", <span key="al"><Maybe v={d.facts.allocatedNotional} /> of <Maybe v={d.facts.totalCapital} /></span>],
                    ["Capital profile version", d.facts.capitalProfileVersion === null ? <span key="v" className="ds-muted">not provided</span> : <span key="v" className="ds-num">{d.facts.capitalProfileVersion}</span>],
                  ]} />
                  {(d.facts.totalCapital === null || d.facts.availableCapital === null || d.facts.unallocatedCapital === null) && <p className="ds-small ds-muted">{NA_CAPITAL}</p>}
                  {(d.notes ?? []).map((n, i) => <p key={i} className="ds-small ds-muted">{n}</p>)}
                </div>
              ) : <EmptyState title="No portfolio facts">The backend returned no facts for this account. None are inferred.</EmptyState>}</Region>
            </Panel>
          </Grid>
        </div>
      )}</Region>
      <Panel title="Not available">
        <ul className="ds-small">
          <li><Badge>Unavailable</Badge> <strong>Unrealised result without a fresh price.</strong> An open position is valued only from a fresh price of the configured source (the same rule as Orders &amp; fills); without one it is counted, never valued.</li>
          <li className="ds-mt-2"><Badge>Unavailable</Badge> <strong>Live balance.</strong> Broker balances are not used for paper trading (broker connections are read-only). Capital shown above comes from the stored capital profile, not from a broker.</li>
        </ul>
      </Panel>
    </div>
  );
}
