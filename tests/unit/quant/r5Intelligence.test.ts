/**
 * R5 (continued): data intake, the strategy-validation gate and the learning analysis. PURE functions only; expected statistics were computed independently (Python statistics / math) and are
 * written as literals. All data here is hand-made FIXTURE data.
 */
import { describe, expect, it } from "vitest";
import type { FeeSchedule } from "../../../packages/planning/src/index";
import { decide, type DecisionInput, type StrategyValidationRef } from "../../../packages/decision/src/engine";
import { DEFAULT_GATE_CONFIG, DEFAULT_VALIDATION_POLICY, LEARNING_POLICY, QuantError, VALIDATION_POLICY_VERSION, adapterCandleSource, analyseStrategy, analyseTrade, compareVersions, csvTime, csvToDatasetDocument, dhanCandleSource, evaluateEligibility, familyOfCandidate, loadGateConfig, loadValidationPolicy, masterCheck,
  optionContractProblem, prepareDataset, prepareFeeSchedules, prepareInstrumentTerms, prepareOptionSnapshots, providerDatasetDocument, providerRowsToBars, rollingOf, termsAt, thresholdSensitivity, transitionProblem, validateRun,
  type AttributedOutcome, type Baseline, type StrategyFact } from "../../../packages/quant/src/index";

const code = (f: () => unknown): string => { try { f(); return "ok"; } catch (e) { return e instanceof QuantError ? e.code : `other:${(e as Error).message}`; } };
const META = { datasetKey: "fixture-csv", version: "1", provider: "fixture", provenance: "FIXTURE", licenceNote: "synthetic fixture" };

describe("CSV intake: the same checks as a canonical file, and no guessed timezone", () => {
  const csv = "Timestamp,Open,High,Low,Close,Volume\n2026-01-05 09:15,100,101,99.5,100.5,1200\n2026-01-05 09:20,100.5,102,100,101.5,900\n";
  it("turns a file into the canonical document, keeps every digit, and passes it through prepareDataset", () => {
    const doc = csvToDatasetDocument({ ...META, instrument: "NSE:TEST", intervalSeconds: 300, timezone: "IST", csv });
    const d = prepareDataset(doc);
    expect(d.series[0]?.bars).toEqual([{ ts: "2026-01-05T03:45:00.000Z", open: "100", high: "101", low: "99.5", close: "100.5", volume: "1200", openInterest: null }, { ts: "2026-01-05T03:50:00.000Z", open: "100.5", high: "102", low: "100", close: "101.5", volume: "900", openInterest: null }]);
    expect([d.barCount, d.quality, d.provenance]).toEqual([2, "OK", "FIXTURE"]);
    // identical content through the JSON route has the identical content hash
    expect(prepareDataset({ format: "twins-quant-bars-v1", ...META, series: [{ instrument: "NSE:TEST", intervalSeconds: 300, bars: [{ t: "2026-01-05T09:15:00+05:30", o: "100", h: "101", l: "99.5", c: "100.5", v: "1200" }, { t: "2026-01-05T09:20:00+05:30", o: "100.5", h: "102", l: "100", c: "101.5", v: "900" }] }] }).contentSha256).toBe(d.contentSha256);
  });
  it("a local time needs the importer's stated timezone; day-first dates are refused as ambiguous", () => {
    expect(code(() => csvToDatasetDocument({ ...META, instrument: "NSE:TEST", intervalSeconds: 300, csv }))).toBe("TIME_WITHOUT_OFFSET");
    expect(code(() => csvTime("05-01-2026 09:15", "IST", "row 2"))).toBe("UNSUPPORTED_TIME_FORMAT"); expect(code(() => csvTime("01/05/2026", "IST", "row 2"))).toBe("UNSUPPORTED_TIME_FORMAT");
    expect([csvTime("2026-01-05T09:15:00+05:30", null, "r"), csvTime("2026-01-05T09:15:00+0530", null, "r"), csvTime("1767584700", null, "r"), csvTime("2026-01-05", "IST", "r")]).toEqual(["2026-01-05T03:45:00.000Z", "2026-01-05T03:45:00.000Z", "2026-01-05T03:45:00.000Z", "2026-01-04T18:30:00.000Z"]);
  });
  it("refuses a malformed file, and prepareDataset still refuses what a CSV cannot hide: duplicates, off-session bars, bad prices", () => {
    const c = (o: Record<string, unknown>) => code(() => prepareDataset(csvToDatasetDocument({ ...META, instrument: "NSE:TEST", intervalSeconds: 300, timezone: "IST", ...o })));
    expect(c({ csv: "timestamp,open,high,low\n2026-01-05 09:15,1,2,1\n" })).toBe("BAD_CSV");
    expect(c({ csv: "timestamp,open,high,low,close\n2026-01-05 09:15,1,2\n" })).toBe("BAD_CSV");
    expect(c({ csv: "timestamp,open,high,low,close\n2026-01-05 09:15,abc,2,1,1.5\n" })).toBe("BAD_PRICE");
    expect(c({ csv: "timestamp,open,high,low,close\n2026-01-05 09:15,1,2,1,1.5\n2026-01-05 09:15,1,2,1,1.5\n" })).toBe("DUPLICATE_BAR");
    expect(c({ csv: "timestamp,open,high,low,close\n2026-01-05 08:00,1,2,1,1.5\n" })).toBe("OUTSIDE_SESSION");
    expect(c({ csv: "timestamp,open,high,low,close\n2026-01-04 09:15,1,2,1,1.5\n" })).toBe("WEEKEND_BAR");
    expect(c({ csv: "timestamp,open,high,low,close\n2026-01-05 09:15,2,1,1,1.5\n" })).toBe("BAD_BAR_VALUES");
    expect(c({ csv: "timestamp,open,high,low,close\n2026-01-05 09:15,1,2,1,1.5\n", userId: "x" })).toBe("BAD_FIELD");
    // a missing intraday bar is not repaired: it is counted and the dataset is marked WARNINGS
    const gap = prepareDataset(csvToDatasetDocument({ ...META, instrument: "NSE:TEST", intervalSeconds: 300, timezone: "IST", csv: "timestamp,open,high,low,close\n2026-01-05 09:15,1,2,1,1.5\n2026-01-05 09:30,1.5,2,1,1.5\n" }));
    expect([gap.quality, gap.series[0]?.descriptor.warnings]).toEqual(["WARNINGS", [{ code: "MISSING_INTRADAY_BARS", count: 2, sample: ["2026-01-05T03:45:00.000Z"] }]]);
  });
  it("a file with an instrument column holds several series", () => {
    const doc = csvToDatasetDocument({ ...META, intervalSeconds: 86400, timezone: "IST", csv: "date,symbol,open,high,low,close\n2026-01-05,NSE:AAA,1,2,1,1.5\n2026-01-05,NSE:BBB,10,20,10,15\n" }) as { series: Array<{ instrument: string }> };
    expect(doc.series.map((s) => s.instrument)).toEqual(["NSE:AAA", "NSE:BBB"]);
  });
});

describe("provider import: one interface, no call unless a source is handed in", () => {
  const rq = { instrument: "NSE:TEST", providerInstrumentId: "NSE_EQ|INE000000000", intervalSeconds: 300, from: "2026-01-05", to: "2026-01-05" };
  it("maps documented candle rows (Kite's +0530 and Upstox's +05:30, newest first or oldest first) to ascending bars with the provider's digits", () => {
    expect(providerRowsToBars([["2026-01-05T09:20:00+05:30", 100.5, 102, 100, 101.5, 900, 0], ["2026-01-05T09:15:00+0530", 100, 101, 99.5, 100.5, 1200]])).toEqual([{ t: "2026-01-05T03:45:00.000Z", o: "100", h: "101", l: "99.5", c: "100.5", v: "1200", oi: null }, { t: "2026-01-05T03:50:00.000Z", o: "100.5", h: "102", l: "100", c: "101.5", v: "900", oi: "0" }]);
    expect(code(() => providerRowsToBars([["2026-01-05 09:15:00", 1, 2, 1, 1.5, 1]]))).toBe("TIME_WITHOUT_OFFSET"); expect(code(() => providerRowsToBars([["2026-01-05T09:15:00+05:30", 1, 2]]))).toBe("BAD_PROVIDER_ROW");
  });
  it("a source that answers builds a REAL dataset document with its provider and retrieval time; Dhan and unsupported intervals say so; a failing adapter is an ERROR, not an exception", async () => {
    let calls = 0; const src = adapterCandleSource("upstox", "fixture adapter for tests", async () => { calls++; return { ok: true, rows: [["2026-01-05T09:15:00+05:30", 100, 101, 99.5, 100.5, 1200]] }; }, () => new Date("2026-01-06T00:00:00Z"));
    const ok = await providerDatasetDocument(src, { datasetKey: "upstox-test", version: "1", request: rq });
    expect(ok).toMatchObject({ status: "OK", document: { provider: "upstox", provenance: "REAL", retrievedAt: "2026-01-06T00:00:00.000Z", series: [{ instrument: "NSE:TEST", intervalSeconds: 300 }] } }); expect(calls).toBe(1);
    expect(ok.status === "OK" ? prepareDataset(ok.document).series[0]?.descriptor : null).toMatchObject({ instrument: "NSE:TEST", bars: 1, adjustment: "NOT_STATED" }); // the document passes the same intake as a file
    expect(await providerDatasetDocument(dhanCandleSource, { datasetKey: "dhan-test", version: "1", request: rq })).toMatchObject({ status: "NOT_SUPPORTED" });
    expect(await providerDatasetDocument(src, { datasetKey: "upstox-test", version: "1", request: { ...rq, intervalSeconds: 600 } })).toMatchObject({ status: "NOT_SUPPORTED" }); expect(calls).toBe(1); // refused before any call
    expect(await providerDatasetDocument(adapterCandleSource("kite", "x", async () => { throw new Error("network"); }), { datasetKey: "kite-test", version: "1", request: rq })).toEqual({ status: "ERROR", reason: "PROVIDER_CALL_FAILED" });
    expect(await providerDatasetDocument(adapterCandleSource("kite", "x", async () => ({ ok: false, code: "NOT_CONNECTED" })), { datasetKey: "kite-test", version: "1", request: rq })).toEqual({ status: "NOT_CONNECTED", reason: "NOT_CONNECTED" });
  });
});

describe("dated instrument terms, the instrument master check and fee schedules", () => {
  const T = (o: Record<string, unknown>) => ({ instrument: "NSE:TEST", kind: "EQUITY", lotSize: 1, tickSize: "0.05", segment: "EQ_DELIVERY", effectiveFrom: "2020-01-01", source: "fixture circular", ...o });
  const terms = prepareInstrumentTerms({ format: "twins-quant-instruments-v1", instruments: [T({ effectiveTo: "2025-07-01", lotSize: 25 }), T({ effectiveFrom: "2025-07-01", lotSize: 75 }), { instrument: "NFO:NIFTY26012922000CE", kind: "OPTION", underlying: "NSE:NIFTY 50", expiry: "2026-01-29", strike: "22000", optionType: "CE", lotSize: 75, tickSize: "0.05", segment: "OPT_INDEX", effectiveFrom: "2025-10-30", source: "fixture contract file" }] });
  it("terms are dated: the row in force on a day is used, and overlapping periods are refused", () => {
    expect([termsAt(terms, "NSE:TEST", "2025-06-30")?.lotSize, termsAt(terms, "NSE:TEST", "2025-07-01")?.lotSize, termsAt(terms, "NSE:TEST", "2019-12-31") ?? null]).toEqual([25, 75, null]);
    expect(termsAt([{ ...(terms[1] as (typeof terms)[number]), lotSize: 10, mine: true }, { ...(terms[1] as (typeof terms)[number]), mine: false }], "NSE:TEST", "2026-01-05")?.lotSize).toBe(10); // the user's own statement outranks the platform's
    const bad = (i: unknown[]) => code(() => prepareInstrumentTerms({ format: "twins-quant-instruments-v1", instruments: i }));
    expect(bad([T({}), T({ effectiveFrom: "2025-07-01" })])).toBe("OVERLAPPING_TERMS"); expect(bad([T({ lotSize: 0 })])).toBe("BAD_FIELD"); expect(bad([T({ tickSize: "0" })])).toBe("BAD_FIELD"); expect(bad([T({ strike: "100" })])).toBe("BAD_FIELD");
    expect(bad([T({ kind: "OPTION" })])).toBe("BAD_FIELD"); expect(bad([T({ kind: "FUTURE", underlying: "NSE:TEST", expiry: "2019-01-31" })])).toBe("BAD_FIELD"); expect(bad([T({ owner: "x" })])).toBe("BAD_FIELD");
  });
  it("the master check reports coverage, and REFUSES bars after expiry or off the tick grid", () => {
    const s = (instrument: string, first: string, last: string, close = "100.05") => ({ instrument, first, last, bars: [{ ts: first, open: "100", high: "101", low: "99", close }] });
    expect(masterCheck([s("NSE:TEST", "2026-01-05T03:45:00.000Z", "2026-01-06T03:45:00.000Z"), s("NSE:UNKNOWN", "2026-01-05T03:45:00.000Z", "2026-01-06T03:45:00.000Z"), s("NSE:TEST", "2019-06-03T03:45:00.000Z", "2026-01-06T03:45:00.000Z"), s("NSE:TEST", "2025-06-02T03:45:00.000Z", "2026-01-06T03:45:00.000Z")], terms).map((c) => [c.status, c.lotSize])).toEqual([["IN_MASTER", 75], ["NOT_IN_MASTER", null], ["PARTLY_COVERED", 75], ["IN_MASTER", 75]]);
    expect(code(() => masterCheck([s("NFO:NIFTY26012922000CE", "2026-01-28T03:45:00.000Z", "2026-01-30T03:45:00.000Z")], terms))).toBe("BARS_AFTER_EXPIRY");
    expect(code(() => masterCheck([s("NSE:TEST", "2026-01-05T03:45:00.000Z", "2026-01-05T03:45:00.000Z", "100.03")], terms))).toBe("PRICE_OFF_TICK");
  });
  it("fee schedules are dated, validated by the existing fee rule, and may not overlap within a segment", () => {
    const F: FeeSchedule = { feeVersion: "fx-1", sourceKind: "FIXTURE", sourceRef: null, effectiveFrom: "2020-01-01T00:00:00Z", effectiveTo: "2025-01-01T00:00:00Z", segment: "TEST", brokerage: { kind: "FLAT", perOrder: "20" }, exchangeChargePct: "0.05", sebiPct: "0.0001", stampDutyBuyPct: "0.003", sttSellPct: "0.0625", sttBuyPct: "0", gstPctOnServices: "18", otherPerOrder: "0" };
    const p = (schedules: unknown[]) => prepareFeeSchedules({ format: "twins-quant-fees-v1", schedules });
    expect(p([F, { ...F, feeVersion: "fx-2", effectiveFrom: "2025-01-01T00:00:00Z", effectiveTo: null }]).map((f) => [f.feeVersion, f.effectiveFrom, f.effectiveTo])).toEqual([["fx-1", "2020-01-01T00:00:00.000Z", "2025-01-01T00:00:00.000Z"], ["fx-2", "2025-01-01T00:00:00.000Z", null]]);
    expect(code(() => p([F, { ...F, feeVersion: "fx-2", effectiveFrom: "2024-06-01T00:00:00Z" }]))).toBe("OVERLAPPING_FEES"); expect(code(() => p([{ ...F, sttSellPct: "-1" }]))).toBe("BAD_FEES"); expect(code(() => p([{ ...F, sourceKind: "OFFICIAL" }]))).toBe("BAD_FEES"); // an OFFICIAL schedule needs its reference
    expect(code(() => p([{ ...F, effectiveFrom: "2020-01-01" }]))).toBe("BAD_FEES");
  });
});

describe("historical option observations: history only, Greeks only with a stated basis", () => {
  const base = { format: "twins-quant-options-v1", datasetKey: "fixture-options", version: "1", provider: "fixture", provenance: "FIXTURE", licenceNote: "synthetic fixture", sourceType: "HISTORICAL_ARCHIVE", retrievedAt: "2026-02-01T10:00:00+05:30" };
  const row = (o: Record<string, unknown> = {}) => ({ instrument: "NFO:NIFTY26012922000CE", ts: "2026-01-05T09:20:00+05:30", bid: "120", ask: "121", ltp: "120.5", volume: "1500", openInterest: "250000", oiChange: "-1200", impliedVolatility: "0.142", underlyingPrice: "21950.4", ...o });
  const contract = prepareInstrumentTerms({ format: "twins-quant-instruments-v1", instruments: [{ instrument: "NFO:NIFTY26012922000CE", kind: "OPTION", underlying: "NSE:NIFTY 50", expiry: "2026-01-29", strike: "22000", optionType: "CE", lotSize: 75, tickSize: "0.05", segment: "OPT_INDEX", effectiveFrom: "2025-10-30", source: "fixture" }] });
  it("accepts a dated archive and reports field coverage", () => {
    const p = prepareOptionSnapshots({ ...base, rows: [row(), row({ ts: "2026-01-05T09:25:00+05:30", bid: null, ask: null, delta: "0.48", gamma: "0.0004", theta: "-9.1", vega: "11.2", greeksBasis: "PROVIDER_REPORTED" })] });
    expect([p.rows.length, p.instruments, p.first, p.last]).toEqual([2, ["NFO:NIFTY26012922000CE"], "2026-01-05T03:50:00.000Z", "2026-01-05T03:55:00.000Z"]);
    expect(p.fieldCoverage).toMatchObject({ bid: 0.5, ask: 0.5, ltp: 1, openInterest: 1, impliedVolatility: 1, delta: 0.5, rho: 0 }); expect(p.rows.map((r) => r.greeksBasis)).toEqual(["NONE", "PROVIDER_REPORTED"]); expect(optionContractProblem(p, contract)).toBeNull();
  });
  it("NEVER accepts a current chain as history", () => {
    const c = (o: Record<string, unknown>) => code(() => prepareOptionSnapshots({ ...base, ...o }));
    expect(c({ sourceType: "LIVE_SNAPSHOT", rows: [row()] })).toBe("NOT_HISTORICAL");
    expect(c({ retrievedAt: "2026-01-05T09:21:00+05:30", rows: [row(), row({ instrument: "NFO:NIFTY26012922000PE" })] })).toBe("CURRENT_SNAPSHOT_NOT_HISTORY"); // one moment, taken when the file was retrieved
    expect(c({ retrievedAt: "2026-01-05T09:00:00+05:30", rows: [row()] })).toBe("OBSERVATION_AFTER_RETRIEVAL");
  });
  it("refuses unlabelled Greeks, model Greeks without the model, crossed quotes, out-of-range values and observations outside the contract's life", () => {
    const c = (r: Record<string, unknown>) => code(() => prepareOptionSnapshots({ ...base, rows: [row(r), row({ ts: "2026-01-06T09:20:00+05:30" })] }));
    expect(c({ delta: "0.5" })).toBe("GREEKS_BASIS_REQUIRED"); expect(c({ greeksBasis: "PROVIDER_REPORTED" })).toBe("GREEKS_BASIS_REQUIRED"); expect(c({ delta: "0.5", greeksBasis: "MODEL_DERIVED" })).toBe("GREEKS_MODEL_REQUIRED");
    expect(c({ delta: "0.5", greeksBasis: "MODEL_DERIVED", greeksModel: { model: "black-76", rate: "0.065" } })).toBe("ok"); expect(c({ bid: "122" })).toBe("CROSSED_QUOTE"); expect(c({ delta: "1.2", greeksBasis: "PROVIDER_REPORTED" })).toBe("BAD_VALUE");
    expect(c({ impliedVolatility: "-0.1" })).toBe("NEGATIVE_VALUE"); expect(c({ ts: "2026-01-05T08:00:00+05:30" })).toBe("OUTSIDE_SESSION"); expect(c({ ts: "2026-01-06T09:20:00+05:30" })).toBe("DUPLICATE_ROW");
    const late = prepareOptionSnapshots({ ...base, retrievedAt: "2026-03-01T10:00:00+05:30", rows: [row(), row({ ts: "2026-01-30T09:20:00+05:30" })] });
    expect(optionContractProblem(late, contract)).toBe("OBSERVATION_AFTER_EXPIRY: NFO:NIFTY26012922000CE"); expect(optionContractProblem(late, [])).toMatch(/^CONTRACT_NOT_IN_MASTER/);
  });
});

describe("strategy validation -> opportunity eligibility", () => {
  const now = new Date("2026-06-01T00:00:00Z");
  const fact = (o: Partial<StrategyFact> = {}): StrategyFact => ({ strategyId: "s1", strategyName: "Breakout", state: "VALIDATED", strategyVersionId: "v1", version: 2, family: "SETUP_BREAKOUT_LONG", latestVerdict: "PASS", pass: { reportId: "r1", createdAt: "2026-05-01T00:00:00Z", policyVersion: "quant-validation-v1", fromVersion: 2 }, ...o });
  const ev = (strategies: StrategyFact[], o: { source?: string; family?: string | null } = {}) => evaluateEligibility({ source: o.source ?? "INDEPENDENT", family: o.family === undefined ? "SETUP_BREAKOUT_LONG" : o.family, strategies, now, config: DEFAULT_GATE_CONFIG });
  it("only VALIDATED and APPROVED_FOR_PAPER with an unexpired PASS report are eligible, and the exact version and report are named", () => {
    expect(ev([fact()])).toMatchObject({ status: "ELIGIBLE", strategyVersionId: "v1", strategyVersion: 2, validationReportId: "r1", policyVersion: "quant-validation-v1" });
    expect(ev([fact({ state: "APPROVED_FOR_PAPER" })]).status).toBe("ELIGIBLE");
    for (const state of ["RESEARCH", "CANDIDATE", "VALIDATION_PENDING"]) expect(ev([fact({ state, pass: null, latestVerdict: state === "CANDIDATE" ? "INSUFFICIENT_EVIDENCE" : null })]), state).toMatchObject({ status: "RESEARCH_ONLY", validationReportId: null });
    expect(ev([fact({ state: "REJECTED" })]).status).toBe("REJECTED"); expect(ev([fact({ state: "SUSPENDED" })]).status).toBe("SUSPENDED"); expect(ev([fact({ state: "RETIRED" })]).status).toBe("RETIRED");
    expect(ev([]).status).toBe("NO_STRATEGY"); expect(ev([fact({ family: "SETUP_MOMENTUM_LONG" })]).status).toBe("NO_STRATEGY"); expect(ev([fact()], { family: null }).status).toBe("NO_STRATEGY");
    expect(ev([fact()], { source: "TELEGRAM" }).status).toBe("NOT_APPLICABLE");
  });
  it("validation EXPIRES: a PASS report older than the validity period no longer makes a strategy eligible", () => {
    expect(ev([fact({ pass: { reportId: "r0", createdAt: "2025-11-01T00:00:00Z", policyVersion: "quant-validation-v1", fromVersion: 2 } })])).toMatchObject({ status: "VALIDATION_EXPIRED", strategyVersionId: "v1", validationReportId: "r0" });
    expect(evaluateEligibility({ source: "INDEPENDENT", family: "SETUP_BREAKOUT_LONG", strategies: [fact()], now, config: { mode: "ENFORCE", maxValidationAgeDays: 30 } }).status).toBe("VALIDATION_EXPIRED"); // 31 days old
    expect(ev([fact({ pass: { reportId: "rf", createdAt: "2026-07-01T00:00:00Z", policyVersion: "x", fromVersion: 2 } })]).status).toBe("VALIDATION_EXPIRED"); // a report dated in the future is not trusted
  });
  it("prefers an approved strategy, then the newest evidence; a suspended sibling never blocks a validated one", () => {
    const a = fact({ strategyId: "a", strategyName: "A", strategyVersionId: "va" }), b = fact({ strategyId: "b", strategyName: "B", strategyVersionId: "vb", state: "APPROVED_FOR_PAPER", pass: { reportId: "rb", createdAt: "2026-04-01T00:00:00Z", policyVersion: "quant-validation-v1", fromVersion: 1 } });
    expect(ev([a, b]).strategyVersionId).toBe("vb"); expect(ev([fact({ strategyId: "x", state: "SUSPENDED" }), a]).status).toBe("ELIGIBLE");
  });
  it("the family comes from the candidate's own recorded setup class, never from a guess", () => {
    expect(familyOfCandidate("INDEPENDENT", [{ kind: "rank" }, { kind: "setup", setupClass: "BREAKOUT_LONG" }])).toBe("SETUP_BREAKOUT_LONG");
    expect([familyOfCandidate("INDEPENDENT", [{ kind: "setup" }]), familyOfCandidate("INDEPENDENT", null), familyOfCandidate("TELEGRAM", [{ kind: "setup", setupClass: "BREAKOUT_LONG" }]), familyOfCandidate("INDEPENDENT", [{ kind: "setup", setupClass: "x; drop" }])]).toEqual([null, null, null, null]);
  });
  it("gate configuration is parsed strictly: ENFORCE unless told otherwise, and a typo refuses to start", () => {
    expect(loadGateConfig({})).toEqual({ mode: "ENFORCE", maxValidationAgeDays: 180 }); expect(loadGateConfig({ TWINS_QUANT_OPPORTUNITY_GATE: "annotate", TWINS_QUANT_VALIDATION_MAX_AGE_DAYS: "90" })).toEqual({ mode: "ANNOTATE", maxValidationAgeDays: 90 });
    expect(loadGateConfig({ TWINS_QUANT_OPPORTUNITY_GATE: "off" }).mode).toBe("OFF"); expect(() => loadGateConfig({ TWINS_QUANT_OPPORTUNITY_GATE: "Off" })).toThrow(); expect(() => loadGateConfig({ TWINS_QUANT_VALIDATION_MAX_AGE_DAYS: "0" })).toThrow();
  });
  it("rollback evidence: SUSPENDED is reachable from VALIDATED by a person only", () => {
    const f = { hasVersion: true, passReportForCurrentVersion: true };
    expect([transitionProblem("VALIDATED", "SUSPENDED", "USER", f), transitionProblem("VALIDATED", "SUSPENDED", "SYSTEM", f), transitionProblem("SUSPENDED", "APPROVED_FOR_PAPER", "USER", { ...f, passReportForCurrentVersion: false }), transitionProblem("VALIDATION_PENDING", "VALIDATED", "USER", f)]).toEqual([null, "HUMAN_ONLY_TRANSITION", "NO_PASSING_VALIDATION", "SYSTEM_ONLY_TRANSITION"]);
  });
});

describe("the decision engine with the gate: more conservative only", () => {
  const now = new Date("2026-06-01T04:00:00Z");
  const input = (sv: StrategyValidationRef | null | undefined): DecisionInput => ({ now, candidate: { id: "c1", source: "INDEPENDENT", state: "READY_FOR_DECISION", underlying: "TEST", exchange: "NSE", strike: null, optionType: null, expiry: null, side: "BUY", entryLow: 100, entryHigh: 100, stopLoss: 95, targets: [110], dataSource: "LIVE", expiresAt: new Date(now.getTime() + 3_600_000), setup: "BREAKOUT" },
    research: { assessment: "RESEARCH_SUPPORTIVE", halt: false, haltReason: null, missingRequired: [], contradictions: [], reports: [], evidenceIndex: [], packageVersion: "p1", packageSha256: "0".repeat(64) } as never, researchPackageId: "rp1", confidence: { id: "cf1", score: 80, calibrationStatus: "UNCALIBRATED", completeness: 0.9, missing: [], caps: [] },
    risk: { verdict: "ALLOWED", reasons: [], evidence: [], engineVersion: "r1", policyVersion: 1, sizeMultiplier: 1 } as never, riskAssessmentId: "ra1", sizing: { status: "SIZED", lots: 2, quantity: 100, maxLossAtStop: "500.00", riskPerLot: "250.00", grossExposure: "10000.00", modelVersion: "s1", riskBudget: { binding: "risk_percent" } } as never, simulationId: null, paperEnabled: true, ...(sv === undefined ? {} : { strategyValidation: sv }) });
  const ref = (o: Partial<StrategyValidationRef>): StrategyValidationRef => ({ mode: "ENFORCE", status: "ELIGIBLE", family: "SETUP_BREAKOUT_LONG", strategyId: "s1", strategyVersionId: "v1", strategyVersion: 2, validationReportId: "r1", policyVersion: "quant-validation-v1", linkId: "l1", detail: "d", ...o });
  it("without a gate the engine is unchanged; with an eligible strategy it still qualifies and records the exact version and report", () => {
    const base = decide(input(undefined)), ok = decide(input(ref({})));
    expect(base.outcome).toBe("QUALIFIED"); expect("strategyValidation" in base.provenance).toBe(false);
    expect(ok.outcome).toBe("QUALIFIED"); expect(ok.permittedSize).toEqual(base.permittedSize); // the gate never changes a size
    expect(ok.provenance.strategyValidation).toEqual({ mode: "ENFORCE", status: "ELIGIBLE", family: "SETUP_BREAKOUT_LONG", strategyId: "s1", strategyVersionId: "v1", strategyVersion: 2, validationReportId: "r1", policyVersion: "quant-validation-v1", linkId: "l1" });
    expect(ok.grantsApproval).toBe(false); // a person still approves
  });
  it("ENFORCE: every non-eligible status keeps the candidate research-only (EVALUATION_ONLY), with no permitted size", () => {
    for (const status of ["NO_STRATEGY", "RESEARCH_ONLY", "REJECTED", "SUSPENDED", "RETIRED", "VALIDATION_EXPIRED"] as const) { const d = decide(input(ref({ status, strategyVersionId: null, validationReportId: null })));
      expect([d.outcome, d.permittedSize, d.reasons.some((r) => r.code === `STRATEGY_${status}`)], status).toEqual(["EVALUATION_ONLY", null, true]); }
  });
  it("ANNOTATE records and changes nothing; NOT_APPLICABLE (a channel signal) is not gated", () => {
    expect(decide(input(ref({ mode: "ANNOTATE", status: "RESEARCH_ONLY" }))).outcome).toBe("QUALIFIED"); expect(decide(input(ref({ status: "NOT_APPLICABLE", family: null }))).outcome).toBe("QUALIFIED");
  });
  it("eligibility cannot rescue a candidate the risk engine or the stop-loss rule refuses", () => {
    const blocked = input(ref({})); (blocked.risk as unknown as { verdict: string; reasons: unknown[] }).verdict = "BLOCKED"; (blocked.risk as unknown as { reasons: unknown[] }).reasons = [{ code: "DAILY_LOSS_LIMIT", severity: "BLOCK", detail: "limit reached", correctiveAction: null }];
    expect(decide(blocked).outcome).not.toBe("QUALIFIED");
    const noStop = input(ref({})); (noStop.candidate as { stopLoss: number | null }).stopLoss = null; expect(decide(noStop).outcome).toBe("REJECT");
  });
});

describe("validation gates are configurable research gates, and their sensitivity is shown", () => {
  const m = (o: Record<string, unknown>) => ({ trades: 120, wins: 66, losses: 54, breakeven: 0, ambiguous: 2, winRate: 0.55, expectancy: "410.00", expectancyR: 0.4, tStat: 2.6, profitFactor: 1.35, maxDrawdownPct: 18, netProfit: "49200.00", totalCosts: "8000.00", netProfitExcludingAmbiguous: "48000.00", ...o });
  const run = { metrics: { OUT_OF_SAMPLE: m({}), "FOLD:1:TRAIN": m({ expectancyR: 0.5 }), "FOLD:2:TRAIN": m({ expectancyR: 0.5 }), "FOLD:3:TRAIN": m({ expectancyR: 0.5 }), "FOLD:1": m({ trades: 40 }), "FOLD:2": m({ trades: 40 }), "FOLD:3": m({ trades: 40, netProfit: "-100.00" }), "REGIME:SIDEWAYS": m({ netProfit: "30000.00" }), "REGIME:STRONG_UPTREND": m({ netProfit: "19200.00" }) },
    summary: { trades: 120, inSampleTrades: 0, outOfSampleTrades: 120, netProfit: "49200.00", outOfSampleNetProfit: "49200.00", ambiguousTrades: 2, signals: 150, skipped: {}, trials: 1, folds: 3, split: "WALK_FORWARD", breakdownBasis: "OUT_OF_SAMPLE" as const, chosen: [], bars: 10000, notModelled: [], versions: {} } };
  const ctx = { provenance: "REAL" as const, datasetQuality: "OK" as const, feeSources: ["OFFICIAL"] };
  it("the default policy keeps its version; a changed gate gets a new, deterministic version and changes the verdict it should", () => {
    expect(loadValidationPolicy({})).toEqual(DEFAULT_VALIDATION_POLICY); expect(DEFAULT_VALIDATION_POLICY.policyVersion).toBe(VALIDATION_POLICY_VERSION);
    expect(validateRun(run, ctx).verdict).toBe("PASS");
    const strict = loadValidationPolicy({ TWINS_QUANT_MIN_OOS_TRADES: "200" });
    expect(strict.policyVersion).toMatch(/^quant-validation-v1\+[0-9a-f]{12}$/); expect(loadValidationPolicy({ TWINS_QUANT_MIN_OOS_TRADES: "200" }).policyVersion).toBe(strict.policyVersion); expect(strict.isDefault).toBe(false);
    const v = validateRun(run, ctx, strict); expect([v.verdict, v.policyVersion, v.criteria.find((c) => c.id === "SAMPLE_SIZE")?.required]).toEqual(["INSUFFICIENT_EVIDENCE", strict.policyVersion, "at least 200"]);
    expect(loadValidationPolicy({ TWINS_QUANT_MIN_OOS_TRADES: "100" }).isDefault).toBe(true);
  });
  it("a gate can be tightened or loosened within bounds, never switched off", () => {
    for (const env of [{ TWINS_QUANT_MIN_OOS_TRADES: "5" }, { TWINS_QUANT_MIN_PROFIT_FACTOR: "0.5" }, { TWINS_QUANT_MAX_DRAWDOWN_PCT: "100" }, { TWINS_QUANT_ALPHA: "0.5" }, { TWINS_QUANT_MIN_FOLDS: "1" }, { TWINS_QUANT_MIN_OOS_TRADES: "abc" }]) expect(() => loadValidationPolicy(env), JSON.stringify(env)).toThrow();
  });
  it("sensitivity: each gate moved one at a time; a PASS that flips under a stricter gate is marginal", () => {
    const s = thresholdSensitivity(run, ctx);
    expect(s.base).toEqual({ policyVersion: "quant-validation-v1", verdict: "PASS" });
    expect(s.rows.find((r) => r.gate === "minOutOfSampleTrades" && r.direction === "STRICTER")).toMatchObject({ value: 200, inForce: 100, verdict: "INSUFFICIENT_EVIDENCE", changes: true });
    expect(s.rows.find((r) => r.gate === "minProfitFactor" && r.direction === "STRICTER")).toMatchObject({ value: 1.5, verdict: "FAIL", changes: true });
    expect(s.rows.find((r) => r.gate === "maxDrawdownPct" && r.direction === "STRICTER")).toMatchObject({ value: 15, verdict: "FAIL" });
    expect(s.rows.find((r) => r.gate === "minProfitableFoldShare" && r.direction === "STRICTER")).toMatchObject({ value: 0.8, verdict: "FAIL" }); // 2 of 3 folds profitable
    expect(s.rows.filter((r) => r.direction === "LOOSER").every((r) => r.verdict === "PASS")).toBe(true); expect(s.marginal).toBe(true);
    expect(validateRun(run, ctx).verdict).toBe("PASS"); // the diagnostic changed nothing
  });
});

describe("learning from attributed paper outcomes", () => {
  const BASE: Baseline = { trades: 150, winRate: 0.55, expectancyR: 0.4, profitFactor: 1.4, maxDrawdownPct: 15, reportId: "r1", runId: "run1", regimeExpectancyR: { SIDEWAYS: { trades: 40, expectancyR: -0.3 }, STRONG_UPTREND: { trades: 60, expectancyR: 0.9 } } };
  const mk = (pattern: string, o: (i: number) => Partial<AttributedOutcome> = () => ({})): AttributedOutcome[] => [...pattern].map((c, i) => ({ id: `o${String(i).padStart(2, "0")}`, closedAt: new Date(Date.UTC(2026, 0, 5 + i, 9)).toISOString(), openedAt: new Date(Date.UTC(2026, 0, 5 + i, 4)).toISOString(), instrument: "TEST", side: "BUY", pnl: c === "W" ? 1500 : -1000, rMultiple: c === "W" ? 1.5 : -1, exitReason: c === "W" ? "TARGET" : "STOP", entryPrice: 100, exitPrice: c === "W" ? 115 : 90, plannedEntryLow: 100, plannedEntryHigh: 100, plannedStop: 90, regime: null, ...o(i) }));
  it("says INSUFFICIENT_DATA below the minimum sample: individual wins and losses change nothing", () => {
    const r = analyseStrategy({ outcomes: mk("LLLLLLLLLLLLLLLLLLL"), baseline: BASE, strategyState: "APPROVED_FOR_PAPER" }); // 19 straight losses
    expect([r.status, r.signals, r.proposals, r.severity, r.verifiable]).toEqual(["INSUFFICIENT_DATA", [], [], "INFO", 19]); expect(r.notes[0]).toMatch(/at least 20/); expect(LEARNING_POLICY.minTrades).toBe(20);
  });
  it("degradation is a statistical finding against the validated baseline, with the numbers", () => {
    const r = analyseStrategy({ outcomes: mk("LLWLLLWLLWLLLLWLWLLW"), baseline: BASE, strategyState: "APPROVED_FOR_PAPER" });
    expect(r.overall).toMatchObject({ trades: 20, wins: 6, losses: 14, winRate: 0.3, winRateCi95: [0.145477, 0.518973], meanR: -0.25, sdR: 1.175406, profitFactor: 0.642857, netPnl: -5000, maxDrawdown: 6500, maxLosingRun: 4 });
    expect(r.signals.map((s) => [s.code, s.statistic])).toEqual([["WIN_RATE_BELOW_VALIDATED", 0.3], ["EXPECTANCY_BELOW_VALIDATED", -2.473093]]); // not NEGATIVE_EXPECTANCY (t = -0.95), not an implausible run (p = 0.041), no drift alarm
    expect([r.status, r.severity]).toEqual(["ASSESSED", "ALERT"]); expect(r.proposals.map((p) => p.kind)).toEqual(["SUSPENSION_PROPOSAL"]);
    // the same evidence proposes nothing to suspend when the strategy cannot feed paper opportunities anyway
    expect(analyseStrategy({ outcomes: mk("LLWLLLWLLWLLLLWLWLLW"), baseline: BASE, strategyState: "SUSPENDED" }).proposals).toEqual([]);
  });
  it("a healthy record raises nothing; a late sustained slide raises DRIFT at the trade where it crossed", () => {
    const ok = analyseStrategy({ outcomes: mk("WLWWLWLWWLWLWWLWLWWL"), baseline: BASE, strategyState: "APPROVED_FOR_PAPER" });
    expect([ok.signals, ok.severity, ok.proposals, ok.overall.meanR]).toEqual([[], "INFO", [], 0.5]);
    const slide = analyseStrategy({ outcomes: mk("WLWLWLWLWLLLLLLLLLLL"), baseline: BASE, strategyState: "VALIDATED" });
    expect(slide.signals.map((s) => [s.code, s.statistic])).toEqual([["WIN_RATE_BELOW_VALIDATED", 0.25], ["EXPECTANCY_BELOW_VALIDATED", -3.120598], ["DRIFT", 15], ["LOSING_RUN_IMPLAUSIBLE", 0.000153]]);
    expect(slide.overall.meanR).toBe(-0.375); expect(slide.proposals[0]?.kind).toBe("SUSPENSION_PROPOSAL");
  });
  it("without a baseline only the test against zero is made, and the report says so", () => {
    const r = analyseStrategy({ outcomes: mk("LLLLLLLLLLLLLLLLLLWL"), baseline: null, strategyState: "APPROVED_FOR_PAPER" });
    expect(r.signals.map((s) => s.code)).toEqual(["NEGATIVE_EXPECTANCY"]); expect(r.severity).toBe("ALERT"); expect(r.notes.join(" ")).toMatch(/No validated baseline/);
  });
  it("an outcome without a recorded result is UNVERIFIABLE: counted, excluded, never assumed", () => {
    const xs = mk("WLWWLWLWWLWLWWLWLWWLLL", (i) => (i >= 20 ? { pnl: null, rMultiple: null, exitReason: null, exitPrice: null } : {}));
    const r = analyseStrategy({ outcomes: xs, baseline: BASE, strategyState: "APPROVED_FOR_PAPER" });
    expect([r.attributed, r.verifiable, r.unverifiable, r.overall.trades]).toEqual([22, 20, 2, 20]); expect(r.trades.filter((t) => t.result === "UNVERIFIABLE").map((t) => t.causes)).toEqual([["RESULT_NOT_RECORDED"], ["RESULT_NOT_RECORDED"]]);
  });
  it("a cause is named only with its evidence; otherwise it is UNCERTAIN", () => {
    const o = mk("L")[0] as AttributedOutcome;
    expect(analyseTrade(o, BASE)).toMatchObject({ result: "LOSS", regime: "NOT_AVAILABLE", entryQuality: { status: "AS_PLANNED", slipOfRisk: 0 }, exitQuality: { status: "AT_STOP", gapOfRisk: 0 }, causes: ["UNCERTAIN"] });
    expect(analyseTrade({ ...o, entryPrice: 104 }, BASE)).toMatchObject({ entryQuality: { status: "WORSE_THAN_PLANNED", slipOfRisk: 0.4 }, causes: ["ENTRY_WORSE_THAN_PLANNED"] });
    expect(analyseTrade({ ...o, exitPrice: 86 }, BASE)).toMatchObject({ exitQuality: { status: "BEYOND_STOP", gapOfRisk: 0.4 }, causes: ["EXIT_BEYOND_STOP"] });
    expect(analyseTrade({ ...o, regime: "SIDEWAYS" }, BASE).causes).toEqual(["REGIME_NEGATIVE_IN_VALIDATION"]); expect(analyseTrade({ ...o, regime: "STRONG_UPTREND" }, BASE).causes).toEqual(["UNCERTAIN"]);
    expect(analyseTrade({ ...o, plannedStop: null }, BASE)).toMatchObject({ entryQuality: { status: "NOT_MEASURABLE" }, exitQuality: { status: "NOT_MEASURABLE" }, causes: ["UNCERTAIN"] });
    expect(analyseTrade({ ...mk("W")[0] as AttributedOutcome, entryPrice: 104 }, BASE).causes).toEqual([]); // a win has no failure cause
  });
  it("regime attribution drives a RESEARCH proposal only when a regime is significantly negative on enough trades", () => {
    const xs = mk("WLWWLWLWWLWLLLLLLLLLLLLLL", (i) => ({ regime: i < 12 ? "STRONG_UPTREND" : "SIDEWAYS" }));
    const r = analyseStrategy({ outcomes: xs, baseline: BASE, strategyState: "APPROVED_FOR_PAPER" });
    expect(Object.fromEntries(Object.entries(r.byRegime).map(([k, v]) => [k, [v.trades, v.meanR]]))).toEqual({ SIDEWAYS: [13, -1], STRONG_UPTREND: [12, 0.458333] });
    expect(r.proposals.filter((p) => p.kind === "IMPROVEMENT_PROPOSAL")).toEqual([]); // every SIDEWAYS trade lost the same amount: no variance, so no test can be made; nothing is proposed
    const mixed = analyseStrategy({ outcomes: mk("WLWWLWLWWLWLLLLLLLLLLLLWL", (i) => ({ regime: i < 12 ? "STRONG_UPTREND" : "SIDEWAYS" })), baseline: BASE, strategyState: "APPROVED_FOR_PAPER" });
    expect(mixed.proposals.filter((p) => p.kind === "IMPROVEMENT_PROPOSAL").map((p) => p.evidence["regime"])).toEqual(["SIDEWAYS"]); expect(mixed.proposals.find((p) => p.kind === "IMPROVEMENT_PROPOSAL")?.summary).toMatch(/new version in RESEARCH/);
  });
  it("version comparison shows figures with their sample sizes and declares no winner", () => {
    const a = { version: 1, baseline: BASE, live: rollingOf(mk("WLWWLWLWWLWLWWLWLWWL")) }, b = { version: 2, baseline: null, live: rollingOf(mk("WWL")) };
    const c = compareVersions(a, b);
    expect(c.rows.find((r) => r.metric === "paper trades")).toEqual({ metric: "paper trades", a: 20, b: 3 }); expect(c.rows.find((r) => r.metric === "validated mean R")).toEqual({ metric: "validated mean R", a: 0.4, b: null });
    expect(c.caution).toEqual(["version 2 has no validated baseline", "version 2 has 3 paper trade(s): fewer than 20, so its paper figures are not evidence"]);
  });
});
