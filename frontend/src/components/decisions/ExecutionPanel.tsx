"use client";
import { useRef, useState } from "react";
import { newIdempotencyKey, refusalCopy } from "@/api/approvalHooks";
import { useExecuteRequest, useExecutionPreview } from "@/api/executionHooks";
import { formatPrice, formatQty } from "@/lib/format";
import { Banner, Button } from "@/ui/primitives";
import { Dialog } from "@/ui/dialog";

const STATUS_COPY: Record<string, string> = {
  FILLED: "Filled (simulated). A paper position was opened from this fill.",
  PARTIALLY_FILLED: "Partly filled (simulated). The rest of the order is still open.",
  ORDER_OPEN: "Order accepted but NOT filled: there was no fresh price from the configured source, so nothing was filled and no price was invented.",
};
/**
 * step 45: an order that is open because the price has not reached its own level (a stop trigger or a limit) is WAITING, which is not the same as having no price. The server's reason tells them apart;
 * an unknown reason falls back to the status line, so nothing here claims more than the server said.
 */
const WAITING_TAIL = "Nothing was filled and no price was invented. It expires with the order or the decision, whichever is first. You can cancel it.";
const WAITING_COPY: Array<[RegExp, string]> = [
  [/^order is (EXPIRED|CANCELLED|REJECTED)$/, "No order is open: this decision's entry order has already ended (it expired, was cancelled or was rejected), and a decision has one entry order only. Nothing was created and nothing was filled."],
  [/beyond the limit/, `Order accepted and waiting (simulated): the trigger was reached, but the price is beyond your limit. It fills only at your limit or better. ${WAITING_TAIL}`],
  [/before the order was placed/, `Order accepted and waiting (simulated): the only price at your trigger was seen before the order was placed, so it does not count. It waits for a newer price. ${WAITING_TAIL}`],
  [/stop trigger/, `Order accepted and waiting (simulated): the price has not reached your trigger. ${WAITING_TAIL}`],
  [/limit/, `Order accepted and waiting (simulated): the price has not reached your limit. ${WAITING_TAIL}`],
];
const doneCopy = (r: { status: string; reason?: string }): string => {
  const waiting = r.status === "ORDER_OPEN" && r.reason !== undefined ? WAITING_COPY.find(([re]) => re.test(r.reason as string)) : undefined;
  return waiting ? waiting[1] : STATUS_COPY[r.status] ?? r.status;
};
/**
 * step 45: what the stop-entry checks mean, in plain words, next to the server's own refusal (which lists the failed checks). Owner decision 2 Dec 2026: a stop entry without a limit is refused
 * (`stop_entry_needs_limit`) until a gap-fill policy is set; the form below cannot send one, so that refusal is only met if the server is asked some other way. The route relays the failed check's
 * name (`stop_entry_within_plan`), so the within-plan hint names a missing limit as well.
 */
const STOP_NEEDS_LIMIT = "A stop entry needs a limit price.";
const stopRefusalHint = (reasons: readonly string[]): string | null =>
  reasons.includes("stop_entry_needs_limit") ? `${STOP_NEEDS_LIMIT} Add a limit between the trigger and the planned entry, with room for slippage, so a gap beyond it does not fill.`
  : reasons.includes("stop_trigger_not_yet_reached") ? "The price is already at or through your trigger, so there is nothing left to wait for. Choose a market or a limit entry, or a trigger the price has not reached yet."
  : reasons.includes("stop_entry_within_plan") ? "The trigger, or its limit, is outside the approved plan, or the limit is missing: the trigger must lie between the stop loss and the planned entry, and the limit between the trigger and the planned entry with room for slippage."
  : null;

/**
 * The explicit PAPER order request for an APPROVED decision. Approving never creates an order; this does, only when asked and only after the server re-checks approval, validity, risk, capital, the market session, the kill switch and
 * the price source. The preview is information (the server repeats every check); the request carries nothing but an idempotency key. Everything here is simulated paper trading, never a broker order.
 */
export function ExecutionPanel({ d }: { d: { id: string; workflowState: string; invalidated?: unknown } }) {
  const eligible = d.workflowState === "APPROVED" && !d.invalidated;
  const pv = useExecutionPreview(d.id, eligible), m = useExecuteRequest(), key = useRef(""), inflight = useRef(false);
  const [open, setOpen] = useState(false), [done, setDone] = useState<string | null>(null), [kind, setKind] = useState<"MARKET" | "LIMIT" | "STOP">("MARKET"), [limit, setLimit] = useState(""), [stop, setStop] = useState(""), [stopLimit, setStopLimit] = useState("");
  const PRICE = /^\d{1,12}(\.\d{1,8})?$/;
  // step 45: a stop entry needs its trigger AND (owner decision 2 Dec 2026) its limit: a stop without a limit is refused by the server until a gap-fill policy is set, so the form cannot send one
  const stopLimitMissing = stopLimit.trim() === "";
  const stopWellFormed = PRICE.test(stop.trim()) && Number(stop.trim()) > 0 && !stopLimitMissing && PRICE.test(stopLimit.trim()) && Number(stopLimit.trim()) > 0;
  // a limit on the wrong side of its trigger can never be valid (buy: at or above the trigger; sell: at or below it). Checked here only when the side is known; the server checks everything again.
  const side = pv.data?.side, stopLimitSideOk = kind !== "STOP" || !stopWellFormed || (side !== "BUY" && side !== "SELL") || (side === "BUY" ? Number(stopLimit.trim()) >= Number(stop.trim()) : Number(stopLimit.trim()) <= Number(stop.trim()));
  const limitOk = kind === "MARKET" || (kind === "LIMIT" ? PRICE.test(limit.trim()) : stopWellFormed && stopLimitSideOk);
  if (!eligible) return null;
  const p = pv.data, err = m.isError ? refusalCopy(m.error) : null, requested = p?.requestState != null, stopHint = kind === "STOP" && m.error ? stopRefusalHint(m.error.reasons) : null;
  const start = () => { key.current = newIdempotencyKey(); m.reset(); setDone(null); setOpen(true); };
  const go = () => {
    if (m.isPending || inflight.current || !limitOk) return; inflight.current = true;
    m.mutate({ id: d.id, idempotencyKey: key.current, ...(kind === "LIMIT" ? { limitPrice: limit.trim() } : kind === "STOP" ? { stopPrice: stop.trim(), limitPrice: stopLimit.trim() } : {}) }, { onSettled: () => { inflight.current = false; }, onSuccess: (r) => { setDone(doneCopy(r)); setOpen(false); } });
  };
  return (
    <div className="grid" data-testid="execution-panel">
      <Banner tone="info" label="PAPER · SIMULATED">Requesting a paper order creates a simulated order and, only if a fresh price is available, a simulated fill. It is never sent to a broker.</Banner>
      {pv.isLoading && <p className="small muted" role="status">Loading the order preview…</p>}
      {p && (
        <dl className="kv stack" data-testid="execution-preview">
          <dt>Instrument</dt><dd><b>{p.instrument}</b> <span className="xs muted">{p.exchange}</span></dd>
          <dt>Side</dt><dd>{p.side}</dd>
          <dt>Quantity</dt><dd className="num">{p.quantity ? formatQty(p.quantity) : "none permitted"}{p.lots !== null ? <span className="xs muted"> ({p.lots} lots)</span> : null}</dd>
          <dt>Order type</dt><dd>{p.orderType} (simulated)</dd>
          <dt>Price assumption</dt><dd>{p.priceSource ? <>latest price from <b>{p.priceSource.name}</b> <span className="badge b-neutral">{p.priceSource.dataSource}</span>, at most {p.maxPriceAgeSeconds}s old, plus {p.slippageBps} bps entry slippage</> : <span className="muted">no price source configured: the order would stay open, unfilled</span>}</dd>
          <dt>Maximum loss at stop</dt><dd className="num">{p.maxLossAtStop ? formatPrice(p.maxLossAtStop) : "none"}</dd>
          <dt>Paper execution</dt><dd>{p.executionEnabled ? "enabled on the server" : <b>switched off on the server</b>}</dd>
          <dt>Request state</dt><dd>{p.requestState ?? <span className="muted">no order requested yet</span>}</dd>
        </dl>
      )}
      {pv.isError && <p className="small muted" role="status">The order preview could not be loaded. You can still request the order; the server re-checks everything.</p>}
      {done && <p role="status" className="small" data-testid="execution-done"><b>{done}</b></p>}
      {err && !open && <Banner label="REFUSED"><span role="alert"><b>{err.title}.</b> {err.detail}</span></Banner>}
      <div className="row"><Button variant="primary" onClick={start} >{requested ? "Request again (same order)" : "Request paper order"}</Button></div>
      <Dialog open={open} onClose={() => { if (!m.isPending) setOpen(false); }} title="Request this paper order?" actions={<Button variant="primary" disabled={m.isPending || !limitOk} aria-busy={m.isPending} onClick={go}>{m.isPending ? "Working…" : "Confirm paper order"}</Button>}>
        <fieldset className="stack" data-testid="order-kind"><legend className="small">Entry</legend>
          <label className="small"><input type="radio" name="order-kind" checked={kind === "MARKET"} onChange={() => setKind("MARKET")} /> Market: fill at the next fresh price (plus slippage)</label>
          <label className="small"><input type="radio" name="order-kind" checked={kind === "LIMIT"} onChange={() => setKind("LIMIT")} /> Limit: fill only at this price or better</label>
          {kind === "LIMIT" && <><label className="small" htmlFor={`limit-${d.id}`}>Limit price</label><input id={`limit-${d.id}`} className="input num" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} aria-describedby={`limit-help-${d.id}`} />
            <p id={`limit-help-${d.id}`} className="xs muted m-0">It must keep the trade within the approved plan: between the stop and the planned entry, so the loss at the stop can never exceed what you approved. It waits until a fresh price reaches it, and expires with the order or the decision, whichever is first. You can cancel it.</p></>}
          <label className="small"><input type="radio" name="order-kind" checked={kind === "STOP"} onChange={() => setKind("STOP")} /> Stop: enter only once the price trades through a trigger, at your limit or better</label>
          {kind === "STOP" && <><label className="small" htmlFor={`stop-${d.id}`}>Trigger price</label><input id={`stop-${d.id}`} className="input num" inputMode="decimal" value={stop} onChange={(e) => setStop(e.target.value)} aria-describedby={`stop-help-${d.id}`} />
            <label className="small" htmlFor={`stop-limit-${d.id}`}>Limit after the trigger</label><input id={`stop-limit-${d.id}`} className="input num" inputMode="decimal" value={stopLimit} onChange={(e) => setStopLimit(e.target.value)} aria-describedby={stopLimitMissing ? `stop-limit-need-${d.id} stop-help-${d.id}` : `stop-help-${d.id}`} aria-required="true" />
            {stopLimitMissing && <p id={`stop-limit-need-${d.id}`} className="xs m-0" data-testid="stop-limit-needed">{STOP_NEEDS_LIMIT}</p>}
            <p id={`stop-help-${d.id}`} className="xs muted m-0">Nothing fills until a fresh price is at or through the trigger: at or above it for a buy, at or below it for a sell. It then fills at the price actually seen, plus slippage, never at the trigger itself, and only at your limit or better, so a gap beyond the limit does not fill. The trigger must lie between the stop loss and the planned entry; the limit must lie between the trigger and the planned entry and leave room for slippage. It is refused if the price is already at or through the trigger when you ask. It expires with the order or the decision, whichever is first. You can cancel it.</p>
            {!stopLimitSideOk && <p role="alert" className="xs m-0">{side === "BUY" ? "For a buy, the limit must be at or above the trigger." : "For a sell, the limit must be at or below the trigger."}</p>}</>}
        </fieldset>
        <p>This asks the server to place ONE simulated order for the approved size. The server re-checks approval, validity, risk limits, available capital, the market session and the price source first. If any check fails nothing is created.</p>
        <p className="xs muted">Paper only. Simulated fills use the price source named in the preview. Live trading is disabled.</p>
        {err && <Banner tone={err.tone === "failure" ? "warn" : "info"} label={err.tone === "conflict" ? "REFUSED" : "FAILED"}><span role="alert"><b>{err.title}.</b> {err.detail}{stopHint ? ` ${stopHint}` : ""}</span></Banner>}
      </Dialog>
    </div>
  );
}
