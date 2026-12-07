/**
 * D34-D38 and D41-D46 in the auth service, with the memory store (which mirrors the SQL doors; the doors themselves are proven against PostgreSQL under the real roles in
 * tests/integration/auth/onboarding.test.ts and tests/integration/auth/accountRequests.test.ts): the one-time setup, trader account REQUESTS (Admin ID, name, e-mail; nothing active and no
 * credentials until the administrator approves), administrator requests (name, e-mail, password of 12+, e-mail code, owner approval or the owner's pre-authorization), trader sign-in with
 * Admin ID + Trader ID + Access Code, recovery, session revocation, tokens.
 */
import { describe, expect, it } from "vitest";
import { AuthService, MIN_PASSWORD_LENGTH, hashAccessCode, hashInvitationCode, hashSetupCode, maskEmail, memoryAuthStore, newAccessCode, newEmailCode, newInvitationCode, newResetToken, newSetupCode, normaliseAccessCode, normaliseAdminId, normaliseOneTimeCode, normaliseTraderId, passwordProblems, type AuthNotifier } from "@twins/auth";
import type { UserId } from "@twins/types";

const FAST = { N: 2 ** 10, r: 8, p: 1 }, PW = "correct horse battery staple";
function setup(withMail = true) {
  const store = memoryAuthStore(), mail: Array<{ kind: string; to: string; secret: string }> = [];
  const notifier: AuthNotifier = {
    async registrationCode(to, code) { mail.push({ kind: "code", to, secret: code }); }, async passwordReset(to, token) { mail.push({ kind: "reset", to, secret: token }); }, async passwordChanged(to) { mail.push({ kind: "changed", to, secret: "" }); },
    async duplicateRequest(to) { mail.push({ kind: "duplicate", to, secret: "" }); }, async adminAccountActive(to, c) { mail.push({ kind: "admin-active", to, secret: c.adminId }); },
  };
  const svc = new AuthService({ store, audit: async () => undefined, config: { scrypt: FAST }, ...(withMail ? { notifier } : {}) });
  const lastCode = (to: string) => mail.filter((m) => m.kind === "code" && m.to === to).at(-1)!.secret;
  /** The platform owner through the one-time setup; returns their id, Admin ID and an authenticated session. */
  const owner = async (email = "owner@example.com") => {
    const c = newSetupCode(); store.setup.codeHash = hashSetupCode(normaliseOneTimeCode(c)!); store.setup.codeExpiresAt = new Date(Date.now() + 600_000);
    await svc.completeSetup({ setupCode: c, email, password: PW });
    const a = await svc.authenticate((await svc.login({ email, password: PW })).token);
    return { id: a.user.id, adminId: store.adminCodes.get(a.user.id)!, a };
  };
  /** A trader request through the service, then the approval door with a fresh Access Code (as the API's traderOps does). */
  const approvedTrader = async (adminUserId: UserId, adminId: string, email: string) => {
    await svc.requestTraderAccount({ adminId, displayName: "T " + email, email });
    const req = [...store.requests.values()].find((r) => r.email === email && r.status === "PENDING_APPROVAL")!;
    const accessCode = newAccessCode(), r = store.approveTraderRequest(req.id, adminUserId, hashAccessCode(normaliseAccessCode(accessCode)!))!;
    return { ...r, accessCode, requestId: req.id };
  };
  return { store, svc, mail, lastCode, owner, approvedTrader };
}
const code = async (p: Promise<unknown>): Promise<string> => { try { await p; return "ok"; } catch (e) { return (e as { code?: string }).code ?? "error"; } };

describe("tokens and codes", () => {
  it("setup codes are 80-bit and Access Codes 120-bit Crockford base32, read forgivingly, and hashed in separate domains", () => {
    const c = newInvitationCode(); expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
    expect(normaliseOneTimeCode(c.toLowerCase().replace(/-/g, " "))).toBe(c.replace(/-/g, ""));
    expect(normaliseOneTimeCode("OOOO-IIII-LLLL-0000")).toBe("0000111111110000"); expect(normaliseOneTimeCode("short")).toBeNull(); expect(normaliseOneTimeCode("UUUU-UUUU-UUUU-UUUU")).toBeNull();
    const n = normaliseOneTimeCode(c)!; expect(hashInvitationCode(n)).not.toBe(hashSetupCode(n)); expect(hashInvitationCode(n)).toMatch(/^[0-9a-f]{64}$/);
    expect(new Set(Array.from({ length: 200 }, () => newSetupCode())).size).toBe(200);
    const ac = newAccessCode(); expect(ac).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){5}$/); // 24 symbols x 5 bits = 120 bits
    expect(normaliseAccessCode(ac.toLowerCase().replace(/-/g, " "))).toBe(ac.replace(/-/g, "")); expect(normaliseAccessCode(c)).toBeNull(); // a 16-symbol code is never an Access Code
    const an = normaliseAccessCode(ac)!; expect(hashAccessCode(an)).toMatch(/^[0-9a-f]{64}$/); expect(hashAccessCode(an)).not.toBe(hashInvitationCode(an));
    expect(new Set(Array.from({ length: 500 }, () => newAccessCode())).size).toBe(500);
    expect(normaliseTraderId("trd-4k7q-9zxm")).toBe("TRD-4K7Q-9ZXM"); expect(normaliseTraderId("4K7Q9ZXM")).toBe("TRD-4K7Q-9ZXM"); expect(normaliseTraderId("TRD-12")).toBeNull();
    expect(normaliseAdminId("adm-4k7q-9zxm")).toBe("ADM-4K7Q-9ZXM"); expect(normaliseAdminId("TRD-4K7Q-9ZXM")).toBeNull(); expect(normaliseAdminId("ADM-12")).toBeNull();
    expect(newEmailCode()).toMatch(/^[0-9]{6}$/); expect(newResetToken()).toMatch(/^twr_[A-Za-z0-9_-]{43}$/); expect(maskEmail("jane.doe@example.com")).toBe("j******@example.com");
  });
  it("the password policy (D46): at least 12 characters, no composition rules, common and predictable passwords and the e-mail name refused", () => {
    expect(MIN_PASSWORD_LENGTH).toBe(12);
    expect(passwordProblems("eleven char", "a@example.com")).toContain("at least 12 characters");
    expect(passwordProblems("twelve chars", "a@example.com")).toEqual([]);
    expect(passwordProblems(PW, "a@example.com")).toEqual([]); // four plain words, no digit or symbol: fine
    for (const p of ["passwordpassword", "123456789012345", "qwertyuiop-asdfgh", "my twins account 2031"]) expect(passwordProblems(p, "a@example.com")).toContain("not a commonly used or predictable password");
    expect(passwordProblems("janedoe-is-my-name-1", "janedoe@example.com")).toContain("must not contain your email name");
  });
});

describe("the one-time setup", () => {
  it("needs the operator's code (five tries a code), creates the SUPER_ADMIN with an Admin ID, then never reopens", async () => {
    const { store, svc } = setup();
    expect((await svc.capabilities()).setupOpen).toBe(true);
    expect(await code(svc.completeSetup({ setupCode: newSetupCode(), email: "owner@example.com", password: PW }))).toBe("NOT_FOUND"); // no code issued
    const c = newSetupCode(); store.setup.codeHash = hashSetupCode(normaliseOneTimeCode(c)!); store.setup.codeExpiresAt = new Date(Date.now() + 600_000);
    expect(await code(svc.completeSetup({ setupCode: c, email: "owner@example.com", password: "short" }))).toBe("VALIDATION");
    expect(await svc.completeSetup({ setupCode: c, email: "Owner@Example.com", password: PW })).toEqual({ email: "owner@example.com" });
    const s = await svc.login({ email: "owner@example.com", password: PW }), a = await svc.authenticate(s.token);
    expect(a.principal).toMatchObject({ roles: ["ADMIN", "SUPER_ADMIN"] });
    expect(await svc.accountProfile(a)).toMatchObject({ adminId: expect.stringMatching(/^ADM-/), traderId: null, superAdmin: true, signIn: "EMAIL" });
    expect((await svc.capabilities()).setupOpen).toBe(false);
    expect(await code(svc.completeSetup({ setupCode: c, email: "late@example.com", password: PW }))).toBe("NOT_FOUND");
    expect(await code(svc.bootstrapAdmin({ email: "boot@example.com", password: PW }))).toBe("CONFLICT");
  });
  it("five wrong codes spend the code", async () => {
    const { store, svc } = setup(), c = newSetupCode(); store.setup.codeHash = hashSetupCode(normaliseOneTimeCode(c)!); store.setup.codeExpiresAt = new Date(Date.now() + 600_000);
    for (let i = 0; i < 5; i++) expect(await code(svc.completeSetup({ setupCode: newSetupCode(), email: "o@example.com", password: PW }))).toBe("NOT_FOUND");
    expect(await code(svc.completeSetup({ setupCode: c, email: "o@example.com", password: PW }))).toBe("NOT_FOUND");
  });
});

describe("trader account requests (D44)", () => {
  it("a valid Admin ID creates a PENDING_APPROVAL request for that administrator: no account, no Trader ID, no Access Code, nothing to sign in with", async () => {
    const { svc, store, owner } = setup(), o = await owner();
    expect(await svc.requestTraderAccount({ adminId: o.adminId.toLowerCase(), displayName: "New Trader", email: "New.Trader@example.com" })).toEqual({ status: "PENDING_APPROVAL" });
    const r = [...store.requests.values()]; expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ kind: "TRADER", status: "PENDING_APPROVAL", email: "new.trader@example.com", displayName: "New Trader", adminUserId: o.id, userId: null });
    expect([...store.users.values()].some((u) => u.email === "new.trader@example.com")).toBe(false);
    expect([...store.traderCodes.values()]).toHaveLength(0); expect(store.accessHashes.size).toBe(0);
    expect(await code(svc.login({ email: "new.trader@example.com", password: PW }))).toBe("UNAUTHENTICATED");
  });
  it("an unknown, malformed or suspended Admin ID is refused plainly and stores nothing", async () => {
    const { svc, store, owner } = setup(), o = await owner();
    const second = await svc.adminCreateUser(o.a.principal, { email: "second@example.com", password: PW, role: "ADMIN" }), secondId = store.adminCodes.get(second.id)!;
    for (const adminId of ["ADM-0000-0000", "TRD-4K7Q-9ZXM", "nonsense", ""]) expect(await code(svc.requestTraderAccount({ adminId, displayName: "X", email: "x@example.com" }))).toBe("NOT_FOUND");
    await svc.setActive(o.a.principal, second.id, false);
    expect(await code(svc.requestTraderAccount({ adminId: secondId, displayName: "X", email: "x@example.com" }))).toBe("NOT_FOUND");
    expect(store.requests.size).toBe(0);
    expect(await code(svc.requestTraderAccount({ adminId: o.adminId, displayName: "", email: "x@example.com" }))).toBe("VALIDATION");
    expect(await code(svc.requestTraderAccount({ adminId: o.adminId, displayName: "X", email: "not-an-email" }))).toBe("VALIDATION");
  });
  it("a duplicate e-mail (an account or an open request) gets the same answer, creates nothing, and the address owner is told", async () => {
    const { svc, store, mail, owner } = setup(), o = await owner();
    await svc.requestTraderAccount({ adminId: o.adminId, displayName: "A", email: "dup@example.com" });
    expect(await svc.requestTraderAccount({ adminId: o.adminId, displayName: "B", email: "dup@example.com" })).toEqual({ status: "PENDING_APPROVAL" });
    expect(await svc.requestTraderAccount({ adminId: o.adminId, displayName: "C", email: "owner@example.com" })).toEqual({ status: "PENDING_APPROVAL" });
    await new Promise((r) => setTimeout(r, 10));
    expect(store.requests.size).toBe(1); expect(mail.filter((m) => m.kind === "duplicate").map((m) => m.to)).toEqual(["dup@example.com", "owner@example.com"]);
  });
  it("only the addressed administrator can approve; approval issues a unique Trader ID and Access Code once; a second approval does nothing", async () => {
    const { svc, store, owner, approvedTrader } = setup(), o = await owner();
    const other = await svc.adminCreateUser(o.a.principal, { email: "other.admin@example.com", password: PW, role: "ADMIN" });
    await svc.requestTraderAccount({ adminId: o.adminId, displayName: "Mine", email: "mine@example.com" });
    const req = [...store.requests.values()][0]!;
    expect(store.approveTraderRequest(req.id, other.id, hashAccessCode(normaliseAccessCode(newAccessCode())!))).toBeNull(); // another administrator: refused
    const ac = newAccessCode(), first = store.approveTraderRequest(req.id, o.id, hashAccessCode(normaliseAccessCode(ac)!));
    expect(first).not.toBeNull(); expect(store.approveTraderRequest(req.id, o.id, hashAccessCode(normaliseAccessCode(newAccessCode())!))).toBeNull(); // decided once
    expect([...store.users.values()].filter((u) => u.email === "mine@example.com")).toHaveLength(1);
    const t2 = await approvedTrader(o.id, o.adminId, "second.trader@example.com");
    expect(t2.traderCode).not.toBe(first!.traderCode); expect(new Set(store.traderCodes.values()).size).toBe(store.traderCodes.size);
  });
});

describe("trader sign-in with Admin ID, Trader ID and Access Code (D43)", () => {
  it("all three, for an active trader of THAT administrator, sign in; any wrong or missing value is the same refusal", async () => {
    const { svc, owner, approvedTrader } = setup(), o = await owner(), t = await approvedTrader(o.id, o.adminId, "trader@example.com");
    const ok = { adminId: o.adminId, traderId: t.traderCode, accessCode: t.accessCode };
    const s = await svc.traderLogin({ ...ok, accessCode: t.accessCode.toLowerCase().replace(/-/g, " ") }), a = await svc.authenticate(s.token);
    expect(a.principal).toMatchObject({ roles: ["TRADER"] }); expect(a.user.email).toBe("trader@example.com");
    expect(await svc.accountProfile(a)).toEqual({ traderId: t.traderCode, adminId: null, traderAdminId: o.adminId, emailVerified: true, superAdmin: false, signIn: "ACCESS_CODE" });
    const msgs = new Set<string>();
    for (const bad of [{ ...ok, adminId: "ADM-0000-0000" }, { ...ok, traderId: "TRD-0000-0000" }, { ...ok, accessCode: newAccessCode() }, { ...ok, adminId: "" }, { ...ok, accessCode: "" }]) {
      try { await svc.traderLogin(bad); msgs.add("signed in"); } catch (e) { msgs.add(`${(e as { code?: string }).code}:${(e as Error).message}`); }
    }
    expect([...msgs]).toEqual(["UNAUTHENTICATED:invalid credentials"]);
    expect(await code(svc.login({ email: "trader@example.com", password: PW }))).toBe("UNAUTHENTICATED"); // no password path for an Access Code account
  });
  it("another administrator's Admin ID with a valid Trader ID and Access Code fails", async () => {
    const { svc, owner, approvedTrader } = setup(), o = await owner();
    const other = await svc.adminCreateUser(o.a.principal, { email: "other.admin@example.com", password: PW, role: "ADMIN" });
    const otherA = await svc.authenticate((await svc.login({ email: "other.admin@example.com", password: PW })).token), otherId = (await svc.accountProfile(otherA)).adminId!;
    const t = await approvedTrader(o.id, o.adminId, "trader@example.com");
    expect(await code(svc.traderLogin({ adminId: otherId, traderId: t.traderCode, accessCode: t.accessCode }))).toBe("UNAUTHENTICATED");
    void other;
  });
  it("five failures lock the Trader ID (even the right code is refused), a suspended trader cannot sign in, and a pending request has nothing to sign in with", async () => {
    const { svc, store, owner, approvedTrader } = setup(), o = await owner(), t = await approvedTrader(o.id, o.adminId, "lock@example.com");
    for (let i = 0; i < 5; i++) expect(await code(svc.traderLogin({ adminId: o.adminId, traderId: t.traderCode, accessCode: newAccessCode() }))).toBe("UNAUTHENTICATED");
    expect(await code(svc.traderLogin({ adminId: o.adminId, traderId: t.traderCode, accessCode: t.accessCode }))).toBe("FORBIDDEN");
    const u = await approvedTrader(o.id, o.adminId, "suspended@example.com"); await svc.setActive(o.a.principal, u.userId, false);
    expect(await code(svc.traderLogin({ adminId: o.adminId, traderId: u.traderCode, accessCode: u.accessCode }))).toBe("UNAUTHENTICATED");
    await svc.requestTraderAccount({ adminId: o.adminId, displayName: "P", email: "pending@example.com" });
    expect([...store.requests.values()].find((r) => r.email === "pending@example.com")!.userId).toBeNull();
  });
});

describe("administrator account requests (D45)", () => {
  it("name, e-mail and a 12+ password with matching e-mail code; then PENDING_APPROVAL for the platform owner; never a platform owner", async () => {
    const { svc, store, lastCode, owner } = setup(); await owner();
    expect(await code(svc.requestAdminAccount({ displayName: "Ann", email: "ann@example.com", password: "elevenchars" }))).toBe("VALIDATION");
    const r = await svc.requestAdminAccount({ displayName: "Ann", email: "Ann@Example.com", password: PW });
    expect(r.email).toBe("ann@example.com"); expect(store.requests.get(r.requestId)).toMatchObject({ kind: "ADMIN", status: "PENDING_VERIFICATION" });
    expect(await code(svc.verifyAdminRequest(r.requestId, "12345"))).toBe("VALIDATION");
    expect(await svc.verifyAdminRequest(r.requestId, lastCode("ann@example.com"))).toEqual({ status: "PENDING_APPROVAL", adminId: null });
    expect([...store.users.values()].some((u) => u.email === "ann@example.com")).toBe(false);
    expect(await code(svc.login({ email: "ann@example.com", password: PW }))).toBe("UNAUTHENTICATED");
  });
  it("the owner's pre-authorization of the e-mail activates the account at once, with an Admin ID e-mailed; ten wrong codes end the request", async () => {
    const { svc, store, mail, lastCode, owner } = setup(), o = await owner();
    store.addInvitation({ email: "bob@example.com", createdBy: o.id, expiresAt: new Date(Date.now() + 86_400_000) });
    const r = await svc.requestAdminAccount({ displayName: "Bob", email: "bob@example.com", password: PW });
    const v = await svc.verifyAdminRequest(r.requestId, lastCode("bob@example.com")); expect(v.status).toBe("ACTIVE"); expect(v.adminId).toMatch(/^ADM-/);
    const a = await svc.authenticate((await svc.login({ email: "bob@example.com", password: PW })).token);
    expect(a.principal).toMatchObject({ roles: ["ADMIN"] }); // an administrator, never SUPER_ADMIN
    await new Promise((res) => setTimeout(res, 10)); expect(mail.some((m) => m.kind === "admin-active" && m.to === "bob@example.com" && m.secret === v.adminId)).toBe(true);
    const x = await svc.requestAdminAccount({ displayName: "Cy", email: "cy@example.com", password: PW }), right = lastCode("cy@example.com"), wrong = right === "000000" ? "111111" : "000000";
    for (let i = 0; i < 9; i++) expect(await code(svc.verifyAdminRequest(x.requestId, wrong))).toBe("VALIDATION");
    expect(await code(svc.verifyAdminRequest(x.requestId, wrong))).toBe("FORBIDDEN");
    expect(await code(svc.verifyAdminRequest(x.requestId, right))).toBe("NOT_FOUND");
  });
  it("without e-mail delivery, an administrator request is refused as unavailable (fail closed) and nothing is stored", async () => {
    const { svc, store } = setup(false);
    expect(await code(svc.requestAdminAccount({ displayName: "X", email: "x@example.com", password: PW }))).toBe("DEPENDENCY_UNAVAILABLE");
    expect(store.requests.size).toBe(0); expect(await svc.capabilities()).toEqual({ setupOpen: true, emailDelivery: false, emailOutbox: false });
  });
  it("D48: capabilities say when e-mail only reaches this server's local outbox (never 'sent to you'); an SMTP or unspecified transport is not an outbox", async () => {
    const mk = (transport?: "smtp" | "outbox") => new AuthService({ store: memoryAuthStore(), audit: async () => undefined, config: { scrypt: FAST }, notifier: { ...(transport ? { transport } : {}), async registrationCode() {}, async passwordReset() {}, async passwordChanged() {}, async duplicateRequest() {}, async adminAccountActive() {} } });
    expect((await mk("outbox").capabilities()).emailOutbox).toBe(true);
    expect((await mk("smtp").capabilities()).emailOutbox).toBe(false); expect((await mk().capabilities()).emailOutbox).toBe(false);
  });
  it("D48: an unverified request never locks the address: a new request replaces it (fresh code; the old request and its code stop working); a waiting request or an account is still a duplicate", async () => {
    const { svc, store, mail, lastCode, owner } = setup(); await owner();
    const first = await svc.requestAdminAccount({ displayName: "Dee", email: "dee@example.com", password: PW }), firstCode = lastCode("dee@example.com");
    // the person closes the tab (the request id is gone) and starts again with the same address: a new request and a new code, not the "already has a request" notice
    const second = await svc.requestAdminAccount({ displayName: "Dee", email: "dee@example.com", password: PW + " 2" }), secondCode = lastCode("dee@example.com");
    expect(mail.filter((m) => m.to === "dee@example.com").map((m) => m.kind)).toEqual(["code", "code"]);
    expect(store.requests.get(first.requestId)).toMatchObject({ status: "EXPIRED", passwordHash: null, verifyHash: null }); expect(store.requests.get(second.requestId)).toMatchObject({ status: "PENDING_VERIFICATION" });
    expect(await code(svc.verifyAdminRequest(first.requestId, firstCode)), "the replaced request is closed").toBe("NOT_FOUND");
    expect(await code(svc.resendAdminCode(first.requestId)), "and cannot be revived").toBe("NOT_FOUND");
    if (firstCode !== secondCode) expect(await code(svc.verifyAdminRequest(second.requestId, firstCode)), "the old code never confirms the new request").toBe("VALIDATION");
    expect(await svc.verifyAdminRequest(second.requestId, secondCode)).toEqual({ status: "PENDING_APPROVAL", adminId: null });
    // now waiting for the owner: a further request is a duplicate (answered like a new one; the address owner is told), and nothing replaces the waiting request
    const third = await svc.requestAdminAccount({ displayName: "Dee", email: "dee@example.com", password: PW }); await new Promise((r) => setTimeout(r, 10));
    expect(store.requests.has(third.requestId)).toBe(false); expect(mail.filter((m) => m.to === "dee@example.com").at(-1)?.kind).toBe("duplicate");
    expect(store.requests.get(second.requestId)?.status).toBe("PENDING_APPROVAL"); expect(await code(svc.login({ email: "dee@example.com", password: PW + " 2" })), "still nothing to sign in with").toBe("UNAUTHENTICATED");
  });
  it("D48: a trader request is blocked by an unverified administrator request only while its code works; an expired code is refused and a new code (resend) works", async () => {
    const { svc, store, lastCode, owner } = setup(), o = await owner();
    const r = await svc.requestAdminAccount({ displayName: "Eve", email: "eve@example.com", password: PW }), first = lastCode("eve@example.com");
    await svc.requestTraderAccount({ adminId: o.adminId, displayName: "Eve", email: "eve@example.com" });
    expect([...store.requests.values()].filter((x) => x.email === "eve@example.com").map((x) => x.status), "a live code still holds the address").toEqual(["PENDING_VERIFICATION"]);
    store.requests.get(r.requestId)!.verifyExpiresAt = new Date(Date.now() - 1000); store.requests.get(r.requestId)!.lastSentAt = new Date(Date.now() - 120_000);
    expect(await code(svc.verifyAdminRequest(r.requestId, first)), "an expired code is refused").toBe("NOT_FOUND");
    await svc.resendAdminCode(r.requestId); const fresh = lastCode("eve@example.com"); expect(fresh).toMatch(/^\d{6}$/);
    store.requests.get(r.requestId)!.verifyExpiresAt = new Date(Date.now() - 1000);
    await svc.requestTraderAccount({ adminId: o.adminId, displayName: "Eve", email: "eve@example.com" });
    expect([...store.requests.values()].filter((x) => x.email === "eve@example.com").map((x) => [x.kind, x.status]), "a dead code holds nothing").toEqual([["ADMIN", "EXPIRED"], ["TRADER", "PENDING_APPROVAL"]]);
  });
});

describe("recovery and sessions", () => {
  it("the same silence for any address; the link resets an ADMINISTRATOR's password once, ends every session, and tells the owner; no trader ever gets a reset link (D47)", async () => {
    const { svc, store, mail, owner, approvedTrader } = setup(), o = await owner();
    await svc.adminCreateUser(o.a.principal, { email: "t@example.com", password: PW, role: "ADMIN" }); // an administrator: the only accounts with a password
    const before = await svc.login({ email: "t@example.com", password: PW });
    await approvedTrader(o.id, o.adminId, "coded@example.com");
    const legacy = await store.createUser({ email: "legacy@example.com", passwordHash: "scrypt$legacy", displayName: null, role: "TRADER", actorId: o.id }); // a trader from before D43, with a stored password hash
    expect(legacy).not.toBeNull(); expect(await code(svc.login({ email: "legacy@example.com", password: PW }))).toBe("UNAUTHENTICATED");
    await svc.requestPasswordReset("nobody@example.com"); await svc.requestPasswordReset("coded@example.com"); await svc.requestPasswordReset("legacy@example.com"); await svc.requestPasswordReset("t@example.com"); await new Promise((r) => setTimeout(r, 10));
    expect(mail.filter((m) => m.kind === "reset").map((m) => m.to)).toEqual(["t@example.com"]);
    const token = mail.find((m) => m.kind === "reset")!.secret;
    expect(await code(svc.resetPassword(token, "short"))).toBe("VALIDATION");
    await svc.resetPassword(token, "a brand new passphrase 2031");
    expect(await code(svc.authenticate(before.token))).toBe("UNAUTHENTICATED");
    expect(await code(svc.resetPassword(token, "another new passphrase 2032"))).toBe("NOT_FOUND");
    await svc.login({ email: "t@example.com", password: "a brand new passphrase 2031" }); await new Promise((r) => setTimeout(r, 10));
    expect(mail.some((m) => m.kind === "changed" && m.to === "t@example.com")).toBe(true);
  });
  it("sign out everywhere else keeps this session; an administrator ends their own trader's sessions, not another administrator's trader, never their own this way", async () => {
    const { svc, owner, approvedTrader } = setup(), o = await owner();
    const t = await approvedTrader(o.id, o.adminId, "s@example.com"), cred = { adminId: o.adminId, traderId: t.traderCode, accessCode: t.accessCode };
    const t1 = await svc.traderLogin(cred), t2 = await svc.traderLogin(cred), a1 = await svc.authenticate(t1.token);
    expect(await svc.revokeOtherSessions(a1)).toBe(1); expect(await code(svc.authenticate(t2.token))).toBe("UNAUTHENTICATED"); expect(await code(svc.authenticate(t1.token))).toBe("ok");
    await svc.adminCreateUser(o.a.principal, { email: "other.admin@example.com", password: PW, role: "ADMIN" });
    const other = await svc.authenticate((await svc.login({ email: "other.admin@example.com", password: PW })).token);
    expect(await code(svc.adminRevokeSessions(other.principal, a1.user.id))).toBe("NOT_FOUND"); expect(await code(svc.authenticate(t1.token))).toBe("ok"); // D42: not their trader
    expect(await svc.adminRevokeSessions(o.a.principal, a1.user.id)).toBe(1); expect(await code(svc.authenticate(t1.token))).toBe("UNAUTHENTICATED");
    expect(await code(svc.adminRevokeSessions(o.a.principal, o.a.user.id))).toBe("FORBIDDEN");
    expect(await code(svc.adminRevokeSessions(a1.principal, o.a.user.id))).toBe("FORBIDDEN"); // a trader can never end another account's sessions
  });
});
