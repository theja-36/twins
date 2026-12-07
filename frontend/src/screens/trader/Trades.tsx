"use client";
/**
 * TRADER · Positions (paths /paper, /live and /portfolio), terminal edition, three sections of one place:
 *  - /paper (Paper): the open paper positions as a terminal table (quantity, average, last price, stop, targets, the server's P&L, hold deadline; Manage and Decision as row actions;
 *    a totals row with the SERVER's unrealised total and how many positions are priced), the working orders (cancel an open entry), and the closed trades.
 *  - /live (Live): the trader's own live positions, orders and funds at their broker (LiveOrders.tsx); one quiet sentence when no broker is set up.
 *  - /portfolio (Paper funds): the paper account's figures as summary blocks and a statement (capital, allocated, realised and unrealised, open-marks coverage).
 * Writes are the trade-management routes (tradeHooks.ts): an exit carries an idempotency key per attempt and an optional whole-lot quantity; a stop can only be tightened; a cancel
 * needs a reason. The server owns price, side and every check; a missing or stale price is refused, never guessed.
 */
import Link from "next/link";
import { useState } from "react";
import type { PublicUser } from "@twins/api-contracts";
import { usePaperOrders, usePaperPositions, usePortfolio, useSelectedAccount } from "@/api/controlHooks";
import type { PaperOrderT, PaperPositionT } from "@/api/controlTypes";
import { tradeError, useCancelOrder, useExitPosition, useMoveStop } from "@/api/tradeHooks";
import { formatIst, formatMoney, formatPrice, formatQty } from "@/lib/format";
import { Badge, Button, Card, Dialog, Empty, KeyValue, Notice, PageHeader, Region, SegPanel, SelectField, SideTag, Summary, SummaryRow, Table, TextArea, TextField } from "@/design/ui";
import { PortfolioArt } from "@/design/art";
import { Pnl, SectionNav, attemptKey, mayOpenDetail, pnlTone, words } from "../shared/parts";
import { LivePanel } from "./LiveOrders";

const SUB: Record<string, string> = { "/paper": "Your paper positions: manage the open ones, cancel a working order, look back at closed ones.", "/live": "Your own broker account: live positions, orders and funds.", "/portfolio": "Your paper account in figures: capital, what is allocated and what was realised." };
export function TradesScreen({ user, path }: { user: PublicUser; path: string }) {
  const open = usePaperPositions({ status: "OPEN" }), n = open.data ? open.data.positions.length : null;
  return (
    <div className="page">
      <PageHeader title="Positions" sub={SUB[path] ?? SUB["/paper"]} />
      <SectionNav label="Positions sections" role={user.role} current={path} items={[{ path: "/paper", label: "Paper", count: n }, { path: "/live", label: "Live" }, { path: "/portfolio", label: "Paper funds" }]} />
      <SegPanel id={path}>{path === "/portfolio" ? <Portfolio /> : path === "/live" ? <LivePanel /> : <Book user={user} />}</SegPanel>
    </div>
  );
}

function Book({ user }: { user: PublicUser }) {
  const open = usePaperPositions({ status: "OPEN" }), closed = usePaperPositions({ status: "CLOSED" }), orders = usePaperOrders({}), sel = useSelectedAccount(), pf = usePortfolio(sel.accountId), [manage, setManage] = useState<PaperPositionT | null>(null);
  const working = (orders.data?.orders ?? []).filter((o) => o.status === "PROPOSED" || o.status === "SUBMITTED" || o.status === "ACCEPTED" || o.status === "PARTIALLY_FILLED"), detail = mayOpenDetail(user.role, "/decisions");
  const marks = pf.data?.open ?? null, partial = !!marks && marks.positions > 0 && marks.marked < marks.positions;
  return (
    <>
      <Card title={`Open positions${open.data ? ` (${open.data.positions.length})` : ""}`} flush aside={marks?.oldestMarkAt ? <span className="faint">Prices as of {formatIst(marks.oldestMarkAt)} or later</span> : undefined}>
        {partial && marks && <p className="card-note">{marks.unmarked} of {marks.positions} position{marks.positions === 1 ? " has" : "s have"} no fresh price yet, so {marks.unmarked === 1 ? "its" : "their"} P&amp;L is left out of the total. Nothing is guessed.</p>}
        <Region q={open} what="your open positions" isEmpty={(d) => d.positions.length === 0} empty={<Empty title="No open paper position" icon={<PortfolioArt />}>An approved signal becomes a position when you place its paper order.</Empty>}>{(d) => (
          <Table caption="Open paper positions" rows={d.positions} rowKey={(p) => p.id} preview={null} columns={[
            { key: "i", header: "Instrument", render: (p) => <span className="row"><span>{p.instrument}</span><SideTag side={p.side} />{p.mark?.source === "FIXTURE" && <Badge tone="warn">Test data</Badge>}</span>, sort: (p) => p.instrument },
            { key: "q", header: "Qty.", num: true, render: (p) => <span>{formatQty(p.quantity)}{p.quantity !== p.initialQuantity ? <span className="faint xsmall"> of {formatQty(p.initialQuantity)}</span> : null}</span> },
            { key: "a", header: "Avg.", num: true, render: (p) => formatPrice(p.avgEntryPrice) },
            { key: "l", header: "LTP", num: true, render: (p) => (p.mark ? <span title={`${formatIst(p.mark.asOf)}${p.mark.source === "FIXTURE" ? " · test data" : ""}`}>{formatPrice(p.mark.price)}</span> : <span className="faint" title="No fresh price">No price</span>) },
            { key: "s", header: "Stop", num: true, render: (p) => <span className="down">{formatPrice(p.stopLoss)}</span> },
            { key: "t", header: "Targets", num: true, render: (p) => (p.targets.length ? <span className="up">{p.targets.map(formatPrice).join(" · ")}</span> : <span className="faint">None</span>) },
            { key: "p", header: "P&L", num: true, render: (p) => <Pnl v={p.unrealizedPnl} /> },
            { key: "h", header: "Hold until", render: (p) => (p.holdUntil ? <span className="faint">{formatIst(p.holdUntil.at)}</span> : <span className="faint">No limit</span>) },
          ]} actions={(p) => <>{detail && <Link className="btn" data-size="sm" href={`/decisions/${p.decisionId}`} aria-label={`Decision for ${p.instrument}`}>Decision</Link>}<Button size="sm" variant="primary" onClick={() => setManage(p)} aria-label={`Manage ${p.instrument}`}>Manage</Button></>}
            totals={marks && sel.accounts.length <= 1 ? { i: partial ? `Total (${marks.marked} of ${marks.positions} priced)` : "Total", p: marks.unrealizedPnl ? <Pnl v={marks.unrealizedPnl} /> : <span className="faint">No price</span> } : undefined} />
        )}</Region>
      </Card>
      <WorkingOrders orders={working} loading={orders.isLoading} error={!!orders.error} />
      <Card title={`Closed${closed.data ? ` (${closed.data.positions.length})` : ""}`} flush>
        <Region q={closed} what="your closed trades" isEmpty={(d) => d.positions.length === 0} empty={<p className="card-pad faint">No paper trade has closed yet.</p>}>{(d) => (
          <Table caption="Closed paper trades" rows={d.positions} rowKey={(p) => p.id} columns={[
            { key: "i", header: "Instrument", render: (p) => <span className="row"><span>{p.instrument}</span><SideTag side={p.side} /></span>, sort: (p) => p.instrument },
            { key: "e", header: "Entry", num: true, render: (p) => formatPrice(p.avgEntryPrice) },
            { key: "x", header: "Exit", render: (p) => (p.exitReason ? words(p.exitReason) : <span className="faint">Not recorded</span>) },
            { key: "r", header: "Realised", num: true, render: (p) => <Pnl v={p.realizedPnl} />, sort: (p) => Number(p.realizedPnl) },
            { key: "c", header: "Closed", render: (p) => (p.closedAt ? <span className="num">{formatIst(p.closedAt)}</span> : <span className="faint">Not recorded</span>), sort: (p) => p.closedAt },
          ]} />
        )}</Region>
      </Card>
      {manage && <Manage p={manage} onClose={() => setManage(null)} />}
    </>
  );
}

function WorkingOrders({ orders, loading, error }: { orders: PaperOrderT[]; loading: boolean; error: boolean }) {
  const cancel = useCancelOrder(), [which, setWhich] = useState<PaperOrderT | null>(null), [reason, setReason] = useState(""), ok = reason.trim().length >= 5 && reason.trim().length <= 300;
  if (loading || (!error && orders.length === 0)) return null;
  const err = cancel.error ? tradeError(cancel.error) : null;
  return (
    <Card title="Working orders" flush>
      {error ? <p className="error-text card-body" role="alert">Your orders could not be read.</p> :
        <Table caption="Working paper orders" rows={orders} rowKey={(o) => o.id} preview={null} columns={[
          { key: "i", header: "Order", render: (o) => <span className="row"><span className="strong">{o.instrument}</span><SideTag side={o.side} /><span className="faint">{words(o.purpose)} · {words(o.orderType)}</span></span> },
          { key: "p", header: "Price", num: true, render: (o) => (o.limitPrice ? formatPrice(o.limitPrice) : o.stopPrice ? `stop ${formatPrice(o.stopPrice)}` : "market") },
          { key: "f", header: "Filled", num: true, render: (o) => `${formatQty(o.filledQuantity)} / ${formatQty(o.quantity)}` },
          { key: "a", header: "", render: (o) => (o.purpose === "ENTRY" ? <Button size="sm" variant="danger" onClick={() => { setWhich(o); setReason(""); cancel.reset(); }}>Cancel</Button> : <Badge>{words(o.status)}</Badge>) },
        ]} />}
      <Dialog open={!!which} title="Cancel this entry order?" onClose={() => setWhich(null)}
        actions={<><Button onClick={() => setWhich(null)}>Back</Button><Button variant="danger" disabled={!ok || cancel.isPending} onClick={() => which && cancel.mutate({ id: which.id, reason: reason.trim() }, { onSuccess: () => setWhich(null) })}>Cancel order</Button></>}>
        <TextArea id="cancel-reason" label="Reason (5 to 300 characters)" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        {err && <div role="alert" className="error-text"><b>{err.title}.</b> {err.detail}</div>}
      </Dialog>
    </Card>
  );
}

function Manage({ p, onClose }: { p: PaperPositionT; onClose: () => void }) {
  const exit = useExitPosition(), stop = useMoveStop(), [mode, setMode] = useState<"exit" | "stop">("exit"), [part, setPart] = useState<"all" | "part">("all"), [qty, setQty] = useState(""), [newStop, setNewStop] = useState(p.stopLoss), [key] = useState(attemptKey());
  const err = (exit.error ?? stop.error) ? tradeError(exit.error ?? stop.error) : null, done = exit.data ?? stop.data;
  const dec = /^\d+(\.\d{1,8})?$/, okQty = part === "all" || dec.test(qty.trim()), okStop = dec.test(newStop.trim());
  return (
    <Dialog open title={`Manage ${p.instrument}`} onClose={onClose}
      actions={<><Button onClick={onClose}>Close</Button>{mode === "exit"
        ? <Button variant="danger" disabled={!okQty || exit.isPending} onClick={() => exit.mutate({ id: p.id, idempotencyKey: key, ...(part === "part" ? { quantity: qty.trim() } : {}) })}>{part === "all" ? "Exit the whole trade" : "Exit this quantity"}</Button>
        : <Button variant="primary" disabled={!okStop || stop.isPending} onClick={() => stop.mutate({ id: p.id, stopLoss: newStop.trim() })}>Move the stop</Button>}</>}>
      <KeyValue rows={[["Open", `${formatQty(p.quantity)} at ${formatPrice(p.avgEntryPrice)}`], ["Now", <Pnl key="n" v={p.unrealizedPnl} />], ["Stop-loss", formatPrice(p.stopLoss)]]} />
      <SelectField id="manage-mode" label="What to do" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} options={[{ value: "exit", label: "Exit at the current price" }, { value: "stop", label: "Move the stop closer" }]} />
      {mode === "exit" ? <>
        <SelectField id="manage-part" label="How much" value={part} onChange={(e) => setPart(e.target.value as typeof part)} options={[{ value: "all", label: "Everything" }, { value: "part", label: "Part (whole lots)" }]} />
        {part === "part" && <TextField id="manage-qty" label="Quantity" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} hint={`Up to ${formatQty(p.quantity)}, in whole lots.`} />}
      </> : <TextField id="manage-stop" label="New stop-loss" inputMode="decimal" value={newStop} onChange={(e) => setNewStop(e.target.value)} hint="A stop can only move closer to the price, never further away." />}
      <p className="faint small">Paper only: a simulated fill at the configured source's current price. With no fresh price nothing is done.</p>
      {err && <div role="alert" className="error-text"><b>{err.title}.</b> {err.detail}</div>}
      {done && !err && <Notice tone="ok" title="Done.">{"positionStatus" in done ? `${words(done.status)} · ${done.positionStatus === "CLOSED" ? "the trade is closed" : `${formatQty(done.remainingQuantity)} still open`}.` : done.changed ? `Stop moved to ${formatPrice(done.stopLoss)}.` : "The stop was already there."}</Notice>}
    </Dialog>
  );
}

function Portfolio() {
  const sel = useSelectedAccount(), pf = usePortfolio(sel.accountId), f = pf.data?.facts ?? null, o = pf.data?.open ?? null;
  return (
    <>
      {sel.accounts.length > 1 && sel.account && <p className="faint small">Account: <b>{sel.account.name}</b></p>}
      <Region q={pf} what="your portfolio" isEmpty={(d) => !d.facts} empty={<Card><Empty title={sel.account ? "Capital not set yet" : "No paper account yet"} icon={<PortfolioArt />} action={<Link className="btn" data-size="sm" href="/capital-risk">Set up</Link>} /></Card>}>{() => f && (<>
        <SummaryRow label="Your paper account">
          <Summary title="Capital" value={f.availableCapital ? formatMoney(f.availableCapital) : null} valueLabel="Available" missing="Not set" side={[["Total capital", f.totalCapital ? formatMoney(f.totalCapital) : "Not set"], ["Allocated to open trades", formatMoney(f.allocatedNotional)], ["Not allocated", f.unallocatedCapital ? formatMoney(f.unallocatedCapital) : "Not set"]]} />
          <Summary title="Profit and loss" value={formatMoney(f.realizedPnl)} tone={pnlTone(f.realizedPnl)} valueLabel="Realised since the account opened" side={[["Unrealised now", o?.unrealizedPnl ? <Pnl v={o.unrealizedPnl} /> : o && o.positions > 0 ? "No fresh price" : "No open trade"], ["Open trades", String(f.openPositions)], ["Priced", o && o.positions > 0 ? `${o.marked} of ${o.positions}` : "No open trade"]]} />
        </SummaryRow>
        <Card title="Statement">
          <KeyValue numeric label="Paper account statement" rows={[
            ["Total capital", f.totalCapital ? formatMoney(f.totalCapital) : "Not set"], ["Available", f.availableCapital ? formatMoney(f.availableCapital) : "Not set"], ["Allocated to open trades", formatMoney(f.allocatedNotional)],
            ["Realised", <Pnl key="r" v={f.realizedPnl} plus={false} />], ["Unrealised now", o?.unrealizedPnl ? <Pnl key="u" v={o.unrealizedPnl} plus={false} /> : <span key="u" className="faint">{o && o.positions > 0 ? "No fresh price" : "No open trade"}</span>], ["Open trades", String(f.openPositions)],
          ]} />
        </Card>
        {pf.data?.notes.length ? <Card title="Notes"><ul className="bullets">{pf.data.notes.map((n, i) => <li key={i}>{n}</li>)}</ul></Card> : null}
      </>)}</Region>
    </>
  );
}
