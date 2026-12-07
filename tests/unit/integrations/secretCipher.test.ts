/** Stage 10.1: envelope encryption, key ring, redaction. Pure. */
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { EnvelopeCipher, SecretStoreError, loadKeyRing, redact, secretAad } from "../../../apps/api/src/integrations/secretCipher";

const key = () => randomBytes(32).toString("base64");
const ring = (ids: string[] = ["k1"], active = ids[0] as string) => loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify(Object.fromEntries(ids.map((i) => [i, key()]))), TWINS_SECRET_ACTIVE_KEY: active });
const AAD = secretAad({ userId: "u1", instanceId: "i1", version: 1, providerId: "mock-test" });
const code = (f: () => unknown): string => { try { f(); return "none"; } catch (e) { return e instanceof SecretStoreError ? e.code : "OTHER"; } };

describe("key ring", () => {
  it("is null when nothing is set (fail closed: the cipher then refuses to seal) and refuses every malformed ring", () => {
    expect(loadKeyRing({})).toBeNull(); expect(code(() => new EnvelopeCipher(null).seal({ a: "b" }, AAD))).toBe("NOT_CONFIGURED"); expect(new EnvelopeCipher(null).configured).toBe(false);
    const k = key();
    for (const env of [{ TWINS_SECRET_KEYS: "{}" }, { TWINS_SECRET_ACTIVE_KEY: "k1" }, { TWINS_SECRET_KEYS: "not json", TWINS_SECRET_ACTIVE_KEY: "k1" }, { TWINS_SECRET_KEYS: JSON.stringify({ k1: "short" }), TWINS_SECRET_ACTIVE_KEY: "k1" }, { TWINS_SECRET_KEYS: JSON.stringify({ k1: k }), TWINS_SECRET_ACTIVE_KEY: "missing" }, { TWINS_SECRET_KEYS: JSON.stringify({ "bad id!": k }), TWINS_SECRET_ACTIVE_KEY: "bad id!" }, { TWINS_SECRET_KEYS: JSON.stringify([k]), TWINS_SECRET_ACTIVE_KEY: "k1" }, { TWINS_SECRET_KEYS: JSON.stringify({ k1: Buffer.alloc(31).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" }]) expect(code(() => loadKeyRing(env)), JSON.stringify(env).slice(0, 60)).toBe("BAD_KEY_RING");
  });
});

describe("EnvelopeCipher", () => {
  const c = new EnvelopeCipher(ring());
  it("round-trips a secret map, the envelope never contains the plaintext, and two seals of the same secret differ (fresh data key and nonce)", () => {
    const s = { api_key: "valid-key-SUPERSECRET-123", other: "x".repeat(40) }, a = c.seal(s, AAD), b = c.seal(s, AAD);
    expect(c.open(a.envelope, AAD)).toEqual(s); expect(a.envelope).not.toContain("SUPERSECRET"); expect(Buffer.from(a.envelope.slice(4), "base64url").toString()).not.toContain("SUPERSECRET"); expect(a.envelope).not.toBe(b.envelope); expect(a.keyId).toBe("k1"); expect(a.envelope.startsWith("tw1.")).toBe(true);
  });
  it("binds the ciphertext to user, instance, version and provider: any other AAD fails to open", () => {
    const { envelope } = c.seal({ api_key: "valid-key-123456" }, AAD);
    for (const other of [secretAad({ userId: "u2", instanceId: "i1", version: 1, providerId: "mock-test" }), secretAad({ userId: "u1", instanceId: "i2", version: 1, providerId: "mock-test" }), secretAad({ userId: "u1", instanceId: "i1", version: 2, providerId: "mock-test" }), secretAad({ userId: "u1", instanceId: "i1", version: 1, providerId: "other" }), ""]) expect(code(() => c.open(envelope, other))).toBe("DECRYPT_FAILED");
  });
  it("any tampering with the envelope is detected (authentication tag), and nothing about the failure leaks", () => {
    const { envelope } = c.seal({ api_key: "valid-key-123456" }, AAD), o = JSON.parse(Buffer.from(envelope.slice(4), "base64url").toString()) as Record<string, string>;
    for (const f of ["ct", "tg", "wk", "wt", "iv", "wi"]) { const t = { ...o, [f]: Buffer.from(o[f] as string, "base64url").map((x, i) => (i === 0 ? x ^ 1 : x)).toString("base64url") }; expect(["DECRYPT_FAILED", "BAD_ENVELOPE"], f).toContain(code(() => c.open(`tw1.${Buffer.from(JSON.stringify(t)).toString("base64url")}`, AAD))); }
    for (const bad of ["", "tw1.", "tw1.!!!", "plain", `tw1.${Buffer.from("{}").toString("base64url")}`, `tw1.${Buffer.from(JSON.stringify({ v: 2, k: "k1" })).toString("base64url")}`]) expect(["BAD_ENVELOPE", "UNKNOWN_KEY"]).toContain(code(() => c.open(bad, AAD)));
    try { c.open(envelope, "wrong"); } catch (e) { expect(String(e)).not.toContain("valid-key"); expect((e as Error).message).toBe("secret store: DECRYPT_FAILED"); }
  });
  it("a different key ring cannot open it; an envelope sealed under an OLD key still opens after rotation, and new seals use the new active key", () => {
    const keys: Record<string, string> = { k1: key(), k2: key() }, env = (active: string) => ({ TWINS_SECRET_KEYS: JSON.stringify(keys), TWINS_SECRET_ACTIVE_KEY: active });
    const old = new EnvelopeCipher(loadKeyRing(env("k1"))).seal({ api_key: "valid-key-123456" }, AAD), rotated = new EnvelopeCipher(loadKeyRing(env("k2")));
    expect(old.keyId).toBe("k1"); expect(rotated.open(old.envelope, AAD)).toEqual({ api_key: "valid-key-123456" }); expect(rotated.seal({ a: "bbbb" }, AAD).keyId).toBe("k2");
    expect(code(() => new EnvelopeCipher(ring()).open(old.envelope, AAD))).toMatch(/UNKNOWN_KEY|DECRYPT_FAILED/); expect(code(() => new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: key() }), TWINS_SECRET_ACTIVE_KEY: "k1" })).open(old.envelope, AAD))).toBe("DECRYPT_FAILED");
  });
  it("refuses an oversized secret", () => { expect(code(() => c.seal({ a: "x".repeat(5000) }, AAD))).toBe("TOO_LARGE"); });
});

describe("redact", () => {
  it("replaces secret-looking keys and any occurrence of known secret values, deeply, without mutating the input", () => {
    const input = { ok: "fine", apiKey: "abc", nested: { Authorization: "Bearer x", text: "the key is valid-key-SUPER here", list: [{ password: "p" }, "valid-key-SUPER"] }, token: 1 }, out = redact(input, ["valid-key-SUPER"]);
    expect(JSON.stringify(out)).not.toContain("SUPER"); expect(out.apiKey).toBe("[redacted]"); expect(out.nested.Authorization).toBe("[redacted]"); expect(out.token).toBe("[redacted]"); expect(out.ok).toBe("fine"); expect(input.apiKey).toBe("abc"); expect(input.nested.text).toContain("SUPER");
  });
});
