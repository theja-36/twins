"use client";
/**
 * TRADER · Positions › Live (path /live; owner decision 5 Dec 2026, folded into Positions 6 Dec 2026). The trader's OWN live positions, orders and funds at their own broker.
 *  - With no broker signed in and no live order on record, the section is one quiet sentence and a link to Account › Broker & live: nothing else to look at.
 *  - Every new live order is two steps: PREVIEW (the server reads the broker's instrument, quote, funds and margin, and checks the trader's limits) and CONFIRM (the exact terms the trader
 *    saw, by their hash, within 120 seconds). A live order is either for an approved decision of the trader's, or an EXIT that reduces an open position.
 *  - Cancel (one order) and Cancel all are never blocked: not by the kill switch, the master switch or any limit. Whenever a live order is on record, they are offered.
 *  - Position management: TWINS does not place stops or targets at the broker in this build; exits are confirmed here.
 */
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useBrokers, useCancelAllLiveOrders, useCancelLiveOrder, useConfirmLiveOrder, useLiveFunds, useLiveOrders, useLivePositions, usePreviewLiveOrder } from "@/api/brokerHooks";
import type { LiveOrdersT, LivePositionsT, PreviewBodyT, PreviewT } from "@/api/brokerTypes";
import { formatIst, formatMoney } from "@/lib/format";
import type { ApiError } from "@/state/dataState";
import { Badge, Button, Card, Dialog, Empty, KeyValue, Kpi, Kpis, Loading, Notice, Region, SelectField, SideTag, Table, TextField, type Tone } from "@/design/ui";
import { BrokerConnectionArt } from "@/design/art";
import { words } from "../shared/parts";

type Order = LiveOrdersT["orders"][number]; type Position = LivePositionsT["positions"][number];
const OPEN = new Set(["SUBMITTING", "UNKNOWN", "OPEN", "PARTIALLY_FILLED"]);
const STATE_TONE: Record<string, Tone> = { OPEN: "info", PARTIALLY_FILLED: "info", FILLED: "ok", CANCELLED: "off", REJECTED: "bad", NOT_PLACED: "off", UNKNOWN: "warn", SUBMITTING: "warn" };
const errText = (e: ApiError | null | undefined): string | null => (e ? `${e.message}${e.reasons.length ? ` (${e.reasons.join(", ")})` : ""}` : null);
const num = (s: string): number | null => { const n = Number(s); return s.trim() !== "" && Number.isFinite(n) && n > 0 ? n : null; };
const money = (v: number | null) => (v === null ? <span className="faint">Not given</span> : <span className={v > 0 ? "up" : v < 0 ? "down" : undefined}>{v > 0 ? "+" : ""}{formatMoney(v)}</span>);

/** The preview of one order and its confirmation. */
function Ticket({ p, onClose }: { p: PreviewT; onClose: () => void }) {
  const confirm = useConfirmLiveOrder(), t = p.ticket.terms;
  return (
    <Dialog open title={p.ok ? "Confirm this live order" : "This order cannot be sent"} onClose={onClose}
      actions={<><Button onClick={onClose}>Close</Button>{p.ok && !confirm.data && <Button variant="danger" disabled={confirm.isPending} onClick={() => confirm.mutate({ ticketId: p.ticket.id, termsHash: p.ticket.termsHash })}>Send to {p.broker}</Button>}</>}>
      <Notice tone="bad" title="Real money">This order is sent to your own broker account. Check every term below.</Notice>
      <KeyValue numeric label="Order terms" rows={[["Contract", `${t.contract.exchange}:${t.contract.tradingSymbol}`], ["Side", <SideTag key="s" side={t.side} />], ["Quantity", String(t.quantity)], ["Type", t.orderType], ["Limit price", t.limitPrice === null ? "None" : formatMoney(t.limitPrice)],
        ["Trigger", t.triggerPrice === null ? "None" : formatMoney(t.triggerPrice)], ["Product", t.product], ["Order value", p.notional === null ? "Unknown" : formatMoney(p.notional)], ["Broker margin", p.requiredMargin === null ? "Unknown" : formatMoney(p.requiredMargin)],
        ["Funds available", p.funds ? formatMoney(p.funds.available) : "Unknown"], ["Valid until", formatIst(p.ticket.expiresAt)]]} />
      <ul className="checklist" aria-label="Checks">{[...p.checks, ...p.limits].map((c) => <li key={c.name}><Badge tone={c.ok ? "ok" : "bad"}>{c.ok ? "OK" : "Failed"}</Badge> {c.name.replace(/_/g, " ")}: {c.detail}</li>)}</ul>
      {confirm.data && <Notice tone={confirm.data.status === "ACKNOWLEDGED" ? "ok" : confirm.data.status === "UNKNOWN" ? "warn" : "bad"} title={confirm.data.status}>{confirm.data.status === "UNKNOWN" ? "The broker's answer was lost. TWINS reconciles with your broker's order book before anything else; do not place it again." : confirm.data.reasons.join(", ") || "Sent."}</Notice>}
      {confirm.error && <Notice tone="bad" title="Not sent">{errText(confirm.error)}</Notice>}
    </Dialog>
  );
}

function OrderForm({ exit, onPreview, onDone }: { exit: Position | null; onPreview: (b: PreviewBodyT) => void; onDone: () => void }) {
  const [f, setF] = useState({ decisionId: "", underlying: "NIFTY", exchange: exit?.exchange ?? "NFO", tradingSymbol: exit?.tradingSymbol ?? "", expiry: "", strike: "", optionType: "CE", side: exit ? (exit.quantity > 0 ? "SELL" : "BUY") : "BUY", quantity: exit ? String(exit.quantity > 0 ? exit.quantity : -exit.quantity) : "", orderType: "LIMIT", limitPrice: "", triggerPrice: "", product: "NRML" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const submit = (e: FormEvent) => {
    e.preventDefault(); const qty = num(f.quantity); if (!qty) return;
    const strike = num(f.strike), option = !exit && strike !== null;
    onPreview({ ...(exit ? { exit: true } : { decisionId: f.decisionId || null }), contract: { exchange: f.exchange as "NFO", tradingSymbol: f.tradingSymbol, underlying: (f.underlying || f.tradingSymbol).toUpperCase().replace(/[^A-Z0-9&_-]/g, "").slice(0, 30) || "X", instrumentType: option ? "option" : "equity",
      expiry: option && f.expiry ? f.expiry : null, strike: option ? strike : null, optionType: option ? (f.optionType as "CE") : null }, side: f.side as "BUY", quantity: qty, orderType: f.orderType as "LIMIT", limitPrice: num(f.limitPrice), triggerPrice: num(f.triggerPrice), product: f.product as "NRML" });
    onDone();
  };
  return (
    <form className="stack" onSubmit={submit} aria-label={exit ? "Exit a position" : "New live order"}>
      {!exit && <TextField id="lo-dec" label="Approved decision id" value={f.decisionId} onChange={set("decisionId")} hint="Live orders are only for decisions you approved, or exits." mono />}
      {!exit && <div className="grid grid-2 form-tight"><TextField id="lo-und" label="Underlying" value={f.underlying} onChange={set("underlying")} /><TextField id="lo-exp" label="Expiry (YYYY-MM-DD)" value={f.expiry} onChange={set("expiry")} /><TextField id="lo-strike" label="Strike" inputMode="decimal" value={f.strike} onChange={set("strike")} />
        <SelectField id="lo-ot" label="Option" value={f.optionType} onChange={set("optionType")} options={[{ value: "CE", label: "Call (CE)" }, { value: "PE", label: "Put (PE)" }]} /></div>}
      <TextField id="lo-sym" label="Broker symbol (optional)" value={f.tradingSymbol} onChange={set("tradingSymbol")} mono readOnly={!!exit} />
      <div className="grid grid-2 form-tight">
        <SelectField id="lo-side" label="Side" value={f.side} onChange={set("side")} disabled={!!exit} options={[{ value: "BUY", label: "Buy" }, { value: "SELL", label: "Sell" }]} />
        <TextField id="lo-qty" label="Quantity (units)" inputMode="numeric" value={f.quantity} onChange={set("quantity")} />
        <SelectField id="lo-type" label="Order type" value={f.orderType} onChange={set("orderType")} options={[{ value: "LIMIT", label: "Limit" }, { value: "SL", label: "Stop-limit" }, { value: "MARKET", label: "Market (only if allowed in your limits)" }]} />
        <TextField id="lo-px" label="Limit price" inputMode="decimal" value={f.limitPrice} onChange={set("limitPrice")} />
        {f.orderType === "SL" && <TextField id="lo-tr" label="Trigger price" inputMode="decimal" value={f.triggerPrice} onChange={set("triggerPrice")} />}
        <SelectField id="lo-prod" label="Product" value={f.product} onChange={set("product")} options={[{ value: "NRML", label: "Carry forward (NRML)" }, { value: "MIS", label: "Intraday (MIS)" }]} />
      </div>
      <div className="actions-end"><Button onClick={onDone}>Cancel</Button><Button type="submit" variant="primary">Preview</Button></div>
    </form>
  );
}

/** Positions › Live. */
export function LivePanel() {
  const brokers = useBrokers(), connected = !!brokers.data?.connections.some((c) => c.hasSession);
  const orders = useLiveOrders(), positions = useLivePositions(connected), funds = useLiveFunds(connected);
  const preview = usePreviewLiveOrder(), cancel = useCancelLiveOrder(), cancelAll = useCancelAllLiveOrders();
  const [form, setForm] = useState<{ exit: Position | null } | null>(null), [ticket, setTicket] = useState<PreviewT | null>(null), [askAll, setAskAll] = useState(false);
  const live = brokers.data?.activation.effective === "LIVE", list = orders.data?.orders ?? [], open = list.filter((o) => OPEN.has(o.state)).length;
  const doPreview = (b: PreviewBodyT) => preview.mutate(b, { onSuccess: (p) => setTicket(p) });
  if (!brokers.data) return <Region q={brokers} what="your broker connections">{() => null}</Region>;
  if (!connected && orders.isLoading) return <Loading label="Loading your live orders" />;
  // nothing to show: no broker signed in and no live order on record. One sentence and the way to set it up (a failed orders read is never taken for "none").
  if (!connected && orders.data && list.length === 0) return (
    <Card><Empty title="Live trading is not set up" icon={<BrokerConnectionArt tone="off" />} action={<Link className="btn" data-variant="primary" href="/brokers">Set up live trading</Link>}>You trade on Paper. Once you connect your own broker and sign in, your live positions, orders and funds appear here.</Empty></Card>
  );
  const sorted = [...list].sort((a, b) => (OPEN.has(a.state) === OPEN.has(b.state) ? (a.createdAt < b.createdAt ? 1 : -1) : OPEN.has(a.state) ? -1 : 1));
  return (
    <>
      <div className="live-bar">
        <Kpis label="Live at your broker">
          <Kpi label="Mode" value={live ? "Live" : "Paper"} sub={live ? "Orders go to your broker" : "New live orders are off"} tone={live ? "bad" : undefined} />
          <Kpi label="Available at your broker" value={connected ? (funds.data ? formatMoney(funds.data.funds.available) : null) : null} sub={funds.data ? `Read ${formatIst(funds.data.funds.asOf)}` : undefined} missing={!connected ? "No broker signed in" : funds.isError ? "Could not be read" : "Loading"} />
          <Kpi label="Open live orders" value={orders.data ? String(open) : null} missing={orders.isError ? "Could not be read" : "Loading"} />
        </Kpis>
        <div className="live-acts">
          <Button variant="primary" onClick={() => setForm({ exit: null })} disabled={!live} title={live ? undefined : "Live is not in effect"}>New live order</Button>
          <Button variant="danger" onClick={() => setAskAll(true)}>Cancel all</Button>
        </div>
      </div>
      {!live && <p className="quiet-line" data-testid="live-paper-note"><b>You are on Paper.</b> New live orders are sent only while Live is in effect (Account › Broker &amp; live). Cancelling open live orders always works.</p>}
      {!connected && <p className="quiet-line">No broker is signed in today: your broker positions and funds are not read. <Link href="/brokers">Sign in</Link></p>}
      {preview.error && <Notice tone="bad" title="Preview refused">{errText(preview.error)}</Notice>}
      {cancelAll.data && <Notice tone={cancelAll.data.failed.length ? "warn" : "ok"} title="Cancel all">{`${cancelAll.data.cancelled} of ${cancelAll.data.attempted} cancelled${cancelAll.data.failed.length ? `; ${cancelAll.data.failed.length} could not be cancelled: check your broker` : ""}.`}</Notice>}
      {connected && (
        <Card title="Positions at your broker" flush>
          <Region q={positions} what="your positions at your broker" isEmpty={(d) => d.positions.length === 0} empty={<p className="card-pad faint">No position at your broker.</p>}>{(d) => (
            <Table caption="Live positions" rows={d.positions} rowKey={(p) => `${p.exchange}:${p.tradingSymbol}:${p.product}`} preview={null}
              columns={[{ key: "sym", header: "Contract", render: (p) => <span className="cell-2"><b>{p.tradingSymbol}</b><span>{p.exchange} · {p.product}</span></span> }, { key: "qty", header: "Net qty.", num: true, render: (p) => String(p.quantity) },
                { key: "avg", header: "Avg.", num: true, render: (p) => (p.averagePrice === null ? <span className="faint">Not given</span> : formatMoney(p.averagePrice)) }, { key: "ltp", header: "LTP", num: true, render: (p) => (p.lastPrice === null ? <span className="faint">Not given</span> : formatMoney(p.lastPrice)) },
                { key: "pnl", header: "P&L", num: true, render: (p) => money(p.pnl) }]}
              actions={(p) => (p.quantity !== 0 && live ? <Button size="sm" onClick={() => setForm({ exit: p })}>Exit…</Button> : null)} />)}</Region>
        </Card>
      )}
      <Card title="Live orders" flush>
        <Region q={orders} what="your live orders" isEmpty={(d) => d.orders.length === 0} empty={<p className="card-pad faint">No live order yet.</p>}>{() => (
          <Table caption="Live orders" rows={sorted} rowKey={(o: Order) => o.id} preview={20}
            columns={[{ key: "c", header: "Contract", render: (o) => <span className="cell-2"><span className="row"><b>{o.request.contract.tradingSymbol}</b><SideTag side={o.request.side} /></span><span>{o.request.contract.exchange} · {formatIst(o.createdAt)}</span></span> },
              { key: "q", header: "Filled / qty.", num: true, render: (o) => `${o.filledQuantity} / ${o.request.quantity}` }, { key: "px", header: "Price", num: true, render: (o) => (o.request.limitPrice === null ? words(o.request.orderType) : formatMoney(o.request.limitPrice)) },
              { key: "st", header: "State", render: (o) => <Badge tone={STATE_TONE[o.state] ?? "off"}>{words(o.state)}</Badge> }, { key: "b", header: "Broker id", render: (o) => (o.brokerOrderId ? <code className="xsmall">{o.brokerOrderId}</code> : <span className="faint">Not placed</span>) }]}
            actions={(o) => (OPEN.has(o.state) && o.brokerOrderId ? <Button size="sm" variant="danger" disabled={cancel.isPending} onClick={() => cancel.mutate({ id: o.id })}>Cancel</Button> : null)} />)}</Region>
        {cancel.data && !cancel.data.ok && <div className="card-pad"><Notice tone="warn" title="Not cancelled">{cancel.data.reason ?? "The broker refused"}</Notice></div>}
        {cancel.error && <div className="card-pad"><Notice tone="bad" title="Not cancelled">{errText(cancel.error)}</Notice></div>}
      </Card>
      <Card title="Recent previews" fold flush>
        <Region q={orders} what="your previews" isEmpty={(d) => d.tickets.length === 0} empty={<p className="card-pad faint">No preview yet.</p>}>{(d) => (
          <Table caption="Live order previews" rows={d.tickets} rowKey={(t) => t.id} preview={10}
            columns={[{ key: "at", header: "Previewed", render: (t) => formatIst(t.createdAt) }, { key: "o", header: "By", render: (t) => (t.origin === "AUTO" ? "Automatic" : "You") }, { key: "c", header: "Contract", render: (t) => `${t.terms.contract.exchange}:${t.terms.contract.tradingSymbol}` },
              { key: "s", header: "State", render: (t) => <Badge tone={t.state === "SUBMITTED" ? "ok" : t.state === "PREVIEWED" ? "info" : "off"}>{words(t.state)}</Badge> }]} />)}</Region>
      </Card>
      <Dialog open={!!form} title={form?.exit ? "Exit a position" : "New live order"} onClose={() => setForm(null)}>
        {form && <OrderForm exit={form.exit} onPreview={doPreview} onDone={() => setForm(null)} />}
      </Dialog>
      {ticket && <Ticket p={ticket} onClose={() => setTicket(null)} />}
      <Dialog open={askAll} title="Cancel every open live order?" onClose={() => setAskAll(false)} actions={<><Button onClick={() => setAskAll(false)}>Keep them</Button><Button variant="danger" disabled={cancelAll.isPending} onClick={() => cancelAll.mutate({}, { onSettled: () => setAskAll(false) })}>Cancel all</Button></>}>
        <p>Every open live order at your broker that TWINS placed is cancelled. Filled positions stay open.</p>
      </Dialog>
    </>
  );
}
