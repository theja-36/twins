/**
 * PERFORMANCE STATISTICS of a set of simulated trades, with their definitions. All money is exact; ratios are rendered to six places.
 *
 *   net P&L of a trade   = gross P&L - all charges. A WIN has net P&L > 0, a LOSS < 0, otherwise BREAKEVEN. Every figure below is AFTER costs unless it says gross.
 *   win rate             = wins / trades.                               expectancy   = mean net P&L per trade.
 *   profit factor        = sum of winning net P&L / |sum of losing net P&L|; null when there is no losing trade (it is not "infinite profit", it is "not measurable").
 *   equity curve         = capital + cumulative net P&L in order of exit time (capital is constant: no compounding).
 *   max drawdown         = largest peak-to-trough fall of that curve, in currency and as a percentage of the peak. avg drawdown = mean depth of the drawdown episodes.
 *   recovery factor      = net profit / max drawdown.                   return on capital = net profit / capital.
 *   daily return         = net P&L of the trades EXITED on an IST day / capital, for EVERY trading day in the tested range (0 on a day with no exit).
 *   Sharpe               = mean(daily return) / sample standard deviation * sqrt(252), risk-free rate 0. Sortino = mean / downside deviation * sqrt(252), downside deviation = sqrt(mean(min(r, 0)^2)).
 *                          Both are null with fewer than 20 trading days or no variation: too little evidence to state a ratio.
 *   R multiple           = net P&L / the amount risked to the stop at entry.      exposure = bars in a trade / bars tested.     turnover = traded notional (both legs) / capital.
 *   tail                 = worst trade, and CVaR(5%) = mean of the worst 5% of trades (at least one).
 *   evidence             = Wilson 95% interval for the win rate and the t-statistic of the mean net P&L (mean / (sd / sqrt(n))). A high win rate alone proves nothing: read expectancy and the t-statistic.
 */
import { str, type Dec } from "@twins/planning";
import type { SimTrade } from "./simulate";
import { f6, istDay } from "./types";

export const METRICS_VERSION = "quant-metrics-v1";
export interface Metrics {
  trades: number; wins: number; losses: number; breakeven: number; ambiguous: number; winRate: number | null; winRateCi95: [number, number] | null;
  grossProfit: string; grossLoss: string; grossPnl: string; totalCosts: string; netProfit: string; averageWin: string | null; averageLoss: string | null; expectancy: string | null; expectancyR: number | null; tStat: number | null;
  profitFactor: number | null; maxDrawdown: string; maxDrawdownPct: number | null; averageDrawdown: string | null; recoveryFactor: number | null; returnOnCapitalPct: number | null;
  sharpe: number | null; sortino: number | null; tradingDays: number; averageRisk: string | null; maxConsecutiveWins: number; maxConsecutiveLosses: number; averageHoldingBars: number | null;
  exposurePct: number | null; turnover: number | null; worstTrade: string | null; cvar5: string | null; netProfitExcludingAmbiguous: string;
}
const num = (d: Dec): number => Number(d) / 1e8;
const sumD = (xs: readonly Dec[]): Dec => xs.reduce((a, b) => a + b, 0n);
const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs: readonly number[]): number => { const m = mean(xs); return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1)); };
export function wilson95(wins: number, n: number): [number, number] | null {
  if (n === 0) return null; const z = 1.959964, p = wins / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), w = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [f6((c - w) / d) as number, f6((c + w) / d) as number];
}
export interface MetricsContext { capital: Dec; bars: number; barsInMarket: number; /** every IST trading day in the tested range (from the bars), so days without an exit count as zero return */ tradingDays: readonly string[] }
export function computeMetrics(trades: readonly SimTrade[], ctx: MetricsContext): Metrics {
  const ts = [...trades].sort((a, b) => a.exitAt - b.exitAt || a.entryAt - b.entryAt || a.instrument.localeCompare(b.instrument)), n = ts.length, cap = num(ctx.capital);
  const net = ts.map((t) => t.netPnl), wins = net.filter((x) => x > 0n), losses = net.filter((x) => x < 0n), netN = net.map(num);
  const grossProfit = sumD(wins), grossLoss = sumD(losses), netProfit = grossProfit + grossLoss;
  let peak = ctx.capital, eq = ctx.capital, maxDd = 0n, maxDdPct = 0, cur = 0n; const episodes: Dec[] = [];
  let cw = 0, cl = 0, mw = 0, ml = 0;
  for (const x of net) {
    eq += x;
    if (eq >= peak) { if (cur > 0n) episodes.push(cur); cur = 0n; peak = eq; } else { const dd = peak - eq; if (dd > cur) cur = dd; if (dd > maxDd) { maxDd = dd; maxDdPct = num(dd) / num(peak); } }
    if (x > 0n) { cw++; cl = 0; } else if (x < 0n) { cl++; cw = 0; } else { cw = 0; cl = 0; }
    if (cw > mw) mw = cw; if (cl > ml) ml = cl;
  }
  if (cur > 0n) episodes.push(cur);
  const byDay = new Map<string, number>(); for (const d of ctx.tradingDays) byDay.set(d, 0);
  for (const t of ts) { const d = istDay(t.exitAt); byDay.set(d, (byDay.get(d) ?? 0) + num(t.netPnl)); }
  const daily = [...byDay.values()].map((x) => x / cap), enough = daily.length >= 20, s = enough ? sd(daily) : 0, m = daily.length ? mean(daily) : 0, down = enough ? Math.sqrt(daily.reduce((a, r) => a + Math.min(r, 0) ** 2, 0) / daily.length) : 0;
  const rs = ts.filter((t) => t.riskAmount > 0n).map((t) => num(t.netPnl) / num(t.riskAmount)), sorted = [...net].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), tail = sorted.slice(0, Math.max(1, Math.floor(n * 0.05)));
  const notional = ts.reduce((a, t) => a + (t.entryPrice + t.exitPrice) * BigInt(t.quantity), 0n), money = (d: Dec): string => str(d, 2);
  return {
    trades: n, wins: wins.length, losses: losses.length, breakeven: n - wins.length - losses.length, ambiguous: ts.filter((t) => t.ambiguous).length, winRate: n ? f6(wins.length / n) : null, winRateCi95: wilson95(wins.length, n),
    grossProfit: money(grossProfit), grossLoss: money(grossLoss), grossPnl: money(sumD(ts.map((t) => t.grossPnl))), totalCosts: money(sumD(ts.map((t) => t.totalCosts))), netProfit: money(netProfit),
    averageWin: wins.length ? money(grossProfit / BigInt(wins.length)) : null, averageLoss: losses.length ? money(grossLoss / BigInt(losses.length)) : null, expectancy: n ? money(netProfit / BigInt(n)) : null,
    expectancyR: rs.length ? f6(mean(rs)) : null, tStat: n >= 2 && sd(netN) > 0 ? f6(mean(netN) / (sd(netN) / Math.sqrt(n))) : null,
    profitFactor: losses.length && grossLoss !== 0n ? f6(num(grossProfit) / Math.abs(num(grossLoss))) : null,
    maxDrawdown: money(maxDd), maxDrawdownPct: n ? f6(maxDdPct * 100) : null, averageDrawdown: episodes.length ? money(sumD(episodes) / BigInt(episodes.length)) : null,
    recoveryFactor: maxDd > 0n ? f6(num(netProfit) / num(maxDd)) : null, returnOnCapitalPct: cap > 0 ? f6((num(netProfit) / cap) * 100) : null,
    sharpe: enough && s > 0 ? f6((m / s) * Math.sqrt(252)) : null, sortino: enough && down > 0 ? f6((m / down) * Math.sqrt(252)) : null, tradingDays: daily.length,
    averageRisk: n ? money(sumD(ts.map((t) => t.riskAmount)) / BigInt(n)) : null, maxConsecutiveWins: mw, maxConsecutiveLosses: ml, averageHoldingBars: n ? f6(mean(ts.map((t) => t.exitIdx - t.entryIdx + 1))) : null,
    exposurePct: ctx.bars > 0 ? f6((ctx.barsInMarket / ctx.bars) * 100) : null, turnover: cap > 0 ? f6(num(notional) / cap) : null, worstTrade: n ? money(sorted[0] as Dec) : null, cvar5: n ? money(sumD(tail) / BigInt(tail.length)) : null,
    netProfitExcludingAmbiguous: money(sumD(ts.filter((t) => !t.ambiguous).map((t) => t.netPnl))),
  };
}
