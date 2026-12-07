/**
 * v8 P&L calendar on REAL PostgreSQL, through the session-protected route: GET /analytics/daily-pnl, the trader's net P&L per India (IST) day.
 *  - each day's total is the database's exact sum of the LATEST outcome version of each closed paper position (compared with the same rows read directly);
 *  - real and test (FIXTURE) money are never added together; the month summary comes from real days only;
 *  - each trader sees only their own; an administrator holds no analytics permission; dates are validated (format, real date, order, at most 92 days); `accountId` narrows to one account.
 * Synthetic fixtures only (the shared trading pipeline).
 */
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { approveDecision } from "../../../packages/decision/src/index";
import { requestPaperExecution } from "../../../packages/execution/src/index";
import { ingestOutcomes } from "../../../packages/outcomes/src/index";
import { insertAttribution, latestAttributionForPosition } from "../../../packages/database/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerUserRoutes } from "../../../apps/api/src/userApi";
import { buildUserOps } from "../../../apps/api/src/userOps";
import { closeClients, db, evalDeps, execDeps, NOW, owner, pipeline, px } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const store = sqlAuthStore(db);
const auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const ops = { ...buildUserOps(db, process.env, () => NOW, { name: "memory-fixture", dataSource: "FIXTURE", price: async () => px.current }),
  approve: (u: string, o: { decisionId: string; idempotencyKey: string; reason?: string }) => approveDecision({ ...evalDeps() }, { userId: u, ...o }),
  execute: (u: string, o: { decisionId: string; idempotencyKey: string }) => requestPaperExecution({ ...execDeps() }, { userId: u, decisionId: o.decisionId, mode: "PAPER", idempotencyKey: o.idempotencyKey }) };
const app = Fastify(); registerAuthRoutes(app, { auth }); registerUserRoutes(app, { auth, ops, now: () => NOW });
const call = (method: "GET" | "POST", url: string, token: string, payload?: unknown) => app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload !== undefined ? { payload: payload as object } : {}) });
async function sessionFor(userId: string): Promise<string> { const token = newSessionToken(), created = new Date(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(token), createdAt: created, expiresAt: new Date(created.getTime() + 3_600_000), lastSeenAt: created, absoluteExpiresAt: new Date(created.getTime() + 7_200_000) } as never); return token; }
const q = async <T,>(sql: string, args: unknown[]): Promise<T[]> => ((await (await owner()).query(sql, args)).rows as T[]);
const key = (): string => `pnl-${randomUUID()}`;
/** One closed paper trade for `userId` (a new pipeline decision), exited in full at `exitPrice`, with its outcomes recorded. */
async function closedTrade(exitPrice: number, user?: { userId: string; accountId: string }) {
  px.current = { price: 100, asOf: NOW.toISOString() };
  const p = await pipeline(user), t = await sessionFor(p.userId);
  expect((await call("POST", `/decisions/${p.decisionId}/approve`, t, { idempotencyKey: key() })).statusCode).toBe(200);
  expect((await call("POST", `/decisions/${p.decisionId}/execute`, t, { idempotencyKey: key() })).statusCode).toBe(200);
  const pos = (await q<{ id: string }>("select id from paper_positions where decision_id = $1", [p.decisionId]))[0]!;
  px.current = { price: exitPrice, asOf: NOW.toISOString() };
  const r = await call("POST", `/execution/positions/${pos.id}/exit`, t, { idempotencyKey: key() }); expect(r.statusCode, r.body).toBe(200);
  await ingestOutcomes(db, p.userId, 50);
  return { ...p, t, positionId: pos.id };
}
const istDay = (d: Date): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

describe("GET /analytics/daily-pnl", () => {
  it("sums each IST day exactly from the latest outcome versions; test and real money stay apart; the summary is real-only; each trader sees only their own", async () => {
    const a1 = await closedTrade(104); await closedTrade(97, { userId: a1.userId, accountId: a1.accountId }); /* a second closed trade for the same trader and account */ const b = await closedTrade(102);
    const rows = await q<{ day: string; net: string; ds: string }>(`select (closed_at at time zone 'Asia/Kolkata')::date::text as day, net_pnl::text as net, data_source as ds
      from (select distinct on (paper_position_id) * from outcome_attributions where user_id = $1 and mode = 'PAPER' order by paper_position_id, version desc) l where closed_at is not null and net_pnl is not null`, [a1.userId]);
    expect(rows.length).toBe(2); expect(rows.every((r) => r.ds === "FIXTURE")).toBe(true);
    const day = rows[0]!.day, month = day.slice(0, 7), last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
    const url = `/analytics/daily-pnl?from=${month}-01&to=${month}-${String(last).padStart(2, "0")}`;
    const r1 = await call("GET", url, a1.t); expect(r1.statusCode, r1.body).toBe(200); const j1 = r1.json();
    expect(j1).toMatchObject({ timeZone: "Asia/Kolkata", mode: "PAPER", accountId: null });
    const d1 = j1.days.find((d: { day: string }) => d.day === day);
    // every outcome so far is test data: it is reported as test money and never as real money
    const fxSum = (await q<{ s: string }>("select sum(x::numeric)::text s from unnest($1::text[]) x", [rows.filter((r) => r.day === day).map((r) => r.net)]))[0]!.s;
    expect(d1).toMatchObject({ netPnl: null, trades: 0, fixtureNetPnl: fxSum, fixtureTrades: 2, missing: 0 });
    expect(j1.summary).toMatchObject({ netPnl: null, profitDays: 0, lossDays: 0, best: null, worst: null });
    // one of them is CORRECTED into real (LIVE-sourced) data (a new version; the table is append-only): only the latest version counts, so it is now real money and the other stays test money
    const v1 = (await latestAttributionForPosition(db, a1.userId, a1.positionId))!;
    expect(await insertAttribution(db, a1.userId, { ...v1, version: v1.version + 1, supersedesId: v1.id, correctionReason: "test: source re-verified", dataSource: "LIVE" } as never)).toBeTruthy();
    const realNet = (await q<{ n: string }>("select net_pnl::text n from outcome_attributions where paper_position_id = $1 order by version desc limit 1", [a1.positionId]))[0]!.n;
    const j2 = (await call("GET", url, a1.t)).json(), d2 = j2.days.find((d: { day: string }) => d.day === day);
    expect(d2).toMatchObject({ trades: 1, fixtureTrades: 1, corrected: 1 }); expect(Number(d2.netPnl)).toBe(Number(realNet)); expect(d2.netPnl).toBe((await q<{ s: string }>("select $1::numeric::text s", [realNet]))[0]!.s);
    expect(j2.summary.netPnl).toBe(d2.netPnl); expect(Number(realNet) > 0 ? j2.summary.profitDays : j2.summary.lossDays).toBe(1);
    expect((Number(realNet) > 0 ? j2.summary.best : j2.summary.worst)).toEqual({ day, netPnl: d2.netPnl });
    // trader b sees only b's own trade; an account filter narrows; another account of nobody returns nothing
    const jb = (await call("GET", url, b.t)).json(); expect(jb.days.reduce((n: number, d: { trades: number; fixtureTrades: number }) => n + d.trades + d.fixtureTrades, 0)).toBe(1);
    const ja = (await call("GET", `${url}&accountId=${a1.accountId}`, a1.t)).json(); expect(ja.accountId).toBe(a1.accountId); expect(ja.days.length).toBeGreaterThan(0);
    expect((await call("GET", `${url}&accountId=${randomUUID()}`, a1.t)).json().days).toEqual([]);
    expect(istDay(NOW).slice(0, 7)).toBe(month);
  }, 60_000);

  it("refuses bad dates, extra parameters and no session; an administrator has no analytics permission", async () => {
    const p = await pipeline(), t = await sessionFor(p.userId);
    for (const bad of ["", "?from=2026-12-01", "?from=2026-13-01&to=2026-12-31", "?from=2026-02-30&to=2026-03-01", "?from=2026-12-31&to=2026-12-01", "?from=2026-01-01&to=2026-06-01", "?from=2026-12-01&to=2026-12-31&userId=x", "?from=2026-12-01&to=2026-12-31&accountId=nope"]) {
      expect((await call("GET", `/analytics/daily-pnl${bad}`, t)).statusCode, bad).toBe(422); // the API answers every validation error with 422
    }
    expect((await app.inject({ method: "GET", url: "/analytics/daily-pnl?from=2026-12-01&to=2026-12-31" })).statusCode).toBe(401);
    const c = await owner(), id = randomUUID();
    await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
    await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [id, `${id}@example.invalid`]); await c.query("commit");
    const r = await call("GET", "/analytics/daily-pnl?from=2026-12-01&to=2026-12-31", await sessionFor(id)); expect([403, 404]).toContain(r.statusCode);
  });
});
