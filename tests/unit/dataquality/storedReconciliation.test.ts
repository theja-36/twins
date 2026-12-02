/**
 * Step 45 (GR-01 / DI-16): the data-quality check over STORED observations, its place in the data-quality read (GET /admin/data-quality) and its ops alert. SYNTHETIC rows only; the database is a
 * stand-in that returns prepared rows and counts the reads (the SQL itself runs against PostgreSQL only in an integration test). No provider, no network.
 */
import { describe, expect, it } from "vitest";
import { evaluateOpsAlerts, OPS_ALERT_RULES, RULE } from "../../../packages/shared/src/ops/alertRules";
import {
  ONLY_ONE_PROVIDER, reconcileStoredObservations, reconciliationFactsOf, selectStoredPairs, storedProviderReconciliation, storedReconciliationUnreadable, STORED_RECONCILIATION_LIMITS, timeframeSeconds,
  type StoredObservationRow,
} from "../../../packages/dataquality/src/storedReconciliation";
import * as dataquality from "../../../packages/dataquality/src/index";
import { feedQualityView } from "../../../apps/api/src/feedAnalytics";
import { AdminDataQualityRelay } from "../../../frontend/src/bff/schemas.feedAnalytics";

const NOW = new Date("2026-11-27T04:50:00Z"), calendar = { holidays: new Set<string>(), configured: false }, ctx = { now: NOW, calendar }; // Friday 10:20 IST
let seq = 0;
const row = (source: string, observedAt: string, close: number, o: Partial<StoredObservationRow> = {}): StoredObservationRow => ({
  id: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`, instrument: "NSE:NIFTY 50", tickSize: "0.05", source, timeframe: "15m", observedAt, receivedAt: null,
  open: String(close - 10), high: String(close + 5), low: String(close - 15), close: String(close), ...o,
});
const T0430 = "2026-11-27T04:30:00.000Z", T0415 = "2026-11-27T04:15:00.000Z", T0400 = "2026-11-27T04:00:00.000Z", T0445 = "2026-11-27T04:45:00.000Z";

describe("the package", () => {
  it("exports the reconciliation beside the existing assessments (what the API and the scheduler import as @twins/dataquality)", () => {
    for (const name of ["reconcileProviders", "RECONCILIATION_POLICY", "RECONCILIATION_POLICY_VERSION", "storedProviderReconciliation", "storedReconciliationUnreadable", "reconciliationFactsOf", "reconcileStoredObservations", "summarizeAssessment", "assessMarketObservation"]) expect((dataquality as Record<string, unknown>)[name], name).toBeDefined();
  });
});

describe("timeframes and the choice of the pair", () => {
  it("timeframeSeconds reads minute, hour and day bars; a tick is not a bar", () => {
    expect(["15m", "1m", "1h", "1d", "tick", "", "15", "0m"].map(timeframeSeconds)).toEqual([900, 60, 3600, 86_400, null, null, null, null]);
  });
  it("one provider yields no pair; two providers are paired on the newest COMPLETE bar both hold", () => {
    expect(selectStoredPairs([row("kite", T0430, 24150), row("kite", T0415, 24140)], NOW)).toEqual([]);
    const pairs = selectStoredPairs([row("upstox", T0445, 24161), row("kite", T0445, 24160), row("upstox", T0430, 24151), row("kite", T0430, 24150), row("kite", T0415, 24140)], NOW);
    expect(pairs).toHaveLength(1); // the 04:45 bar is still forming at 04:50: it is not the pair
    expect(pairs[0]).toMatchObject({ instrument: "NSE:NIFTY 50", timeframe: "15m", tickSize: "0.05", a: { provider: "kite", kind: "BAR", intervalSeconds: 900, dataTime: T0430, values: { close: "24150" }, provenance: { store: "market_observations" } }, b: { provider: "upstox", dataTime: T0430, values: { close: "24151" } } });
    expect(pairs[0]!.a.provenance?.ref).toMatch(/^market_observations:[0-9a-f-]{36}$/);
  });
  it("a lagging provider: the pair is the newest bar BOTH hold; with no bar in common each provider's newest complete bar is reported", () => {
    const lag = selectStoredPairs([row("kite", T0430, 24150), row("kite", T0415, 24140), row("upstox", T0415, 24141)], NOW);
    expect(lag.map((p) => [p.a.dataTime, p.b.dataTime])).toEqual([[T0415, T0415]]);
    const apart = selectStoredPairs([row("kite", T0430, 24150), row("upstox", T0400, 24100)], NOW);
    expect(apart.map((p) => [p.a.dataTime, p.b.dataTime])).toEqual([[T0430, T0400]]);
  });
  it("three providers give three pairs in name order; instruments and timeframes are never mixed", () => {
    const rows = [row("zeta", T0430, 24150), row("kite", T0430, 24150), row("upstox", T0430, 24150), row("kite", T0430, 52000, { instrument: "NSE:NIFTY BANK" }), row("upstox", T0430, 52000, { instrument: "NSE:NIFTY BANK", timeframe: "5m" })];
    expect(selectStoredPairs(rows, NOW).map((p) => `${p.instrument}|${p.timeframe}|${p.a.provider}~${p.b.provider}`)).toEqual(["NSE:NIFTY 50|15m|kite~upstox", "NSE:NIFTY 50|15m|kite~zeta", "NSE:NIFTY 50|15m|upstox~zeta"]);
  });
});

describe("the report: NOT_AVAILABLE is never a pass", () => {
  it("nothing stored, one provider, or no instrument held by two providers: NOT_AVAILABLE with the reason, no pair, no count", () => {
    const none = reconcileStoredObservations([], [], ctx);
    expect(none).toMatchObject({ policy: "provider-reconciliation-v1", freshnessPolicy: "freshness-policy-v1", asOf: NOW.toISOString(), state: "NOT_AVAILABLE", store: "market_observations", lookbackHours: 120, providers: [], toleranceBps: 50, toleranceTicks: 1, counts: { pairs: 0, match: 0, divergent: 0, notComparable: 0 }, pairs: [] });
    expect(none.reason).toMatch(/^NOT_AVAILABLE: no provider's observations are stored/);
    const one = reconcileStoredObservations([row("kite", T0430, 24150)], ["kite"], ctx);
    expect(one).toMatchObject({ state: "NOT_AVAILABLE", providers: ["kite"], pairs: [] }); expect(one.reason.startsWith("NOT_AVAILABLE: only one provider is connected")).toBe(true); expect(one.reason.startsWith(ONLY_ONE_PROVIDER)).toBe(true);
    const apart = reconcileStoredObservations([row("kite", T0430, 24150), row("upstox", T0430, 52000, { instrument: "NSE:NIFTY BANK" })], ["upstox", "kite"], ctx);
    expect(apart).toMatchObject({ state: "NOT_AVAILABLE", providers: ["kite", "upstox"], pairs: [] }); expect(apart.reason).toMatch(/no instrument has stored observations from two providers/);
    expect(storedReconciliationUnreadable(NOW)).toMatchObject({ state: "NOT_AVAILABLE", reason: "NOT_AVAILABLE: the stored observations could not be read", providers: [], pairs: [] });
  });
  it("MATCH only when every pair matches; a DIVERGENT pair comes first and names both providers; a pair that cannot be compared keeps the report from reading MATCH", () => {
    const match = reconcileStoredObservations([row("kite", T0430, 24150), row("upstox", T0430, 24151)], ["kite", "upstox"], ctx);
    expect(match).toMatchObject({ state: "MATCH", counts: { pairs: 1, match: 1, divergent: 0, notComparable: 0 }, reason: "all 1 provider pair(s) are within the tolerance" });
    expect(match.pairs[0]).toMatchObject({ verdict: "MATCH", tickSize: "0.05", a: { provider: "kite", dataTime: T0430, freshness: { state: "FRESH" } }, b: { provider: "upstox", dataTime: T0430 } });
    const rows = [row("kite", T0430, 24150), row("upstox", T0430, 24151), row("kite", T0430, 52000, { instrument: "NSE:NIFTY BANK" }), row("upstox", T0430, 52700, { instrument: "NSE:NIFTY BANK" }), row("kite", T0430, 800, { instrument: "NSE:SBIN" }), row("upstox", T0400, 800, { instrument: "NSE:SBIN" })];
    const mixed = reconcileStoredObservations(rows, ["kite", "upstox"], ctx);
    expect(mixed).toMatchObject({ state: "DIVERGENT", counts: { pairs: 3, match: 1, divergent: 1, notComparable: 1 } }); expect(mixed.reason).toMatch(/^1 of 3 provider pair\(s\) differ by more than the tolerance; neither provider is taken as the truth$/);
    expect(mixed.pairs.map((p) => `${p.verdict}:${p.instrument}`)).toEqual(["DIVERGENT:NSE:NIFTY BANK", "NOT_COMPARABLE:NSE:SBIN", "MATCH:NSE:NIFTY 50"]);
    expect(mixed.pairs[0]).toMatchObject({ a: { provider: "kite", values: { close: "52000" } }, b: { provider: "upstox", values: { close: "52700" } } });
    const partial = reconcileStoredObservations(rows.filter((r) => r.instrument !== "NSE:NIFTY BANK"), ["kite", "upstox"], ctx);
    expect(partial).toMatchObject({ state: "NOT_COMPARABLE", counts: { pairs: 2, match: 1, divergent: 0, notComparable: 1 } }); expect(partial.pairs[0]!.reasons).toEqual(["data_times_too_far_apart", "b:freshness_stale"]);
  });
  it("daily bars from two providers are reported NOT_COMPARABLE (freshness-policy-v1 has no rule for them), never MATCH", () => {
    const d = "2026-11-26T00:00:00.000Z", r = reconcileStoredObservations([row("kite", d, 24150, { timeframe: "1d" }), row("yahoo-finance", d, 24150, { timeframe: "1d" })], ["kite", "yahoo-finance"], ctx);
    expect(r).toMatchObject({ state: "NOT_COMPARABLE", counts: { pairs: 1, notComparable: 1 } }); expect(r.pairs[0]).toMatchObject({ verdict: "NOT_COMPARABLE", reasons: ["no_freshness_rule"], intervalSeconds: 86_400 });
  });
  it("the report is bounded: counts cover every pair, the list at most 50", () => {
    const rows = Array.from({ length: 60 }, (_, i) => [row("kite", T0430, 100 + i, { instrument: `NSE:S${String(i).padStart(2, "0")}` }), row("upstox", T0430, 100 + i, { instrument: `NSE:S${String(i).padStart(2, "0")}` })]).flat();
    const r = reconcileStoredObservations(rows, ["kite", "upstox"], ctx);
    expect(r.counts).toEqual({ pairs: 60, match: 60, divergent: 0, notComparable: 0 }); expect(r.pairs).toHaveLength(STORED_RECONCILIATION_LIMITS.maxPairs);
  });
});

describe("the read (a stand-in database)", () => {
  const db = (answers: unknown[]) => { const calls: unknown[] = []; return { calls, execute: (async (q: unknown) => { calls.push(q); const a = answers[calls.length - 1]; if (a instanceof Error) throw a; return { rows: a }; }) as never }; };
  it("with one provider only the list of sources is read: NOT_AVAILABLE, and the observations are never fetched", async () => {
    const d = db([[{ source: "yahoo-finance" }]]);
    const r = await storedProviderReconciliation(d, ctx);
    expect(d.calls).toHaveLength(1); expect(r.state).toBe("NOT_AVAILABLE"); expect(r.reason).toBe("NOT_AVAILABLE: only one provider is connected (every stored observation of the last 5 days comes from yahoo-finance)");
    const empty = db([[]]); expect((await storedProviderReconciliation(empty, ctx)).state).toBe("NOT_AVAILABLE"); expect(empty.calls).toHaveLength(1);
  });
  it("with two providers the rows are mapped as stored (exact decimal strings, the row's own time, a row reference) and reconciled", async () => {
    const stored = (source: string, close: string) => ({ id: `00000000-0000-4000-8000-00000000000${source === "kite" ? 1 : 2}`, exchange: "NSE", symbol: "NIFTY 50", tick_size: "0.05", source, timeframe: "15m", observed_at: new Date(T0430), received_at: new Date("2026-11-27T04:45:03Z"), open: "24100.00", high: "24160.00", low: "24090.00", close });
    const d = db([[{ source: "kite" }, { source: "upstox" }], [stored("upstox", "24400.00"), stored("kite", "24150.00"), { ...stored("kite", "1"), observed_at: "not a time" }]]);
    const r = await storedProviderReconciliation(d, ctx);
    expect(d.calls).toHaveLength(2); expect(r).toMatchObject({ state: "DIVERGENT", providers: ["kite", "upstox"], counts: { pairs: 1, divergent: 1 } });
    expect(r.pairs[0]).toMatchObject({ verdict: "DIVERGENT", reasons: ["close_beyond_tolerance"], instrument: "NSE:NIFTY 50", tickSize: "0.05",
      a: { provider: "kite", dataTime: T0430, receivedAt: "2026-11-27T04:45:03.000Z", values: { open: "24100", close: "24150" }, provenance: { class: "UNSTATED", store: "market_observations", ref: "market_observations:00000000-0000-4000-8000-000000000001" } },
      b: { provider: "upstox", values: { close: "24400" } } });
  });
  it("a failed read rejects: the caller reports it as NOT_AVAILABLE (never as a pass)", async () => {
    await expect(storedProviderReconciliation(db([new Error("connection refused")]), ctx)).rejects.toThrow("connection refused");
  });
});

describe("the ops alert ops.data.provider_divergence", () => {
  const base = { now: NOW.getTime(), components: [], queues: [], schedules: [], budgets: [], backup: { exported: true, lastOkAt: "2026-11-27T01:00:00Z", lastAttemptOk: true }, redisOk: true };
  const report = reconcileStoredObservations([row("kite", T0430, 24150), row("upstox", T0430, 24151), row("kite", T0430, 52000, { instrument: "NSE:NIFTY BANK" }), row("upstox", T0430, 52700, { instrument: "NSE:NIFTY BANK" }), row("kite", T0430, 800, { instrument: "NSE:SBIN" }), row("upstox", T0400, 800, { instrument: "NSE:SBIN" })], ["kite", "upstox"], ctx);
  it("is declared in the style of ops.data.feed_stale: a WARNING, delivered, with texts inside the Operations Centre's bounds", () => {
    const r = RULE["ops.data.provider_divergence"]!;
    expect(r).toMatchObject({ severity: "WARNING", external: true, cooldownMs: RULE["ops.data.feed_stale"]!.cooldownMs }); expect(OPS_ALERT_RULES.map((x) => x.id)).toContain("ops.data.provider_divergence");
    expect(r.trigger.length).toBeLessThanOrEqual(300); expect(r.threshold.length).toBeLessThanOrEqual(200); expect(r.resolution.length).toBeLessThanOrEqual(200); expect(r.trigger).toMatch(/provider-reconciliation-v1/);
  });
  it("the facts name both providers of every reported pair; only the DIVERGENT pair raises, with numbers and identifiers only", () => {
    const facts = reconciliationFactsOf(report);
    expect(facts.map((f) => `${f.verdict}:${f.instrument}:${f.providerA}~${f.providerB}`)).toEqual(["DIVERGENT:NSE:NIFTY BANK:kite~upstox", "NOT_COMPARABLE:NSE:SBIN:kite~upstox", "MATCH:NSE:NIFTY 50:kite~upstox"]);
    // the bar's four prices all differ by 700; the LOW has the smallest base (51985), so the largest relative difference: 700 / 51985 = 134.6542 bps
    expect(facts[0]).toEqual({ instrument: "NSE:NIFTY BANK", kind: "BAR_900s", providerA: "kite", providerB: "upstox", verdict: "DIVERGENT", field: "low", differenceBps: 134.6542, toleranceBps: 50, dataTime: T0430, policy: "provider-reconciliation-v1" });
    const out = evaluateOpsAlerts({ ...base, reconciliation: facts });
    expect(out).toEqual([{ ruleId: "ops.data.provider_divergence", subject: "NSE:NIFTY_BANK/BAR_900s/kite/upstox", severity: "WARNING",
      summary: "Two market-data providers disagree about the same instrument beyond the reconciliation tolerance (provider-reconciliation-v1). Neither is taken as correct.",
      details: { instrument: "NSE:NIFTY BANK", kind: "BAR_900s", providerA: "kite", providerB: "upstox", field: "low", differenceBps: 134.6542, toleranceBps: 50, dataTime: T0430 } }]);
    expect(out[0]!.subject).toMatch(/^[A-Za-z0-9_.:/-]{1,120}$/); expect(out[0]!.summary.length).toBeLessThanOrEqual(240);
  });
  it("one provider, nothing stored, an unreadable store, agreement or a pair that cannot be compared raise nothing", () => {
    for (const r of [reconcileStoredObservations([], ["kite"], ctx), reconcileStoredObservations([], [], ctx), storedReconciliationUnreadable(NOW)]) { expect(reconciliationFactsOf(r)).toEqual([]); expect(evaluateOpsAlerts({ ...base, reconciliation: reconciliationFactsOf(r) })).toEqual([]); }
    expect(evaluateOpsAlerts({ ...base, reconciliation: reconciliationFactsOf(report).filter((f) => f.verdict !== "DIVERGENT") })).toEqual([]);
    expect(evaluateOpsAlerts(base)).toEqual([]);
  });
});

describe("the data-quality read (GET /admin/data-quality)", () => {
  it("carries the stored reconciliation through the BFF's strict relay schema, both sides intact; the feed-file statement is unchanged", () => {
    const report = reconcileStoredObservations([row("kite", T0430, 24150), row("upstox", T0430, 24400)], ["kite", "upstox"], ctx);
    const view = feedQualityView(null, NOW, calendar, report), p = AdminDataQualityRelay.safeParse(view);
    expect(p.success, JSON.stringify(p.success ? null : p.error.issues).slice(0, 600)).toBe(true);
    if (!p.success) return;
    expect(p.data.reconciliation).toMatchObject({ state: "SINGLE_SOURCE", status: "BLOCKED_EXTERNAL_DEPENDENCY" });
    expect(p.data.reconciliation.stored).toMatchObject({ policy: "provider-reconciliation-v1", state: "DIVERGENT", providers: ["kite", "upstox"], counts: { pairs: 1, divergent: 1 } });
    expect(p.data.reconciliation.stored?.pairs[0]).toMatchObject({ verdict: "DIVERGENT", a: { provider: "kite", dataTime: T0430, provenance: { class: "UNSTATED", store: "market_observations" }, values: { close: "24150" }, freshness: { state: "FRESH" } }, b: { provider: "upstox", values: { close: "24400" } } });
  });
  it("one provider reads NOT_AVAILABLE through the relay; a caller without the reader gets null; an older response without the field still parses", () => {
    const one = AdminDataQualityRelay.parse(feedQualityView(null, NOW, calendar, reconcileStoredObservations([], ["yahoo-finance"], ctx)));
    expect(one.reconciliation.stored).toMatchObject({ state: "NOT_AVAILABLE", pairs: [] }); expect(one.reconciliation.stored?.reason).toMatch(/^NOT_AVAILABLE: only one provider is connected/);
    const bare = feedQualityView(null, NOW, calendar); expect(bare.reconciliation.stored).toBeNull(); expect(AdminDataQualityRelay.parse(bare).reconciliation.stored).toBeNull();
    const { stored: _old, ...older } = bare.reconciliation; void _old;
    expect(AdminDataQualityRelay.parse({ ...bare, reconciliation: older }).reconciliation.stored).toBeUndefined();
  });
});
