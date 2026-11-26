import { describe, expect, it } from "vitest";
import cron from "node-cron";
import { CronUnsupported, firesBetween, nextFire, parseCron, previousFire } from "../../../packages/shared/src/ops/cron";
import { SCHEDULE_DEFINITIONS, expectedSlots, scheduleStatus, resolveSchedule, type RunRow } from "../../../packages/shared/src/ops/schedules";
import { loadExchangeCalendar } from "../../../packages/shared/src/ops/calendar";

const iso = (d: Date | null): string | null => d?.toISOString() ?? null;

describe("R3 cron evaluator", () => {
  it("next / previous fire for the platform's real default schedules (UTC)", () => {
    const opp = parseCron("*/15 3-10 * * 1-5");
    expect(iso(nextFire(opp, new Date("2026-11-13T10:50:00Z")))).toBe("2026-11-16T03:00:00.000Z"); // Friday after the last slot -> Monday 03:00
    expect(iso(previousFire(opp, new Date("2026-11-16T03:00:00Z")))).toBe("2026-11-16T03:00:00.000Z"); // inclusive
    expect(iso(previousFire(opp, new Date("2026-11-15T12:00:00Z")))).toBe("2026-11-13T10:45:00.000Z"); // Sunday -> Friday's last
    const daily = parseCron("0 4 * * 1-5");
    expect(iso(nextFire(daily, new Date("2026-11-16T04:00:00Z")))).toBe("2026-11-17T04:00:00.000Z"); // strictly after
    expect(iso(nextFire(parseCron("* * * * *"), new Date("2026-11-16T04:00:30Z")))).toBe("2026-11-16T04:01:00.000Z");
  });

  it("fixed-offset IST: 09:15 IST is 03:45 UTC", () => {
    expect(iso(nextFire(parseCron("15 9 * * 1-5"), new Date("2026-11-16T00:00:00Z"), "Asia/Kolkata"))).toBe("2026-11-16T03:45:00.000Z");
    expect(() => nextFire(parseCron("* * * * *"), new Date(), "America/New_York")).toThrow(CronUnsupported);
  });

  it("names, lists, ranges with steps, weekday 7 = Sunday, and a single seconds value", () => {
    const s = parseCron("0 0 1,15 JAN-MAR/2 SUN");
    expect([...s.month]).toEqual([1, 3]); expect([...s.dom]).toEqual([1, 15]); expect([...s.dow]).toEqual([0]);
    expect([...parseCron("0 0 * * 7").dow]).toEqual([0]);
    expect(parseCron("30 */5 * * * *").second).toBe(30);
    for (const bad of ["", "* * * *", "61 * * * *", "* * * * * * *", "*/0 * * * *", "0 0 L * *", "0 0 * * 5#2", "*/10 * * * * *", "a b c d e"]) expect(() => parseCron(bad), bad).toThrow(CronUnsupported);
  });

  it("day-of-month AND day-of-week, exactly as node-cron 4 matches (not the Vixie OR)", () => {
    // the 13th that is a Friday: Nov 2026 has Friday the 13th
    const f = parseCron("0 12 13 * 5");
    expect(iso(nextFire(f, new Date("2026-10-01T00:00:00Z")))).toBe("2026-11-13T12:00:00.000Z");
  });

  it("agrees with node-cron's validator on every default schedule, and parses each", () => {
    for (const d of SCHEDULE_DEFINITIONS) { expect(cron.validate(d.defaultCron), d.id).toBe(true); expect(() => parseCron(d.defaultCron), d.id).not.toThrow(); }
  });

  it("firesBetween is bounded and returns the NEWEST slots when truncated", () => {
    const every = parseCron("* * * * *");
    const r = firesBetween(every, new Date("2026-11-16T00:00:00Z"), new Date("2026-11-16T10:00:00Z"), "UTC", 10);
    expect(r.truncated).toBe(true); expect(r.fires).toHaveLength(10);
    expect(iso(r.fires[9]!)).toBe("2026-11-16T10:00:00.000Z"); expect(iso(r.fires[0]!)).toBe("2026-11-16T09:51:00.000Z");
    const t0 = performance.now(); nextFire(parseCron("0 0 29 2 *"), new Date("2026-03-01T00:00:00Z")); expect(performance.now() - t0).toBeLessThan(250); // leap-day search is bounded and fast
  });
});

describe("R3 schedule status: missed-run detection against durable history", () => {
  const cal = loadExchangeCalendar({ TWINS_KITE_HOLIDAYS: "2026-11-24" });
  const def = SCHEDULE_DEFINITIONS.find((d) => d.id === "opportunity_cycle_enqueue")!;
  const pub = resolveSchedule(def, {}, "UTC", true);
  const row = (slot: string, outcome: RunRow["outcome"] = "RAN"): RunRow => ({ scheduleId: def.id, slot, outcome, catchUp: false, startedAt: slot, finishedAt: slot, durationMs: 5, errorCode: null, instanceId: "s1" });

  it("session-aware: a weekend or a configured exchange holiday expects no slot", () => {
    const { slots } = expectedSlots(pub.spec!, "UTC", true, cal, new Date("2026-11-23T23:00:00Z"), new Date("2026-11-25T00:00:00Z"));
    expect(slots.every((s) => s.toISOString().startsWith("2026-11-23") === false && s.toISOString().startsWith("2026-11-24") === false)).toBe(true);
    expect(slots).toHaveLength(0); // the 24th is the configured holiday; the 23rd's slots are before the window
  });

  it("HEALTHY when every expected slot has a row; DEGRADED with the unaccounted slots listed when one is missing", () => {
    const now = new Date("2026-11-16T04:07:00Z");
    const all = ["03:00", "03:15", "03:30", "03:45", "04:00"].map((t) => row(`2026-11-16T${t}:00.000Z`));
    expect(scheduleStatus(pub, all, now, cal, new Date("2026-11-16T02:00:00Z")).state).toBe("HEALTHY");
    const gap = all.filter((r) => !r.slot.includes("03:30"));
    const st = scheduleStatus(pub, gap, now, cal, new Date("2026-11-16T02:00:00Z"));
    expect(st.state).toBe("DEGRADED"); expect(st.unaccountedMissed).toEqual(["2026-11-16T03:30:00.000Z"]);
    expect(st.nextExpectedAt).toBe("2026-11-16T04:15:00.000Z");
  });

  it("a recorded MISSED slot followed by a successful run is recovered; one after the last success is open", () => {
    const now = new Date("2026-11-16T04:07:00Z"), since = new Date("2026-11-16T02:00:00Z");
    const base = ["03:00", "03:15", "03:30", "03:45"].map((t) => row(`2026-11-16T${t}:00.000Z`));
    const recovered = [...base.filter((r) => !r.slot.includes("03:15")), row("2026-11-16T03:15:00.000Z", "MISSED"), row("2026-11-16T04:00:00.000Z")];
    expect(scheduleStatus(pub, recovered, now, cal, since).state).toBe("HEALTHY");
    const open = [...base, row("2026-11-16T04:00:00.000Z", "MISSED")];
    const st = scheduleStatus(pub, open, now, cal, since);
    expect(st.state).toBe("DEGRADED"); expect(st.openMissed).toBe(1);
  });

  it("the window includes its first recorded slot: a MISSED first row is counted (regression: the bound was exclusive)", () => {
    const now = new Date("2026-11-16T04:07:00Z"), first = "2026-11-16T03:45:00.000Z";
    const st = scheduleStatus(pub, [row(first, "MISSED"), row("2026-11-16T04:00:00.000Z")], now, cal, new Date(first));
    expect(st.recordedMissed).toBe(1); expect(st.openMissed).toBe(0); expect(st.state).toBe("HEALTHY");
  });
  it("a new schedule is not 'missed' before it first ran or the scheduler started; a disabled one is DISABLED", () => {
    const now = new Date("2026-11-16T04:07:00Z");
    expect(scheduleStatus(pub, [row("2026-11-16T04:00:00.000Z")], now, cal, new Date("2026-11-16T03:55:00Z")).state).toBe("HEALTHY");
    expect(scheduleStatus({ ...pub, enabled: false }, [], now, cal, null).state).toBe("DISABLED");
  });

  it("a trade_state job is always MANUAL_REVIEW, and a missed slot then makes it FAILED", () => {
    const tradeDef = { ...def, id: "future_trade_job", effect: "trade_state" as const, policy: "RUN_ONCE" as const };
    const p = resolveSchedule(tradeDef, {}, "UTC", true);
    expect(p.policy).toBe("MANUAL_REVIEW");
    const st = scheduleStatus(p, [{ ...row("2026-11-16T03:45:00.000Z"), scheduleId: "future_trade_job" }], new Date("2026-11-16T04:07:00Z"), cal, new Date("2026-11-16T03:40:00Z"));
    expect(st.unaccountedMissed).toEqual(["2026-11-16T04:00:00.000Z"]); expect(st.state).toBe("FAILED");
  });

  it("an expression the evaluator cannot handle is reported (detectable=false), never guessed", () => {
    const p = resolveSchedule({ ...def, envVar: "X_CRON" }, { X_CRON: "0 0 L * *" }, "UTC", true);
    expect(p.detectable).toBe(false); expect(p.detectError).toBe("UNSUPPORTED_TOKEN");
    expect(scheduleStatus(p, [], new Date(), cal, null).state).toBe("UNKNOWN");
  });
});
