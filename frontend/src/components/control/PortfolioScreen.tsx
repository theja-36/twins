"use client";
import Link from "next/link";
import { usePaperPositions, usePortfolio, useSelectedAccount } from "@/api/controlHooks";
import { deriveState } from "@/state/dataState";
import { formatDecimal, formatIst, formatMoney } from "@/lib/format";
import { AvailabilityBadge, PnlValue, PriceValue, ProvenanceBadge, QtyValue } from "@/ui/badges";
import { DataTable } from "@/ui/table";
import { Banner, PageHead } from "@/ui/primitives";
import { MetricStrip, WorkArea } from "@/ui/trading";
import { DataRegion, PlannedPanel } from "@/ui/state";
import { LoadedAt, Section } from "@/components/desk/parts";
import { Explain } from "@/ui/primitives";
import { Facts, Meter } from "@/ui/workstation";

const NA_CAPITAL = "The backend returned no value: no capital profile is in force for this account right now. Nothing is estimated.";
function Maybe({ v, money = true }: { v: string | null; money?: boolean }) { return v === null ? <span><AvailabilityBadge kind="UNAVAILABLE" /> <span className="small muted">not provided</span></span> : <span className="num">{money ? formatMoney(v) : formatDecimal(v)}</span>; }

/**
 * Portfolio (read-only, PAPER): the account facts exactly as the backend reports them. Money stays the decimal string that was sent; an absent capital figure is "not provided", never zero. The backend holds no market prices, so there is no unrealised result,
 * no live balance, and the screen says so instead of showing a blank. Open positions are valued only from a fresh price (server-side, the same rule as Paper Trading).
 */
/** Holdings: the open paper positions of the selected account, valued only where the server sent a fresh mark. The API cannot filter by account, so the loaded rows are narrowed here. */
function Holdings({ accountId }: { accountId: string | null }) {
  const q = usePaperPositions({ status: "OPEN" }), rows = (q.data?.positions ?? []).filter((p) => !accountId || p.accountId === accountId);
  const st = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: rows.length === 0, privateRoute: true });
  return (
    <Section id="hold-h" title="Holdings" aside={<span className="aside-group"><LoadedAt updatedAt={q.dataUpdatedAt} /><Link className="linkarrow" href="/paper">Manage in Trading</Link></span>}>
      <DataRegion state={st} what="open positions" emptyHint="No open paper position in this account." onRetry={() => void q.refetch()}>
        <DataTable caption="Holdings" rows={rows} rowKey={(p) => p.id} columns={[
          { key: "i", header: "Instrument", sortValue: (p) => p.instrument, render: (p) => <><b>{p.instrument}</b> <span className={`badge side ${p.side === "BUY" ? "side-buy" : "side-sell"}`}>{p.side === "BUY" ? "Buy" : "Sell"}</span></> },
          { key: "q", header: "Quantity", align: "right", sortValue: (p) => p.quantity, render: (p) => <QtyValue value={p.quantity} /> },
          { key: "e", header: "Avg entry", align: "right", render: (p) => <PriceValue value={p.avgEntryPrice} /> },
          { key: "m", header: "Mark", align: "right", hideOnMobile: true, render: (p) => (p.mark ? <span><PriceValue value={p.mark.price} /> <span className="xs muted">{p.mark.source.toLowerCase()}</span></span> : <span className="muted">no fresh price</span>) },
          { key: "sl", header: "Stop", align: "right", hideOnMobile: true, render: (p) => <PriceValue value={p.stopLoss} /> },
          { key: "u", header: "Unrealised", align: "right", sortValue: (p) => p.unrealizedPnl, render: (p) => (p.unrealizedPnl === null ? <span className="muted" title="No fresh price">—</span> : <PnlValue value={p.unrealizedPnl} />) },
        ]} />
      </DataRegion>
    </Section>
  );
}

export function PortfolioScreen() {
  const sel = useSelectedAccount(), q = usePortfolio(sel.accountId), f = q.data?.facts ?? null, open = q.data?.open ?? null;
  const accountsState = deriveState({ loading: sel.query.isLoading, error: sel.query.error, hasData: !!sel.query.data, empty: sel.accounts.length === 0, privateRoute: true });
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: false, privateRoute: true });
  return (
    <>
      <PageHead eyebrow="Trade" title="Portfolio" art="portfolio-allocation" subtitle="Holdings, allocation and results of your paper account." status={<ProvenanceBadge kind="PAPER" />} facts={sel.account ? <><span>Account <b>{sel.account.name}</b></span><span>Read-only</span></> : undefined} actions={<Link className="btn" href="/paper">Paper trading</Link>}><p>Allocated paper notional, open positions and realised result for the selected account. Read-only: nothing here places, changes or closes anything.</p></PageHead>
      <div className="grid">
        <Banner tone="info" label="PAPER">Live trading is disabled. These figures describe simulated paper trading; they are not a broker balance. <ProvenanceBadge kind="PAPER" /></Banner>
        <DataRegion state={accountsState} what="accounts" deniedNote="Portfolio data is private to a trading account." emptyHint="No trading account is set up for you yet. The operator creates it." onRetry={() => void sel.query.refetch()}>
          {sel.account && f && (
            <>
            <MetricStrip label="Portfolio at a glance" items={[
              { label: "Open positions", value: <span className="num">{f.openPositions}</span> },
              { label: "Allocated notional", value: <Maybe v={f.allocatedNotional} />, sub: "at entry price" },
              { label: "Realised result", value: <PnlValue value={f.realizedPnl} /> },
              ...(open ? [{ label: "Unrealised result", value: open.unrealizedPnl === null ? <span className="muted">no mark</span> : <PnlValue value={open.unrealizedPnl} />, sub: open.positions === 0 ? "no open position" : `${open.marked} of ${open.positions} positions marked${open.sources.length ? ` · ${open.sources.join(", ").toLowerCase()} prices` : ""}${open.oldestMarkAt ? ` · oldest ${formatIst(open.oldestMarkAt)}` : ""}` }] : []),
              { label: "Available capital", value: <Maybe v={f.availableCapital} />, sub: f.totalCapital ? "of the total in the rail" : "capital not set" },
            ]} />
            {open && open.unmarked > 0 && <p className="small muted" data-testid="pf-unmarked">{open.unmarked} open position{open.unmarked === 1 ? " has" : "s have"} no fresh price, so {open.unmarked === 1 ? "it is" : "they are"} counted but not valued.</p>}
            </>
          )}
          {sel.account && <WorkArea railLabel="Account capital" main={<Holdings accountId={sel.accountId} />} rail={
            <Section id="pf-h" title={`Account facts: ${sel.account.name}`} aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
              <DataRegion state={state} what="portfolio facts" deniedNote="This account is not available to you." onRetry={() => void q.refetch()}>
                {f ? (
                  <>
                    <div className="pf-split"><div className="meters">
                      <Meter label="Allocated of total capital" used={f.allocatedNotional} limit={f.totalCapital} usedText={<Maybe v={f.allocatedNotional} />} limitText={<Maybe v={f.totalCapital} />} />
                      <Meter label="Available of total capital" used={f.availableCapital} limit={f.totalCapital} usedText={<Maybe v={f.availableCapital} />} limitText={<Maybe v={f.totalCapital} />} />
                    </div>
                    <Facts label="Capital facts" items={[
                      ["Total capital", <Maybe key="t" v={f.totalCapital} />], ["Available capital", <Maybe key="a" v={f.availableCapital} />], ["Unallocated capital", <Maybe key="u" v={f.unallocatedCapital} />],
                      ["Capital profile version", f.capitalProfileVersion === null ? <span className="muted">not provided</span> : <span className="num">{f.capitalProfileVersion}</span>],
                    ]} /></div>
                    {(f.totalCapital === null || f.availableCapital === null || f.unallocatedCapital === null) && <p className="small muted">{NA_CAPITAL}</p>}
                    {(q.data?.notes ?? []).map((n, i) => <p key={i} className="small muted">{n}</p>)}
                  </>
                ) : <PlannedPanel title="Portfolio facts" kind="UNAVAILABLE">The backend returned no facts for this account. None are inferred.</PlannedPanel>}
              </DataRegion>
            </Section>
          } />}
        </DataRegion>
        <Section id="na-h" title="Not available" folded>
          <ul className="plain rows-gap">
            {[["Unrealised result without a fresh price", "An open position is valued only from a fresh price of the configured source (the same rule as Paper Trading); without one it is counted, never valued."], ["Live balance", "No broker account is connected. Capital shown above comes from the stored capital profile, not from a broker."]].map(([t, why]) => <li key={t}><AvailabilityBadge kind="UNAVAILABLE" /> <b>{t}</b><div className="small muted">{why}</div></li>)}
          </ul>
        </Section>
        <Explain className="small muted">Positions and orders are on <Link href="/paper">Paper Trading</Link>. Performance records are on <Link href="/performance">Outcomes &amp; Performance</Link>.</Explain>
      </div>
    </>
  );
}
