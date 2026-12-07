/**
 * 0116 (owner request 7 Dec 2026: "connect ANY ONE of three: Kite, Upstox or Dhan"): the owner feed schedule with DHAN as the third market-data source. KITE and UPSTOX = unchanged; DHAN =
 * refresh from the Dhan Data API connection, NO Kite reminder, and the 24-hour token renewed by the schedule itself: once less than half its life is left, at most one try per tick, backed off
 * after a failure, at any hour of any day. The owner is told once per streak when the renewal keeps failing and once a day when only a newly pasted token can help.
 */
import { describe, expect, it } from "vitest";
import type { IntegrationInstanceRow } from "@twins/database";
import { DHAN_RENEW_FAILING, newScheduleState, runOwnerFeedTick, type OwnerFeedScheduleDeps } from "../../../apps/api/src/integrations/ownerFeedSchedule";
import { DHAN_RENEW_WHEN_LEFT_MS, dhanProblemText, dhanRenewFailingText, dhanRenewalDue, pickDhanConnection, sourceAllows } from "../../../apps/api/src/integrations/marketDataSource";
import type { ScheduleAlert } from "../../../apps/api/src/integrations/scheduleFailures";

const OWNER = "d7cb7484-2883-4eb4-baaf-41fd10d1ba23";
const ist = (hhmm: string, date = "2026-12-03") => new Date(`${date}T${hhmm}:00+05:30`); // Thu 2026-12-03; 2026-12-05 is a Saturday
const row = (o: Partial<IntegrationInstanceRow>): IntegrationInstanceRow => ({ id: "11111111-1111-4111-8111-111111111111", providerId: "kite", name: "x", scope: "USER", config: {}, disconnectedAt: null, lastTestAt: null, lastTestOk: null, lastErrorCode: null, createdAt: "", updatedAt: "",
  configState: "CONFIGURED", authState: "AUTHENTICATED", connectivityState: "CONNECTED", ingestionState: "NONE", qualityState: "UNKNOWN", adminState: "ENABLED", credentialFields: { access_token: "" }, credentialExpiresAt: null, credentialExpiryBasis: null, lastVerifiedAt: null, lastDataAt: null, ...o } as IntegrationInstanceRow);
const DH_ID = "55555555-5555-4555-8555-555555555555", UP_ID = "33333333-3333-4333-8333-333333333333";
const plus = (at: Date, hours: number): string => new Date(at.getTime() + hours * 3_600_000).toISOString();
const dhan = (o: Partial<IntegrationInstanceRow> = {}) => row({ id: DH_ID, providerId: "dhan-data", name: "Dhan", config: { client_id: "1000000001" }, credentialFields: { access_token: "et42" }, credentialExpiresAt: plus(ist("09:00"), 20), credentialExpiryBasis: "DOCUMENTED_VALIDITY", ...o });
const upstox = () => row({ id: UP_ID, providerId: "upstox-analytics", name: "Upstox", credentialFields: { analytics_token: "ab12" }, credentialExpiresAt: "2027-12-02T18:30:00.000Z", credentialExpiryBasis: "DOCUMENTED_VALIDITY" });
const expiredKite = row({ authState: "EXPIRED" });
const cfg = { enabled: true, priceMinutes: 5, optionMinutes: 5, tickMs: 60_000, expiryNoticeMinute: 20 * 60 };

type Renew = { ok: boolean; errorCode: string | null; expiresAt: string | null };
function harness(initial: IntegrationInstanceRow[], choice: "KITE" | "UPSTOX" | "DHAN" | "THROW" | null, o: { prices?: () => Promise<unknown>; options?: () => Promise<unknown>; renew?: (now: Date) => Renew | Promise<Renew>; noRenewal?: boolean } = {}) {
  const calls = { prices: [] as string[], options: [] as string[], reminders: [] as string[], notices: [] as string[], alerts: [] as ScheduleAlert[], renewals: [] as Date[], choiceReads: 0, lists: 0, logs: [] as Array<{ event: string; fields: Record<string, unknown> }> };
  const recorded = new Set<string>(), state = { instances: initial };
  let now = ist("09:00");
  const d: OwnerFeedScheduleDeps = {
    owner: OWNER, calendar: { holidays: new Set() } as never, publicOrigin: "https://twins.example.test",
    listInstances: async () => { calls.lists += 1; return state.instances; },
    refreshPrices: async (_o, id) => { calls.prices.push(id); return o.prices ? o.prices() : { status: "WRITTEN", instruments: [{ status: "OK" }] }; },
    refreshOptions: async (_o, id) => { calls.options.push(id); return o.options ? o.options() : { status: "WRITTEN" }; },
    verify: async () => false,
    remind: (summary) => calls.reminders.push(summary),
    notice: (summary) => calls.notices.push(summary),
    noticeSent: async (_o, _id, key) => recorded.has(key),
    recordNotice: async (_o, _id, key) => { recorded.add(key); },
    alert: (a) => { calls.alerts.push(a); },
    log: (event, fields) => { calls.logs.push({ event, fields }); },
    ...(choice === null ? {} : { sourceChoice: async () => { calls.choiceReads += 1; if (choice === "THROW") throw new Error("db down"); return choice; } }),
    ...(o.noRenewal ? {} : { renewCredential: async () => { calls.renewals.push(now); const r = await (o.renew ? o.renew(now) : { ok: true, errorCode: null, expiresAt: plus(now, 24) }); if (r.ok) state.instances = state.instances.map((i) => (i.providerId === "dhan-data" ? { ...i, credentialExpiresAt: r.expiresAt, lastVerifiedAt: now.toISOString() } : i)); return r; } }),
    now: () => now,
  };
  return { d, calls, state, at: (t: Date) => { now = t; } };
}
const minutes = (from: Date, n: number): Date[] => Array.from({ length: n }, (_, i) => new Date(from.getTime() + i * 60_000));

describe("three sources: pure rules", () => {
  it("each token source allows only its own connection; KITE keeps every other connection and refuses both token connections", () => {
    expect(sourceAllows("DHAN", "dhan-data")).toBe(true); expect(sourceAllows("DHAN", "kite")).toBe(false); expect(sourceAllows("DHAN", "upstox-analytics")).toBe(false); expect(sourceAllows("DHAN", "dhan")).toBe(false);
    expect(sourceAllows("UPSTOX", "upstox-analytics")).toBe(true); expect(sourceAllows("UPSTOX", "dhan-data")).toBe(false);
    expect(sourceAllows("KITE", "kite")).toBe(true); expect(sourceAllows("KITE", "mock-test")).toBe(true); expect(sourceAllows("KITE", "dhan")).toBe(true); expect(sourceAllows("KITE", "upstox-analytics")).toBe(false); expect(sourceAllows("KITE", "dhan-data")).toBe(false);
  });
  it("picks ONE enabled, proven, unexpired Dhan connection and says why not otherwise", () => {
    const now = ist("10:00");
    expect(pickDhanConnection([], now)).toEqual({ ok: false, reason: "NO_DHAN_CONNECTION" });
    expect(pickDhanConnection([dhan()], now)).toEqual({ ok: true, instanceId: DH_ID, lastVerifiedAt: null, expiresAt: plus(ist("09:00"), 20) });
    expect(pickDhanConnection([dhan(), dhan({ id: "66666666-6666-4666-8666-666666666666" })], now)).toEqual({ ok: false, reason: "MORE_THAN_ONE_CONNECTION" });
    expect(pickDhanConnection([dhan({ credentialExpiresAt: plus(now, -1) })], now)).toMatchObject({ ok: false, reason: "TOKEN_EXPIRED", instanceId: DH_ID });
    expect(pickDhanConnection([dhan({ adminState: "DISABLED", authState: "EXPIRED" })], now)).toMatchObject({ ok: false, reason: "TOKEN_EXPIRED", instanceId: DH_ID }); // the expiry sweep switches it off
    expect(pickDhanConnection([dhan({ adminState: "DISABLED" })], now)).toMatchObject({ ok: false, reason: "NOT_ENABLED" });
    expect(pickDhanConnection([dhan({ authState: "NONE", credentialFields: {} })], now)).toMatchObject({ ok: false, reason: "TOKEN_MISSING" });
    expect(pickDhanConnection([dhan({ authState: "PENDING" })], now)).toMatchObject({ ok: false, reason: "TOKEN_NOT_YET_PROVEN" });
    expect(pickDhanConnection([dhan({ disconnectedAt: "2026-12-01T00:00:00.000Z" }), row({}), upstox(), row({ providerId: "dhan" })], now)).toEqual({ ok: false, reason: "NO_DHAN_CONNECTION" }); // Kite, Upstox and the trader-broker "dhan" rows are not it
  });
  it("the renewal is due once less than half of the 24 hours is left, or when no expiry is recorded; never for a token already expired", () => {
    const now = ist("10:00");
    expect(DHAN_RENEW_WHEN_LEFT_MS).toBe(12 * 3_600_000);
    expect(dhanRenewalDue(plus(now, 20), now)).toBe(false); expect(dhanRenewalDue(plus(now, 12), now)).toBe(false); expect(dhanRenewalDue(plus(now, 11.99), now)).toBe(true); expect(dhanRenewalDue(plus(now, 0.1), now)).toBe(true);
    expect(dhanRenewalDue(null, now)).toBe(true); expect(dhanRenewalDue(plus(now, 0), now)).toBe(false); expect(dhanRenewalDue(plus(now, -3), now)).toBe(false); expect(dhanRenewalDue("not a time", now)).toBe(false);
  });
  it("the texts name the steps in plain words and never a credential, a password, a PIN or a TOTP", () => {
    for (const reason of ["NO_DHAN_CONNECTION", "MORE_THAN_ONE_CONNECTION", "NOT_ENABLED", "TOKEN_MISSING", "TOKEN_EXPIRED", "TOKEN_REFUSED", "DATA_PLAN"]) { const t = dhanProblemText(reason); expect(t.length).toBeGreaterThan(40); expect(t).not.toMatch(/password|pin\b|totp/i); }
    expect(dhanProblemText("TOKEN_EXPIRED")).toContain("an expired token cannot be renewed"); expect(dhanProblemText("TOKEN_EXPIRED")).toContain("Paste a new token"); expect(dhanProblemText("DATA_PLAN")).toContain("Data API plan");
    expect(dhanRenewFailingText("2026-12-04T03:35:00.000Z", 3)).toContain("3 times in a row"); expect(dhanRenewFailingText("2026-12-04T03:35:00.000Z", 3)).toContain("2026-12-04 03:35 UTC"); expect(dhanRenewFailingText(null, 3)).not.toContain("stops working");
  });
});

describe("KITE and UPSTOX chosen: unchanged by the Dhan renewal being wired", () => {
  it("KITE chosen: the same answers, reminders and refreshes as without any choice, at every hour; the off-hours look reads the choice and does nothing else", async () => {
    const withChoice = harness([expiredKite, dhan(), upstox()], "KITE"), without = harness([expiredKite, dhan(), upstox()], null), a = newScheduleState(), b = newScheduleState();
    for (const t of ["02:00", "08:30", "08:45", "09:30", "15:40", "17:00", "20:30", "23:50"]) { withChoice.at(ist(t)); without.at(ist(t)); expect(await runOwnerFeedTick(withChoice.d, cfg, a), t).toBe(await runOwnerFeedTick(without.d, cfg, b)); }
    withChoice.at(ist("11:00", "2026-12-05")); without.at(ist("11:00", "2026-12-05")); expect(await runOwnerFeedTick(withChoice.d, cfg, a)).toBe(await runOwnerFeedTick(without.d, cfg, b)); // Saturday
    expect(withChoice.calls.reminders).toEqual(without.calls.reminders); expect(withChoice.calls.reminders).toHaveLength(1); expect(withChoice.calls.notices).toEqual(without.calls.notices);
    expect(withChoice.calls.lists).toBe(without.calls.lists); expect(withChoice.calls.logs).toEqual(without.calls.logs); // not one extra connection read or log line
    expect(withChoice.calls.renewals).toEqual([]); expect(withChoice.calls.alerts).toEqual([]); expect(withChoice.calls.prices).toEqual([]);
  });
  it("KITE chosen and signed in: refreshes through the Kite connection only; an unreadable choice outside the acting hours is not a failed tick", async () => {
    const h = harness([row({}), dhan()], "KITE"), st = newScheduleState();
    h.at(ist("09:15")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("RAN"); expect(h.calls.prices).toEqual(["11111111-1111-4111-8111-111111111111"]);
    const broken = harness([row({}), dhan()], "THROW"), s2 = newScheduleState();
    broken.at(ist("03:00")); expect(await runOwnerFeedTick(broken.d, cfg, s2)).toBe("OUTSIDE_HOURS"); expect(broken.calls.logs).toEqual([]);
    broken.at(ist("09:30")); expect(await runOwnerFeedTick(broken.d, cfg, s2)).toBe("LIST_FAILED"); // inside the acting hours it still is, exactly as before
  });
  it("outside the acting hours the choice is read at most every five minutes, and not at all when the renewal is not wired", async () => {
    const h = harness([row({})], "KITE"), st = newScheduleState();
    for (const t of minutes(ist("01:00"), 30)) { h.at(t); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("OUTSIDE_HOURS"); }
    expect(h.calls.choiceReads).toBe(6); expect(h.calls.lists).toBe(0);
    const unwired = harness([dhan()], "DHAN", { noRenewal: true }), s2 = newScheduleState();
    unwired.at(ist("03:00")); expect(await runOwnerFeedTick(unwired.d, cfg, s2)).toBe("OUTSIDE_HOURS"); unwired.at(ist("10:00", "2026-12-05")); expect(await runOwnerFeedTick(unwired.d, cfg, s2)).toBe("NOT_A_TRADING_DAY");
    expect(unwired.calls.choiceReads).toBe(0);
  });
  it("UPSTOX chosen: refreshes from the Upstox connection, never renews or touches the Dhan connection, sends no Kite reminder", async () => {
    const h = harness([expiredKite, upstox(), dhan({ credentialExpiresAt: plus(ist("09:00"), 2) })], "UPSTOX"), st = newScheduleState();
    for (const t of ["03:00", "08:50", "09:15", "20:30"]) { h.at(ist(t)); await runOwnerFeedTick(h.d, cfg, st); }
    expect(h.calls.prices).toEqual([UP_ID]); expect(h.calls.renewals).toEqual([]); expect(h.calls.reminders).toEqual([]); expect(h.calls.alerts).toEqual([]);
  });
});

describe("DHAN chosen: refreshes", () => {
  it("refreshes prices and option data from the Dhan connection, sends NO Kite reminder and NO evening Kite notice even with Kite expired", async () => {
    const h = harness([expiredKite, dhan()], "DHAN"), st = newScheduleState();
    h.at(ist("08:50")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("BEFORE_OPEN");
    h.at(ist("09:15")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("RAN");
    h.at(ist("09:17")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("RAN"); // not due yet: nothing more is read
    h.at(ist("09:21")); await runOwnerFeedTick(h.d, cfg, st);
    h.at(ist("15:40")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("OUTSIDE_HOURS");
    h.at(ist("20:30")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("OUTSIDE_HOURS");
    expect(h.calls.renewals.map((t) => t.toISOString())).toEqual([ist("20:30").toISOString()]); // by the evening less than half its life was left: renewed, with nobody doing anything
    h.state.instances = [expiredKite, dhan({ credentialExpiresAt: plus(ist("11:00", "2026-12-05"), 20) })];
    h.at(ist("11:00", "2026-12-05")); expect(await runOwnerFeedTick(h.d, cfg, newScheduleState())).toBe("NOT_A_TRADING_DAY"); // Saturday: a valid token, nothing to refresh
    expect(h.calls.prices).toEqual([DH_ID, DH_ID]); expect(h.calls.options).toEqual([DH_ID, DH_ID]);
    expect(h.calls.reminders).toEqual([]); expect(h.calls.notices).toEqual([]); expect(h.calls.alerts).toEqual([]);
  });
  it("no Dhan connection at all: alerted once, and Kite or Upstox is NOT used as a silent fallback", async () => {
    const h = harness([row({}), upstox()], "DHAN"), st = newScheduleState();
    h.at(ist("09:30")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("NO_DHAN_CONNECTION"); h.at(ist("09:31")); await runOwnerFeedTick(h.d, cfg, st);
    expect(h.calls.prices).toEqual([]); expect(h.calls.alerts.map((a) => a.code)).toEqual(["DHAN_TOKEN_PROBLEM"]); expect(h.calls.alerts[0]?.summary).toContain("there is no Dhan connection");
  });
  it("a refused token during a refresh stops the day's refreshes and says 'paste a new token' once; a refused Data API plan says so; refreshes that keep failing are told once per streak", async () => {
    const refused = harness([dhan()], "DHAN", { options: async () => ({ status: "PROVIDER_ERROR", errorCode: "AUTH_FAILED" }) }), st = newScheduleState();
    refused.at(ist("09:15")); expect(await runOwnerFeedTick(refused.d, cfg, st)).toBe("RAN");
    refused.at(ist("09:30")); expect(await runOwnerFeedTick(refused.d, cfg, st)).toBe("TOKEN_REFUSED");
    expect(refused.calls.alerts.map((a) => a.code)).toEqual(["DHAN_TOKEN_PROBLEM"]); expect(refused.calls.alerts[0]?.summary).toContain("Paste a new token"); expect(refused.calls.prices).toHaveLength(1);

    const plan = harness([dhan()], "DHAN", { options: async () => ({ status: "PROVIDER_ERROR", errorCode: "PERMISSION_DENIED" }) }), s2 = newScheduleState();
    plan.at(ist("09:15")); await runOwnerFeedTick(plan.d, cfg, s2); plan.at(ist("09:30")); expect(await runOwnerFeedTick(plan.d, cfg, s2)).toBe("DATA_PLAN");
    expect(plan.calls.alerts.map((a) => [a.code, a.details["reason"]])).toEqual([["DHAN_TOKEN_PROBLEM", "DATA_PLAN"]]); expect(plan.calls.alerts[0]?.summary).toContain("Data API plan is active");

    const failing = harness([dhan()], "DHAN", { prices: async () => ({ status: "NOTHING_USABLE", instruments: [{ status: "PROVIDER_ERROR" }, { status: "PROVIDER_ERROR" }] }) }), s3 = newScheduleState();
    for (const t of minutes(ist("09:10"), 240)) { failing.at(t); await runOwnerFeedTick(failing.d, cfg, s3); }
    const told = failing.calls.alerts.filter((a) => a.code === "OWNER_FEED_REFRESH_FAILING");
    expect(told).toHaveLength(1); expect(told[0]?.summary).toContain("Dhan"); expect(failing.calls.prices.length).toBeLessThan(10); // backed off
  });
  it("a freshly pasted token that was not yet checked is proven by the schedule once, like the Test button", async () => {
    const h = harness([dhan({ authState: "PENDING" })], "DHAN"), st = newScheduleState();
    let verified = 0; h.d.verify = async () => { verified += 1; h.state.instances = [dhan({ lastVerifiedAt: ist("09:20").toISOString() })]; return true; };
    h.at(ist("09:20")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("RAN"); expect(verified).toBe(1); expect(h.calls.prices).toEqual([DH_ID]); expect(h.calls.alerts).toEqual([]);
  });
});

describe("DHAN chosen: the token is renewed by the schedule", () => {
  it("renews once less than half of the token's life is left: not before, once when due, and not again afterwards", async () => {
    const h = harness([dhan({ credentialExpiresAt: plus(ist("09:00"), 13) })], "DHAN"), st = newScheduleState(); // expires 22:00; half its life is left at 10:00
    for (const t of minutes(ist("09:10"), 120)) { h.at(t); await runOwnerFeedTick(h.d, cfg, st); }
    expect(h.calls.renewals).toHaveLength(1); expect(h.calls.renewals[0]?.toISOString()).toBe(ist("10:01").toISOString());
    expect(h.state.instances[0]?.credentialExpiresAt).toBe(plus(ist("10:01"), 24)); expect(h.calls.alerts).toEqual([]);
    expect(h.calls.prices.length).toBeGreaterThan(20); expect(new Set(h.calls.prices)).toEqual(new Set([DH_ID])); // the refreshes never paused
    expect(h.calls.logs.filter((l) => l.event === "owner_feed.schedule.dhan_token_renewed")).toHaveLength(1);
  });
  it("renews at night, on a weekend and on any day: the 24-hour token outlives a closed market", async () => {
    const h = harness([dhan({ credentialExpiresAt: plus(ist("23:00", "2026-12-04"), 6) })], "DHAN"), st = newScheduleState();
    h.at(ist("23:00", "2026-12-04")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("OUTSIDE_HOURS"); expect(h.calls.renewals).toHaveLength(1); // Friday night
    for (const t of minutes(ist("00:00", "2026-12-05"), 60 * 24 * 2)) { h.at(t); await runOwnerFeedTick(h.d, cfg, st); } // the whole weekend
    expect(h.calls.renewals.length).toBeGreaterThanOrEqual(4); expect(h.calls.renewals.length).toBeLessThanOrEqual(6); // about every 12 hours, never a burst
    for (let i = 1; i < h.calls.renewals.length; i += 1) expect((h.calls.renewals[i] as Date).getTime() - (h.calls.renewals[i - 1] as Date).getTime()).toBeGreaterThanOrEqual(11.9 * 3_600_000);
    expect(Date.parse(String(h.state.instances[0]?.credentialExpiresAt))).toBeGreaterThan(ist("09:15", "2026-12-07").getTime()); // still valid on Monday morning
    expect(h.calls.prices).toEqual([]); expect(h.calls.alerts).toEqual([]); expect(h.calls.reminders).toEqual([]);
    h.at(ist("09:15", "2026-12-07")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("RAN"); expect(h.calls.prices).toEqual([DH_ID]); // Monday: refreshes with no one having pasted anything
  });
  it("a token with no recorded expiry is renewed at the first look, so its expiry becomes known", async () => {
    const h = harness([dhan({ credentialExpiresAt: null, credentialExpiryBasis: null })], "DHAN"), st = newScheduleState();
    h.at(ist("09:15")); await runOwnerFeedTick(h.d, cfg, st); h.at(ist("09:16")); await runOwnerFeedTick(h.d, cfg, st);
    expect(h.calls.renewals).toHaveLength(1); expect(h.state.instances[0]?.credentialExpiresAt).toBe(plus(ist("09:15"), 24));
  });
  it("a failed renewal is retried with a back-off (10, 20, 40, then 60 minutes), at most once per tick; the owner is told ONCE per streak; a later success ends the streak", async () => {
    let fail = true;
    const h = harness([dhan({ credentialExpiresAt: plus(ist("09:00"), 8) })], "DHAN", { renew: (now) => (fail ? { ok: false, errorCode: "NETWORK", expiresAt: null } : { ok: true, errorCode: null, expiresAt: plus(now, 24) }) }), st = newScheduleState();
    for (const t of minutes(ist("09:00"), 200)) { h.at(t); await runOwnerFeedTick(h.d, cfg, st); }
    const gaps = h.calls.renewals.map((t, i, all) => (i === 0 ? 0 : (t.getTime() - (all[i - 1] as Date).getTime()) / 60_000));
    expect(gaps).toEqual([0, 10, 20, 40, 60, 60]); // 09:00, 09:10, 09:30, 10:10, 11:10, 12:10
    const told = h.calls.alerts.filter((a) => a.code === "DHAN_TOKEN_RENEW_FAILING");
    expect(told).toHaveLength(1); expect(told[0]?.details).toMatchObject({ failures: DHAN_RENEW_FAILING, last_error: "NETWORK" }); expect(told[0]?.summary).toContain("could not renew the Dhan access token 3 times in a row");
    expect(h.calls.prices.length).toBeGreaterThan(20); // the old token is still the working one: refreshes go on
    expect(h.calls.alerts.filter((a) => a.code === "DHAN_TOKEN_PROBLEM")).toEqual([]);
    fail = false; h.at(ist("13:10")); await runOwnerFeedTick(h.d, cfg, st);
    expect(h.calls.renewals).toHaveLength(7); expect(st.dhan?.renewFailures).toBe(0); expect(h.state.instances[0]?.credentialExpiresAt).toBe(plus(ist("13:10"), 24));
  });
  it("Dhan refusing the token at renewal means only a new token helps: the refreshes stop, ONE alert a day says 'paste a new token', and the renewal is not hammered", async () => {
    const h = harness([dhan({ credentialExpiresAt: plus(ist("09:00"), 3) })], "DHAN", { renew: () => ({ ok: false, errorCode: "AUTH_FAILED", expiresAt: null }) }), st = newScheduleState();
    for (const t of minutes(ist("09:05"), 120)) { h.at(t); await runOwnerFeedTick(h.d, cfg, st); }
    expect(h.calls.renewals).toHaveLength(1); expect(h.calls.prices).toEqual([]);
    expect(h.calls.alerts.map((a) => [a.code, a.details["reason"]])).toEqual([["DHAN_TOKEN_PROBLEM", "TOKEN_REFUSED"]]); expect(h.calls.alerts[0]?.summary).toContain("Paste a new token");
  });
  it("an expired token is never sent for renewal: one alert a day (durable across a restart), never in the small hours, again the next day until a new token is pasted", async () => {
    const h = harness([row({}), dhan({ credentialExpiresAt: plus(ist("09:00"), -2), adminState: "DISABLED", authState: "EXPIRED" })], "DHAN"), st = newScheduleState();
    h.at(ist("02:00")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("TOKEN_EXPIRED"); expect(h.calls.alerts).toEqual([]); // 02:00: held until the morning
    h.at(ist("08:45")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("TOKEN_EXPIRED"); h.at(ist("10:00")); await runOwnerFeedTick(h.d, cfg, st);
    expect(h.calls.alerts.map((a) => a.code)).toEqual(["DHAN_TOKEN_PROBLEM"]); expect(h.calls.alerts[0]?.summary).toContain("has expired"); expect(h.calls.alerts[0]?.summary).toContain("cannot be renewed");
    expect(h.calls.renewals).toEqual([]); expect(h.calls.prices).toEqual([]); expect(h.calls.reminders).toEqual([]); // and Kite, though signed in, is not used instead
    const restarted = newScheduleState(); h.at(ist("11:00")); await runOwnerFeedTick(h.d, cfg, restarted); expect(h.calls.alerts).toHaveLength(1); // a restart never sends it twice
    h.at(ist("09:00", "2026-12-04")); await runOwnerFeedTick(h.d, cfg, st); expect(h.calls.alerts).toHaveLength(2); // the next day tells again
    h.state.instances = [dhan({ credentialExpiresAt: plus(ist("09:30", "2026-12-04"), 24), lastVerifiedAt: ist("09:30", "2026-12-04").toISOString() })]; // the owner pastes a new token
    h.at(ist("09:31", "2026-12-04")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("RAN"); expect(h.calls.prices).toEqual([DH_ID]); expect(h.calls.alerts).toHaveLength(2);
  });
  it("a renewal that throws (the connection could not be read) counts as a failed try and never breaks the tick; a token is never part of an alert or a log line", async () => {
    const h = harness([dhan({ credentialExpiresAt: plus(ist("09:00"), 5) })], "DHAN", { renew: () => { throw Object.assign(new Error("eyJsecret.token.value must never be logged"), { details: ["rate_limited"] }); } }), st = newScheduleState();
    h.at(ist("09:15")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("RAN"); expect(h.calls.prices).toEqual([DH_ID]);
    expect(h.calls.logs.find((l) => l.event === "owner_feed.schedule.dhan_renew_failed")?.fields).toEqual({ failures: 1, reason: "RATE_LIMITED" });
    expect(JSON.stringify([h.calls.logs, h.calls.alerts])).not.toContain("eyJsecret");
  });
  it("an unreadable choice inside the acting hours is a failed tick (LIST_FAILED), never a silent switch to another source", async () => {
    const h = harness([row({}), dhan()], "THROW"), st = newScheduleState();
    h.at(ist("09:30")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("LIST_FAILED"); expect(h.calls.prices).toEqual([]); expect(h.calls.renewals).toEqual([]);
  });
});
