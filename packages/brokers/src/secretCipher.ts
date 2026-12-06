import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * ENVELOPE ENCRYPTION for integration credentials (Stage 10.1). Each secret gets a fresh random 256-bit data key (DEK); the secret is sealed with AES-256-GCM under the DEK, and the DEK is wrapped with AES-256-GCM under a
 * key-encryption key (KEK) from a key ring that lives OUTSIDE PostgreSQL (the process environment / a host-only file). Both seals bind ADDITIONAL AUTHENTICATED DATA (user, instance, version, provider), so a ciphertext copied to another row
 * or user fails to open. The KEK ring supports versioned keys (rotate by adding a key and changing the active id; old envelopes open with the key id they carry). With NO key ring configured the cipher refuses to seal: it never falls back to
 * plaintext. Every failure is a fixed code; no plaintext, key or ciphertext ever appears in an error. A `SecretStore` interface sits above this so a vault/KMS can replace the ring without changing callers.
 */
export type SecretErrorCode = "NOT_CONFIGURED" | "BAD_KEY_RING" | "UNKNOWN_KEY" | "DECRYPT_FAILED" | "BAD_ENVELOPE" | "TOO_LARGE";
export class SecretStoreError extends Error { constructor(readonly code: SecretErrorCode) { super(`secret store: ${code}`); this.name = "SecretStoreError"; } }
export const SECRET_ENV = { keys: "TWINS_SECRET_KEYS", active: "TWINS_SECRET_ACTIVE_KEY" } as const;
export interface KeyRing { readonly activeId: string; readonly keys: ReadonlyMap<string, Buffer> }
const KEY_ID = /^[A-Za-z0-9_.-]{1,40}$/;

/** `TWINS_SECRET_KEYS` = JSON object { "<id>": "<base64 of exactly 32 bytes>" }, `TWINS_SECRET_ACTIVE_KEY` = one of the ids. Returns null when neither is set; throws BAD_KEY_RING for a malformed ring (a silently wrong ring would lose secrets). */
export function loadKeyRing(env: Record<string, string | undefined> = process.env): KeyRing | null {
  const raw = env[SECRET_ENV.keys], active = env[SECRET_ENV.active];
  if (!raw && !active) return null;
  if (!raw || !active || !KEY_ID.test(active)) throw new SecretStoreError("BAD_KEY_RING");
  let parsed: unknown; try { parsed = JSON.parse(raw); } catch { throw new SecretStoreError("BAD_KEY_RING"); }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new SecretStoreError("BAD_KEY_RING");
  const keys = new Map<string, Buffer>();
  for (const [id, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (!KEY_ID.test(id) || typeof v !== "string") throw new SecretStoreError("BAD_KEY_RING");
    const b = Buffer.from(v, "base64"); if (b.length !== 32 || b.toString("base64") !== v) throw new SecretStoreError("BAD_KEY_RING");
    keys.set(id, b);
  }
  if (!keys.has(active)) throw new SecretStoreError("BAD_KEY_RING");
  return { activeId: active, keys };
}

const b64 = (b: Buffer): string => b.toString("base64url");
const unb64 = (s: unknown): Buffer => { if (typeof s !== "string") throw new SecretStoreError("BAD_ENVELOPE"); return Buffer.from(s, "base64url"); };
const PREFIX = "tw1.";
const MAX_PLAINTEXT = 4096;
function gcmSeal(key: Buffer, plaintext: Buffer, aad: Buffer): { iv: Buffer; ct: Buffer; tag: Buffer } {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key, iv); c.setAAD(aad);
  const ct = Buffer.concat([c.update(plaintext), c.final()]); return { iv, ct, tag: c.getAuthTag() };
}
function gcmOpen(key: Buffer, iv: Buffer, ct: Buffer, tag: Buffer, aad: Buffer): Buffer {
  if (iv.length !== 12 || tag.length !== 16) throw new SecretStoreError("BAD_ENVELOPE");
  try { const d = createDecipheriv("aes-256-gcm", key, iv); d.setAAD(aad); d.setAuthTag(tag); return Buffer.concat([d.update(ct), d.final()]); } catch { throw new SecretStoreError("DECRYPT_FAILED"); }
}

export class EnvelopeCipher {
  constructor(private readonly ring: KeyRing | null) {}
  get configured(): boolean { return this.ring !== null; }
  /** Seals a flat string map under a fresh DEK wrapped by the ACTIVE key. `aad` must be recomputed identically to open it. */
  seal(secret: Readonly<Record<string, string>>, aad: string): { envelope: string; keyId: string } {
    if (!this.ring) throw new SecretStoreError("NOT_CONFIGURED");
    const plain = Buffer.from(JSON.stringify(secret), "utf8"); if (plain.length > MAX_PLAINTEXT) throw new SecretStoreError("TOO_LARGE");
    const kek = this.ring.keys.get(this.ring.activeId) as Buffer, dek = randomBytes(32), a = Buffer.from(aad, "utf8");
    const body = gcmSeal(dek, plain, a), wrapped = gcmSeal(kek, dek, a);
    dek.fill(0);
    return { keyId: this.ring.activeId, envelope: PREFIX + b64(Buffer.from(JSON.stringify({ v: 1, k: this.ring.activeId, iv: b64(body.iv), ct: b64(body.ct), tg: b64(body.tag), wi: b64(wrapped.iv), wk: b64(wrapped.ct), wt: b64(wrapped.tag) }))) };
  }
  open(envelope: string, aad: string): Record<string, string> {
    if (!this.ring) throw new SecretStoreError("NOT_CONFIGURED");
    if (!envelope.startsWith(PREFIX) || envelope.length > 20_000) throw new SecretStoreError("BAD_ENVELOPE");
    let o: Record<string, unknown>; try { o = JSON.parse(unb64(envelope.slice(PREFIX.length)).toString("utf8")) as Record<string, unknown>; } catch { throw new SecretStoreError("BAD_ENVELOPE"); }
    if (o["v"] !== 1 || typeof o["k"] !== "string") throw new SecretStoreError("BAD_ENVELOPE");
    const kek = this.ring.keys.get(o["k"]); if (!kek) throw new SecretStoreError("UNKNOWN_KEY");
    const a = Buffer.from(aad, "utf8"), dek = gcmOpen(kek, unb64(o["wi"]), unb64(o["wk"]), unb64(o["wt"]), a);
    try { const plain = gcmOpen(dek, unb64(o["iv"]), unb64(o["ct"]), unb64(o["tg"]), a); const j = JSON.parse(plain.toString("utf8")) as unknown; plain.fill(0);
      if (typeof j !== "object" || j === null || Array.isArray(j) || Object.values(j).some((v) => typeof v !== "string")) throw new SecretStoreError("BAD_ENVELOPE"); return j as Record<string, string>; }
    finally { dek.fill(0); }
  }
}
/** The AAD that ties a ciphertext to its owner, instance, version and provider. */
export const secretAad = (o: { userId: string; instanceId: string; version: number; providerId: string }): string => `twins-integration-secret|${o.userId}|${o.instanceId}|v${o.version}|${o.providerId}`;

// ── redaction ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const SECRETISH = /(secret|token|password|passwd|api[-_]?key|authorization|credential|private[-_]?key|bearer|cookie)/i;
/** Deep copy with every secret-looking KEY's value replaced, and every occurrence of the given secret VALUES replaced inside strings. For logs, errors and any diagnostic text. */
export function redact<T>(value: T, secrets: readonly string[] = []): T {
  const vals = secrets.filter((s) => s.length >= 4);
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > 8) return "[depth]";
    if (typeof v === "string") { let s = v; for (const x of vals) s = s.split(x).join("[redacted]"); return s.length > 2000 ? `${s.slice(0, 2000)}…` : s; }
    if (Array.isArray(v)) return v.slice(0, 100).map((x) => walk(x, depth + 1));
    if (typeof v === "object" && v !== null) return Object.fromEntries(Object.entries(v as Record<string, unknown>).slice(0, 100).map(([k, x]) => [k, SECRETISH.test(k) ? "[redacted]" : walk(x, depth + 1)]));
    return v;
  };
  return walk(value, 0) as T;
}
