/**
 * Phase 03: signing in to OpenRouter with its documented OAuth PKCE flow (S256), through the REAL integration service under the least-privilege runtime role, on PostgreSQL. OpenRouter itself is
 * NOT contacted: its key endpoint is a fake that checks what a real one would (the verifier matches the challenge sent in the sign-in address). Proves: no app secret is needed first; the state is
 * single-use; the key is stored only as an encrypted credential and never returned; a refused code stores nothing.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { runWithSessionCredential } from "../../../packages/database/src/withUser";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";
import { EnvelopeCipher, loadKeyRing } from "../../../apps/api/src/integrations/secretCipher";
import { IntegrationService } from "../../../apps/api/src/integrations/service";
import { OPENROUTER_KEYS_URL, createAiAdapter } from "../../../apps/api/src/integrations/adapters/aiProviders";

const sfx = randomBytes(3).toString("hex"), R = { app: `pkce_app_${sfx}` }, KEY = `sk-or-v1-${"a1b2c3d4".repeat(8)}`;
let o: pg.Client, pool: pg.Pool, svc: IntegrationService, userId = "", token = "";
const seen: Array<{ url: string; body: Record<string, unknown> }> = []; let challenge = "", answer: { status: number; body: unknown } = { status: 200, body: { key: KEY } };
const fakeFetch = (async (url: string, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>; seen.push({ url, body });
  if (url !== OPENROUTER_KEYS_URL) return new Response("{}", { status: 404 });
  const ok = createHash("sha256").update(String(body["code_verifier"])).digest("base64url") === challenge && body["code_challenge_method"] === "S256"; // what OpenRouter checks
  return new Response(JSON.stringify(ok ? answer.body : { error: "invalid" }), { status: ok ? answer.status : 400, headers: { "content-type": "application/json" } });
}) as unknown as typeof fetch;
const as = <T>(fn: () => Promise<T>): Promise<T> => runWithSessionCredential(token, fn);

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect(); await roleFromScripts(o, R.app, ["app"]);
  userId = randomUUID(); await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [userId, `pkce-${sfx}@example.test`]); await o.query("commit");
  token = "tws_" + randomBytes(32).toString("base64url"); await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, $2, now(), now() + interval '1 hour')", [userId, createHash("sha256").update(token).digest("hex")]);
  const d = dbAs(R.app); pool = d.pool;
  svc = new IntegrationService({ db: d.db, catalogue: buildCatalogue({}, [createAiAdapter("openrouter", { fetch: fakeFetch })]), cipher: new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" })), now: () => new Date(), rateLimit: { max: 1000, windowMs: 60_000 }, testTimeoutMs: 400 });
});
afterAll(async () => { await pool?.end(); await dropRoles(o, Object.values(R)); await o.end(); });

describe("OpenRouter sign-in (OAuth PKCE, headless)", () => {
  it("starts without any stored secret, sends an S256 challenge, exchanges the pasted code once on the server, and stores the key only encrypted", async () => {
    const inst = await as(() => svc.create(userId, { providerId: "openrouter", name: "OpenRouter", config: { label: "Desk" } }));
    const v = await as(() => svc.get(userId, inst.instance.id)); expect(v.login).toMatchObject({ headless: true, ready: true, returnUrl: null, tokenStored: false });
    const s = await as(() => svc.loginStart(userId, inst.instance.id)), u = new URL(s.url);
    expect(`${u.origin}${u.pathname}`).toBe("https://openrouter.ai/auth"); expect(u.searchParams.get("code_challenge_method")).toBe("S256"); expect(u.searchParams.has("code_verifier")).toBe(false);
    challenge = u.searchParams.get("code_challenge") ?? ""; expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const r = await as(() => svc.loginComplete(userId, inst.instance.id, { code: "or-code-1234", state: s.state }));
    expect(r.result).toMatchObject({ ok: true, version: 1 }); expect(JSON.stringify(r)).not.toContain(KEY);
    expect(seen.at(-1)?.body).toMatchObject({ code: "or-code-1234", code_challenge_method: "S256" }); // the verifier itself went only to the key endpoint
    const env = (await o.query("select envelope from integration_credentials where instance_id = $1", [inst.instance.id])).rows as Array<{ envelope: string }>; expect(env).toHaveLength(1); expect(JSON.stringify(env)).not.toContain(KEY);
    expect((await as(() => svc.get(userId, inst.instance.id))).login).toMatchObject({ tokenStored: true });
    await expect(as(() => svc.loginComplete(userId, inst.instance.id, { code: "or-code-1234", state: s.state }))).rejects.toMatchObject({ code: "CONFLICT" }); // the state is single-use
  });
  it("a code the provider refuses stores nothing; a state from another connection is refused before any call", async () => {
    const a = await as(() => svc.create(userId, { providerId: "openrouter", name: "OpenRouter two", config: { label: "Two" } })), b = await as(() => svc.create(userId, { providerId: "openrouter", name: "OpenRouter three", config: { label: "Three" } }));
    const s = await as(() => svc.loginStart(userId, a.instance.id)); challenge = "something-else"; // the fake now refuses every verifier, as OpenRouter would for a wrong one
    const r = await as(() => svc.loginComplete(userId, a.instance.id, { code: "or-code-5678", state: s.state })); expect(r.result).toMatchObject({ ok: false, errorCode: "AUTH_FAILED" });
    expect((await o.query("select count(*)::int n from integration_credentials where instance_id = $1", [a.instance.id])).rows[0].n).toBe(0);
    const before = seen.length; await expect(as(() => svc.loginComplete(userId, b.instance.id, { code: "or-code-9999", state: s.state }))).rejects.toMatchObject({ code: "CONFLICT" }); expect(seen.length).toBe(before);
  });
});
