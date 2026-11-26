/**
 * Stage 10.1 against REAL PostgreSQL: the Integration Control Plane through the session-protected routes with the real store, real row-level security and a REAL key ring. The provider is the test double (simulated, contacts nothing).
 * Proves: the whole lifecycle; that no secret or ciphertext ever leaves the server; fail-closed storage; owner isolation; AAD binding; idempotency and races; database guards; audit before change; ADMIN gets 404.
 */
import { randomBytes, randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerIntegrationRoutes } from "../../../apps/api/src/integrationsApi";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";
import { EnvelopeCipher, loadKeyRing } from "../../../apps/api/src/integrations/secretCipher";
import { IntegrationService } from "../../../apps/api/src/integrations/service";
import { closeClients, db, owner, session } from "../support/tradingPipeline";

const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const ring = loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" }), cipher = new EnvelopeCipher(ring);
const catalogue = buildCatalogue({ TWINS_INTEGRATIONS_TEST_PROVIDER: "true" });
const mount = async (c: EnvelopeCipher, opt: { rateLimit?: { max: number; windowMs: number }; testTimeoutMs?: number; db?: typeof db } = {}) => { const app = Fastify(), service = new IntegrationService({ db: opt.db ?? db, catalogue, cipher: c, ...(opt.rateLimit ? { rateLimit: opt.rateLimit } : {}), ...(opt.testTimeoutMs ? { testTimeoutMs: opt.testTimeoutMs } : {}) }); registerAuthRoutes(app, { auth }); registerIntegrationRoutes(app, { auth, service, catalogue, cipher: c }); await app.ready(); return app; };
let app: Awaited<ReturnType<typeof mount>>, A: { id: string; token: string }, B: { id: string; token: string }, ADM: { id: string; token: string };
const mkUser = async (role: "TRADER" | "ADMIN") => { const id = randomUUID(), o = await owner(); await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, true)", [id, `${id}@example.invalid`, role]); await o.query("commit"); const t = newSessionToken(); await store.createSession({ userId: id as never, tokenHash: hashSessionToken(t), createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000) }); return { id, token: t }; };
const call = (a: typeof app, method: "GET" | "POST", url: string, token?: string, payload?: unknown) => a.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(payload !== undefined ? { payload: payload as object } : {}) });
const key = (): string => `idem-${randomUUID()}`;
const q = async <T,>(sql: string, args: unknown[] = []): Promise<T[]> => ((await (await owner()).query(sql, args)).rows as T[]);
const SECRET = "valid-key-TOPSECRET-0123456789";
const mkInstance = async (t = A.token, name = `c-${randomUUID().slice(0, 8)}`) => { const r = await call(app, "POST", "/integrations/instances", t, { providerId: "mock-test", name, config: { label: "My test connection" } }); expect(r.statusCode, r.body).toBe(201); return r.json().instance as { id: string; summary: string }; };
const give = async (id: string, secret = SECRET, t = A.token, k = key()) => call(app, "POST", `/integrations/instances/${id}/credentials`, t, { secret: { api_key: secret }, idempotencyKey: k });
const sum = async (id: string, t = A.token): Promise<string> => (await call(app, "GET", `/integrations/instances/${id}`, t)).json().instance.summary;

beforeAll(async () => { app = await mount(cipher, { rateLimit: { max: 5000, windowMs: 60_000 } }); [A, B, ADM] = [await mkUser("TRADER"), await mkUser("TRADER"), await mkUser("ADMIN")]; });
afterAll(async () => { await app.close(); await closeClients(); });

describe("acceptance: configure, authenticate, test, enable, disable, disconnect, reconnect", () => {
  it("walks the whole lifecycle through the API, one derived summary at each step, with the provider labelled SIMULATED and never LIVE", async () => {
    const cat = (await call(app, "GET", "/integrations/catalogue", A.token)).json(); expect(cat.secretStore.configured).toBe(true); expect(cat.manifests.find((m: { id: string }) => m.id === "mock-test").hubSupport).toBe("FULL"); expect(cat.manifests.filter((m: { hubSupport: string }) => m.hubSupport === "FULL")).toHaveLength(1);
    const i = await mkInstance(); expect(i.summary).toBe("CONFIGURED"); const id = i.id, get = async () => (await call(app, "GET", `/integrations/instances/${id}`, A.token)).json().instance;
    const c = await give(id); expect(c.statusCode, c.body).toBe(200); expect(c.json()).toMatchObject({ version: 1, created: true }); expect((await get()).summary).toBe("AUTHENTICATION_PENDING"); expect((await get()).dimensions).toMatchObject({ auth: "PENDING", admin: "DISABLED" });
    expect((await call(app, "POST", `/integrations/instances/${id}/enable`, A.token)).statusCode).toBe(409); // never enabled without a proven connection
    const t = await call(app, "POST", `/integrations/instances/${id}/test`, A.token, {}); expect(t.statusCode, t.body).toBe(200); expect(t.json().result).toMatchObject({ ok: true, authenticated: true, receivingData: true }); expect((await get()).dimensions).toMatchObject({ auth: "AUTHENTICATED", connectivity: "CONNECTED", ingestion: "RECEIVING" }); expect((await get()).summary).toBe("DISABLED"); // works, switched off
    const e = await call(app, "POST", `/integrations/instances/${id}/enable`, A.token, {}); expect(e.statusCode, e.body).toBe(200); expect(e.json().instance).toMatchObject({ summary: "RECEIVING_DATA", provenance: "SIMULATED" });
    expect((await call(app, "POST", `/integrations/instances/${id}/enable`, A.token, {})).json().instance.summary).toBe("RECEIVING_DATA"); // idempotent
    expect((await call(app, "POST", `/integrations/instances/${id}/disable`, A.token, {})).json().instance.dimensions.admin).toBe("DISABLED");
    const d = await call(app, "POST", `/integrations/instances/${id}/disconnect`, A.token, {}); expect(d.json().instance).toMatchObject({ summary: "DISCONNECTED", disconnected: true, credential: { state: "REVOKED", activeVersion: null } });
    expect((await call(app, "POST", `/integrations/instances/${id}/disconnect`, A.token, {})).statusCode).toBe(200); // repeat is a no-op
    expect((await give(id)).statusCode).toBe(409); expect((await call(app, "POST", `/integrations/instances/${id}/test`, A.token, {})).statusCode).toBe(409); // a disconnected integration accepts nothing until reconnected
    const r = await call(app, "POST", `/integrations/instances/${id}/reconnect`, A.token, {}); expect(r.json().instance).toMatchObject({ summary: "CONFIGURED", disconnected: false }); expect((await give(id, "valid-key-NEWKEY-0123456789")).json().version).toBe(2);
    const h = (await call(app, "GET", `/integrations/instances/${id}/history`, A.token)).json(); expect(h.events.map((x: { kind: string }) => x.kind)).toEqual(expect.arrayContaining(["CREATED", "CREDENTIAL_ADDED", "AUTH_PENDING", "TEST_PASSED", "ENABLED", "DISABLED", "DISCONNECTED", "RECONNECTED", "CREDENTIALS_REVOKED"])); expect(h.tests.length).toBeGreaterThanOrEqual(1);
  });
  it("test failures land on the right dimension: rejected key -> auth pending and failed; expired -> EXPIRED; rate limited -> FAILED with auth kept; a successful login without data is CONNECTED, never RECEIVING_DATA; a failed test cannot be enabled", async () => {
    const i = await mkInstance(); const id = i.id, test = async () => (await call(app, "POST", `/integrations/instances/${id}/test`, A.token, {})).json();
    await give(id, "wrong-key-0123456789"); let r = await test(); expect(r.result).toMatchObject({ ok: false, errorCode: "AUTH_FAILED", authenticated: false }); expect(r.instance.summary).toBe("FAILED"); expect((await call(app, "POST", `/integrations/instances/${id}/enable`, A.token, {})).statusCode).toBe(409);
    await give(id, "expired-key-0123456789"); r = await test(); expect(r.instance.summary).toBe("EXPIRED");
    await give(id, "valid-key-0123456789-ok"); r = await test(); expect(r.instance.dimensions.connectivity).toBe("CONNECTED"); await call(app, "POST", `/integrations/instances/${id}/enable`, A.token, {});
    await give(id, "ratelimit-key-0123456789"); r = await test(); expect(r.result.errorCode).toBe("RATE_LIMITED"); expect(r.instance.summary).toBe("FAILED"); expect(r.instance.dimensions.admin).toBe("DISABLED"); // a new credential always switches the integration off until re-tested
    const nd = await mkInstance(); await call(app, "POST", `/integrations/instances/${nd.id}/config`, A.token, { config: { label: "no data", mode: "no-data" } }); await give(nd.id); const t = (await call(app, "POST", `/integrations/instances/${nd.id}/test`, A.token, {})).json(); expect(t.result).toMatchObject({ ok: true, receivingData: false }); expect(t.instance.dimensions.ingestion).toBe("NONE"); await call(app, "POST", `/integrations/instances/${nd.id}/enable`, A.token, {}); expect(await sum(nd.id)).toBe("CONNECTED");
  });
});

describe("secrecy: no secret or ciphertext ever leaves the server", () => {
  it("the secret appears in no response, no event, no audit row, no test row, and the database holds only an envelope that does not contain it", async () => {
    const i = await mkInstance(), bodies: string[] = [];
    const push = (r: { body: string }) => { bodies.push(r.body); return r; };
    push(await give(i.id)); push(await call(app, "POST", `/integrations/instances/${i.id}/test`, A.token, {})); push(await call(app, "GET", `/integrations/instances/${i.id}`, A.token)); push(await call(app, "GET", `/integrations/instances/${i.id}/history`, A.token)); push(await call(app, "GET", "/integrations/instances", A.token)); push(await call(app, "GET", "/integrations/catalogue", A.token)); push(await call(app, "POST", `/integrations/instances/${i.id}/enable`, A.token, {}));
    push(await give(i.id, "abc")); push(await call(app, "POST", `/integrations/instances/${i.id}/credentials`, A.token, { secret: { api_key: SECRET, extra: "x" }, idempotencyKey: key() })); push(await call(app, "POST", `/integrations/instances/${i.id}/config`, A.token, { config: { label: "ok", api_key: SECRET } }));
    for (const b of bodies) { expect(b).not.toContain("TOPSECRET"); expect(b).not.toContain("tw1."); expect(b).not.toMatch(/envelope|ciphertext/i); }
    const rows = await q<{ envelope: string; key_id: string }>("select envelope, key_id from integration_credentials where instance_id = $1", [i.id]); expect(rows.length).toBe(1); expect(rows[0]!.envelope).not.toContain("TOPSECRET"); expect(Buffer.from(rows[0]!.envelope.slice(4), "base64url").toString()).not.toContain("TOPSECRET"); expect(rows[0]!.envelope.startsWith("tw1.")).toBe(true);
    const dump = JSON.stringify([await q("select * from integration_events where instance_id = $1", [i.id]), await q("select * from integration_test_runs where instance_id = $1", [i.id]), await q("select * from audit_events where entity_id = $1", [i.id]), await q("select config from integration_instances where id = $1", [i.id])]); expect(dump).not.toContain("TOPSECRET"); expect(dump).not.toContain("tw1.");
  });
  it("fails CLOSED without a key ring: the credential is refused with a clear 503, nothing is stored, and the instance can still be configured", async () => {
    const closed = await mount(new EnvelopeCipher(null)); const r = await call(closed, "POST", "/integrations/instances", A.token, { providerId: "mock-test", name: `nc-${randomUUID().slice(0, 6)}`, config: { label: "x" } }); expect(r.statusCode).toBe(201); const id = r.json().instance.id;
    const c = await call(closed, "POST", `/integrations/instances/${id}/credentials`, A.token, { secret: { api_key: SECRET }, idempotencyKey: key() }); expect(c.statusCode).toBe(503); expect(c.json().reasons).toContain("secret_store_not_configured"); expect(c.body).not.toContain("TOPSECRET");
    expect((await q("select 1 from integration_credentials where instance_id = $1", [id])).length).toBe(0); expect((await call(closed, "GET", "/integrations/catalogue", A.token)).json().secretStore.configured).toBe(false); await closed.close();
  });
  it("a ciphertext moved to another user's instance does not open (AAD binding), and a missing key surfaces as a safe error, not a secret", async () => {
    const a = await mkInstance(A.token), b = await mkInstance(B.token); await give(a.id); const env = (await q<{ envelope: string; key_id: string }>("select envelope, key_id from integration_credentials where instance_id = $1", [a.id]))[0]!;
    await q("insert into integration_credentials (id, user_id, instance_id, version, envelope, key_id, secret_ref, idempotency_key, status) values (gen_random_uuid(), $1, $2, 1, $3, $4, $5, $6, 'ACTIVE')", [B.id, b.id, env.envelope, env.key_id, `secretref:integration/${b.id}/v1`, key()]);
    const r = await call(app, "POST", `/integrations/instances/${b.id}/test`, B.token, {}); expect(r.statusCode).toBe(503); expect(r.json().reasons).toContain("decrypt_failed"); expect(r.body).not.toContain("TOPSECRET");
  });
});

describe("authorization and isolation", () => {
  it("requires a session; an ADMIN or another user receives 404 on every route of someone else's connection; a trader may connect only a broker (D25); a body naming a user is refused", async () => {
    const i = await mkInstance(); const routes: Array<["GET" | "POST", string, unknown?]> = [["GET", "/integrations/catalogue"], ["GET", "/integrations/instances"], ["GET", `/integrations/instances/${i.id}`], ["GET", `/integrations/instances/${i.id}/history`], ["POST", "/integrations/instances", { providerId: "mock-test", name: "x", config: {} }], ["POST", `/integrations/instances/${i.id}/config`, { config: {} }], ["POST", `/integrations/instances/${i.id}/credentials`, { secret: { api_key: SECRET }, idempotencyKey: key() }], ["POST", `/integrations/instances/${i.id}/credentials/revoke`, {}], ["POST", `/integrations/instances/${i.id}/test`, {}], ["POST", `/integrations/instances/${i.id}/enable`, {}], ["POST", `/integrations/instances/${i.id}/disable`, {}], ["POST", `/integrations/instances/${i.id}/disconnect`, {}], ["POST", `/integrations/instances/${i.id}/reconnect`, {}]];
    for (const [m, u, p] of routes) { expect((await call(app, m, u, undefined, p)).statusCode, `anon ${u}`).toBe(401); if (u.includes(i.id)) expect((await call(app, m, u, ADM.token, p)).statusCode, `admin ${m} ${u}`).toBe(404); /* D25: an administrator is an owner like any other: never someone else's connection */ if (u.includes(i.id)) expect((await call(app, m, u, B.token, p)).statusCode, `other ${m} ${u}`).toBe(404); }
    expect((await call(app, "POST", "/integrations/instances", A.token, { providerId: "mock-test", name: "y", userId: B.id })).statusCode).toBe(422); expect((await call(app, "POST", `/integrations/instances/${i.id}/credentials`, A.token, { secret: { api_key: SECRET }, idempotencyKey: key(), owner: B.id })).statusCode).toBe(422);
    expect((await call(app, "GET", "/integrations/instances", B.token)).json().instances.map((x: { id: string }) => x.id)).not.toContain(i.id); expect((await q("select * from integration_instances where id = $1 and user_id = $2", [i.id, B.id])).length).toBe(0);
  });
  it("row-level security: a database session bound to another user reads no rows of these tables, even by id, and cannot write rows for the owner", async () => {
    const i = await mkInstance(); await give(i.id); await call(app, "POST", `/integrations/instances/${i.id}/test`, A.token, {});
    const count = async (c: Awaited<ReturnType<typeof session>>, t: string): Promise<number> => Number((await c.query(`select count(*)::int as n from ${t} where ${t === "integration_instances" ? "id" : "instance_id"} = $1`, [i.id])).rows[0].n);
    const b = await session(B.id), a = await session(A.id);
    for (const t of ["integration_instances", "integration_credentials", "integration_events", "integration_test_runs"]) { expect(await count(b, t), `B ${t}`).toBe(0); expect(await count(a, t), `A ${t}`).toBeGreaterThanOrEqual(1); }
    await expect(b.query("insert into integration_events (id, user_id, instance_id, kind, actor) values (gen_random_uuid(), $1, $2, 'FORGED_EVENT', 'user:forged')", [A.id, i.id])).rejects.toThrow(); // another user's rows cannot be written either
    await expect(b.query("update integration_instances set name = 'hijacked' where id = $1", [i.id]).then((r) => { if (r.rowCount === 0) throw new Error("no rows"); })).rejects.toThrow();
    expect((await q<{ name: string }>("select name from integration_instances where id = $1", [i.id]))[0]!.name).not.toBe("hijacked");
  });
  it("catalogue entries derived from the provider registry are STATUS_ONLY: they cannot be created or connected from the hub", async () => {
    const t = await call(app, "POST", "/integrations/instances", A.token, { providerId: "news-feed", name: "feed", config: {} }); expect(t.statusCode).toBe(403); expect(t.json().reasons).toEqual(["trader_broker_only"]); // D25: a trader connects only their own broker
    expect((await call(app, "GET", "/integrations/catalogue", A.token)).json().manifests.every((m: { id: string }) => ["kite", "dhan", "upstox", "mock-test"].includes(m.id))).toBe(true);
    const r = await call(app, "POST", "/integrations/instances", ADM.token, { providerId: "kite-market-data", name: "kite", config: {} }); expect(r.statusCode).toBe(409); expect(r.json().reasons).toContain("status_only"); expect((await call(app, "POST", "/integrations/instances", ADM.token, { providerId: "no-such-provider", name: "x" })).statusCode).toBe(404);
    const cat = (await call(app, "GET", "/integrations/catalogue", ADM.token)).json(); for (const m of cat.manifests.filter((x: { hubSupport: string }) => x.hubSupport === "STATUS_ONLY")) { expect(m.fields).toEqual([]); expect(m.externalSteps.length).toBeGreaterThan(0); }
  });
});

describe("idempotency, races and rotation", () => {
  it("the same idempotency key writes ONE credential version; six simultaneous identical writes make one; six different keys make six sequential versions with exactly one ACTIVE", async () => {
    const i = await mkInstance(), k = key(); const a = await give(i.id, SECRET, A.token, k), b = await give(i.id, SECRET, A.token, k); expect(a.json().version).toBe(1); expect(b.json()).toMatchObject({ version: 1, created: false });
    const j = await mkInstance(), kk = key(), same = await Promise.all(Array.from({ length: 6 }, () => give(j.id, SECRET, A.token, kk))); for (const r of same) expect(r.statusCode, r.body).toBe(200); expect((await q("select 1 from integration_credentials where instance_id = $1", [j.id])).length).toBe(1);
    const m = await mkInstance(), diff = await Promise.all(Array.from({ length: 6 }, (_, n) => give(m.id, `valid-key-ROTATE-${n}-0123456789`))); for (const r of diff) expect(r.statusCode, r.body).toBe(200);
    const rows = await q<{ version: number; status: string }>("select version, status from integration_credentials where instance_id = $1 order by version", [m.id]); expect(rows.map((r) => r.version)).toEqual([1, 2, 3, 4, 5, 6]); expect(rows.filter((r) => r.status === "ACTIVE")).toHaveLength(1); expect(rows[5]!.status).toBe("ACTIVE");
  });
  it("rotation switches the integration off and back to AUTHENTICATION_PENDING (the old proof is forgotten) and marks the old version ROTATED; revoke leaves nothing active and a test then needs a new credential", async () => {
    const i = await mkInstance(); await give(i.id); await call(app, "POST", `/integrations/instances/${i.id}/test`, A.token, {}); await call(app, "POST", `/integrations/instances/${i.id}/enable`, A.token, {}); expect(await sum(i.id)).toBe("RECEIVING_DATA");
    await give(i.id, "valid-key-ROTATED-0123456789"); expect(await sum(i.id)).toBe("AUTHENTICATION_PENDING"); expect((await q<{ status: string }>("select status from integration_credentials where instance_id = $1 order by version", [i.id])).map((r) => r.status)).toEqual(["ROTATED", "ACTIVE"]);
    const rv = await call(app, "POST", `/integrations/instances/${i.id}/credentials/revoke`, A.token, {}); expect(rv.json().instance).toMatchObject({ credential: { state: "REVOKED" }, dimensions: { auth: "NONE", admin: "DISABLED" } }); expect((await q<{ status: string }>("select status from integration_credentials where instance_id = $1", [i.id])).every((r) => r.status === "REVOKED")).toBe(true);
    const t = await call(app, "POST", `/integrations/instances/${i.id}/test`, A.token, {}); expect(t.statusCode).toBe(409); expect(t.json().reasons).toContain("no_credential");
  });
  it("concurrent enables, tests and disconnects serialise: no error, one final consistent state", async () => {
    const i = await mkInstance(); await give(i.id); await call(app, "POST", `/integrations/instances/${i.id}/test`, A.token, {});
    const rs = await Promise.all([...Array.from({ length: 4 }, () => call(app, "POST", `/integrations/instances/${i.id}/enable`, A.token, {})), ...Array.from({ length: 3 }, () => call(app, "POST", `/integrations/instances/${i.id}/disable`, A.token, {}))]); for (const r of rs) expect([200, 409], r.body).toContain(r.statusCode);
    const fin = await Promise.all(Array.from({ length: 4 }, () => call(app, "POST", `/integrations/instances/${i.id}/disconnect`, A.token, {}))); for (const r of fin) expect(r.statusCode, r.body).toBe(200); expect(await sum(i.id)).toBe("DISCONNECTED"); expect((await q("select 1 from integration_events where instance_id = $1 and kind = 'DISCONNECTED'", [i.id])).length).toBe(1);
  });
});

describe("validation, limits and the timeout", () => {
  it("rejects invalid configuration with reasons that never echo values; unknown fields, secret fields in config, bad names and bad idempotency keys are refused", async () => {
    for (const p of [{ providerId: "mock-test", name: "", config: {} }, { providerId: "mock-test", name: "x".repeat(81), config: {} }, { providerId: "mock-test", name: "ok", config: { label: "bad/char" } }, { providerId: "mock-test", name: "ok", config: { unknown: 1 } }, { providerId: "mock-test", name: "ok", config: { label: "ok", mode: "turbo" } }, { providerId: 5, name: "ok" }]) expect((await call(app, "POST", "/integrations/instances", A.token, p)).statusCode, JSON.stringify(p)).toBe(422);
    const i = await mkInstance(); for (const p of [{ secret: { api_key: SECRET }, idempotencyKey: "short" }, { secret: { api_key: SECRET } }, { idempotencyKey: key() }, { secret: "plain", idempotencyKey: key() }]) expect((await call(app, "POST", `/integrations/instances/${i.id}/credentials`, A.token, p)).statusCode, JSON.stringify(p)).toBe(422);
    expect((await call(app, "POST", "/integrations/instances", A.token, { providerId: "mock-test", name: "dup-name", config: { label: "x" } })).statusCode).toBe(201); const again = await call(app, "POST", "/integrations/instances", A.token, { providerId: "mock-test", name: "dup-name", config: { label: "x" } }); expect(again.statusCode).toBe(200); expect(again.json().created).toBe(false); // creation is idempotent per name
  });
  it("connection tests are rate limited per user and a hung provider is cut off with a TIMEOUT failure", async () => {
    const lim = await mount(cipher, { rateLimit: { max: 3, windowMs: 60_000 } }), i = await call(lim, "POST", "/integrations/instances", A.token, { providerId: "mock-test", name: `rl-${randomUUID().slice(0, 6)}`, config: { label: "x" } }), id = i.json().instance.id;
    await call(lim, "POST", `/integrations/instances/${id}/credentials`, A.token, { secret: { api_key: SECRET }, idempotencyKey: key() }); const codes: number[] = []; for (let n = 0; n < 5; n++) codes.push((await call(lim, "POST", `/integrations/instances/${id}/test`, A.token, {})).statusCode); expect(codes.slice(0, 3)).toEqual([200, 200, 200]); expect(codes.slice(3)).toEqual([503, 503]); expect((await call(lim, "POST", `/integrations/instances/${id}/test`, B.token, {})).statusCode).toBe(404); await lim.close();
    const slow = await mount(cipher, { testTimeoutMs: 150 }), s = await call(slow, "POST", "/integrations/instances", A.token, { providerId: "mock-test", name: `sl-${randomUUID().slice(0, 6)}`, config: { label: "x" } }); await call(slow, "POST", `/integrations/instances/${s.json().instance.id}/credentials`, A.token, { secret: { api_key: "slow-key-0123456789" }, idempotencyKey: key() });
    const t = await call(slow, "POST", `/integrations/instances/${s.json().instance.id}/test`, A.token, {}); expect(t.statusCode, t.body).toBe(200); expect(t.json().result).toMatchObject({ ok: false, errorCode: "TIMEOUT" }); expect(t.json().instance.summary).toBe("FAILED"); await slow.close();
  });
});

describe("database guards and audit", () => {
  it("credential rows are immutable except status (ACTIVE -> ROTATED/REVOKED, never back), instances and credentials are never deleted, events and test runs are append-only", async () => {
    const i = await mkInstance(); await give(i.id); await call(app, "POST", `/integrations/instances/${i.id}/test`, A.token, {}); const o = await owner();
    await expect(o.query("update integration_credentials set envelope = envelope || 'x' where instance_id = $1", [i.id])).rejects.toThrow(/immutable/); await expect(o.query("update integration_credentials set version = 9 where instance_id = $1", [i.id])).rejects.toThrow();
    await expect(o.query("delete from integration_credentials where instance_id = $1", [i.id])).rejects.toThrow(/never deleted/); await expect(o.query("delete from integration_instances where id = $1", [i.id])).rejects.toThrow(/never deleted/);
    await expect(o.query("update integration_events set kind = 'X_Y_Z' where instance_id = $1", [i.id])).rejects.toThrow(/append-only/); await expect(o.query("delete from integration_test_runs where instance_id = $1", [i.id])).rejects.toThrow(/append-only/);
    await expect(o.query("update integration_instances set provider_id = 'other-provider' where id = $1", [i.id])).rejects.toThrow(/keeps its owner/); await expect(o.query("update integration_instances set user_id = $2 where id = $1", [i.id, B.id])).rejects.toThrow();
    await call(app, "POST", `/integrations/instances/${i.id}/credentials/revoke`, A.token, {}); await expect(o.query("update integration_credentials set status = 'ACTIVE' where instance_id = $1", [i.id])).rejects.toThrow(/stays revoked|illegal/);
  });
  it("sensitive operations write the chained audit row BEFORE changing state; if the audit write fails the operation does not happen", async () => {
    const i = await mkInstance(); const before = await q<{ event_type: string }>("select event_type from audit_events where entity_id = $1", [i.id]); expect(before.map((r) => r.event_type)).toContain("INTEGRATION_CREATED");
    await give(i.id); await call(app, "POST", `/integrations/instances/${i.id}/test`, A.token, {}); await call(app, "POST", `/integrations/instances/${i.id}/enable`, A.token, {}); await call(app, "POST", `/integrations/instances/${i.id}/disable`, A.token, {});
    const types = (await q<{ event_type: string; actor_id: string; metadata: Record<string, unknown> }>("select event_type, actor_id, metadata from audit_events where entity_id = $1 order by created_at", [i.id])); expect(types.map((r) => r.event_type)).toEqual(expect.arrayContaining(["INTEGRATION_CREATED", "INTEGRATION_CREDENTIAL_WRITE", "INTEGRATION_TESTED", "INTEGRATION_ENABLE", "INTEGRATION_DISABLE"])); expect(types.every((r) => r.actor_id === A.id)).toBe(true);
    const broken = new Proxy(db, { get: (t, p, r) => (p === "execute" ? async () => { throw new Error("audit store unavailable"); } : Reflect.get(t, p, r)) }) as typeof db, failing = await mount(cipher, { db: broken }); const j = await mkInstance();
    const r = await call(failing, "POST", `/integrations/instances/${j.id}/credentials`, A.token, { secret: { api_key: SECRET }, idempotencyKey: key() }); expect(r.statusCode).toBeGreaterThanOrEqual(500); expect((await q("select 1 from integration_credentials where instance_id = $1", [j.id])).length).toBe(0); await failing.close();
    expect((await q<{ n: string }>("select count(*)::text n from audit_events where entity_id = $1", [j.id]))[0]!.n).toBe("1"); // only the creation row exists
  });
});
