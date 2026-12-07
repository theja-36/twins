import { differenceBps, exceedsToleranceBps } from "./decimal";
import type { CanonicalObservation } from "./observation";

/**
 * R4-E: provider RECONCILIATION. Two genuine observations are compared only when they are genuinely comparable; otherwise the verdict is NOT_COMPARABLE with the reasons. When they disagree
 * beyond the documented tolerance the verdict is CONFLICT and NEITHER is chosen: the disagreement is a quality event for a person to see, not something TWINS resolves by picking a winner.
 *
 * Comparable means ALL of: same canonical instrument, same observation type, same currency, both quality VALID (fresh, exchange-timestamped, structurally valid), the same provenance CLASS
 * (LIVE with LIVE, DELAYED with DELAYED: a delayed feed is not compared with a real-time one), neither FIXTURE/SIMULATED (test data is never reconciled against anything), two DIFFERENT
 * providers, exchange timestamps within `maxSkewMs` of each other (prices from different moments are not a disagreement), and a value present on both sides.
 */
export interface ReconcilePolicy { toleranceBps: number; maxSkewMs: number; field?: "last" | "close" }
/** Default: 50 bps (0.5 %), the tolerance TWINS's quote router has used since Stage 10.3, and 5 s between exchange timestamps. */
export const DEFAULT_RECONCILE_POLICY: ReconcilePolicy = { toleranceBps: 50, maxSkewMs: 5_000, field: "last" };
export type ReconcileVerdict = "AGREE" | "CONFLICT" | "NOT_COMPARABLE";
export interface ReconcileResult { verdict: ReconcileVerdict; reasons: string[]; differenceBps: string | null; toleranceBps: number; skewMs: number | null; field: "last" | "close" }

export function reconcileObservations(a: CanonicalObservation, b: CanonicalObservation, policy: ReconcilePolicy = DEFAULT_RECONCILE_POLICY): ReconcileResult {
  const field = policy.field ?? "last", reasons: string[] = [];
  if (a.provider === b.provider) reasons.push("same_provider");
  if (a.canonicalInstrumentId !== b.canonicalInstrumentId) reasons.push("instrument_differs");
  if (a.type !== b.type) reasons.push("type_differs");
  if (a.currency !== b.currency) reasons.push("currency_differs");
  for (const [side, o] of [["a", a], ["b", b]] as const) {
    if (o.quality !== "VALID") reasons.push(`${side}:${o.quality.toLowerCase()}`);
    if (o.provenance === "FIXTURE" || o.provenance === "SIMULATED") reasons.push(`${side}:${o.provenance.toLowerCase()}_never_reconciled`);
    if (o.values[field] === null) reasons.push(`${side}:no_${field}`);
  }
  if (a.provenance !== b.provenance) reasons.push(`provenance_differs:${a.provenance}/${b.provenance}`);
  let skewMs: number | null = null;
  if (a.exchangeTimestamp && b.exchangeTimestamp) { skewMs = Math.abs(Date.parse(a.exchangeTimestamp) - Date.parse(b.exchangeTimestamp)); if (skewMs > policy.maxSkewMs) reasons.push("timestamps_too_far_apart"); }
  else reasons.push("no_exchange_timestamp");
  const x = a.values[field], y = b.values[field];
  if (reasons.length || x === null || y === null) return { verdict: "NOT_COMPARABLE", reasons, differenceBps: x !== null && y !== null ? differenceBps(x, y) : null, toleranceBps: policy.toleranceBps, skewMs, field };
  const conflict = exceedsToleranceBps(x, y, policy.toleranceBps);
  return { verdict: conflict ? "CONFLICT" : "AGREE", reasons: conflict ? [`difference_exceeds_${policy.toleranceBps}bps`] : [], differenceBps: differenceBps(x, y), toleranceBps: policy.toleranceBps, skewMs, field };
}
