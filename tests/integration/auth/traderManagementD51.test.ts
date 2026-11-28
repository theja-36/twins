/**
 * D51 (migration 0085): an administrator creates a trader directly, revokes an Access Code without a replacement, disables a trader, corrects a trader's name and reads the activity of their
 * own traders. Against REAL PostgreSQL, through the REAL HTTP routes, under the REAL least-privilege roles (as tests/integration/auth/onboarding.test.ts):
 *   - a FRESH database migrated from zero, dropped afterwards;
 *   - the authentication service on a pool logged in as a role built from the ACTUAL infrastructure/staging/auth-role.sql; trader management on a pool built from the ACTUAL app-role.sql;
 *   - the REAL mail templates over an in-memory transport (the Access Code is read from the message text exactly as the trader would read it).
 * Proves: the code is never in a response, a list or an activity row; it is stored only as its hash; creation is refused for duplicates, bad input and non-administrators and is atomic with its
 * first policy; revocation ends every session and the old code stops working; another administrator can reach none of it; the doors refuse an unbound caller. SYNTHETIC people and addresses.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import Fastify, { type FastifyInstance } from "fastify";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrateWithRetry } from "../../../packages/database/src/migrateRetry";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashAccessCode, hashSetupCode, newAccessCode, newSetupCode, normaliseAccessCode, normaliseOneTimeCode, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { adminCreateTrader, createDb, revokeAccessCode, rotateAccessCode, runWithSessionCredential, type Db } from "../../../packages/database/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerTraderRoutes } from "../../../apps/api/src/traderApi";
import { buildTraderOps } from "../../../apps/api/src/traderOps";
import { registerSessionCredentialHook } from "../../../apps/api/src/sessionCredential";
import { createMailer } from "../../../apps/api/src/mail/notifier";
import type { MailMessage, MailTransport } from "../../../apps/api/src/mail/transport";
import { requireTestDatabaseUrl } from "../targetConfig";

const SUFFIX = randomUUID().replace(/-/g, "").slice(0, 10), DBNAME = `twins_d51_${SUFFIX}`, AUTH = `twins_auth_d51_${SUFFIX}`, APP = `twins_app_d51_${SUFFIX}`, PW_ROLE = `p${randomUUID().replace(/-/g, "")}`;
const PW = "correct horse battery staple";
const base = new URL(requireTestDatabaseUrl()), urlFor = (db: string, user?: string, password?: string): string => { const u = new URL(base.toString()); u.pathname = `/${db}`; if (user) { u.username = user; u.password = password ?? ""; } return u.toString(); };
let root: pg.Client, owner: pg.Client, ownerDb: Db, authDb: Db, appDb: Db, app: FastifyInstance;
const outbox: MailMessage[] = [];
const memory: MailTransport = { kind: "outbox", async send(m) { outbox.push(m); } };
const sql = async (q: string, p: unknown[] = []): Promise<Array<Record<string, unknown>>> => (await owner.query(q, p)).rows as Array<Record<string, unknown>>;
const call = async (method: "GET" | "POST", url: string, body?: unknown, token?: string) => {
  const r = await app.inject({ method, url, ...(body !== undefined ? { payload: body as never } : {}), headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: r.statusCode, raw: r.body, json: (r.body ? JSON.parse(r.body) : null) as Record<string, unknown> & { reasons?: string[] } };
};
const login = async (email: string, password: string): Promise<string> => { const r = await call("POST", "/auth/login", { email, password }); expect(r.status, `login ${email}`).toBe(200); return r.json["token"] as string; };
const email = (tag: string): string => `${tag.toLowerCase()}-${randomUUID().slice(0, 8)}@example.com`;
const lastCode = (to: string): string => { const t = outbox.filter((m) => m.to === to && /verification code/.test(m.subject)).at(-1)?.text ?? ""; const m = /verification code is:\s+(\d{6})/.exec(t); expect(m).not.toBeNull(); return m![1]!; };
const waitFor = async (pred: () => boolean): Promise<void> => { for (let i = 0; i < 100 && !pred(); i++) await new Promise((r) => setTimeout(r, 20)); };
/** The three sign-in values as the trader reads them in the e-mail. */
const credentialsIn = (to: string): { adminId: string; traderId: string; accessCode: string; subject: string } => {
  const m = outbox.filter((x) => x.to === to && /Access Code|trader account/.test(x.subject)).at(-1), t = m?.text ?? "";
  const a = /Admin ID:\s+(ADM-[0-9A-Z]{4}-[0-9A-Z]{4})/.exec(t), tr = /Trader ID:\s+(TRD-[0-9A-Z]{4}-[0-9A-Z]{4})/.exec(t), c = /Access Code:\s+([0-9A-Z]{4}(?:-[0-9A-Z]{4}){5})/.exec(t);
  expect(a && tr && c, `the credentials were e-mailed to ${to}`).toBeTruthy(); return { adminId: a![1]!, traderId: tr![1]!, accessCode: c![1]!, subject: m?.subject ?? "" };
};
const POLICY = { signalsEnabled: true, sources: ["INDEPENDENT"], underlyings: ["NIFTY"], maxRiskPct: "0.5", maxDailyLoss: "5000", maxLots: 3, paperAllowed: true, note: "starting desk", maxCapital: "500000" };

const S: { superToken: string; superId: string; aEmail: string; aToken: string; aId: string; aCode: string; bToken: string; bId: string; tEmail: string; tUserId: string; tId: string; code: string; tToken: string } = {} as never;

beforeAll(async () => {
  root = new pg.Client({ connectionString: base.toString() }); await root.connect();
  await root.query(`create database ${DBNAME}`);
  for (const r of [AUTH, APP]) await root.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${r}') then create role ${r} login password '${PW_ROLE}'; end if; end $$`);
  const mig = new pg.Pool({ connectionString: urlFor(DBNAME), max: 1 });
  await migrateWithRetry(drizzle(mig), { migrationsFolder: "packages/database/drizzle" }); await mig.end();
  owner = new pg.Client({ connectionString: urlFor(DBNAME) }); await owner.connect();
  await owner.query(readFileSync("infrastructure/staging/app-role.sql", "utf8").replaceAll(':"app_role"', `"${APP}"`).replaceAll(":'app_role'", `'${APP}'`));
  await owner.query(readFileSync("infrastructure/staging/auth-role.sql", "utf8").replaceAll(':"auth_role"', `"${AUTH}"`).replaceAll(":'auth_role'", `'${AUTH}'`));
  ownerDb = createDb(urlFor(DBNAME), { max: 2 }); authDb = createDb(urlFor(DBNAME, AUTH, PW_ROLE), { max: 4 }); appDb = createDb(urlFor(DBNAME, APP, PW_ROLE), { max: 4 });
  const mailer = createMailer(memory, "http://localhost:3180");
  const auth = new AuthService({ store: sqlAuthStore(authDb), audit: sqlAuditSink(authDb), notifier: mailer, config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
  app = Fastify(); registerSessionCredentialHook(app); registerAuthRoutes(app, { auth }); registerTraderRoutes(app, { auth, ops: buildTraderOps(appDb, mailer) }); await app.ready();
  // the platform owner (one-time setup with the operator's code), then two ordinary administrators the owner pre-authorized
  const c = newSetupCode(); await sql("select twins_setup_issue_code($1, now() + interval '30 minutes')", [hashSetupCode(normaliseOneTimeCode(c)!)]);
  const superEmail = email("owner"); expect((await call("POST", "/auth/setup", { setupCode: c, email: superEmail, password: PW })).status).toBe(201);
  S.superToken = await login(superEmail, PW); S.superId = ((await call("GET", "/auth/me", undefined, S.superToken)).json["user"] as { id: string }).id;
  const admin = async (tag: string): Promise<{ token: string; id: string; code: string; mail: string }> => {
    const mail = email(tag); expect((await call("POST", "/admin/administrators/invitations", { email: mail, expiresInHours: 24, sendEmail: false }, S.superToken)).status).toBe(200);
    const s = await call("POST", "/auth/account-requests/admin", { displayName: tag, email: mail, password: PW }); expect(s.status).toBe(202); await waitFor(() => outbox.some((m) => m.to === mail && /verification code/.test(m.subject)));
    const v = await call("POST", `/auth/account-requests/admin/${s.json["requestId"]}/verify`, { code: lastCode(mail) }); expect(v.json["status"]).toBe("ACTIVE");
    const token = await login(mail, PW), me = await call("GET", "/auth/me", undefined, token); return { token, id: (me.json["user"] as { id: string }).id, code: v.json["adminId"] as string, mail };
  };
  const a = await admin("adminA"), b = await admin("adminB"); Object.assign(S, { aToken: a.token, aId: a.id, aCode: a.code, aEmail: a.mail, bToken: b.token, bId: b.id });
}, 180_000);
afterAll(async () => {
  await app?.close();
  for (const d of [ownerDb, authDb, appDb]) await (d as unknown as { $client?: { end(): Promise<void> } })?.$client?.end().catch(() => undefined);
  await owner?.end().catch(() => undefined);
  await root.query(`drop database if exists ${DBNAME} with (force)`).catch(() => undefined);
  for (const r of [AUTH, APP]) await root.query(`drop role if exists ${r}`).catch(() => undefined);
  await root.end();
}, 60_000);

describe("D51 create a trader: the same account as an approved request, the Trader ID shown, the Access Code e-mailed only", () => {
  it("refuses bad input, unknown fields and anyone but an administrator; nothing is created", async () => {
    const before = Number((await sql("select count(*) as n from users"))[0]?.["n"]);
    expect((await call("POST", "/admin/traders", { email: "not-an-address", displayName: "X", active: true }, S.aToken)).json.reasons).toContain("email:INVALID");
    expect((await call("POST", "/admin/traders", { email: email("t"), displayName: "", active: true }, S.aToken)).json.reasons).toContain("displayName:INVALID");
    expect((await call("POST", "/admin/traders", { email: email("t"), displayName: "Bad\u0007Name", active: true }, S.aToken)).json.reasons).toContain("displayName:INVALID");
    expect((await call("POST", "/admin/traders", { email: email("t"), displayName: "X", active: "yes" }, S.aToken)).json.reasons).toContain("active:INVALID");
    expect((await call("POST", "/admin/traders", { email: email("t"), displayName: "X", active: true, role: "ADMIN" }, S.aToken)).status, "an unknown field is refused, not ignored").toBe(422);
    expect((await call("POST", "/admin/traders", { email: email("t"), displayName: "X", active: true, password: "chosen by the admin" }, S.aToken)).status, "no password is ever set by an administrator").toBe(422);
    expect((await call("POST", "/admin/traders", { email: email("t"), displayName: "X", active: true, policy: { ...POLICY, maxRiskPct: "abc" } }, S.aToken)).json.reasons).toContain("maxRiskPct:INVALID");
    expect((await call("POST", "/admin/traders", { email: email("t"), displayName: "X", active: true })).status, "no session").toBe(401);
    expect(Number((await sql("select count(*) as n from users"))[0]?.["n"])).toBe(before);
  });
  it("creates the trader with a first policy in one transaction; the answer carries the Trader ID, the Admin ID and (D52) the code once; the database holds only the hash", async () => {
    S.tEmail = email("ravi");
    const r = await call("POST", "/admin/traders", { email: S.tEmail.toUpperCase(), displayName: "Ravi Created", active: true, policy: POLICY }, S.aToken);
    expect(r.status).toBe(200); expect(r.json).toMatchObject({ isActive: true, policyVersion: 1, adminId: S.aCode, delivery: { channel: "LOCAL_OUTBOX", sent: true } });
    expect(r.json["note"]).toMatch(/shown to you once, now: TWINS keeps only its hash/); expect(r.json["note"]).toMatch(/local outbox only: it has NOT reached/);
    S.tUserId = r.json["id"] as string; S.tId = r.json["traderId"] as string; expect(S.tId).toMatch(/^TRD-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    await waitFor(() => outbox.some((m) => m.to === S.tEmail)); const creds = credentialsIn(S.tEmail); S.code = creds.accessCode;
    expect(creds).toMatchObject({ adminId: S.aCode, traderId: S.tId, subject: "Your TWINS trader account" }); expect(outbox.find((m) => m.to === S.tEmail)!.text).toContain("your administrator created a TWINS trader account");
    expect(r.json["accessCode"], "D52: the issuing answer carries the code once, equal to the e-mailed one").toBe(S.code); expect(r.raw).not.toContain(hashAccessCode(normaliseAccessCode(S.code)!));
    const u = (await sql("select role, is_active, trader_code, owner_admin_id, access_code_hash, password_hash, email, display_name from users where id = $1", [S.tUserId]))[0];
    expect(u).toEqual({ role: "TRADER", is_active: true, trader_code: S.tId, owner_admin_id: S.aId, access_code_hash: hashAccessCode(normaliseAccessCode(S.code)!), password_hash: "!access-code-only", email: S.tEmail, display_name: "Ravi Created" });
    expect((await sql("select status, approved_via, admin_user_id, decided_by from account_requests where user_id = $1", [S.tUserId]))[0]).toEqual({ status: "APPROVED", approved_via: "ADMIN_CREATED", admin_user_id: S.aId, decided_by: S.aId });
    expect((await sql("select version, max_lots, created_by from trader_policies where user_id = $1", [S.tUserId]))).toEqual([{ version: 1, max_lots: 3, created_by: S.aId }]);
    expect((await sql("select event_type from audit_events where entity_id = $1 order by created_at, chain_index", [S.tUserId])).map((x) => x["event_type"])).toEqual(expect.arrayContaining(["auth.user_created", "trader.created_by_admin", "trader.access_code_issued", "trader.policy_set"]));
    // the trader signs in with the three values (a pending or rejected request never could)
    const t = await call("POST", "/auth/trader-login", { adminId: creds.adminId, traderId: creds.traderId, accessCode: creds.accessCode.toLowerCase() }); expect(t.status).toBe(200); S.tToken = t.json["token"] as string;
    expect((await call("POST", "/auth/login", { email: S.tEmail, password: "!access-code-only" })).status, "a trader has no password").toBe(401);
  });
  it("a duplicate e-mail is refused; an invalid first policy creates nothing (one transaction); a trader created suspended cannot sign in", async () => {
    expect((await call("POST", "/admin/traders", { email: S.tEmail, displayName: "Again", active: true }, S.aToken)).json.reasons).toEqual(["email_taken"]);
    expect((await call("POST", "/admin/traders", { email: S.tEmail, displayName: "Again", active: true }, S.bToken)).json.reasons, "nor by another administrator").toEqual(["email_taken"]);
    const atomic = email("atomic");
    // a policy the door refuses (the actor is not active any more inside the same transaction is not reachable over HTTP): prove atomicity at the store, with a policy whose numbers the door rejects
    const refused = await runWithSessionCredential(S.aToken, () => adminCreateTrader(appDb, S.aId, { requestId: randomUUID(), newUserId: randomUUID(), email: atomic, name: "Atomic", accessHash: hashAccessCode(normaliseAccessCode(newAccessCode())!), policy: { ...POLICY, maxRiskPct: "250" }, expiresAt: null })).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(Error);
    expect(await sql("select 1 from users where email = $1", [atomic])).toEqual([]); expect(await sql("select 1 from account_requests where email = $1", [atomic])).toEqual([]);
    const held = email("held"), r = await call("POST", "/admin/traders", { email: held, displayName: "Held", active: false }, S.aToken);
    expect(r.status).toBe(200); expect(r.json).toMatchObject({ isActive: false }); expect(r.json["note"]).toMatch(/is suspended/);
    const c = credentialsIn(held); expect((await call("POST", "/auth/trader-login", { adminId: c.adminId, traderId: c.traderId, accessCode: c.accessCode })).status).toBe(401);
    expect((await sql("select is_active from users where email = $1", [held]))[0]?.["is_active"]).toBe(false);
  });
  it("a trader session cannot create anyone; the platform owner sees every trader, another administrator only their own", async () => {
    expect((await call("POST", "/admin/traders", { email: email("t"), displayName: "X", active: true }, S.tToken)).status).toBe(403);
    const own = (tok: string) => call("GET", "/admin/traders", undefined, tok).then((x) => (x.json["traders"] as Array<{ id: string; accessCodeState: string; lastSignInAt: string | null }>));
    const mine = await own(S.aToken); expect(mine.find((t) => t.id === S.tUserId)).toMatchObject({ accessCodeState: "ACTIVE" }); expect(mine.find((t) => t.id === S.tUserId)?.lastSignInAt).not.toBeNull();
    expect((await own(S.superToken)).some((t) => t.id === S.tUserId)).toBe(true); expect((await own(S.bToken)).some((t) => t.id === S.tUserId)).toBe(false);
    expect(JSON.stringify(mine)).not.toContain(S.code);
  });
});

describe("D51 revoke, disable, rename and activity", () => {
  it("revoke: only the trader's own administrator (or the owner), with a reason; every session ends; the old code stops working; a second revoke has nothing to revoke", async () => {
    expect((await call("POST", `/admin/traders/${S.tUserId}/access-code/revoke`, { reason: "lost phone" }, S.bToken)).status, "another administrator").toBe(404);
    expect((await call("POST", `/admin/traders/${S.tUserId}/access-code/revoke`, { reason: "lost phone" }, S.tToken)).status, "the trader").toBe(403);
    expect((await call("POST", `/admin/traders/${S.tUserId}/access-code/revoke`, {}, S.aToken)).status, "a reason is required").toBe(422);
    expect((await call("POST", `/admin/traders/${S.tUserId}/access-code/revoke`, { reason: "x" }, S.aToken)).json.reasons).toEqual(["reason:INVALID"]);
    const r = await call("POST", `/admin/traders/${S.tUserId}/access-code/revoke`, { reason: "lost phone" }, S.aToken);
    expect(r.status).toBe(200); expect(r.json).toMatchObject({ status: "REVOKED", sessionsRevoked: 1 });
    expect((await call("GET", "/auth/me", undefined, S.tToken)).status, "signed out at once").toBe(401);
    expect((await call("POST", "/auth/trader-login", { adminId: S.aCode, traderId: S.tId, accessCode: S.code })).status, "the old code").toBe(401);
    expect((await sql("select access_code_hash, access_code_issued_at, is_active from users where id = $1", [S.tUserId]))[0]).toEqual({ access_code_hash: null, access_code_issued_at: null, is_active: true });
    expect((await call("POST", `/admin/traders/${S.tUserId}/access-code/revoke`, { reason: "again" }, S.aToken)).json.reasons).toEqual(["no_code"]);
    const listed = ((await call("GET", "/admin/traders", undefined, S.aToken)).json["traders"] as Array<{ id: string; accessCodeState: string }>).find((t) => t.id === S.tUserId);
    expect(listed?.accessCodeState).toBe("REVOKED");
    // a new code brings sign-in back
    expect((await call("POST", `/admin/traders/${S.tUserId}/access-code`, {}, S.aToken)).status).toBe(200); await waitFor(() => credentialsIn(S.tEmail).accessCode !== S.code);
    S.code = credentialsIn(S.tEmail).accessCode; const t = await call("POST", "/auth/trader-login", { adminId: S.aCode, traderId: S.tId, accessCode: S.code }); expect(t.status).toBe(200); S.tToken = t.json["token"] as string;
  });
  it("rename: the trader's own administrator only, plain text only, audited with the old and new names; the e-mail is not editable", async () => {
    expect((await call("POST", `/admin/traders/${S.tUserId}/profile`, { displayName: "Ravi K." }, S.bToken)).status).toBe(404);
    expect((await call("POST", `/admin/traders/${S.tUserId}/profile`, { displayName: " " }, S.aToken)).json.reasons).toEqual(["displayName:INVALID"]);
    expect((await call("POST", `/admin/traders/${S.tUserId}/profile`, { displayName: "Ravi K.", email: email("x") }, S.aToken)).status, "no e-mail field").toBe(422);
    expect((await call("POST", `/admin/traders/${S.tUserId}/profile`, { displayName: "Ravi K." }, S.aToken)).json).toMatchObject({ displayName: "Ravi K.", changed: true });
    expect((await call("POST", `/admin/traders/${S.tUserId}/profile`, { displayName: "Ravi K." }, S.aToken)).json).toMatchObject({ changed: false });
    expect((await sql("select display_name, email from users where id = $1", [S.tUserId]))[0]).toEqual({ display_name: "Ravi K.", email: S.tEmail });
    expect((await sql("select before_state, after_state from audit_events where entity_id = $1 and event_type = 'trader.profile_updated'", [S.tUserId]))).toEqual([{ before_state: { displayName: "Ravi Created" }, after_state: { displayName: "Ravi K." } }]);
  });
  it("disable: the code is revoked first, then the account suspended; the trader is out at once; re-enabling needs Reactivate and a new code", async () => {
    expect((await call("POST", `/admin/traders/${S.tUserId}/disable`, { reason: "left the desk" }, S.bToken)).status).toBe(404);
    const r = await call("POST", `/admin/traders/${S.tUserId}/disable`, { reason: "left the desk" }, S.aToken);
    expect(r.status).toBe(200); expect(r.json).toMatchObject({ isActive: false, codeRevoked: true });
    expect((await call("GET", "/auth/me", undefined, S.tToken)).status).toBe(401);
    expect((await sql("select is_active, access_code_hash from users where id = $1", [S.tUserId]))[0]).toEqual({ is_active: false, access_code_hash: null });
    expect((await call("POST", `/admin/traders/${S.tUserId}/access-code`, {}, S.aToken)).json.reasons, "a suspended trader gets no code").toEqual(["suspended"]);
    expect((await call("POST", `/admin/traders/${S.tUserId}/active`, { active: true }, S.aToken)).status).toBe(200);
    expect((await call("POST", "/auth/trader-login", { adminId: S.aCode, traderId: S.tId, accessCode: S.code })).status, "reactivated, but the old code was revoked").toBe(401);
    expect((await call("POST", `/admin/traders/${S.tUserId}/access-code`, {}, S.aToken)).status).toBe(200);
  });
  it("activity: the trader's own administrator reads whitelisted facts only (never a code, hash, e-mail or another person's id); another administrator reads nothing", async () => {
    expect((await call("GET", `/admin/traders/${S.tUserId}/activity`, undefined, S.bToken)).status).toBe(404);
    expect((await call("GET", `/admin/traders/${S.tUserId}/activity?limit=500`, undefined, S.aToken)).status).toBe(422);
    const r = await call("GET", `/admin/traders/${S.tUserId}/activity`, undefined, S.aToken); expect(r.status).toBe(200);
    const ev = r.json["events"] as Array<{ type: string; actor: string; facts: Record<string, unknown> }>;
    expect(ev.map((e) => e.type)).toEqual(expect.arrayContaining(["trader.created_by_admin", "trader.access_code_issued", "trader.policy_set", "auth.trader_login", "trader.access_code_revoked", "trader.access_code_rotated", "trader.profile_updated", "auth.active_changed"]));
    expect(ev.filter((e) => e.type === "trader.access_code_revoked").map((e) => [e.actor, e.facts["reason"], e.facts["sessionsRevoked"]])).toEqual([["YOU", "left the desk", 1], ["YOU", "lost phone", 1]]); // newest first: the disable (the session after the new code), then the revoke
    expect(ev.find((e) => e.type === "auth.trader_login")?.actor).toBe("TRADER");
    const all = JSON.stringify(ev); for (const secret of [S.code, hashAccessCode(normaliseAccessCode(S.code)!), S.tEmail, S.aId, S.tUserId, S.bId, "issuedAt", "requestId"]) expect(all, secret).not.toContain(secret);
    for (const e of ev) for (const k of Object.keys(e.facts)) expect(["isActive", "wasActive", "firstIssue", "sessionsRevoked", "version", "reason", "scope", "count", "displayName"]).toContain(k);
    const recentA = (await call("GET", "/admin/trader-activity?limit=50", undefined, S.aToken)).json["events"] as Array<{ traderUserId: string; type: string; name: string }>;
    expect(recentA.some((e) => e.traderUserId === S.tUserId && e.type === "trader.created_by_admin")).toBe(true); expect(recentA.every((e) => e.type !== "auth.trader_login")).toBe(true);
    expect(((await call("GET", "/admin/trader-activity?limit=50", undefined, S.bToken)).json["events"] as unknown[])).toEqual([]);
    expect((await call("GET", "/admin/trader-activity?limit=101", undefined, S.aToken)).status).toBe(422);
  });
});

describe("D52 Access Code expiry and the one-time answer", () => {
  it("a new code may carry a validity in days; the answer carries the code once and its expiry; lists show the expiry, never the code", async () => {
    expect((await call("POST", `/admin/traders/${S.tUserId}/access-code`, { validDays: 0 }, S.aToken)).json.reasons).toEqual(["validDays:INVALID"]);
    expect((await call("POST", `/admin/traders/${S.tUserId}/access-code`, { validDays: 400 }, S.aToken)).json.reasons).toEqual(["validDays:INVALID"]);
    expect((await call("POST", `/admin/traders/${S.tUserId}/access-code`, { validDays: 2, other: 1 }, S.aToken)).status, "unknown field").toBe(422);
    const r = await call("POST", `/admin/traders/${S.tUserId}/access-code`, { validDays: 7 }, S.aToken); expect(r.status).toBe(200);
    await waitFor(() => credentialsIn(S.tEmail).accessCode === r.json["accessCode"]); S.code = credentialsIn(S.tEmail).accessCode;
    expect(r.json["accessCode"]).toBe(S.code); const until = Date.parse(r.json["expiresAt"] as string); expect(until - Date.now()).toBeGreaterThan(6.9 * 86_400_000); expect(until - Date.now()).toBeLessThan(7.1 * 86_400_000);
    expect(outbox.filter((m) => m.to === S.tEmail).at(-1)?.text).toContain("This Access Code works until");
    const listed = ((await call("GET", "/admin/traders", undefined, S.aToken)).json["traders"] as Array<{ id: string; accessCodeState: string; accessCodeExpiresAt: string | null }>).find((t) => t.id === S.tUserId);
    expect(listed).toMatchObject({ accessCodeState: "ACTIVE", accessCodeExpiresAt: new Date(until).toISOString() });
    expect((await call("GET", "/admin/traders", undefined, S.aToken)).raw).not.toContain(S.code);
    const ev = (await call("GET", `/admin/traders/${S.tUserId}/activity`, undefined, S.aToken)).json["events"] as Array<{ type: string; facts: Record<string, unknown> }>;
    expect(ev.find((e) => e.type === "trader.access_code_rotated")?.facts["expiresAt"]).toBeTruthy(); expect(JSON.stringify(ev)).not.toContain(S.code);
    expect((await call("POST", "/auth/trader-login", { adminId: S.aCode, traderId: S.tId, accessCode: S.code })).status, "valid until it expires").toBe(200);
  });
  it("an expired code is refused exactly like a wrong one, and the list says EXPIRED; a code with no expiry clears the old expiry", async () => {
    await sql("update access_code_expiry set expires_at = now() - interval '1 minute' where user_id = $1", [S.tUserId]); // time passing (owner, test only)
    const refused = await call("POST", "/auth/trader-login", { adminId: S.aCode, traderId: S.tId, accessCode: S.code }); expect(refused.status).toBe(401);
    expect(refused.raw).toBe((await call("POST", "/auth/trader-login", { adminId: S.aCode, traderId: S.tId, accessCode: "ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ" })).raw); // the same generic answer
    expect(((await call("GET", "/admin/traders", undefined, S.aToken)).json["traders"] as Array<{ id: string; accessCodeState: string }>).find((t) => t.id === S.tUserId)?.accessCodeState).toBe("EXPIRED");
    const r = await call("POST", `/admin/traders/${S.tUserId}/access-code`, {}, S.aToken); expect(r.json).toMatchObject({ expiresAt: null }); S.code = r.json["accessCode"] as string;
    expect(await sql("select 1 from access_code_expiry where user_id = $1", [S.tUserId])).toEqual([]);
    expect((await call("POST", "/auth/trader-login", { adminId: S.aCode, traderId: S.tId, accessCode: S.code })).status).toBe(200);
    // the door refuses an expiry under an hour or beyond 366 days, even when called directly
    const tooSoon = await runWithSessionCredential(S.aToken, () => rotateAccessCode(appDb, S.aId, S.tUserId, hashAccessCode(normaliseAccessCode(newAccessCode())!), new Date(Date.now() + 10 * 60_000)));
    expect(tooSoon.status).toBe("INVALID");
    const tooFar = await runWithSessionCredential(S.aToken, () => rotateAccessCode(appDb, S.aId, S.tUserId, hashAccessCode(normaliseAccessCode(newAccessCode())!), new Date(Date.now() + 400 * 86_400_000)));
    expect(tooFar.status).toBe("INVALID");
    expect((await call("POST", "/auth/trader-login", { adminId: S.aCode, traderId: S.tId, accessCode: S.code })).status, "a refused door changed nothing").toBe(200);
  });
  it("the expiry table is door-only: no runtime role may read or write it", async () => {
    for (const role of [APP, AUTH]) for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"]) expect((await sql("select has_table_privilege($1, 'public.access_code_expiry', $2) as ok", [role, priv]))[0]?.["ok"], `${role} ${priv}`).toBe(false);
  });
});

describe("D53 the trader's paper portfolio, read-only, for their own administrator", () => {
  it("returns the trader's paper accounts with counts and open positions; another administrator and a trader get nothing; every read is audited", async () => {
    const acct = randomUUID(); await sql("insert into accounts (id, user_id, name, trading_mode, base_currency, is_active) values ($1, $2, 'paper account', 'paper', 'INR', true)", [acct, S.tUserId]);
    const before = Number((await sql("select count(*) as n from audit_events where entity_id = $1 and event_type = 'trader.portfolio_viewed'", [S.tUserId]))[0]?.["n"]);
    const r = await call("GET", `/admin/traders/${S.tUserId}/portfolio`, undefined, S.aToken); expect(r.status).toBe(200);
    expect(r.json["accounts"]).toEqual([expect.objectContaining({ id: acct, name: "paper account", tradingMode: "paper", isActive: true, openPositions: 0, closedPositions: 0, openOrders: 0 })]); expect(r.json["openPositions"]).toEqual([]);
    expect(Number((await sql("select count(*) as n from audit_events where entity_id = $1 and event_type = 'trader.portfolio_viewed'", [S.tUserId]))[0]?.["n"])).toBe(before + 1);
    expect((await call("GET", `/admin/traders/${S.tUserId}/portfolio`, undefined, S.bToken)).status, "another administrator").toBe(404);
    expect((await call("GET", `/admin/traders/${S.tUserId}/portfolio`, undefined, S.tToken)).status, "a trader").toBeGreaterThanOrEqual(401);
    expect((await call("GET", `/admin/traders/${S.tUserId}/portfolio?x=1`, undefined, S.aToken)).status, "unknown parameter").toBe(422);
    expect(await sql("select * from twins_trader_accounts_summary($1, $2)", [S.aId, S.tUserId]), "a door with no bound user returns nothing").toEqual([]);
    expect(Number((await sql("select count(*) as n from audit_events where entity_id = $1 and event_type = 'trader.portfolio_viewed'", [S.tUserId]))[0]?.["n"]), "a refused read is not recorded as a view").toBe(before + 1);
  });
});

describe("D51 database doors", () => {
  it("PUBLIC executes none of them; the runtime role holds exactly the new doors, never the internal helpers", async () => {
    const fns = ["twins_trader_accounts_summary(uuid,uuid)", "twins_trader_open_positions(uuid,uuid,integer)", "twins_admin_create_trader(uuid,uuid,uuid,text,text,text,timestamptz)", "twins_access_code_rotate(uuid,uuid,text,timestamptz)", "twins_access_code_expiries(uuid)", "twins_access_code_revoke(uuid,uuid,text)", "twins_trader_rename(uuid,uuid,text)", "twins_trader_activity(uuid,uuid,integer)", "twins_trader_activity_recent(uuid,integer)"];
    for (const f of fns) { expect((await sql("select has_function_privilege($1, $2::regprocedure, 'EXECUTE') as ok", [APP, `public.${f}`]))[0]?.["ok"], f).toBe(true); expect((await sql("select has_function_privilege($1, $2::regprocedure, 'EXECUTE') as ok", [AUTH, `public.${f}`]))[0]?.["ok"], `auth ${f}`).toBe(false); }
    expect((await sql("select has_function_privilege($1, 'public.twins_activity_facts(jsonb,jsonb,jsonb)'::regprocedure, 'EXECUTE') as ok", [APP]))[0]?.["ok"]).toBe(false);
    expect((await sql("select has_function_privilege($1, 'public.twins_code_expiry_ok(timestamptz)'::regprocedure, 'EXECUTE') as ok", [APP]))[0]?.["ok"]).toBe(false);
    expect(await sql("select p.oid::regprocedure::text as fn from pg_proc p where p.proname in ('twins_admin_create_trader','twins_access_code_revoke','twins_trader_rename','twins_activity_facts','twins_trader_activity','twins_trader_activity_recent','twins_access_code_rotate','twins_access_code_expiries','twins_code_expiry_ok','twins_trader_access_check','twins_trader_accounts_summary','twins_trader_open_positions') and exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')")).toEqual([]);
  });
  it("a door refuses a caller bound to someone else (no HTTP route in between): an administrator cannot act as another, nor revoke another administrator's trader", async () => {
    // the application layer refuses to bind B's session as A before any door runs
    await expect(runWithSessionCredential(S.bToken, () => adminCreateTrader(appDb, S.aId, { requestId: randomUUID(), newUserId: randomUUID(), email: email("forged"), name: "Forged", accessHash: hashAccessCode(normaliseAccessCode(newAccessCode())!), policy: null }))).rejects.toThrow(/does not match/);
    // and each door refuses on its own when no user is bound (called directly, with A's id, from a connection that bound nobody)
    expect((await sql("select r_status from twins_admin_create_trader($1, gen_random_uuid(), gen_random_uuid(), $2, 'Forged', repeat('a', 64), NULL::timestamptz)", [S.aId, email("forged")]))[0]?.["r_status"]).toBe("NOT_FOUND");
    expect((await sql("select r_status from twins_access_code_revoke($1, $2, 'no binding')", [S.aId, S.tUserId]))[0]?.["r_status"]).toBe("NOT_FOUND");
    expect((await sql("select twins_trader_rename($1, $2, 'Forged') as s", [S.aId, S.tUserId]))[0]?.["s"]).toBe("NOT_FOUND");
    expect(await sql("select * from twins_trader_activity($1, $2, 10)", [S.aId, S.tUserId])).toEqual([]);
    expect(await sql("select * from twins_trader_activity_recent($1, 10)", [S.aId])).toEqual([]);
    expect((await runWithSessionCredential(S.bToken, () => revokeAccessCode(appDb, S.bId, S.tUserId, "not mine"))).status).toBe("NOT_FOUND");
    expect((await sql("select access_code_hash is not null as held from users where id = $1", [S.tUserId]))[0]?.["held"]).toBe(true);
  });
});
