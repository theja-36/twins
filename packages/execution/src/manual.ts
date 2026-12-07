import { advanceOrderStatus, addMonitoringEvent, addPositionEvent, createPaperOrder, getDecision, getExecutionRequest, ExitCapacityError, getPaperOrder, getPaperOrderByKey, getPaperPosition, listPaperOrders, moveStopLoss, type PaperOrderRow, type PaperPositionRow } from "@twins/database";
import { dec, mul, str, ZERO, type FeeSchedule } from "@twins/planning";
import { validateStopLoss } from "@twins/stop-loss";
import { fillOrder, injectedTime, syncPosition, type ExecutionDeps } from "./execute";
import type { PositionRules } from "./position";
import { freshPrice, priceQueryFor } from "./prices";

/**
 * Trader-initiated paper trade management (Stage 09.9), composed ONLY from the engine's own primitives: the same order creation, lifecycle steps, fill, position derivation and stop move the monitor cycle uses. Nothing here computes a fill,
 * a price or an accounting figure itself. Every request is owner-scoped (the store runs under row-level security with the bound identity), validated here and again by the database guards, and refuses rather than guesses when data is missing.
 * Never a broker: every order is simulated and every price is from the explicitly configured source.
 */
export type ManualResult<T> = { ok: true; value: T } | { ok: false; code: "NOT_FOUND" | "VALIDATION" | "CONFLICT" | "NO_PRICE" | "REFUSED"; reasons: string[] };
const refuse = <T>(code: Exclude<ManualResult<T> extends infer R ? R extends { ok: false; code: infer C } ? C : never : never, never>, ...reasons: string[]): ManualResult<T> => ({ ok: false, code, reasons });
const rulesOf = (p: PaperPositionRow): PositionRules => p.rules as unknown as PositionRules;
const now = (d: ExecutionDeps): Date => (d.eval.now ?? (() => new Date()))();
export const MANUAL_EXIT = "MANUAL_EXIT";

/** Full (`quantity` null) or partial exit of an OPEN position. The quantity must be a positive whole number of lots not above the open quantity. The idempotency key identifies the order (a retry returns it); only one exit order per position may be pending, and a race resolves to one winner. */
export interface ExitResult { positionId: string; orderId: string; status: "FILLED" | "PARTIALLY_FILLED" | "ORDER_OPEN"; quantity: string; filledQuantity: string; duplicate: boolean; positionStatus: "OPEN" | "CLOSED"; remainingQuantity: string; price: { value: string; source: string } | null }

export async function requestPositionExit(d: ExecutionDeps, o: { userId: string; positionId: string; quantity: string | null; idempotencyKey: string }): Promise<ManualResult<ExitResult>> {
  const db = d.eval.db, pos = await getPaperPosition(db, o.userId, o.positionId);
  if (!pos) return refuse("NOT_FOUND", "position_not_found");
  const orderKey = `manual-exit:${pos.id}:${o.idempotencyKey}`, prior = await getPaperOrderByKey(db, o.userId, orderKey);
  const rules = rulesOf(pos), fees = rules.fees as FeeSchedule | null, lot = dec(rules.lotSize);
  if (prior) { // a retry of a request that already created its order: answer with the stored order, never a second one
    if (o.quantity !== null && (() => { try { return dec(o.quantity) !== dec(prior.quantity); } catch { return true; } })()) return refuse("CONFLICT", "this_idempotency_key_was_used_for_a_different_quantity");
    const dec0 = await getDecision(db, o.userId, pos.decisionId);
    const res = dec0 && fees && (prior.status === "ACCEPTED" || prior.status === "PARTIALLY_FILLED") ? await fillOrder(d, { userId: o.userId, orderId: prior.id, fees, lotSize: rules.lotSize, decision: dec0, rules }) : null;
    const fin = (await getPaperOrder(db, o.userId, prior.id)) as PaperOrderRow, after = await getPaperPosition(db, o.userId, pos.id);
    return { ok: true, value: { positionId: pos.id, orderId: prior.id, status: (res?.status ?? (fin.status === "FILLED" ? "FILLED" : fin.status === "PARTIALLY_FILLED" ? "PARTIALLY_FILLED" : "ORDER_OPEN")), quantity: prior.quantity, filledQuantity: fin.filledQuantity, duplicate: true, positionStatus: after?.status ?? pos.status, remainingQuantity: after ? after.quantity : pos.quantity, price: null } };
  }
  if (pos.status !== "OPEN") return refuse("CONFLICT", "position_closed");
  const open = dec(pos.quantity);
  let qty: ReturnType<typeof dec>;
  if (o.quantity === null) qty = open;
  else { try { qty = dec(o.quantity); } catch { return refuse("VALIDATION", "quantity_not_a_decimal"); } }
  if (qty <= ZERO) return refuse("VALIDATION", "quantity_not_positive");
  if (qty > open) return refuse("VALIDATION", "quantity_exceeds_open_quantity");
  if (lot > ZERO && qty !== open && qty % lot !== ZERO) return refuse("VALIDATION", "quantity_not_whole_lots");
  if (!fees) return refuse("REFUSED", "position_has_no_fee_schedule");
  const dec1 = await getDecision(db, o.userId, pos.decisionId), rq = await getExecutionRequest(db, o.userId, pos.decisionId, "PAPER");
  if (!dec1 || !rq) return refuse("REFUSED", "execution_request_missing");
  const pendingExit = async (): Promise<PaperOrderRow[]> => (await listPaperOrders(db, o.userId, { decisionId: pos.decisionId, statuses: ["PROPOSED", "SUBMITTED", "ACCEPTED", "PARTIALLY_FILLED"], limit: 100 })).filter((x) => x.purpose === "EXIT" && x.positionId === pos.id);
  if ((await pendingExit()).length > 0) return refuse("CONFLICT", "another_exit_order_is_pending");
  const px = await freshPrice(d.prices, priceQueryFor(pos.exchange, pos.instrument, rulesOf(pos)), now(d), d.config.maxPriceAgeSeconds);
  if (!px.ok) return { ok: false, code: "NO_PRICE", reasons: [`no usable price: ${px.reason}`] }; // no price, no order: nothing dangling and nothing invented
  let made: { order: PaperOrderRow; created: boolean };
  try { made = await createPaperOrder(db, o.userId, { createdAt: injectedTime(d), accountId: pos.accountId, decisionId: pos.decisionId, executionRequestId: rq.id, positionId: pos.id, purpose: "EXIT", exitReason: MANUAL_EXIT, instrument: pos.instrument, exchange: pos.exchange, side: pos.side === "BUY" ? "SELL" : "BUY", orderType: "MARKET", quantity: str(qty, 8), limitPrice: null, intendedPrice: str(dec(px.price), 8) /* OL-07: a manual exit names no level: the observed price it was raised on, so only the fill's slippage is the exit effect */, idempotencyKey: orderKey, exclusiveExit: true }); }
  catch (e) { if (e instanceof ExitCapacityError || (e as Error)?.name === "ExitCapacityError") return refuse("CONFLICT", "another_exit_order_is_pending"); throw e; }
  const { order, created } = made;
  if (order.status === "PROPOSED") await advanceOrderStatus(db, o.userId, order.id, "PROPOSED", "SUBMITTED", "manual exit submitted (simulated)");
  if ((await getPaperOrder(db, o.userId, order.id))?.status === "SUBMITTED") await advanceOrderStatus(db, o.userId, order.id, "SUBMITTED", "ACCEPTED", "manual exit acknowledged (simulated)");
  const res = await fillOrder(d, { userId: o.userId, orderId: order.id, fees, lotSize: rules.lotSize, decision: dec1, rules });
  await addMonitoringEvent(db, o.userId, { accountId: pos.accountId, decisionId: pos.decisionId, kind: "PARTIAL_EXIT", payload: { reason: MANUAL_EXIT, quantity: str(qty, 8), orderStatus: res.status, clientKey: o.idempotencyKey.slice(0, 64) } });
  const after = res.status === "FILLED" ? await syncPosition(d, { userId: o.userId, decision: dec1, rules, filledOrderId: order.id }) : await getPaperPosition(db, o.userId, pos.id);
  const fin = (await getPaperOrder(db, o.userId, order.id)) as PaperOrderRow;
  return { ok: true, value: { positionId: pos.id, orderId: order.id, status: res.status, quantity: str(qty, 8), filledQuantity: fin.filledQuantity, duplicate: !created, positionStatus: after?.status ?? pos.status, remainingQuantity: after ? after.quantity : pos.quantity, price: { value: String(px.price), source: px.source } } };
}

export interface StopResult { positionId: string; stopLoss: string; previousStopLoss: string; changed: boolean }
/** Tightens (never loosens) the stop of an OPEN position. The new stop must be strictly tighter, must be a valid protective stop against the CURRENT price under the shared mandatory stop-loss rule, and needs a fresh price. The same stop again is a no-op. */
export async function requestStopMove(d: ExecutionDeps, o: { userId: string; positionId: string; stopLoss: string }): Promise<ManualResult<StopResult>> {
  const db = d.eval.db, pos = await getPaperPosition(db, o.userId, o.positionId);
  if (!pos) return refuse("NOT_FOUND", "position_not_found");
  if (pos.status !== "OPEN") return refuse("CONFLICT", "position_closed");
  let stop: ReturnType<typeof dec>; try { stop = dec(o.stopLoss); } catch { return refuse("VALIDATION", "stop_not_a_decimal"); }
  if (stop <= ZERO) return refuse("VALIDATION", "stop_not_positive");
  const cur = dec(pos.stopLoss), buy = pos.side === "BUY";
  if (stop === cur) return { ok: true, value: { positionId: pos.id, stopLoss: pos.stopLoss, previousStopLoss: pos.stopLoss, changed: false } };
  if (buy ? stop < cur : stop > cur) return refuse("REFUSED", "a_stop_can_only_be_tightened");
  const px = await freshPrice(d.prices, priceQueryFor(pos.exchange, pos.instrument, rulesOf(pos)), now(d), d.config.maxPriceAgeSeconds);
  if (!px.ok) return { ok: false, code: "NO_PRICE", reasons: [`no usable price: ${px.reason}`] };
  const rules = rulesOf(pos), v = validateStopLoss({ instrumentType: rules.instrumentKind, side: buy ? "buy" : "sell", stopLoss: str(stop, 4), entryPrice: str(dec(px.price), 4), levelBasis: rules.stopBasis });
  if (v.result !== "VALID") return refuse("REFUSED", `stop_loss_rule:${v.result}${v.reasonCode ? `:${v.reasonCode}` : ""}`);
  await moveStopLoss(db, o.userId, pos.id, str(stop, 8)); // the database refuses a looser stop as well
  await addPositionEvent(db, o.userId, pos.id, "STOP_MOVED", { from: pos.stopLoss, to: str(stop, 8), reason: "MANUAL", price: String(px.price), priceSource: px.source });
  await addMonitoringEvent(db, o.userId, { accountId: pos.accountId, decisionId: pos.decisionId, kind: "STOP_MOVED", payload: { from: pos.stopLoss, to: str(stop, 8), reason: "MANUAL" } });
  return { ok: true, value: { positionId: pos.id, stopLoss: str(stop, 8), previousStopLoss: pos.stopLoss, changed: true } };
}

export interface CancelResult { orderId: string; status: string; filledQuantity: string; changed: boolean; positionKept: boolean }
/** Cancels an OPEN ENTRY order (accepted or partly filled). A partial fill keeps the position it created; the filled quantity is never undone. Exit orders are not cancellable (reducing risk is never blocked). Cancelling again is a no-op. */
export async function cancelOpenEntryOrder(d: ExecutionDeps, o: { userId: string; orderId: string; reason: string }): Promise<ManualResult<CancelResult>> {
  const db = d.eval.db, ord = await getPaperOrder(db, o.userId, o.orderId);
  if (!ord) return refuse("NOT_FOUND", "order_not_found");
  if (ord.purpose !== "ENTRY") return refuse("REFUSED", "only_entry_orders_can_be_cancelled");
  if (ord.status === "CANCELLED") return { ok: true, value: { orderId: ord.id, status: ord.status, filledQuantity: ord.filledQuantity, changed: false, positionKept: dec(ord.filledQuantity) > ZERO } };
  if (ord.status !== "ACCEPTED" && ord.status !== "PARTIALLY_FILLED") return refuse("CONFLICT", `order_is_${ord.status.toLowerCase()}`);
  const did = await advanceOrderStatus(db, o.userId, ord.id, ["ACCEPTED", "PARTIALLY_FILLED"], "CANCELLED", `cancelled by the owner: ${o.reason.slice(0, 200)}`);
  const fin = (await getPaperOrder(db, o.userId, ord.id)) as PaperOrderRow;
  if (!did && fin.status !== "CANCELLED") return refuse("CONFLICT", `order_is_${fin.status.toLowerCase()}`); // a concurrent fill won the race
  if (dec(fin.filledQuantity) > ZERO) { const dec1 = await getDecision(db, o.userId, ord.decisionId), pos = await getPaperPosition2(d, o.userId, ord.decisionId); if (dec1 && pos) await syncPosition(d, { userId: o.userId, decision: dec1, rules: rulesOf(pos), filledOrderId: ord.id }); }
  await addMonitoringEvent(db, o.userId, { accountId: ord.accountId, decisionId: ord.decisionId, kind: "ALERT", payload: { note: "entry order cancelled by the owner", orderId: ord.id, filledQuantity: fin.filledQuantity } });
  return { ok: true, value: { orderId: ord.id, status: fin.status, filledQuantity: fin.filledQuantity, changed: did, positionKept: dec(fin.filledQuantity) > ZERO } };
}
async function getPaperPosition2(d: ExecutionDeps, userId: string, decisionId: string): Promise<PaperPositionRow | null> {
  const { getPositionForDecision } = await import("@twins/database"); return getPositionForDecision(d.eval.db, userId, decisionId);
}
void mul;
