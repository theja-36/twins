/**
 * D34-D46 onboarding, account requests, trader sign-in and recovery against REAL PostgreSQL, through the REAL HTTP routes, under the REAL least-privilege roles:
 *   - a FRESH database migrated from zero (so the one-time first-administrator setup starts genuinely open), dropped afterwards;
 *   - the authentication service on a pool logged in as a role built from the ACTUAL infrastructure/staging/auth-role.sql; trader management on a pool logged in as a role built from the ACTUAL app-role.sql;
 *   - the routes wired as apps/api/src/index.ts wires them (session-credential hook, auth routes, trader routes) and the REAL mail templates over an in-memory transport (codes and links are read
 *     from the message text exactly as a person would read them).
 * SYNTHETIC people and addresses. Nothing here contacts a provider.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import Fastify, { type FastifyInstance } from "fastify";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrateWithRetry } from "../../../packages/database/src/migrateRetry";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashAccessCode, hashInvitationCode, hashSetupCode, newInvitationCode, newSetupCode, normaliseAccessCode, normaliseOneTimeCode, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { createDb, decideTraderRequest, issueInvitation, runWithSessionCredential, type Db } from "../../../packages/database/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerTraderRoutes } from "../../../apps/api/src/traderApi";
import { buildTraderOps } from "../../../apps/api/src/traderOps";
import { registerSessionCredentialHook } from "../../../apps/api/src/sessionCredential";
import { createMailer } from "../../../apps/api/src/mail/notifier";
import type { MailMessage, MailTransport } from "../../../apps/api/src/mail/transport";
import { requireTestDatabaseUrl } from "../targetConfig";

const SUFFIX = randomUUID().replace(/-/g, "").slice(0, 10), DBNAME = `twins_onb_${SUFFIX}`, AUTH = `twins_auth_onb_${SUFFIX}`, APP = `twins_app_onb_${SUFFIX}`, PW_ROLE = `p${randomUUID().replace(/-/g, "")}`;
const PW = "correct horse battery staple", PW2 = "a completely different passphrase 2031";
const base = new URL(requireTestDatabaseUrl()), urlFor = (db: string, user?: string, password?: string): string => { const u = new URL(base.toString()); u.pathname = `/${db}`; if (user) { u.username = user; u.password = password ?? ""; } return u.toString(); };
let root: pg.Client, owner: pg.Client, ownerDb: Db, authDb: Db, appDb: Db, app: FastifyInstance;
const outbox: MailMessage[] = [];
const memory: MailTransport = { kind: "outbox", async send(m) { outbox.push(m); } };

const sql = async (q: string, p: unknown[] = []): Promise<Array<Record<string, unknown>>> => (await owner.query(q, p)).rows as Array<Record<string, unknown>>;
const call = async (method: "GET" | "POST", url: string, body?: unknown, token?: string) => {
  const r = await app.inject({ method, url, ...(body !== undefined ? { payload: body as never } : {}), headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: r.statusCode, json: (r.body ? JSON.parse(r.body) : null) as Record<string, unknown> & { reasons?: string[] } };
};
const login = async (email: string, password: string): Promise<string> => { const r = await call("POST", "/auth/login", { email, password }); expect(r.status, `login ${email}`).toBe(200); return r.json["token"] as string; };
const mailTo = (to: string): MailMessage[] => outbox.filter((m) => m.to === to);
const lastCode = (to: string): string => { const t = mailTo(to).filter((m) => /verification code/.test(m.subject)).at(-1)?.text ?? ""; const m = /verification code is:\s+(\d{6})/.exec(t); expect(m, `a code was e-mailed to ${to}`).not.toBeNull(); return m![1]!; };
const waitFor = async (pred: () => boolean): Promise<void> => { for (let i = 0; i < 100 && !pred(); i++) await new Promise((r) => setTimeout(r, 20)); };
const email = (tag: string): string => `${tag}-${randomUUID().slice(0, 8)}@example.com`;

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
  const mailer = createMailer(memory, "http://localhost:3300");
  const auth = new AuthService({ store: sqlAuthStore(authDb), audit: sqlAuditSink(authDb), notifier: mailer, config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
  app = Fastify(); registerSessionCredentialHook(app); registerAuthRoutes(app, { auth }); registerTraderRoutes(app, { auth, ops: buildTraderOps(appDb, mailer) }); await app.ready();
}, 180_000);
afterAll(async () => {
  await app?.close();
  for (const d of [ownerDb, authDb, appDb]) await (d as unknown as { $client?: { end(): Promise<void> } })?.$client?.end().catch(() => undefined);
  await owner?.end().catch(() => undefined);
  await root.query(`drop database if exists ${DBNAME} with (force)`).catch(() => undefined);
  for (const r of [AUTH, APP]) await root.query(`drop role if exists ${r}`).catch(() => undefined);
  await root.end();
}, 60_000);

const S: { superEmail: string; superToken: string; superId: string; superAdminId: string; adminEmail: string; adminToken: string; adminId: string; adminCode: string; bEmail: string; bToken: string; bId: string; bCode: string;
  traderEmail: string; traderId: string; traderUserId: string; traderToken: string; accessCode: string; legacyEmail: string; legacyUserId: string; legacyToken: string } = {} as never;
/** The three sign-in values exactly as the trader reads them in the approval e-mail. */
const credentialsIn = (to: string): { adminId: string; traderId: string; accessCode: string } => {
  const t = mailTo(to).filter((m) => /Access Code|approved/.test(m.subject)).at(-1)?.text ?? "";
  const a = /Admin ID:\s+(ADM-[0-9A-Z]{4}-[0-9A-Z]{4})/.exec(t), tr = /Trader ID:\s+(TRD-[0-9A-Z]{4}-[0-9A-Z]{4})/.exec(t), c = /Access Code:\s+([0-9A-Z]{4}(?:-[0-9A-Z]{4}){5})/.exec(t);
  expect(a && tr && c, `the credentials were e-mailed to ${to}`).toBeTruthy(); return { adminId: a![1]!, traderId: tr![1]!, accessCode: c![1]! };
};
const requestIdFor = async (token: string, mail: string): Promise<string> => (((await call("GET", "/admin/account-requests", undefined, token)).json["requests"] as Array<{ id: string; email: string; status: string }>).find((r) => r.email === mail && r.status === "PENDING_APPROVAL")?.id ?? "");
const traderLogin = (b: Record<string, unknown>) => call("POST", "/auth/trader-login", b);
const issueSetupCode = async (): Promise<string> => { const c = newSetupCode(); expect((await sql("select twins_setup_issue_code($1, now() + interval '30 minutes') as ok", [hashSetupCode(normaliseOneTimeCode(c)!)]))[0]?.["ok"]).toBe(true); return c; }; // the operator's command, as the owner

describe("1. first SUPER_ADMIN setup: one time, operator code, closed afterwards", () => {
  it("is open on an empty platform; refuses without a code, with a wrong code, after five wrong tries; creates the SUPER_ADMIN; then closes for good", async () => {
    expect((await call("GET", "/auth/capabilities")).json).toEqual({ setupOpen: true, emailDelivery: true, emailOutbox: true }); // D48: this server's mail stays in an outbox; a page must never say "sent to you"
    S.superEmail = email("owner");
    expect((await call("POST", "/auth/setup", { setupCode: "AAAA-BBBB-CCCC-DDDD", email: S.superEmail, password: PW })).status).toBe(404); // no code issued yet
    const c1 = await issueSetupCode();
    for (let i = 0; i < 5; i++) expect((await call("POST", "/auth/setup", { setupCode: newSetupCode(), email: S.superEmail, password: PW })).status).toBe(404);
    expect((await call("POST", "/auth/setup", { setupCode: c1, email: S.superEmail, password: PW })).status, "the right code after five wrong tries").toBe(404);
    const c2 = await issueSetupCode(); // a new code from the operator resets the tries
    const weak = await call("POST", "/auth/setup", { setupCode: c2, email: S.superEmail, password: "short" }); expect(weak.status).toBe(422); expect(weak.json.reasons).toContain("at least 12 characters"); // D46
    expect((await call("POST", "/auth/setup", { setupCode: c2, email: S.superEmail, password: PW, role: "TRADER" })).status, "an unknown field is refused, not ignored").toBe(422);
    const ok = await call("POST", "/auth/setup", { setupCode: c2.toLowerCase().replace(/-/g, " "), email: S.superEmail, password: PW, displayName: "Platform Owner" });
    expect(ok.status).toBe(201); expect(ok.json["email"]).toBe(S.superEmail);
    S.superToken = await login(S.superEmail, PW);
    const me = await call("GET", "/auth/me", undefined, S.superToken); S.superId = (me.json["user"] as { id: string }).id;
    expect(me.json).toMatchObject({ user: { role: "ADMIN" }, profile: { superAdmin: true, traderId: null, signIn: "EMAIL" } }); S.superAdminId = (me.json["profile"] as { adminId: string }).adminId;
    expect(S.superAdminId).toMatch(/^ADM-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/); // D45: the owner gets an Admin ID too
    // closed for good
    expect((await call("GET", "/auth/capabilities")).json["setupOpen"]).toBe(false);
    expect((await sql("select twins_setup_issue_code($1, now() + interval '30 minutes') as ok", [hashSetupCode(normaliseOneTimeCode(newSetupCode())!)]))[0]?.["ok"]).toBe(false);
    expect((await call("POST", "/auth/setup", { setupCode: c2, email: email("late"), password: PW })).status).toBe(404);
    await expect(sql("update platform_setup set completed_at = null, completed_user_id = null where id = 1")).rejects.toThrow(/cannot be reopened/);
    await expect(sql("delete from platform_setup")).rejects.toThrow(/never deleted/);
    // even if every administrator were gone, the owner-run bootstrap path stays closed (the door refuses an ADMIN without an actor once setup completed)
    await expect(sql("select twins_create_user($1, 'scrypt$x', null, 'ADMIN', null)", [email("boot")])).rejects.toThrow(/already exists/);
    expect((await sql("select event_type from audit_events where event_type like 'auth.setup%' order by created_at")).map((r) => r["event_type"])).toEqual(["auth.setup_code_issued", ...Array(5).fill("auth.setup_code_refused"), "auth.setup_code_issued", "auth.setup_completed"]);
  });
});

describe("2. administrator accounts (D45): name, e-mail, a 12+ password and the e-mail code; the owner approves, or pre-authorized the e-mail; never a platform owner", () => {
  it("the owner pre-authorizes an e-mail; that person asks, confirms the code, and is an active ADMIN at once with an Admin ID e-mailed; they cannot manage administrators", async () => {
    S.adminEmail = email("admin");
    const inv = await call("POST", "/admin/administrators/invitations", { email: S.adminEmail, displayName: "Second Admin", expiresInHours: 24, sendEmail: true }, S.superToken);
    expect(inv.status).toBe(200); expect(inv.json["invitation"]).toMatchObject({ email: S.adminEmail, role: "ADMIN" }); expect(inv.json).not.toHaveProperty("invitationCode"); // no code: the person confirms their own e-mail
    expect(inv.json["delivery"]).toEqual({ channel: "LOCAL_OUTBOX", sent: true }); expect(inv.json["note"]).toMatch(/local outbox only: it has NOT reached/); // an outbox is never reported as delivered
    expect(mailTo(S.adminEmail)[0]?.text).toContain("http://localhost:3300/register#as=admin");
    expect((await call("POST", "/auth/account-requests/admin", { displayName: "Second Admin", email: S.adminEmail, password: "elevenchars" })).json.reasons).toContain("at least 12 characters");
    expect((await call("POST", "/auth/account-requests/admin", { displayName: "Second Admin", email: S.adminEmail, password: PW, role: "SUPER_ADMIN" })).status, "a role field is refused, not ignored").toBe(422);
    const start = await call("POST", "/auth/account-requests/admin", { displayName: "Second Admin", email: S.adminEmail, password: PW });
    expect(start.status).toBe(202); expect(start.json["emailHint"]).toMatch(/^a\*+@example\.com$/);
    const id = start.json["requestId"] as string, code = lastCode(S.adminEmail);
    expect(JSON.stringify(await sql("select * from account_requests where id = $1", [id]))).not.toContain(code); // only a salted hash of the code is stored
    expect((await call("POST", "/auth/login", { email: S.adminEmail, password: PW })).status, "nothing to sign in with before the code").toBe(401);
    const wrong = await call("POST", `/auth/account-requests/admin/${id}/verify`, { code: code === "000000" ? "111111" : "000000" }); expect(wrong.status).toBe(422); expect(wrong.json.reasons).toEqual(["code:WRONG"]);
    const done = await call("POST", `/auth/account-requests/admin/${id}/verify`, { code }); expect(done.status).toBe(200);
    expect(done.json).toMatchObject({ status: "ACTIVE" }); S.adminCode = done.json["adminId"] as string; expect(S.adminCode).toMatch(/^ADM-/); expect(S.adminCode).not.toBe(S.superAdminId);
    await waitFor(() => mailTo(S.adminEmail).some((m) => /administrator account is active/.test(m.subject))); expect(mailTo(S.adminEmail).find((m) => /is active/.test(m.subject))!.text).toContain(S.adminCode);
    S.adminToken = await login(S.adminEmail, PW);
    const me = await call("GET", "/auth/me", undefined, S.adminToken); S.adminId = (me.json["user"] as { id: string }).id;
    expect(me.json).toMatchObject({ user: { role: "ADMIN" }, profile: { superAdmin: false, emailVerified: true, adminId: S.adminCode, traderId: null } });
    expect((await sql("select approved_via, password_hash, verify_hash from account_requests where id = $1", [id]))[0]).toEqual({ approved_via: "OWNER_INVITATION", password_hash: null, verify_hash: null }); // nothing secret stays on the request
    // an ordinary administrator cannot see or authorize administrators, over HTTP or at the database door
    expect((await call("POST", "/admin/administrators/invitations", { email: email("x") }, S.adminToken)).status).toBe(403);
    expect((await call("GET", "/admin/administrators", undefined, S.adminToken)).status).toBe(403);
    const refused = await runWithSessionCredential(S.adminToken, () => issueInvitation(appDb, S.adminId, { email: email("x"), displayName: null, role: "ADMIN", codeHash: hashInvitationCode(normaliseOneTimeCode(newInvitationCode())!), expiresAt: new Date(Date.now() + 86_400_000) }));
    expect(refused, "the door refuses an ADMIN invitation from a non-owner").toBeNull();
    const list = await call("GET", "/admin/administrators", undefined, S.superToken);
    expect((list.json["administrators"] as Array<{ email: string; superAdmin: boolean; adminId: string }>).map((a) => [a.email, a.superAdmin, a.adminId])).toEqual([[S.superEmail, true, S.superAdminId], [S.adminEmail, false, S.adminCode]]);
    expect((list.json["invitations"] as Array<{ status: string }>)[0]?.status).toBe("ACCEPTED");
  });
  it("without a pre-authorization the request waits for the owner (it cannot sign in); an ordinary administrator cannot decide it; the owner approves; a rejected request creates nothing", async () => {
    const ask = async (who: string): Promise<string> => { const s = await call("POST", "/auth/account-requests/admin", { displayName: who, email: who, password: PW }); expect(s.status).toBe(202); const v = await call("POST", `/auth/account-requests/admin/${s.json["requestId"]}/verify`, { code: lastCode(who) }); expect(v.json).toMatchObject({ status: "PENDING_APPROVAL", adminId: null }); return s.json["requestId"] as string; };
    S.bEmail = email("adminb"); const idB = await ask(S.bEmail);
    expect((await call("POST", "/auth/login", { email: S.bEmail, password: PW })).status, "a pending administrator cannot sign in").toBe(401);
    expect((await call("POST", `/admin/account-requests/${idB}/approve`, { kind: "ADMIN" }, S.adminToken)).status, "only the platform owner decides").toBe(403);
    expect(((await call("GET", "/admin/account-requests", undefined, S.adminToken)).json["requests"] as Array<{ id: string }>).map((r) => r.id)).not.toContain(idB);
    const ok = await call("POST", `/admin/account-requests/${idB}/approve`, { kind: "ADMIN" }, S.superToken); expect(ok.status).toBe(200); expect(ok.json).toMatchObject({ status: "APPROVED", adminId: expect.stringMatching(/^ADM-/) }); S.bCode = ok.json["adminId"] as string;
    expect((await call("POST", `/admin/account-requests/${idB}/approve`, { kind: "ADMIN" }, S.superToken)).status, "decided once").toBe(409);
    S.bToken = await login(S.bEmail, PW); S.bId = ((await call("GET", "/auth/me", undefined, S.bToken)).json["user"] as { id: string }).id;
    expect(((await call("GET", "/auth/me", undefined, S.bToken)).json["user"] as { role: string }).role).toBe("ADMIN");
    const no = email("adminno"), idNo = await ask(no);
    expect((await call("POST", `/admin/account-requests/${idNo}/reject`, { kind: "ADMIN" }, S.superToken)).status, "a reason is required").toBe(422);
    const rej = await call("POST", `/admin/account-requests/${idNo}/reject`, { kind: "ADMIN", reason: "not on the team" }, S.superToken); expect(rej.json).toMatchObject({ status: "REJECTED" });
    expect((await sql("select count(*)::int as n from users where email = $1", [no]))[0]?.["n"]).toBe(0); expect((await call("POST", "/auth/login", { email: no, password: PW })).status).toBe(401);
    expect((await sql("select event_type, actor_id from audit_events where entity_id = $1::uuid order by created_at", [idNo])).map((r) => r["event_type"])).toEqual(expect.arrayContaining(["admin.request_rejected"]));
    // a duplicate request answers like a new one, creates nothing, and tells the address owner
    const dup = await call("POST", "/auth/account-requests/admin", { displayName: "Again", email: S.bEmail, password: PW }); expect(dup.status).toBe(202);
    await waitFor(() => mailTo(S.bEmail).some((m) => /About your TWINS account request/.test(m.subject))); expect(Number((await sql("select count(*)::int as n from users where email = $1", [S.bEmail]))[0]?.["n"])).toBe(1);
  });
  it("D48 (0076): an unverified request never locks the address: starting again replaces it with a new code; the old request, its code and its resend stop working; audited; a waiting request is still a duplicate", async () => {
    const who = email("again"), first = await call("POST", "/auth/account-requests/admin", { displayName: "Again", email: who, password: PW }); expect(first.status).toBe(202);
    const id1 = first.json["requestId"] as string, code1 = lastCode(who);
    // the browser tab is closed (its request id is lost); ten minutes later the code has expired and the person starts again with the same address
    await sql("update account_requests set verify_expires_at = now() - interval '1 second', verify_last_sent_at = now() - interval '11 minutes' where id = $1", [id1]);
    expect((await call("POST", `/auth/account-requests/admin/${id1}/verify`, { code: code1 })).status, "an expired code is refused").toBe(404);
    const second = await call("POST", "/auth/account-requests/admin", { displayName: "Again", email: who, password: PW2 }); expect(second.status).toBe(202);
    const id2 = second.json["requestId"] as string, code2 = lastCode(who);
    expect(mailTo(who).map((m) => m.subject.replace(/\d{6}/, "<code>")), "a new code, never the 'already has a request' notice").toEqual(["Your TWINS verification code: <code>", "Your TWINS verification code: <code>"]);
    expect(await sql("select id, status, password_hash is null as pw_gone, verify_hash is null as code_gone from account_requests where email = $1 order by created_at", [who])).toEqual([{ id: id1, status: "EXPIRED", pw_gone: true, code_gone: true }, { id: id2, status: "PENDING_VERIFICATION", pw_gone: false, code_gone: false }]);
    expect((await sql("select after_state from audit_events where event_type = 'account.request_closed' and entity_id = $1::uuid", [id1])).map((r) => r["after_state"])).toEqual([{ reason: "replaced", by: id2 }]);
    expect((await call("POST", `/auth/account-requests/admin/${id1}/resend`, {})).status, "the replaced request cannot be revived").toBe(404);
    if (code1 !== code2) expect((await call("POST", `/auth/account-requests/admin/${id2}/verify`, { code: code1 })).status, "the old code never confirms the new request").toBe(422);
    const v = await call("POST", `/auth/account-requests/admin/${id2}/verify`, { code: code2 }); expect(v.status).toBe(200);
    expect(v.json).toMatchObject({ status: "PENDING_APPROVAL", adminId: null }); expect(v.json["next"]).toMatch(/not active yet/);
    expect((await call("POST", "/auth/login", { email: who, password: PW2 })).status, "confirmed but not approved: nothing to sign in with").toBe(401);
    // waiting for the owner: a further request is a duplicate (the same answer; the address owner is told) and replaces nothing
    const third = await call("POST", "/auth/account-requests/admin", { displayName: "Again", email: who, password: PW }); expect(third.status).toBe(202);
    await waitFor(() => mailTo(who).some((m) => /About your TWINS account request/.test(m.subject)));
    expect((await sql("select status from account_requests where email = $1 order by created_at", [who])).map((r) => r["status"])).toEqual(["EXPIRED", "PENDING_APPROVAL"]);
    // the owner approves: the administrator signs in with the password chosen in the request that was confirmed (not the replaced one)
    expect((await call("POST", `/admin/account-requests/${id2}/approve`, { kind: "ADMIN" }, S.superToken)).status).toBe(200);
    expect((await call("POST", "/auth/login", { email: who, password: PW })).status, "the replaced request's password is gone").toBe(401);
    const t = await login(who, PW2); expect(((await call("GET", "/auth/me", undefined, t)).json["user"] as { role: string }).role).toBe("ADMIN");
  });
  it("D48 (0076): a trader request is blocked by an unverified administrator request only while its code works; a dead one is closed and the trader request goes to that administrator", async () => {
    const who = email("switch"), a = await call("POST", "/auth/account-requests/admin", { displayName: "Switch", email: who, password: PW }); expect(a.status).toBe(202);
    const idA = a.json["requestId"] as string;
    expect((await call("POST", "/auth/account-requests/trader", { adminId: S.superAdminId, displayName: "Switch", email: who })).status).toBe(202);
    expect((await sql("select kind, status from account_requests where email = $1 order by created_at", [who]))).toEqual([{ kind: "ADMIN", status: "PENDING_VERIFICATION" }]); // a live code holds the address
    await sql("update account_requests set verify_expires_at = now() - interval '1 second' where id = $1", [idA]);
    expect((await call("POST", "/auth/account-requests/trader", { adminId: S.superAdminId, displayName: "Switch", email: who })).status).toBe(202);
    expect((await sql("select kind, status, password_hash is null as pw_gone from account_requests where email = $1 order by created_at", [who]))).toEqual([{ kind: "ADMIN", status: "EXPIRED", pw_gone: true }, { kind: "TRADER", status: "PENDING_APPROVAL", pw_gone: true }]);
    expect((await sql("select after_state from audit_events where event_type = 'account.request_closed' and entity_id = $1::uuid", [idA]))[0]?.["after_state"]).toMatchObject({ reason: "code_expired" });
    expect(await requestIdFor(S.superToken, who), "it reached the owner's queue as a trader request").not.toBe("");
  });
});

describe("3. trader account requests (D44) and approval (D43)", () => {
  it("a valid Admin ID creates a PENDING_APPROVAL request for THAT administrator; nothing is activated and no Trader ID or Access Code exists; an invalid or suspended Admin ID is refused plainly", async () => {
    S.traderEmail = email("trader");
    for (const bad of [{ adminId: "ADM-0000-0000" }, { adminId: "TRD-4K7Q-9ZXM" }, { adminId: "nonsense!" }]) { const r = await call("POST", "/auth/account-requests/trader", { ...bad, displayName: "First Trader", email: S.traderEmail }); expect(r.status, JSON.stringify(bad)).toBe(404); expect(r.json.reasons).toEqual(["admin_id_unknown"]); }
    for (const extra of [{ role: "ADMIN" }, { password: PW }, { traderId: "TRD-4K7Q-9ZXM" }]) expect((await call("POST", "/auth/account-requests/trader", { adminId: S.adminCode, displayName: "First Trader", email: S.traderEmail, ...extra })).status, JSON.stringify(extra)).toBe(422);
    expect(Number((await sql("select count(*)::int as n from account_requests where email = $1", [S.traderEmail]))[0]?.["n"])).toBe(0);
    const ok = await call("POST", "/auth/account-requests/trader", { adminId: S.adminCode.toLowerCase().replace(/-/g, " "), displayName: "First Trader", email: S.traderEmail.toUpperCase() }); // forgiving input
    expect(ok.status).toBe(202); expect(ok.json).toMatchObject({ status: "PENDING_APPROVAL" });
    const row = (await sql("select kind, status, admin_user_id, user_id, display_name from account_requests where email = $1", [S.traderEmail]))[0];
    expect(row).toEqual({ kind: "TRADER", status: "PENDING_APPROVAL", admin_user_id: S.adminId, user_id: null, display_name: "First Trader" });
    expect(Number((await sql("select count(*)::int as n from users where email = $1", [S.traderEmail]))[0]?.["n"])).toBe(0); // no account, so no Trader ID and no Access Code
    expect((await sql("select event_type from audit_events where event_type = 'trader.request_created' and entity_id = (select id from account_requests where email = $1)", [S.traderEmail]))).toHaveLength(1);
    // a suspended administrator's Admin ID is refused
    const susp = email("adminsusp"); await call("POST", "/admin/administrators/invitations", { email: susp }, S.superToken); const ss = await call("POST", "/auth/account-requests/admin", { displayName: "S", email: susp, password: PW });
    const sv = await call("POST", `/auth/account-requests/admin/${ss.json["requestId"]}/verify`, { code: lastCode(susp) }), suspCode = sv.json["adminId"] as string, suspId = (await sql("select id from users where email = $1", [susp]))[0]!["id"] as string;
    expect((await call("POST", `/admin/users/${suspId}/active`, { active: false }, S.superToken)).status).toBe(204);
    expect((await call("POST", "/auth/account-requests/trader", { adminId: suspCode, displayName: "X", email: email("x") })).json.reasons).toEqual(["admin_id_unknown"]);
  });
  it("the request appears ONLY in that administrator's queue; a pending request cannot sign in; another administrator, a trader or nobody cannot decide it", async () => {
    const reqId = await requestIdFor(S.adminToken, S.traderEmail); expect(reqId).toMatch(/^[0-9a-f-]{36}$/);
    for (const t of [S.bToken, S.superToken]) expect(((await call("GET", "/admin/account-requests", undefined, t)).json["requests"] as Array<{ id: string }>).map((r) => r.id), "not in another administrator's queue").not.toContain(reqId);
    expect((await traderLogin({ adminId: S.adminCode, traderId: "TRD-AAAA-BBBB", accessCode: "ABCD-EFGH-JKMN-PQRS-TVWX-YZ23" })).status).toBe(401);
    expect((await call("POST", "/auth/login", { email: S.traderEmail, password: PW })).status).toBe(401);
    expect((await call("POST", `/admin/account-requests/${reqId}/approve`, { kind: "TRADER" }, S.bToken)).status, "another administrator").toBe(404);
    expect((await call("POST", `/admin/account-requests/${reqId}/approve`, { kind: "TRADER" }, S.superToken)).status, "not even the owner decides another administrator's trader").toBe(404);
    expect((await call("POST", `/admin/account-requests/${reqId}/approve`, { kind: "TRADER" })).status, "nobody").toBe(401);
    const door = await runWithSessionCredential(S.bToken, () => decideTraderRequest(appDb, S.bId, reqId, { approve: true, reason: null, newUserId: randomUUID(), accessHash: "a".repeat(64) }));
    expect(door.status, "the database door refuses too").toBe("NOT_FOUND");
    expect((await sql("select status from account_requests where id = $1", [reqId]))[0]?.["status"]).toBe("PENDING_APPROVAL");
  });
  it("approval creates the account, a unique Trader ID and an Access Code, e-mails all three (the response never carries the code), stores only a hash, and audits it; a second approval does nothing", async () => {
    const reqId = await requestIdFor(S.adminToken, S.traderEmail), r = await call("POST", `/admin/account-requests/${reqId}/approve`, { kind: "TRADER" }, S.adminToken);
    expect(r.status).toBe(200); expect(r.json).toMatchObject({ status: "APPROVED", traderId: expect.stringMatching(/^TRD-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/), delivery: { channel: "LOCAL_OUTBOX", sent: true } });
    expect(r.json["note"]).toMatch(/local outbox only: it has NOT reached/);
    const c = credentialsIn(S.traderEmail); S.traderId = c.traderId; S.accessCode = c.accessCode;
    expect(c).toMatchObject({ adminId: S.adminCode, traderId: r.json["traderId"] }); expect(r.json["accessCode"], "D52: the approving administrator's answer carries the code once, equal to the e-mailed one").toBe(c.accessCode); expect(JSON.stringify(r.json)).not.toContain(hashAccessCode(normaliseAccessCode(c.accessCode)!));
    const u = (await sql("select id, role, is_active, trader_code, owner_admin_id, access_code_hash, password_hash from users where email = $1", [S.traderEmail]))[0]!; S.traderUserId = u["id"] as string;
    expect(u).toMatchObject({ role: "TRADER", is_active: true, trader_code: c.traderId, owner_admin_id: S.adminId, access_code_hash: hashAccessCode(normaliseAccessCode(c.accessCode)!), password_hash: "!access-code-only" });
    for (const t of ["users", "account_requests", "audit_events"]) { const dump = JSON.stringify(await sql(`select * from ${t}`)); expect(dump, t).not.toContain(c.accessCode); expect(dump, t).not.toContain(c.accessCode.replace(/-/g, "")); }
    const ev = await sql("select event_type, actor_id from audit_events where event_type in ('trader.request_approved', 'trader.access_code_issued') and (entity_id = $1::uuid or entity_id = $2::uuid) order by created_at", [reqId, S.traderUserId]);
    expect(ev.map((e) => [e["event_type"], e["actor_id"]])).toEqual([["trader.request_approved", S.adminId], ["trader.access_code_issued", S.adminId]]);
    const again = await call("POST", `/admin/account-requests/${reqId}/approve`, { kind: "TRADER" }, S.adminToken); expect(again.status).toBe(409); expect(again.json.reasons).toEqual(["not_pending"]);
    expect(Number((await sql("select count(*)::int as n from users where email = $1", [S.traderEmail]))[0]?.["n"])).toBe(1);
    expect(mailTo(S.traderEmail).filter((m) => /approved/.test(m.subject))).toHaveLength(1); // credentials issued once
  });
  it("trader sign-in needs all three values, for an ACTIVE trader of THAT administrator; every refusal is the same; another administrator's Admin ID fails; no password path exists", async () => {
    const ok = { adminId: S.adminCode, traderId: S.traderId, accessCode: S.accessCode };
    for (const k of ["adminId", "traderId", "accessCode"] as const) { const b: Record<string, string> = { ...ok }; delete b[k]; expect((await traderLogin(b)).status, `without ${k}`).toBe(422); }
    const answers = [await traderLogin({ ...ok, accessCode: S.accessCode.replace(/^..../, "ZZZZ") }), await traderLogin({ ...ok, traderId: "TRD-AAAA-BBBB" }), await traderLogin({ ...ok, adminId: S.bCode }), await traderLogin({ ...ok, adminId: S.superAdminId })];
    for (const a of answers) { expect(a.status).toBe(401); expect(a.json).toEqual(answers[0]!.json); }
    const s = await traderLogin({ adminId: S.adminCode.toLowerCase(), traderId: S.traderId.replace(/-/g, "").toLowerCase(), accessCode: S.accessCode.toLowerCase().replace(/-/g, " ") }); expect(s.status).toBe(200); S.traderToken = s.json["token"] as string;
    const me = await call("GET", "/auth/me", undefined, S.traderToken);
    expect(me.json).toMatchObject({ user: { role: "TRADER", displayName: "First Trader" }, profile: { traderId: S.traderId, traderAdminId: S.adminCode, adminId: null, emailVerified: true, superAdmin: false, signIn: "ACCESS_CODE" } });
    expect((await call("POST", "/auth/login", { email: S.traderEmail, password: "!access-code-only" })).status, "the placeholder is no password").toBe(401);
    const before = outbox.length; await call("POST", "/auth/password/forgot", { email: S.traderEmail }); await new Promise((r) => setTimeout(r, 150));
    expect(outbox.slice(before).filter((m) => m.to === S.traderEmail), "no reset link for an Access Code account").toEqual([]);
    expect((await call("POST", "/auth/change-password", { currentPassword: "!access-code-only", newPassword: PW2 }, S.traderToken)).status).toBe(401);
    expect((await sql("select event_type from audit_events where event_type like 'auth.trader_login%' order by created_at")).map((r) => r["event_type"])).toEqual([...Array(5).fill("auth.trader_login_failed"), "auth.trader_login"]);
  });
  it("five failures lock a Trader ID (even the right code is refused, with the same answer as other lockouts); a suspended trader cannot sign in", async () => {
    const r2 = email("lockme"); await call("POST", "/auth/account-requests/trader", { adminId: S.adminCode, displayName: "Lock Me", email: r2 }); await call("POST", `/admin/account-requests/${await requestIdFor(S.adminToken, r2)}/approve`, { kind: "TRADER" }, S.adminToken);
    const c = credentialsIn(r2);
    for (let i = 0; i < 5; i++) expect((await traderLogin({ ...c, accessCode: c.accessCode.replace(/^..../, "ZZZZ") })).status).toBe(401);
    expect((await traderLogin(c)).status, "locked").toBe(403);
    expect((await sql("select count(*)::int as n from audit_events where event_type = 'auth.trader_login_locked'"))[0]?.["n"]).toBeGreaterThanOrEqual(1);
    const id = (await sql("select id from users where email = $1", [r2]))[0]!["id"] as string; await sql("delete from auth_login_failures"); // the operator clears the lockout (as the lockout window would)
    expect((await call("POST", `/admin/traders/${id}/active`, { active: false }, S.adminToken)).status).toBe(200);
    expect((await traderLogin(c)).status, "suspended").toBe(401);
  });
  it("a rejected request creates nothing and cannot be approved later; duplicates answer like new requests and create nothing", async () => {
    const no = email("rejected"); await call("POST", "/auth/account-requests/trader", { adminId: S.adminCode, displayName: "No Thanks", email: no }); const id = await requestIdFor(S.adminToken, no);
    expect((await call("POST", `/admin/account-requests/${id}/reject`, { kind: "TRADER", reason: "x" }, S.adminToken)).status, "a real reason").toBe(422);
    expect((await call("POST", `/admin/account-requests/${id}/reject`, { kind: "TRADER", reason: "not mine to decide" }, S.bToken)).status, "not their request").toBe(404);
    const rej = await call("POST", `/admin/account-requests/${id}/reject`, { kind: "TRADER", reason: "not on the desk" }, S.adminToken); expect(rej.json).toMatchObject({ status: "REJECTED" });
    expect((await call("POST", `/admin/account-requests/${id}/approve`, { kind: "TRADER" }, S.adminToken)).status).toBe(409);
    expect(Number((await sql("select count(*)::int as n from users where email = $1", [no]))[0]?.["n"])).toBe(0);
    await waitFor(() => mailTo(no).length > 0); expect(mailTo(no).map((m) => m.subject)).toEqual(["Your TWINS account request"]); expect(mailTo(no)[0]!.text).toContain("was not approved");
    expect(((await call("GET", "/admin/account-requests", undefined, S.adminToken)).json["requests"] as Array<{ id: string; status: string; reason: string }>).find((r) => r.id === id)).toMatchObject({ status: "REJECTED", reason: "not on the desk" });
    expect((await sql("select actor_id from audit_events where event_type = 'trader.request_rejected' and entity_id = $1::uuid", [id]))[0]?.["actor_id"]).toBe(S.adminId);
    // duplicates: an e-mail that has an account, or an open request, gets the same answer and nothing new
    const open = email("open"); const first = await call("POST", "/auth/account-requests/trader", { adminId: S.adminCode, displayName: "Open", email: open });
    for (const e of [open, S.traderEmail, S.adminEmail]) { const d = await call("POST", "/auth/account-requests/trader", { adminId: S.bCode, displayName: "Dup", email: e }); expect(d.status).toBe(202); expect(d.json).toEqual(first.json); }
    expect(Number((await sql("select count(*)::int as n from account_requests where email = $1", [open]))[0]?.["n"])).toBe(1);
    await waitFor(() => mailTo(S.traderEmail).some((m) => /About your TWINS account request/.test(m.subject))); expect(mailTo(open).some((m) => /About your TWINS account request/.test(m.subject))).toBe(true);
  });
  it("concurrent approvals of one request create exactly one account and issue credentials once; Trader IDs and Admin IDs cannot collide", async () => {
    const e = email("race"); await call("POST", "/auth/account-requests/trader", { adminId: S.adminCode, displayName: "Race", email: e }); const id = await requestIdFor(S.adminToken, e);
    const results = await Promise.all(Array.from({ length: 8 }, () => call("POST", `/admin/account-requests/${id}/approve`, { kind: "TRADER" }, S.adminToken)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1); expect(results.filter((r) => r.status !== 200).every((r) => r.status === 409)).toBe(true);
    expect(Number((await sql("select count(*)::int as n from users where email = $1", [e]))[0]?.["n"])).toBe(1);
    await waitFor(() => mailTo(e).length > 0); await new Promise((r) => setTimeout(r, 100)); expect(mailTo(e).filter((m) => /approved/.test(m.subject))).toHaveLength(1);
    const codes = await sql("select trader_code from users where trader_code is not null"); expect(new Set(codes.map((r) => r["trader_code"])).size).toBe(codes.length);
    await expect(sql("update users set trader_code = $1 where email = $2", [S.traderId, e])).rejects.toThrow(/unique|duplicate/i);
    await expect(sql("update users set admin_code = $1 where id = $2", [S.adminCode, S.bId])).rejects.toThrow(/unique|duplicate/i);
    await expect(sql("delete from account_requests where id = $1", [id])).rejects.toThrow();
  });
  it("a new Access Code: only the trader's own administrator (or the owner) issues it; the old code and every session stop working; the new code reaches only the e-mail; audited", async () => {
    expect((await call("POST", `/admin/traders/${S.traderUserId}/access-code`, {}, S.bToken)).status, "another administrator").toBe(404);
    expect((await call("POST", `/admin/traders/${S.traderUserId}/access-code`, {}, S.traderToken)).status, "the trader").toBe(403);
    const r = await call("POST", `/admin/traders/${S.traderUserId}/access-code`, {}, S.adminToken);
    expect(r.status).toBe(200); expect(r.json).toMatchObject({ status: "ISSUED", traderId: S.traderId, delivery: { channel: "LOCAL_OUTBOX", sent: true } });
    const fresh = credentialsIn(S.traderEmail); expect(fresh.traderId).toBe(S.traderId); expect(fresh.accessCode).not.toBe(S.accessCode); expect(r.json["accessCode"], "D52: the issuing answer carries the new code once").toBe(fresh.accessCode); expect(JSON.stringify(r.json)).not.toContain(S.accessCode);
    expect(mailTo(S.traderEmail).at(-1)!.subject).toBe("Your new TWINS Access Code");
    expect((await call("GET", "/auth/me", undefined, S.traderToken)).status, "signed out everywhere").toBe(401);
    expect((await traderLogin({ adminId: S.adminCode, traderId: S.traderId, accessCode: S.accessCode })).status, "the old code").toBe(401);
    const s = await traderLogin({ adminId: S.adminCode, traderId: S.traderId, accessCode: fresh.accessCode }); expect(s.status).toBe(200); S.traderToken = s.json["token"] as string; S.accessCode = fresh.accessCode;
    expect((await sql("select actor_id from audit_events where event_type = 'trader.access_code_rotated' and entity_id = $1::uuid", [S.traderUserId]))[0]?.["actor_id"]).toBe(S.adminId);
    expect((await call("POST", `/admin/traders/${S.traderUserId}/access-code`, {}, S.superToken)).status, "the platform owner may").toBe(200);
    S.accessCode = credentialsIn(S.traderEmail).accessCode; S.traderToken = (await traderLogin({ adminId: S.adminCode, traderId: S.traderId, accessCode: S.accessCode })).json["token"] as string;
  });
  it("an administrator manages only their own traders: another administrator cannot list, suspend, set a policy for, group or end the sessions of them", async () => {
    const pol = { signalsEnabled: true, sources: null, underlyings: ["NIFTY"], maxRiskPct: "1", maxDailyLoss: "5000", maxLots: 2, paperAllowed: true, note: "first ceiling", maxCapital: "250000" };
    expect(((await call("GET", "/admin/traders", undefined, S.bToken)).json["traders"] as Array<{ id: string }>).map((t) => t.id)).not.toContain(S.traderUserId);
    expect(((await call("GET", "/admin/traders", undefined, S.adminToken)).json["traders"] as Array<{ id: string; traderId: string; adminId: string; accessCodeIssuedAt: string | null }>).find((t) => t.id === S.traderUserId)).toMatchObject({ traderId: S.traderId, adminId: S.adminCode, accessCodeIssuedAt: expect.any(String) });
    expect((await call("POST", `/admin/traders/${S.traderUserId}/policy`, pol, S.bToken)).status).toBe(404);
    expect((await call("GET", `/admin/traders/${S.traderUserId}/policy`, undefined, S.bToken)).status).toBe(404);
    expect((await call("POST", `/admin/traders/${S.traderUserId}/active`, { active: false }, S.bToken)).status).toBe(404);
    expect((await call("POST", `/admin/users/${S.traderUserId}/sessions/revoke`, {}, S.bToken)).status).toBe(404);
    const g = await call("POST", "/admin/trader-groups", { name: `B desk ${SUFFIX}` }, S.bToken); expect(g.status).toBe(200);
    const gm = await call("POST", `/admin/trader-groups/${g.json["id"]}/members`, { memberId: S.traderUserId, add: true }, S.bToken); expect(gm.status, JSON.stringify(gm.json)).toBe(404);
    expect((await call("GET", "/auth/me", undefined, S.traderToken)).status, "nothing B tried reached the trader").toBe(200);
    const ga = await call("POST", "/admin/trader-groups", { name: `A desk ${SUFFIX}` }, S.adminToken), add = await call("POST", `/admin/trader-groups/${ga.json["id"]}/members`, { memberId: S.traderUserId, add: true }, S.adminToken);
    expect(add.status, JSON.stringify(add.json)).toBe(200); // the real route takes "memberId" (a "userId" body field is refused everywhere as an identity spoof)
    expect((await call("POST", `/admin/trader-groups/${ga.json["id"]}/members`, { userId: S.traderUserId, add: true }, S.adminToken)).status).toBe(422);
    expect((await call("POST", `/admin/traders/${S.traderUserId}/policy`, pol, S.adminToken)).status).toBe(200);
    expect((await call("GET", "/trader/policy", undefined, S.traderToken)).json["policy"]).toMatchObject({ maxCapital: 250000, underlyings: ["NIFTY"] });
  });
});

describe("4. privilege escalation and isolation", () => {
  it("a trader cannot reach any administrator route; the runtime roles cannot read requests or call each other's doors", async () => {
    const reqs = await call("GET", "/admin/account-requests", undefined, S.traderToken); expect(reqs.status).toBe(403);
    for (const [m, u, b] of [["POST", "/admin/administrators/invitations", { email: email("x") }], ["GET", "/admin/administrators", undefined], ["POST", `/admin/users/${S.adminId}/sessions/revoke`, {}], ["POST", `/admin/traders/${S.traderUserId}/policy`, { signalsEnabled: true, sources: null, underlyings: null, maxRiskPct: null, maxDailyLoss: null, maxLots: null, paperAllowed: true, note: "self-serve" }], ["POST", `/admin/traders/${S.traderUserId}/access-code`, {}], ["POST", `/admin/account-requests/${randomUUID()}/approve`, { kind: "TRADER" }]] as const)
      expect((await call(m, u, b, S.traderToken)).status, `${m} ${u}`).toBe(403);
    const as = async (role: string, q: string): Promise<string> => { await owner.query("begin"); try { await owner.query(`set local role ${role}`); await owner.query(q); return "ok"; } catch (e) { return (e as { code?: string }).code ?? "error"; } finally { await owner.query("rollback"); } };
    for (const t of ["platform_setup", "auth_challenges", "trader_invitations", "account_requests"]) { expect(await as(APP, `select * from ${t}`), `app ${t}`).toBe("42501"); expect(await as(AUTH, `select * from ${t}`), `auth ${t}`).toBe("42501"); }
    expect(await as(AUTH, "select twins_setup_issue_code(repeat('a', 64), now() + interval '5 minutes')"), "only the operator issues a setup code").toBe("42501");
    expect(await as(APP, "select twins_trader_request_create(gen_random_uuid(), 'ADM-AAAA-AAAA', 'x@example.com', 'x')"), "the API role has no request door").toBe("42501");
    expect(await as(APP, "select twins_trader_access_check('ADM-AAAA-AAAA', 'TRD-AAAA-AAAA', repeat('a', 64))"), "nor the sign-in check").toBe("42501");
    expect(await as(AUTH, `select * from twins_trader_request_decide('${S.adminId}', gen_random_uuid(), true, null, gen_random_uuid(), repeat('a', 64))`), "the authentication role decides nothing").toBe("42501");
    expect(await as(AUTH, `select * from twins_access_code_rotate('${S.adminId}', '${S.traderUserId}', repeat('a', 64))`)).toBe("42501");
    for (const r of [APP, AUTH]) expect(await as(r, `select twins_account_from_request(gen_random_uuid(), gen_random_uuid(), 'ADMIN_APPROVAL', gen_random_uuid(), null)`), `${r}: the internal account door`).toBe("42501");
    expect(await as(APP, "select twins_new_trader_code()")).toBe("42501");
    for (const c of ["trader_code = 'TRD-AAAA-AAAA'", "access_code_hash = repeat('a', 64)", "owner_admin_id = null", "admin_code = 'ADM-AAAA-AAAA'"]) { expect(await as(AUTH, `update users set ${c}`), `auth ${c}`).toBe("42501"); expect(await as(APP, `update users set ${c}`), `app ${c}`).toBe("42501"); }
    expect(await as(APP, "select access_code_hash from users"), "nobody reads the Access Code hash").toBe("42501");
  });
});

describe("5. password recovery and session revocation (administrators have passwords; traders never do, D47)", () => {
  it("the same answer for any address; a link resets an administrator's password once, signs out every session and clears the lockout; no trader ever gets a link", async () => {
    S.legacyEmail = email("recover"); const made = await call("POST", "/admin/users", { email: S.legacyEmail, password: PW, displayName: "Recovering Admin", role: "ADMIN" }, S.superToken); expect(made.status).toBe(201);
    expect((await call("POST", "/admin/users", { email: email("pwtrader"), password: PW }, S.superToken)).json.reasons, "no trader is ever created with a password").toEqual(["trader_by_request_only"]);
    const who = S.legacyEmail, before = outbox.length, first = await login(who, PW);
    const unknown = await call("POST", "/auth/password/forgot", { email: email("nobody") }), known = await call("POST", "/auth/password/forgot", { email: who }), trader = await call("POST", "/auth/password/forgot", { email: S.traderEmail });
    expect(unknown.status).toBe(202); expect(known.status).toBe(202); expect(trader.status).toBe(202); expect(known.json).toEqual(unknown.json); expect(trader.json).toEqual(unknown.json);
    await waitFor(() => mailTo(who).some((m) => /Reset your TWINS password/.test(m.subject))); await new Promise((r) => setTimeout(r, 150));
    expect(outbox.slice(before).map((m) => m.to)).toEqual([who]); // nothing was sent for the unknown address or for the trader
    const link = /http:\/\/localhost:3300\/reset-password#token=(twr_[A-Za-z0-9_-]{43})/.exec(mailTo(who).at(-1)!.text); expect(link).not.toBeNull();
    const token = link![1]!; expect(JSON.stringify(await sql("select * from auth_challenges"))).not.toContain(token);
    const second = await login(who, PW);
    expect((await call("POST", "/auth/password/reset", { token, password: "short" })).status).toBe(422);
    expect((await call("POST", "/auth/password/reset", { token, password: PW2 })).status).toBe(204);
    for (const t of [first, second]) expect((await call("GET", "/auth/me", undefined, t)).status, "every session ended").toBe(401);
    expect((await call("POST", "/auth/login", { email: who, password: PW })).status).toBe(401);
    S.legacyToken = await login(who, PW2);
    expect((await call("POST", "/auth/password/reset", { token, password: "yet another long passphrase 99" })).status, "the link works once").toBe(404);
    await waitFor(() => mailTo(who).some((m) => /password was changed/.test(m.subject)));
    expect(mailTo(who).some((m) => /password was changed/.test(m.subject))).toBe(true);
    // a newer link closes the older one; at most three links an hour
    for (let i = 0; i < 3; i++) await call("POST", "/auth/password/forgot", { email: who });
    await waitFor(() => mailTo(who).filter((m) => /Reset/.test(m.subject)).length >= 3);
    const links = mailTo(who).filter((m) => /Reset/.test(m.subject)).map((m) => /token=(twr_[A-Za-z0-9_-]{43})/.exec(m.text)![1]!);
    const n = links.length; await call("POST", "/auth/password/forgot", { email: who }); await new Promise((r) => setTimeout(r, 200));
    expect(mailTo(who).filter((m) => /Reset/.test(m.subject)).length, "the fourth request within the hour sends nothing").toBe(n);
    expect((await call("POST", "/auth/password/reset", { token: links[n - 2]!, password: "an older link must not work 77" })).status).toBe(404);
    S.legacyUserId = (made.json["user"] as { id: string }).id;
    expect((await sql("select event_type from audit_events where entity_id = $1 and event_type like 'auth.password_reset%' order by created_at", [S.legacyUserId])).map((r) => r["event_type"])).toContain("auth.password_reset");
  });

  it("sign out everywhere else keeps this session; an administrator ends their trader's sessions; an ordinary administrator cannot end the owner's", async () => {
    const a = await login(S.legacyEmail, PW2), b = await login(S.legacyEmail, PW2);
    expect((await call("POST", "/auth/sessions/revoke-others", {}, a)).json["revoked"]).toBeGreaterThanOrEqual(2);
    expect((await call("GET", "/auth/me", undefined, a)).status).toBe(200); expect((await call("GET", "/auth/me", undefined, b)).status).toBe(401);
    const cred = { adminId: S.adminCode, traderId: S.traderId, accessCode: S.accessCode }, t1 = (await traderLogin(cred)).json["token"] as string, t2 = (await traderLogin(cred)).json["token"] as string;
    expect((await call("POST", "/auth/sessions/revoke-others", {}, t1)).json["revoked"]).toBeGreaterThanOrEqual(1); expect((await call("GET", "/auth/me", undefined, t2)).status).toBe(401);
    expect((await call("POST", `/admin/users/${S.traderUserId}/sessions/revoke`, {}, S.adminToken)).json["revoked"]).toBeGreaterThanOrEqual(1);
    expect((await call("GET", "/auth/me", undefined, t1)).status).toBe(401);
    expect((await call("POST", `/admin/users/${S.superId}/sessions/revoke`, {}, S.adminToken)).status).toBe(403);
    expect((await call("GET", "/auth/me", undefined, S.superToken)).status).toBe(200);
  });

  it("a trader from before 0075 (a stored, valid password hash) can NEVER sign in with it; a session they already had stays until it ends or their administrator issues an Access Code, which ends it and e-mails the three values", async () => {
    const e = email("legacytrader"), id = randomUUID(), hash = await (await import("../../../packages/auth/src/index")).hashPassword(PW, { N: 2 ** 10, r: 8, p: 1 });
    await owner.query("begin"); await owner.query("select set_config('twins.privilege_door', 'open', true)");
    await owner.query("insert into users (id, email, password_hash, display_name, role, is_active, trader_code, owner_admin_id) values ($1, $2, $3, 'Legacy Trader', 'TRADER', true, public.twins_new_trader_code(), $4)", [id, e, hash, S.adminId]); await owner.query("commit");
    const oldSession = "tws_" + (await import("node:crypto")).randomBytes(32).toString("base64url");
    await owner.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, encode(sha256(convert_to($2, 'utf8')), 'hex'), now(), now() + interval '1 hour')", [id, oldSession]); // signed in before the deploy
    expect((await call("POST", "/auth/login", { email: e, password: PW })).status, "the right stored password is refused: e-mail and password are for administrators only").toBe(401);
    const before = outbox.length; await call("POST", "/auth/password/forgot", { email: e }); await new Promise((r) => setTimeout(r, 150)); expect(outbox.slice(before).filter((m) => m.to === e)).toEqual([]);
    expect(((await call("GET", "/auth/me", undefined, oldSession)).json["profile"] as { signIn: string }).signIn, "the existing session survives the migration; the profile says how to sign in from now on").toBe("ACCESS_CODE");
    expect(((await call("GET", "/admin/traders", undefined, S.adminToken)).json["traders"] as Array<{ id: string; accessCodeIssuedAt: string | null }>).find((t) => t.id === id)?.accessCodeIssuedAt, "listed as having no Access Code yet").toBeNull();
    expect((await call("POST", `/admin/traders/${id}/access-code`, {}, S.adminToken)).status).toBe(200);
    expect((await call("GET", "/auth/me", undefined, oldSession)).status, "issuing the code ends the old session").toBe(401);
    expect((await sql("select password_hash from users where id = $1", [id]))[0]?.["password_hash"], "the dormant hash is replaced by the placeholder").toBe("!access-code-only");
    const c = credentialsIn(e); expect(c.adminId).toBe(S.adminCode);
    const s = await traderLogin(c); expect(s.status).toBe(200); expect(((await call("GET", "/auth/me", undefined, s.json["token"] as string)).json["profile"] as { signIn: string }).signIn).toBe("ACCESS_CODE");
  });
});
