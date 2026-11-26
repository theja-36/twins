"use client";
/**
 * Stage 09.9: browser mutations for paper trade management. Bodies carry only what the user decides (a quantity or stop as an exact decimal STRING, an idempotency key, a reason); the server owns mode, side, price and every check. A missing or stale price
 * is refused by the server, never guessed here. Query invalidation re-reads positions, orders, the portfolio and the position's history so the screen always shows server truth.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";
import { ApiError } from "@/state/dataState";

export interface ExitOutcome { mode: "PAPER"; simulated: true; positionId: string; orderId: string; status: "FILLED" | "PARTIALLY_FILLED" | "ORDER_OPEN"; quantity: string; filledQuantity: string; duplicate: boolean; positionStatus: "OPEN" | "CLOSED"; remainingQuantity: string; price: { value: string; source: "FIXTURE" | "LIVE" | "HISTORICAL" } | null }
export interface StopOutcome { mode: "PAPER"; simulated: true; positionId: string; stopLoss: string; previousStopLoss: string; changed: boolean }
export interface CancelOutcome { mode: "PAPER"; simulated: true; orderId: string; status: string; filledQuantity: string; changed: boolean; positionKept: boolean }

/** Plain-language text for the machine reasons the server returns (the names are stable; unknown ones are shown as given). */
export const REASON_TEXT: Record<string, string> = {
  position_closed: "This position is already closed.", position_not_found: "This position was not found, or it is not yours.", order_not_found: "This order was not found, or it is not yours.",
  quantity_not_positive: "The quantity must be above zero.", quantity_exceeds_open_quantity: "The quantity is more than the open quantity.", quantity_not_whole_lots: "A partial exit must be a whole number of lots.", quantity_not_a_decimal: "The quantity is not a valid number.",
  another_exit_order_is_pending: "Another exit order for this position is still pending.", this_idempotency_key_was_used_for_a_different_quantity: "This request was already used for a different quantity. Close the dialog and start again.",
  a_stop_can_only_be_tightened: "A stop can only be moved closer to the price, never further away.", stop_not_a_decimal: "The stop is not a valid number.", stop_not_positive: "The stop must be above zero.",
  only_entry_orders_can_be_cancelled: "Only an open entry order can be cancelled.", order_is_filled: "This order is already filled.", order_is_expired: "This order has expired.", order_is_rejected: "This order was rejected.", position_has_no_fee_schedule: "This position carries no fee schedule, so it cannot be exited here.",
};
export const reasonText = (r: string): string => REASON_TEXT[r] ?? (r.startsWith("stop_loss_rule") ? "The new stop is not a valid protective stop at the current price." : r.startsWith("no usable price") ? "There is no fresh price from the configured source, so nothing was done." : r);
export const tradeError = (e: unknown): { title: string; detail: string; kind: "conflict" | "validation" | "failure" } => {
  if (!(e instanceof ApiError)) return { title: "Something went wrong", detail: "The request could not be completed. Reload to see the current state.", kind: "failure" };
  const why = e.reasons.map(reasonText).join(" ");
  if (e.code === "STALE_DATA") return { title: "No fresh price", detail: why || "There is no fresh price from the configured source, so nothing was done. Nothing was invented.", kind: "conflict" };
  if (e.code === "CONFLICT" || e.status === 409) return { title: "Not possible right now", detail: why || "The current state does not allow this.", kind: "conflict" };
  if (e.code === "VALIDATION" || e.status === 422) return { title: "Check your input", detail: why || "The request was refused as invalid.", kind: "validation" };
  if (e.status === 404) return { title: "Not found", detail: "This item does not exist, or it is not yours.", kind: "failure" };
  if (e.status === 403) return { title: "Session check failed", detail: "Your session check expired. Reload the page and try again.", kind: "failure" };
  if (e.status === 429) return { title: "Too many attempts", detail: "Wait a moment and try again.", kind: "failure" };
  return { title: "Request failed", detail: "The action could not be completed. Reload to see the current state.", kind: "failure" };
};
function useRefresh() { const qc = useQueryClient(); return () => { for (const k of ["paper-positions", "paper-orders", "paper-orders-decision", "paper-fills", "paper-events", "portfolio", "decision-detail"]) void qc.invalidateQueries({ queryKey: [k] }); }; }
export const useExitPosition = () => { const r = useRefresh(); return useMutation<ExitOutcome, ApiError, { id: string; idempotencyKey: string; quantity?: string }>({ mutationFn: (v) => apiFetch<ExitOutcome>(`/api/session/execution/positions/${encodeURIComponent(v.id)}/exit`, { method: "POST", body: { idempotencyKey: v.idempotencyKey, ...(v.quantity ? { quantity: v.quantity } : {}) } }), onSettled: r }); };
export const useMoveStop = () => { const r = useRefresh(); return useMutation<StopOutcome, ApiError, { id: string; stopLoss: string }>({ mutationFn: (v) => apiFetch<StopOutcome>(`/api/session/execution/positions/${encodeURIComponent(v.id)}/stop`, { method: "POST", body: { stopLoss: v.stopLoss } }), onSettled: r }); };
export const useCancelOrder = () => { const r = useRefresh(); return useMutation<CancelOutcome, ApiError, { id: string; reason: string }>({ mutationFn: (v) => apiFetch<CancelOutcome>(`/api/session/execution/orders/${encodeURIComponent(v.id)}/cancel`, { method: "POST", body: { reason: v.reason } }), onSettled: r }); };
