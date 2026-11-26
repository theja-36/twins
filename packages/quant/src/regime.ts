/**
 * Explainable, CAUSAL market-regime label for one bar, from that bar and earlier bars only. It is a tag for breaking performance down, not a prediction. It says INSUFFICIENT_DATA when there is not
 * enough history and UNCERTAIN when the evidence does not agree; it never forces a label. Version `quant-regime-v1`:
 *   trend     = close vs the 50-bar mean, and the 20-bar mean vs the 50-bar mean, each measured in ATR(14);
 *   volatility = ATR(14) as a percentage of price, ranked within the trailing 100 bars.
 */
import { atr, sma, type BarView } from "./indicators";

export const REGIME_VERSION = "quant-regime-v1";
export const REGIMES = ["STRONG_UPTREND", "STRONG_DOWNTREND", "SIDEWAYS", "HIGH_VOLATILITY", "LOW_VOLATILITY", "UNCERTAIN", "INSUFFICIENT_DATA"] as const;
export type Regime = (typeof REGIMES)[number];
export interface RegimeReading { regime: Regime; evidence: { trendAtr: number | null; slopeAtr: number | null; volPercentile: number | null } }
const NEED = 150;
export function regimeAt(v: BarView): RegimeReading {
  if (v.i + 1 < NEED) return { regime: "INSUFFICIENT_DATA", evidence: { trendAtr: null, slopeAtr: null, volPercentile: null } };
  const a = atr(v, 14), m20 = sma(v, 20), m50 = sma(v, 50); if (a === null || m20 === null || m50 === null || a <= 0) return { regime: "INSUFFICIENT_DATA", evidence: { trendAtr: null, slopeAtr: null, volPercentile: null } };
  const c = v.close(v.i), trendAtr = (c - m50) / a, slopeAtr = (m20 - m50) / a, now = a / c; let below = 0, n = 0;
  for (let k = v.i - 99; k <= v.i; k++) { const x = atr(v, 14, k); if (x === null) continue; n++; if (x / v.close(k) <= now) below++; }
  const volPercentile = n >= 50 ? below / n : null, evidence = { trendAtr: Number(trendAtr.toFixed(4)), slopeAtr: Number(slopeAtr.toFixed(4)), volPercentile: volPercentile === null ? null : Number(volPercentile.toFixed(4)) };
  if (volPercentile === null) return { regime: "INSUFFICIENT_DATA", evidence };
  if (volPercentile >= 0.9) return { regime: "HIGH_VOLATILITY", evidence };
  if (trendAtr >= 2 && slopeAtr >= 1) return { regime: "STRONG_UPTREND", evidence };
  if (trendAtr <= -2 && slopeAtr <= -1) return { regime: "STRONG_DOWNTREND", evidence };
  if (volPercentile <= 0.1) return { regime: "LOW_VOLATILITY", evidence };
  if (Math.abs(trendAtr) <= 1 && Math.abs(slopeAtr) <= 0.5) return { regime: "SIDEWAYS", evidence };
  return { regime: "UNCERTAIN", evidence }; // the trend and slope evidence do not agree strongly enough for a label
}
