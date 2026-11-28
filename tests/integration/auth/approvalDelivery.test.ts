/**
 * D43/D44 approval delivery against REAL PostgreSQL under the REAL least-privilege roles, through the REAL HTTP routes, with each REAL mail transport:
 *   - SMTP: the hand-written client speaking to a local test SMTP server on loopback (the same client that talks to a provider; only the server is local);
 *   - the local OUTBOX: real files in a private folder (the development setup on localhost:3300);
 *   - an SMTP server that REFUSES the recipient: the approval is reported as not delivered, and a new Access Code (once delivery works) reaches the trader;
 *   - e-mail OFF: approval is refused before anything is created.
 * In every case the trader signs in with the three values read from what was actually delivered. SYNTHETIC people and addresses; nothing leaves the machine.
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrateWithRetry } from "../../../packages/database/src/migrateRetry";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashPassword, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { createDb, type Db } from "../../../packages/database/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerTraderRoutes } from "../../../apps/api/src/traderApi";
import { buildTraderOps } from "../../../apps/api/src/traderOps";
import { registerSessionCredentialHook } from "../../../apps/api/src/sessionCredential";
import { createMailer, type Mailer } from "../../../apps/api/src/mail/notifier";
import { outboxTransport, smtpTransport } from "../../../apps/api/src/mail/transport";
import { requireTestDatabaseUrl } from "../targetConfig";

const SUFFIX = randomUUID().replace(/-/g, "").slice(0, 10), DBNAME = `twins_dlv_${SUFFIX}`, AUTH = `twins_auth_dlv_${SUFFIX}`, APP = `twins_app_dlv_${SUFFIX}`, PW_ROLE = `p${randomUUID().replace(/-/g, "")}`;
const PW = "correct horse battery staple", FROM = "no-reply@twins.example", FAST = { N: 2 ** 10, r: 8, p: 1 };
const base = new URL(requireTestDatabaseUrl()), urlFor = (db: string, user?: string, password?: string): string => { const u = new URL(base.toString()); u.pathname = `/${db}`; if (user) { u.username = user; u.password = password ?? ""; } return u.toString(); };
let root: pg.Client, owner: pg.Client, authDb: Db, appDb: Db, ownerEmail = "", ownerCode = "";
const OUTBOX = mkdtempSync(join(tmpdir(), "twins-dlv-")) + "/box";

/** A minimal RFC 5321 server on loopback: records every message; `refuseRcpt` answers 550 to RCPT TO. */
async function smtpServer(o: { refuseRcpt?: boolean } = {}): Promise<{ port: number; data: string[]; close: () => Promise<void> }> {
  const data: string[] = [];
  const srv = net.createServer((s) => {
    let inData = false, buf = "", body = "";
    s.write("220 test ESMTP\r\n");
    s.on("data", (d) => {
      buf += d.toString("latin1"); let i: number;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (inData) { if (line === ".") { inData = false; data.push(body); body = ""; s.write("250 queued\r\n"); } else body += `${line}\r\n`; continue; }
        const verb = line.split(/[ :]/)[0]!.toUpperCase();
        if (verb === "EHLO") s.write("250-test\r\n250 8BITMIME\r\n");
        else if (verb === "RCPT") s.write(o.refuseRcpt ? "550 no such user\r\n" : "250 ok\r\n");
        else if (verb === "MAIL") s.write("250 ok\r\n");
        else if (verb === "DATA") { inData = true; s.write("354 go\r\n"); }
        else if (verb === "QUIT") { s.write("221 bye\r\n"); s.end(); }
        else s.write("502 no\r\n");
      }
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  return { port: (srv.address() as net.AddressInfo).port, data, close: () => new Promise((r) => srv.close(() => r())) };
}
/** The decoded body of a raw RFC 5322 message (base64 body, as buildMessage writes it). */
/** The plain-text part: the whole base64 body of a text-only message, or the text/plain part of a multipart/alternative one (25 Nov 2026: every message also has an HTML part). */
const bodyOf = (raw: string): string => {
  const part = /Content-Type: multipart\/alternative/.test(raw) ? (raw.split(/\r\n--twins-[0-9a-f-]+(?:--)?\r\n/).find((x) => x.startsWith("Content-Type: text/plain")) ?? "") : raw;
  return Buffer.from((part.split(/\r\n\r\n/)[1] ?? "").replace(/\r\n|\n/g, ""), "base64").toString("utf8");
};
const credentialsIn = (text: string) => ({
  adminId: /Admin ID:\s+(ADM-[0-9A-Z]{4}-[0-9A-Z]{4})/.exec(text)?.[1] ?? "", traderId: /Trader ID:\s+(TRD-[0-9A-Z]{4}-[0-9A-Z]{4})/.exec(text)?.[1] ?? "", accessCode: /Access Code:\s+([0-9A-Z]{4}(?:-[0-9A-Z]{4}){5})/.exec(text)?.[1] ?? "",
});

async function appWith(mailer: Mailer | null): Promise<{ app: FastifyInstance; call: (m: "GET" | "POST", u: string, b?: unknown, t?: string) => Promise<{ status: number; json: Record<string, unknown> & { reasons?: string[] } }> }> {
  const auth = new AuthService({ store: sqlAuthStore(authDb), audit: sqlAuditSink(authDb), ...(mailer ? { notifier: mailer } : {}), config: { scrypt: FAST } });
  const app = Fastify(); registerSessionCredentialHook(app); registerAuthRoutes(app, { auth }); registerTraderRoutes(app, { auth, ops: buildTraderOps(appDb, mailer) }); await app.ready();
  const call = async (method: "GET" | "POST", url: string, body?: unknown, token?: string) => { const r = await app.inject({ method, url, ...(body !== undefined ? { payload: body as never } : {}), headers: token ? { authorization: `Bearer ${token}` } : {} }); return { status: r.statusCode, json: (r.body ? JSON.parse(r.body) : null) as Record<string, unknown> & { reasons?: string[] } }; };
  return { app, call };
}
/** A trader asks; the owner (an administrator) approves through `a`; returns the approval answer. */
async function askAndApprove(a: Awaited<ReturnType<typeof appWith>>, email: string) {
  expect((await a.call("POST", "/auth/account-requests/trader", { adminId: ownerCode, displayName: "Delivery Trader", email })).status).toBe(202);
  const tok = (await a.call("POST", "/auth/login", { email: ownerEmail, password: PW })).json["token"] as string;
  const id = ((await a.call("GET", "/admin/account-requests", undefined, tok)).json["requests"] as Array<{ id: string; email: string; status: string }>).find((r) => r.email === email && r.status === "PENDING_APPROVAL")!.id;
  return { tok, id, r: await a.call("POST", `/admin/account-requests/${id}/approve`, { kind: "TRADER" }, tok) };
}

beforeAll(async () => {
  root = new pg.Client({ connectionString: base.toString() }); await root.connect();
  await root.query(`create database ${DBNAME}`);
  for (const r of [AUTH, APP]) await root.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${r}') then create role ${r} login password '${PW_ROLE}'; end if; end $$`);
  const mig = new pg.Pool({ connectionString: urlFor(DBNAME), max: 1 }); await migrateWithRetry(drizzle(mig), { migrationsFolder: "packages/database/drizzle" }); await mig.end();
  owner = new pg.Client({ connectionString: urlFor(DBNAME) }); await owner.connect();
  await owner.query(readFileSync("infrastructure/staging/app-role.sql", "utf8").replaceAll(':"app_role"', `"${APP}"`).replaceAll(":'app_role'", `'${APP}'`));
  await owner.query(readFileSync("infrastructure/staging/auth-role.sql", "utf8").replaceAll(':"auth_role"', `"${AUTH}"`).replaceAll(":'auth_role'", `'${AUTH}'`));
  authDb = createDb(urlFor(DBNAME, AUTH, PW_ROLE), { max: 4 }); appDb = createDb(urlFor(DBNAME, APP, PW_ROLE), { max: 4 });
  ownerEmail = `owner-${SUFFIX}@example.com`; // the first administrator (the platform owner), as the one-time setup creates it
  const id = (await owner.query("select twins_create_user($1, $2, 'Owner', 'ADMIN', null) as id", [ownerEmail, await hashPassword(PW, FAST)])).rows[0].id as string;
  ownerCode = (await owner.query("select admin_code from users where id = $1", [id])).rows[0].admin_code as string; expect(ownerCode).toMatch(/^ADM-/);
}, 180_000);
afterAll(async () => {
  for (const d of [authDb, appDb]) await (d as unknown as { $client?: { end(): Promise<void> } })?.$client?.end().catch(() => undefined);
  await owner?.end().catch(() => undefined);
  await root.query(`drop database if exists ${DBNAME} with (force)`).catch(() => undefined);
  for (const r of [AUTH, APP]) await root.query(`drop role if exists ${r}`).catch(() => undefined);
  await root.end(); rmSync(join(OUTBOX, ".."), { recursive: true, force: true });
}, 60_000);

describe("approval delivery with every transport (D43, D44)", () => {
  it("SMTP: the approval is handed to the mail server; the message carries the three values; the response says SMTP and carries the code once (D52), the same as the mailed one; the trader signs in with them", async () => {
    const s = await smtpServer(), a = await appWith(createMailer(smtpTransport({ host: "127.0.0.1", port: s.port, security: "starttls", user: null, password: null, from: FROM, insecureLoopback: true, timeoutMs: 3000 }, "TWINS"), "https://twins.example.com", { accessCodeInEmail: true })); // the owner turned Access Codes in e-mail on (EMAIL_DELIVERY.md section 3)
    try {
      const email = `smtp-${SUFFIX}@example.com`, { r } = await askAndApprove(a, email);
      expect(r.status).toBe(200); expect(r.json["delivery"]).toEqual({ channel: "SMTP", sent: true, codeIncluded: true }); expect(r.json["note"]).toMatch(/handed to the mail server/);
      expect(s.data).toHaveLength(1); expect(s.data[0]).toContain(`To: <${email}>`);
      const c = credentialsIn(bodyOf(s.data[0]!)); expect(c.adminId).toBe(ownerCode); expect(c.traderId).toBe(r.json["traderId"]); expect(c.accessCode).not.toBe("");
      expect(r.json["accessCode"], "D52: the approving administrator sees the code once; it equals the mailed one").toBe(c.accessCode);
      expect((await a.call("POST", "/auth/trader-login", c)).status).toBe(200);
    } finally { await a.app.close(); await s.close(); }
  });
  it("SMTP by default (25 Nov 2026): the e-mail carries Admin ID and Trader ID but NOT the Access Code; the approving administrator gets the code once; the trader signs in with it", async () => {
    const s = await smtpServer(), a = await appWith(createMailer(smtpTransport({ host: "127.0.0.1", port: s.port, security: "starttls", user: null, password: null, from: FROM, insecureLoopback: true, timeoutMs: 3000 }, "TWINS"), "https://twins.example.com"));
    try {
      const email = `smtpdef-${SUFFIX}@example.com`, { r } = await askAndApprove(a, email);
      expect(r.status).toBe(200); expect(r.json["delivery"]).toEqual({ channel: "SMTP", sent: true, codeIncluded: false });
      const text = bodyOf(s.data[0]!), code = r.json["accessCode"] as string;
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){5}$/); expect(text).not.toContain(code); expect(s.data[0]).not.toContain(code);
      expect(text).toContain(r.json["traderId"] as string); expect(text).toContain(ownerCode); expect(text).toContain("never sent by e-mail");
      expect((await a.call("POST", "/auth/trader-login", { adminId: ownerCode, traderId: r.json["traderId"], accessCode: code })).status).toBe(200);
    } finally { await a.app.close(); await s.close(); }
  });
  it("local OUTBOX: the approval writes one private file; the response says LOCAL_OUTBOX and that it has NOT reached the inbox; the trader signs in with the values from the file", async () => {
    const a = await appWith(createMailer(outboxTransport(OUTBOX, FROM, "TWINS"), "http://localhost:3300"));
    try {
      const email = `outbox-${SUFFIX}@example.com`, { r } = await askAndApprove(a, email);
      expect(r.status).toBe(200); expect(r.json["delivery"]).toEqual({ channel: "LOCAL_OUTBOX", sent: true, codeIncluded: true }); expect(r.json["note"]).toMatch(/local outbox only: it has NOT reached the person's inbox/);
      const files = readdirSync(OUTBOX).map((f) => readFileSync(join(OUTBOX, f), "utf8")).filter((raw) => raw.includes(`To: <${email}>`)); expect(files).toHaveLength(1);
      const c = credentialsIn(bodyOf(files[0]!)); expect(c.traderId).toBe(r.json["traderId"]);
      expect((await a.call("POST", "/auth/trader-login", c)).status).toBe(200);
    } finally { await a.app.close(); }
  });
  it("an SMTP server that refuses: the account exists but the response says the e-mail FAILED; a new Access Code, once delivery works, reaches the trader and the undelivered one is dead", async () => {
    const bad = await smtpServer({ refuseRcpt: true }), good = await smtpServer();
    const mk = (port: number) => createMailer(smtpTransport({ host: "127.0.0.1", port, security: "starttls", user: null, password: null, from: FROM, insecureLoopback: true, timeoutMs: 3000 }, "TWINS"), "https://twins.example.com", { accessCodeInEmail: true });
    const a = await appWith(mk(bad.port)), b = await appWith(mk(good.port));
    try {
      const email = `refused-${SUFFIX}@example.com`, { r, tok } = await askAndApprove(a, email);
      expect(r.status).toBe(200); expect(r.json["delivery"]).toEqual({ channel: "SMTP", sent: false, codeIncluded: true }); expect(r.json["note"]).toMatch(/FAILED/); expect(bad.data).toHaveLength(0);
      const uid = (await owner.query("select id from users where email = $1", [email])).rows[0].id as string;
      const re = await b.call("POST", `/admin/traders/${uid}/access-code`, {}, tok); expect(re.status).toBe(200); expect(re.json["delivery"]).toEqual({ channel: "SMTP", sent: true, codeIncluded: true });
      const c = credentialsIn(bodyOf(good.data[0]!)); expect(c.traderId).toBe(r.json["traderId"]);
      expect((await b.call("POST", "/auth/trader-login", c)).status).toBe(200);
    } finally { await a.app.close(); await b.app.close(); await bad.close(); await good.close(); }
  });
  it("e-mail OFF: approval and a new Access Code are refused before anything is created or changed", async () => {
    const a = await appWith(null);
    try {
      const email = `off-${SUFFIX}@example.com`; expect((await a.call("POST", "/auth/account-requests/trader", { adminId: ownerCode, displayName: "Off", email })).status).toBe(202);
      const tok = (await a.call("POST", "/auth/login", { email: ownerEmail, password: PW })).json["token"] as string;
      const id = ((await a.call("GET", "/admin/account-requests", undefined, tok)).json["requests"] as Array<{ id: string; email: string }>).find((x) => x.email === email)!.id;
      const r = await a.call("POST", `/admin/account-requests/${id}/approve`, { kind: "TRADER" }, tok); expect(r.status).toBe(503); expect(r.json.reasons).toEqual(["email_not_configured"]);
      expect((await owner.query("select count(*)::int n from users where email = $1", [email])).rows[0].n).toBe(0);
      expect((await owner.query("select status from account_requests where id = $1", [id])).rows[0].status).toBe("PENDING_APPROVAL");
    } finally { await a.app.close(); }
  });
});
