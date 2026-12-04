"use client";
/**
 * One paper position and what a trader may do with it: exit all, exit part, tighten the stop. The SAME mutations, bodies, validation and confirmations as the classic
 * ManagePositionPanel (src/components/control/ManagePositionPanel.tsx): a fresh idempotency key per attempt (reused on a retry of the same attempt), a quantity or stop sent as an exact
 * decimal STRING, one request per click, and the server's refusal shown in the dialog in plain words. Paper only: nothing reaches a broker.
 */
import { useRef, useState } from "react";
import { newIdempotencyKey } from "@/api/approvalHooks";
import { tradeError, useExitPosition, useMoveStop } from "@/api/tradeHooks";
import type { PaperOrderT, PaperPositionT } from "@/api/controlTypes";
import { formatIst, formatPrice, formatQty } from "@/lib/format";
import { label } from "@/components/desk/parts";
import { Button, Callout, DataTable, KeyValue, Panel } from "@/ds/components";
import { ActionDialog, OrderStatus, Pnl, PositionStatus, Price, Qty } from "./parts";

type Mode = "exit-all" | "exit-part" | "stop" | null;
const DEC = /^\d{1,12}(\.\d{1,8})?$/;
const TITLES: Record<Exclude<Mode, null>, string> = { "exit-all": "Exit the whole position?", "exit-part": "Exit part of the position?", stop: "Tighten the stop?" };

export function ManagePosition({ p, orders, onFills, onEvents, onClose }: { p: PaperPositionT; orders: PaperOrderT[]; onFills: (orderId: string) => void; onEvents: () => void; onClose: () => void }) {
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
  return (
    <Panel title={`Manage position: ${p.instrument}`} meta="Paper · simulated" actions={<Button size="sm" onClick={onClose}>Close</Button>}>
      <div className="ds-grid" data-testid="manage-panel">
        <Callout tone="info"><span><strong>Paper · simulated.</strong> Exits and stop changes here are simulated. Prices come from the configured source and are labelled; with no fresh price nothing is done and nothing is invented.</span></Callout>
        <KeyValue rows={[
          ["Status", <PositionStatus key="s" s={p.status} />], ["Side", p.side],
          ["Open quantity", <span key="q"><Qty v={p.quantity} /> <span className="ds-xsmall ds-muted">of {formatQty(p.initialQuantity)} entered</span></span>],
          ["Average entry", <Price key="e" v={p.avgEntryPrice} />],
          ["Stop-loss", <span key="sl"><Price v={p.stopLoss} /> <span className="ds-xsmall ds-muted">(initial {formatPrice(p.initialStop)})</span></span>],
          ["Targets", <span key="t" className="ds-num">{p.targets.length ? p.targets.map((t) => formatPrice(t)).join(" · ") : "none"} <span className="ds-xsmall ds-muted">(not editable here)</span></span>],
          ["Realised result", <span key="r"><Pnl v={p.realizedPnl} /> <span className="ds-xsmall ds-muted">costs {formatPrice(p.realizedCosts)}</span></span>],
          ["Unrealised result", isOpen ? (p.unrealizedPnl !== null && p.mark ? <span key="u"><Pnl v={p.unrealizedPnl} /> <span className="ds-xsmall ds-muted">marked at {formatPrice(p.mark.price)} · {p.mark.source} · {formatIst(p.mark.asOf)}</span></span> : <span key="u" className="ds-muted">no fresh price: no mark, no unrealised figure</span>) : <span key="u" className="ds-muted">closed: everything is realised</span>],
          ["Exit reason", p.exitReason ? label(p.exitReason) : <span key="x" className="ds-muted">none</span>],
        ]} />
        {done && <p role="status" className="ds-small" data-testid="manage-done"><strong>{done}</strong></p>}
        {isOpen
          ? <div className="ds-toolbar" role="group" aria-label="Position actions"><Button variant="danger" onClick={() => start("exit-all")}>Exit all</Button><Button onClick={() => start("exit-part")}>Exit part</Button><Button onClick={() => start("stop")}>Tighten stop</Button><Button onClick={onEvents}>Show events</Button></div>
          : <p className="ds-small ds-muted" role="status">This position is closed: it cannot be exited again.</p>}
        <DataTable<PaperOrderT> caption="Orders for this position" rows={orders} rowKey={(o) => o.id} empty={<p className="ds-small ds-muted">No order of this decision is in the loaded rows.</p>} columns={[
          { key: "pu", header: "Purpose", render: (o) => label(o.purpose) }, { key: "sd", header: "Side", render: (o) => o.side }, { key: "st", header: "Status", render: (o) => <OrderStatus s={o.status} /> },
          { key: "q", header: "Quantity", num: true, render: (o) => <Qty v={o.quantity} /> }, { key: "fq", header: "Filled", num: true, render: (o) => <Qty v={o.filledQuantity} /> },
          { key: "ap", header: "Avg fill", num: true, render: (o) => (o.avgFillPrice === null ? <span className="ds-muted">no fill</span> : <Price v={o.avgFillPrice} />) },
          { key: "x", header: "Reason", render: (o) => (o.exitReason ? label(o.exitReason) : <span className="ds-muted">entry</span>) },
          { key: "f", header: "Fills", render: (o) => <Button size="sm" onClick={() => onFills(o.id)} aria-label={`Show fills for ${o.purpose.toLowerCase()} order`}>Show fills</Button> },
        ]} />
      </div>
      <ActionDialog open={mode !== null} title={mode ? TITLES[mode] : ""} onClose={close} busy={pending}
        actions={mode ? <Button variant={mode === "exit-all" ? "danger" : "primary"} disabled={pending || badQty || badStop} aria-busy={pending} onClick={go}>{pending ? "Working…" : mode === "stop" ? "Confirm new stop" : "Confirm exit"}</Button> : null}>
        {mode === "exit-all" && <p className="ds-small">This asks the server to exit the full open quantity of {formatQty(p.quantity)} {p.instrument} at the latest price from the configured source (simulated, with exit slippage and fees from the explicit schedule). If there is no fresh price, nothing happens.</p>}
        {mode === "exit-part" && <>
          <p className="ds-small">Enter the quantity to exit. It must be a whole number of lots and at most {formatQty(p.quantity)}. The server validates it.</p>
          <div className="ds-field"><label className="ds-label" htmlFor="mg-qty">Quantity to exit</label><input id="mg-qty" className="ds-input" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} aria-invalid={qty !== "" && badQty} disabled={pending} />
            {qty !== "" && badQty && <span className="ds-error-text" role="alert">Enter a positive number, up to 8 decimals.</span>}</div>
        </>}
        {mode === "stop" && <>
          <p className="ds-small">A stop can only be moved closer to the price. It is checked against the current price by the mandatory stop-loss rule. Current stop: {formatPrice(p.stopLoss)}.</p>
          <div className="ds-field"><label className="ds-label" htmlFor="mg-stop">New stop-loss</label><input id="mg-stop" className="ds-input" inputMode="decimal" value={stop} onChange={(e) => setStop(e.target.value)} aria-invalid={stop !== "" && badStop} disabled={pending} />
            {stop !== "" && badStop && <span className="ds-error-text" role="alert">Enter a positive number, up to 8 decimals.</span>}</div>
        </>}
        <p className="ds-xsmall ds-muted">Paper only. Nothing reaches a broker. Live trading is disabled.</p>
        {err && <Callout tone={err.kind === "failure" ? "bad" : "warn"}><span role="alert"><strong>{err.kind === "conflict" ? "Refused" : err.kind === "validation" ? "Invalid" : "Failed"}: {err.title}.</strong> {err.detail}</span></Callout>}
      </ActionDialog>
    </Panel>
  );
}
