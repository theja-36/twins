/**
 * D33 against REAL PostgreSQL (row-level security, the runtime role): a trader may read a shared candidate (its detail and research) only when that candidate was DISTRIBUTED to them.
 * The routes call `candidateVisibleToTrader`; this proves the query itself: distributed -> visible; withheld -> not; another trader -> not; an unknown candidate -> not. SYNTHETIC scan and users.
 */
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import Fastify from "fastify";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { beginScan, candidateVisibleToTrader, insertScanCandidates, recordDistribution } from "../../../packages/database/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { buildOpportunityOps, registerOpportunityRoutes } from "../../../apps/api/src/opportunityApi";
import { buildResearchOps, registerResearchRoutes } from "../../../apps/api/src/researchApi";
import { closeClients, db, newUser, NOW, ownerShared } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const cand = (U: string) => ({ dedupeKey: randomUUID(), underlying: U, exchange: "NSE", side: "BUY", setup: "BREAKOUT", entryKind: "at", entryLow: 100, entryHigh: 100, stopLoss: 98, targets: [104, 108], invalidation: { price: 98, breachWhen: "below" }, rankScore: 60, evidence: [], dataSource: "LIVE", correlationId: randomUUID(), createdAt: NOW, expiresAt: new Date(NOW.getTime() + 3_600_000) });

describe("D33: a candidate is a trader's to read only when it was distributed to them", () => {
  it("distributed -> visible; withheld -> not; another trader -> not; an unknown candidate -> not", async () => {
    const a = await newUser(), b = await newUser(), U = `S${randomUUID().slice(0, 7).toUpperCase().replace(/-/g, "")}`;
    const scan = (await beginScan(db, { scanKind: "TEST", slotKey: randomUUID(), parameters: {}, detectorVersion: "t", dataSource: "LIVE", now: NOW, leaseMs: 60_000 })).scanId;
    const [sent, held] = (await insertScanCandidates(db, scan, [cand(U), { ...cand(U), entryLow: 101, entryHigh: 101 }] as never)).created as [string, string];
    expect(await recordDistribution(db, a.userId, { candidateId: sent, outcome: "DISTRIBUTED", reason: "policy_allows", policyVersion: 1 })).toBe(true);
    expect(await recordDistribution(db, a.userId, { candidateId: held, outcome: "WITHHELD", reason: "source_not_allowed", policyVersion: 1 })).toBe(true);
    expect(await candidateVisibleToTrader(db, a.userId, sent)).toBe(true);
    expect(await candidateVisibleToTrader(db, a.userId, held)).toBe(false);
    expect(await candidateVisibleToTrader(db, b.userId, sent)).toBe(false); // trader B was never sent it
    expect(await candidateVisibleToTrader(db, a.userId, randomUUID())).toBe(false);
  });
});

describe("D33 over HTTP through the real routes (real sessions, real distribution rows)", () => {
  it("a trader reads the candidate sent to them, not one withheld from them nor another trader's, and no list; an administrator reads the lists", async () => {
    const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
    const traderMay = (u: string, c: string) => candidateVisibleToTrader(db, u, c), app = Fastify(); registerAuthRoutes(app, { auth });
    registerOpportunityRoutes(app, { auth, ops: buildOpportunityOps(db), traderMay }); registerResearchRoutes(app, { auth, ops: buildResearchOps(db), traderMay }); // wired as apps/api/src/index.ts wires them
    const tokenFor = async (userId: string): Promise<string> => { const t = newSessionToken(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(t), createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000) }); return t; };
    const a = await newUser(), b = await newUser(), U = `H${randomUUID().slice(0, 7).toUpperCase().replace(/-/g, "")}`, adminId = randomUUID(), c = await ownerShared();
    await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)"); await c.query("insert into users (id, email, password_hash, role) values ($1, $2, 'x', 'ADMIN')", [adminId, `${adminId}@example.invalid`]); await c.query("commit");
    const scan = (await beginScan(db, { scanKind: "TEST", slotKey: randomUUID(), parameters: {}, detectorVersion: "t", dataSource: "LIVE", now: NOW, leaseMs: 60_000 })).scanId;
    const [sent, held] = (await insertScanCandidates(db, scan, [cand(U), { ...cand(U), entryLow: 102, entryHigh: 102 }] as never)).created as [string, string];
    await recordDistribution(db, a.userId, { candidateId: sent, outcome: "DISTRIBUTED", reason: "policy_allows", policyVersion: 1 }); await recordDistribution(db, a.userId, { candidateId: held, outcome: "WITHHELD", reason: "source_not_allowed", policyVersion: 1 });
    const [ta, tb, tadm] = [await tokenFor(a.userId), await tokenFor(b.userId), await tokenFor(adminId)];
    const get = (u: string, t: string) => app.inject({ method: "GET", url: u, headers: { authorization: `Bearer ${t}` } });
    expect((await get(`/opportunities/candidates/${sent}`, ta)).statusCode).toBe(200);
    for (const [u, t, who] of [[`/opportunities/candidates/${held}`, ta, "A, withheld"], [`/opportunities/candidates/${sent}`, tb, "B, never sent"], [`/research/candidates/${sent}/package`, tb, "B, research"], ["/opportunities/candidates", ta, "A, list"], ["/opportunities/scans", ta, "A, scans"], ["/research/agents", ta, "A, agents"]] as const)
      expect((await get(u, t)).statusCode, who).toBe(404);
    expect((await get(`/research/candidates/${sent}/package`, ta)).statusCode, "A, research of the candidate sent to A").not.toBe(404);
    for (const u of ["/opportunities/candidates", "/opportunities/scans", "/research/agents", `/opportunities/candidates/${held}`]) expect((await get(u, tadm)).statusCode, `admin ${u}`).toBe(200);
    await app.close();
  });
});

