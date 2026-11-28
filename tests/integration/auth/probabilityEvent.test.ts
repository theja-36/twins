/**
 * PHASE 9 STEP 36 (PB-01) on REAL PostgreSQL, through the session-protected route: GET /decisions/:id carries the decision's precise probability event, from the stored decision and its
 * candidate, with NO probability (not estimated). Another trader's decision stays NOT_FOUND. Synthetic fixtures only (entry 100, stop 98, targets 104 / 108 / 112).
 */
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerUserRoutes } from "../../../apps/api/src/userApi";
import { buildUserOps } from "../../../apps/api/src/userOps";
import { closeClients, db, getDecision, NOW, pipeline, px } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const app = Fastify(); registerAuthRoutes(app, { auth }); registerUserRoutes(app, { auth, ops: buildUserOps(db, process.env, () => NOW, { name: "memory-fixture", dataSource: "FIXTURE", price: async () => px.current }), now: () => NOW });
async function sessionFor(userId: string): Promise<string> { const token = newSessionToken(), c = new Date(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(token), createdAt: c, expiresAt: new Date(c.getTime() + 3600_000) }); return token; }

describe("GET /decisions/:id: the precise probability event (PB-01)", () => {
  it("defined from the stored decision and candidate, probability null; another trader's decision is NOT_FOUND", async () => {
    const p = await pipeline(), q = await pipeline(), t = await sessionFor(p.userId), d = (await getDecision(db, p.userId, p.decisionId))!;
    const r = await app.inject({ method: "GET", url: `/decisions/${p.decisionId}`, headers: { authorization: `Bearer ${t}` } }); expect(r.statusCode, r.body).toBe(200);
    expect(r.json().probabilityEvent).toMatchObject({ version: "probability-event-v1", event: "FIRST_TARGET_BEFORE_STOP", measurable: true, instrument: `NSE:${p.u}`, priceBasis: "UNDERLYING", side: "BUY", stop: 98, firstTarget: 104, probability: null,
      window: { from: new Date(d.validFrom).toISOString(), until: new Date(d.validUntil).toISOString() } });
    expect(r.json().probabilityEvent.statement).toMatch(new RegExp(`^Buy NSE:${p.u}: after a fill between .* IST and .* IST, the price reaches the first target 104 before the stop 98`));
    expect((await app.inject({ method: "GET", url: `/decisions/${q.decisionId}`, headers: { authorization: `Bearer ${t}` } })).statusCode).toBe(404);
  }, 120_000);
});
