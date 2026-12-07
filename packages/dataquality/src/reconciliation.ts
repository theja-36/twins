/**
 * Step 45 (GR-01 / DI-16): PROVIDER RECONCILIATION, policy `provider-reconciliation-v1`. PURE and deterministic: two providers' observations of the SAME instrument, the clock and the exchange
 * calendar in; one typed verdict out. It calls no provider, reads no file and no database, and never picks a winner: both sides are reported, each with its provenance and its times.
 *
 * Verdicts:
 *  - MATCH           every compared price is within the tolerance;
 *  - DIVERGENT       at least one compared price is beyond the tolerance. Neither provider is taken as the truth: the disagreement is reported for a person to see;
 *  - NOT_COMPARABLE  the two observations cannot honestly be compared; every reason is listed. A missing side, a stale side and a side without a readable time are ALWAYS NOT_COMPARABLE, never MATCH.
 *
 * Rules (ALL of them are checked, and every failure is listed as a reason; one failure is enough for NOT_COMPARABLE):
 *  1. both sides present (`a:missing`, `b:missing`);
 *  2. two DIFFERENT providers, the same instrument, the same kind and, for bars, the same interval;
 *  3. provenance: test data is never reconciled (FIXTURE, SIMULATED); two STATED classes must be equal (a delayed feed is not compared with a real-time one); an unstated class is reported as UNSTATED;
 *  4. FRESHNESS of each side by `freshness-policy-v1` (session-aware), on the data's OWN time: last price by LAST_PRICE, option quote by OPTION_QUOTES, a 15-minute bar by PRICE_BARS_15M.
 *     A bar interval that freshness-policy-v1 has no rule for is NOT_COMPARABLE (`no_freshness_rule`): a rule is not invented here;
 *  5. a bar must be complete (its start plus its interval is not in the future);
 *  6. TIME ALIGNMENT: the two data times are at most `maxSkewSeconds` apart (quotes 5 s, the R4-E reconciliation's skew; bars 0 s: the same bar). Prices from different moments are not a disagreement;
 *  7. the compared price is present and a valid positive decimal on both sides (quotes: `last`; bars: `close`, and open/high/low when both sides have them).
 *
 * TOLERANCE (the named, versioned constant RECONCILIATION_POLICY): a price pair is beyond the tolerance only when its difference is larger than BOTH
 *  - `toleranceBps` (50 bps of the smaller price: the tolerance of the R4-E reconciliation and of the quote router since Stage 10.3), and
 *  - `toleranceTicks` (1) x the instrument's tick size, when the tick size is known. (At a 2.00 premium 50 bps is 0.01, below the 0.05 tick: one tick of rounding is not a disagreement.)
 * With an unknown tick size the basis-point rule decides alone. All arithmetic is exact (scaled integers, packages/shared decimal.ts): no float can create or hide a divergence.
 */
import {
  assessFreshness, differenceBps, exceedsToleranceBps, FRESHNESS_POLICY_VERSION, MD_PROVENANCE, scaled, toDecimal,
  type ExchangeCalendar, type FreshnessVerdict, type MdProvenance, type SourceKind,
} from "@twins/shared";

export const RECONCILIATION_POLICY_VERSION = "provider-reconciliation-v1";
export type ReconciliationKind = "LAST_PRICE" | "OPTION_QUOTE" | "BAR";
export const RECONCILIATION_KINDS: readonly ReconciliationKind[] = ["LAST_PRICE", "OPTION_QUOTE", "BAR"];
export type ReconciliationVerdict = "MATCH" | "DIVERGENT" | "NOT_COMPARABLE";
export type PriceField = "last" | "open" | "high" | "low" | "close";
export const PRICE_FIELDS: readonly PriceField[] = ["last", "open", "high", "low", "close"];
export type ProvenanceClass = MdProvenance | "UNSTATED";

/** THE policy. A change to any number here is a new version (provider-reconciliation-v2), never an edit in place: stored alerts and reports name the version they were judged by. */
export const RECONCILIATION_POLICY = Object.freeze({
  version: RECONCILIATION_POLICY_VERSION,
  /** staleness of each side is judged by this policy (packages/shared/src/ops/freshness.ts) */
  freshnessPolicy: FRESHNESS_POLICY_VERSION,
  /** basis points of the smaller price */
  toleranceBps: 50,
  /** ticks of the instrument's tick size (a floor under the basis-point rule; applied only when the tick size is known) */
  toleranceTicks: 1,
  /** the largest distance between the two data times, per kind */
  maxSkewSeconds: Object.freeze({ LAST_PRICE: 5, OPTION_QUOTE: 5, BAR: 0 } as const),
  /** the bar interval freshness-policy-v1 has a rule for */
  freshBarIntervalSeconds: 900,
} as const);

/** The freshness-policy-v1 rule that judges a side's staleness; null when the policy has no rule for it (then the pair is NOT_COMPARABLE). */
export function freshnessKindFor(kind: ReconciliationKind, intervalSeconds: number | null | undefined): SourceKind | null {
  if (kind === "LAST_PRICE") return "LAST_PRICE";
  if (kind === "OPTION_QUOTE") return "OPTION_QUOTES";
  return intervalSeconds === RECONCILIATION_POLICY.freshBarIntervalSeconds ? "PRICE_BARS_15M" : null;
}

/** One provider's observation, as the caller holds it. Values may be numbers or decimal strings; a value the provider did not supply is null or absent, never 0. */
export interface ProviderObservation {
  /** the source that produced the value, exactly as it is stored */
  provider: string;
  /** TWINS's instrument identity, the same string on both sides (e.g. "NSE:NIFTY 50") */
  instrument: string;
  kind: ReconciliationKind;
  /** bars only: the bar's length */
  intervalSeconds?: number | null;
  /** the data's OWN time (ISO): the exchange or provider time of a quote, the START of a bar. Never the local clock. */
  dataTime: string | null;
  /** when TWINS received or stored it (ISO), if known */
  receivedAt?: string | null;
  values: Partial<Record<PriceField, string | number | null>>;
  /** where the value came from: its stated class (absent: UNSTATED), the store TWINS holds it in and a SAFE reference (a row id or a hash; never a response body or a credential) */
  provenance?: { class?: string | null; store: string; ref?: string | null };
}
export interface ReconciliationSide {
  provider: string;
  instrument: string;
  provenance: { class: ProvenanceClass; store: string; ref: string | null };
  dataTime: string | null;
  receivedAt: string | null;
  /** canonical decimal strings; null: not supplied or not a valid positive price */
  values: Record<PriceField, string | null>;
  /** freshness-policy-v1 on this side's own time; null when the policy has no rule for the kind */
  freshness: FreshnessVerdict | null;
}
export interface FieldComparison {
  field: PriceField;
  a: string;
  b: string;
  differenceAbs: string;
  /** |a - b| relative to the smaller price, in basis points (4 decimals, rounded down) */
  differenceBps: string | null;
  exceedsBps: boolean;
  /** true: the difference is larger than toleranceTicks x tickSize; null: the tick size is unknown, so the floor is not applied */
  exceedsTicks: boolean | null;
  beyondTolerance: boolean;
}
export interface ReconciliationResult {
  verdict: ReconciliationVerdict;
  /** NOT_COMPARABLE: why; DIVERGENT: which fields; MATCH: empty */
  reasons: string[];
  policy: typeof RECONCILIATION_POLICY_VERSION;
  freshnessPolicy: typeof FRESHNESS_POLICY_VERSION;
  instrument: string | null;
  kind: ReconciliationKind | null;
  intervalSeconds: number | null;
  toleranceBps: number;
  toleranceTicks: number;
  /** the tick size used for the floor; null: unknown, the basis-point rule decided alone */
  tickSize: string | null;
  maxSkewSeconds: number | null;
  skewSeconds: number | null;
  /** every price both sides hold, compared. Informative when the verdict is NOT_COMPARABLE: the verdict, not this list, says whether the comparison is meaningful. */
  fields: FieldComparison[];
  a: ReconciliationSide | null;
  b: ReconciliationSide | null;
  evaluatedAt: string;
}
export interface ReconcileContext { now: Date; calendar: ExchangeCalendar; /** the instrument's tick size, when the instrument reference has one */ tickSize?: string | number | null }

const isClass = (v: unknown): v is MdProvenance => typeof v === "string" && (MD_PROVENANCE as readonly string[]).includes(v);
const absBig = (x: bigint): bigint => (x < 0n ? -x : x);
/** A scaled (1e-8) integer back to a canonical decimal string. */
function unscaled(v: bigint): string {
  const s = absBig(v).toString().padStart(9, "0"), int = s.slice(0, -8), frac = s.slice(-8).replace(/0+$/, "");
  return `${v < 0n ? "-" : ""}${int}${frac ? `.${frac}` : ""}`;
}
const isoOrNull = (v: string | null | undefined): string | null => { if (typeof v !== "string") return null; const t = Date.parse(v); return Number.isFinite(t) ? new Date(t).toISOString() : null; };
/** A valid POSITIVE price as a canonical decimal; null when absent; "INVALID" when supplied but not a positive decimal. */
function price(v: string | number | null | undefined): string | null | "INVALID" {
  if (v === null || v === undefined) return null;
  const d = toDecimal(v);
  return d.ok && scaled(d.value) > 0n ? d.value : "INVALID";
}

function sideOf(o: ProviderObservation, label: "a" | "b", ctx: ReconcileContext, reasons: string[]): ReconciliationSide {
  const values: Record<PriceField, string | null> = { last: null, open: null, high: null, low: null, close: null };
  for (const f of PRICE_FIELDS) {
    const p = price(o.values[f]);
    if (p === "INVALID") reasons.push(`${label}:invalid_${f}`); else values[f] = p;
  }
  const dataTime = isoOrNull(o.dataTime), fk = freshnessKindFor(o.kind, o.intervalSeconds ?? null);
  const cls = o.provenance?.class;
  return {
    provider: o.provider, instrument: o.instrument,
    provenance: { class: isClass(cls) ? cls : "UNSTATED", store: o.provenance?.store ?? "caller", ref: o.provenance?.ref ?? null },
    dataTime, receivedAt: isoOrNull(o.receivedAt),
    values, freshness: fk ? assessFreshness({ kind: fk, asOf: dataTime, now: ctx.now, calendar: ctx.calendar }) : null,
  };
}

/**
 * Reconciles two providers' observations of one instrument. `a` and `b` are reported in the order given (callers that want a stable order sort the providers first).
 * Never throws on observation content: anything unusable is a reason, and the verdict is NOT_COMPARABLE.
 */
export function reconcileProviders(a: ProviderObservation | null, b: ProviderObservation | null, ctx: ReconcileContext): ReconciliationResult {
  const reasons: string[] = [];
  const sa = a ? sideOf(a, "a", ctx, reasons) : null, sb = b ? sideOf(b, "b", ctx, reasons) : null;
  if (!a) reasons.push("a:missing");
  if (!b) reasons.push("b:missing");
  const first = a ?? b, kind = first?.kind ?? null, interval = kind === "BAR" ? (first?.intervalSeconds ?? null) : null;
  const t = ctx.tickSize === null || ctx.tickSize === undefined ? null : price(ctx.tickSize), tickSize = t === "INVALID" ? null : t;
  const maxSkewSeconds = kind ? RECONCILIATION_POLICY.maxSkewSeconds[kind] : null;
  let skewSeconds: number | null = null;
  const fields: FieldComparison[] = [];

  if (a && b && sa && sb) {
    if (a.provider.trim().toLowerCase() === b.provider.trim().toLowerCase()) reasons.push("same_provider");
    if (a.instrument !== b.instrument) reasons.push("instrument_differs");
    if (a.kind !== b.kind) reasons.push("kind_differs");
    else if (a.kind === "BAR" && (a.intervalSeconds ?? null) !== (b.intervalSeconds ?? null)) reasons.push("interval_differs");
    if (sa.provenance.class !== "UNSTATED" && sb.provenance.class !== "UNSTATED" && sa.provenance.class !== sb.provenance.class) reasons.push(`provenance_differs:${sa.provenance.class}/${sb.provenance.class}`);
    if (sa.dataTime && sb.dataTime) {
      skewSeconds = Math.abs(Date.parse(sa.dataTime) - Date.parse(sb.dataTime)) / 1000;
      if (a.kind === b.kind && skewSeconds > RECONCILIATION_POLICY.maxSkewSeconds[a.kind]) reasons.push("data_times_too_far_apart");
    }
  }
  for (const [label, o, s] of [["a", a, sa], ["b", b, sb]] as const) {
    if (!o || !s) continue;
    if (s.provenance.class === "FIXTURE" || s.provenance.class === "SIMULATED") reasons.push(`${label}:${s.provenance.class.toLowerCase()}_never_reconciled`);
    if (!s.dataTime) reasons.push(`${label}:no_data_time`);
    if (o.kind === "BAR") {
      const n = o.intervalSeconds;
      if (typeof n !== "number" || !Number.isInteger(n) || n <= 0) reasons.push(`${label}:no_interval`);
      else if (s.dataTime && Date.parse(s.dataTime) + n * 1000 > ctx.now.getTime()) reasons.push(`${label}:bar_not_complete`);
    }
    if (!s.freshness) { if (!reasons.includes("no_freshness_rule")) reasons.push("no_freshness_rule"); }
    else if (s.freshness.state !== "FRESH") reasons.push(`${label}:freshness_${s.freshness.state.toLowerCase()}`);
    const required: PriceField = o.kind === "BAR" ? "close" : "last";
    if (s.values[required] === null && !reasons.includes(`${label}:invalid_${required}`)) reasons.push(`${label}:no_${required}`);
  }

  if (sa && sb && kind) {
    const compared: readonly PriceField[] = kind === "BAR" ? ["open", "high", "low", "close"] : ["last"];
    for (const f of compared) {
      const x = sa.values[f], y = sb.values[f];
      if (x === null || y === null) continue;
      const diff = absBig(scaled(x) - scaled(y));
      const exceedsBps = exceedsToleranceBps(x, y, RECONCILIATION_POLICY.toleranceBps);
      const exceedsTicks = tickSize === null ? null : diff > scaled(tickSize) * BigInt(RECONCILIATION_POLICY.toleranceTicks);
      fields.push({ field: f, a: x, b: y, differenceAbs: unscaled(diff), differenceBps: differenceBps(x, y), exceedsBps, exceedsTicks, beyondTolerance: exceedsBps && exceedsTicks !== false });
    }
  }

  const base = {
    policy: RECONCILIATION_POLICY_VERSION, freshnessPolicy: FRESHNESS_POLICY_VERSION, instrument: first?.instrument ?? null, kind, intervalSeconds: interval,
    toleranceBps: RECONCILIATION_POLICY.toleranceBps, toleranceTicks: RECONCILIATION_POLICY.toleranceTicks, tickSize, maxSkewSeconds, skewSeconds, fields, a: sa, b: sb, evaluatedAt: ctx.now.toISOString(),
  } as const;
  if (reasons.length > 0) return { ...base, verdict: "NOT_COMPARABLE", reasons };
  const beyond = fields.filter((f) => f.beyondTolerance);
  // no reason and nothing compared cannot happen (the required price is present on both sides), but a verdict of MATCH must never rest on an empty comparison
  if (fields.length === 0) return { ...base, verdict: "NOT_COMPARABLE", reasons: ["nothing_compared"] };
  return beyond.length > 0 ? { ...base, verdict: "DIVERGENT", reasons: beyond.map((f) => `${f.field}_beyond_tolerance`) } : { ...base, verdict: "MATCH", reasons: [] };
}
