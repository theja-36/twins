/**
 * 26 Nov 2026, approval and notification engine (migration 0086) against REAL PostgreSQL through the session-protected routes. SYNTHETIC fixture trading data (tradingPipeline: FIXTURE prices,
 * test instrument specifications). The "LIVE" Telegram adapter in the link tests is a TEST DOUBLE that captures the token; it is SIMULATED evidence, not a provider test.
 * Covers: dispatch records the in-app item and skips not-configured channels (never "sent"); idempotent dispatch; each trader sees only their own inbox; forward-only view/acknowledge;
 * version binding (a stale view or a changed recommendation is refused); approve/reject through the real approval service exactly once; single-use, hashed, owner-only approval links;
 * database guards on the life cycle, the card and the link.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import Fastify from "fastify";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { getCandidate, getDecision } from "../../../packages/database/src/index";
import { approvalNotification, approveDecision, buildApprovalCard, cardFingerprint, dispatchApprovalNotifications, rejectDecision, type ChannelAdapter, type OutboundMessage } from "../../../packages/decision/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerUserRoutes } from "../../../apps/api/src/userApi";
import { buildUserOps } from "../../../apps/api/src/userOps";
import { createInboxOps } from "../../../apps/api/src/inboxOps";
import { closeClients, db, evalDeps, NOW, owner, pipeline, px, type Pipe } from "../support/tradingPipeline";
import { mintSessionToken } from "../support/boundSession";
import { requireTestDatabaseUrl } from "../targetConfig";

afterAll(async () => { await closeClients(); });
const store = sqlAuthStore(db);
const auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const approve = (u: string, o: { decisionId: string; idempotencyKey: string; reason?: string }) => approveDecision({ ...evalDeps() }, { userId: u, ...o });
const reject = (u: string, o: { decisionId: string; idempotencyKey: string; reason?: string }) => rejectDecision({ ...evalDeps() }, { userId: u, ...o });
const ops = { ...buildUserOps(db, process.env, () => NOW), approve, reject, ...createInboxOps(db, approve, reject, () => NOW) };
const app = Fastify(); registerAuthRoutes(app, { auth }); registerUserRoutes(app, { auth, ops, now: () => NOW });
const call = (method: "GET" | "POST", url: string, token: string, payload?: unknown) => app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload !== undefined ? { payload: payload as object } : {}) });
async function sessionFor(userId: string): Promise<string> { const token = newSessionToken(), created = new Date(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(token), createdAt: created, expiresAt: new Date(created.getTime() + 3600_000) }); return token; }
const q = async <T,>(sql: string, args: unknown[] = []): Promise<T[]> => ((await (await owner()).query(sql, args)).rows as T[]);
const notificationFor = async (p: Pipe) => { const d = (await getDecision(db, p.userId, p.decisionId))!, c = (await getCandidate(db, d.candidateId))!; return approvalNotification(d, buildApprovalCard(d, { underlying: c.underlying, side: c.side, entryLow: c.entryLow, entryHigh: c.entryHigh, stopLoss: c.stopLoss, targets: c.targets })); };
async function delivered(adapters?: readonly ChannelAdapter[], preferred: readonly string[] = ["TELEGRAM_BOT", "WHATSAPP_BUSINESS"]) {
  px.current = { price: 100, asOf: NOW.toISOString() };
  const p = await pipeline(); expect(p.decisionId).not.toBe("");
  const n = await notificationFor(p), t = await sessionFor(p.userId);
  const s = await dispatchApprovalNotifications({ db, preferredChannels: () => preferred, ...(adapters ? { adapters } : {}), now: () => new Date() }, [n]);
  const item = (await call("GET", "/inbox", t)).json().items[0] as { id: string; fingerprint: string; status: string; deliveries: Array<{ channel: string; outcome: string; errorCode: string | null }> };
  return { p, n, t, s, item };
}

describe("dispatch: the approval request reaches the trader's inbox, and nothing is claimed sent", () => {
  it("records IN_APP as DELIVERED and each not-configured channel as SKIPPED_NOT_CONFIGURED; a repeated cycle is a duplicate with no new attempt", async () => {
    const { p, n, s, item } = await delivered();
    expect(s).toEqual({ created: 1, duplicates: 0, failed: 0, externalSent: 0, externalSkipped: 2 });
    expect(item.status).toBe("DELIVERED"); expect(item.fingerprint).toBe(cardFingerprint(n.card));
    expect(item.deliveries.map((d) => `${d.channel}:${d.outcome}:${d.errorCode}`)).toEqual(["IN_APP:DELIVERED:null", "TELEGRAM_BOT:SKIPPED_NOT_CONFIGURED:CHANNEL_NOT_CONFIGURED", "WHATSAPP_BUSINESS:SKIPPED_NOT_CONFIGURED:CHANNEL_NOT_CONFIGURED"]);
    expect(await dispatchApprovalNotifications({ db, preferredChannels: () => ["TELEGRAM_BOT"] }, [n])).toMatchObject({ created: 0, duplicates: 1 });
    expect((await q<{ n: number }>("select count(*)::int n from trader_notification_deliveries d join trader_notifications t on t.id = d.notification_id where t.decision_id = $1", [p.decisionId]))[0]!.n).toBe(3);
    expect((await q<{ n: number }>("select count(*)::int n from approval_link_tokens t join trader_notifications n on n.id = t.notification_id where n.decision_id = $1", [p.decisionId]))[0]!.n).toBe(0); // no live channel: no link exists
  });
});

describe("isolation: each trader sees and acts on only their own inbox", () => {
  it("another trader gets an empty list and 404 on the item, its marks and its actions; the owner's item is unchanged", async () => {
    const { item } = await delivered(), other = await pipeline(), to = await sessionFor(other.userId);
    expect((await call("GET", "/inbox", to)).json().items.map((i: { id: string }) => i.id)).not.toContain(item.id);
    expect((await call("GET", `/inbox/${item.id}`, to)).statusCode).toBe(404);
    expect((await call("POST", `/inbox/${item.id}/viewed`, to, {})).statusCode).toBe(404);
    expect((await call("POST", `/inbox/${item.id}/approve`, to, { fingerprint: item.fingerprint })).statusCode).toBe(404);
    expect((await q<{ status: string }>("select status from trader_notifications where id = $1", [item.id]))[0]!.status).toBe("DELIVERED");
    expect((await app.inject({ method: "GET", url: "/inbox" })).statusCode).toBe(401);
  });
});

describe("life cycle and version-bound actions", () => {
  it("viewed and acknowledged move forward once; repeats are UNCHANGED; nothing moves back", async () => {
    const { t, item } = await delivered();
    expect((await call("POST", `/inbox/${item.id}/viewed`, t, {})).json()).toMatchObject({ result: "UPDATED" });
    expect((await call("POST", `/inbox/${item.id}/viewed`, t, {})).json()).toMatchObject({ result: "UNCHANGED" });
    expect((await call("POST", `/inbox/${item.id}/acknowledged`, t, {})).json()).toMatchObject({ result: "UPDATED" });
    expect((await call("POST", `/inbox/${item.id}/viewed`, t, {})).json()).toMatchObject({ result: "UNCHANGED" });
    const r = (await call("GET", `/inbox/${item.id}`, t)).json(); expect(r).toMatchObject({ status: "ACKNOWLEDGED" }); expect(r.viewedAt).not.toBeNull(); expect(r.acknowledgedAt).not.toBeNull();
  });
  it("approve: a stale fingerprint is refused; the right one approves through the real service exactly once; a second action is ALREADY_ACTIONED", async () => {
    const { p, t, item } = await delivered();
    const stale = await call("POST", `/inbox/${item.id}/approve`, t, { fingerprint: "0".repeat(64) }); expect(stale.statusCode).toBe(409); expect(stale.json()).toMatchObject({ error: "STALE_VIEW" });
    const ok = await call("POST", `/inbox/${item.id}/approve`, t, { fingerprint: item.fingerprint }); expect(ok.statusCode, ok.body).toBe(200); expect(ok.json()).toMatchObject({ status: "APPROVED", decisionId: p.decisionId });
    expect((await getDecision(db, p.userId, p.decisionId))!.workflowState).toBe("APPROVED");
    const again = await call("POST", `/inbox/${item.id}/approve`, t, { fingerprint: item.fingerprint }); expect(again.statusCode).toBe(409); expect(again.json()).toMatchObject({ error: "ALREADY_ACTIONED" });
    expect((await call("POST", `/inbox/${item.id}/reject`, t, { fingerprint: item.fingerprint, reason: "changed my mind" })).json()).toMatchObject({ error: "ALREADY_ACTIONED" });
    expect((await q<{ n: number }>("select count(*)::int n from decision_approvals where decision_id = $1", [p.decisionId]))[0]!.n).toBe(1);
    expect((await q<{ status: string; outcome: string }>("select status, outcome from trader_notifications where id = $1", [item.id]))[0]).toEqual({ status: "ACTIONED", outcome: "APPROVED" });
  });
  it("reject needs a reason; with one the decision is REJECTED", async () => {
    const { p, t, item } = await delivered();
    expect((await call("POST", `/inbox/${item.id}/reject`, t, { fingerprint: item.fingerprint })).statusCode).toBe(422);
    const r = await call("POST", `/inbox/${item.id}/reject`, t, { fingerprint: item.fingerprint, reason: "not my setup today" }); expect(r.statusCode, r.body).toBe(200); expect(r.json()).toMatchObject({ status: "REJECTED" });
    expect((await getDecision(db, p.userId, p.decisionId))!.workflowState).toBe("REJECTED");
  });
  it("a recommendation that changed after delivery (here: withdrawn) is VERSION_CHANGED: nothing is approved and the item is closed", async () => {
    const { p, t, item } = await delivered();
    expect((await call("POST", `/decisions/${p.decisionId}/cancel`, t, { reason: "withdrawn before approval" })).statusCode).toBe(200);
    const r = await call("POST", `/inbox/${item.id}/approve`, t, { fingerprint: item.fingerprint }); expect(r.statusCode).toBe(409); expect(r.json()).toMatchObject({ error: "VERSION_CHANGED" });
    expect((await q<{ n: number }>("select count(*)::int n from decision_approvals where decision_id = $1 and action = 'APPROVE'", [p.decisionId]))[0]!.n).toBe(0);
    expect((await q<{ status: string; outcome: string }>("select status, outcome from trader_notifications where id = $1", [item.id]))[0]).toEqual({ status: "CANCELLED", outcome: "VERSION_CHANGED" });
  });
});

describe("single-use approval links (SIMULATED channel: a test double stands in for the Telegram bot)", () => {
  const capture = (): { adapter: ChannelAdapter; sent: OutboundMessage[] } => { const sent: OutboundMessage[] = []; return { sent, adapter: { channel: "TELEGRAM_BOT", readiness: () => "LIVE", send: async (m) => { sent.push(m); return { ok: true, providerRef: `sim-${randomUUID().slice(0, 8)}` }; } } }; };
  it("only the hash is stored; another trader cannot redeem it; the owner's session redeems it once; a replay is ALREADY_USED", async () => {
    const cap = capture(), { p, t, s, item } = await delivered([cap.adapter], ["TELEGRAM_BOT"]);
    expect(s.externalSent).toBe(1); expect(item.deliveries.map((d) => `${d.channel}:${d.outcome}`)).toEqual(["IN_APP:DELIVERED", "TELEGRAM_BOT:SENT"]);
    const token = cap.sent[0]!.linkToken!; expect(token).toMatch(/^tl1_/);
    const rows = await q<Record<string, unknown>>("select * from approval_link_tokens where notification_id = $1", [item.id]); expect(rows).toHaveLength(1); expect(JSON.stringify(rows)).not.toContain(token);
    const other = await pipeline(), to = await sessionFor(other.userId);
    expect((await call("POST", "/inbox/links/redeem", to, { token, action: "APPROVE" })).json()).toMatchObject({ error: "NOT_FOUND" });
    expect((await call("POST", "/inbox/links/redeem", t, { token: "tl1_bad", action: "APPROVE" })).statusCode).toBe(422);
    expect((await app.inject({ method: "POST", url: "/inbox/links/redeem", payload: { token, action: "APPROVE" } })).statusCode).toBe(401); // the link alone approves nothing
    const ok = await call("POST", "/inbox/links/redeem", t, { token, action: "APPROVE" }); expect(ok.statusCode, ok.body).toBe(200); expect(ok.json()).toMatchObject({ status: "APPROVED", decisionId: p.decisionId });
    const replay = await call("POST", "/inbox/links/redeem", t, { token, action: "APPROVE" }); expect(replay.statusCode).toBe(409); expect(replay.json()).toMatchObject({ error: "ALREADY_USED" });
    expect((await q<{ n: number }>("select count(*)::int n from decision_approvals where decision_id = $1", [p.decisionId]))[0]!.n).toBe(1);
    expect((await q<{ consumed_outcome: string }>("select consumed_outcome from approval_link_tokens where notification_id = $1", [item.id]))[0]!.consumed_outcome).toBe("APPROVE_REQUESTED");
  });
  it("two concurrent redemptions of one link approve once", async () => {
    const cap = capture(), { p, t } = await delivered([cap.adapter], ["TELEGRAM_BOT"]), token = cap.sent[0]!.linkToken!;
    const rs = await Promise.all([call("POST", "/inbox/links/redeem", t, { token, action: "APPROVE" }), call("POST", "/inbox/links/redeem", t, { token, action: "APPROVE" })]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect((await q<{ n: number }>("select count(*)::int n from decision_approvals where decision_id = $1", [p.decisionId]))[0]!.n).toBe(1);
  });
});

describe("database guards (migration 0086), even for the table owner", () => {
  it("the life cycle is forward only; the card, fingerprint and expiry never change; nothing is deleted; a used link cannot be reused or edited", async () => {
    const cap: OutboundMessage[] = [], adapter: ChannelAdapter = { channel: "TELEGRAM_BOT", readiness: () => "LIVE", send: async (m) => { cap.push(m); return { ok: true, providerRef: null }; } };
    const { t, item } = await delivered([adapter], ["TELEGRAM_BOT"]); const c = await owner();
    await call("POST", `/inbox/${item.id}/acknowledged`, t, {});
    await expect(c.query("update trader_notifications set status = 'DELIVERED' where id = $1", [item.id])).rejects.toThrow(/cannot become/);
    await expect(c.query("update trader_notifications set fingerprint = $2 where id = $1", [item.id, "1".repeat(64)])).rejects.toThrow(/never change/);
    await expect(c.query("update trader_notifications set card = '{}'::jsonb where id = $1", [item.id])).rejects.toThrow(/never change/);
    await expect(c.query("update trader_notifications set expires_at = expires_at + interval '1 day' where id = $1", [item.id])).rejects.toThrow(/never change/);
    await expect(c.query("delete from trader_notifications where id = $1", [item.id])).rejects.toThrow(/never deleted/);
    await expect(c.query("delete from trader_notification_deliveries where notification_id = $1", [item.id])).rejects.toThrow();
    await expect(c.query("insert into trader_notification_deliveries (notification_id, user_id, channel, attempt, outcome) select id, user_id, 'IN_APP', 9, 'FAILED' from trader_notifications where id = $1", [item.id])).rejects.toThrow(/check/);
    await call("POST", "/inbox/links/redeem", t, { token: cap[0]!.linkToken!, action: "APPROVE" });
    await expect(c.query("update approval_link_tokens set consumed_at = now(), consumed_outcome = 'AGAIN_USED' where notification_id = $1", [item.id])).rejects.toThrow(/at most once/);
    await expect(c.query("delete from approval_link_tokens where notification_id = $1", [item.id])).rejects.toThrow(/never deleted/);
  });
});

describe("row-level security under the REAL API role (app-role.sql: NOSUPERUSER, NOBYPASSRLS), bound by each trader's own session token", () => {
  const APP = "twins_app_inbox";
  it("a trader reads, updates and links only their own rows; deliveries are append-only; nobody may delete; an unbound transaction sees nothing", async () => {
    const cap: OutboundMessage[] = [], adapter: ChannelAdapter = { channel: "TELEGRAM_BOT", readiness: () => "LIVE", send: async (m) => { cap.push(m); return { ok: true, providerRef: null }; } };
    const a = await delivered([adapter], ["TELEGRAM_BOT"]), b = await delivered(), o = await owner();
    const c = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await c.connect();
    try {
      await c.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${APP}') then create role ${APP} nologin; end if; end $$`);
      await c.query(readFileSync("infrastructure/staging/app-role.sql", "utf8").replaceAll(':"app_role"', `"${APP}"`).replaceAll(":'app_role'", `'${APP}'`));
      const grants = (await c.query("select table_name, string_agg(privilege_type, ',' order by privilege_type) p from information_schema.role_table_grants where grantee = $1 and table_name in ('trader_notifications', 'trader_notification_deliveries', 'approval_link_tokens') group by table_name order by table_name", [APP])).rows;
      expect(grants).toEqual([{ table_name: "approval_link_tokens", p: "INSERT,SELECT,UPDATE" }, { table_name: "trader_notification_deliveries", p: "INSERT,SELECT" }, { table_name: "trader_notifications", p: "INSERT,SELECT,UPDATE" }]);
      const tokA = await mintSessionToken(o, a.p.userId);
      const asApi = async <R,>(token: string | null, fn: () => Promise<R>): Promise<R> => { await c.query("begin"); try { await c.query(`set local session authorization ${APP}`); if (token) await c.query("select twins_bind_session($1)", [token]); return await fn(); } finally { await c.query("rollback"); } };
      const n = async (sql: string, args: unknown[] = []) => Number((await c.query(sql, args)).rows[0]?.n ?? 0);
      await asApi(tokA, async () => {
        expect(await n("select count(*)::int n from trader_notifications where id = $1", [a.item.id])).toBe(1);
        expect(await n("select count(*)::int n from trader_notifications where id = $1", [b.item.id])).toBe(0);
        expect(await n("select count(*)::int n from trader_notification_deliveries where notification_id = $1", [b.item.id])).toBe(0);
        expect(await n("select count(*)::int n from approval_link_tokens where notification_id = $1", [a.item.id])).toBe(1);
        expect((await c.query("update trader_notifications set status = 'VIEWED', viewed_at = now() where id = $1", [b.item.id])).rowCount).toBe(0); // another trader's row: invisible to the update
        await c.query("savepoint s"); await expect(c.query("insert into trader_notification_deliveries (notification_id, user_id, channel, attempt, outcome) values ($1, $2, 'IN_APP', 5, 'DELIVERED')", [b.item.id, b.p.userId])).rejects.toThrow(/row-level security/); await c.query("rollback to savepoint s");
        await c.query("savepoint s"); await expect(c.query("insert into trader_notification_deliveries (notification_id, user_id, channel, attempt, outcome) values ($1, $2, 'IN_APP', 5, 'DELIVERED')", [b.item.id, a.p.userId])).rejects.toThrow(/foreign key/); await c.query("rollback to savepoint s"); // the composite key (notification, owner) has no such parent
        await c.query("savepoint s"); await expect(c.query("delete from trader_notifications where id = $1", [a.item.id])).rejects.toThrow(/permission denied/); await c.query("rollback to savepoint s");
        await c.query("savepoint s"); await expect(c.query("update trader_notification_deliveries set outcome = 'SENT' where notification_id = $1", [a.item.id])).rejects.toThrow(/permission denied/); await c.query("rollback to savepoint s");
      });
      await asApi(null, async () => { expect(await n("select count(*)::int n from trader_notifications where id in ($1, $2)", [a.item.id, b.item.id])).toBe(0); expect(await n("select count(*)::int n from approval_link_tokens")).toBe(0); });
    } finally { await c.end(); }
  });
});
