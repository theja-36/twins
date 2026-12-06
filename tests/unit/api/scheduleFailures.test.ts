/**
 * Final-audit completion (gaps B-18, AI-12): the API schedules failed on every tick for a day, logged at info level with no error code, and alerted no one. These tests pin the new behaviour:
 * a failure carries its code (never a message), a streak of failing ticks raises exactly ONE operator alert, a healthy tick ends the streak (and says it recovered), and a new streak can alert again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IntegrationInstanceRow } from "@twins/database";
import { errorCodeOf, FailureStreak, type ScheduleAlert } from "../../../apps/api/src/integrations/scheduleFailures";
import { FEED_SCHEDULE_FAILING_TICKS, feedTickFailed, runFeedScheduleTick, startFeedSchedule } from "../../../apps/api/src/news/feedSchedule";
import { newScheduleState, OWNER_FEED_FAILING_TICKS, REFRESH_FAILING, runOwnerFeedTick, startOwnerFeedSchedule, type OwnerFeedScheduleDeps } from "../../../apps/api/src/integrations/ownerFeedSchedule";

const OWNER = "d7cb7484-2883-4eb4-baaf-41fd10d1ba23";
const denied = () => Object.assign(new Error("Failed query: select ..."), { cause: Object.assign(new Error("permission denied for function twins_bind_system_user"), { code: "42501" }) });

describe("errorCodeOf: a code, never a message", () => {
  it("the SQLSTATE on the error or its cause chain; else the platform reason; else the class name", () => {
    expect(errorCodeOf(denied())).toBe("42501");
    expect(errorCodeOf(Object.assign(new Error("x"), { code: "40P01" }))).toBe("40P01");
    expect(errorCodeOf(Object.assign(new Error("secret text postgres://u:p@h/db"), { details: ["credential_expired"] }))).toBe("credential_expired");
    expect(errorCodeOf(new TypeError("boom"))).toBe("TypeError");
    expect(errorCodeOf("a string")).toBe("Error");
    expect(errorCodeOf(Object.assign(new Error("x"), { code: "ECONNREFUSED" }))).toBe("Error"); // not a SQLSTATE shape: the class name, never free text
  });
});

describe("FailureStreak", () => {
  it("alerts once when the streak reaches the threshold, logs recovery, and can alert again on a new streak", () => {
    const alerts: ScheduleAlert[] = [], logs: string[] = [];
    const s = new FailureStreak({ threshold: 3, event: "x.schedule_failing", code: "X_FAILING", summary: "x", alert: (a) => { alerts.push(a); }, log: (e) => logs.push(e) });
    expect([s.fail("42501"), s.fail("42501"), s.fail("42501"), s.fail("42501")]).toEqual([false, false, true, false]);
    expect(alerts).toEqual([{ event: "x.schedule_failing", code: "X_FAILING", summary: "x", details: { consecutive: 3, last_error: "42501" } }]);
    s.ok(); expect(logs).toEqual(["x.schedule_failing", "x.schedule_recovered"]);
    s.fail("A"); s.fail("B"); s.fail("C"); expect(alerts).toHaveLength(2); expect(alerts[1]?.details).toEqual({ consecutive: 3, last_error: "C" });
  });
  it("a throwing or rejecting alert sink never breaks the schedule; a bad threshold is refused", () => {
    const s = new FailureStreak({ threshold: 1, event: "e", code: "C", summary: "s", alert: () => { throw new Error("relay down"); } });
    expect(s.fail("x")).toBe(true);
    const r = new FailureStreak({ threshold: 1, event: "e", code: "C", summary: "s", alert: () => Promise.reject(new Error("relay down")) });
    expect(r.fail("x")).toBe(true);
    expect(() => new FailureStreak({ threshold: 0, event: "e", code: "C", summary: "s" })).toThrow(TypeError);
  });
});

describe("news feed schedule: failing ticks are visible", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it("feedTickFailed: something failed and nothing started; a safety skip is the owner's switch, not a failure", () => {
    const base = { considered: 0, refused: {}, notDue: {}, started: 0, reused: 0, failed: 0, skipped: null };
    expect(feedTickFailed({ ...base, failed: 1 })).toBe(true);
    expect(feedTickFailed({ ...base, failed: 1, started: 1 })).toBe(false);
    expect(feedTickFailed({ ...base, skipped: "INTAKE_DISABLED" })).toBe(false);
    expect(feedTickFailed(base)).toBe(false);
  });
  it("an owner whose connections cannot be listed is logged with the code", async () => {
    const logs: Array<[string, unknown]> = [];
    const s = await runFeedScheduleTick({ owners: [OWNER], listInstances: async () => { throw denied(); }, listRuns: async () => [], collect: async () => { throw new Error("never"); }, log: (e, f) => logs.push([e, f]) });
    expect(s).toMatchObject({ failed: 1, lastError: "42501" });
    expect(logs).toEqual([["news.feed_schedule.owner_failed", { owner: OWNER.slice(0, 8), code: "42501" }]]);
  });
  it(`after ${FEED_SCHEDULE_FAILING_TICKS} failing ticks in a row: ONE alert; a healthy tick ends the streak`, async () => {
    const alerts: ScheduleAlert[] = [], logs: string[] = [];
    let fail = true;
    const stop = startFeedSchedule({ enabled: true, owners: [OWNER], tickMs: 1_000 }, { listInstances: async () => { if (fail) throw denied(); return [] as IntegrationInstanceRow[]; }, listRuns: async () => [], collect: async () => { throw new Error("never"); }, alert: (a) => { alerts.push(a); }, log: (e) => logs.push(e) });
    for (let i = 0; i < FEED_SCHEDULE_FAILING_TICKS + 3; i += 1) await vi.advanceTimersByTimeAsync(1_000);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ event: "news.feed_schedule_failing", code: "NEWS_FEED_SCHEDULE_FAILING", details: { consecutive: FEED_SCHEDULE_FAILING_TICKS, last_error: "42501" } });
    fail = false; await vi.advanceTimersByTimeAsync(1_000);
    expect(logs).toContain("news.feed_schedule_recovered");
    stop();
  });
});

describe("owner feed schedule: failing ticks are visible", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const deps = (o: Partial<OwnerFeedScheduleDeps>): OwnerFeedScheduleDeps => ({ owner: OWNER, calendar: { holidays: new Set() } as never, publicOrigin: null, listInstances: async () => [], refreshPrices: async () => ({}), refreshOptions: async () => ({}), verify: async () => false, remind: () => undefined, ...o });
  it("list_failed carries the code", async () => {
    const logs: Array<[string, unknown]> = [];
    const r = await runOwnerFeedTick(deps({ listInstances: async () => { throw denied(); }, now: () => new Date("2026-12-07T04:30:00Z"), log: (e, f) => logs.push([e, f]) }), { enabled: true, priceMinutes: 5, optionMinutes: 5, tickMs: 60_000 }, newScheduleState());
    expect(r).toBe("LIST_FAILED");
    expect(logs).toEqual([["owner_feed.schedule.list_failed", { code: "42501" }]]);
  });
  it(`after ${OWNER_FEED_FAILING_TICKS} LIST_FAILED ticks in a row (market hours): ONE alert`, async () => {
    vi.setSystemTime(new Date("2026-12-07T04:30:00Z")); // Monday 10:00 IST
    const alerts: ScheduleAlert[] = [];
    const stop = startOwnerFeedSchedule({ enabled: true, priceMinutes: 5, optionMinutes: 5, tickMs: 1_000 }, deps({ listInstances: async () => { throw denied(); }, alert: (a) => { alerts.push(a); } }));
    for (let i = 0; i < OWNER_FEED_FAILING_TICKS + 2; i += 1) await vi.advanceTimersByTimeAsync(1_000);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ event: "owner_feed.schedule_failing", code: "OWNER_FEED_SCHEDULE_FAILING", details: { last_error: "LIST_FAILED" } });
    stop();
  });
  it(`a refresh kind failing ${REFRESH_FAILING} times in a row alerts once`, async () => {
    const alerts: ScheduleAlert[] = [];
    const kiteRow = { id: "11111111-1111-4111-8111-111111111111", providerId: "kite", disconnectedAt: null, adminState: "ENABLED", authState: "AUTHENTICATED", credentialExpiresAt: null, lastVerifiedAt: null } as unknown as IntegrationInstanceRow;
    const st = newScheduleState();
    let t = new Date("2026-12-07T04:30:00Z").getTime();
    const d = deps({ listInstances: async () => [kiteRow], refreshPrices: async () => { throw Object.assign(new Error("x"), { details: ["provider_unavailable"] }); }, alert: (a) => { alerts.push(a); }, now: () => new Date(t) });
    for (let i = 0; i < 6; i += 1) { await runOwnerFeedTick(d, { enabled: true, priceMinutes: 5, optionMinutes: 5, tickMs: 60_000 }, st); t += 4 * 60 * 60_000; t = Math.min(t, new Date("2026-12-07T09:59:00Z").getTime()); st.prices.nextAt = 0; }
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ event: "owner_feed.refresh_failing", code: "OWNER_FEED_REFRESH_FAILING", details: { kind: "prices", last_error: "provider_unavailable" } });
  });
});
