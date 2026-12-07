/**
 * Step 45 (GR-01 / DI-16): the data-quality CHECK that runs `provider-reconciliation-v1` over observations TWINS ALREADY HOLDS. It reads `market_observations` (platform market data: one row per
 * instrument, source, timeframe and bar time) and compares two sources only where both have stored rows for the same instrument and timeframe. It calls NO provider and writes NOTHING: the result is
 * computed on every read, so there is no table and no migration.
 *
 * What a reader may conclude:
 *  - NOT_AVAILABLE   the check did not run: no stored observations, only one provider, no instrument held by two providers, or the store could not be read. NEVER a pass;
 *  - DIVERGENT       at least one pair is beyond the tolerance (both sides are reported; neither is the truth);
 *  - NOT_COMPARABLE  no pair diverges, but at least one pair could not be compared (stale, not aligned, no freshness rule ...);
 *  - MATCH           every pair was compared and every pair is within the tolerance.
 *
 * The pair compared for an instrument and timeframe is the NEWEST COMPLETE bar that BOTH providers hold; when they hold no bar in common, each provider's newest complete bar is reported and the
 * verdict is NOT_COMPARABLE (different moments are not a disagreement). `selectStoredPairs` and `reconcileStoredObservations` are pure (rows in, report out); `storedProviderReconciliation` only reads.
 */
import { sql } from "drizzle-orm";
import { FRESHNESS_POLICY_VERSION, type ExchangeCalendar, type ProviderReconciliationFacts } from "@twins/shared";
import type { Db } from "./db";
import { RECONCILIATION_POLICY, RECONCILIATION_POLICY_VERSION, reconcileProviders, type ProviderObservation, type ReconciliationResult } from "./reconciliation";

export const STORED_RECONCILIATION_STORE = "market_observations";
/** How far back stored observations are read (covers a long weekend), and the bounds of one read and one report. */
export const STORED_RECONCILIATION_LIMITS = Object.freeze({ lookbackHours: 120, maxRows: 4000, maxProviders: 20, maxPairs: 50 } as const);
/** The exact words for the one-provider case: a missing second provider is never a pass. */
export const ONLY_ONE_PROVIDER = "NOT_AVAILABLE: only one provider is connected";

/** One stored observation, as read (numeric columns arrive as exact decimal strings). */
export interface StoredObservationRow {
  id: string;
  /** "EXCHANGE:SYMBOL" from the instruments table */
  instrument: string;
  tickSize: string | null;
  source: string;
  timeframe: string;
  /** the source's own time for the bar (its start), ISO */
  observedAt: string;
  receivedAt: string | null;
  open: string | null; high: string | null; low: string | null; close: string | null;
}
export type StoredReconciliationState = "NOT_AVAILABLE" | "MATCH" | "DIVERGENT" | "NOT_COMPARABLE";
export interface StoredReconciliationReport {
  policy: typeof RECONCILIATION_POLICY_VERSION;
  freshnessPolicy: typeof FRESHNESS_POLICY_VERSION;
  asOf: string;
  state: StoredReconciliationState;
  reason: string;
  store: typeof STORED_RECONCILIATION_STORE;
  lookbackHours: number;
  /** every source with a stored observation in the window */
  providers: string[];
  toleranceBps: number;
  toleranceTicks: number;
  /** over ALL pairs, including those beyond the report's bound */
  counts: { pairs: number; match: number; divergent: number; notComparable: number };
  /** DIVERGENT first, then NOT_COMPARABLE, then MATCH; at most STORED_RECONCILIATION_LIMITS.maxPairs */
  pairs: ReconciliationResult[];
}

/** "15m" -> 900, "1h" -> 3600, "1d" -> 86400; null for anything else (a tick is not a bar). */
export function timeframeSeconds(timeframe: string): number | null {
  const m = /^(\d{1,4})(m|h|d)$/.exec(timeframe);
  if (!m) return null;
  const n = Number(m[1]) * (m[2] === "m" ? 60 : m[2] === "h" ? 3600 : 86_400);
  return n > 0 ? n : null;
}

const observationOf = (r: StoredObservationRow, intervalSeconds: number | null): ProviderObservation => ({
  provider: r.source, instrument: r.instrument, kind: "BAR", intervalSeconds, dataTime: r.observedAt, receivedAt: r.receivedAt,
  values: { open: r.open, high: r.high, low: r.low, close: r.close },
  provenance: { store: STORED_RECONCILIATION_STORE, ref: `${STORED_RECONCILIATION_STORE}:${r.id}` }, // the table records no provenance class: reported as UNSTATED, never assumed LIVE
});

export interface StoredPair { instrument: string; timeframe: string; tickSize: string | null; a: ProviderObservation; b: ProviderObservation }
/**
 * PURE. Groups rows by instrument and timeframe; for every two sources of a group (in name order) picks the newest complete bar both hold, else each source's newest complete bar (else its newest row).
 * A group with one source yields nothing: there is nothing to compare it with.
 */
export function selectStoredPairs(rows: readonly StoredObservationRow[], now: Date): StoredPair[] {
  const groups = new Map<string, Map<string, StoredObservationRow[]>>();
  for (const r of rows) {
    const key = `${r.instrument}\u0000${r.timeframe}`, bySource = groups.get(key) ?? new Map<string, StoredObservationRow[]>();
    bySource.set(r.source, [...(bySource.get(r.source) ?? []), r]); groups.set(key, bySource);
  }
  const out: StoredPair[] = [];
  for (const key of [...groups.keys()].sort()) {
    const bySource = groups.get(key)!, sources = [...bySource.keys()].sort();
    if (sources.length < 2) continue;
    const any = bySource.get(sources[0]!)![0]!, interval = timeframeSeconds(any.timeframe);
    const complete = (r: StoredObservationRow): boolean => interval === null || Date.parse(r.observedAt) + interval * 1000 <= now.getTime();
    const newestFirst = (s: string): StoredObservationRow[] => [...bySource.get(s)!].sort((x, y) => Date.parse(y.observedAt) - Date.parse(x.observedAt));
    for (let i = 0; i < sources.length; i++) for (let j = i + 1; j < sources.length; j++) {
      const ra = newestFirst(sources[i]!), rb = newestFirst(sources[j]!), timesB = new Map(rb.filter(complete).map((r) => [Date.parse(r.observedAt), r] as const));
      const common = ra.filter(complete).find((r) => timesB.has(Date.parse(r.observedAt)));
      const pa = common ?? ra.find(complete) ?? ra[0]!, pb = common ? timesB.get(Date.parse(common.observedAt))! : (rb.find(complete) ?? rb[0]!);
      out.push({ instrument: any.instrument, timeframe: any.timeframe, tickSize: pa.tickSize ?? pb.tickSize, a: observationOf(pa, interval), b: observationOf(pb, interval) });
    }
  }
  return out;
}

const RANK: Record<ReconciliationResult["verdict"], number> = { DIVERGENT: 0, NOT_COMPARABLE: 1, MATCH: 2 };
const head = (now: Date) => ({
  policy: RECONCILIATION_POLICY_VERSION, freshnessPolicy: FRESHNESS_POLICY_VERSION, asOf: now.toISOString(), store: STORED_RECONCILIATION_STORE, lookbackHours: STORED_RECONCILIATION_LIMITS.lookbackHours,
  toleranceBps: RECONCILIATION_POLICY.toleranceBps, toleranceTicks: RECONCILIATION_POLICY.toleranceTicks,
} as const);
const NONE = { pairs: 0, match: 0, divergent: 0, notComparable: 0 } as const;

/** PURE. The report for a set of stored rows and the sources seen in the window. */
export function reconcileStoredObservations(rows: readonly StoredObservationRow[], providers: readonly string[], ctx: { now: Date; calendar: ExchangeCalendar }): StoredReconciliationReport {
  const names = [...new Set(providers)].sort().slice(0, STORED_RECONCILIATION_LIMITS.maxProviders);
  const none = (reason: string): StoredReconciliationReport => ({ ...head(ctx.now), state: "NOT_AVAILABLE", reason, providers: names, counts: { ...NONE }, pairs: [] });
  const days = STORED_RECONCILIATION_LIMITS.lookbackHours / 24;
  if (names.length === 0) return none(`NOT_AVAILABLE: no provider's observations are stored for the last ${days} days`);
  if (names.length === 1) return none(`${ONLY_ONE_PROVIDER} (every stored observation of the last ${days} days comes from ${names[0]})`);
  const pairs = selectStoredPairs(rows, ctx.now);
  if (pairs.length === 0) return none("NOT_AVAILABLE: no instrument has stored observations from two providers for the same timeframe");
  const results = pairs.map((p) => reconcileProviders(p.a, p.b, { now: ctx.now, calendar: ctx.calendar, tickSize: p.tickSize }))
    .sort((x, y) => RANK[x.verdict] - RANK[y.verdict] || (x.instrument ?? "").localeCompare(y.instrument ?? "") || (x.intervalSeconds ?? 0) - (y.intervalSeconds ?? 0) || (x.a?.provider ?? "").localeCompare(y.a?.provider ?? "") || (x.b?.provider ?? "").localeCompare(y.b?.provider ?? ""));
  const n = (v: ReconciliationResult["verdict"]): number => results.filter((r) => r.verdict === v).length;
  const counts = { pairs: results.length, match: n("MATCH"), divergent: n("DIVERGENT"), notComparable: n("NOT_COMPARABLE") };
  const state: StoredReconciliationState = counts.divergent > 0 ? "DIVERGENT" : counts.notComparable > 0 ? "NOT_COMPARABLE" : "MATCH";
  const reason = state === "DIVERGENT" ? `${counts.divergent} of ${counts.pairs} provider pair(s) differ by more than the tolerance; neither provider is taken as the truth`
    : state === "NOT_COMPARABLE" ? `${counts.notComparable} of ${counts.pairs} provider pair(s) could not be compared (see each pair's reasons); ${counts.match} matched`
      : `all ${counts.pairs} provider pair(s) are within the tolerance`;
  return { ...head(ctx.now), state, reason, providers: names, counts, pairs: results.slice(0, STORED_RECONCILIATION_LIMITS.maxPairs) };
}

/** The report when the store could not be read: the check did not run, which is NOT_AVAILABLE and never a pass. */
export function storedReconciliationUnreadable(now: Date): StoredReconciliationReport {
  return { ...head(now), state: "NOT_AVAILABLE", reason: "NOT_AVAILABLE: the stored observations could not be read", providers: [], counts: { ...NONE }, pairs: [] };
}

const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => { if (v === null || v === undefined) return null; const t = new Date(v as string | Date).getTime(); return Number.isFinite(t) ? new Date(t).toISOString() : null; };
const dec = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

/**
 * READ ONLY (two bounded SELECTs on market_observations, no provider call, no write). Rows are read only for an instrument and timeframe that two sources hold inside the window, so with one
 * provider the second query returns nothing.
 */
export async function storedProviderReconciliation(db: Pick<Db, "execute">, ctx: { now: Date; calendar: ExchangeCalendar }): Promise<StoredReconciliationReport> {
  const L = STORED_RECONCILIATION_LIMITS, from = new Date(ctx.now.getTime() - L.lookbackHours * 3600_000).toISOString(), to = ctx.now.toISOString();
  const sources = rowsOf(await db.execute(sql`select source from market_observations where observed_at >= ${from}::timestamptz and observed_at <= ${to}::timestamptz group by source order by source limit ${L.maxProviders}`))
    .map((r) => String(r["source"]).slice(0, 60));
  if (sources.length < 2) return reconcileStoredObservations([], sources, ctx);
  const raw = rowsOf(await db.execute(sql`
    select o.id, i.exchange, i.symbol, i.tick_size, o.source, o.timeframe, o.observed_at, o.received_at, o.open, o.high, o.low, o.close
      from market_observations o join instruments i on i.id = o.instrument_id
     where o.observed_at >= ${from}::timestamptz and o.observed_at <= ${to}::timestamptz
       and (o.instrument_id, o.timeframe) in (
             select m.instrument_id, m.timeframe from market_observations m
              where m.observed_at >= ${from}::timestamptz and m.observed_at <= ${to}::timestamptz
              group by m.instrument_id, m.timeframe having count(distinct m.source) >= 2)
     order by o.observed_at desc limit ${L.maxRows}`));
  const rows: StoredObservationRow[] = [];
  for (const r of raw) {
    const observedAt = iso(r["observed_at"]);
    if (!observedAt) continue;
    rows.push({ id: String(r["id"]), instrument: `${String(r["exchange"])}:${String(r["symbol"])}`.slice(0, 60), tickSize: dec(r["tick_size"]), source: String(r["source"]).slice(0, 60), timeframe: String(r["timeframe"]).slice(0, 12),
      observedAt, receivedAt: iso(r["received_at"]), open: dec(r["open"]), high: dec(r["high"]), low: dec(r["low"]), close: dec(r["close"]) });
  }
  return reconcileStoredObservations(rows, sources, ctx);
}

/**
 * The facts the ops alert rule `ops.data.provider_divergence` reads (packages/shared/src/ops/alertRules.ts): one per reported pair. Only a DIVERGENT pair raises an alert there;
 * the others travel so the evaluator can tell "compared and agreed" from "nothing to compare".
 */
export function reconciliationFactsOf(report: StoredReconciliationReport): ProviderReconciliationFacts[] {
  return report.pairs.flatMap((p) => {
    if (!p.a || !p.b || !p.instrument || !p.kind) return [];
    const worst = p.fields.filter((f) => f.beyondTolerance).sort((x, y) => Number(y.differenceBps ?? 0) - Number(x.differenceBps ?? 0))[0] ?? null;
    return [{ instrument: p.instrument, kind: p.kind === "BAR" ? `BAR_${p.intervalSeconds ?? "unknown"}s` : p.kind, providerA: p.a.provider, providerB: p.b.provider, verdict: p.verdict,
      field: worst?.field ?? null, differenceBps: worst?.differenceBps != null ? Number(worst.differenceBps) : null, toleranceBps: p.toleranceBps, dataTime: p.a.dataTime, policy: p.policy }];
  });
}
