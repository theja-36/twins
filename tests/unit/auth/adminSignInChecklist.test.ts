/**
 * Administrator sign-in checklist (owner directive of 25 Nov 2026, "Remaining tasks", Section 2). The behaviours the owner asked to see proven in one place, against the real AuthService with the
 * memory store (the SQL doors are proven under the real roles in tests/integration/auth/onboarding.test.ts and r2LoginBoundary.test.ts):
 * the correct sign-in, a wrong password, an unknown address, a reset request that answers the same for any address, an EXPIRED reset link, a REUSED reset link, a session that persists
 * between requests, sign-out, and the reset that ends every session. No real account, password or address is used.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthService, hashSetupCode, memoryAuthStore, newSetupCode, normaliseOneTimeCode, RESET_LINK_MINUTES, type AuthNotifier } from "@twins/auth";

const FAST = { N: 2 ** 10, r: 8, p: 1 }, PW = "correct horse battery staple";
const code = async (p: Promise<unknown>): Promise<string> => { try { await p; return "ok"; } catch (e) { return (e as { code?: string }).code ?? "error"; } };
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 15));

function setup() {
  const store = memoryAuthStore(), mail: Array<{ kind: string; to: string; secret: string }> = [], audit: string[] = [];
  const notifier: AuthNotifier = {
    async registrationCode(to, c) { mail.push({ kind: "code", to, secret: c }); }, async passwordReset(to, t) { mail.push({ kind: "reset", to, secret: t }); },
    async passwordChanged(to) { mail.push({ kind: "changed", to, secret: "" }); }, async duplicateRequest(to) { mail.push({ kind: "duplicate", to, secret: "" }); },
    async adminAccountActive(to, c) { mail.push({ kind: "admin-active", to, secret: c.adminId }); },
  };
  const svc = new AuthService({ store, audit: async (e) => { audit.push(e.type); }, config: { scrypt: FAST }, notifier });
  const owner = async (email = "owner@example.test") => {
    const c = newSetupCode(); store.setup.codeHash = hashSetupCode(normaliseOneTimeCode(c)!); store.setup.codeExpiresAt = new Date(Date.now() + 600_000);
    await svc.completeSetup({ setupCode: c, email, password: PW });
    return email;
  };
  return { store, svc, mail, audit, owner };
}

afterEach(() => { vi.useRealTimers(); });

describe("administrator sign-in checklist", () => {
  it("the right e-mail and password sign in; the session persists across requests until sign-out; sign-out ends it", async () => {
    const { svc, owner, audit } = setup(), email = await owner();
    const { token } = await svc.login({ email: email.toUpperCase(), password: PW }); // the address is read case-insensitively
    const first = await svc.authenticate(token), second = await svc.authenticate(token);
    expect(first.user.role).toBe("ADMIN"); expect(second.sessionId).toBe(first.sessionId);
    await svc.logout(token);
    expect(await code(svc.authenticate(token))).toBe("UNAUTHENTICATED");
    expect(audit).toContain("auth.login"); expect(audit).toContain("auth.logout");
  });

  it("a wrong password and an unknown address get the same refusal; both are audited as failures without the typed address", async () => {
    const { svc, owner, audit } = setup(), email = await owner();
    const answers = new Set<string>();
    for (const [e, p] of [[email, "not the password at all"], ["nobody@example.test", PW], [email.replace("example", "exmaple"), PW]] as const) {
      try { await svc.login({ email: e, password: p }); answers.add("signed in"); } catch (err) { answers.add(`${(err as { code?: string }).code}:${(err as Error).message}`); }
    }
    expect([...answers]).toEqual(["UNAUTHENTICATED:invalid credentials"]);
    expect(audit.filter((t) => t === "auth.login_failed")).toHaveLength(3);
  });

  it("a reset request answers the same for any address and sends a link only to an existing administrator", async () => {
    const { svc, owner, mail } = setup(), email = await owner();
    expect(await code(svc.requestPasswordReset("nobody@example.test"))).toBe("ok");
    expect(await code(svc.requestPasswordReset(email))).toBe("ok");
    await settle();
    expect(mail.filter((m) => m.kind === "reset").map((m) => m.to)).toEqual([email]);
  });

  it(`an EXPIRED reset link (older than ${RESET_LINK_MINUTES} minutes) is refused and the password stays as it was`, async () => {
    const { svc, owner, mail } = setup(), email = await owner();
    await svc.requestPasswordReset(email); await settle();
    const token = mail.find((m) => m.kind === "reset")!.secret;
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(Date.now() + (RESET_LINK_MINUTES + 1) * 60_000);
    expect(await code(svc.resetPassword(token, "a brand new passphrase 2031"))).toBe("NOT_FOUND");
    vi.useRealTimers();
    expect(await code(svc.login({ email, password: PW }))).toBe("ok");
    expect(await code(svc.login({ email, password: "a brand new passphrase 2031" }))).toBe("UNAUTHENTICATED");
  });

  it("a REUSED reset link is refused; the first use changes the password, ends every session and sends the 'password changed' notice", async () => {
    const { svc, owner, mail } = setup(), email = await owner();
    const before = await svc.login({ email, password: PW });
    await svc.requestPasswordReset(email); await settle();
    const token = mail.find((m) => m.kind === "reset")!.secret;
    await svc.resetPassword(token, "a brand new passphrase 2031");
    expect(await code(svc.resetPassword(token, "another new passphrase 2032"))).toBe("NOT_FOUND");
    expect(await code(svc.authenticate(before.token))).toBe("UNAUTHENTICATED");
    expect(await code(svc.login({ email, password: PW }))).toBe("UNAUTHENTICATED");
    expect(await code(svc.login({ email, password: "a brand new passphrase 2031" }))).toBe("ok");
    await settle(); expect(mail.some((m) => m.kind === "changed" && m.to === email)).toBe(true);
  });

  it("a garbage, empty or foreign token never authenticates (protected routes answer 401 from this)", async () => {
    const { svc } = setup();
    for (const bad of [undefined, null, "", "Bearer x", "twr_not_a_session"]) expect(await code(svc.authenticate(bad as never))).toBe("UNAUTHENTICATED");
  });
});
