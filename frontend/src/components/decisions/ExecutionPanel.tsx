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
 * The explicit PAPER order request for an APPROVED decision. Approving never creates an order; this does, only when asked and only after the server re-checks approval, validity, risk, capital, the market session, the kill switch and
 * the price source. The preview is information (the server repeats every check); the request carries nothing but an idempotency key. Everything here is simulated paper trading, never a broker order.
 */
export function ExecutionPanel({ d }: { d: { id: string; workflowState: string; invalidated?: unknown } }) {
  const eligible = d.workflowState === "APPROVED" && !d.invalidated;
  const pv = useExecutionPreview(d.id, eligible), m = useExecuteRequest(), key = useRef(""), inflight = useRef(false);
  const [open, setOpen] = useState(false), [done, setDone] = useState<string | null>(null), [kind, setKind] = useState<"MARKET" | "LIMIT">("MARKET"), [limit, setLimit] = useState("");
  const limitOk = kind === "MARKET" || /^\d{1,12}(\.\d{1,8})?$/.test(limit.trim());
  if (!eligible) return null;
  const p = pv.data, err = m.isError ? refusalCopy(m.error) : null, requested = p?.requestState != null;
  const start = () => { key.current = newIdempotencyKey(); m.reset(); setDone(null); setOpen(true); };
  const go = () => {
    if (m.isPending || inflight.current || !limitOk) return; inflight.current = true;
    m.mutate({ id: d.id, idempotencyKey: key.current, ...(kind === "LIMIT" ? { limitPrice: limit.trim() } : {}) }, { onSettled: () => { inflight.current = false; }, onSuccess: (r) => { setDone(STATUS_COPY[r.status] ?? r.status); setOpen(false); } });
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
        </fieldset>
        <p>This asks the server to place ONE simulated order for the approved size. The server re-checks approval, validity, risk limits, available capital, the market session and the price source first. If any check fails nothing is created.</p>
        <p className="xs muted">Paper only. Simulated fills use the price source named in the preview. Live trading is disabled.</p>
        {err && <Banner tone={err.tone === "failure" ? "warn" : "info"} label={err.tone === "conflict" ? "REFUSED" : "FAILED"}><span role="alert"><b>{err.title}.</b> {err.detail}</span></Banner>}
      </Dialog>
    </div>
  );
}
