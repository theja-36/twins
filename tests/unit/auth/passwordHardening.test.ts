/**
 * R1-B password hashing hardening (audit SEC-02). Offline, in-memory store. Covers: the approved work factor, legacy-hash compatibility and upgrade on login, compare-and-swap rehash (a concurrent
 * password change is never overwritten), invalid / oversized stored hashes (false, never a throw), the hashing concurrency bound (memory-exhaustion defence), and that a busy hasher is not a failed login.
 */
import { scryptSync, randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { AuthService, DEFAULT_SCRYPT, HashingBusyError, configurePasswordHashing, hashPassword, memoryAuthStore, needsRehash, passwordHashingStats, verifyPassword, type AuthEvent } from "@twins/auth";

const PW = "correct horse battery staple", PW2 = "an entirely different passphrase";
const LEGACY = { N: 2 ** 10, r: 8, p: 1 }, CURRENT = { N: 2 ** 11, r: 8, p: 1 }; // small factors keep the suite fast; the DEFAULT is asserted separately
const code = (p: Promise<unknown>) => p.then(() => "OK", (e: { code?: string }) => e.code ?? "THROWN");
function setup() {
  const store = memoryAuthStore(), events: AuthEvent[] = [];
  const svc = new AuthService({ store, audit: async (e) => { events.push(e); }, config: { scrypt: CURRENT } });
  return { store, svc, events };
}
/** D47: only administrators have e-mail and password sign-in, so these mechanics run on an administrator account (created as the platform owner's door would). */
async function pwAdmin(s: ReturnType<typeof setup>, email: string) {
  const u = await s.store.createUser({ email, passwordHash: await hashPassword(PW, CURRENT), displayName: null, role: "ADMIN", actorId: "00000000-0000-4000-8000-0000000000aa" as never });
  if (!u) throw new Error("pwAdmin: exists"); return u;
}
/** A user whose stored hash was made with the older, weaker parameters. */
async function legacyUser(s: ReturnType<typeof setup>, email = "legacy@example.com") {
  const u = await pwAdmin(s, email); const old = await hashPassword(PW, LEGACY);
  await s.store.setPasswordHash(u.id as never, old); return { id: u.id as string, old };
}
afterEach(() => configurePasswordHashing({ maxConcurrent: 2, maxQueued: 64, maxWaitMs: 10_000 }));

describe("work factor", () => {
  it("the default is the approved scrypt configuration (N = 2^17, r = 8, p = 1) and a new hash records it with a fresh 16-byte random salt", async () => {
    expect(DEFAULT_SCRYPT).toEqual({ N: 2 ** 17, r: 8, p: 1 });
    const a = await hashPassword(PW), b = await hashPassword(PW);
    expect(a.startsWith("scrypt$131072$8$1$")).toBe(true); expect(a).not.toBe(b);
    const salt = Buffer.from(a.split("$")[4] as string, "base64"); expect(salt.length).toBe(16); expect(Buffer.from(b.split("$")[4] as string, "base64").equals(salt)).toBe(false);
    expect(await verifyPassword(PW, a)).toBe(true); expect(await verifyPassword(PW2, a)).toBe(false);
  }, 20_000);
  it("a hash made by the previous configuration (N = 2^15) still verifies and is flagged for upgrade; the current one is not", async () => {
    const salt = randomBytes(16), key = scryptSync(PW.normalize("NFKC"), salt, 64, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    const stored = `scrypt$32768$8$1$${salt.toString("base64")}$${key.toString("base64")}`; // built independently of the module under test
    expect(await verifyPassword(PW, stored)).toBe(true); expect(await verifyPassword(PW2, stored)).toBe(false);
    expect(needsRehash(stored)).toBe(true); expect(needsRehash(await hashPassword(PW))).toBe(false);
  }, 20_000);
});

describe("invalid stored hashes verify as false and never throw", () => {
  const salt = randomBytes(16).toString("base64"), key = randomBytes(64).toString("base64");
  it.each([
    ["parameters beyond the memory bound (N = 2^20)", `scrypt$1048576$8$1$${salt}$${key}`],
    ["a huge block size", `scrypt$16384$4096$1$${salt}$${key}`],
    ["a huge parallelisation", `scrypt$16384$8$100000$${salt}$${key}`],
    ["N not a power of two", `scrypt$1000$8$1$${salt}$${key}`], ["negative N", `scrypt$-16384$8$1$${salt}$${key}`], ["float N", `scrypt$16384.5$8$1$${salt}$${key}`], ["exponent N", `scrypt$1e5$8$1$${salt}$${key}`],
    ["wrong key length", `scrypt$16384$8$1$${salt}$${randomBytes(32).toString("base64")}`], ["short salt", `scrypt$16384$8$1$${randomBytes(4).toString("base64")}$${key}`],
    ["extra field", `scrypt$16384$8$1$${salt}$${key}$x`], ["another algorithm", `argon2id$v=19$m=65536$${salt}$${key}`], ["empty", ""], ["plaintext", PW], ["null bytes", `scrypt$16384$8$1$\u0000$\u0000`],
  ])("%s", async (_n, stored) => { await expect(verifyPassword(PW, stored)).resolves.toBe(false); expect(needsRehash(stored)).toBe(true); }, 20_000);
});

describe("upgrade on login", () => {
  it("a legacy hash is replaced by a current one after a SUCCESSFUL login only; the password, the session and later logins keep working", async () => {
    const s = setup(), u = await legacyUser(s);
    expect(await code(s.svc.login({ email: "legacy@example.com", password: PW2 }))).toBe("UNAUTHENTICATED");
    expect(s.store.users.get(u.id as string)?.passwordHash).toBe(u.old); // a failed login upgrades nothing
    const r = await s.svc.login({ email: "legacy@example.com", password: PW });
    const now = s.store.users.get(u.id as string)?.passwordHash as string;
    expect(now).not.toBe(u.old); expect(now.startsWith(`scrypt$${CURRENT.N}$`)).toBe(true); expect(needsRehash(now, CURRENT)).toBe(false);
    expect((await s.svc.authenticate(r.token)).user.id).toBe(u.id);
    expect(await code(s.svc.login({ email: "legacy@example.com", password: PW }))).toBe("OK"); expect(await code(s.svc.login({ email: "legacy@example.com", password: PW2 }))).toBe("UNAUTHENTICATED");
    expect(s.events.filter((e) => e.type === "auth.password_rehashed")).toHaveLength(1); expect(JSON.stringify(s.events)).not.toContain(PW);
  });
  it("concurrent logins of one legacy user all succeed and leave ONE valid current hash", async () => {
    const s = setup(), u = await legacyUser(s);
    const rs = await Promise.all(Array.from({ length: 6 }, () => code(s.svc.login({ email: "legacy@example.com", password: PW })))); expect(rs).toEqual(Array(6).fill("OK"));
    const now = s.store.users.get(u.id as string)?.passwordHash as string; expect(await verifyPassword(PW, now)).toBe(true); expect(needsRehash(now, CURRENT)).toBe(false);
    expect(s.events.filter((e) => e.type === "auth.password_rehashed")).toHaveLength(1); // the compare-and-swap lets exactly one writer win
  });
  it("a password changed while a login's rehash is in flight is NEVER overwritten by the old password", async () => {
    const s = setup(), u = await legacyUser(s);
    const seed = await s.svc.login({ email: "legacy@example.com", password: PW }); await s.store.setPasswordHash(u.id as never, u.old); // a session to change the password with; back to the legacy hash
    const a = await s.svc.authenticate(seed.token), clear = s.store.clearLoginFailures.bind(s.store); let once = false;
    // the login has verified the OLD password and is about to rehash it: at exactly that point the user changes the password on another device
    s.store.clearLoginFailures = async (k) => { await clear(k); if (!once) { once = true; await s.svc.changePassword(a, { currentPassword: PW, newPassword: PW2 }); } };
    expect(await code(s.svc.login({ email: "legacy@example.com", password: PW }))).toBe("OK");
    const now = s.store.users.get(u.id as string)?.passwordHash as string;
    expect(await verifyPassword(PW2, now)).toBe(true); expect(await verifyPassword(PW, now)).toBe(false); // the change stands
    expect(await code(s.svc.login({ email: "legacy@example.com", password: PW2 }))).toBe("OK"); expect(await code(s.svc.login({ email: "legacy@example.com", password: PW }))).toBe("UNAUTHENTICATED");
  });
  it("a rehash that cannot be done (store failure) does not fail the login and does not lock the account", async () => {
    const s = setup(); await legacyUser(s); s.store.replacePasswordHash = async () => { throw new Error("database unavailable"); };
    expect(await code(s.svc.login({ email: "legacy@example.com", password: PW }))).toBe("OK"); expect(await code(s.svc.login({ email: "legacy@example.com", password: PW }))).toBe("OK");
  });
});

describe("change password and sessions are unchanged", () => {
  it("changing the password stores a current hash, signs out every other session and keeps this one", async () => {
    const s = setup(); await pwAdmin(s, "a@example.com");
    const one = await s.svc.login({ email: "a@example.com", password: PW }), two = await s.svc.login({ email: "a@example.com", password: PW });
    await s.svc.changePassword(await s.svc.authenticate(one.token), { currentPassword: PW, newPassword: PW2 });
    expect(await code(s.svc.authenticate(one.token))).toBe("OK"); expect(await code(s.svc.authenticate(two.token))).toBe("UNAUTHENTICATED");
    expect(await code(s.svc.login({ email: "a@example.com", password: PW }))).toBe("UNAUTHENTICATED"); expect(await code(s.svc.login({ email: "a@example.com", password: PW2 }))).toBe("OK");
    expect(await code(s.svc.changePassword(await s.svc.authenticate(one.token), { currentPassword: "wrong wrong wrong", newPassword: PW }))).toBe("UNAUTHENTICATED");
  });
});

describe("hashing is bounded (defence against memory exhaustion)", () => {
  it("never runs more than the configured number of derivations at once; the rest wait their turn", async () => {
    configurePasswordHashing({ maxConcurrent: 2, maxQueued: 64, maxWaitMs: 10_000 });
    const before = passwordHashingStats().peakActive; let peak = 0;
    const watch = setInterval(() => { peak = Math.max(peak, passwordHashingStats().active); }, 1);
    await Promise.all(Array.from({ length: 12 }, () => hashPassword(PW, { N: 2 ** 14, r: 8, p: 1 }))); clearInterval(watch);
    expect(Math.max(peak, passwordHashingStats().peakActive)).toBeLessThanOrEqual(2); expect(passwordHashingStats().peakActive).toBeGreaterThanOrEqual(Math.min(2, before || 2)); expect(passwordHashingStats()).toMatchObject({ active: 0, queued: 0 });
  }, 20_000);
  it("a full queue is refused at once with HashingBusyError; a busy hasher is 503 for login, is NOT counted as a failed attempt, and recovers", async () => {
    const s = setup(); await pwAdmin(s, "a@example.com");
    configurePasswordHashing({ maxConcurrent: 1, maxQueued: 0, maxWaitMs: 10_000 });
    const slow = hashPassword(PW, { N: 2 ** 15, r: 8, p: 1 }); // occupies the only slot
    await expect(hashPassword(PW, LEGACY)).rejects.toBeInstanceOf(HashingBusyError);
    expect(await code(s.svc.login({ email: "a@example.com", password: PW }))).toBe("DEPENDENCY_UNAVAILABLE");
    await slow; expect(await s.store.countLoginFailures((await import("@twins/auth")).failureKey("a@example.com"), new Date(0))).toBe(0);
    expect(await code(s.svc.login({ email: "a@example.com", password: PW }))).toBe("OK");
  }, 20_000);
  it("a waiter that exceeds the wait bound is released with HashingBusyError (no unbounded queueing)", async () => {
    configurePasswordHashing({ maxConcurrent: 1, maxQueued: 5, maxWaitMs: 5 });
    const slow = hashPassword(PW, { N: 2 ** 16, r: 8, p: 1 }); await expect(hashPassword(PW, LEGACY)).rejects.toBeInstanceOf(HashingBusyError); await slow;
    expect(passwordHashingStats()).toMatchObject({ active: 0, queued: 0 });
  }, 20_000);
});
