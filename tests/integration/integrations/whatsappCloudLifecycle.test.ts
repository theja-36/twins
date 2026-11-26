/**
 * WhatsApp Cloud API connection lifecycle through the REAL integration service under the least-privilege runtime role, on PostgreSQL. Meta is NOT contacted: the Graph API is a fake that answers as
 * Meta's documentation describes (the phone number object; error code 190 for a bad token). Proves: configure -> store three secrets (encrypted, never returned) -> test (authenticated, data flow NOT
 * claimed) -> a failing test with a fixed code -> revoke credentials -> disconnect; another administrator sees none of it.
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
import { createWhatsAppAdapter } from "../../../apps/api/src/integrations/adapters/whatsapp";

const sfx = randomBytes(3).toString("hex"), R = { app: `wa_app_${sfx}` }, TOKEN = `EAAG${"x".repeat(60)}`, SECRET = "0123456789abcdef0123456789abcdef", VERIFY = "verify-token-0123456789";
let o: pg.Client, pool: pg.Pool, svc: IntegrationService; const U: Record<string, string> = {}, tok: Record<string, string> = {};
let answer: () => Response = () => new Response(JSON.stringify({ id: "1234567890", display_phone_number: "+91 00000 00000", verified_name: "Desk" }), { status: 200 }); const seen: string[] = [];
const fake = (async (url: string, init?: RequestInit) => { seen.push(`${url} ${new Headers(init?.headers).get("authorization") === `Bearer ${TOKEN}` ? "bearer-ok" : "bearer-missing"}`); return answer(); }) as unknown as typeof fetch;
const as = <T>(k: string, fn: () => Promise<T>): Promise<T> => runWithSessionCredential(tok[k] as string, fn);

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect(); await roleFromScripts(o, R.app, ["app"]);
  for (const k of ["a", "b"]) {
    U[k] = randomUUID(); await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [U[k], `wa-${k}-${sfx}@example.test`]); await o.query("commit");
    tok[k] = "tws_" + randomBytes(32).toString("base64url"); await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, $2, now(), now() + interval '1 hour')", [U[k], createHash("sha256").update(tok[k] as string).digest("hex")]);
  }
  const d = dbAs(R.app); pool = d.pool;
  svc = new IntegrationService({ db: d.db, catalogue: buildCatalogue({}, [createWhatsAppAdapter({ fetch: fake })]), cipher: new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" })) } as never);
});
afterAll(async () => { await pool?.end(); await dropRoles(o, Object.values(R)); await o.end(); });

describe("WhatsApp Cloud API connection (official; Meta faked)", () => {
  it("configure, store three encrypted secrets, test (authenticated, data flow not claimed), fail with a fixed code, revoke, disconnect", async () => {
    const c = await as("a", () => svc.create(U.a as string, { providerId: "whatsapp-cloud", name: "Signals number", config: { label: "Desk", phone_number_id: "1234567890" } })); const id = c.instance.id;
    const put = await as("a", () => svc.putCredential(U.a as string, id, { secret: { access_token: TOKEN, app_secret: SECRET, verify_token: VERIFY }, idempotencyKey: `wa-${sfx}-1` })); expect(put.version).toBe(1);
    expect(JSON.stringify(put)).not.toMatch(new RegExp(`${TOKEN}|${SECRET}|${VERIFY}`));
    const env = JSON.stringify((await o.query("select envelope from integration_credentials where instance_id = $1", [id])).rows); expect(env).not.toContain(TOKEN); expect(env).not.toContain(SECRET);
    const ok = await as("a", () => svc.test(U.a as string, id)); expect(ok.result).toMatchObject({ ok: true, authenticated: true, receivingData: null });
    expect(seen.at(-1)).toBe("https://graph.facebook.com/v24.0/1234567890?fields=id,display_phone_number,verified_name bearer-ok");
    answer = () => new Response(JSON.stringify({ error: { code: 190, message: "Error validating access token: Session has expired" } }), { status: 401 });
    const bad = await as("a", () => svc.test(U.a as string, id)); expect(bad.result).toMatchObject({ ok: false, errorCode: "CREDENTIAL_EXPIRED" }); expect(JSON.stringify(bad)).not.toContain(TOKEN);
    const revoked = await as("a", () => svc.revokeCredentials(U.a as string, id)); expect(JSON.stringify(revoked)).not.toContain(TOKEN);
    const gone = await as("a", () => svc.disconnect(U.a as string, id)); expect(gone.disconnected).toBe(true);
    const h = await as("a", () => svc.history(U.a as string, id)); expect(h.tests.length).toBeGreaterThanOrEqual(2); expect(JSON.stringify(h)).not.toMatch(new RegExp(`${TOKEN}|${SECRET}|${VERIFY}`));
  });
  it("another administrator sees none of it and cannot test it", async () => {
    expect((await as("b", () => svc.list(U.b as string))).filter((i) => i.providerId === "whatsapp-cloud")).toEqual([]);
    const mine = (await as("a", () => svc.list(U.a as string))).find((i) => i.providerId === "whatsapp-cloud")!;
    await expect(as("b", () => svc.test(U.b as string, mine.id))).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
