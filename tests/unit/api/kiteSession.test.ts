import { describe, expect, it } from "vitest";
import type { IntegrationInstanceRow } from "@twins/database";
import { newScheduleState, runOwnerFeedTick, type OwnerFeedScheduleDeps } from "../../../apps/api/src/integrations/ownerFeedSchedule";
import { expiryNoticeText, kiteSignInLink, kiteSignInTarget, loadExpiryNoticeMinute, nextKiteCutoff } from "../../../apps/api/src/integrations/kiteSession";

const OWNER = "d7cb7484-2883-4eb4-baaf-41fd10d1ba23";
// IST = UTC+05:30. Thu 2026-12-03, Fri 04, Sat 05, Sun 06, Mon 07.
const ist = (hhmm: string, date = "2026-12-03") => new Date(`${date}T${hhmm}:00+05:30`);
const kite = (o: Partial<IntegrationInstanceRow> = {}): IntegrationInstanceRow => ({ id: "11111111-1111-4111-8111-111111111111", providerId: "kite", name: "Kite", scope: "USER", config: {}, disconnectedAt: null, lastTestAt: null, lastTestOk: null, lastErrorCode: null, createdAt: "", updatedAt: "",
  configState: "CONFIGURED", authState: "AUTHENTICATED", connectivityState: "CONNECTED", ingestionState: "NONE", qualityState: "UNKNOWN", adminState: "ENABLED", credentialFields: {}, credentialExpiresAt: null, credentialExpiryBasis: null, lastVerifiedAt: null, lastDataAt: null, ...o } as IntegrationInstanceRow);
const cfg = { enabled: true, priceMinutes: 5, optionMinutes: 5, tickMs: 60_000, expiryNoticeMinute: 20 * 60 + 30 };

function harness(instances: IntegrationInstanceRow[], o: { durable?: Set<string>; holidays?: string[] } = {}) {
  const calls = { reminders: [] as Array<{ summary: string; reason: string }>, notices: [] as Array<{ summary: string; reason: string }>, lists: 0 };
  let now = ist("09:00");
  const d: OwnerFeedScheduleDeps = {
    owner: OWNER, calendar: { holidays: new Set(o.holidays ?? []) } as never, publicOrigin: "https://twins.example.in",
    listInstances: async () => { calls.lists++; return instances; }, refreshPrices: async () => ({}), refreshOptions: async () => ({}), verify: async () => false,
    remind: (summary, reason) => calls.reminders.push({ summary, reason }), notice: (summary, reason) => calls.notices.push({ summary, reason }),
    ...(o.durable ? { noticeSent: async (_o: string, id: string, key: string) => o.durable!.has(`${id}|${key}`), recordNotice: async (_o: string, id: string, key: string) => { o.durable!.add(`${id}|${key}`); } } : {}),
    now: () => now,
  };
  return { d, calls, at: (t: Date) => { now = t; } };
}

describe("kite-session-v1: the 06:00 IST cutoff, one-click link and the evening notice", () => {
  it("the next 06:00 IST cutoff; the link only for an https origin; the notice time is validated", () => {
    expect(nextKiteCutoff(ist("05:59")).toISOString()).toBe(ist("06:00").toISOString());
    expect(nextKiteCutoff(ist("06:00")).toISOString()).toBe(ist("06:00", "2026-12-04").toISOString());
    expect(nextKiteCutoff(ist("21:00")).toISOString()).toBe(ist("06:00", "2026-12-04").toISOString());
    expect(kiteSignInLink("https://twins.example.in/")).toBe("https://twins.example.in/integrations/kite/sign-in");
    expect(kiteSignInLink("http://twins.example.in")).toBeNull(); expect(kiteSignInLink(null)).toBeNull(); expect(kiteSignInLink("not a url")).toBeNull();
    expect(loadExpiryNoticeMinute({})).toBe(20 * 60 + 30); expect(loadExpiryNoticeMinute({ TWINS_KITE_EXPIRY_NOTICE_IST: "off" })).toBeNull();
    expect(loadExpiryNoticeMinute({ TWINS_KITE_EXPIRY_NOTICE_IST: "21:15" })).toBe(21 * 60 + 15);
    expect(() => loadExpiryNoticeMinute({ TWINS_KITE_EXPIRY_NOTICE_IST: "9pm" })).toThrow(); expect(() => loadExpiryNoticeMinute({ TWINS_KITE_EXPIRY_NOTICE_IST: "10:00" })).toThrow();
    expect(expiryNoticeText(ist("06:00", "2026-12-04"), "https://x.in/integrations/kite/sign-in")).toContain("2026-12-04 06:00 IST");
  });
  it("GET /integrations/kite/sign-in target: which connection, its state, and the login-start path; never two", () => {
    const now = ist("10:00"), end = ist("06:00", "2026-12-04").toISOString();
    expect(kiteSignInTarget([], now)).toMatchObject({ state: "NO_KITE_CONNECTION", instanceId: null, loginStartPath: null, cutoffIst: "06:00 IST" });
    expect(kiteSignInTarget([kite({ credentialExpiresAt: end })], now)).toMatchObject({ state: "SIGNED_IN", sessionEndsAt: end, loginStartPath: "/integrations/instances/11111111-1111-4111-8111-111111111111/login/start" });
    expect(kiteSignInTarget([kite({ credentialExpiresAt: ist("06:00").toISOString() })], now)).toMatchObject({ state: "SIGN_IN_REQUIRED", sessionEndsAt: null });
    expect(kiteSignInTarget([kite({ authState: "PENDING", credentialExpiresAt: end })], now)).toMatchObject({ state: "NOT_YET_PROVEN" });
    expect(kiteSignInTarget([kite(), kite({ id: "22222222-2222-4222-8222-222222222222" })], now)).toMatchObject({ state: "MORE_THAN_ONE_CONNECTION", instanceId: null });
  });
  it("evening notice: once, before a trading day, only while a session exists; never on Friday or Saturday evening", async () => {
    const valid = kite({ credentialExpiresAt: ist("06:00", "2026-12-04").toISOString() }), h = harness([valid]), st = newScheduleState();
    h.at(ist("20:00")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("OUTSIDE_HOURS");
    h.at(ist("20:30")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("EXPIRY_NOTICE_SENT");
    h.at(ist("21:30")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("NOTICE_ALREADY_SENT");
    expect(h.calls.notices).toHaveLength(1);
    expect(h.calls.notices[0]).toMatchObject({ reason: "SESSION_ENDS_0600_IST" });
    expect(h.calls.notices[0]!.summary).toContain("2026-12-04 06:00 IST"); expect(h.calls.notices[0]!.summary).toContain("https://twins.example.in/integrations/kite/sign-in");
    h.at(ist("20:45", "2026-12-04")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("NO_TRADING_TOMORROW"); // Friday evening: Saturday is not a trading day
    h.at(ist("20:45", "2026-12-06")); expect(await runOwnerFeedTick(h.d, cfg, st)).toBe("NO_SESSION_TO_END"); // Sunday: the Friday session already ended; the Monday reminder covers it
    expect(h.calls.notices).toHaveLength(1);
    expect(await runOwnerFeedTick(h.d, { ...cfg, expiryNoticeMinute: null }, newScheduleState())).toBe("NOT_A_TRADING_DAY");
  });
  it("I-4: the morning reminder carries the one-click link and is sent once a day even across a restart (recorded on the connection)", async () => {
    const durable = new Set<string>(), expired = kite({ authState: "EXPIRED" });
    const a = harness([expired], { durable }); a.at(ist("08:45", "2026-12-07"));
    expect(await runOwnerFeedTick(a.d, cfg, newScheduleState())).toBe("SIGN_IN_REQUIRED");
    expect(a.calls.reminders).toHaveLength(1); expect(a.calls.reminders[0]!.summary).toContain("https://twins.example.in/integrations/kite/sign-in");
    const b = harness([expired], { durable }); b.at(ist("09:30", "2026-12-07")); // a restarted process: new memory, same record
    await runOwnerFeedTick(b.d, cfg, newScheduleState());
    expect(b.calls.reminders).toHaveLength(0);
    expect([...durable]).toEqual(["11111111-1111-4111-8111-111111111111|reminder:2026-12-07"]);
    const c = harness([expired], { durable }); c.at(ist("08:50", "2026-12-08")); // the next trading day reminds again
    await runOwnerFeedTick(c.d, cfg, newScheduleState()); expect(c.calls.reminders).toHaveLength(1);
  });
});
