"use client";
import { useRef, useState } from "react";
import { newIdempotencyKey } from "@/api/approvalHooks";
import { tradeError, useExitPosition, useMoveStop } from "@/api/tradeHooks";
import type { PaperOrderT, PaperPositionT } from "@/api/controlTypes";
import { formatIst, formatPrice, formatQty } from "@/lib/format";
import { OrderStatusBadge, PnlValue, PositionStatusBadge, PriceValue, QtyValue } from "@/ui/badges";
import { Dialog } from "@/ui/dialog";
import { Banner, Button } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { Section, label } from "@/components/desk/parts";

type Mode = "exit-all" | "exit-part" | "stop" | null;
const DEC = /^\d{1,12}(\.\d{1,8})?$/;

/**
 * One paper position and what a trader may do with it: exit all, exit part (a quantity the server validates in whole lots), tighten the stop. Realised and unrealised results are shown apart; the unrealised figure carries the NAME and label
 * of the price it was marked at, or says there is no fresh price. Every action is a confirmation dialog; the server re-checks ownership, state and price and refuses rather than guessing. Paper only, never a broker.
 */
export function ManagePositionPanel({ p, orders, onFills, onEvents, onClose }: { p: PaperPositionT; orders: PaperOrderT[]; onFills: (orderId: string) => void; onEvents: () => void; onClose: () => void }) {
  const [mode, setMode] = useState<Mode>(null), [qty, setQty] = useState(""), [stop, setStop] = useState(""), [done, setDone] = useState<string | null>(null);
  const key = useRef(""), inflight = useRef(false), ex = useExitPosition(), mv = useMoveStop();
  const isOpen = p.status === "OPEN", pending = ex.isPending || mv.isPending;
  const err = ex.isError ? tradeError(ex.error) : mv.isError ? tradeError(mv.error) : null;
  const badQty = mode === "exit-part" && (!DEC.test(qty) || Number(qty) <= 0), badStop = mode === "stop" && !DEC.test(stop);
  const start = (m: Exclude<Mode, null>) => { key.current = newIdempotencyKey(); ex.reset(); mv.reset(); setDone(null); setQty(""); setStop(""); setMode(m); };
  const close = () => { if (!pending) setMode(null); };
  const go = () => {
    if (pending || inflight.current || badQty || badStop) return; inflight.current = true;
    const fin = { onSettled: () => { inflight.current = false; } };
    if (mode === "stop") mv.mutate({ id: p.id, stopLoss: stop }, { ...fin, onSuccess: (r) => { setDone(r.changed ? `Stop moved from ${formatPrice(r.previousStopLoss)} to ${formatPrice(r.stopLoss)}.` : "The stop already had that value; nothing changed."); setMode(null); } });
    else ex.mutate({ id: p.id, idempotencyKey: key.current, ...(mode === "exit-part" ? { quantity: qty } : {}) }, { ...fin, onSuccess: (r) => { setDone(r.status === "FILLED" ? `Exit filled (simulated). Reference price ${r.price ? `${formatPrice(r.price.value)} (${r.price.source})` : "from the stored order"}, before slippage and fees; the exact fill is in the order list. ${r.positionStatus === "CLOSED" ? "The position is closed." : `${formatQty(r.remainingQuantity)} remain open.`}` : r.status === "PARTIALLY_FILLED" ? "Exit partly filled (simulated); the rest is still open." : "Exit order accepted but not filled yet."); setMode(null); } });
  };
  const titles: Record<Exclude<Mode, null>, string> = { "exit-all": "Exit the whole position?", "exit-part": "Exit part of the position?", stop: "Tighten the stop?" };
  return (
    <Section id="mg-h" title={`Manage position: ${p.instrument}`} aside={<Button onClick={onClose}>Close</Button>}>
      <div data-testid="manage-panel" className="grid">
        <Banner tone="info" label="PAPER · SIMULATED">Exits and stop changes here are simulated. Prices come from the configured source and are labelled; with no fresh price nothing is done and nothing is invented.</Banner>
        <dl className="kv stack">
          <dt>Status</dt><dd><PositionStatusBadge status={p.status} /></dd><dt>Side</dt><dd>{p.side}</dd>
          <dt>Open quantity</dt><dd className="num">{formatQty(p.quantity)} <span className="xs muted">of {formatQty(p.initialQuantity)} entered</span></dd>
          <dt>Average entry</dt><dd className="num">{formatPrice(p.avgEntryPrice)}</dd><dt>Stop-loss</dt><dd className="num">{formatPrice(p.stopLoss)} <span className="xs muted">(initial {formatPrice(p.initialStop)})</span></dd>
          <dt>Targets</dt><dd className="num">{p.targets.length ? p.targets.map((t) => formatPrice(t)).join(" · ") : "none"} <span className="xs muted">(not editable here)</span></dd>
          <dt>Realised result</dt><dd><PnlValue value={p.realizedPnl} /> <span className="xs muted">costs {formatPrice(p.realizedCosts)}</span></dd>
          <dt>Unrealised result</dt><dd>{isOpen ? (p.unrealizedPnl !== null && p.mark ? <><PnlValue value={p.unrealizedPnl} /> <span className="xs muted">marked at {formatPrice(p.mark.price)} · {p.mark.source} · {formatIst(p.mark.asOf)}</span></> : <span className="muted">no fresh price: no mark, no unrealised figure</span>) : <span className="muted">closed: everything is realised</span>}</dd>
          <dt>Exit reason</dt><dd>{p.exitReason ? label(p.exitReason) : <span className="muted">none</span>}</dd>
        </dl>
        {done && <p role="status" className="small" data-testid="manage-done"><b>{done}</b></p>}
        {isOpen ? <div className="row"><Button variant="danger" onClick={() => start("exit-all")}>Exit all</Button><Button onClick={() => start("exit-part")}>Exit part</Button><Button onClick={() => start("stop")}>Tighten stop</Button><Button onClick={onEvents}>Show events</Button></div> : <p className="small muted" role="status">This position is closed: it cannot be exited again.</p>}
        <h3 className="small">Orders and fills for this decision</h3>
        <DataTable<PaperOrderT> wide caption="Orders for this position" rows={orders} rowKey={(o) => o.id} columns={[
          { key: "pu", header: "Purpose", render: (o) => label(o.purpose) }, { key: "sd", header: "Side", render: (o) => o.side }, { key: "st", header: "Status", render: (o) => <OrderStatusBadge status={o.status} /> },
          { key: "q", header: "Quantity", align: "right", render: (o) => <QtyValue value={o.quantity} /> }, { key: "fq", header: "Filled", align: "right", render: (o) => <QtyValue value={o.filledQuantity} /> },
          { key: "ap", header: "Avg fill", align: "right", render: (o) => (o.avgFillPrice === null ? <span className="muted">no fill</span> : <PriceValue value={o.avgFillPrice} />) },
          { key: "x", header: "Reason", render: (o) => (o.exitReason ? label(o.exitReason) : <span className="muted">entry</span>) }, { key: "f", header: "Fills", render: (o) => <Button onClick={() => onFills(o.id)} aria-label={`Show fills for ${o.purpose.toLowerCase()} order`}>Show fills</Button> },
        ]} />
      </div>
      <Dialog open={mode !== null} onClose={close} title={mode ? titles[mode] : ""} actions={mode ? <Button variant={mode === "exit-all" ? "danger" : "primary"} disabled={pending || badQty || badStop} aria-busy={pending} onClick={go}>{pending ? "Working…" : mode === "stop" ? "Confirm new stop" : "Confirm exit"}</Button> : undefined}>
        {mode === "exit-all" && <p>This asks the server to exit the full open quantity of {formatQty(p.quantity)} {p.instrument} at the latest price from the configured source (simulated, with exit slippage and fees from the explicit schedule). If there is no fresh price, nothing happens.</p>}
        {mode === "exit-part" && <><p>Enter the quantity to exit. It must be a whole number of lots and at most {formatQty(p.quantity)}. The server validates it.</p><label htmlFor="mg-qty" className="small block mt-3"><b>Quantity to exit</b></label><input id="mg-qty" className="input block w-full mt-1" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} aria-invalid={qty !== "" && badQty} disabled={pending} />{qty !== "" && badQty && <p className="xs" role="alert">Enter a positive number, up to 8 decimals.</p>}</>}
        {mode === "stop" && <><p>A stop can only be moved closer to the price. It is checked against the current price by the mandatory stop-loss rule. Current stop: {formatPrice(p.stopLoss)}.</p><label htmlFor="mg-stop" className="small block mt-3"><b>New stop-loss</b></label><input id="mg-stop" className="input block w-full mt-1" inputMode="decimal" value={stop} onChange={(e) => setStop(e.target.value)} aria-invalid={stop !== "" && badStop} disabled={pending} />{stop !== "" && badStop && <p className="xs" role="alert">Enter a positive number, up to 8 decimals.</p>}</>}
        <p className="xs muted">Paper only. Nothing reaches a broker. Live trading is disabled.</p>
        {err && <Banner tone={err.kind === "failure" ? "warn" : "info"} label={err.kind === "conflict" ? "REFUSED" : err.kind === "validation" ? "INVALID" : "FAILED"}><span role="alert"><b>{err.title}.</b> {err.detail}</span></Banner>}
      </Dialog>
    </Section>
  );
}
