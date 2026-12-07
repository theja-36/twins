import { describe, expect, it } from "vitest";
import { assessFreshness, loadExchangeCalendar, nseSession, isExchangeTradingDay, parseSpecialSessions } from "../../../packages/shared/src/ops/index";
import { KiteError, feedWindowOpen, loadMarketHours, marketState, msUntilFeedWindow } from "../../../packages/kite/src/index";

/**
 * Phase C, MD-27: special sessions (Muhurat, special Saturday) in the exchange calendar, FAIL-CLOSED. A configured special session is a session; an UNKNOWN one can never make old data FRESH:
 * across a weekend or holiday, out-of-session data is FRESH only when the special-session list is declared complete for that year. Dates are fixtures (2030), not real circular dates.
 */
const FRI_CLOSE = "2030-11-01T10:00:00.000Z"; // Friday 1 Nov 2030, 15:30 IST
const SAT_1030 = new Date("2030-11-02T05:00:00Z"); // Saturday 10:30 IST
const SUN_1900 = new Date("2030-11-03T13:30:00Z"); // Sunday 19:00 IST
const env = (o: Record<string, string> = {}) => loadExchangeCalendar(o);

describe("MD-27 special sessions: parsing (strict, empty by default)", () => {
  it("nothing configured: no special session and no year declared complete", () => {
    const c = env();
    expect(c.specialSessions?.size).toBe(0);
    expect(c.specialSessionYears?.size).toBe(0);
  });
  it("parses YYYY-MM-DD@HH:MM-HH:MM and the complete years", () => {
    const c = env({ TWINS_EXCHANGE_SPECIAL_SESSIONS: "2030-11-03@18:00-19:00, 2030-11-02@09:15-15:30", TWINS_EXCHANGE_SPECIAL_SESSIONS_COMPLETE_YEARS: "2030" });
    expect(c.specialSessions?.get("2030-11-03")).toEqual({ date: "2030-11-03", openMinute: 18 * 60, closeMinute: 19 * 60 });
    expect([...(c.specialSessionYears ?? [])]).toEqual(["2030"]);
  });
  it("a malformed entry stops the load (a typo never silently drops a session)", () => {
    for (const bad of ["2030-11-03", "2030-11-03@19:00-18:00", "2030-13-01@09:15-15:30", "2030-11-03@18:00-19:00,2030-11-03@09:00-10:00", "x@18:00-19:00"]) {
      expect(() => parseSpecialSessions(bad)).toThrow();
      expect(() => loadMarketHours({ TWINS_EXCHANGE_SPECIAL_SESSIONS: bad })).toThrow(KiteError);
    }
    expect(() => env({ TWINS_EXCHANGE_SPECIAL_SESSIONS_COMPLETE_YEARS: "30" })).toThrow();
  });
});

describe("MD-27 freshness: fail-closed for an unknown special session", () => {
  it("undeclared year: Friday-close data on Saturday is UNKNOWN, never FRESH (a special Saturday session cannot be ruled out)", () => {
    const v = assessFreshness({ kind: "OPTION_QUOTES", asOf: FRI_CLOSE, now: SAT_1030, calendar: env() });
    expect(v.state).toBe("UNKNOWN");
    expect(v.reason).toContain("special session on 2030-11-02 cannot be ruled out");
  });
  it("declared complete with no session that weekend: the existing out-of-session rule applies (FRESH)", () => {
    expect(assessFreshness({ kind: "OPTION_QUOTES", asOf: FRI_CLOSE, now: SAT_1030, calendar: env({ TWINS_EXCHANGE_SPECIAL_SESSIONS_COMPLETE_YEARS: "2030" }) }).state).toBe("FRESH");
  });
  it("a configured special Saturday session is a session: in it, Friday-close data is STALE by age", () => {
    const c = env({ TWINS_EXCHANGE_SPECIAL_SESSIONS: "2030-11-02@09:15-15:30", TWINS_EXCHANGE_SPECIAL_SESSIONS_COMPLETE_YEARS: "2030" });
    expect(nseSession(SAT_1030, c).open).toBe(true);
    expect(assessFreshness({ kind: "OPTION_QUOTES", asOf: FRI_CLOSE, now: SAT_1030, calendar: c })).toMatchObject({ state: "STALE", session: "OPEN" });
    expect(assessFreshness({ kind: "OPTION_QUOTES", asOf: new Date(SAT_1030.getTime() - 30_000).toISOString(), now: SAT_1030, calendar: c }).state).toBe("FRESH");
    expect(isExchangeTradingDay(SAT_1030, c)).toBe(false); // the scheduler's missed-run detection is unchanged
  });
  it("after a configured Muhurat session closes, its close is the last close: Friday data is STALE, data from the session is FRESH", () => {
    const c = env({ TWINS_EXCHANGE_SPECIAL_SESSIONS: "2030-11-03@18:00-19:00", TWINS_EXCHANGE_SPECIAL_SESSIONS_COMPLETE_YEARS: "2030" });
    const s = nseSession(SUN_1900, c);
    expect(s.open).toBe(false);
    expect(s.lastClose?.toISOString()).toBe("2030-11-03T13:30:00.000Z"); // 19:00 IST
    expect(assessFreshness({ kind: "OPTION_QUOTES", asOf: FRI_CLOSE, now: SUN_1900, calendar: c }).state).toBe("STALE");
    expect(assessFreshness({ kind: "OPTION_QUOTES", asOf: "2030-11-03T13:29:30.000Z", now: SUN_1900, calendar: c }).state).toBe("FRESH");
    expect(nseSession(new Date("2030-11-03T13:00:00Z"), c).open).toBe(true); // 18:30 IST, in the Muhurat session
  });
  it("Monday before the open: an undeclared weekend in between is UNKNOWN; a weekday evening needs no declaration", () => {
    expect(assessFreshness({ kind: "PRICE_BARS_15M", asOf: FRI_CLOSE, now: new Date("2030-11-04T02:30:00Z"), calendar: env() }).state).toBe("UNKNOWN");
    expect(assessFreshness({ kind: "PRICE_BARS_15M", asOf: "2030-11-04T10:00:00.000Z", now: new Date("2030-11-04T14:00:00Z"), calendar: env() }).state).toBe("FRESH"); // Monday 19:30 IST
  });
  it("an undeclared holiday in between also blocks FRESH; data stale anyway stays STALE", () => {
    const c = env({ TWINS_KITE_HOLIDAYS: "2030-11-05" }); // Tuesday holiday (fixture)
    expect(assessFreshness({ kind: "LAST_PRICE", asOf: "2030-11-04T10:00:00.000Z", now: new Date("2030-11-05T06:00:00Z"), calendar: c }).state).toBe("UNKNOWN");
    expect(assessFreshness({ kind: "LAST_PRICE", asOf: "2030-10-30T10:00:00.000Z", now: SAT_1030, calendar: env() }).state).toBe("STALE");
  });
  it("sources that do not follow the session are unaffected", () => {
    expect(assessFreshness({ kind: "INSTRUMENT_REFERENCE", asOf: FRI_CLOSE, now: SAT_1030, calendar: env() }).state).toBe("FRESH");
  });
});

describe("MD-27 Kite market hours honour configured special sessions", () => {
  const cfg = loadMarketHours({ TWINS_EXCHANGE_SPECIAL_SESSIONS: "2030-11-03@18:00-19:00" });
  it("a Sunday Muhurat session: pre-open, open, after close; the feed window opens for it", () => {
    expect(marketState(new Date("2030-11-03T05:00:00Z"), cfg)).toBe("before_open");
    expect(marketState(new Date("2030-11-03T12:20:00Z"), cfg)).toBe("pre_open"); // 17:50 IST
    expect(marketState(new Date("2030-11-03T12:45:00Z"), cfg)).toBe("open");      // 18:15 IST
    expect(marketState(new Date("2030-11-03T13:30:00Z"), cfg)).toBe("after_close");
    expect(feedWindowOpen(new Date("2030-11-03T12:45:00Z"), cfg)).toBe(true);
    expect(feedWindowOpen(new Date("2030-11-03T05:00:00Z"), cfg)).toBe(false);
    expect(msUntilFeedWindow(new Date("2030-11-03T05:00:00Z"), cfg)).toBe((12 * 60 + 10 - 5 * 60) * 60_000); // opens 17:40 IST = 12:10Z
  });
  it("without configuration a weekend stays closed (unchanged behaviour)", () => {
    const plain = loadMarketHours({});
    expect(marketState(new Date("2030-11-03T12:45:00Z"), plain)).toBe("weekend");
    expect(feedWindowOpen(new Date("2030-11-03T12:45:00Z"), plain)).toBe(false);
  });
});
