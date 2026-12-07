/**
 * 0116 (owner request 7 Dec 2026: "connect ANY ONE of three: Kite, Upstox or Dhan"): Dhan's Data API as the third read-only market-data source, on REAL PostgreSQL under the REAL roles built
 * from infrastructure/staging (the API role, app-role.sql; the feed-schedule role, app-role.sql + feed-schedule-role.sql). Dhan is an OFFLINE fake that, like the real one may, stops accepting
 * the old token the moment it renews it; the tokens are SYNTHETIC and random per run; the clock the pacing waits on never really waits. Proves:
 *  - the token is stored sealed (never in plaintext, never in an answer, an event or an audit row), with the documented 24 hours recorded when it is stored (DOCUMENTED_VALIDITY) and the
 *    provider's own time once ONE read-only profile call has proven it;
 *  - DHAN is a choice the 0116 CHECK accepts, refused until a working Dhan connection exists, audited, and followed by the refresh (through Dhan only when Dhan is chosen);
 *  - THE RENEWAL: a proven new token becomes a new sealed version and the connection stays on; a malformed answer, a new token Dhan then refuses, and an expired credential each leave the OLD
 *    version active and are recorded without any secret; the feed-schedule role can do it, bound only through the schedule allow-list.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { getMarketDataSourceChoice } from "../../../packages/database/src/index";
import { runWithSchedulePrincipal, runWithSessionCredential } from "../../../packages/database/src/withUser";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";
import { EnvelopeCipher, loadKeyRing } from "../../../apps/api/src/integrations/secretCipher";
import { IntegrationService } from "../../../apps/api/src/integrations/service";
import { createDhanDataAdapter } from "../../../apps/api/src/integrations/adapters/dhanData";
import { runMarketFeedRefresh } from "../../../apps/api/src/integrations/ownerFeedRun";

const sfx = randomBytes(3).toString("hex"), R = { app: `dmd_app_${sfx}`, sched: `dmd_sched_${sfx}` };
const T0 = Date.parse("2026-12-03T05:00:00.000Z"); // Thursday 10:30 IST
let clockMs = T0; const now = () => new Date(clockMs);
const mint = (tag: string): string => `eyJ${tag}${randomBytes(30).toString("hex")}.${randomBytes(12).toString("hex")}TAIL`;
const CLIENT = "1000000001", FIRST = mint("a");
/** What the fake Dhan currently accepts, and how it answers the next renewal. */
const dhan = { valid: FIRST, issued: [FIRST] as string[], renew: "ok" as "ok" | "malformed" | "refuse-new" | "other-account", calls: [] as Array<{ path: string; method: string; token: string }> };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const istClock = (ms: number): string => { const d = new Date(ms + 330 * 60_000).toISOString(); return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)} ${d.slice(11, 16)}`; }; // the profile's "DD/MM/YYYY HH:MM" (IST)
const dhanFetch = (async (url: string, init: RequestInit = {}) => {
  const u = new URL(url), h = new Headers(init.headers), token = String(h.get("access-token") ?? "");
  dhan.calls.push({ path: u.pathname, method: init.method ?? "GET", token: token === dhan.valid ? "valid" : dhan.issued.includes(token) ? "old" : "unknown" });
  if (token !== dhan.valid) return json({ errorType: "Invalid_Authentication", errorCode: "DH-901", errorMessage: "Client ID or user generated access token is invalid or expired." }, 401);
  if (u.pathname === "/v2/profile") return json({ dhanClientId: CLIENT, tokenValidity: istClock(clockMs + 20 * 3_600_000), activeSegment: "Equity, Derivative", dataPlan: "Active" });
  if (u.pathname === "/v2/RenewToken") {
    if (h.get("dhanClientId") !== CLIENT) return json({ errorCode: "DH-905" }, 400);
    if (dhan.renew === "malformed") return json({ dhanClientId: CLIENT, status: "renewed" }); // no accessToken at all
    const next = mint("n"); dhan.issued.push(next);
    if (dhan.renew === "refuse-new") return json({ dhanClientId: CLIENT, accessToken: next, expiryTime: "2026-12-04T10:30:00.000" }); // issued, but never accepted afterwards; the old one stays valid
    if (dhan.renew === "other-account") return json({ dhanClientId: "1999999999", accessToken: next });
    dhan.valid = next; // from now on the OLD token is refused, as Dhan may do
    return json({ dhanClientId: CLIENT, dhanClientName: "SYNTHETIC NAME", dhanClientUcc: "SYN12345", givenPowerOfAttorney: true, accessToken: next, expiryTime: new Date(clockMs + 24 * 3_600_000 + 330 * 60_000).toISOString().slice(0, 23) });
  }
  if (u.pathname === "/v2/charts/intraday") { const opens = [0, 1, 2, 3, 4].map((k) => (Date.parse("2026-12-03T09:15:00+05:30") + k * 900_000) / 1000); return json({ open: opens.map(() => 24_600), high: opens.map(() => 24_610), low: opens.map(() => 24_590), close: opens.map((_, k) => 24_605 + k), volume: opens.map(() => 0), timestamp: opens, open_interest: opens.map(() => 0) }); }
  return json({ errorCode: "DH-905" }, 404);
}) as unknown as typeof fetch;
const noWait = { now: () => clockMs, sleep: async () => undefined };

let o: pg.Client, app: ReturnType<typeof dbAs>, sched: ReturnType<typeof dbAs>, svc: IntegrationService, schedSvc: IntegrationService, dir: string;
const U = { owner: randomUUID(), other: randomUUID() }, tok: Record<string, string> = {};
const as = <T>(k: keyof typeof U, fn: () => Promise<T>): Promise<T> => runWithSessionCredential(tok[k] as string, fn);
const reasons = async (p: Promise<unknown>): Promise<string[]> => p.then(() => ["(resolved)"], (e: { reasons?: string[]; details?: string[]; code?: string }) => e.reasons ?? e.details ?? [String(e.code)]);
const scope = { mode: "OWNER_ONLY" as const, ownerUserId: U.owner };
const feedCfg = () => ({ scope, dir, now, sourceChoice: async (u: string) => (await getMarketDataSourceChoice(app.db, u)).source });
let id = "";
/** Everything the database keeps about this connection and this owner's audit trail, as text: no token may be found in it. */
const everythingStored = async (): Promise<string> => {
  const rows = await Promise.all([o.query("select row_to_json(c)::text as t from integration_credentials c where instance_id = $1", [id]), o.query("select row_to_json(e)::text as t from integration_events e where instance_id = $1", [id]),
    o.query("select row_to_json(i)::text as t from integration_instances i where id = $1", [id]), o.query("select row_to_json(a)::text as t from audit_events a where entity_id = $1::uuid or actor_id = $2", [id, U.owner])]);
  return rows.flatMap((r) => r.rows.map((x: { t: string }) => x.t)).join("\n");
};
const versions = async (): Promise<Array<{ version: number; status: string }>> => (await o.query("select version, status from integration_credentials where instance_id = $1 order by version", [id])).rows as Array<{ version: number; status: string }>;

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
  for (const k of ["owner", "other"] as const) await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [U[k], `dmd-${k}-${sfx}@example.invalid`]);
  await o.query("commit");
  for (const k of ["owner", "other"] as const) { const t = "tws_" + randomBytes(32).toString("base64url"); tok[k] = t; await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, $2, now(), now() + interval '1 hour')", [U[k], createHash("sha256").update(t).digest("hex")]); }
  await roleFromScripts(o, R.app, ["app"]);
  await roleFromScripts(o, R.sched, ["app", "feedSchedule"], { owner_feed_users: U.owner, news_feed_users: "" });
  app = dbAs(R.app); sched = dbAs(R.sched); dir = mkdtempSync(join(tmpdir(), "twins-dmd-"));
  const cipher = new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" }));
  const catalogue = buildCatalogue({}, [createDhanDataAdapter({ fetch: dhanFetch, clock: noWait })]), base = { catalogue, cipher, now, rateLimit: { max: 1000, windowMs: 60_000 }, testTimeoutMs: 2000 };
  svc = new IntegrationService({ db: app.db, ...base }); schedSvc = new IntegrationService({ db: sched.db, ...base });
}, 120_000);
afterAll(async () => {
  await app?.pool.end(); await sched?.pool.end(); await dropRoles(o, Object.values(R));
  await o.query("delete from twins_schedule_principals where user_id = any($1::uuid[])", [Object.values(U)]).catch(() => undefined);
  await o.end();
});

describe("0116: the Dhan Data API connection", () => {
  it("before any connection: DHAN is refused (TWINS would be left without data)", async () => {
    expect(await reasons(as("owner", () => svc.chooseMarketDataSource(U.owner, "DHAN")))).toEqual(["dhan_not_ready", "no_dhan_connection"]);
    expect(await reasons(as("owner", () => svc.chooseMarketDataSource(U.owner, "FYERS")))).toEqual(["invalid: source"]);
  });
  it("paste once (Client ID + token): sealed, 24 hours recorded at once, then the provider's own time from ONE read-only profile call; switched on", async () => {
    expect(await reasons(as("owner", () => svc.create(U.owner, { providerId: "dhan-data", name: "Dhan market data", config: { client_id: CLIENT, access_token: FIRST } })))).toEqual(["secret field access_token is written through the credential endpoint, not configuration"]);
    id = (await as("owner", () => svc.create(U.owner, { providerId: "dhan-data", name: "Dhan market data", config: { client_id: CLIENT } }))).instance.id;
    expect(await reasons(as("owner", () => svc.putCredential(U.owner, id, { secret: { access_token: FIRST, pin: "123456" }, idempotencyKey: `k-${randomUUID()}` })))).toEqual(["unknown secret field: pin"]); // no PIN, password or TOTP is ever accepted
    const put = await as("owner", () => svc.putCredential(U.owner, id, { secret: { access_token: FIRST }, idempotencyKey: `k-${randomUUID()}` }));
    expect(put.instance.credential).toMatchObject({ state: "ACTIVE", fields: [{ key: "access_token", hint: "TAIL" }], expiry: { at: new Date(T0 + 24 * 3_600_000).toISOString(), basis: "DOCUMENTED_VALIDITY", passed: false }, renewal: { lastAt: null, lastFailedAt: null, lastErrorCode: null } });
    const m = dhan.calls.length, t = await as("owner", () => svc.test(U.owner, id));
    expect(t.result).toMatchObject({ ok: true, authenticated: true, receivingData: null, evidence: { dataPlan: "ACTIVE", tokenExpiry: "VALID" } });
    expect(dhan.calls.slice(m).map((c) => `${c.method} ${c.path}`)).toEqual(["GET /v2/profile"]);
    expect(t.instance.credential.expiry).toEqual({ at: new Date(T0 + 20 * 3_600_000).toISOString(), basis: "PROVIDER_REPORTED", passed: false }); // what Dhan itself reports wins over the documented 24 hours
    expect(t.instance.marketData).toEqual({ instruments: [{ id: "NSE:NIFTY 50", verified: true }, { id: "NSE:NIFTY BANK", verified: true }, { id: "BSE:SENSEX", verified: true }] }); // all three Dhan IDs are confirmed (7 Dec 2026)
    expect((await as("owner", () => svc.enable(U.owner, id))).summary).not.toBe("DISABLED");
    const stored = await everythingStored(); expect(stored).not.toContain(FIRST); expect(stored).toContain("secretref:integration/"); expect(JSON.stringify([put, t])).not.toContain(FIRST);
    expect(await versions()).toEqual([{ version: 1, status: "ACTIVE" }]);
  });
  it("another account neither sees the connection nor can renew it", async () => {
    expect((await as("other", () => svc.list(U.other))).map((i) => i.id)).not.toContain(id);
    await expect(as("other", () => svc.renewCredential(U.other, id))).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("0116: DHAN as the chosen source", () => {
  it("the owner chooses DHAN: the CHECK accepts it, audited from KITE, recorded append-only", async () => {
    const c = await as("owner", () => svc.chooseMarketDataSource(U.owner, "DHAN"));
    expect(c).toMatchObject({ source: "DHAN", actor: `user:${U.owner.slice(0, 8)}` });
    expect((await o.query("select metadata from audit_events where event_type = 'MARKET_DATA_SOURCE_CHOSEN' and actor_id = $1", [U.owner])).rows).toEqual([{ metadata: { from: "KITE", to: "DHAN" } }]);
    expect(await as("other", () => svc.marketDataSource(U.other))).toEqual({ source: "KITE", chosenAt: null, actor: null });
    await expect(o.query("insert into market_data_source_choices (user_id, source, actor) values ($1, 'FYERS', 'user:test')", [U.owner])).rejects.toThrow(/market_data_source_choices_source_check/);
    await expect(o.query("update market_data_source_choices set source = 'KITE' where user_id = $1", [U.owner])).rejects.toThrow();
  });
  it("the refresh follows the choice: Dhan writes the engines' snapshot for the three indices, labelled as such; nothing but the bars is requested", async () => {
    const m = dhan.calls.length, out = await as("owner", () => runMarketFeedRefresh(svc, feedCfg(), U.owner, id));
    expect(out).toMatchObject({ status: "WRITTEN", provider: "dhan-data" });
    expect(out.status === "WRITTEN" && out.instruments.map((i) => [i.instrument, i.status])).toEqual([["NSE:NIFTY", "OK"], ["NSE:BANKNIFTY", "OK"], ["BSE:SENSEX", "OK"]]);
    const doc = JSON.parse(readFileSync(join(dir, "owner-feed.ohlc.json"), "utf8")) as { source: string; series: Record<string, unknown> }; expect(doc.source).toBe("dhan-data-owner-feed"); expect(Object.keys(doc.series)).toEqual(["NSE:NIFTY", "NSE:BANKNIFTY", "BSE:SENSEX"]);
    expect(dhan.calls.slice(m).map((c) => `${c.method} ${c.path}`)).toEqual(["POST /v2/charts/intraday", "POST /v2/charts/intraday", "POST /v2/charts/intraday"]); // one bar request per index
    expect(dhan.calls.every((c) => !/order|position|fund|trade|holding|edis|killswitch/i.test(c.path))).toBe(true);
  });
  it("with KITE chosen again a refresh through the Dhan connection is refused before any provider call; DHAN can be chosen back", async () => {
    await as("owner", () => svc.chooseMarketDataSource(U.owner, "KITE"));
    const m = dhan.calls.length;
    expect(await reasons(as("owner", () => runMarketFeedRefresh(svc, feedCfg(), U.owner, id)))).toEqual(["not_the_chosen_source"]); expect(dhan.calls.length).toBe(m);
    await as("owner", () => svc.chooseMarketDataSource(U.owner, "DHAN"));
    expect((await o.query("select source from market_data_source_choices where user_id = $1 order by created_at, id", [U.owner])).rows.map((r: { source: string }) => r.source)).toEqual(["DHAN", "KITE", "DHAN"]);
    expect((await runWithSchedulePrincipal("OWNER_FEED", () => getMarketDataSourceChoice(sched.db, U.owner))).source).toBe("DHAN"); // the schedule reads it under its own role
  });
});

describe("0116: the renewal keeps a working token in place", () => {
  it("a malformed renewal answer stores NOTHING: the old version stays active and still works; the failure is recorded without any secret", async () => {
    clockMs = T0 + 9 * 3_600_000; dhan.renew = "malformed";
    const r = await as("owner", () => svc.renewCredential(U.owner, id));
    expect(r).toEqual({ ok: false, errorCode: "BAD_RESPONSE", stage: "RENEW", expiresAt: new Date(T0 + 20 * 3_600_000).toISOString(), version: null });
    expect(await versions()).toEqual([{ version: 1, status: "ACTIVE" }]);
    const view = await as("owner", () => svc.get(U.owner, id));
    expect(view.dimensions).toMatchObject({ auth: "AUTHENTICATED", admin: "ENABLED" }); expect(view.credential.renewal).toMatchObject({ lastAt: null, lastErrorCode: "BAD_RESPONSE" }); expect(view.credential.renewal?.lastFailedAt).not.toBeNull();
    expect((await as("owner", () => runMarketFeedRefresh(svc, feedCfg(), U.owner, id))).status).toBe("WRITTEN"); // the OLD token is still the working one
    expect((await o.query("select metadata from audit_events where event_type = 'INTEGRATION_CREDENTIAL_RENEW' and entity_id = $1::uuid order by created_at, id", [id])).rows.map((x: { metadata: Record<string, unknown> }) => x.metadata)).toEqual([{ providerId: "dhan-data", stage: "started", fromVersion: 1 }, { providerId: "dhan-data", stage: "finished", ok: false, errorCode: "BAD_RESPONSE", at: "RENEW" }]);
  });
  it("a new token that Dhan then refuses, or one issued for another account, is never stored either", async () => {
    dhan.renew = "refuse-new";
    expect(await as("owner", () => svc.renewCredential(U.owner, id))).toMatchObject({ ok: false, errorCode: "AUTH_FAILED", stage: "VERIFY", version: null });
    dhan.renew = "other-account";
    expect(await as("owner", () => svc.renewCredential(U.owner, id))).toMatchObject({ ok: false, errorCode: "BAD_RESPONSE", stage: "RENEW", version: null });
    expect(await versions()).toEqual([{ version: 1, status: "ACTIVE" }]);
    expect((await as("owner", () => runMarketFeedRefresh(svc, feedCfg(), U.owner, id))).status).toBe("WRITTEN");
    const stored = await everythingStored(); for (const t of dhan.issued) expect(stored).not.toContain(t);
  });
  it("success, by the SCHEDULE's own role: the proven new token becomes version 2 (sealed), the old one is rotated, the connection stays on, and the next refresh uses it", async () => {
    dhan.renew = "ok";
    const m = dhan.calls.length, r = await runWithSchedulePrincipal("OWNER_FEED", () => schedSvc.renewCredential(U.owner, id));
    expect(r).toMatchObject({ ok: true, errorCode: null, stage: null, version: 2 }); expect(r.expiresAt).toBe(new Date(clockMs + 20 * 3_600_000).toISOString()); // the profile's own time for the NEW token (earlier than the renewal's 24 hours)
    expect(dhan.calls.slice(m).map((c) => `${c.method} ${c.path} ${c.token}`)).toEqual(["GET /v2/RenewToken valid", "GET /v2/profile valid"]); // ONE renewal, then the proof with the NEW token
    expect(dhan.issued.at(-1)).toBe(dhan.valid); expect(dhan.valid).not.toBe(FIRST);
    expect(await versions()).toEqual([{ version: 1, status: "ROTATED" }, { version: 2, status: "ACTIVE" }]);
    const view = await as("owner", () => svc.get(U.owner, id));
    expect(view.dimensions).toMatchObject({ auth: "AUTHENTICATED", admin: "ENABLED", connectivity: "CONNECTED" }); // not switched off: the proof was part of the renewal
    expect(view.credential).toMatchObject({ state: "ACTIVE", activeVersion: 2, versions: 2, fields: [{ key: "access_token", hint: "TAIL" }], expiry: { at: r.expiresAt, basis: "PROVIDER_REPORTED", passed: false } });
    expect(view.credential.renewal).toEqual({ lastAt: expect.any(String), lastFailedAt: null, lastErrorCode: null }); expect(view.lastVerifiedAt).toBe(new Date(clockMs).toISOString());
    const before = dhan.calls.length; expect((await as("owner", () => runMarketFeedRefresh(svc, feedCfg(), U.owner, id))).status).toBe("WRITTEN");
    expect(dhan.calls.slice(before).map((c) => c.token)).toEqual(["valid", "valid", "valid"]); // every index read with the renewed token (the fake refuses the old one now)
    const events = (await o.query("select kind, actor, detail from integration_events where instance_id = $1 and kind like 'CREDENTIAL_RENEW%' order by created_at, id", [id])).rows as Array<{ kind: string; actor: string; detail: Record<string, unknown> }>;
    expect(events.map((e) => e.kind)).toEqual(["CREDENTIAL_RENEW_FAILED", "CREDENTIAL_RENEW_FAILED", "CREDENTIAL_RENEW_FAILED", "CREDENTIAL_RENEWED"]); expect(new Set(events.map((e) => e.actor))).toEqual(new Set(["system:credential-renewal"]));
    expect(events.at(-1)?.detail).toMatchObject({ version: 2, fromVersion: 1, basis: "PROVIDER_REPORTED", evidence: `secretref:integration/${id}/v2` });
    const stored = await everythingStored(); for (const t of dhan.issued) expect(stored).not.toContain(t); expect(JSON.stringify([r, view])).not.toContain(dhan.valid);
    await expect(runWithSchedulePrincipal("OWNER_FEED", () => schedSvc.renewCredential(U.other, id))).rejects.toThrow(); // not on the allow-list: binds nobody
  });
  it("an expired credential is refused locally (Dhan documents that an expired token cannot be renewed): nothing is sent, nothing changes", async () => {
    clockMs += 21 * 3_600_000; // past the recorded expiry
    const m = dhan.calls.length;
    expect(await reasons(as("owner", () => svc.renewCredential(U.owner, id)))).toEqual(["credential_expired"]); expect(dhan.calls.length).toBe(m);
    expect(await versions()).toEqual([{ version: 1, status: "ROTATED" }, { version: 2, status: "ACTIVE" }]);
    const view = await as("owner", () => svc.get(U.owner, id)); expect(view.summary).toBe("EXPIRED"); expect(view.credential.expiry?.passed).toBe(true); // the card then says "Paste a new token"
    expect(await reasons(as("owner", () => svc.chooseMarketDataSource(U.owner, "KITE").then(() => svc.chooseMarketDataSource(U.owner, "DHAN"))))).toEqual(["dhan_not_ready", "dhan_token_expired"]);
  });
});
