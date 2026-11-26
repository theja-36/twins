/**
 * R4-E: the canonical market-data contract: exact decimals, observation validation (every case the R4 brief lists), candle-series checks and provider reconciliation.
 * Inputs are SYNTHETIC test values written for these tests (not market data from any provider).
 */
import { describe, expect, it } from "vitest";
import { batchCompleteness, buildObservation, compareDecimal, differenceBps, exceedsToleranceBps, reconcileObservations, toDecimal, validateCandleSeries, type CanonicalObservation, type RawObservationInput } from "../../../packages/shared/src/index";

const NOW = new Date("2026-11-16T05:00:00.000Z"); // 10:30 IST, a Monday
const ID = { provider: "kite", providerInstrumentId: "NSE:NIFTY 50", canonicalInstrumentId: "NSE:NIFTY 50", exchange: "NSE", segment: "INDEX", symbol: "NIFTY 50" };
const EXP = { canonicalInstrumentId: "NSE:NIFTY 50", exchange: "NSE", providerInstrumentId: "NSE:NIFTY 50" };
const quote = (o: Partial<RawObservationInput> = {}): RawObservationInput => ({ identity: ID, expected: EXP, type: "QUOTE", values: { last: 24350.15 }, currency: null, exchangeTimestamp: "2026-11-16T04:59:58.000Z", provenance: "LIVE", ...o });
const P = { now: NOW, maxAgeMs: 60_000 };
const codes = (o: CanonicalObservation) => o.issues.map((i) => i.code);

describe("exact decimals", () => {
  it("keeps the provider's digits and canonicalises, without floats", () => {
    expect(toDecimal(24350.15)).toEqual({ ok: true, value: "24350.15" });
    expect(toDecimal("0100.5000")).toEqual({ ok: true, value: "100.5" });
    expect(toDecimal(-0)).toEqual({ ok: true, value: "0" });
    expect(toDecimal("1.12345678")).toEqual({ ok: true, value: "1.12345678" });
  });
  it("refuses what it cannot represent exactly, and never turns missing into zero", () => {
    expect(toDecimal(null)).toEqual({ ok: false, reason: "missing" });
    expect(toDecimal(undefined)).toEqual({ ok: false, reason: "missing" });
    expect(toDecimal("1.123456789")).toEqual({ ok: false, reason: "too_precise" });
    expect(toDecimal(0.1 + 0.2)).toEqual({ ok: false, reason: "too_precise" }); // 0.30000000000000004: refused, not rounded
    expect(toDecimal(1e21).ok).toBe(false);
    for (const bad of ["1e5", " 1", "+1", "1,000", "abc", "", NaN, Infinity, {}, true]) expect(toDecimal(bad).ok).toBe(false);
  });
  it("compares and measures differences exactly", () => {
    expect(compareDecimal("100.10", "100.1")).toBe(0);
    expect(compareDecimal("-1", "0.00000001")).toBe(-1);
    expect(differenceBps("100", "100.5")).toBe("50.0000");
    expect(exceedsToleranceBps("100", "100.5", 50)).toBe(false); // exactly at the tolerance is not over it
    expect(exceedsToleranceBps("100", "100.50000001", 50)).toBe(true);
    expect(differenceBps("0", "1")).toBeNull();
  });
});

describe("observation validation", () => {
  it("a fresh, timestamped, well-formed quote is VALID and keeps exchange, provider and ingestion times apart", () => {
    const o = buildObservation(quote({ providerTimestamp: "2026-11-16T04:59:59.500Z" }), P);
    expect(o).toMatchObject({ quality: "VALID", values: { last: "24350.15", open: null, volume: null }, currency: "INR", exchangeTimestamp: "2026-11-16T04:59:58.000Z", providerTimestamp: "2026-11-16T04:59:59.500Z", ingestedAt: NOW.toISOString(), provenance: "LIVE" });
    expect(o.issues).toEqual([]);
  });
  it("missing field and null value: MISSING_FIELD, never zero", () => {
    for (const last of [undefined, null]) { const o = buildObservation(quote({ values: { last } }), P); expect(o.quality).toBe("INVALID"); expect(codes(o)).toContain("MISSING_FIELD"); expect(o.values.last).toBeNull(); }
  });
  it("invalid decimal strings, negative and zero prices are INVALID", () => {
    expect(codes(buildObservation(quote({ values: { last: "24,350.15" } }), P))).toContain("INVALID_DECIMAL");
    expect(codes(buildObservation(quote({ values: { last: -1 } }), P))).toContain("NEGATIVE_PRICE");
    expect(codes(buildObservation(quote({ values: { last: 0 } }), P))).toContain("ZERO_PRICE");
    expect(buildObservation(quote({ values: { last: 1, volume: 0 } }), P).quality).toBe("VALID"); // zero VOLUME is a real value
  });
  it("invalid OHLC relationships", () => {
    const c = (v: Record<string, unknown>) => buildObservation(quote({ type: "CANDLE", interval: "1m", values: v }), P);
    expect(codes(c({ open: 10, high: 9, low: 8, close: 9 }))).toContain("INVALID_OHLC"); // open above high
    expect(codes(c({ open: 9, high: 8, low: 9, close: 9 }))).toContain("INVALID_OHLC"); // high below low
    expect(codes(c({ open: 9, high: 10, low: 8, close: 7 }))).toContain("INVALID_OHLC"); // close below low
    expect(c({ open: 9, high: 10, low: 8, close: 9.5 }).quality).toBe("VALID");
  });
  it("future, unparsable, stale and absent exchange timestamps", () => {
    expect(codes(buildObservation(quote({ exchangeTimestamp: "2026-11-16T05:05:00.000Z" }), P))).toContain("FUTURE_TIMESTAMP");
    expect(buildObservation(quote({ exchangeTimestamp: "2026-11-16T05:01:00.000Z" }), P).quality).toBe("VALID"); // within the 120 s skew
    expect(codes(buildObservation(quote({ exchangeTimestamp: "INVALID" }), P))).toContain("INVALID_TIMESTAMP");
    const stale = buildObservation(quote({ exchangeTimestamp: "2026-11-15T10:00:00.000Z" }), P); expect(stale.quality).toBe("STALE"); expect(stale.values.last).toBe("24350.15");
    const none = buildObservation(quote({ exchangeTimestamp: null }), P); expect(none.quality).toBe("UNVERIFIED"); // the local clock is never substituted
    expect(none.exchangeTimestamp).toBeNull();
  });
  it("instrument and exchange mismatch", () => {
    expect(codes(buildObservation(quote({ identity: { ...ID, providerInstrumentId: "NSE:NIFTY BANK" } }), P))).toContain("INSTRUMENT_MISMATCH");
    expect(codes(buildObservation(quote({ identity: { ...ID, exchange: "BSE" } }), P))).toContain("EXCHANGE_MISMATCH");
  });
  it("unexpected currency and unknown provenance", () => {
    expect(codes(buildObservation(quote({ currency: "USD" }), P))).toContain("UNEXPECTED_CURRENCY");
    expect(buildObservation(quote({ currency: "INR" }), P).quality).toBe("VALID");
    const o = buildObservation(quote({ provenance: undefined }), P); expect(codes(o)).toContain("UNKNOWN_PROVENANCE"); expect(o.quality).toBe("INVALID");
  });
  it("partial batch responses are reported, never filled", () => {
    expect(batchCompleteness(["NSE:NIFTY 50", "NSE:NIFTY BANK"], ["NSE:NIFTY 50", "NSE:X"])).toEqual({ complete: false, missing: ["NSE:NIFTY BANK"], unexpected: ["NSE:X"] });
  });
  it("option snapshots: contract identity, expiry and Greeks labelling", () => {
    const opt = (o: Record<string, unknown>, greeks?: Record<string, unknown>) => buildObservation(quote({ type: "OPTION_SNAPSHOT", values: { last: 120.5 }, option: { underlying: "NIFTY", expiry: "2026-11-25", strike: 24300, optionType: "CE", lotSize: 75, instrumentToken: "12345", exchangeSegment: "NFO", ...o, ...(greeks ? { greeks } : {}) } as never }), P);
    expect(opt({}).quality).toBe("VALID");
    expect(opt({}).option).toMatchObject({ strike: "24300", optionType: "CE", greeks: { basis: "NONE" } });
    for (const bad of [{ optionType: "CALL" }, { strike: 0 }, { lotSize: 0 }, { expiry: "25-11-2026" }, { underlying: "" }, { instrumentToken: "" }]) expect(codes(opt(bad))).toContain("OPTION_IDENTITY");
    expect(codes(opt({ expiry: "2026-11-13" }))).toContain("EXPIRED_CONTRACT");
    expect(codes(opt({}, { delta: 0.5 }))).toContain("GREEKS_UNLABELLED");
    expect(opt({}, { basis: "PROVIDER_REPORTED", delta: 0.52, iv: 13.4 }).quality).toBe("VALID");
    expect(codes(opt({}, { basis: "MODEL_DERIVED", delta: 0.5 }))).toContain("GREEKS_MODEL_INCOMPLETE");
    const model = { name: "black-76", version: "1", calculatedAt: NOW.toISOString(), inputs: { spot: "24350.15", iv: null }, assumptions: ["european exercise"], missingInputs: ["iv"] };
    expect(codes(opt({}, { basis: "MODEL_DERIVED", delta: 0.5, model }))).toContain("GREEKS_MODEL_INCOMPLETE"); // computed from incomplete inputs: never VALID
    expect(opt({}, { basis: "MODEL_DERIVED", delta: 0.5, model: { ...model, inputs: { spot: "24350.15", iv: "13.4" }, missingInputs: [] } }).quality).toBe("VALID");
  });
});

const candle = (iso: string, v: [number, number, number, number, number]): CanonicalObservation => buildObservation({ identity: ID, expected: EXP, type: "CANDLE", interval: "15m", values: { open: v[0], high: v[1], low: v[2], close: v[3], volume: v[4] }, currency: null, exchangeTimestamp: iso, provenance: "HISTORICAL" }, P);
const at = (hhmm: string, day = "2026-11-13") => new Date(Date.parse(`${day}T${hhmm}:00+05:30`)).toISOString();
const SP = { intervalSeconds: 900, isTradingDay: (d: string) => !["2026-11-14", "2026-11-15"].includes(d), holidaysConfigured: true };
describe("candle series", () => {
  it("drops identical duplicates, excludes conflicting ones, sorts out-of-order input and reports it", () => {
    const a = candle(at("09:15"), [10, 11, 9, 10, 100]), b = candle(at("09:30"), [10, 12, 9, 11, 50]);
    const r = validateCandleSeries([b, a, a, candle(at("09:45"), [11, 12, 10, 11, 1]), candle(at("09:45"), [11, 13, 10, 12, 1])], SP);
    expect(r.report).toMatchObject({ received: 5, kept: 2, duplicatesIdentical: 1, conflictingTimes: 1, outOfOrder: true });
    expect(r.candles.map((c) => c.exchangeTimestamp)).toEqual([at("09:15"), at("09:30")]);
    expect(r.report.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["OUT_OF_ORDER", "DUPLICATE_CANDLE", "CONFLICTING_DUPLICATE"]));
  });
  it("finds missing intervals inside the session and across the weekend, never filling them", () => {
    const r = validateCandleSeries([candle(at("15:00"), [1, 2, 1, 2, 1]), candle(at("09:30", "2026-11-16"), [1, 2, 1, 2, 1])], SP);
    // 15:15 on Friday and 09:15 on Monday are missing; the weekend is not a gap
    expect(r.report.missingSlots).toBe(2);
    expect(r.report.gaps).toEqual([{ from: at("15:15"), to: at("09:15", "2026-11-16"), missing: 2 }]);
    expect(r.candles).toHaveLength(2);
  });
  it("without configured holidays a holiday is REPORTED as a gap and the calendar is marked incomplete", () => {
    const r = validateCandleSeries([candle(at("15:15", "2026-11-12"), [1, 2, 1, 2, 1]), candle(at("09:15", "2026-11-16"), [1, 2, 1, 2, 1])], { ...SP, holidaysConfigured: false });
    expect(r.report.calendarComplete).toBe(false);
    expect(r.report.missingSlots).toBe(25); // all of Friday 13 Nov (a weekday the calendar does not know is a holiday)
    expect(r.report.issues.find((i) => i.code === "MISSING_INTERVAL")?.detail).toMatch(/no exchange holidays are configured/);
  });
  it("flags candles off the 09:15 IST grid", () => {
    expect(validateCandleSeries([candle(at("09:20"), [1, 2, 1, 2, 1])], SP).report.unaligned).toBe(1);
  });
});

const obs = (provider: string, last: string, iso = "2026-11-16T04:59:58.000Z", extra: Partial<RawObservationInput> = {}) => buildObservation(quote({ identity: { ...ID, provider }, values: { last }, exchangeTimestamp: iso, ...extra }), P);
describe("provider reconciliation", () => {
  it("AGREE within tolerance, CONFLICT beyond it, and never picks a winner", () => {
    expect(reconcileObservations(obs("kite", "24350.15"), obs("upstox", "24351.00"))).toMatchObject({ verdict: "AGREE", differenceBps: "0.3490" });
    const c = reconcileObservations(obs("kite", "24350.15"), obs("upstox", "24500"));
    expect(c).toMatchObject({ verdict: "CONFLICT", toleranceBps: 50 });
    expect(c).not.toHaveProperty("chosen");
  });
  it("refuses to compare non-equivalent observations", () => {
    const nc = (a: CanonicalObservation, b: CanonicalObservation) => { const r = reconcileObservations(a, b); expect(r.verdict).toBe("NOT_COMPARABLE"); return r.reasons; };
    expect(nc(obs("kite", "1"), obs("kite", "1"))).toContain("same_provider");
    expect(nc(obs("kite", "1"), obs("upstox", "1", "2026-11-16T04:59:40.000Z"))).toContain("timestamps_too_far_apart");
    expect(nc(obs("kite", "1"), obs("upstox", "1", "2026-11-16T04:59:58.000Z", { provenance: "DELAYED" }))).toContain("provenance_differs:LIVE/DELAYED"); // delayed is never compared with real-time
    expect(nc(obs("kite", "1"), obs("upstox", "1", "2026-11-16T04:59:58.000Z", { provenance: "FIXTURE" }))).toContain("b:fixture_never_reconciled");
    expect(nc(obs("kite", "1"), obs("upstox", "1", "2026-11-15T09:00:00.000Z"))).toContain("b:stale");
    expect(nc(obs("kite", "1"), obs("upstox", "1", "2026-11-16T04:59:58.000Z", { exchangeTimestamp: null }))).toContain("b:unverified");
  });
});
