/**
 * D51 (migration 0085) relay schemas: the creation body never carries a password, role or actor; the creation answer carries public identifiers only; an activity row carries only the
 * whitelisted facts (an unknown key, such as a code or an e-mail, is refused at the relay as well as by the database helper). Pure: no network.
 */
import { describe, expect, it } from "vitest";
import { AccessCodeBody, AccessCodeRevokedRelay, AdminTradersRelay, CreateTraderBody, ReasonBody, TraderActivityRelay, TraderCreatedRelay, TraderProfileBody } from "./schemas.traders";
import { activityText } from "@/components/admin/TraderManagementScreen";

const ID = "00000000-0000-4000-8000-000000000001";
describe("D51 relay schemas", () => {
  it("the creation body is strict: name, e-mail, initial status and an optional policy; never a password, a role or an actor", () => {
    expect(CreateTraderBody.safeParse({ email: "a@example.test", displayName: "Ravi", active: true }).success).toBe(true);
    for (const extra of [{ password: "chosen by the admin" }, { role: "ADMIN" }, { userId: ID }, { accessCode: "AAAA" }]) expect(CreateTraderBody.safeParse({ email: "a@example.test", displayName: "Ravi", active: true, ...extra }).success, JSON.stringify(extra)).toBe(false);
    expect(CreateTraderBody.safeParse({ email: "not-an-address", displayName: "Ravi", active: true }).success).toBe(false);
    expect(CreateTraderBody.safeParse({ email: "a@example.test", displayName: "", active: true }).success).toBe(false);
    expect(CreateTraderBody.safeParse({ email: "a@example.test", displayName: "Ravi", active: true, policy: { signalsEnabled: true, sources: null, underlyings: null, maxRiskPct: "abc", maxDailyLoss: null, maxLots: null, paperAllowed: true, note: "why" } }).success).toBe(false);
    expect(ReasonBody.safeParse({ reason: "x" }).success).toBe(false); expect(ReasonBody.safeParse({ reason: "lost phone", extra: 1 }).success).toBe(false);
    expect(TraderProfileBody.safeParse({ displayName: "Ravi", email: "b@example.test" }).success, "the e-mail is not editable").toBe(false);
  });
  it("D52: the creation answer carries the Trader ID, the Admin ID and the new Access Code once (a well-formed code only); a list never relays one", () => {
    const r = TraderCreatedRelay.parse({ id: ID, traderId: "TRD-ABCD-EFGH", adminId: "ADM-ABCD-EFGH", isActive: true, policyVersion: null, delivery: { channel: "LOCAL_OUTBOX", sent: true }, note: "ok", accessCode: "ABCD-EFGH-JKMN-PQRS-TVWX-YZ23", expiresAt: null });
    expect(r.accessCode).toBe("ABCD-EFGH-JKMN-PQRS-TVWX-YZ23");
    expect(TraderCreatedRelay.safeParse({ id: ID, traderId: "TRD-ABCD-EFGH", adminId: "ADM-ABCD-EFGH", isActive: true, policyVersion: null, delivery: null, note: "", accessCode: "<script>" }).success, "only a well-formed code").toBe(false);
    const list = AdminTradersRelay.parse({ traders: [{ id: ID, email: "a@example.test", displayName: "A", isActive: true, createdAt: "2026-11-25T00:00:00.000Z", policy: null, accessCodeState: "EXPIRED", accessCodeExpiresAt: "2026-11-24T00:00:00.000Z", accessCode: "ABCD-EFGH-JKMN-PQRS-TVWX-YZ23" }], total: 1 });
    expect(JSON.stringify(list)).not.toContain("ABCD-EFGH"); expect(list.traders[0]?.accessCodeState).toBe("EXPIRED");
    expect(AccessCodeBody.safeParse({ validDays: 7 }).success).toBe(true); expect(AccessCodeBody.safeParse({ validDays: 0 }).success).toBe(false); expect(AccessCodeBody.safeParse({ validDays: 7, code: "x" }).success).toBe(false); expect(TraderCreatedRelay.safeParse({ id: ID, traderId: "nope", adminId: "ADM-ABCD-EFGH", isActive: true, policyVersion: null, delivery: null, note: "" }).success).toBe(false);
    expect(AccessCodeRevokedRelay.safeParse({ id: ID, status: "REVOKED", sessionsRevoked: 2, note: "ok" }).success).toBe(true);
  });
  it("an activity row carries whitelisted facts only (none at all is fine); an unknown key is refused", () => {
    const ok = TraderActivityRelay.safeParse({ traderId: ID, events: [{ at: "2026-11-24T10:00:00.000Z", type: "trader.created_by_admin", actor: "YOU", facts: {} }, { at: "2026-11-24T10:01:00.000Z", type: "trader.access_code_revoked", actor: "YOU", facts: { reason: "lost phone", sessionsRevoked: 1 } }] });
    expect(ok.success).toBe(true);
    for (const facts of [{ accessCode: "AAAA" }, { email: "a@example.test" }, { actorId: ID }]) expect(TraderActivityRelay.safeParse({ traderId: ID, events: [{ at: "2026-11-24T10:00:00.000Z", type: "trader.policy_set", actor: "YOU", facts }] }).success, JSON.stringify(facts)).toBe(false);
    expect(TraderActivityRelay.safeParse({ traderId: ID, events: [{ at: "2026-11-24T10:00:00.000Z", type: "trader.policy_set", actor: ID, facts: {} }] }).success, "who acted is a kind, never an id").toBe(false);
  });
});
describe("D51 activity in words", () => {
  const ev = (type: string, facts: Record<string, string | number | boolean> = {}) => ({ at: "2026-11-24T10:00:00.000Z", type, actor: "YOU" as const, facts });
  it("names each event plainly and never invents a fact", () => {
    expect(activityText(ev("trader.created_by_admin")).title).toBe("Account created directly");
    expect(activityText(ev("trader.access_code_rotated", { firstIssue: false, sessionsRevoked: 2 })).title).toBe("New Access Code issued; the previous code stopped working and 2 sessions ended");
    expect(activityText(ev("trader.access_code_rotated", { firstIssue: true })).title).toBe("Access Code issued");
    expect(activityText(ev("trader.access_code_revoked", { reason: "lost phone" }))).toEqual({ title: "Access Code revoked: lost phone", tone: "alert" });
    expect(activityText(ev("auth.active_changed", { isActive: false })).title).toBe("Suspended"); expect(activityText(ev("auth.active_changed", { isActive: true })).title).toBe("Reactivated");
    expect(activityText(ev("trader.policy_set", { version: 3 })).title).toBe("Permissions and limits set (version 3)");
    expect(activityText(ev("something.new_kind")).title).toBe("something.new kind");
  });
});
