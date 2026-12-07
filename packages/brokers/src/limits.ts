import type { BrokerPosition } from "./types";

/** The trader's live limits (migration 0111). */
export interface LiveLimits { dailyLossLimit: number; maxOrderValue: number; maxOpenPositions: number; marketOrdersAllowed: boolean; liveAutoExecute: boolean; defaultLots: number }
export interface LimitCheck { name: string; ok: boolean; detail: string }
/**
 * The per-trader limit checks for one NEW live order (PURE). Cancelling is never checked here: it is never blocked.
 *   order_type_allowed   MARKET / SL-M only when the trader allowed market orders (default off)
 *   max_order_value      price x quantity <= max order value (a market order without a price is valued at the touch; unknown = refused)
 *   max_open_positions   an order that would open a new position is refused when the open positions are already at the limit
 *   daily_loss           the day's realised + unrealised P&L at the broker must be above -daily loss limit (unknown = refused)
 */
export function checkLiveLimits(l: LiveLimits, o: { orderType: string; notional: number | null; tradingSymbol: string; exchange: string; positions: readonly BrokerPosition[] | null }): LimitCheck[] {
  const market = o.orderType === "MARKET" || o.orderType === "SL-M", open = o.positions?.filter((p) => p.quantity !== 0) ?? null;
  const adds = open ? !open.some((p) => p.tradingSymbol === o.tradingSymbol && p.exchange === o.exchange) : true;
  const pnl = o.positions ? o.positions.reduce<number | null>((s, p) => (s === null ? null : p.pnl !== null ? s + p.pnl : p.realised !== null || p.unrealised !== null ? s + (p.realised ?? 0) + (p.unrealised ?? 0) : null), 0) : null;
  return [
    { name: "order_type_allowed", ok: !market || l.marketOrdersAllowed, detail: market ? (l.marketOrdersAllowed ? "market orders allowed by you" : "market orders are off in your live limits") : "limit order" },
    { name: "max_order_value", ok: o.notional !== null && o.notional > 0 && o.notional <= l.maxOrderValue, detail: o.notional === null ? "the order's value is unknown" : `value ${o.notional.toFixed(2)}, limit ${l.maxOrderValue}` },
    { name: "max_open_positions", ok: open !== null && (!adds || open.length < l.maxOpenPositions), detail: open === null ? "positions could not be read" : `${open.length} open, limit ${l.maxOpenPositions}` },
    { name: "daily_loss", ok: pnl !== null && pnl > -l.dailyLossLimit, detail: pnl === null ? "today's P&L could not be read" : `today ${pnl.toFixed(2)}, loss limit ${l.dailyLossLimit}` },
  ];
}
/** Whether the daily loss limit is reached (the worker halts new live orders for the day; cancels continue). */
export const dailyLossReached = (l: Pick<LiveLimits, "dailyLossLimit">, positions: readonly BrokerPosition[]): boolean =>
  checkLiveLimits({ ...l, maxOrderValue: Number.MAX_SAFE_INTEGER, maxOpenPositions: 100, marketOrdersAllowed: true, liveAutoExecute: false, defaultLots: 1 }, { orderType: "LIMIT", notional: 1, tradingSymbol: "", exchange: "", positions }).find((c) => c.name === "daily_loss")?.ok === false;
