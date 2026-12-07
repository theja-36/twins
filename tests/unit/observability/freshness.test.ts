import { describe, expect, it } from "vitest";
import { assessFreshness, nseSession } from "../../../packages/shared/src/ops/freshness";

/** Phase 6, plan step 8 (GR-15): the per-source freshness policy. Session-aware for market data (NSE 09:15–15:30 IST on a trading day); by age alone for the rest. */
// Phase C (MD-27): these cases declare the special-session list complete for 2031 (no special session that year); the undeclared, fail-closed case is in tests/unit/marketdata/specialSessions.test.ts.
const cal = (holidays: string[] = []) => ({ holidays: new Set(holidays), configured: holidays.length > 0, specialSessionYears: new Set(["2031"]) });
const MON_1030 = new Date("2031-01-06T05:00:00Z"); // Monday 10:30 IST
const SAT_1000 = new Date("2031-01-11T04:30:00Z"); // Saturday 10:00 IST
const ago = (now: Date, s: number) => new Date(now.getTime() - s * 1000).toISOString();

describe("freshness policy", () => {
  it("in session: option quotes are fresh within 2 minutes and stale after", () => {
    expect(assessFreshness({ kind: "OPTION_QUOTES", asOf: ago(MON_1030, 60), now: MON_1030, calendar: cal() })).toMatchObject({ state: "FRESH", session: "OPEN", ageSeconds: 60, thresholdSeconds: 120 });
    expect(assessFreshness({ kind: "OPTION_QUOTES", asOf: ago(MON_1030, 200), now: MON_1030, calendar: cal() })).toMatchObject({ state: "STALE", reason: "older than 120 seconds" });
    expect(assessFreshness({ kind: "PRICE_BARS_15M", asOf: ago(MON_1030, 1200), now: MON_1030, calendar: cal() }).state).toBe("FRESH");
  });
  it("market closed: data taken at or after the last close is fresh, however old by the clock; data from before it is stale, with the date", () => {
    expect(assessFreshness({ kind: "OPTION_QUOTES", asOf: "2031-01-10T10:01:00Z", now: SAT_1000, calendar: cal() })).toMatchObject({ state: "FRESH", session: "CLOSED", lastSessionClose: "2031-01-10T10:00:00.000Z" });
    expect(assessFreshness({ kind: "OPTION_QUOTES", asOf: "2031-01-10T06:30:00Z", now: SAT_1000, calendar: cal() })).toMatchObject({ state: "STALE", reason: "market closed; taken before the last session's close (2031-01-10 15:30 IST)" });
  });
  it("a configured holiday moves the last close back a day, and the verdict says the calendar is configured", () => {
    const v = assessFreshness({ kind: "OPTION_CHAIN", asOf: "2031-01-09T10:02:00Z", now: SAT_1000, calendar: cal(["2031-01-10"]) });
    expect(v).toMatchObject({ state: "FRESH", lastSessionClose: "2031-01-09T10:00:00.000Z", calendarConfigured: true });
    expect(nseSession(new Date("2031-01-10T05:00:00Z"), cal(["2031-01-10"])).open).toBe(false); // a holiday at 10:30 IST is closed
  });
  it("the live feed of 27 Nov 2026: the Kite snapshot of 19 Nov is STALE", () => {
    expect(assessFreshness({ kind: "OPTION_QUOTES", asOf: "2026-11-19T09:32:12.000Z", now: new Date("2026-11-27T06:34:00Z"), calendar: cal() })).toMatchObject({ state: "STALE", session: "OPEN" });
  });
  it("sources that do not follow the session are judged by age alone", () => {
    expect(assessFreshness({ kind: "TELEGRAM_CAPTURE", asOf: ago(SAT_1000, 100), now: SAT_1000, calendar: cal() }).state).toBe("FRESH");
    expect(assessFreshness({ kind: "TELEGRAM_CAPTURE", asOf: ago(SAT_1000, 400), now: SAT_1000, calendar: cal() }).state).toBe("STALE");
    expect(assessFreshness({ kind: "INSTRUMENT_REFERENCE", asOf: ago(SAT_1000, 30 * 3600), now: SAT_1000, calendar: cal() }).state).toBe("FRESH");
  });
  it("no readable time is UNKNOWN; a time well in the future is INVALID (a clock problem), never fresh", () => {
    expect(assessFreshness({ kind: "OPTION_QUOTES", asOf: null, now: MON_1030, calendar: cal() })).toMatchObject({ state: "UNKNOWN", ageSeconds: null });
    expect(assessFreshness({ kind: "OPTION_QUOTES", asOf: "garbage", now: MON_1030, calendar: cal() }).state).toBe("UNKNOWN");
    expect(assessFreshness({ kind: "OPTION_QUOTES", asOf: ago(MON_1030, -3600), now: MON_1030, calendar: cal() }).state).toBe("INVALID");
  });
});
