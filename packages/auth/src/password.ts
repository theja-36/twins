import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

/**
 * Password handling (Stage 01; hardened in R1-B). scrypt with a per-password random salt, parameters stored in the hash so they can be raised later; verification is constant-time.
 * A password is never logged, returned or stored in any other form. Unknown, malformed or over-budget stored hashes verify as false (never throw).
 *
 * Work factor (R1-B, audit SEC-02): N = 2^17, r = 8, p = 1, the OWASP Password Storage Cheat Sheet minimum for scrypt. One derivation needs 128 * N * r = 128 MiB and about 0.4 s of one core, so:
 *  - derivations run through a small CONCURRENCY LIMITER (default 2 at once, a bounded queue, a bounded wait). Without it, a burst of logins would allocate 128 MiB per libuv thread and could exhaust the
 *    process's memory: hashing must never be the cheapest way to take the API down. A saturated limiter raises HashingBusyError (callers answer "busy, retry", never "wrong password");
 *  - a stored hash may not ask for more memory than one derivation of the current budget (MAX_DERIVE_BYTES): a tampered or corrupt row cannot make verification allocate gigabytes.
 * Hashes made with weaker parameters keep verifying with THEIR parameters and are upgraded after the next successful login (needsRehash).
 */
export interface ScryptParams { N: number; r: number; p: number }
export const DEFAULT_SCRYPT: ScryptParams = { N: 2 ** 17, r: 8, p: 1 };
const KEYLEN = 64, SALT_BYTES = 16;
/** Memory one derivation may use (128 * N * r). The default configuration needs exactly this. */
export const MAX_DERIVE_BYTES = 128 * 2 ** 17 * 8;
const MAXMEM = MAX_DERIVE_BYTES * 2; // node needs headroom above 128*N*r, and p > 1 adds a little
const withinBudget = (q: ScryptParams): boolean => 128 * q.N * q.r <= MAX_DERIVE_BYTES && q.p <= 16 && q.r <= 64;

export class HashingBusyError extends Error { constructor() { super("password hashing is at capacity"); this.name = "HashingBusyError"; } }
export interface HashingLimits { maxConcurrent: number; maxQueued: number; maxWaitMs: number }
let limits: HashingLimits = { maxConcurrent: 2, maxQueued: 64, maxWaitMs: 10_000 };
let active = 0, peakActive = 0;
const waiters: Array<{ grant: () => void; timer: ReturnType<typeof setTimeout> }> = [];
/** Process-wide bound on concurrent derivations. Size it to the process's memory: each slot can hold 128 MiB. */
export function configurePasswordHashing(l: HashingLimits): void {
  if (!Number.isInteger(l.maxConcurrent) || l.maxConcurrent < 1 || l.maxConcurrent > 16 || !Number.isInteger(l.maxQueued) || l.maxQueued < 0 || l.maxQueued > 10_000 || !Number.isFinite(l.maxWaitMs) || l.maxWaitMs < 1 || l.maxWaitMs > 60_000) throw new RangeError("invalid password hashing limits");
  limits = { ...l };
}
export const passwordHashingStats = (): { active: number; queued: number; peakActive: number; limits: HashingLimits } => ({ active, queued: waiters.length, peakActive, limits: { ...limits } });
function acquire(): Promise<void> {
  if (active < limits.maxConcurrent) { active++; peakActive = Math.max(peakActive, active); return Promise.resolve(); }
  if (waiters.length >= limits.maxQueued) return Promise.reject(new HashingBusyError());
  return new Promise<void>((resolve, reject) => {
    const w = { grant: () => { clearTimeout(w.timer); resolve(); }, timer: setTimeout(() => { const i = waiters.indexOf(w); if (i >= 0) waiters.splice(i, 1); reject(new HashingBusyError()); }, limits.maxWaitMs) };
    w.timer.unref?.(); waiters.push(w);
  });
}
function release(): void { const next = waiters.shift(); if (next) next.grant(); else active--; } // a waiting caller inherits the slot, so `active` never exceeds the bound
async function derive(password: string, salt: Buffer, q: ScryptParams): Promise<Buffer> {
  await acquire();
  try { return await new Promise<Buffer>((resolve, reject) => { const o: ScryptOptions = { N: q.N, r: q.r, p: q.p, maxmem: MAXMEM }; scrypt(password.normalize("NFKC"), salt, KEYLEN, o, (e, k) => (e ? reject(e) : resolve(k))); }); }
  finally { release(); }
}

export async function hashPassword(password: string, params: ScryptParams = DEFAULT_SCRYPT): Promise<string> {
  if (!withinBudget(params)) throw new RangeError("scrypt parameters exceed the memory budget");
  const salt = randomBytes(SALT_BYTES), key = await derive(password, salt, params);
  return `scrypt$${params.N}$${params.r}$${params.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}
const INT = /^[1-9][0-9]{0,8}$/;
function parse(stored: string): { q: ScryptParams; salt: Buffer; key: Buffer } | null {
  if (typeof stored !== "string" || stored.length > 400) return null;
  const [alg, n, r, p, salt, key, extra] = stored.split("$");
  if (alg !== "scrypt" || extra !== undefined || !salt || !key || !n || !r || !p || !INT.test(n) || !INT.test(r) || !INT.test(p)) return null; // plain decimal integers only (no sign, exponent or fraction)
  const q = { N: Number(n), r: Number(r), p: Number(p) };
  if (q.N < 2 || (q.N & (q.N - 1)) !== 0 || !withinBudget(q)) return null; // N a power of two, and never more memory than one current derivation
  const s = Buffer.from(salt, "base64"), k = Buffer.from(key, "base64");
  return s.length >= 8 && s.length <= 64 && k.length === KEYLEN ? { q, salt: s, key: k } : null;
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const p = parse(stored);
  if (!p) { await derive(password, Buffer.alloc(SALT_BYTES), DEFAULT_SCRYPT); return false; } // same cost as a real check: a malformed hash is not faster
  let k: Buffer;
  try { k = await derive(password, p.salt, p.q); } catch (e) { if (e instanceof HashingBusyError) throw e; return false; } // parameters the runtime refuses are a non-match, never an exception
  return k.length === p.key.length && timingSafeEqual(k, p.key);
}
/** True when the stored hash uses weaker parameters than the current default (re-hash on next successful login). */
export const needsRehash = (stored: string, want: ScryptParams = DEFAULT_SCRYPT): boolean => { const p = parse(stored); return p === null || p.q.N < want.N || p.q.r < want.r || p.q.p < want.p; };

const COMMON = new Set(["password1234", "123456789012", "qwertyuiop12", "letmein12345", "administrator", "iloveyou1234", "password12345", "welcome12345", "changeme1234",
  "passwordpassword", "123456789012345", "1234567890123456", "qwertyuiopasdfgh", "administrator123", "letmeinletmein", "iloveyouiloveyou", "welcomewelcome", "changemechangeme", "trustno1trustno1", "passw0rdpassw0rd"]);
/** Patterns a guesser tries first: the product's own name, "password", keyboard rows, and plain runs of digits or letters. */
const PREDICTABLE = [/twins/, /^(pass(word|w0rd)|qwerty|asdf|zxcv|abc|letmein|welcome|admin)/, /^[0-9]+$/, /^(0123456789|1234567890|9876543210)/];
/** The minimum for a NEW or CHANGED password: 12 characters (owner decision D46, 20 November 2026; it replaces D38's 15). Existing passwords keep verifying. */
export const MIN_PASSWORD_LENGTH = 12;
/** Policy: 12-256 characters, not a common or predictable password, not the email or its local part, not a single repeated character. No composition rules (NIST). Returns reasons (empty = acceptable). */
export function passwordProblems(password: string, email: string): string[] {
  const out: string[] = [], pw = password.normalize("NFKC"), lower = pw.toLowerCase(), local = email.split("@")[0]?.toLowerCase() ?? "";
  if ([...pw].length < MIN_PASSWORD_LENGTH) out.push(`at least ${MIN_PASSWORD_LENGTH} characters`);
  if (pw.length > 256) out.push("at most 256 characters");
  if (/^(.)\1+$/.test(pw)) out.push("not a single repeated character");
  if (COMMON.has(lower) || PREDICTABLE.some((r) => r.test(lower.replace(/\s/g, "")))) out.push("not a commonly used or predictable password");
  if (lower === email.toLowerCase() || (local.length >= 4 && lower.includes(local))) out.push("must not contain your email name");
  return out;
}
