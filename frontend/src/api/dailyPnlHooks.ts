"use client";
/** v8 P&L calendar: the trader's net P&L per IST day for one month, read from the server's own exact daily totals (GET /analytics/daily-pnl). The browser only colours what it receives. */
import { useQuery } from "@tanstack/react-query";
import type { DailyPnlT } from "./dailyPnlTypes";
import { getSessionRoute } from "./client";

export type { DailyPnlT, DailyPnlDayT } from "./dailyPnlTypes";
/** `month` is "YYYY-MM"; the range is that month's first to last day. */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}
export const useDailyPnl = (month: string, accountId?: string) => { const r = monthRange(month); return useQuery({ queryKey: ["analytics", "daily-pnl", month, accountId ?? null], queryFn: () => getSessionRoute<DailyPnlT>(`/analytics/daily-pnl?from=${r.from}&to=${r.to}${accountId ? `&accountId=${encodeURIComponent(accountId)}` : ""}`), retry: false, staleTime: 60_000 }); };
