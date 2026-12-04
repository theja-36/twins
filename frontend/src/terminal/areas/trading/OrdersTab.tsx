"use client";
/**
 * Trading · Orders & fills (replaces classic PaperTradingScreen). The simulated positions and orders the platform holds, a page at a time by the API's own cursor; fills and events on request;
 * a position managed (exit all / exit part / tighten stop) and an open ENTRY order cancelled with a reason, through the same mutations and confirmations as the classic screen.
 * PAPER only: no control here reaches a broker, and targets and exit orders cannot be changed from the browser.
 */
import Link from "next/link";
import { useMemo, useState } from "react";
import { PAPER_LIST_LIMIT, useOrderFills, usePaperOrderPages, usePaperPositionPages, usePositionEvents, useSelectedAccount } from "@/api/controlHooks";
import type { PaperOrderT, PaperPositionT } from "@/api/controlTypes";
import { tradeError, useCancelOrder } from "@/api/tradeHooks";
import { formatIst, formatPrice } from "@/lib/format";
import { label } from "@/components/desk/parts";
import { Badge, Button, Callout, DataTable, Drawer, EmptyState, Freshness, Metric, Metrics, Panel, SelectField, Toolbar } from "@/ds/components";
import { ManagePosition } from "./ManagePosition";
import { ActionDialog, OrderStatus, Pnl, PositionStatus, Price, Provenance, Qty, Region, Side } from "./parts";

const HOLD_REASON: Record<"SESSION_CLOSE" | "MAX_HOLD" | "EXPIRY", string> = { SESSION_CLOSE: "intraday square-off", MAX_HOLD: "maximum holding time", EXPIRY: "contract expiry" };
const ORDER_STATUSES = ["PROPOSED", "SUBMITTED", "ACCEPTED", "PARTIALLY_FILLED", "FILLED", "REJECTED", "CANCELLED", "EXPIRED"];
const at = (ms: number) => (ms ? new Date(ms).toISOString() : null);
/** The backend sent no cursor field at all (older than R2): a full page can only mean "older rows may exist". */
const legacyOf = (pages: ReadonlyArray<{ nextCursor?: string | null }> | undefined): boolean => pages !== undefined && pages.length > 0 && pages[pages.length - 1]?.nextCursor === undefined;

/** The honest scope of a list: latest first, a page at a time, no total, and no server-side account filter. */
function LimitNote({ loaded, account, filtered, kind, more, legacy, loadingMore, onMore }: { loaded: number; account: string; filtered: number; kind: string; more: boolean; legacy: boolean; loadingMore: boolean; onMore: () => void }) {
  return (
    <div className="ds-small ds-muted">
      <p>
        Showing the latest {kind} first, up to {PAPER_LIST_LIMIT} at a time; there is no total. {filtered} of the {loaded} loaded rows are in {account}.
        {legacy && loaded >= PAPER_LIST_LIMIT && <> <strong>The limit of {PAPER_LIST_LIMIT} was reached, so older {kind} exist that are not shown.</strong></>}
        {!legacy && !more && loaded > 0 && <> All {kind} are loaded.</>}
      </p>
      <p>The API cannot filter by account, so {account} is narrowed in the browser from the loaded rows.</p>
      {more && <p className="ds-mt-2"><Button size="sm" onClick={onMore} disabled={loadingMore}>{loadingMore ? `Loading older ${kind}…` : `Show older ${kind}`}</Button></p>}
    </div>
  );
}

function FillsDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useOrderFills(id);
  return (
    <Drawer open title="Fills" onClose={onClose}>
      <Region q={q} what="fills" isEmpty={(d) => d.fills.length === 0} empty={<EmptyState title="No fill recorded">No fill is recorded for this item. An empty list can also mean the id is not yours.</EmptyState>}>{(d) => (
        <DataTable caption="Fills" rows={d.fills} rowKey={(f) => f.id} columns={[
          { key: "t", header: "Filled", render: (f) => formatIst(f.filledAt) }, { key: "q", header: "Quantity", num: true, render: (f) => <Qty v={f.quantity} /> },
          { key: "p", header: "Price", num: true, render: (f) => <Price v={f.price} /> }, { key: "c", header: "Costs", num: true, render: (f) => <Price v={f.costs} /> },
          { key: "s", header: "Price source", render: (f) => <Provenance kind={f.priceSource} /> },
        ]} />)}</Region>
    </Drawer>
  );
}
function EventsDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const q = usePositionEvents(id);
  return (
    <Drawer open title="Position events" onClose={onClose}>
      <p className="ds-small ds-muted">Events are shown in the order the API returned them, with the kind and time only. Their detail is not displayed, and a closing event can be listed before its explanatory event, so order is not a lifecycle.</p>
      <Region q={q} what="position events" isEmpty={(d) => d.events.length === 0} empty={<EmptyState title="No event recorded">No event is recorded for this position. An empty list can also mean the id is not yours.</EmptyState>}>{(d) => (
        <DataTable caption="Position events" rows={d.events} rowKey={(e) => `${e.at}${e.kind}`} columns={[{ key: "t", header: "When", render: (e) => formatIst(e.at) }, { key: "k", header: "Event", render: (e) => label(e.kind) }]} />)}</Region>
    </Drawer>
  );
}

export function OrdersTab() {
  const sel = useSelectedAccount(), cancel = useCancelOrder();
  const [posStatus, setPosStatus] = useState<"" | "OPEN" | "CLOSED">(""), [ordStatus, setOrdStatus] = useState("");
  const [open, setOpen] = useState<{ kind: "fills" | "events"; id: string } | null>(null), [manage, setManage] = useState<string | null>(null);
  const [cancelFor, setCancelFor] = useState<PaperOrderT | null>(null), [cancelReason, setCancelReason] = useState(""), [cancelDone, setCancelDone] = useState<string | null>(null);
  const pq = usePaperPositionPages(posStatus ? { status: posStatus } : {}), oq = usePaperOrderPages(ordStatus ? { status: ordStatus } : {});
  const allPos = useMemo(() => pq.data?.pages.flatMap((p) => p.positions) ?? [], [pq.data]), allOrd = useMemo(() => oq.data?.pages.flatMap((p) => p.orders) ?? [], [oq.data]);
  const pos = useMemo(() => (sel.accountId ? allPos.filter((p) => p.accountId === sel.accountId) : allPos), [allPos, sel.accountId]);
  const ord = useMemo(() => (sel.accountId ? allOrd.filter((o) => o.accountId === sel.accountId) : allOrd), [allOrd, sel.accountId]);
  const acct = sel.account ? `“${sel.account.name}”` : "the selected account";
  const n = (v: number, ready: boolean) => (ready ? String(v) : null);
  const managed = manage ? allPos.find((x) => x.id === manage) ?? null : null;
  const cancelErr = cancel.isError ? tradeError(cancel.error) : null;
  return (
    <div className="ds-grid">
      <Callout tone="info"><span><strong>Paper trading only.</strong> Live trading is disabled and no order ever reaches a broker (broker connections are read-only). Fills are modelled against stored prices; the price source is shown on each fill and FIXTURE means synthetic data.</span></Callout>
      <Metrics label="Paper activity in the loaded rows">
        <Metric label="Open positions" source="Paper positions (loaded rows)" value={n(pos.filter((p) => p.status === "OPEN").length, !!pq.data)} sub="in the loaded rows" missingReason="Not loaded" />
        <Metric label="Closed positions" source="Paper positions (loaded rows)" value={n(pos.filter((p) => p.status === "CLOSED").length, !!pq.data)} sub="in the loaded rows" missingReason="Not loaded" />
        <Metric label="Working orders" source="Paper orders (loaded rows)" value={n(ord.filter((o) => o.status === "ACCEPTED" || o.status === "PARTIALLY_FILLED" || o.status === "SUBMITTED").length, !!oq.data)} sub="accepted or partly filled" missingReason="Not loaded" />
        <Metric label="Filled orders" source="Paper orders (loaded rows)" value={n(ord.filter((o) => o.status === "FILLED").length, !!oq.data)} sub="in the loaded rows" missingReason="Not loaded" />
      </Metrics>

      <Panel title="Positions" meta={<Freshness at={at(pq.dataUpdatedAt)} staleAfterSec={120} />} flush>
        <div className="ds-panel-body">
          <Toolbar><SelectField id="p-status" label="Status" value={posStatus} onChange={(e) => setPosStatus(e.target.value as "" | "OPEN" | "CLOSED")} options={[{ value: "", label: "Open and closed" }, { value: "OPEN", label: "Open" }, { value: "CLOSED", label: "Closed" }]} /></Toolbar>
          <LimitNote loaded={allPos.length} account={acct} filtered={pos.length} kind="positions" more={pq.hasNextPage} legacy={legacyOf(pq.data?.pages)} loadingMore={pq.isFetchingNextPage} onMore={() => void pq.fetchNextPage()} />
        </div>
        <Region q={pq} what="positions" deniedNote="Paper positions are private to a trading account." isEmpty={() => pos.length === 0}
          empty={<EmptyState title="No positions yet">{allPos.length > 0 ? "None of the loaded positions belongs to this account." : "No paper position has been recorded."}</EmptyState>}>{() => (
          <DataTable<PaperPositionT> caption="Positions" rows={pos} rowKey={(p) => p.id} selected={manage} columns={[
            { key: "i", header: "Instrument", sort: (p) => p.instrument, render: (p) => <div><Side side={p.side} /> <strong>{p.instrument}</strong><div className="ds-xsmall ds-muted">opened {formatIst(p.openedAt)}{p.closedAt ? ` · closed ${formatIst(p.closedAt)}` : " · not closed"} · <Link href={`/decisions/${p.decisionId}`}>Open decision</Link></div></div> },
            { key: "st", header: "Status", sort: (p) => p.status, render: (p) => <div><PositionStatus s={p.status} />{p.exitReason ? <div className="ds-xsmall ds-muted">{label(p.exitReason)}</div> : null}</div> },
            { key: "q", header: "Quantity", num: true, render: (p) => <div><Qty v={p.quantity} /><div className="ds-xsmall ds-muted">of <Qty v={p.initialQuantity} /></div></div> },
            { key: "e", header: "Avg entry", num: true, render: (p) => <Price v={p.avgEntryPrice} /> },
            { key: "sl", header: "Stop-loss", num: true, render: (p) => <div><Price v={p.stopLoss} />{p.initialStop !== p.stopLoss ? <div className="ds-xsmall ds-muted">from <Price v={p.initialStop} /></div> : null}</div> },
            { key: "tg", header: "Targets", render: (p) => (p.targets.length ? <span className="ds-num">{p.targets.map((t) => formatPrice(t)).join(" · ")}</span> : <span className="ds-muted">none</span>) },
            { key: "hu", header: "Hold until", render: (p) => (p.holdUntil ? <div data-testid="pos-hold-until"><div className="ds-xsmall">{formatIst(p.holdUntil.at)}</div><div className="ds-xsmall ds-muted">{HOLD_REASON[p.holdUntil.reason]}</div></div> : <span className="ds-xsmall ds-muted">no time limit in its rules</span>) },
            { key: "mp", header: "Management", render: (p) => <span className="ds-xsmall" data-testid="pos-management">{typeof p.managementPolicyVersion === "number" ? `policy v${p.managementPolicyVersion}` : "fixed rules"}</span> },
            { key: "r", header: "Result", num: true, sort: (p) => Number(p.realizedPnl), render: (p) => <div><div>Realised <Pnl v={p.realizedPnl} /></div>{p.unrealizedPnl !== null && p.mark ? <div className="ds-xsmall">Unrealised <Pnl v={p.unrealizedPnl} /> <span className="ds-muted">({p.mark.source})</span></div> : p.status === "OPEN" ? <div className="ds-xsmall ds-muted">no fresh price: unrealised not shown</div> : null}</div> },
            { key: "ac", header: "Actions", render: (p) => <span className="ds-toolbar"><Button size="sm" onClick={() => setManage(p.id)} aria-label={`Manage ${p.instrument} position`}>Manage</Button><Button size="sm" onClick={() => setOpen({ kind: "events", id: p.id })} aria-label={`Show events for ${p.instrument}`}>Show events</Button></span> },
          ]} />)}</Region>
        <p className="ds-panel-body ds-small ds-muted">Unrealised result is derived on the server from the latest price of the configured source (its name and label are shown); with no fresh price there is no mark and no unrealised figure.</p>
      </Panel>

      {managed && <ManagePosition p={managed} orders={allOrd.filter((o) => o.decisionId === managed.decisionId)} onFills={(id) => setOpen({ kind: "fills", id })} onEvents={() => setOpen({ kind: "events", id: managed.id })} onClose={() => setManage(null)} />}

      <Panel title="Simulated orders" meta={<Freshness at={at(oq.dataUpdatedAt)} staleAfterSec={120} />} flush>
        <div className="ds-panel-body">
          <Toolbar><SelectField id="o-status" label="Status" value={ordStatus} onChange={(e) => setOrdStatus(e.target.value)} options={[{ value: "", label: "Any status" }, ...ORDER_STATUSES.map((s) => ({ value: s, label: label(s) }))]} /></Toolbar>
          <LimitNote loaded={allOrd.length} account={acct} filtered={ord.length} kind="simulated orders" more={oq.hasNextPage} legacy={legacyOf(oq.data?.pages)} loadingMore={oq.isFetchingNextPage} onMore={() => void oq.fetchNextPage()} />
        </div>
        <Region q={oq} what="simulated orders" deniedNote="Paper orders are private to a trading account." isEmpty={() => ord.length === 0}
          empty={<EmptyState title="No simulated orders yet">{allOrd.length > 0 ? "None of the loaded orders belongs to this account." : "No simulated order has been recorded."}</EmptyState>}>{() => (
          <DataTable<PaperOrderT> caption="Simulated orders" rows={ord} rowKey={(o) => o.id} columns={[
            { key: "i", header: "Instrument", sort: (o) => o.instrument, render: (o) => <div><Side side={o.side} /> <strong>{o.instrument}</strong><div className="ds-xsmall ds-muted">{label(o.purpose)}{o.exitReason ? ` · ${label(o.exitReason)}` : ""} · {formatIst(o.createdAt)} · <Link href={`/decisions/${o.decisionId}`}>Open decision</Link></div></div> },
            { key: "ty", header: "Type", render: (o) => <div><div>{label(o.orderType)}</div>{o.stopPrice != null ? <div className="ds-xsmall ds-muted">trigger <Price v={o.stopPrice} /></div> : null}{o.limitPrice !== null ? <div className="ds-xsmall ds-muted">limit <Price v={o.limitPrice} /></div> : o.stopPrice != null ? <div className="ds-xsmall ds-muted">then market</div> : <div className="ds-xsmall ds-muted">none (market)</div>}</div> },
            { key: "st", header: "Status", sort: (o) => o.status, render: (o) => <div><OrderStatus s={o.status} />{o.stateReason ? <div className="ds-xsmall ds-muted">{o.stateReason}</div> : null}</div> },
            { key: "q", header: "Filled / quantity", num: true, render: (o) => <span className="ds-num"><Qty v={o.filledQuantity} /> / <Qty v={o.quantity} /></span> },
            { key: "ap", header: "Avg fill price", num: true, render: (o) => (o.avgFillPrice === null ? <span className="ds-muted">no fill yet</span> : <Price v={o.avgFillPrice} />) },
            { key: "f", header: "Fills", render: (o) => <Button size="sm" onClick={() => setOpen({ kind: "fills", id: o.id })} aria-label={`Show fills for ${o.instrument} ${o.purpose.toLowerCase()}`}>Show fills</Button> },
            { key: "cx", header: "Cancel", render: (o) => (o.purpose === "ENTRY" && (o.status === "ACCEPTED" || o.status === "PARTIALLY_FILLED") ? <Button size="sm" variant="danger" onClick={() => { cancel.reset(); setCancelReason(""); setCancelFor(o); }} aria-label={`Cancel order: open ${o.instrument} entry`}>Cancel order</Button> : <span className="ds-muted">none</span>) },
          ]} />)}</Region>
      </Panel>
      {cancelDone && <p role="status" className="ds-small" data-testid="cancel-done"><strong>{cancelDone}</strong></p>}

      {open?.kind === "fills" && <FillsDrawer id={open.id} onClose={() => setOpen(null)} />}
      {open?.kind === "events" && <EventsDrawer id={open.id} onClose={() => setOpen(null)} />}

      <ActionDialog open={cancelFor !== null} title="Cancel this entry order?" busy={cancel.isPending} onClose={() => { if (!cancel.isPending) setCancelFor(null); }}
        actions={<Button variant="danger" disabled={cancel.isPending || cancelReason.trim().length < 5} aria-busy={cancel.isPending}
          onClick={() => { if (cancelFor) cancel.mutate({ id: cancelFor.id, reason: cancelReason.trim() }, { onSuccess: (r) => { setCancelDone(r.changed ? `Order cancelled.${r.positionKept ? " The part already filled stays as a position." : ""}` : "The order was already cancelled."); setCancelFor(null); } }); }}>{cancel.isPending ? "Working…" : "Confirm cancel"}</Button>}>
        <p className="ds-small">Only an open entry order can be cancelled. Anything already filled stays: a partly filled order keeps its position. A reason of 5 to 300 characters is required and kept in the audit history.</p>
        <div className="ds-field"><label className="ds-label" htmlFor="cx-reason">Reason (required)</label><textarea id="cx-reason" className="ds-textarea" rows={2} maxLength={300} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} disabled={cancel.isPending} /></div>
        <p className="ds-xsmall ds-muted">Paper only. Nothing reaches a broker.</p>
        {cancelErr && <Callout tone="warn"><span role="alert"><strong>Refused: {cancelErr.title}.</strong> {cancelErr.detail}</span></Callout>}
      </ActionDialog>

      <Panel title="Not available here">
        <ul className="ds-small">
          <li><Badge>Unavailable</Badge> <strong>Targets and exit-order cancellation.</strong> A paper order is requested from an approved decision (Decision detail, &ldquo;Paper order&rdquo;). Target prices cannot be edited from the browser (the platform has no safe contract for it), and exit orders cannot be cancelled: reducing risk is never blocked.</li>
          <li className="ds-mt-2"><Badge>Unavailable</Badge> Entry orders carry no position id, so orders and positions are listed separately and linked only through their decision.</li>
        </ul>
      </Panel>
    </div>
  );
}
