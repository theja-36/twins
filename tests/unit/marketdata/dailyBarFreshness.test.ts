import { describe, expect, it } from "vitest";
import { assessDailyBarFreshness, DAILY_BAR_FRESHNESS_RULE, loadExchangeCalendar } from "../../../packages/shared/src/ops/index";

/** Phase C, MD-29: the conservative daily-bar rule (proposed, NOT approved): only the bar of the last completed session is FRESH. Fixture dates (2030). */
const declared = loadExchangeCalendar({ TWINS_EXCHANGE_SPECIAL_SESSIONS_COMPLETE_YEARS: "2030" });
describe("MD-29 daily-bar freshness (proposal, owner decision)", () => {
  it("is marked unapproved and names the owner decision", () => {
    expect(DAILY_BAR_FRESHNESS_RULE).toMatchObject({ approved: false, ownerDecision: "MD-29" });
  });
  it("Tuesday 10:30 IST in session: Monday's bar is FRESH; Friday's is STALE; Tuesday's own bar is not complete", () => {
    const now = new Date("2030-11-05T05:00:00Z");
    expect(assessDailyBarFreshness({ barDate: "2030-11-04", now, calendar: declared })).toMatchObject({ state: "FRESH", expectedSessionDate: "2030-11-04" });
    expect(assessDailyBarFreshness({ barDate: "2030-11-01", now, calendar: declared }).state).toBe("STALE");
    expect(assessDailyBarFreshness({ barDate: "2030-11-05", now, calendar: declared }).state).toBe("UNKNOWN");
    expect(assessDailyBarFreshness({ barDate: "2030-11-06", now, calendar: declared }).state).toBe("INVALID");
  });
  it("Saturday: Friday's bar is FRESH only when no unknown special session can have happened", () => {
    const sat = new Date("2030-11-02T05:00:00Z");
    expect(assessDailyBarFreshness({ barDate: "2030-11-01", now: sat, calendar: declared }).state).toBe("FRESH");
    expect(assessDailyBarFreshness({ barDate: "2030-11-01", now: sat, calendar: loadExchangeCalendar({}) }).state).toBe("UNKNOWN");
  });
  it("a configured holiday moves the expected session back", () => {
    const cal = loadExchangeCalendar({ TWINS_KITE_HOLIDAYS: "2030-11-04", TWINS_EXCHANGE_SPECIAL_SESSIONS_COMPLETE_YEARS: "2030" });
    expect(assessDailyBarFreshness({ barDate: "2030-11-01", now: new Date("2030-11-05T03:00:00Z"), calendar: cal })).toMatchObject({ state: "FRESH", expectedSessionDate: "2030-11-01" });
  });
});
