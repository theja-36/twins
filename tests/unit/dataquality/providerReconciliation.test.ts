/**
 * Step 45 (GR-01 / DI-16): the PURE provider reconciliation, policy provider-reconciliation-v1. SYNTHETIC observations and times only: no provider, no file, no database.
 * Friday 27 November 2026, 10:30 IST (session open) unless a test says otherwise.
 */
import { describe, expect, it } from "vitest";
import { FRESHNESS_POLICY_VERSION } from "../../../packages/shared/src/ops/freshness";
import {
  freshnessKindFor, RECONCILIATION_POLICY, RECONCILIATION_POLICY_VERSION, reconcileProviders, type ProviderObservation,
} from "../../../packages/dataquality/src/reconciliation";

const NOW = new Date("2026-11-27T05:00:00Z"), calendar = { holidays: new Set<string>(), configured: false };
const ctx = { now: NOW, calendar };
const at = (secondsBeforeNow: number): string => new Date(NOW.getTime() - secondsBeforeNow * 1000).toISOString();
const quote = (provider: string, last: number | string | null, o: Partial<ProviderObservation> = {}): ProviderObservation => ({
  provider, instrument: "NSE:NIFTY 50", kind: "LAST_PRICE", dataTime: at(2), receivedAt: at(1), values: { last }, provenance: { class: "LIVE", store: "test", ref: `${provider}:1` }, ...o,
});
const bar = (provider: string, v: { open: number; high: number; low: number; close: number }, o: Partial<ProviderObservation> = {}): ProviderObservation => ({
  provider, instrument: "NSE:NIFTY 50", kind: "BAR", intervalSeconds: 900, dataTime: "2026-11-27T04:30:00.000Z", receivedAt: "2026-11-27T04:45:05.000Z", values: v, provenance: { store: "market_observations", ref: `market_observations:${provider}` }, ...o,
});

describe("the policy is a named, versioned constant", () => {
  it("provider-reconciliation-v1: 50 bps, a floor of 1 tick, 5 s between quotes, the same bar for bars; staleness by freshness-policy-v1", () => {
    expect(RECONCILIATION_POLICY_VERSION).toBe("provider-reconciliation-v1");
    expect(RECONCILIATION_POLICY).toEqual({ version: "provider-reconciliation-v1", freshnessPolicy: "freshness-policy-v1", toleranceBps: 50, toleranceTicks: 1, maxSkewSeconds: { LAST_PRICE: 5, OPTION_QUOTE: 5, BAR: 0 }, freshBarIntervalSeconds: 900 });
    expect(Object.isFrozen(RECONCILIATION_POLICY)).toBe(true); expect(Object.isFrozen(RECONCILIATION_POLICY.maxSkewSeconds)).toBe(true);
    expect([freshnessKindFor("LAST_PRICE", null), freshnessKindFor("OPTION_QUOTE", null), freshnessKindFor("BAR", 900), freshnessKindFor("BAR", 86_400), freshnessKindFor("BAR", null)]).toEqual(["LAST_PRICE", "OPTION_QUOTES", "PRICE_BARS_15M", null, null]);
  });
});

describe("MATCH and DIVERGENT", () => {
  it("two fresh, aligned quotes within the tolerance MATCH; the result carries both sides' provider, provenance, times and freshness, and both policy versions", () => {
    const r = reconcileProviders(quote("kite", 24150.25, { dataTime: at(2) }), quote("upstox", "24151", { dataTime: at(1) }), ctx);
    expect(r).toMatchObject({ verdict: "MATCH", reasons: [], policy: "provider-reconciliation-v1", freshnessPolicy: FRESHNESS_POLICY_VERSION, instrument: "NSE:NIFTY 50", kind: "LAST_PRICE", intervalSeconds: null,
      toleranceBps: 50, toleranceTicks: 1, tickSize: null, maxSkewSeconds: 5, skewSeconds: 1, evaluatedAt: NOW.toISOString() });
    expect(r.a).toMatchObject({ provider: "kite", provenance: { class: "LIVE", store: "test", ref: "kite:1" }, dataTime: at(2), receivedAt: at(1), values: { last: "24150.25" }, freshness: { state: "FRESH", kind: "LAST_PRICE", version: "freshness-policy-v1" } });
    expect(r.b).toMatchObject({ provider: "upstox", provenance: { class: "LIVE", store: "test", ref: "upstox:1" }, dataTime: at(1), values: { last: "24151" }, freshness: { state: "FRESH" } });
    expect(r.fields).toEqual([{ field: "last", a: "24150.25", b: "24151", differenceAbs: "0.75", differenceBps: "0.3105", exceedsBps: false, exceedsTicks: null, beyondTolerance: false }]);
  });
  it("beyond the tolerance is DIVERGENT: both sides are reported and the result names no winner", () => {
    const r = reconcileProviders(quote("kite", 24150), quote("upstox", 24300), ctx);
    expect(r).toMatchObject({ verdict: "DIVERGENT", reasons: ["last_beyond_tolerance"] });
    expect(r.fields[0]).toMatchObject({ a: "24150", b: "24300", differenceAbs: "150", exceedsBps: true, beyondTolerance: true });
    expect(r.a?.provider).toBe("kite"); expect(r.b?.provider).toBe("upstox");
    expect(Object.keys(r).sort()).toEqual(["a", "b", "evaluatedAt", "fields", "freshnessPolicy", "instrument", "intervalSeconds", "kind", "maxSkewSeconds", "policy", "reasons", "skewSeconds", "tickSize", "toleranceBps", "toleranceTicks", "verdict"]);
  });
  it("the basis-point boundary is exact: 50 bps of the smaller price is within, one paisa more is beyond", () => {
    expect(reconcileProviders(quote("kite", 10000), quote("upstox", 10050), ctx).verdict).toBe("MATCH");
    expect(reconcileProviders(quote("kite", 10000), quote("upstox", "10050.01"), ctx).verdict).toBe("DIVERGENT");
    expect(reconcileProviders(quote("kite", "10050.01"), quote("upstox", 10000), ctx).verdict).toBe("DIVERGENT"); // the order of the sides does not change the verdict
  });
  it("the tick floor: with a known tick size, one tick of difference is never a divergence; two ticks beyond 50 bps is", () => {
    const opt = (p: string, last: number) => quote(p, last, { kind: "OPTION_QUOTE", instrument: "NFO:NIFTY26DEC24000CE" });
    const oneTick = reconcileProviders(opt("kite", 2), opt("upstox", 2.05), { ...ctx, tickSize: "0.05" });
    expect(oneTick).toMatchObject({ verdict: "MATCH", tickSize: "0.05" }); expect(oneTick.fields[0]).toMatchObject({ differenceBps: "250.0000", exceedsBps: true, exceedsTicks: false, beyondTolerance: false });
    expect(reconcileProviders(opt("kite", 2), opt("upstox", 2.1), { ...ctx, tickSize: 0.05 })).toMatchObject({ verdict: "DIVERGENT", reasons: ["last_beyond_tolerance"] });
    // an unknown (or unusable) tick size: the basis-point rule decides alone, and the result says the floor was not applied
    for (const tickSize of [undefined, null, 0, "x"]) { const r = reconcileProviders(opt("kite", 2), opt("upstox", 2.05), { ...ctx, ...(tickSize === undefined ? {} : { tickSize }) }); expect(r).toMatchObject({ verdict: "DIVERGENT", tickSize: null }); expect(r.fields[0]!.exceedsTicks).toBeNull(); }
    // more than a tick but inside 50 bps is still a match: a divergence must be beyond BOTH
    expect(reconcileProviders(quote("kite", 24000), quote("upstox", 24001), { ...ctx, tickSize: "0.05" }).verdict).toBe("MATCH");
  });
  it("is deterministic: the same inputs give the same result", () => {
    const run = () => reconcileProviders(quote("kite", 24150.25), quote("upstox", 24290), { ...ctx, tickSize: "0.05" });
    expect(run()).toEqual(run());
  });
});

describe("NOT_COMPARABLE: never a MATCH", () => {
  it("a missing side is NOT_COMPARABLE, and the side that exists is still reported", () => {
    const r = reconcileProviders(quote("kite", 24150), null, ctx);
    expect(r).toMatchObject({ verdict: "NOT_COMPARABLE", reasons: ["b:missing"], b: null, fields: [] }); expect(r.a).toMatchObject({ provider: "kite", values: { last: "24150" } });
    expect(reconcileProviders(null, quote("upstox", 24150), ctx)).toMatchObject({ verdict: "NOT_COMPARABLE", reasons: ["a:missing"], a: null });
    expect(reconcileProviders(null, null, ctx)).toMatchObject({ verdict: "NOT_COMPARABLE", reasons: ["a:missing", "b:missing"], a: null, b: null, instrument: null, kind: null });
  });
  it("staleness on either side is NOT_COMPARABLE even when the two prices are identical (freshness-policy-v1: a last price older than 2 minutes in session)", () => {
    const one = reconcileProviders(quote("kite", 24150, { dataTime: at(121) }), quote("upstox", 24150, { dataTime: at(120) }), ctx);
    expect(one).toMatchObject({ verdict: "NOT_COMPARABLE", reasons: ["a:freshness_stale"] }); expect(one.a?.freshness).toMatchObject({ state: "STALE", ageSeconds: 121, thresholdSeconds: 120 }); expect(one.b?.freshness?.state).toBe("FRESH");
    expect(one.fields[0]).toMatchObject({ differenceAbs: "0", beyondTolerance: false }); // the equal prices are on record, and still not a match
    expect(reconcileProviders(quote("kite", 24150, { dataTime: at(600) }), quote("upstox", 24150, { dataTime: at(600) }), ctx)).toMatchObject({ verdict: "NOT_COMPARABLE", reasons: ["a:freshness_stale", "b:freshness_stale"] });
  });
  it("a side without a readable time, or with a time in the future, is NOT_COMPARABLE", () => {
    expect(reconcileProviders(quote("kite", 24150, { dataTime: null }), quote("upstox", 24150), ctx)).toMatchObject({ verdict: "NOT_COMPARABLE", reasons: ["a:no_data_time", "a:freshness_unknown"], skewSeconds: null });
    expect(reconcileProviders(quote("kite", 24150, { dataTime: "yesterday" }), quote("upstox", 24150), ctx).reasons).toEqual(["a:no_data_time", "a:freshness_unknown"]);
    const future = new Date(NOW.getTime() + 600_000).toISOString();
    expect(reconcileProviders(quote("kite", 24150, { dataTime: future }), quote("upstox", 24150, { dataTime: future }), ctx)).toMatchObject({ verdict: "NOT_COMPARABLE", reasons: ["a:freshness_invalid", "b:freshness_invalid"] });
  });
  it("time alignment: quotes more than 5 s apart are not a disagreement, they are not comparable; exactly 5 s is aligned", () => {
    expect(reconcileProviders(quote("kite", 24150, { dataTime: at(7) }), quote("upstox", 24300, { dataTime: at(1) }), ctx)).toMatchObject({ verdict: "NOT_COMPARABLE", reasons: ["data_times_too_far_apart"], skewSeconds: 6 });
    expect(reconcileProviders(quote("kite", 24150, { dataTime: at(6) }), quote("upstox", 24150, { dataTime: at(1) }), ctx)).toMatchObject({ verdict: "MATCH", skewSeconds: 5 });
  });
  it("the same provider twice, another instrument or another kind is not a reconciliation", () => {
    expect(reconcileProviders(quote("kite", 24150), quote(" KITE ", 24150), ctx).reasons).toEqual(["same_provider"]);
    expect(reconcileProviders(quote("kite", 24150), quote("upstox", 24150, { instrument: "NSE:NIFTY BANK" }), ctx).reasons).toEqual(["instrument_differs"]);
    expect(reconcileProviders(quote("kite", 24150), quote("upstox", 24150, { kind: "OPTION_QUOTE" }), ctx).reasons).toEqual(["kind_differs"]);
  });
  it("provenance: test data is never reconciled; two stated classes must be equal; an unstated class is reported as UNSTATED, never assumed LIVE", () => {
    expect(reconcileProviders(quote("kite", 24150), quote("fixture-feed", 24150, { provenance: { class: "FIXTURE", store: "test" } }), ctx)).toMatchObject({ verdict: "NOT_COMPARABLE", reasons: ["provenance_differs:LIVE/FIXTURE", "b:fixture_never_reconciled"] });
    expect(reconcileProviders(quote("sim-a", 24150, { provenance: { class: "SIMULATED", store: "test" } }), quote("sim-b", 24150, { provenance: { class: "SIMULATED", store: "test" } }), ctx).reasons).toEqual(["a:simulated_never_reconciled", "b:simulated_never_reconciled"]);
    expect(reconcileProviders(quote("kite", 24150), quote("upstox", 24150, { provenance: { class: "DELAYED", store: "test" } }), ctx).reasons).toEqual(["provenance_differs:LIVE/DELAYED"]);
    const { provenance: _drop, ...bare } = quote("upstox", 24150); void _drop;
    const r = reconcileProviders(quote("kite", 24150), { ...bare, provenance: { class: "live?", store: "market_observations" } }, ctx);
    expect(r.verdict).toBe("MATCH"); expect(r.b?.provenance).toEqual({ class: "UNSTATED", store: "market_observations", ref: null });
    expect(reconcileProviders(quote("kite", 24150), bare, ctx).b?.provenance).toEqual({ class: "UNSTATED", store: "caller", ref: null });
  });
  it("a missing, zero, negative or unparsable price is NOT_COMPARABLE: a missing value is never zero", () => {
    expect(reconcileProviders(quote("kite", null), quote("upstox", 24150), ctx)).toMatchObject({ verdict: "NOT_COMPARABLE", reasons: ["a:no_last"], fields: [] });
    for (const bad of [0, -1, "24,150", "1e5", Number.NaN]) expect(reconcileProviders(quote("kite", 24150), quote("upstox", bad), ctx), String(bad)).toMatchObject({ verdict: "NOT_COMPARABLE", reasons: ["b:invalid_last"] });
  });
  it("out of session the freshness rule is the last close, not the age: Saturday, two quotes from Friday's close reconcile; one from Thursday does not", () => {
    // Phase C (MD-27): FRESH across a weekend needs the special-session list declared complete for the year; undeclared, an unknown special Saturday session cannot be ruled out (never a MATCH)
    const sat = { now: new Date("2026-11-28T06:00:00Z"), calendar: { ...calendar, specialSessionYears: new Set(["2026"]) } };
    const close = (p: string, t: string) => quote(p, 24150, { dataTime: t, receivedAt: t });
    expect(reconcileProviders(close("kite", "2026-11-27T09:59:58Z"), close("upstox", "2026-11-27T09:59:59Z"), sat)).toMatchObject({ verdict: "MATCH", skewSeconds: 1 });
    expect(reconcileProviders(close("kite", "2026-11-27T09:59:58Z"), close("upstox", "2026-11-27T09:59:59Z"), { now: sat.now, calendar }).verdict).toBe("NOT_COMPARABLE");
    expect(reconcileProviders(close("kite", "2026-11-26T09:59:58Z"), close("upstox", "2026-11-27T09:59:59Z"), sat).reasons).toEqual(["data_times_too_far_apart", "a:freshness_stale"]);
  });
});

describe("bars", () => {
  const ctxBar = { now: new Date("2026-11-27T04:50:00Z"), calendar }; // the 04:30 bar (10:00 IST) completed at 04:45
  const v = { open: 24100, high: 24160, low: 24090, close: 24150 };
  it("the same complete 15-minute bar from two providers: MATCH when open, high, low and close are all within the tolerance", () => {
    const r = reconcileProviders(bar("kite", v), bar("yahoo-finance", { ...v, high: 24161.5 }), ctxBar);
    expect(r).toMatchObject({ verdict: "MATCH", kind: "BAR", intervalSeconds: 900, maxSkewSeconds: 0, skewSeconds: 0 });
    expect(r.fields.map((f) => f.field)).toEqual(["open", "high", "low", "close"]);
    expect(r.a).toMatchObject({ provenance: { class: "UNSTATED", store: "market_observations", ref: "market_observations:kite" }, dataTime: "2026-11-27T04:30:00.000Z", receivedAt: "2026-11-27T04:45:05.000Z", freshness: { kind: "PRICE_BARS_15M", state: "FRESH" } });
  });
  it("any one of the four prices beyond the tolerance is DIVERGENT, and the reason names the field", () => {
    expect(reconcileProviders(bar("kite", v), bar("yahoo-finance", { ...v, high: 24400 }), ctxBar)).toMatchObject({ verdict: "DIVERGENT", reasons: ["high_beyond_tolerance"] });
    expect(reconcileProviders(bar("kite", v), bar("yahoo-finance", { open: 24300, high: 24400, low: 24290, close: 24390 }), ctxBar).reasons).toEqual(["open_beyond_tolerance", "high_beyond_tolerance", "low_beyond_tolerance", "close_beyond_tolerance"]);
  });
  it("a price one side does not hold is not compared; the close is required on both", () => {
    const partial = bar("yahoo-finance", v); partial.values = { close: 24150 };
    const r = reconcileProviders(bar("kite", v), partial, ctxBar); expect(r.verdict).toBe("MATCH"); expect(r.fields.map((f) => f.field)).toEqual(["close"]);
    const noClose = bar("yahoo-finance", v); noClose.values = { open: 24100, high: 24160, low: 24090, close: null };
    expect(reconcileProviders(bar("kite", v), noClose, ctxBar)).toMatchObject({ verdict: "NOT_COMPARABLE", reasons: ["b:no_close"] });
  });
  it("different bars, a bar still forming, different intervals or an unknown interval are NOT_COMPARABLE", () => {
    expect(reconcileProviders(bar("kite", v), bar("yahoo-finance", v, { dataTime: "2026-11-27T04:15:00.000Z" }), ctxBar)).toMatchObject({ verdict: "NOT_COMPARABLE", reasons: ["data_times_too_far_apart", "b:freshness_stale"], skewSeconds: 900 }); // the 04:15 bar is also 35 minutes old
    expect(reconcileProviders(bar("kite", v, { dataTime: "2026-11-27T04:45:00.000Z" }), bar("yahoo-finance", v, { dataTime: "2026-11-27T04:45:00.000Z" }), ctxBar).reasons).toEqual(["a:bar_not_complete", "b:bar_not_complete"]);
    expect(reconcileProviders(bar("kite", v), bar("yahoo-finance", v, { intervalSeconds: 300 }), ctxBar).reasons).toEqual(["interval_differs", "no_freshness_rule"]);
    expect(reconcileProviders(bar("kite", v, { intervalSeconds: null }), bar("yahoo-finance", v, { intervalSeconds: null }), ctxBar).reasons).toEqual(["a:no_interval", "no_freshness_rule", "b:no_interval"]);
  });
  it("a stale bar is NOT_COMPARABLE even when both providers hold the same values (15-minute bars: 30 minutes in session)", () => {
    const late = { now: new Date("2026-11-27T05:00:01Z"), calendar }; // the 04:30 bar is now 30 min 1 s old
    expect(reconcileProviders(bar("kite", v), bar("yahoo-finance", v), late)).toMatchObject({ verdict: "NOT_COMPARABLE", reasons: ["a:freshness_stale", "b:freshness_stale"] });
  });
  it("a bar interval freshness-policy-v1 has no rule for (daily bars) is NOT_COMPARABLE: no rule is invented", () => {
    const day = (p: string) => bar(p, v, { intervalSeconds: 86_400, dataTime: "2026-11-26T00:00:00.000Z" });
    const r = reconcileProviders(day("kite"), day("yahoo-finance"), ctxBar);
    expect(r).toMatchObject({ verdict: "NOT_COMPARABLE", reasons: ["no_freshness_rule"], intervalSeconds: 86_400 }); expect(r.a?.freshness).toBeNull(); expect(r.fields).toHaveLength(4);
  });
});
