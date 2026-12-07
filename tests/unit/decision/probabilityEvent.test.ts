/** PB-01 (Phase 9 step 36): the precise probability event of a decision (`probability-event-v1`). The times are worked out by hand: IST = UTC + 5:30. */
import { describe, expect, it } from "vitest";
import { probabilityEventOf } from "../../../packages/decision/src/index";

const base = { validFrom: new Date("2031-01-06T04:50:00.000Z"), validUntil: new Date("2031-01-06T08:00:00.000Z"), underlying: "NIFTY", exchange: "NSE", side: "BUY" as const, stopLoss: 98, targets: [104, 108], strike: null, optionType: null };
describe("probability-event-v1", () => {
  it("states the event, its window (10:20 to 13:30 IST), its deadline and its resolution; the probability is NOT estimated", () => {
    const e = probabilityEventOf(base);
    expect(e).toMatchObject({ version: "probability-event-v1", event: "FIRST_TARGET_BEFORE_STOP", measurable: true, notMeasurableReason: null, instrument: "NSE:NIFTY", priceBasis: "UNDERLYING", side: "BUY", stop: 98, firstTarget: 104, window: { from: "2031-01-06T04:50:00.000Z", until: "2031-01-06T08:00:00.000Z" }, probability: null });
    expect(e.statement).toBe("Buy NSE:NIFTY: after a fill between 2031-01-06 10:20 IST and 2031-01-06 13:30 IST, the price reaches the first target 104 before the stop 98, by the holding deadline of the position it opens (its own rules: the intraday square-off, the maximum hold or the expiry exit).");
    expect(e.resolution).toMatch(/counts as the stop/); expect(e.probabilityReason).toMatch(/^Not estimated/);
  });
  it("an option plan is about its premium; a plan without a stop or a target is not a measurable event", () => {
    expect(probabilityEventOf({ ...base, strike: 24500, optionType: "CE", side: "SELL" })).toMatchObject({ instrument: "NSE:NIFTY 24500 CE", priceBasis: "OPTION_PREMIUM", side: "SELL", statement: expect.stringMatching(/^Sell NSE:NIFTY 24500 CE: .* the option premium reaches the first target 104 before the stop 98/) });
    expect(probabilityEventOf({ ...base, stopLoss: null })).toMatchObject({ measurable: false, notMeasurableReason: "NO_STOP", statement: "Not a measurable event: the plan has no stop.", probability: null });
    expect(probabilityEventOf({ ...base, targets: [] })).toMatchObject({ measurable: false, notMeasurableReason: "NO_TARGET", firstTarget: null });
  });
});
