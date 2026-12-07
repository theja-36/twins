import { getEffectiveCapitalProfile, paperClosedResultsSince, paperPortfolioFacts, type Db } from "@twins/database";
import { abs, ceilTo2, dec, mul, str, ZERO, type PortfolioProvider } from "@twins/planning";

/**
 * The PAPER portfolio as a PortfolioProvider (resolves the paper half of G-22). Open risk of a position is its remaining quantity times the distance from its average entry to its CURRENT stop (a stop moved past entry
 * leaves no open risk), exposure is quantity times average entry, and the realised loss is the net result of paper positions closed since the start of the current IST day. It describes paper trading only; it says
 * nothing about any real account.
 *
 * Equity curve (B-13, Phase 5 step 6; it was always null, so a trader's drawdown limit could never act): the REALISED equity of the account. It starts at the total capital of the capital profile in force, at that profile's
 * effective time. Each closed paper trade since then adds its realised result (the same `pnl` the daily-loss limit sums), in close order. Open positions' unrealised results are NOT included: the curve moves only on
 * recorded results. A new capital profile restarts it. Without a capital profile there is no curve (null), and drawdown stays unevaluated rather than guessed.
 */
export function paperPortfolioProvider(db: Pick<Db, "transaction">): PortfolioProvider {
  return {
    name: "paper-portfolio",
    async portfolioFor({ userId, accountId, now }) {
      const ist = new Date(now.getTime() + 330 * 60_000), dayStart = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000);
      const f = await paperPortfolioFacts(db, userId, accountId, dayStart);
      const net = dec(f.realizedNetSince);
      const cap = await getEffectiveCapitalProfile(db, userId, accountId, now);
      const equityCurve = cap ? realisedEquityCurve(cap.totalCapital, cap.effectiveFrom, await paperClosedResultsSince(db, userId, accountId, cap.effectiveFrom)) : null;
      return {
        openPositions: f.open.map((p) => {
          const qty = dec(p.quantity), avg = dec(p.avgEntryPrice), stop = dec(p.stopLoss), exposed = p.side === "BUY" ? avg - stop : stop - avg;
          return { underlying: p.instrument, side: p.side, notional: str(ceilTo2(mul(avg, qty, "up"))), riskAmount: str(exposed > ZERO ? ceilTo2(mul(abs(exposed), qty, "up")) : ZERO) };
        }),
        realizedLossToday: str(net < ZERO ? ceilTo2(-net) : ZERO), equityCurve, asOf: now.toISOString(),
      };
    },
  };
}

/** The realised equity curve: the starting capital at the profile's effective time, then one point per closed trade (in close order) carrying the running total. Null when the capital is not a positive number. */
export function realisedEquityCurve(totalCapital: string, effectiveFrom: Date, closes: ReadonlyArray<{ closedAt: Date; pnl: string }>): Array<{ at: string; equity: number }> | null {
  const base = Number(totalCapital); if (!(Number.isFinite(base) && base > 0)) return null;
  let cum = 0; const out = [{ at: effectiveFrom.toISOString(), equity: base }];
  for (const c of closes) { const p = Number(c.pnl); if (!Number.isFinite(p)) continue; cum += p; out.push({ at: c.closedAt.toISOString(), equity: Math.round((base + cum) * 100) / 100 }); }
  return out;
}
