/**
 * R5 SIGNAL RECONSTRUCTION AND REPLAY: correctness. Every expected price, charge and P&L below was calculated INDEPENDENTLY of the engine (Python's Decimal with ceiling rounding per charge, the
 * same fee schedule as r5QuantCore.test.ts) and is written as a literal. The messages and bars are hand-made FIXTURES so that each rule is exercised alone. Nothing here is market data and no
 * result says anything about any channel.
 */
import { describe, expect, it } from "vitest";
import type { FeeSchedule } from "../../../packages/planning/src/index";
import { CONFIDENCE_FACTORS, QuantError, followUpOf, optionInstrumentId, prepareSeries, reconstructSignals, replaySignals, signalInstrument, validateRun,
  type BacktestSpec, type BarInput, type OriginalRecord, type ReplaySignal, type SignalOutcome, type SignalUpdate } from "../../../packages/quant/src/index";

const T0 = Date.parse("2026-01-05T09:15:00+05:30"); // a Monday, the session open
const bar = (i: number, o: number, h: number, l: number, c: number): BarInput => ({ t: T0 + i * 300_000, o: o.toFixed(2), h: h.toFixed(2), l: l.toFixed(2), c: c.toFixed(2), v: "1000" });
const FEES: FeeSchedule = { feeVersion: "test-fees-1", sourceKind: "FIXTURE", sourceRef: null, effectiveFrom: "2020-01-01T00:00:00Z", effectiveTo: null, segment: "TEST", brokerage: { kind: "FLAT", perOrder: "20" }, exchangeChargePct: "0.05", sebiPct: "0.0001", stampDutyBuyPct: "0.003", sttSellPct: "0.0625", sttBuyPct: "0", gstPctOnServices: "18", otherPerOrder: "0" };
const spec = (o: Partial<BacktestSpec["execution"]> = {}, lots = 2): BacktestSpec => ({ instruments: ["NSE:TEST"], intervalSeconds: 300, from: "2026-01-01", to: "2026-01-31", capital: "1000000", sizing: { kind: "FIXED_LOTS", lots }, execution: { slippageBps: 0, spreadBps: 0, targetIndex: 0, maxHoldBars: null, squareOffIntraday: false, allowShort: true, embargoBars: 0, ...o },
  terms: { "NSE:TEST": { lotSize: 50, tickSize: "0.05", segment: "TEST", source: "test" } }, fees: [FEES], split: { kind: "NONE" }, parameterGrid: [], seed: null });
const rec = (o: Partial<OriginalRecord> = {}): OriginalRecord => ({ kind: "ORIGINAL", market: "NSE", marketSource: "batch_default", instrumentType: "equity", underlying: "TEST", expiryDate: null, strike: null, optionType: null, side: "BUY", entry: { type: "at", price: 100 }, stopLoss: 95, targets: [105, 110], levelBasis: null, timeValidity: null, missing: [], ambiguous: [], warnings: [], editedLate: false, updates: [], duplicateOf: null, versions: { reconstruction: "t", normalizer: "t", parser: "t" }, ...o });
/** A signal whose message arrives one minute into bar 0, so the first bar it may use is bar 1. */
const sig = (o: Partial<OriginalRecord> = {}, s: Partial<ReplaySignal> = {}): ReplaySignal => ({ id: "00000000-0000-4000-8000-000000000001", sourceRef: "1", messageAt: T0 + 60_000, state: "PARSED", confidence: 0.9, record: rec(o), ...s });
const upd = (minutesAfterT0: number, relation: SignalUpdate["relation"], value: Record<string, unknown> = {}): SignalUpdate => ({ ref: `u${minutesAfterT0}`, at: new Date(T0 + minutesAfterT0 * 60_000).toISOString(), relation, value, method: "REPLY" });
const one = async (bars: BarInput[], s: ReplaySignal, sp: BacktestSpec = spec(), parameters: Record<string, number> = {}) => { const r = await replaySignals({ signals: [s], parameters, spec: sp, series: [prepareSeries("NSE:TEST", 300, bars)], sourceLabel: "Fixture channel" }); return { o: r.outcomes[0] as SignalOutcome, t: r.result.trades[0], r: r.result }; };
const lead = bar(0, 100, 101, 99, 100); // bar 0 is in progress when the message arrives: never used

describe("replay: entries, exits and charges to the paisa", () => {
  it("a limit entry, then two targets: the position is split equally and each leg is charged separately", async () => {
    const { o, t } = await one([lead, bar(1, 101, 102, 99.5, 101), bar(2, 101, 106, 100.5, 105.5), bar(3, 105.5, 111, 105, 110)], sig());
    expect([o.outcome, o.reason, o.netPnl]).toEqual(["TARGET_2_HIT", null, "659.8700"]);
    // BUY 100 x 100.00; SELL 50 x 105.00 and 50 x 110.00. gross 250 + 500. charges: 29.82 + 30.01 + 30.30 = 90.13
    expect(t).toMatchObject({ entryPrice: "100.0000", exitPrice: "107.5000", quantity: 100, grossPnl: "750.0000", totalCosts: "90.1300", netPnl: "659.8700", exitReason: "TARGET", ambiguous: false, segment: "FOLD_1" });
    expect(o.evidence).toMatchObject({ targetsHit: 2, result: "WIN", claimAgreement: "NO_CLAIM", legs: [{ price: "105.0000", quantity: 50, reason: "TARGET" }, { price: "110.0000", quantity: 50, reason: "TARGET" }] });
    expect(t?.detail.riskAmount).toBe("500.0000"); expect(t?.detail.rMultiple).toBe(1.31974);
  });
  it("NO LOOK-AHEAD: the bar in progress when the message arrives is never used, even though it trades through the entry", async () => {
    // bar 0 touches 100 and then runs to the target; a replay that used it would report a win. The first usable bar is bar 1, which never trades back to 100.
    const { o } = await one([bar(0, 101, 111, 99, 110), bar(1, 110, 112, 109, 111), bar(2, 111, 112, 110, 111)], sig({}, {}), spec(), { entryValidBars: 2 });
    expect([o.outcome, o.reason]).toEqual(["EXPIRED", "ENTRY_NOT_REACHED"]);
    // and a message exactly at a bar's open may use that bar
    const at = await one([lead, bar(1, 100, 106, 99.5, 105)], sig({ targets: [105] }, { messageAt: T0 + 300_000 }));
    expect(at.o.evidence).toMatchObject({ entry: { barAt: new Date(T0 + 300_000).toISOString(), fillPrice: "100.0000" } });
  });
  it("a stop entry pays slippage and half the spread, and so does the stop: the same numbers as the backtest engine", async () => {
    const { o, t } = await one([lead, bar(1, 99, 100.5, 98.5, 100.2), bar(2, 100.2, 100.5, 94, 96)], sig({ entry: { type: "above", price: 100 }, targets: [105] }), spec({ slippageBps: 5, spreadBps: 10 }));
    // entry 100 x (1 + 10 bps) = 100.10; stop 95 x (1 - 10 bps) = 94.905 -> 94.90. gross -520.00, charges 65.01
    expect(o.outcome).toBe("STOPLOSS_HIT"); expect(t).toMatchObject({ entryPrice: "100.1000", exitPrice: "94.9000", grossPnl: "-520.0000", totalCosts: "65.0100", netPnl: "-585.0100", exitReason: "STOP", ambiguous: false });
  });
  it("a gap through the stop fills at the open, not at the stop", async () => {
    const { o, t } = await one([lead, bar(1, 100, 101, 99.5, 100.5), bar(2, 93, 94, 92, 93)], sig({ targets: [105] }));
    expect(o.outcome).toBe("STOPLOSS_HIT"); expect(t).toMatchObject({ exitPrice: "93.0000", exitReason: "GAP_STOP", grossPnl: "-700.0000", totalCosts: "64.7400", netPnl: "-764.7400" });
  });
  it("a short is the mirror image", async () => {
    const { o, t } = await one([lead, bar(1, 99, 100.5, 98.5, 99), bar(2, 99, 99.5, 94.5, 95)], sig({ side: "SELL", entry: { type: "at", price: 100 }, stopLoss: 105, targets: [95] }));
    expect(o.outcome).toBe("TARGET_1_HIT"); expect(t).toMatchObject({ side: "SELL", entryPrice: "100.0000", exitPrice: "95.0000", grossPnl: "500.0000", totalCosts: "65.2800", netPnl: "434.7200" });
  });
  it("entry kinds: market fills at the first usable open; a range fills inside it at the open, or at its far bound from outside", async () => {
    const m = await one([lead, bar(1, 101, 106, 100.5, 105)], sig({ entry: { type: "market" }, targets: [105] }));
    expect(m.o.evidence).toMatchObject({ entry: { fillPrice: "101.0000" } }); expect(m.o.outcome).toBe("TARGET_1_HIT");
    const inside = await one([lead, bar(1, 99.5, 99.8, 99, 99.5), bar(2, 99.5, 106, 99, 105)], sig({ entry: { type: "range", low: 99, high: 100 }, targets: [105] }));
    expect(inside.o.evidence).toMatchObject({ entry: { fillPrice: "99.5000" } });
    const above = await one([lead, bar(1, 102, 102.5, 99.9, 101), bar(2, 101, 106, 100.5, 105)], sig({ entry: { type: "range", low: 99, high: 100 }, targets: [105] }));
    expect(above.o.evidence).toMatchObject({ entry: { fillPrice: "100.0000" } });
  });
});

describe("replay: what cannot be known is said, not guessed", () => {
  it("the stop and a target inside ONE bar: AMBIGUOUS, the stop is taken, and the trade is flagged", async () => {
    const { o, t } = await one([lead, bar(1, 100.5, 101, 99.8, 100.5), bar(2, 100.5, 106, 94, 100)], sig({ targets: [105] }));
    expect([o.outcome, o.reason]).toEqual(["AMBIGUOUS", "STOP_AND_TARGET_IN_ONE_BAR"]); expect(t).toMatchObject({ exitPrice: "95.0000", ambiguous: true, grossPnl: "-500.0000", totalCosts: "64.9800", netPnl: "-564.9800" });
  });
  it("on the ENTRY bar a level is credited only when the path makes its order certain", async () => {
    // limit entry reached from above, then the stop below it in the same bar: the stop certainly came after the entry
    const certain = await one([lead, bar(1, 101, 102, 94, 96)], sig({ targets: [105] }));
    expect([certain.o.outcome, certain.t?.ambiguous]).toEqual(["STOPLOSS_HIT", false]);
    // stop entry reached from below with the stop also inside the bar: the stop may have traded BEFORE the entry
    const unknown = await one([lead, bar(1, 99, 101, 94, 97)], sig({ entry: { type: "above", price: 100 }, targets: [105] }));
    expect([unknown.o.outcome, unknown.t?.ambiguous]).toEqual(["AMBIGUOUS", true]);
    // limit entry with a target above it in the same bar: the high may have come before the dip, so the target is NOT credited on that bar
    const notCredited = await one([lead, bar(1, 101, 106, 99.5, 101), bar(2, 101, 102, 94, 95)], sig({ targets: [105] }));
    expect([notCredited.o.outcome, (notCredited.o.evidence as { targetsHit: number }).targetsHit]).toEqual(["STOPLOSS_HIT", 0]);
    // stop entry with a target beyond it in the same bar: the price passed the entry on its way to the target
    const credited = await one([lead, bar(1, 99, 106, 98.5, 105.5)], sig({ entry: { type: "above", price: 100 }, targets: [105] }));
    expect(credited.o.outcome).toBe("TARGET_1_HIT");
  });
  it("every reason a signal is UNVERIFIABLE, and none of them produces a trade", async () => {
    const bars = [lead, bar(1, 100, 101, 99.5, 100.5), bar(2, 100.5, 101, 100, 100.5)];
    const cases: Array<[string, ReplaySignal, BacktestSpec?]> = [
      ["NEEDS_REVIEW", sig({}, { state: "NEEDS_REVIEW" })], ["EDITED_AFTER_POSTING", sig({ editedLate: true })], ["LOW_RECONSTRUCTION_CONFIDENCE", sig({}, { confidence: 0.54 })], ["INSTRUMENT_NOT_FULLY_STATED", sig({ market: null })],
      ["ENTRY_NOT_STATED", sig({ entry: null })], ["STOP_NOT_STATED", sig({ stopLoss: null })], ["LEVELS_INCONSISTENT", sig({ stopLoss: 101 })], ["LEVELS_INCONSISTENT", sig({ targets: [99] })], ["NO_MARKET_DATA", sig({ underlying: "OTHER" })],
      ["SHORT_NOT_ALLOWED", sig({ side: "SELL", stopLoss: 105, targets: [95] }), spec({ allowShort: false })], ["NO_MARKET_DATA_AT_SIGNAL", sig({}, { messageAt: T0 + 86_400_000 * 30 })], ["DATA_ENDS_BEFORE_OUTCOME", sig({ targets: [150] })],
      ["LEVELS_NOT_ON_PREMIUM", sig({ instrumentType: "option", expiryDate: "2026-01-29", strike: 22000, optionType: "CE", levelBasis: "underlying" })],
    ];
    for (const [reason, s, sp] of cases) { const { o, r } = await one(bars, s, sp ?? spec()); expect([o.outcome, o.reason, o.netPnl], reason).toEqual(["UNVERIFIABLE", reason, null]); expect(r.trades, reason).toHaveLength(0); expect(r.summary.skipped[reason], reason).toBe(1); }
  });
  it("EXPIRED: the entry is never reached in time, or the price is already through the stop or the targets", async () => {
    expect((await one([lead, bar(1, 101, 102, 100.5, 101), bar(2, 101, 102, 100.5, 101), bar(3, 101, 102, 100.5, 101)], sig(), spec(), { entryValidBars: 2 })).o).toMatchObject({ outcome: "EXPIRED", reason: "ENTRY_NOT_REACHED" });
    expect((await one([lead, bar(1, 94, 94.5, 93, 94)], sig())).o).toMatchObject({ outcome: "EXPIRED", reason: "PRICE_BEYOND_STOP_AT_ENTRY" });
    expect((await one([lead, bar(1, 112, 113, 111, 112)], sig({ entry: { type: "above", price: 100 } }))).o).toMatchObject({ outcome: "EXPIRED", reason: "PRICE_BEYOND_TARGETS_AT_ENTRY" });
  });
});

describe("replay: the channel's own updates, applied causally", () => {
  it("a cancellation before the entry cancels; after the entry it closes at the next open", async () => {
    const before = await one([lead, bar(1, 101, 102, 100.5, 101), bar(2, 101, 102, 99, 100)], sig({ updates: [upd(8, "CANCELLATION")] }));
    expect([before.o.outcome, before.o.reason, before.r.trades.length]).toEqual(["CANCELLED", "CANCELLED_BEFORE_ENTRY", 0]);
    const after = await one([lead, bar(1, 100, 101, 99.5, 100.5), bar(2, 103, 104, 102, 103)], sig({ updates: [upd(8, "EXIT")] }));
    // BUY 100 x 100.00, closed at the open of bar 2 (103.00): gross 300.00, charges 65.97
    expect([after.o.outcome, after.o.reason]).toEqual(["PARTIAL_PROFIT", "CLOSED_ON_INSTRUCTION"]); expect(after.t).toMatchObject({ exitPrice: "103.0000", exitReason: "TIME_EXIT", grossPnl: "300.0000", totalCosts: "65.9700", netPnl: "234.0300" });
    const loss = await one([lead, bar(1, 100, 101, 99.5, 100.5), bar(2, 98, 98.5, 97, 98)], sig({ updates: [upd(8, "EXIT")] }));
    expect([loss.o.outcome, loss.o.reason, loss.o.netPnl]).toEqual(["TIME_EXIT", "SIGNAL_EXIT_AT_LOSS", "-265.3500"]);
  });
  it("a stop moved to cost and then hit is BREAKEVEN (a loss of the charges), and an update never acts before its own message", async () => {
    const bars = [lead, bar(1, 100, 101, 99.5, 100.5), bar(2, 100.5, 102, 100.2, 101), bar(3, 101, 101.5, 99.8, 100)];
    const moved = await one(bars, sig({ targets: [110], updates: [upd(12, "STOP_UPDATE", { stop: "COST" })] }));
    expect([moved.o.outcome, moved.o.reason]).toEqual(["BREAKEVEN", "STOPPED_AT_MOVED_STOP"]); expect(moved.t).toMatchObject({ exitPrice: "100.0000", grossPnl: "0.0000", totalCosts: "65.5900", netPnl: "-65.5900" });
    expect(moved.o.evidence).toMatchObject({ initialStop: "95.0000", finalStop: "100.0000", updatesApplied: [{ relation: "STOP_UPDATE", fromBar: new Date(T0 + 900_000).toISOString() }] });
    // the same update posted AFTER bar 3 opened cannot protect bar 3: the position is still open at the end of the data
    const late = await one(bars, sig({ targets: [110], updates: [upd(16, "STOP_UPDATE", { stop: "COST" })] }));
    expect([late.o.outcome, late.o.reason]).toEqual(["UNVERIFIABLE", "DATA_ENDS_BEFORE_OUTCOME"]);
  });
  it("half is booked only when the channel says half; an update without a value is recorded and not applied", async () => {
    const bars = [lead, bar(1, 100, 101, 99.5, 100.5), bar(2, 102, 103, 101.5, 102.5), bar(3, 102.5, 111, 102, 110)];
    const half = await one(bars, sig({ targets: [110], updates: [upd(8, "PARTIAL_BOOKING", { fraction: 0.5 })] }));
    // 50 x 102.00 at the open of bar 2, 50 x 110.00 at the target: gross 100 + 500, charges 89.94
    expect(half.o.outcome).toBe("TARGET_1_HIT"); expect(half.t).toMatchObject({ grossPnl: "600.0000", totalCosts: "89.9400", netPnl: "510.0600" });
    const vague = await one(bars, sig({ targets: [110], updates: [upd(8, "PARTIAL_BOOKING", { fraction: null }), upd(9, "STOP_UPDATE", { stop: null })] }));
    expect(vague.o.evidence).toMatchObject({ updatesApplied: [], updatesNotApplied: [{ relation: "PARTIAL_BOOKING", why: "FRACTION_NOT_STATED" }, { relation: "STOP_UPDATE", why: "VALUE_NOT_STATED" }] });
    expect(vague.t).toMatchObject({ grossPnl: "1000.0000" });
  });
  it("a channel's own result claim is compared with the replay and never decides it", async () => {
    const bars = [lead, bar(1, 100, 101, 99.5, 100.5), bar(2, 100.5, 101, 94, 95)];
    const claimed = await one(bars, sig({ targets: [105], updates: [upd(8, "OUTCOME_CLAIM", { claim: "TARGET", index: 1 })] }));
    expect([claimed.o.outcome, (claimed.o.evidence as { claimAgreement: string }).claimAgreement]).toEqual(["STOPLOSS_HIT", "DISAGREES"]);
    expect((claimed.r.metrics["OUTCOMES"] as { claimAgreement: Record<string, number> }).claimAgreement).toEqual({ DISAGREES: 1 });
  });
});

describe("replay: the run as a whole", () => {
  const bars = [lead, bar(1, 101, 102, 99.5, 101), bar(2, 101, 106, 100.5, 105.5), bar(3, 105.5, 111, 105, 110)];
  const many = (): ReplaySignal[] => [sig(), sig({ stopLoss: null }, { id: "00000000-0000-4000-8000-000000000002", sourceRef: "2" }), sig({}, { id: "00000000-0000-4000-8000-000000000003", sourceRef: "3", state: "DUPLICATE", confidence: 0 })];
  it("is deterministic, reports what it could not score, and feeds the same statistics as a backtest", async () => {
    const run = () => replaySignals({ signals: many(), parameters: {}, spec: spec(), series: [prepareSeries("NSE:TEST", 300, bars)], sourceLabel: "Fixture channel" });
    const a = await run(), b = await run();
    expect(a.result.checksum).toBe(b.result.checksum); expect(a.result.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(a.outcomes.map((o) => [o.sourceRef, o.outcome])).toEqual([["1", "TARGET_2_HIT"], ["2", "UNVERIFIABLE"]]); // a duplicate has no outcome: it is not a signal of its own
    expect(a.result.summary).toMatchObject({ split: "REPLAY", trades: 1, signals: 2, trials: 1, folds: 4, skipped: { STOP_NOT_STATED: 1, DUPLICATE: 1 }, replay: { originals: 2, duplicates: 1, verifiable: 1, verifiableShare: 0.5, outcomes: { TARGET_2_HIT: 1, UNVERIFIABLE: 1 }, sourceLabel: "Fixture channel" } });
    expect(Object.keys(a.result.metrics)).toEqual(expect.arrayContaining(["ALL", "OUT_OF_SAMPLE", "FOLD:1", "FOLD:4", "CHANNEL:Fixture channel", "STYLE:EQUITY_BUY", "ENTRY:AT", "INSTRUMENT:NSE:TEST", "SIDE:BUY", "OUTCOMES"]));
    expect(a.result.metrics["ALL"]).toMatchObject({ trades: 1, wins: 1, netProfit: "659.87", totalCosts: "90.13" });
    const changed = await replaySignals({ signals: many(), parameters: {}, spec: spec(), series: [prepareSeries("NSE:TEST", 300, [...bars.slice(0, 3), bar(3, 105.5, 109, 105, 108)])], sourceLabel: "Fixture channel" });
    expect(changed.result.checksum).not.toBe(a.result.checksum);
  });
  it("refuses a parameter grid (nothing is fitted) and unknown settings", async () => {
    await expect(replaySignals({ signals: many(), parameters: {}, spec: { ...spec(), parameterGrid: [{ entryValidBars: 3 }] }, series: [prepareSeries("NSE:TEST", 300, bars)], sourceLabel: "x" })).rejects.toThrow(QuantError);
    await expect(replaySignals({ signals: many(), parameters: { lookahead: 1 }, spec: spec(), series: [prepareSeries("NSE:TEST", 300, bars)], sourceLabel: "x" })).rejects.toThrow(/unknown parameter/);
  });
  it("a fixture signal history, or fixture bars, can never validate a strategy", async () => {
    const r = await replaySignals({ signals: many(), parameters: {}, spec: spec(), series: [prepareSeries("NSE:TEST", 300, bars)], sourceLabel: "Fixture channel" });
    const v = (ctx: Parameters<typeof validateRun>[1]) => { const x = validateRun(r.result, ctx); return [x.verdict, Object.fromEntries(x.criteria.map((c) => [c.id, c.pass]))] as const; };
    const [fixtureSignals, c1] = v({ provenance: "REAL", datasetQuality: "OK", feeSources: ["OFFICIAL"], signalProvenance: "FIXTURE" });
    expect(fixtureSignals).toBe("INSUFFICIENT_EVIDENCE"); expect(c1).toMatchObject({ DATA_REAL: true, SIGNALS_REAL: false, VERIFIABLE_SHARE: false, DEGRADATION: null });
    expect(v({ provenance: "FIXTURE", datasetQuality: "OK", feeSources: ["OFFICIAL"], signalProvenance: "REAL" })[0]).toBe("INSUFFICIENT_EVIDENCE");
    expect(v({ provenance: "REAL", datasetQuality: "OK", feeSources: ["OFFICIAL"], signalProvenance: "REAL" })[0]).toBe("INSUFFICIENT_EVIDENCE"); // one trade: the sample is too small
  });
});

describe("reconstruction: originals, updates, duplicates, edits", () => {
  const at = (hm: string, day = "2026-01-05") => `${day}T${hm}:00+05:30`;
  const build = (messages: unknown[], extra: Record<string, unknown> = {}) => reconstructSignals({ name: "Fixture set", sourceKind: "STRUCTURED", sourceLabel: "Fixture channel", provenance: "FIXTURE", permissionNote: "A synthetic fixture written for tests.", defaultMarket: "NSE", content: { format: "twins-signals-v1", messages }, ...extra });
  it("classifies and links: an original, its duplicate, a reply update, a claim, an unlinkable follow-up and chatter", () => {
    const set = build([
      { ref: "1", at: at("09:20"), text: "BUY RELIANCE @ 2500 SL 2470 TGT 2530 2560" }, { ref: "2", at: at("09:21"), text: "BUY RELIANCE @ 2500 SL 2470 TGT 2530 2560" }, { ref: "3", at: at("10:05"), replyTo: "1", text: "Trail SL to cost" },
      { ref: "4", at: at("11:00"), text: "Target 1 hit" }, { ref: "5", at: at("09:20", "2026-01-06"), text: "SELL TCS @ 3900 SL 3940 TGT 3860" }, { ref: "6", at: at("09:40", "2026-01-06"), text: "cancel this call" },
      { ref: "7", at: at("12:00", "2026-01-06"), text: "Good morning traders" }, { ref: "8", at: at("09:20", "2026-01-07"), text: "BUY INFY" }, { ref: "9", at: at("09:30", "2026-01-07"), text: "Exit TCS now" },
    ]);
    expect(set.messages.map((m) => [m.sourceRef, m.relation, m.state, m.rootRef, m.confidence])).toEqual([
      ["1", "ORIGINAL", "RECONSTRUCTED", null, 0.9], ["2", "ORIGINAL", "DUPLICATE", "1", 0], ["3", "STOP_UPDATE", "PARSED", "1", 0.95], ["4", "OUTCOME_CLAIM", "PARSED", "1", 0.6],
      ["5", "ORIGINAL", "RECONSTRUCTED", null, 0.9], ["6", "CANCELLATION", "NEEDS_REVIEW", null, 0.2], // two signals are open: which one is cancelled is not guessed
      ["7", "NONE", "NOT_A_SIGNAL", null, 0], ["8", "ORIGINAL", "PARTIALLY_PARSED", null, 0.54], ["9", "EXIT", "PARSED", "5", 0.6], // names TCS: exactly one open TCS signal
    ]);
    const first = set.messages[0]?.record as OriginalRecord;
    expect(first).toMatchObject({ market: "NSE", underlying: "RELIANCE", side: "BUY", entry: { type: "at", price: 2500 }, stopLoss: 2470, targets: [2530, 2560], missing: [] });
    expect(first.updates.map((u) => [u.ref, u.relation, u.method, u.value])).toEqual([["3", "STOP_UPDATE", "REPLY", { stop: "COST" }], ["4", "OUTCOME_CLAIM", "ONLY_OPEN_SIGNAL", { claim: "TARGET", index: 1 }]]);
    expect((set.messages[7]?.record as OriginalRecord).missing).toEqual(["entry", "stop_loss", "targets"]); // nothing was filled in
    expect(set.stats).toMatchObject({ originals: 3, duplicates: 1, linkedFollowUps: 3, unlinkedFollowUps: 1, editedLate: 0, meanOriginalConfidence: 0.78 });
    expect(signalInstrument(first)).toBe("NSE:RELIANCE"); expect(set.contentSha256).toMatch(/^[0-9a-f]{64}$/); expect(build([{ ref: "1", at: at("09:20"), text: "BUY RELIANCE @ 2500 SL 2470 TGT 2530 2560" }]).contentSha256).not.toBe(set.contentSha256);
  });
  it("an original edited long after posting is flagged (its levels may be hindsight); a quick typo fix is not", () => {
    const set = build([{ ref: "1", at: at("09:20"), editedAt: at("15:00"), text: "BUY RELIANCE @ 2500 SL 2470 TGT 2530" }, { ref: "2", at: at("09:30"), editedAt: at("09:31"), text: "SELL TCS @ 3900 SL 3940 TGT 3860" }]);
    expect(set.messages.map((m) => [(m.record as OriginalRecord).editedLate, m.confidence])).toEqual([[true, 0.45], [false, 0.9]]); expect((set.messages[0]?.record as OriginalRecord).warnings).toContain("EDITED_AFTER_POSTING");
    expect(CONFIDENCE_FACTORS).toMatchObject({ editedLate: 0.5, marketAssumed: 0.9, incomplete: 0.6 });
  });
  it("reads a Telegram Desktop export: unix times, fragment text, replies; service entries and media-only messages are skipped and counted", () => {
    const set = reconstructSignals({ name: "Export", sourceKind: "TELEGRAM_EXPORT", sourceLabel: "My channel", provenance: "FIXTURE", permissionNote: "A synthetic fixture written for tests.", defaultMarket: "NSE", content: { name: "My channel", type: "public_channel", id: 1, messages: [
      { id: 10, type: "service", date: "2026-01-05T09:00:00", date_unixtime: "1767584400", action: "create_channel" },
      { id: 11, type: "message", date: "2026-01-05T09:20:00", date_unixtime: "1767585000", text: [{ type: "bold", text: "BUY RELIANCE" }, " @ 2500 SL 2470 TGT 2530"] },
      { id: 12, type: "message", date: "2026-01-05T09:25:00", date_unixtime: "1767585300", text: "" },
      { id: 13, type: "message", date: "2026-01-05T10:00:00", date_unixtime: "1767587400", reply_to_message_id: 11, text: "book half here" },
    ] } });
    expect(set.messages.map((m) => [m.sourceRef, m.relation, m.rootRef, m.messageAt])).toEqual([["11", "ORIGINAL", null, "2026-01-05T03:50:00.000Z"], ["13", "PARTIAL_BOOKING", "11", "2026-01-05T04:30:00.000Z"]]);
    expect(set.stats).toMatchObject({ skipped: { service: 1, withoutText: 1 } }); expect((set.messages[1]?.record as { value: unknown }).value).toEqual({ fraction: 0.5 });
  });
  it("refuses what it cannot trust: a time without an offset, a repeated message id, a missing rights statement, an unknown field", () => {
    const code = (f: () => unknown): string => { try { f(); return "ok"; } catch (e) { return (e as QuantError).code; } };
    expect(code(() => build([{ ref: "1", at: "2026-01-05 09:20", text: "BUY X @ 1 SL 0.5 TGT 2" }]))).toBe("TIME_WITHOUT_OFFSET");
    expect(code(() => build([{ ref: "1", at: at("09:20"), text: "a" }, { ref: "1", at: at("09:21"), text: "b" }]))).toBe("DUPLICATE_MESSAGE_ID");
    expect(code(() => build([{ ref: "1", at: at("09:20"), text: "a" }], { permissionNote: "mine" }))).toBe("BAD_FIELD");
    expect(code(() => build([{ ref: "1", at: at("09:20"), text: "a" }], { userId: "someone-else" }))).toBe("BAD_FIELD");
    expect(code(() => build([]))).toBe("NO_MESSAGES");
    expect(code(() => reconstructSignals({ name: "x", sourceKind: "TELEGRAM_EXPORT", sourceLabel: "x", provenance: "REAL", permissionNote: "my own channel export", content: { messages: [{ id: 1, type: "message", date: "2026-01-05T09:20:00", text: "BUY X" }] } }))).toBe("TIME_WITHOUT_OFFSET");
  });
  it("follow-up wording is fixed, ordered by consequence, and never invents a value", () => {
    expect(["cancel this call", "Exit now", "book partial profits", "book half", "Trail SL to 2490", "SL to cost", "new target 2600 2650", "revised entry 2480", "SL hit", "Target 2 done", "good morning", "move stop"].map((t) => { const f = followUpOf(t); return f ? [f.relation, f.value] : null; })).toEqual([
      ["CANCELLATION", {}], ["EXIT", {}], ["PARTIAL_BOOKING", { fraction: null }], ["PARTIAL_BOOKING", { fraction: 0.5 }], ["STOP_UPDATE", { stop: 2490 }], ["STOP_UPDATE", { stop: "COST" }], ["TARGET_UPDATE", { targets: [2600, 2650] }], ["ENTRY_UPDATE", { entry: 2480 }],
      ["OUTCOME_CLAIM", { claim: "STOP" }], ["OUTCOME_CLAIM", { claim: "TARGET", index: 2 }], null, ["STOP_UPDATE", { stop: null }]]);
    expect(optionInstrumentId("NFO", "NIFTY", "2026-01-29", 22000, "CE")).toBe("NFO:NIFTY26012922000CE");
    expect(signalInstrument({ market: "NSE", instrumentType: "option", underlying: "NIFTY", expiryDate: null, strike: 22000, optionType: "CE" })).toBeNull(); // an expiry is never assumed
  });
});
