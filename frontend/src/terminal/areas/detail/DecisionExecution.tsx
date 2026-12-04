"use client";
/**
 * The explicit PAPER order request for an APPROVED decision (terminal). The SAME write as the classic src/components/decisions/ExecutionPanel.tsx, in everything it sends:
 *  - the hook `useExecuteRequest` (POST /api/session/decisions/:id/execute); the preview through `useExecutionPreview` (information only: the server repeats every check);
 *  - one idempotency key minted with `newIdempotencyKey` when the dialog opens and REUSED on every retry of that attempt; an in-flight guard so a double click sends one request;
 *  - a market entry sends only the key; a limit entry adds `limitPrice`; a stop entry adds `stopPrice` AND `limitPrice` (owner decision 2 Dec 2026: no stop without a limit);
 *  - the classic validation, unchanged: the same PRICE pattern, a trigger and a limit above zero, and a stop limit on the right side of its trigger when the side is known;
 *  - the classic wording for every result, refusal and hint (`doneCopy`, `stopRefusalHint`, `refusalCopy`).
 * Everything here is simulated paper trading. Nothing is sent to a broker.
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { newIdempotencyKey, refusalCopy } from "@/api/approvalHooks";
import { useExecuteRequest, useExecutionPreview } from "@/api/executionHooks";
import { formatPrice, formatQty } from "@/lib/format";
import { Badge, Button, Callout, KeyValue, Loading } from "@/ds/components";

const STATUS_COPY: Record<string, string> = {
  FILLED: "Filled (simulated). A paper position was opened from this fill.",
  PARTIALLY_FILLED: "Partly filled (simulated). The rest of the order is still open.",
  ORDER_OPEN: "Order accepted but NOT filled: there was no fresh price from the configured source, so nothing was filled and no price was invented.",
};
const WAITING_TAIL = "Nothing was filled and no price was invented. It expires with the order or the decision, whichever is first. You can cancel it.";
const WAITING_COPY: Array<[RegExp, string]> = [
  [/^order is (EXPIRED|CANCELLED|REJECTED)$/, "No order is open: this decision's entry order has already ended (it expired, was cancelled or was rejected), and a decision has one entry order only. Nothing was created and nothing was filled."],
  [/beyond the limit/, `Order accepted and waiting (simulated): the trigger was reached, but the price is beyond your limit. It fills only at your limit or better. ${WAITING_TAIL}`],
  [/before the order was placed/, `Order accepted and waiting (simulated): the only price at your trigger was seen before the order was placed, so it does not count. It waits for a newer price. ${WAITING_TAIL}`],
  [/stop trigger/, `Order accepted and waiting (simulated): the price has not reached your trigger. ${WAITING_TAIL}`],
  [/limit/, `Order accepted and waiting (simulated): the price has not reached your limit. ${WAITING_TAIL}`],
];
/** The classic result wording: a waiting order (its own level not reached) is told apart from a missing price only by the server's reason; an unknown reason falls back to the status line. */
export const doneCopy = (r: { status: string; reason?: string }): string => {
  const waiting = r.status === "ORDER_OPEN" && r.reason !== undefined ? WAITING_COPY.find(([re]) => re.test(r.reason as string)) : undefined;
  return waiting ? waiting[1] : STATUS_COPY[r.status] ?? r.status;
};
const STOP_NEEDS_LIMIT = "A stop entry needs a limit price.";
const stopRefusalHint = (reasons: readonly string[]): string | null =>
  reasons.includes("stop_entry_needs_limit") ? `${STOP_NEEDS_LIMIT} Add a limit between the trigger and the planned entry, with room for slippage, so a gap beyond it does not fill.`
  : reasons.includes("stop_trigger_not_yet_reached") ? "The price is already at or through your trigger, so there is nothing left to wait for. Choose a market or a limit entry, or a trigger the price has not reached yet."
  : reasons.includes("stop_entry_within_plan") ? "The trigger, or its limit, is outside the approved plan, or the limit is missing: the trigger must lie between the stop loss and the planned entry, and the limit between the trigger and the planned entry with room for slippage."
  : null;
const PRICE = /^\d{1,12}(\.\d{1,8})?$/;

export function DecisionExecution({ d }: { d: { id: string; workflowState: string; invalidated?: unknown } }) {
  const eligible = d.workflowState === "APPROVED" && !d.invalidated;
  const pv = useExecutionPreview(d.id, eligible), m = useExecuteRequest(), key = useRef(""), inflight = useRef(false), uid = useId(), boxRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false), [done, setDone] = useState<string | null>(null), [kind, setKind] = useState<"MARKET" | "LIMIT" | "STOP">("MARKET"), [limit, setLimit] = useState(""), [stop, setStop] = useState(""), [stopLimit, setStopLimit] = useState("");
  // Classic validation, unchanged (display-side only; the server checks everything again).
  const stopLimitMissing = stopLimit.trim() === "";
  const stopWellFormed = PRICE.test(stop.trim()) && Number(stop.trim()) > 0 && !stopLimitMissing && PRICE.test(stopLimit.trim()) && Number(stopLimit.trim()) > 0;
  const side = pv.data?.side, stopLimitSideOk = kind !== "STOP" || !stopWellFormed || (side !== "BUY" && side !== "SELL") || (side === "BUY" ? Number(stopLimit.trim()) >= Number(stop.trim()) : Number(stopLimit.trim()) <= Number(stop.trim()));
  const limitOk = kind === "MARKET" || (kind === "LIMIT" ? PRICE.test(limit.trim()) : stopWellFormed && stopLimitSideOk);
  const close = useCallback(() => { if (!m.isPending) setOpen(false); }, [m.isPending]);
  useEffect(() => { if (!open) return; boxRef.current?.focus(); const h = (e: KeyboardEvent) => { if (e.key === "Escape") close(); }; window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, [open, close]);
  if (!eligible) return null;
  const p = pv.data, err = m.isError ? refusalCopy(m.error) : null, requested = p?.requestState != null, stopHint = kind === "STOP" && m.error ? stopRefusalHint(m.error.reasons) : null;
  const start = () => { key.current = newIdempotencyKey(); m.reset(); setDone(null); setOpen(true); };
  const go = () => {
    if (m.isPending || inflight.current || !limitOk) return; inflight.current = true;
    m.mutate({ id: d.id, idempotencyKey: key.current, ...(kind === "LIMIT" ? { limitPrice: limit.trim() } : kind === "STOP" ? { stopPrice: stop.trim(), limitPrice: stopLimit.trim() } : {}) }, { onSettled: () => { inflight.current = false; }, onSuccess: (r) => { setDone(doneCopy(r)); setOpen(false); } });
  };
  const radio = (k: "MARKET" | "LIMIT" | "STOP", text: string) => <label className="dt-radio"><input type="radio" name={`${uid}-kind`} checked={kind === k} onChange={() => setKind(k)} /> {text}</label>;
  return (
    <div className="dt-stack" data-testid="execution-panel">
      <Callout><strong>Paper · simulated.</strong> Requesting a paper order creates a simulated order and, only if a fresh price is available, a simulated fill. It is never sent to a broker.</Callout>
      {pv.isLoading && <Loading rows={2} label="Loading the order preview…" />}
      {p && (
        <div data-testid="execution-preview">
          <KeyValue rows={[
            ["Instrument", <><strong>{p.instrument}</strong> <span className="ds-xsmall ds-muted">{p.exchange}</span></>],
            ["Side", p.side],
            ["Quantity", <span key="q" className="ds-num">{p.quantity ? formatQty(p.quantity) : "none permitted"}{p.lots !== null ? <span className="ds-xsmall ds-muted"> ({p.lots} lots)</span> : null}</span>],
            ["Order type", `${p.orderType} (simulated)`],
            ["Price assumption", p.priceSource ? <>latest price from <strong>{p.priceSource.name}</strong> <Badge tone={p.priceSource.dataSource === "FIXTURE" ? "warn" : "off"}>{p.priceSource.dataSource}</Badge>, at most {p.maxPriceAgeSeconds}s old, plus {p.slippageBps} bps entry slippage</> : <span className="ds-muted">no price source configured: the order would stay open, unfilled</span>],
            ["Maximum loss at stop", <span key="l" className="ds-num">{p.maxLossAtStop ? formatPrice(p.maxLossAtStop) : "none"}</span>],
            ["Paper execution", p.executionEnabled ? "enabled on the server" : <strong>switched off on the server</strong>],
            ["Request state", p.requestState ?? <span className="ds-muted">no order requested yet</span>],
          ]} />
        </div>
      )}
      {pv.isError && <p className="ds-small ds-muted" role="status">The order preview could not be loaded. You can still request the order; the server re-checks everything.</p>}
      {done && <p role="status" className="ds-small ds-strong" data-testid="execution-done">{done}</p>}
      {err && !open && <Callout tone="bad"><span role="alert"><strong>{err.title}.</strong> {err.detail}</span></Callout>}
      <div className="ds-toolbar"><Button variant="primary" onClick={start}>{requested ? "Request again (same order)" : "Request paper order"}</Button></div>
      {open && (
        <>
          <div className="ds-scrim" onClick={close} aria-hidden />
          <div className="ds-dialog" role="dialog" aria-modal="true" aria-labelledby={`${uid}-t`} tabIndex={-1} ref={boxRef}>
            <div className="ds-dialog-body">
              <h2 className="ds-dialog-title" id={`${uid}-t`}>Request this paper order?</h2>
              <fieldset className="dt-fieldset" data-testid="order-kind"><legend className="ds-label">Entry</legend>
                {radio("MARKET", "Market: fill at the next fresh price (plus slippage)")}
                {radio("LIMIT", "Limit: fill only at this price or better")}
                {kind === "LIMIT" && <div className="ds-field"><label className="ds-label" htmlFor={`limit-${d.id}`}>Limit price</label><input id={`limit-${d.id}`} className="ds-input ds-num" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} aria-describedby={`limit-help-${d.id}`} />
                  <span id={`limit-help-${d.id}`} className="ds-hint">It must keep the trade within the approved plan: between the stop and the planned entry, so the loss at the stop can never exceed what you approved. It waits until a fresh price reaches it, and expires with the order or the decision, whichever is first. You can cancel it.</span></div>}
                {radio("STOP", "Stop: enter only once the price trades through a trigger, at your limit or better")}
                {kind === "STOP" && <>
                  <div className="ds-field"><label className="ds-label" htmlFor={`stop-${d.id}`}>Trigger price</label><input id={`stop-${d.id}`} className="ds-input ds-num" inputMode="decimal" value={stop} onChange={(e) => setStop(e.target.value)} aria-describedby={`stop-help-${d.id}`} /></div>
                  <div className="ds-field"><label className="ds-label" htmlFor={`stop-limit-${d.id}`}>Limit after the trigger</label><input id={`stop-limit-${d.id}`} className="ds-input ds-num" inputMode="decimal" value={stopLimit} onChange={(e) => setStopLimit(e.target.value)} aria-describedby={stopLimitMissing ? `stop-limit-need-${d.id} stop-help-${d.id}` : `stop-help-${d.id}`} aria-required="true" />
                    {stopLimitMissing && <span id={`stop-limit-need-${d.id}`} className="ds-small" data-testid="stop-limit-needed">{STOP_NEEDS_LIMIT}</span>}</div>
                  <p id={`stop-help-${d.id}`} className="ds-xsmall ds-muted">Nothing fills until a fresh price is at or through the trigger: at or above it for a buy, at or below it for a sell. It then fills at the price actually seen, plus slippage, never at the trigger itself, and only at your limit or better, so a gap beyond the limit does not fill. The trigger must lie between the stop loss and the planned entry; the limit must lie between the trigger and the planned entry and leave room for slippage. It is refused if the price is already at or through the trigger when you ask. It expires with the order or the decision, whichever is first. You can cancel it.</p>
                  {!stopLimitSideOk && <p role="alert" className="ds-error-text">{side === "BUY" ? "For a buy, the limit must be at or above the trigger." : "For a sell, the limit must be at or below the trigger."}</p>}
                </>}
              </fieldset>
              <p>This asks the server to place ONE simulated order for the approved size. The server re-checks approval, validity, risk limits, available capital, the market session and the price source first. If any check fails nothing is created.</p>
              <p className="ds-xsmall ds-muted">Paper only. Simulated fills use the price source named in the preview. Live trading is disabled.</p>
              {err && <Callout tone={err.tone === "failure" ? "bad" : "warn"}><span role="alert"><strong>{err.title}.</strong> {err.detail}{stopHint ? ` ${stopHint}` : ""}</span></Callout>}
              <div className="ds-toolbar ds-toolbar-end">
                <Button onClick={close} disabled={m.isPending}>Close</Button>
                <Button variant="primary" disabled={m.isPending || !limitOk} aria-busy={m.isPending} onClick={go}>{m.isPending ? "Working…" : "Confirm paper order"}</Button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
