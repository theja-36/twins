import { describe, expect, it } from "vitest";
import { PlatformError } from "@twins/types";
import type { IntegrationInstanceRow } from "@twins/database";
import { loadOwnerFeedScheduleConfig, newScheduleState, pickKiteConnection, reminderText, runOwnerFeedTick, type OwnerFeedScheduleDeps } from "../../../apps/api/src/integrations/ownerFeedSchedule";

const OWNER = "d7cb7484-2883-4eb4-baaf-41fd10d1ba23";
// IST = UTC+05:30. Thu 2026-12-03.
const ist = (hhmm: string, date = "2026-12-03") => new Date(`${date}T${hhmm}:00+05:30`);
const kite = (o: Partial<IntegrationInstanceRow> = {}): IntegrationInstanceRow => ({ id: "11111111-1111-4111-8111-111111111111", providerId: "kite", name: "Kite", scope: "USER", config: {}, disconnectedAt: null, lastTestAt: null, lastTestOk: null, lastErrorCode: null, createdAt: "", updatedAt: "",
  configState: "CONFIGURED", authState: "AUTHENTICATED", connectivityState: "CONNECTED", ingestionState: "NONE", qualityState: "UNKNOWN", adminState: "ENABLED", credentialFields: {}, credentialExpiresAt: null, credentialExpiryBasis: null, lastVerifiedAt: null, lastDataAt: null, ...o } as IntegrationInstanceRow);
const cfg = { enabled: true, priceMinutes: 5, optionMinutes: 5, tickMs: 60_000 };

function harness(instances: IntegrationInstanceRow[], o: { prices?: () => Promise<unknown>; holidays?: string[]; verify?: () => boolean } = {}) {
  const calls = { prices: 0, options: 0, verifies: 0, reminders: [] as Array<{ summary: string; reason: string }> };
  let now = ist("09:00");
  const d: OwnerFeedScheduleDeps = {
    owner: OWNER, calendar: { holidays: new Set(o.holidays ?? []) } as never, publicOrigin: "https://twins.theja.tech",
    listInstances: async () => instances,
    refreshPrices: async () => { calls.prices++; return o.prices ? o.prices() : {}; },
    refreshOptions: async () => { calls.options++; return {}; },
    verify: async () => { calls.verifies++; return o.verify ? o.verify() : false; },
    remind: (summary, reason) => calls.reminders.push({ summary, reason }),
    now: () => now,
  };
  return { d, calls, at: (t: Date) => { now = t; } };
}

describe("owner feed schedule: daily Kite sign-in reminder + market-hours refresh (owner decision 3 Dec 2026)", () => {
  it("config: off by default; minutes validated", () => {
    expect(loadOwnerFeedScheduleConfig({}).enabled).toBe(false);
    expect(loadOwnerFeedScheduleConfig({ TWINS_OWNER_FEED_SCHEDULE: "on" })).toMatchObject({ enabled: true, priceMinutes: 5, optionMinutes: 5 });
    expect(() => loadOwnerFeedScheduleConfig({ TWINS_OWNER_FEED_SCHEDULE: "yes" })).toThrow();
    expect(() => loadOwnerFeedScheduleConfig({ TWINS_OWNER_FEED_SCHEDULE: "on", TWINS_OWNER_FEED_SCHEDULE_MINUTES: "0" })).toThrow();
  });

  it("picks only ONE enabled, authenticated, unexpired Kite connection; never chooses between two", () => {
    const now = ist("10:00");
    expect(pickKiteConnection([], now)).toEqual({ ok: false, reason: "NO_KITE_CONNECTION" });
    expect(pickKiteConnection([kite(), kite({ id: "22222222-2222-4222-8222-222222222222" })], now)).toEqual({ ok: false, reason: "MORE_THAN_ONE_CONNECTION" });
    expect(pickKiteConnection([kite({ authState: "EXPIRED" })], now)).toEqual({ ok: false, reason: "SIGN_IN_REQUIRED" });
    expect(pickKiteConnection([kite({ credentialExpiresAt: new Date(now.getTime() - 1).toISOString() })], now)).toEqual({ ok: false, reason: "SIGN_IN_REQUIRED" });
    expect(pickKiteConnection([kite({ adminState: "DISABLED", authState: "EXPIRED" }), kite()], now)).toEqual({ ok: true, instanceId: kite().id, lastVerifiedAt: null });
    expect(pickKiteConnection([kite({ authState: "PENDING" })], now)).toEqual({ ok: false, reason: "TOKEN_NOT_YET_PROVEN", instanceId: kite().id }); // disabled ones do not count
  });

  it("no sign-in: ONE reminder a trading day from 08:45 IST, with the sign-in address; nothing is refreshed", async () => {
    const h = harness([kite({ authState: "EXPIRED" })]), st = newScheduleState();
    h.at(ist("08:30")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("OUTSIDE_HOURS");
    h.at(ist("08:45")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("SIGN_IN_REQUIRED");
    h.at(ist("09:30")); await runOwnerFeedTick(h.d, cfg, st);
    expect(h.calls.reminders).toHaveLength(1); expect(h.calls.reminders[0]!.summary).toContain("https://twins.theja.tech/integrations"); expect(h.calls.prices + h.calls.options).toBe(0);
    h.at(ist("08:50", "2026-12-04")); await runOwnerFeedTick(h.d, cfg, st); expect(h.calls.reminders).toHaveLength(2); // the next trading day reminds again
    expect(reminderText(null)).toContain("Integration Hub");
  });

  it("weekends and configured exchange holidays: nothing at all", async () => {
    const h = harness([kite({ authState: "EXPIRED" })], { holidays: ["2026-12-03"] }), st = newScheduleState();
    h.at(ist("10:00")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("NOT_A_TRADING_DAY");
    h.at(ist("10:00", "2026-12-05")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("NOT_A_TRADING_DAY"); // Saturday
    expect(h.calls.reminders).toHaveLength(0);
  });

  it("signed in: refreshes prices and options from 09:10 to 15:35 IST at their own cadence; none before or after", async () => {
    const h = harness([kite()]), st = newScheduleState();
    h.at(ist("09:05")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("BEFORE_OPEN");
    h.at(ist("09:10")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("RAN");
    h.at(ist("09:12")); await runOwnerFeedTick(h.d, cfg, st);
    h.at(ist("09:15")); await runOwnerFeedTick(h.d, cfg, st);
    expect(h.calls).toMatchObject({ prices: 2, options: 2 }); expect(h.calls.reminders).toHaveLength(0);
    h.at(ist("15:40")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("OUTSIDE_HOURS");
  });

  it("a failed refresh backs off; an expired credential stops refreshes for the day and reminds once; a new sign-in resumes", async () => {
    let fail: unknown = new Error("network");
    const instances = [kite()];
    const h = harness(instances, { prices: async () => { if (fail) throw fail; return {}; } }), st = newScheduleState();
    h.at(ist("09:10")); await runOwnerFeedTick(h.d, cfg, st);
    h.at(ist("09:16")); await runOwnerFeedTick(h.d, cfg, st); expect(h.calls.prices).toBe(1); // backed off (10 minutes after one failure)
    fail = new PlatformError("CONFLICT", "sign in to the provider again first", ["credential_expired"]);
    h.at(ist("09:21")); await runOwnerFeedTick(h.d, cfg, st);
    expect(h.calls.reminders).toHaveLength(1); const options = h.calls.options;
    h.at(ist("09:40")); await runOwnerFeedTick(h.d, cfg, st); expect(h.calls.options).toBe(options); expect(h.calls.reminders).toHaveLength(1);
    h.at(ist("09:45")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("SIGN_IN_REQUIRED"); // still AUTHENTICATED in the database but blocked: no retry loop against Kite
    fail = null; instances[0] = kite({ lastVerifiedAt: ist("09:46").toISOString() }); // the owner signed in again and it was verified after the block
    h.at(ist("09:50")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("RAN");
  });

  it("right after the morning sign-in (token PENDING) the schedule proves it with the connection test, then refreshes; no reminder for a merely unproven token", async () => {
    const instances = [kite({ authState: "PENDING" })];
    const h = harness(instances, { verify: () => { instances[0] = kite({ lastVerifiedAt: ist("09:10").toISOString() }); return true; } }), st = newScheduleState();
    h.at(ist("09:10")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("RAN");
    expect(h.calls).toMatchObject({ verifies: 1, prices: 1, options: 1 }); expect(h.calls.reminders).toHaveLength(0);
    const bad = harness([kite({ authState: "PENDING" })], { verify: () => false }), st2 = newScheduleState();
    bad.at(ist("09:10")); expect(await runOwnerFeedTick(bad.d, cfg, st2)).toBe("TOKEN_NOT_YET_PROVEN");
    bad.at(ist("09:15")); await runOwnerFeedTick(bad.d, cfg, st2); expect(bad.calls.verifies).toBe(1); // tested at most every 10 minutes
    expect(bad.calls.prices).toBe(0);
  });
});
