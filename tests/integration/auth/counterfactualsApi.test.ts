/**
 * PHASE 9 STEP 30 (OL-02) on REAL PostgreSQL, through the session-protected route: GET /counterfactuals, the HYPOTHETICAL results of a trader's own decisions NOT taken.
 *  - role isolation: each trader sees only their own; an administrator gets NOT_FOUND (an administrator holds no private permission) and no data function runs; no session is 401;
 *    an identity field in the query is refused (identity comes from the session);
 *  - separation: the response says HYPOTHETICAL and names its version; the trader's actual figures (analytics outcomes, the portfolio's realised result) are byte-identical before and after
 *    counterfactuals are recorded and read;
 *  - only whitelisted fields are relayed (no raw stored JSON); a row that is not a counterfactual of this version is never shown.
 * Synthetic fixtures only (the shared trading pipeline and hand-made bars).
 */
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { approveDecision, rejectDecision } from "../../../packages/decision/src/index";
import { getDecision } from "../../../packages/database/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerUserRoutes } from "../../../apps/api/src/userApi";
import { buildUserOps } from "../../../apps/api/src/userOps";
import { COUNTERFACTUAL_QUESTION, runCounterfactualCycle } from "../../../services/worker/src/counterfactuals";
import { closeClients, db, evalDeps, NOW, owner, pipeline, px, trade } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const store = sqlAuthStore(db);
const auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const seen: string[] = [];
const base = buildUserOps(db, process.env, () => NOW, { name: "memory-fixture", dataSource: "FIXTURE", price: async () => px.current });
const ops = { ...base, counterfactuals: (u: string, limit: number) => { seen.push(u); return base.counterfactuals(u, limit); } };
const app = Fastify(); registerAuthRoutes(app, { auth }); registerUserRoutes(app, { auth, ops, now: () => NOW });
const call = (url: string, token?: string) => app.inject({ method: "GET", url, headers: token ? { authorization: `Bearer ${token}` } : {} });
async function sessionFor(userId: string): Promise<string> { const token = newSessionToken(), created = new Date(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(token), createdAt: created, expiresAt: new Date(created.getTime() + 3600_000) }); return token; }
async function makeAdmin(): Promise<string> {
  const c = await owner(), id = randomUUID();
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
  await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [id, `${id}@example.invalid`]); await c.query("commit");
  return id;
}
const ON = { enabled: true, intervalMs: 60_000, horizonBars: 20, batch: 50 };
/** Rejects the pipeline's decision and builds 15-minute bars that open after it: [entry bar, the bar that decides]. */
async function rejected(second: { open: number; high: number; low: number; close: number }) {
  const p = await pipeline(); await rejectDecision(evalDeps(), { userId: p.userId, decisionId: p.decisionId, idempotencyKey: `reject-${p.decisionId.slice(0, 8)}`, reason: "not for me" });
  const d = (await getDecision(db, p.userId, p.decisionId))!, from = Date.parse(d.validFrom) + 1000, t = (k: number): string => new Date(from + k * 900_000).toISOString();
  return { p, d, bars: [{ t: t(0), open: 100.5, high: 101, low: 99.8, close: 100.2, volume: null }, { t: t(1), ...second, volume: null }] };
}

describe("GET /counterfactuals: hypothetical results, each trader's own", () => {
  it("each trader sees only their own; the response is HYPOTHETICAL with whitelisted fields; the actual figures are byte-identical before and after", async () => {
    const a = await rejected({ open: 100.2, high: 104.5, low: 100, close: 104.2 }), b = await rejected({ open: 99, high: 99.5, low: 97.5, close: 98 }); // a: fills at 100, target 104 (+2R); b: stopped at 98 (-1R)
    const taken = await pipeline({ userId: a.p.userId, accountId: a.p.accountId }); await approveDecision(evalDeps(), { userId: taken.userId, decisionId: taken.decisionId, idempotencyKey: `approve-${taken.decisionId.slice(0, 8)}` }); await trade(taken, "open");
    const ta = await sessionFor(a.p.userId), tb = await sessionFor(b.p.userId);
    const actual = async (t: string) => JSON.stringify({ outcomes: (await call("/analytics/outcomes?limit=200", t)).json().data, portfolio: (await call(`/portfolio?accountId=${a.p.accountId}`, t)).json().facts });
    const before = await actual(ta);
    expect((await call("/counterfactuals", ta)).json()).toMatchObject({ kind: "HYPOTHETICAL", counterfactuals: [], summary: { total: 0, concluded: 0, meanRGross: null } }); // nothing recorded yet
    const candles = { name: "fixture-ohlc", candles: async (q: { symbol: string }) => (q.symbol === a.p.u ? { intervalSeconds: 900, bars: a.bars } : q.symbol === b.p.u ? { intervalSeconds: 900, bars: b.bars } : null) };
    const later = new Date(Math.max(Date.parse(a.d.validUntil), Date.parse(b.d.validUntil)) + 86_400_000);
    expect(await runCounterfactualCycle({ db, candles, config: ON, now: () => later, users: [a.p.userId, b.p.userId] })).toMatchObject({ examined: 2, recorded: 2 }); // the TAKEN decision is never examined
    const ra = await call("/counterfactuals", ta); expect(ra.statusCode, ra.body).toBe(200); const ja = ra.json();
    expect(ja).toMatchObject({ kind: "HYPOTHETICAL", version: "counterfactual-plan-v1", summary: { total: 1, concluded: 1, meanRGross: 2, targetShare: 1, enoughToRead: false, byStatus: { TARGET_1: 1 } } });
    expect(ja.notes.join(" ")).toMatch(/not your performance and is never added to it/);
    expect(ja.counterfactuals).toHaveLength(1);
    expect(ja.counterfactuals[0]).toEqual({ id: expect.any(String), decisionId: a.p.decisionId, evaluatedAt: expect.any(String), status: "TARGET_1", reason: null, entry: { at: a.bars[0]!.t, price: 100 }, exit: { at: a.bars[1]!.t, price: 104, reason: "TARGET_1" },
      rGross: 2, barsHeld: 2, ambiguous: false, intervalSeconds: 900, horizonBars: 20, decisionState: "REJECTED", source: "fixture-ohlc",
      plan: { underlying: a.p.u, exchange: "NSE", side: "BUY", setup: "BREAKOUT", entryLow: 100, entryHigh: 100, stopLoss: 98, targets: [104, 108, 112], decidedAt: new Date(a.d.validFrom).toISOString() } }); // exactly these fields: nothing else from the stored row
    const jb = (await call("/counterfactuals", tb)).json(); expect(jb.counterfactuals.map((x: { decisionId: string }) => x.decisionId)).toEqual([b.p.decisionId]); expect(jb.summary).toMatchObject({ total: 1, meanRGross: -1, targetShare: 0, byStatus: { STOPPED: 1 } });
    expect(JSON.stringify(ja)).not.toContain(b.p.decisionId); expect(JSON.stringify(jb)).not.toContain(a.p.decisionId); // isolation both ways
    if (process.env["R5_CAPTURE"] === "1") writeFileSync("frontend/e2e/fixtures/counterfactuals.sample.json", JSON.stringify({ _note: "Captured from the REAL route GET /counterfactuals by tests/integration/auth/counterfactualsApi.test.ts (R5_CAPTURE=1): two traders' own responses. Synthetic fixture bars, labelled fixture-ohlc. HYPOTHETICAL results of decisions not taken.", traderA: ja, traderB: jb }, null, 1));
    expect(await actual(ta)).toBe(before); // ACCEPTANCE: recording and reading counterfactuals moved no actual figure
    const c = await owner(); await c.query("insert into counterfactual_reviews (id, candidate_id, decision_id, user_id, question, result) values (gen_random_uuid(), $1, $2, $3, 'another question', $4::jsonb)", [a.p.candId, a.p.decisionId, a.p.userId, JSON.stringify({ kind: "NOTE", status: "TARGET_1", rGross: 9 })]);
    expect((await call("/counterfactuals", ta)).json().counterfactuals.map((x: { status: string; rGross: number }) => [x.status, x.rGross])).toEqual([["TARGET_1", 2]]); // not a counterfactual of this version: never shown, never counted
    expect((await c.query("select count(*)::int n from counterfactual_reviews where user_id = $1 and question = $2", [a.p.userId, COUNTERFACTUAL_QUESTION])).rows[0].n).toBe(1);
  }, 240_000);
  it("an administrator gets NOT_FOUND and no data function runs; no session is 401; an identity field or a bad limit is refused", async () => {
    const admin = await makeAdmin(), t = await sessionFor(admin); seen.length = 0;
    const r = await call("/counterfactuals", t); expect(r.statusCode).toBe(404); expect(r.json()).toMatchObject({ error: "NOT_FOUND" }); expect(seen).toEqual([]);
    expect((await call("/counterfactuals")).statusCode).toBe(401);
    const p = await pipeline(), tt = await sessionFor(p.userId);
    for (const q of ["userId", "user_id", "ownerId"]) { const x = await call(`/counterfactuals?${q}=${admin}`, tt); expect(x.statusCode, q).toBe(422); expect(x.json()).toMatchObject({ error: "VALIDATION" }); }
    for (const l of ["0", "201", "x", "1.5"]) expect((await call(`/counterfactuals?limit=${l}`, tt)).statusCode, l).toBe(422);
    expect((await call("/counterfactuals?accountId=x", tt)).statusCode).toBe(422); // unknown parameter
    expect((await call("/counterfactuals?limit=5", tt)).json()).toMatchObject({ kind: "HYPOTHETICAL", counterfactuals: [] });
  }, 120_000);
});
