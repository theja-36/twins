/** 0116 (owner decision 7 Dec 2026): the owner feed schedule follows the chosen market-data source. KITE = unchanged (daily reminder included); UPSTOX = refresh from the Upstox Analytics Token connection, NO Kite reminder, alerts on Upstox problems and 30/7-day expiry warnings. */
import { describe, expect, it } from "vitest";
import type { IntegrationInstanceRow } from "@twins/database";
import { newScheduleState, runOwnerFeedTick, type OwnerFeedScheduleDeps } from "../../../apps/api/src/integrations/ownerFeedSchedule";
import { expiryWarningDue, pickUpstoxConnection, sourceAllows, upstoxProblemText } from "../../../apps/api/src/integrations/marketDataSource";
import type { ScheduleAlert } from "../../../apps/api/src/integrations/scheduleFailures";

const OWNER = "d7cb7484-2883-4eb4-baaf-41fd10d1ba23";
const ist = (hhmm: string, date = "2026-12-03") => new Date(`${date}T${hhmm}:00+05:30`); // Thu 2026-12-03
const row = (o: Partial<IntegrationInstanceRow>): IntegrationInstanceRow => ({ id: "11111111-1111-4111-8111-111111111111", providerId: "kite", name: "x", scope: "USER", config: {}, disconnectedAt: null, lastTestAt: null, lastTestOk: null, lastErrorCode: null, createdAt: "", updatedAt: "",
  configState: "CONFIGURED", authState: "AUTHENTICATED", connectivityState: "CONNECTED", ingestionState: "NONE", qualityState: "UNKNOWN", adminState: "ENABLED", credentialFields: { access_token: "" }, credentialExpiresAt: null, credentialExpiryBasis: null, lastVerifiedAt: null, lastDataAt: null, ...o } as IntegrationInstanceRow);
const UP_ID = "33333333-3333-4333-8333-333333333333";
const upstox = (o: Partial<IntegrationInstanceRow> = {}) => row({ id: UP_ID, providerId: "upstox-analytics", name: "Upstox", credentialFields: { analytics_token: "ab12" }, credentialExpiresAt: "2027-12-02T18:30:00.000Z", credentialExpiryBasis: "DOCUMENTED_VALIDITY", ...o });
const expiredKite = row({ authState: "EXPIRED" });
const cfg = { enabled: true, priceMinutes: 5, optionMinutes: 5, tickMs: 60_000, expiryNoticeMinute: 20 * 60 };

function harness(instances: IntegrationInstanceRow[], choice: "KITE" | "UPSTOX" | "THROW" | null, o: { prices?: () => Promise<unknown>; options?: () => Promise<unknown> } = {}) {
  const calls = { prices: [] as string[], options: [] as string[], reminders: [] as string[], notices: [] as string[], alerts: [] as ScheduleAlert[], choiceReads: 0 };
  const recorded = new Set<string>();
  let now = ist("09:00");
  const d: OwnerFeedScheduleDeps = {
    owner: OWNER, calendar: { holidays: new Set() } as never, publicOrigin: "https://twins.example.test",
    listInstances: async () => instances,
    refreshPrices: async (_o, id) => { calls.prices.push(id); return o.prices ? o.prices() : { status: "WRITTEN", instruments: [{ status: "OK" }] }; },
    refreshOptions: async (_o, id) => { calls.options.push(id); return o.options ? o.options() : { status: "WRITTEN" }; },
    verify: async () => false,
    remind: (summary) => calls.reminders.push(summary),
    notice: (summary) => calls.notices.push(summary),
    noticeSent: async (_o, _id, key) => recorded.has(key),
    recordNotice: async (_o, _id, key) => { recorded.add(key); },
    alert: (a) => { calls.alerts.push(a); },
    ...(choice === null ? {} : { sourceChoice: async () => { calls.choiceReads++; if (choice === "THROW") throw new Error("db down"); return choice; } }),
    now: () => now,
  };
  return { d, calls, at: (t: Date) => { now = t; } };
}

describe("market-data source choice: pure rules", () => {
  it("KITE keeps every existing connection and refuses only the Upstox token connection; UPSTOX allows only it", () => {
    expect(sourceAllows("KITE", "kite")).toBe(true); expect(sourceAllows("KITE", "mock-test")).toBe(true); expect(sourceAllows("KITE", "upstox-analytics")).toBe(false);
    expect(sourceAllows("UPSTOX", "upstox-analytics")).toBe(true); expect(sourceAllows("UPSTOX", "kite")).toBe(false);
  });
  it("picks ONE enabled, proven, unexpired Upstox connection and says why not otherwise", () => {
    const now = ist("10:00");
    expect(pickUpstoxConnection([], now)).toEqual({ ok: false, reason: "NO_UPSTOX_CONNECTION" });
    expect(pickUpstoxConnection([upstox()], now)).toEqual({ ok: true, instanceId: UP_ID, lastVerifiedAt: null, expiresAt: "2027-12-02T18:30:00.000Z" });
    expect(pickUpstoxConnection([upstox(), upstox({ id: "44444444-4444-4444-8444-444444444444" })], now)).toEqual({ ok: false, reason: "MORE_THAN_ONE_CONNECTION" });
    expect(pickUpstoxConnection([upstox({ credentialExpiresAt: "2026-12-01T00:00:00.000Z" })], now)).toMatchObject({ ok: false, reason: "TOKEN_EXPIRED" });
    expect(pickUpstoxConnection([upstox({ adminState: "DISABLED", authState: "EXPIRED" })], now)).toMatchObject({ ok: false, reason: "TOKEN_EXPIRED", instanceId: UP_ID }); // the expiry sweep switches it off
    expect(pickUpstoxConnection([upstox({ adminState: "DISABLED" })], now)).toMatchObject({ ok: false, reason: "NOT_ENABLED" });
    expect(pickUpstoxConnection([upstox({ authState: "NONE", credentialFields: {} })], now)).toMatchObject({ ok: false, reason: "TOKEN_MISSING" });
    expect(pickUpstoxConnection([upstox({ authState: "PENDING" })], now)).toMatchObject({ ok: false, reason: "TOKEN_NOT_YET_PROVEN" });
    expect(pickUpstoxConnection([upstox({ disconnectedAt: "2026-12-01T00:00:00.000Z" }), row({})], now)).toEqual({ ok: false, reason: "NO_UPSTOX_CONNECTION" }); // Kite rows are not Upstox
  });
  it("expiry warnings: 30 days, then 7 days, none after expiry; texts name the steps and never a credential", () => {
    const now = ist("10:00");
    expect(expiryWarningDue(null, now)).toBeNull();
    expect(expiryWarningDue(new Date(now.getTime() + 40 * 86_400_000).toISOString(), now)).toBeNull();
    expect(expiryWarningDue(new Date(now.getTime() + 30 * 86_400_000).toISOString(), now)).toBe(30);
    expect(expiryWarningDue(new Date(now.getTime() + 6 * 86_400_000).toISOString(), now)).toBe(7);
    expect(expiryWarningDue(new Date(now.getTime() - 1).toISOString(), now)).toBeNull();
    expect(upstoxProblemText("TOKEN_EXPIRED")).toContain("Analytics tab");
  });
});

describe("owner feed schedule with the source choice", () => {
  it("KITE chosen: exactly the Kite behaviour, including the daily Kite sign-in reminder", async () => {
    const withChoice = harness([expiredKite, upstox()], "KITE"), without = harness([expiredKite, upstox()], null), a = newScheduleState(), b = newScheduleState();
    for (const t of ["08:30", "08:45", "09:30", "15:40", "20:30"]) { withChoice.at(ist(t)); without.at(ist(t)); expect(await runOwnerFeedTick(withChoice.d, cfg, a)).toBe(await runOwnerFeedTick(without.d, cfg, b)); }
    expect(withChoice.calls.reminders).toEqual(without.calls.reminders); expect(withChoice.calls.reminders).toHaveLength(1);
    expect(withChoice.calls.prices).toEqual([]); expect(withChoice.calls.alerts).toEqual([]);
  });
  it("KITE chosen and signed in: refreshes through the Kite connection only", async () => {
    const h = harness([row({}), upstox()], "KITE"), st = newScheduleState();
    h.at(ist("09:15")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("RAN");
    expect(h.calls.prices).toEqual(["11111111-1111-4111-8111-111111111111"]); expect(h.calls.options).toEqual(["11111111-1111-4111-8111-111111111111"]);
  });
  it("the choice is read only when a tick would act (nights and weekends read nothing; with the Dhan token renewal wired it is also looked at off-hours: ownerFeedScheduleDhan.test.ts)", async () => {
    const h = harness([upstox()], "UPSTOX"), st = newScheduleState();
    h.at(ist("03:00")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("OUTSIDE_HOURS");
    h.at(ist("10:00", "2026-12-05")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("NOT_A_TRADING_DAY");
    expect(h.calls.choiceReads).toBe(0);
  });
  it("UPSTOX chosen: refreshes from the Upstox connection, sends NO Kite reminder and NO evening Kite notice even with Kite expired", async () => {
    const h = harness([expiredKite, upstox()], "UPSTOX"), st = newScheduleState();
    h.at(ist("08:50")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("BEFORE_OPEN");
    h.at(ist("09:15")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("RAN");
    h.at(ist("09:21")); await runOwnerFeedTick(h.d, cfg, st);
    h.at(ist("20:30")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("OUTSIDE_HOURS");
    expect(h.calls.prices).toEqual([UP_ID, UP_ID]); expect(h.calls.options).toEqual([UP_ID, UP_ID]);
    expect(h.calls.reminders).toEqual([]); expect(h.calls.notices).toEqual([]); expect(h.calls.alerts).toEqual([]);
  });
  it("UPSTOX chosen without a usable token: ONE alert a day (durable), nothing refreshed, no Kite reminder", async () => {
    const h = harness([row({}), upstox({ adminState: "DISABLED", authState: "EXPIRED" })], "UPSTOX"), st = newScheduleState();
    h.at(ist("08:45")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("TOKEN_EXPIRED");
    h.at(ist("10:00")); await runOwnerFeedTick(h.d, cfg, st);
    expect(h.calls.alerts.map((a) => a.code)).toEqual(["UPSTOX_TOKEN_PROBLEM"]); expect(h.calls.alerts[0]!.summary).toContain("expired");
    expect(h.calls.prices).toEqual([]); expect(h.calls.reminders).toEqual([]);
    const restarted = newScheduleState(); h.at(ist("11:00")); await runOwnerFeedTick(h.d, cfg, restarted); expect(h.calls.alerts).toHaveLength(1); // a restart never sends it twice
    h.at(ist("09:00", "2026-12-04")); await runOwnerFeedTick(h.d, cfg, st); expect(h.calls.alerts).toHaveLength(2); // the next trading day tells again
  });
  it("UPSTOX chosen with no Upstox connection at all: alerted, and Kite is NOT used as a silent fallback", async () => {
    const h = harness([row({})], "UPSTOX"), st = newScheduleState();
    h.at(ist("09:30")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("NO_UPSTOX_CONNECTION");
    expect(h.calls.prices).toEqual([]); expect(h.calls.alerts[0]!.code).toBe("UPSTOX_TOKEN_PROBLEM");
  });
  it("a refused token during a refresh blocks the day's refreshes and alerts once; refreshes that keep failing are told once per streak", async () => {
    const refused = harness([upstox()], "UPSTOX", { options: async () => ({ status: "PROVIDER_ERROR", errorCode: "CREDENTIAL_EXPIRED" }) }), st = newScheduleState();
    refused.at(ist("09:15")); expect(await runOwnerFeedTick(refused.d, cfg, st)).toBe("RAN");
    refused.at(ist("09:30")); expect(await runOwnerFeedTick(refused.d, cfg, st)).toBe("TOKEN_REFUSED");
    expect(refused.calls.alerts.map((a) => a.code)).toEqual(["UPSTOX_TOKEN_PROBLEM"]); expect(refused.calls.prices).toHaveLength(1);

    const failing = harness([upstox()], "UPSTOX", { prices: async () => ({ status: "NOTHING_USABLE", instruments: [{ status: "PROVIDER_ERROR" }, { status: "PROVIDER_ERROR" }] }) }), s2 = newScheduleState();
    for (let m = 0; m < 240; m += 1) { failing.at(new Date(ist("09:10").getTime() + m * 60_000)); await runOwnerFeedTick(failing.d, cfg, s2); }
    const told = failing.calls.alerts.filter((a) => a.code === "OWNER_FEED_REFRESH_FAILING");
    expect(told).toHaveLength(1); expect(told[0]!.summary).toContain("Upstox"); expect(failing.calls.prices.length).toBeLessThan(10); // backed off
  });
  it("30 and 7 days before the recorded expiry: one warning each, never repeated", async () => {
    const at = ist("10:00"), soon = (days: number) => upstox({ credentialExpiresAt: new Date(at.getTime() + days * 86_400_000).toISOString() });
    const h30 = harness([soon(20)], "UPSTOX"), st = newScheduleState();
    h30.at(at); await runOwnerFeedTick(h30.d, cfg, st); h30.at(ist("11:00")); await runOwnerFeedTick(h30.d, cfg, st);
    expect(h30.calls.alerts.map((a) => [a.code, a.details["days"]])).toEqual([["UPSTOX_TOKEN_EXPIRES_SOON", 30]]);
    const h7 = harness([soon(5)], "UPSTOX"); h7.at(at); await runOwnerFeedTick(h7.d, cfg, newScheduleState());
    expect(h7.calls.alerts.map((a) => a.details["days"])).toEqual([7]); expect(h7.calls.prices).toHaveLength(1); // a warning never stops the refresh
  });
  it("an unreadable choice is a failed tick (LIST_FAILED), never a silent switch", async () => {
    const h = harness([row({}), upstox()], "THROW"), st = newScheduleState();
    h.at(ist("09:30")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("LIST_FAILED"); expect(h.calls.prices).toEqual([]);
  });
});
