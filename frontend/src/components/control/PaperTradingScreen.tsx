"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { PAPER_LIST_LIMIT, useOrderFills, usePaperOrderPages, usePaperPositionPages, usePositionEvents, useSelectedAccount } from "@/api/controlHooks";
import type { PaperOrderT, PaperPositionT } from "@/api/controlTypes";
import { deriveState } from "@/state/dataState";
import { formatIst, formatPrice } from "@/lib/format";
import { AvailabilityBadge, OrderStatusBadge, PnlValue, PositionStatusBadge, PriceValue, ProvenanceBadge, QtyValue } from "@/ui/badges";
import { Banner, Button, PageHead } from "@/ui/primitives";
import { MetricStrip } from "@/ui/trading";
import { DataRegion, PlannedPanel } from "@/ui/state";
import { DataTable } from "@/ui/table";
import { Dialog } from "@/ui/dialog";
import { LoadedAt, Section, label } from "@/components/desk/parts";
import { ManagePositionPanel } from "./ManagePositionPanel";
import { tradeError, useCancelOrder } from "@/api/tradeHooks";
import { Explain } from "@/ui/primitives";

const dash = <span className="muted">none</span>;
/** The honest scope statement for both lists: the latest rows first, a page at a time, no total, and no server-side account filter. `more` is true when the API says older rows exist (R2-E cursor);
 * `legacy` when the response carries no cursor field at all (a backend older than R2), where a full page can only mean "older rows may exist". */
function LimitNote({ loaded, account, filtered, kind, more, legacy, loadingMore, onMore }: { loaded: number; account: string; filtered: number; kind: string; more: boolean; legacy: boolean; loadingMore: boolean; onMore: () => void }) {
  return (
    <div className="small m-0 mb-2.5 limitnote">
      <p className="m-0">
        Showing the latest {kind} first, up to {PAPER_LIST_LIMIT} at a time; there is no total. {filtered} of the {loaded} loaded rows are in {account}.
        {legacy && loaded >= PAPER_LIST_LIMIT && <> <b>The limit of {PAPER_LIST_LIMIT} was reached, so older {kind} exist that are not shown.</b></>}
        {!legacy && !more && loaded > 0 && <> All {kind} are loaded.</>}
      </p>
      <Explain className="m-0 mt-1">The API cannot filter by account, so {account} is narrowed in the browser from the loaded rows.</Explain>
      {more && <p className="m-0 mt-1.5"><Button onClick={onMore} disabled={loadingMore}>{loadingMore ? `Loading older ${kind}…` : `Show older ${kind}`}</Button></p>}
    </div>
  );
}

function FillsPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useOrderFills(id), fills = q.data?.fills ?? [], st = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: fills.length === 0, privateRoute: true });
  return (
    <Section id="fl-h" title="Fills" aside={<Button onClick={onClose}>Close</Button>}>
      <DataRegion state={st} what="fills" emptyHint="No fill is recorded for this item. An empty list can also mean the id is not yours." onRetry={() => void q.refetch()}>
        <DataTable wide caption="Fills" rows={fills} rowKey={(f) => f.id} columns={[
          { key: "t", header: "Filled", render: (f) => formatIst(f.filledAt) }, { key: "q", header: "Quantity", align: "right", render: (f) => <QtyValue value={f.quantity} /> },
          { key: "p", header: "Price", align: "right", render: (f) => <PriceValue value={f.price} /> }, { key: "c", header: "Costs", align: "right", render: (f) => <PriceValue value={f.costs} /> },
          { key: "s", header: "Price source", render: (f) => <ProvenanceBadge kind={f.priceSource} /> },
        ]} />
      </DataRegion>
    </Section>
  );
}
function EventsPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const q = usePositionEvents(id), events = q.data?.events ?? [], st = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: events.length === 0, privateRoute: true });
  return (
    <Section id="ev-h" title="Position events" aside={<Button onClick={onClose}>Close</Button>}>
      <Explain className="small muted">Events are shown in the order the API returned them, with the kind and time only. Their detail is not displayed, and a closing event can be listed before its explanatory event, so order is not a lifecycle.</Explain>
      <DataRegion state={st} what="position events" emptyHint="No event is recorded for this position. An empty list can also mean the id is not yours." onRetry={() => void q.refetch()}>
        <DataTable wide caption="Position events" rows={events} rowKey={(e) => `${e.at}${e.kind}`} columns={[{ key: "t", header: "When", render: (e) => formatIst(e.at) }, { key: "k", header: "Event", render: (e) => label(e.kind) }]} />
      </DataRegion>
    </Section>
  );
}

/** Paper Trading (read-only, PAPER): the simulated positions and orders the platform holds, fills and events on request. No control here places, exits, moves or cancels anything. */
/** CS-03 (Phase 9 step 34): why a position must be closed by its deadline (its own rules; the monitor closes it then). */
const HOLD_REASON: Record<"SESSION_CLOSE" | "MAX_HOLD" | "EXPIRY", string> = { SESSION_CLOSE: "intraday square-off", MAX_HOLD: "maximum holding time", EXPIRY: "contract expiry" };
export function PaperTradingScreen() {
  const sel = useSelectedAccount(), [posStatus, setPosStatus] = useState<"" | "OPEN" | "CLOSED">(""), [ordStatus, setOrdStatus] = useState(""), [open, setOpen] = useState<{ kind: "fills" | "events"; id: string } | null>(null), [manage, setManage] = useState<string | null>(null), [cancelFor, setCancelFor] = useState<PaperOrderT | null>(null), [cancelReason, setCancelReason] = useState(""), [cancelDone, setCancelDone] = useState<string | null>(null), cancel = useCancelOrder();
  const pq = usePaperPositionPages(posStatus ? { status: posStatus } : {}), oq = usePaperOrderPages(ordStatus ? { status: ordStatus } : {});
  const allPos = useMemo(() => pq.data?.pages.flatMap((p) => p.positions) ?? [], [pq.data]), allOrd = useMemo(() => oq.data?.pages.flatMap((p) => p.orders) ?? [], [oq.data]);
  const legacyOf = (pages: ReadonlyArray<{ nextCursor?: string | null }> | undefined): boolean => pages !== undefined && pages.length > 0 && pages[pages.length - 1]?.nextCursor === undefined; // the backend sent no cursor field (pre-R2)
  const pos = useMemo(() => (sel.accountId ? allPos.filter((p) => p.accountId === sel.accountId) : allPos), [allPos, sel.accountId]), ord = useMemo(() => (sel.accountId ? allOrd.filter((o) => o.accountId === sel.accountId) : allOrd), [allOrd, sel.accountId]);
  const acct = sel.account ? `“${sel.account.name}”` : "the selected account";
  const ps = deriveState({ loading: pq.isLoading, error: pq.error, hasData: !!pq.data, empty: pos.length === 0, privateRoute: true }), os = deriveState({ loading: oq.isLoading, error: oq.error, hasData: !!oq.data, empty: ord.length === 0, privateRoute: true });
  // an inspector (manage, events, fills) opens directly under the table it belongs to; on narrow screens the page brings it into view
  const posInspector = useRef<HTMLDivElement>(null), ordInspector = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = manage || open?.kind === "events" ? posInspector.current : open?.kind === "fills" ? ordInspector.current : null;
    if (el && typeof window !== "undefined" && window.matchMedia?.("(max-width: 1100px)").matches) el.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [manage, open]);
  const loaded = (n: number, ready: boolean) => (ready ? <span className="num">{n}</span> : <span className="muted">—</span>);
  return (
    <>
      <PageHead eyebrow="Trade" title="Paper trading" art="price-action" subtitle="Your simulated positions and orders: manage a position, cancel an open entry order, read every fill." status={<><span className="badge b-fix" title="Simulated orders and fills; no broker is connected">SIMULATED</span><ProvenanceBadge kind="PAPER" /></>} facts={sel.account ? <><span>Account <b>{sel.account.name}</b></span><span>No broker connected</span></> : undefined}><p>Simulated positions and orders. Paper trading only: no order here reaches a broker. Open a position to exit it, exit part of it or tighten its stop; an open entry order can be cancelled.</p></PageHead>
      <div className="grid">
        <Banner tone="info" label="PAPER">Live trading is disabled. Fills are modelled against stored prices; the price source is shown on each fill and FIXTURE means synthetic data.</Banner>
        <MetricStrip label="Paper activity in the loaded rows" items={[
          { label: "Open positions", value: loaded(pos.filter((p) => p.status === "OPEN").length, !!pq.data), sub: "in the loaded rows" },
          { label: "Closed positions", value: loaded(pos.filter((p) => p.status === "CLOSED").length, !!pq.data), sub: "in the loaded rows" },
          { label: "Working orders", value: loaded(ord.filter((o) => o.status === "ACCEPTED" || o.status === "PARTIALLY_FILLED" || o.status === "SUBMITTED").length, !!oq.data), sub: "accepted or partly filled", tone: "warn" },
          { label: "Filled orders", value: loaded(ord.filter((o) => o.status === "FILLED").length, !!oq.data), sub: "in the loaded rows" },
        ]} />
        <Section id="pos-h" title="Positions" aside={<LoadedAt updatedAt={pq.dataUpdatedAt} />}>
          <div className="toolbar"><div className="field"><label htmlFor="p-status">Status</label>
            <select id="p-status" className="input" value={posStatus} onChange={(e) => setPosStatus(e.target.value as "" | "OPEN" | "CLOSED")}><option value="">Open and closed</option><option value="OPEN">Open</option><option value="CLOSED">Closed</option></select></div></div>
          <LimitNote loaded={allPos.length} account={acct} filtered={pos.length} kind="positions" more={pq.hasNextPage} legacy={legacyOf(pq.data?.pages)} loadingMore={pq.isFetchingNextPage} onMore={() => void pq.fetchNextPage()} />
          <DataRegion state={ps} what="positions" deniedNote="Paper positions are private to a trading account." emptyHint={allPos.length > 0 ? "None of the loaded positions belongs to this account." : "No paper position has been recorded."} onRetry={() => void pq.refetch()}>
            <DataTable<PaperPositionT> wide caption="Positions" rows={pos} rowKey={(p) => p.id} columns={[
              { key: "i", header: "Instrument", sortValue: (p) => p.instrument, render: (p) => <div className="cell-stack"><span><span className={`tr-side sm ${p.side === "BUY" ? "buy" : "sell"}`}>{p.side === "BUY" ? "Buy" : "Sell"}</span> <b>{p.instrument}</b></span><span className="xs muted">opened {formatIst(p.openedAt)}{p.closedAt ? ` · closed ${formatIst(p.closedAt)}` : <> · <span>not closed</span></>} · <Link href={`/decisions/${p.decisionId}`}>Open decision</Link></span></div> },
              { key: "st", header: "Status", sortValue: (p) => p.status, render: (p) => <div className="cell-stack"><PositionStatusBadge status={p.status} />{p.exitReason ? <span className="xs muted">{label(p.exitReason)}</span> : null}</div> },
              { key: "q", header: "Quantity", align: "right", render: (p) => <div className="cell-stack num"><QtyValue value={p.quantity} /><span className="xs muted">of <QtyValue value={p.initialQuantity} /></span></div> },
              { key: "e", header: "Avg entry", align: "right", render: (p) => <PriceValue value={p.avgEntryPrice} /> },
              { key: "sl", header: "Stop-loss", align: "right", render: (p) => <div className="cell-stack"><PriceValue value={p.stopLoss} />{p.initialStop !== p.stopLoss ? <span className="xs muted">from <PriceValue value={p.initialStop} /></span> : null}</div> },
              { key: "tg", header: "Targets", render: (p) => (p.targets.length ? <span className="num">{p.targets.map((t) => formatPrice(t)).join(" · ")}</span> : dash) },
              { key: "hu", header: "Hold until", hideOnMobile: true, render: (p) => (p.holdUntil ? <div className="cell-stack" data-testid="pos-hold-until"><span className="xs">{formatIst(p.holdUntil.at)}</span><span className="xs muted">{HOLD_REASON[p.holdUntil.reason]}</span></div> : <span className="xs muted">no time limit in its rules</span>) }, // CS-03 (step 34)
              { key: "mp", header: "Management", hideOnMobile: true, render: (p) => <span className="xs" data-testid="pos-management">{typeof p.managementPolicyVersion === "number" ? `policy v${p.managementPolicyVersion}` : "fixed rules"}</span> }, // EX-06 (step 38): the management policy it is bound to
              { key: "r", header: "Result", align: "right", sortValue: (p) => p.realizedPnl, render: (p) => <div className="cell-stack"><span>Realised <PnlValue value={p.realizedPnl} /></span>{p.unrealizedPnl !== null && p.mark ? <span className="xs">Unrealised <PnlValue value={p.unrealizedPnl} /> <span className="muted">({p.mark.source})</span></span> : p.status === "OPEN" ? <span className="xs muted">no fresh price: unrealised not shown</span> : null}</div> },
              { key: "ac", header: "Actions", render: (p) => <span className="cluster"><Button onClick={() => setManage(p.id)} aria-label={`Manage ${p.instrument} position`}>Manage</Button><Button onClick={() => setOpen({ kind: "events", id: p.id })} aria-label={`Show events for ${p.instrument}`}>Show events</Button></span> },
            ]} />
            <Explain className="small muted">Unrealised result is derived from the latest price of the configured source (its name and label are shown); with no fresh price there is no mark and no unrealised figure.</Explain>
          </DataRegion>
        </Section>
        <div ref={posInspector} className="grid empty-collapse">
          {manage && (() => { const mp = allPos.find((x) => x.id === manage); return mp ? <ManagePositionPanel p={mp} orders={allOrd.filter((o) => o.decisionId === mp.decisionId)} onFills={(id) => setOpen({ kind: "fills", id })} onEvents={() => setOpen({ kind: "events", id: mp.id })} onClose={() => setManage(null)} /> : null; })()}
          {open?.kind === "events" && <EventsPanel id={open.id} onClose={() => setOpen(null)} />}
        </div>
        <Section id="ord-h" title="Orders" aside={<LoadedAt updatedAt={oq.dataUpdatedAt} />}>
          <div className="toolbar"><div className="field"><label htmlFor="o-status">Status</label>
            <select id="o-status" className="input" value={ordStatus} onChange={(e) => setOrdStatus(e.target.value)}><option value="">Any status</option>{["PROPOSED", "SUBMITTED", "ACCEPTED", "PARTIALLY_FILLED", "FILLED", "REJECTED", "CANCELLED", "EXPIRED"].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></div></div>
          <LimitNote loaded={allOrd.length} account={acct} filtered={ord.length} kind="simulated orders" more={oq.hasNextPage} legacy={legacyOf(oq.data?.pages)} loadingMore={oq.isFetchingNextPage} onMore={() => void oq.fetchNextPage()} />
          <DataRegion state={os} what="simulated orders" deniedNote="Paper orders are private to a trading account." emptyHint={allOrd.length > 0 ? "None of the loaded orders belongs to this account." : "No simulated order has been recorded."} onRetry={() => void oq.refetch()}>
            <DataTable<PaperOrderT> wide caption="Simulated orders" rows={ord} rowKey={(o) => o.id} columns={[
              { key: "i", header: "Instrument", sortValue: (o) => o.instrument, render: (o) => <div className="cell-stack"><span><span className={`tr-side sm ${o.side === "BUY" ? "buy" : "sell"}`}>{o.side === "BUY" ? "Buy" : "Sell"}</span> <b>{o.instrument}</b></span><span className="xs muted">{label(o.purpose)}{o.exitReason ? ` · ${label(o.exitReason)}` : ""} · {formatIst(o.createdAt)} · <Link href={`/decisions/${o.decisionId}`}>Open decision</Link></span></div> },
              { key: "ty", header: "Type", render: (o) => <div className="cell-stack"><span>{label(o.orderType)}</span>{o.stopPrice != null ? <span className="xs muted">trigger <PriceValue value={o.stopPrice} /></span> : null}{o.limitPrice !== null ? <span className="xs muted">limit <PriceValue value={o.limitPrice} /></span> : o.stopPrice != null ? <span className="xs muted">then market</span> : <span className="xs muted">none (market)</span>}</div> },
              { key: "st", header: "Status", sortValue: (o) => o.status, render: (o) => <div className="cell-stack"><OrderStatusBadge status={o.status} />{o.stateReason ? <span className="xs muted">{o.stateReason}</span> : null}</div> },
              { key: "q", header: "Filled / quantity", align: "right", render: (o) => <span className="num"><QtyValue value={o.filledQuantity} /> / <QtyValue value={o.quantity} /></span> },
              { key: "ap", header: "Avg fill price", align: "right", render: (o) => (o.avgFillPrice === null ? <span className="muted">no fill yet</span> : <PriceValue value={o.avgFillPrice} />) },
              { key: "f", header: "Fills", render: (o) => <Button onClick={() => setOpen({ kind: "fills", id: o.id })} aria-label={`Show fills for ${o.instrument} ${o.purpose.toLowerCase()}`}>Show fills</Button> },
              { key: "cx", header: "Cancel", render: (o) => (o.purpose === "ENTRY" && (o.status === "ACCEPTED" || o.status === "PARTIALLY_FILLED") ? <Button onClick={() => { cancel.reset(); setCancelReason(""); setCancelFor(o); }} aria-label={`Cancel order: open ${o.instrument} entry`}>Cancel order</Button> : <span className="muted">none</span>) },
            ]} />
          </DataRegion>
        </Section>
        <div ref={ordInspector} className="grid empty-collapse">{open?.kind === "fills" && <FillsPanel id={open.id} onClose={() => setOpen(null)} />}</div>
        {cancelDone && <p role="status" className="small" data-testid="cancel-done"><b>{cancelDone}</b></p>}
        <Dialog open={cancelFor !== null} onClose={() => { if (!cancel.isPending) setCancelFor(null); }} title="Cancel this entry order?" actions={<Button variant="danger" disabled={cancel.isPending || cancelReason.trim().length < 5} aria-busy={cancel.isPending} onClick={() => { if (cancelFor) cancel.mutate({ id: cancelFor.id, reason: cancelReason.trim() }, { onSuccess: (r) => { setCancelDone(r.changed ? `Order cancelled.${r.positionKept ? " The part already filled stays as a position." : ""}` : "The order was already cancelled."); setCancelFor(null); } }); }}>{cancel.isPending ? "Working…" : "Confirm cancel"}</Button>}>
          <p>Only an open entry order can be cancelled. Anything already filled stays: a partly filled order keeps its position. A reason of 5 to 300 characters is required and kept in the audit history.</p>
          <label htmlFor="cx-reason" className="small block mt-3"><b>Reason (required)</b></label><textarea id="cx-reason" className="input block w-full mt-1" rows={2} maxLength={300} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} disabled={cancel.isPending} />
          {cancel.isError && (() => { const e = tradeError(cancel.error); return <Banner tone="info" label="REFUSED"><span role="alert"><b>{e.title}.</b> {e.detail}</span></Banner>; })()}
        </Dialog>
        <Section id="na-h" title="Not available here" folded>
          <PlannedPanel title="Targets and exit-order cancellation" kind="UNAVAILABLE">A paper order is requested from an approved decision (Decision detail, "Paper order"). Target prices cannot be edited from the browser (the platform has no safe contract for it), and exit orders cannot be cancelled: reducing risk is never blocked.</PlannedPanel>
          <Explain className="small muted mt-2.5"><AvailabilityBadge kind="UNAVAILABLE" /> Entry orders carry no position id, so orders and positions are listed separately and linked only through their decision.</Explain>
        </Section>
        <p className="small muted">Account totals are on <Link href="/portfolio">Portfolio</Link>. Recorded outcomes are on <Link href="/performance">Outcomes &amp; Performance</Link>.</p>
      </div>
    </>
  );
}
