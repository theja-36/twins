/**
 * 0116 (owner decision 7 Dec 2026): Upstox as an alternative read-only market-data source through the Analytics Token, on REAL PostgreSQL under the REAL roles built from infrastructure/staging
 * (the API role, app-role.sql; the feed-schedule role, app-role.sql + feed-schedule-role.sql). Upstox is an OFFLINE fake; the token is SYNTHETIC and random per run. Proves:
 *  - the Analytics Token is stored sealed (never in plaintext, never in an answer, an event or an audit row), with the expiry ONE YEAR from the stated generation day (DOCUMENTED_VALIDITY, which the
 *    0116 CHECK now accepts), and proven by ONE read-only quote;
 *  - the source choice defaults to KITE, is the owner's own (another account never sees or changes it), is audited before it is recorded, is append-only, and UPSTOX is refused until a working
 *    Upstox connection exists;
 *  - the refresh follows the choice: through Upstox only when Upstox is chosen, refused (before any provider call) otherwise; the snapshot it writes is labelled upstox-analytics-owner-feed;
 *  - the market-feed schedule reads the choice under its own role, bound only through the schedule allow-list.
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
import { createUpstoxAnalyticsAdapter } from "../../../apps/api/src/integrations/adapters/upstoxAnalytics";
import { runMarketFeedRefresh } from "../../../apps/api/src/integrations/ownerFeedRun";

const sfx = randomBytes(3).toString("hex"), R = { app: `mds_app_${sfx}`, sched: `mds_sched_${sfx}` };
const NOW = Date.parse("2026-12-03T05:00:00.000Z"), now = () => new Date(NOW); // Thursday 10:30 IST
const TOKEN = `upa${randomBytes(24).toString("hex")}TAIL`;
const calls: Array<{ path: string; method: string; auth: string }> = [];
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const istStamp = (ms: number): string => `${new Date(ms + 330 * 60_000).toISOString().slice(0, 19)}+05:30`;
const upstoxFetch = (async (url: string, init: RequestInit = {}) => {
  const u = new URL(url), auth = String(new Headers(init.headers).get("authorization") ?? "");
  calls.push({ path: u.pathname, method: init.method ?? "GET", auth });
  if (auth !== `Bearer ${TOKEN}`) return json({ status: "error", errors: [{ errorCode: "UDAPI100050", message: "Invalid token used to access API" }] }, 401);
  if (u.pathname === "/v2/market-quote/quotes") return json({ status: "success", data: { "NSE_INDEX:Nifty 50": { instrument_token: "NSE_INDEX|Nifty 50", last_price: 24650.5, last_trade_time: String(NOW - 20_000), timestamp: "2026-12-03T10:29:40.000+05:30" } } });
  if (u.pathname.startsWith("/v3/historical-candle/intraday/")) return json({ status: "success", data: { candles: [0, 1, 2, 3, 4].map((k) => [istStamp(Date.parse("2026-12-03T09:15:00+05:30") + k * 900_000), 24600, 24610, 24590, 24605 + k, 0, 0]).reverse() } });
  if (u.pathname.startsWith("/v3/historical-candle/")) return json({ status: "success", data: { candles: [["2026-12-02T15:15:00+05:30", 24500, 24510, 24490, 24505, 0, 0]] } });
  return json({ status: "error" }, 404);
}) as unknown as typeof fetch;

let o: pg.Client, app: ReturnType<typeof dbAs>, sched: ReturnType<typeof dbAs>, svc: IntegrationService, dir: string;
const U = { owner: randomUUID(), other: randomUUID() }, tok: Record<string, string> = {};
const as = <T>(k: keyof typeof U, fn: () => Promise<T>): Promise<T> => runWithSessionCredential(tok[k] as string, fn);
const reasons = async (p: Promise<unknown>): Promise<string[]> => p.then(() => ["(resolved)"], (e: { reasons?: string[]; details?: string[]; code?: string }) => e.reasons ?? e.details ?? [String(e.code)]);
const scope = { mode: "OWNER_ONLY" as const, ownerUserId: U.owner };
let upId = "";

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
  for (const k of ["owner", "other"] as const) await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [U[k], `mds-${k}-${sfx}@example.invalid`]);
  await o.query("commit");
  for (const k of ["owner", "other"] as const) { const t = "tws_" + randomBytes(32).toString("base64url"); tok[k] = t; await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, $2, now(), now() + interval '1 hour')", [U[k], createHash("sha256").update(t).digest("hex")]); }
  await roleFromScripts(o, R.app, ["app"]);
  await roleFromScripts(o, R.sched, ["app", "feedSchedule"], { owner_feed_users: U.owner, news_feed_users: "" });
  app = dbAs(R.app); sched = dbAs(R.sched); dir = mkdtempSync(join(tmpdir(), "twins-mds-"));
  const cipher = new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" }));
  svc = new IntegrationService({ db: app.db, catalogue: buildCatalogue({}, [createUpstoxAnalyticsAdapter({ fetch: upstoxFetch })]), cipher, now, rateLimit: { max: 1000, windowMs: 60_000 }, testTimeoutMs: 2000 });
}, 120_000);
afterAll(async () => {
  await app?.pool.end(); await sched?.pool.end(); await dropRoles(o, Object.values(R));
  await o.query("delete from twins_schedule_principals where user_id = any($1::uuid[])", [Object.values(U)]).catch(() => undefined);
  await o.end();
});

describe("0116: the Upstox Analytics Token connection", () => {
  it("before any connection: the choice is KITE by default, and UPSTOX is refused (TWINS would be left without data)", async () => {
    expect(await as("owner", () => svc.marketDataSource(U.owner))).toEqual({ source: "KITE", chosenAt: null, actor: null });
    expect(await reasons(as("owner", () => svc.chooseMarketDataSource(U.owner, "UPSTOX")))).toEqual(["upstox_not_ready", "no_upstox_connection"]);
    expect(await reasons(as("owner", () => svc.chooseMarketDataSource(U.owner, "BOTH")))).toEqual(["invalid: source"]);
  });
  it("paste once: sealed, one year from the stated day, proven by ONE read-only quote, switched on", async () => {
    upId = (await as("owner", () => svc.create(U.owner, { providerId: "upstox-analytics", name: "Upstox market data", config: { label: "TWINS data", token_generated_on: "2026-11-20" } }))).instance.id;
    const put = await as("owner", () => svc.putCredential(U.owner, upId, { secret: { analytics_token: TOKEN }, idempotencyKey: `k-${randomUUID()}` }));
    expect(put.instance.credential).toMatchObject({ state: "ACTIVE", fields: [{ key: "analytics_token", hint: "TAIL" }], expiry: { at: "2027-11-19T18:30:00.000Z", basis: "DOCUMENTED_VALIDITY", passed: false } });
    expect(put.instance.credential.renewal).toBeNull(); await expect(as("owner", () => svc.renewCredential(U.owner, upId))).rejects.toMatchObject({ reasons: ["renewal_not_supported"] }); // Upstox documents no renewal: TWINS has none for it (Dhan does: dhanMarketDataSource.test.ts)
    const m = calls.length, t = await as("owner", () => svc.test(U.owner, upId));
    expect(t.result).toMatchObject({ ok: true, authenticated: true, receivingData: true });
    expect(calls.slice(m).map((c) => `${c.method} ${c.path}`)).toEqual(["GET /v2/market-quote/quotes"]);
    expect(t.instance.credential.expiry).toMatchObject({ at: "2027-11-19T18:30:00.000Z", basis: "DOCUMENTED_VALIDITY" }); // a passing test keeps the stated year, it never extends it
    expect((await as("owner", () => svc.enable(U.owner, upId))).summary).not.toBe("DISABLED");
    const stored = await o.query("select row_to_json(c)::text as t from integration_credentials c where instance_id = $1", [upId]), events = await o.query("select detail::text as t from integration_events where instance_id = $1", [upId]);
    const audits = await o.query("select metadata::text as t from audit_events where entity_id = $1::uuid or actor_id = $2", [upId, U.owner]);
    for (const text of [...stored.rows, ...events.rows, ...audits.rows].map((r: { t: string }) => r.t)) expect(text).not.toContain(TOKEN);
    expect(stored.rows).toHaveLength(1);
    expect(JSON.stringify([put, t])).not.toContain(TOKEN);
    expect((await o.query("select credential_expiry_basis as b from integration_instances where id = $1", [upId])).rows[0]).toEqual({ b: "DOCUMENTED_VALIDITY" });
  });
});

describe("0116: the source choice", () => {
  it("the owner chooses UPSTOX: audited, recorded append-only; another account neither sees nor changes it", async () => {
    const c = await as("owner", () => svc.chooseMarketDataSource(U.owner, "UPSTOX"));
    expect(c).toMatchObject({ source: "UPSTOX", actor: `user:${U.owner.slice(0, 8)}` }); expect(c.chosenAt).not.toBeNull();
    expect(await as("owner", () => svc.chooseMarketDataSource(U.owner, "UPSTOX"))).toEqual(c); // a repeat is a no-op
    expect((await o.query("select metadata from audit_events where event_type = 'MARKET_DATA_SOURCE_CHOSEN' and actor_id = $1", [U.owner])).rows).toEqual([{ metadata: { from: "KITE", to: "UPSTOX" } }]);
    expect(await as("other", () => svc.marketDataSource(U.other))).toEqual({ source: "KITE", chosenAt: null, actor: null }); // row-level security: the owner's row does not exist for them
    const peek = await as("other", () => getMarketDataSourceChoice(app.db, U.owner)).catch(() => null); expect(peek?.source ?? "refused").not.toBe("UPSTOX");
    await expect(o.query("update market_data_source_choices set source = 'KITE' where user_id = $1", [U.owner])).rejects.toThrow();
    await expect(o.query("delete from market_data_source_choices where user_id = $1", [U.owner])).rejects.toThrow();
  });
  it("the refresh follows the choice: UPSTOX writes the engines' snapshot from the Upstox connection, labelled as such", async () => {
    const cfg = { scope, dir, now, sourceChoice: async (u: string) => (await getMarketDataSourceChoice(app.db, u)).source };
    const out = await as("owner", () => runMarketFeedRefresh(svc, cfg, U.owner, upId));
    expect(out).toMatchObject({ status: "WRITTEN", provider: "upstox-analytics" });
    expect(JSON.parse(readFileSync(join(dir, "owner-feed.ohlc.json"), "utf8")).source).toBe("upstox-analytics-owner-feed");
    expect(calls.every((c) => c.method === "GET" && !/order|portfolio|user/.test(c.path))).toBe(true);
  });
  it("back to KITE: a refresh through the Upstox connection is refused before any provider call", async () => {
    await as("owner", () => svc.chooseMarketDataSource(U.owner, "KITE"));
    const cfg = { scope, dir, now, sourceChoice: async (u: string) => (await getMarketDataSourceChoice(app.db, u)).source }, m = calls.length;
    expect(await reasons(as("owner", () => runMarketFeedRefresh(svc, cfg, U.owner, upId)))).toEqual(["not_the_chosen_source"]);
    expect(calls.length).toBe(m);
    expect((await o.query("select source from market_data_source_choices where user_id = $1 order by created_at, id", [U.owner])).rows.map((r: { source: string }) => r.source)).toEqual(["UPSTOX", "KITE"]);
  });
  it("the market-feed schedule reads the owner's choice under its own role, bound only through the schedule allow-list", async () => {
    await as("owner", () => svc.chooseMarketDataSource(U.owner, "UPSTOX"));
    expect((await runWithSchedulePrincipal("OWNER_FEED", () => getMarketDataSourceChoice(sched.db, U.owner))).source).toBe("UPSTOX");
    await expect(runWithSchedulePrincipal("OWNER_FEED", () => getMarketDataSourceChoice(sched.db, U.other))).rejects.toThrow(); // not on the allow-list: binds nobody
  });
});
