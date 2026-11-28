/**
 * EXECUTION SIMULATION for one instrument, one parameter set, one bar range. Deterministic and causal:
 *   - a rule is evaluated on bar i using bars up to i only; its order is filled at the OPEN of bar i + 1 (never on the signal bar);
 *   - market-style fills (entry, stop, time / session / data-end exit) pay slippage plus half the spread, against the trader, rounded to the tick against the trader;
 *   - a target is a resting limit: it fills at its level (or at a better open after a gap) and pays neither slippage nor spread;
 *   - a bar that OPENS beyond the stop fills at that open (gap risk), not at the stop;
 *   - when one bar's range contains BOTH the stop and the target, their order inside the bar is unknowable from that bar: the trade is marked AMBIGUOUS and the STOP is taken (the conservative
 *     reading). Ambiguous trades are counted and reported, so a result that depends on them is visible;
 *   - one position per instrument; a signal while a position is open is ignored and counted;
 *   - quantity is whole lots; a trade that cannot be sized to at least one lot is skipped and counted;
 *   - charges come from the fee schedule in effect at the entry time; if none is in effect the run stops (a fee is never guessed).
 * Not modelled (disclosed in every report): partial fills and exits, market impact, order-book depth, intra-bar order of touches, margin, overnight financing.
 */
import { legCosts, type Dec, type FeeSchedule, type LegCosts } from "@twins/planning";
import { viewAt } from "./indicators";
import { regimeAt, type Regime } from "./regime";
import { regimeVerdict, type RegimeRule } from "./regimeRules";
import type { Rule } from "./rules";
import { IST_MS, QuantError, type ExecutionModel, type InstrumentTerms, type Series, type Sizing } from "./types";
import { dec } from "@twins/planning";

export type ExitReason = "STOP" | "TARGET" | "TIME_EXIT" | "SESSION_END" | "DATA_END" | "GAP_STOP" | "GAP_TARGET";
export interface SimTrade {
  instrument: string; side: "BUY" | "SELL"; signalIdx: number; entryIdx: number; exitIdx: number; signalAt: number; entryAt: number; exitAt: number;
  entryPrice: Dec; exitPrice: Dec; stop: Dec; target: Dec | null; quantity: number; exitReason: ExitReason; ambiguous: boolean;
  grossPnl: Dec; costs: { brokerage: Dec; exchange: Dec; sebi: Dec; stampDuty: Dec; stt: Dec; gst: Dec; other: Dec }; totalCosts: Dec; netPnl: Dec; riskAmount: Dec; feeVersion: string; regime: Regime; reasons: string[];
}
export interface SimResult { trades: SimTrade[]; bars: number; barsInMarket: number; signals: number; skipped: Record<string, number> }
export interface SimInput { series: Series; rule: Rule; params: Record<string, number>; execution: ExecutionModel; sizing: Sizing; capital: Dec; terms: InstrumentTerms; fees: readonly FeeSchedule[]; from: number; to: number; /** step 15: entries refused by the version's regime rule (the live gate applies the same `regimeVerdict`) */ regimeRule?: Pick<RegimeRule, "exclude"> | null }

const BPS = 1_000_000n; // bps given to 2 decimals -> integer hundredths of a basis point
const bpsInt = (bps: number): bigint => BigInt(Math.round(bps * 100));
/** A market-style fill: worse than `price` for the side that trades, by `bps`, then rounded to the tick against that side. */
export function adverseFill(price: Dec, side: "BUY" | "SELL", bps: number, tick: Dec): Dec {
  const move = (price * bpsInt(bps)) / BPS, raw = side === "BUY" ? price + move : price - move, rem = raw % tick;
  if (rem === 0n) return raw;
  return side === "BUY" ? raw - rem + tick : raw - rem;
}
export const roundToTick = (price: Dec, tick: Dec): Dec => { const rem = price % tick; return rem * 2n >= tick ? price - rem + tick : price - rem; };
export function feesAt(fees: readonly FeeSchedule[], segment: string, at: number): FeeSchedule | null {
  return fees.filter((f) => f.segment === segment && Date.parse(f.effectiveFrom) <= at && (f.effectiveTo === null || at < Date.parse(f.effectiveTo))).sort((a, b) => Date.parse(b.effectiveFrom) - Date.parse(a.effectiveFrom))[0] ?? null;
}
const sumCosts = (a: LegCosts, b: LegCosts): SimTrade["costs"] => ({ brokerage: a.brokerage + b.brokerage, exchange: a.exchange + b.exchange, sebi: a.sebi + b.sebi, stampDuty: a.stampDuty + b.stampDuty, stt: a.stt + b.stt, gst: a.gst + b.gst, other: a.other + b.other });
const day = (ms: number): number => Math.floor((ms + IST_MS) / 86_400_000);

export function simulate(inp: SimInput): SimResult {
  const { series: s, rule, params, execution: ex, terms } = inp, tick = dec(terms.tickSize), lot = terms.lotSize, mkt = ex.slippageBps + ex.spreadBps / 2;
  if (tick <= 0n || !Number.isInteger(lot) || lot < 1) throw new QuantError("BAD_INSTRUMENT_TERMS");
  const out: SimResult = { trades: [], bars: 0, barsInMarket: 0, signals: 0, skipped: {} }, skip = (k: string): void => { out.skipped[k] = (out.skipped[k] ?? 0) + 1; };
  const warm = rule.warmup(params), intraday = s.intervalSeconds < 86400, end = Math.min(inp.to, s.t.length - 1), start = Math.max(inp.from, 0);
  type Pending = { side: "BUY" | "SELL"; stop: Dec; target: Dec | null; signalIdx: number; reasons: string[]; regime: Regime };
  type Pos = Pending & { entryIdx: number; entryPrice: Dec; quantity: number; fee: FeeSchedule };
  let pending: Pending | null = null, pos: Pos | null = null;
  const close = (p: Pos, j: number, price: Dec, reason: ExitReason, ambiguous: boolean): void => {
    const q = BigInt(p.quantity), gross = (p.side === "BUY" ? price - p.entryPrice : p.entryPrice - price) * q;
    const a = legCosts(p.fee, p.side, p.entryPrice, q), b = legCosts(p.fee, p.side === "BUY" ? "SELL" : "BUY", price, q), total = a.total + b.total, risk = (p.side === "BUY" ? p.entryPrice - p.stop : p.stop - p.entryPrice) * q;
    out.trades.push({ instrument: s.instrument, side: p.side, signalIdx: p.signalIdx, entryIdx: p.entryIdx, exitIdx: j, signalAt: s.t[p.signalIdx] as number, entryAt: s.t[p.entryIdx] as number, exitAt: s.t[j] as number, entryPrice: p.entryPrice, exitPrice: price, stop: p.stop, target: p.target,
      quantity: p.quantity, exitReason: reason, ambiguous, grossPnl: gross, costs: sumCosts(a, b), totalCosts: total, netPnl: gross - total, riskAmount: risk, feeVersion: p.fee.feeVersion, regime: p.regime, reasons: p.reasons });
    out.barsInMarket += j - p.entryIdx + 1; pos = null;
  };
  for (let j = start; j <= end; j++) {
    out.bars++;
    const O = s.o[j] as Dec, H = s.h[j] as Dec, L = s.l[j] as Dec, C = s.c[j] as Dec;
    let entryBar = false;
    if (pending) {
      const pd: Pending = pending; pending = null;
      const entry = adverseFill(O, pd.side, mkt, tick), okSide = pd.side === "BUY" ? pd.stop < entry && (pd.target === null || pd.target > entry) : pd.stop > entry && (pd.target === null || pd.target < entry);
      if (!okSide) skip("LEVELS_INVALID_AT_ENTRY");
      else {
        const perUnit = pd.side === "BUY" ? entry - pd.stop : pd.stop - entry; let lots = 0;
        if (inp.sizing.kind === "FIXED_LOTS") lots = inp.sizing.lots;
        else { const riskBudget = (inp.capital * dec(inp.sizing.riskPct)) / dec(100), cap = (inp.capital * dec(inp.sizing.maxNotionalPct)) / dec(100); lots = Number(riskBudget / (perUnit * BigInt(lot))); const byNotional = Number(cap / (entry * BigInt(lot))); if (byNotional < lots) lots = byNotional; }
        const fee = feesAt(inp.fees, terms.segment, s.t[j] as number);
        if (!fee) throw new QuantError("FEES_NOT_IN_EFFECT", `${terms.segment} at ${new Date(s.t[j] as number).toISOString()}`);
        if (!Number.isInteger(lots) || lots < 1) skip("UNSIZED");
        else { pos = { ...pd, entryIdx: j, entryPrice: entry, quantity: lots * lot, fee }; entryBar = true; }
      }
    }
    if (pos) {
      const p: Pos = pos, long = p.side === "BUY", exitSide = long ? "SELL" : "BUY";
      if (!entryBar) { // the bar opens: a gap through a level fills at the open
        if (long ? O <= p.stop : O >= p.stop) close(p, j, adverseFill(O, exitSide, mkt, tick), "GAP_STOP", false);
        else if (p.target !== null && (long ? O >= p.target : O <= p.target)) close(p, j, O, "GAP_TARGET", false);
      }
      if (pos) {
        const hitStop = long ? L <= p.stop : H >= p.stop, hitTarget = p.target !== null && (long ? H >= p.target : L <= p.target);
        if (hitStop) close(p, j, adverseFill(p.stop, exitSide, mkt, tick), "STOP", hitTarget); // both inside one bar: AMBIGUOUS, stop taken
        else if (hitTarget) close(p, j, p.target as Dec, "TARGET", false);
      }
      if (pos) {
        const lastOfDay = intraday && (j === end || day(s.t[j + 1] as number) !== day(s.t[j] as number));
        if (ex.maxHoldBars !== null && j - p.entryIdx + 1 >= ex.maxHoldBars) close(p, j, adverseFill(C, exitSide, mkt, tick), "TIME_EXIT", false);
        else if (ex.squareOffIntraday && lastOfDay) close(p, j, adverseFill(C, exitSide, mkt, tick), "SESSION_END", false);
        else if (j === end) close(p, j, adverseFill(C, exitSide, mkt, tick), "DATA_END", false);
      }
    }
    if (j < warm - 1 || j >= end) continue; // the rule needs its warm-up, and the entry needs a next bar inside the range
    if (j < start + ex.embargoBars) continue;
    const view = viewAt(s, j), sig = rule.evaluate(view, params);
    if (!sig) continue;
    out.signals++;
    if (pos || pending) { skip("POSITION_OPEN"); continue; }
    if (sig.side === "SELL" && !ex.allowShort) { skip("SHORT_NOT_ALLOWED"); continue; }
    if (ex.squareOffIntraday && intraday && day(s.t[j + 1] as number) !== day(s.t[j] as number)) { skip("NO_ENTRY_ACROSS_SESSIONS"); continue; }
    const tgt = sig.targets[Math.min(ex.targetIndex, sig.targets.length - 1)];
    if (!Number.isFinite(sig.stop) || sig.stop <= 0 || (tgt !== undefined && (!Number.isFinite(tgt) || tgt <= 0))) { skip("LEVELS_INVALID"); continue; }
    const regime = regimeAt(view).regime;
    if (inp.regimeRule) { const rv = regimeVerdict(inp.regimeRule, regime); if (rv === "EXCLUDED") { skip("REGIME_EXCLUDED"); continue; } if (rv === "UNKNOWN") { skip("REGIME_UNKNOWN"); continue; } }
    pending = { side: sig.side, stop: roundToTick(dec(sig.stop.toFixed(8)), tick), target: tgt === undefined ? null : roundToTick(dec(tgt.toFixed(8)), tick), signalIdx: j, reasons: sig.reasons, regime };
  }
  return out;
}
