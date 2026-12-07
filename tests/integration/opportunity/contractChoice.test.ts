/**
 * D22 "you pick it" against REAL PostgreSQL: the feed owner chooses a quoted option for a scanner candidate on an index; the choice becomes a new candidate naming the contract with the
 * person's premium levels, the index candidate is superseded, an audit row records it, and the risk engine then SIZES the new candidate on the option's own terms.
 * SYNTHETIC scan, quotes, terms and fees (the shared pipeline's fixtures); nothing here touches a provider.
 */
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { appendCapitalProfile, appendRiskPolicy, beginScan, getCandidate, insertChosenContractCandidate, insertScanCandidates } from "../../../packages/database/src/index";
import { evaluateCandidateForAccount, memorySpecProvider } from "../../../packages/planning/src/index";
import { registerContractChoiceRoutes } from "../../../apps/api/src/contractChoiceApi";
import { FEES, SPEC } from "../../unit/planning/fixtures";
import { closeClients, db, newUser, NOW, ownerShared } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
async function sessionFor(userId: string): Promise<string> { const token = newSessionToken(), at = new Date(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(token), createdAt: at, expiresAt: new Date(at.getTime() + 3600_000) }); return token; }
const q = async (sql: string, p: unknown[]) => (await (await ownerShared()).query(sql, p)).rows as Array<Record<string, unknown>>;
const U = `IDX${randomUUID().slice(0, 6).toUpperCase()}`; // a synthetic index name per run
/** D25: discovery and contract choice are an ADMINISTRATOR's tools (the feed owner here is an administrator account). */
async function newAdmin(): Promise<string> { const c = await ownerShared(), id = randomUUID(); await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)"); await c.query("insert into users (id, email, password_hash, role) values ($1, $2, 'x', 'ADMIN')", [id, `${id}@example.invalid`]); await c.query("commit"); return id; }
const QUOTED = [{ exchange: "NSE", underlying: U, expiry: "2031-01-30", strike: 24500, optionType: "CE" as const, premium: 120, bid: 119.8, ask: 120.2, asOf: NOW.toISOString() }];

describe("the feed owner picks a contract for an index candidate", () => {
  it("lists only quoted calls for a bullish setup; the choice becomes a new candidate; the old one is superseded; the risk engine sizes the new one on its premium", async () => {
    const owner = { userId: await newAdmin() }, other = { userId: await newAdmin() }, tr = await newUser(), t = await sessionFor(owner.userId), o = await sessionFor(other.userId), tt = await sessionFor(tr.userId);
    const app = Fastify();
    registerContractChoiceRoutes(app, { auth, marketFeed: { mode: "OWNER_ONLY", ownerUserId: owner.userId } as never, now: () => NOW, quoted: () => ({ rows: QUOTED, asOf: NOW.toISOString() }),
      store: { getCandidate: async (id) => { const c = await getCandidate(db, id); return c ? { id: c.id, source: c.source, state: c.state, underlying: c.underlying, exchange: c.exchange, side: c.side, strike: c.strike, optionType: c.optionType, expiresAt: c.expiresAt } : null; }, choose: (x) => insertChosenContractCandidate(db, x) } });
    const call = (method: "GET" | "POST", url: string, token: string, payload?: unknown) => app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload !== undefined ? { payload: payload as object } : {}) });

    // a scanner candidate on the index (no contract), as the scanner writes it
    const scan = (await beginScan(db, { scanKind: "TEST", slotKey: randomUUID(), parameters: {}, detectorVersion: "t", dataSource: "LIVE", now: NOW, leaseMs: 60_000 })).scanId;
    const [parentId] = (await insertScanCandidates(db, scan, [{ dedupeKey: randomUUID(), underlying: U, exchange: "NSE", side: "BUY", setup: "BREAKOUT", entryKind: "above", entryLow: 25000, entryHigh: 25000, stopLoss: 24900, targets: [25150], invalidation: null, rankScore: 60, evidence: [], dataSource: "LIVE", correlationId: randomUUID(), createdAt: NOW, expiresAt: new Date(NOW.getTime() + 3600_000) }])).created as [string];

    const list = await call("GET", `/opportunities/candidates/${parentId}/contracts`, t);
    expect(list.statusCode).toBe(200); expect(list.json()).toMatchObject({ available: true, optionType: "CE", contracts: [{ strike: 24500, expiry: "2031-01-30", premium: 120 }] });
    expect((await call("GET", `/opportunities/candidates/${parentId}/contracts`, o)).statusCode).toBe(403); // not the feed owner
    expect((await call("GET", `/opportunities/candidates/${parentId}/contracts`, tt)).statusCode).toBe(404); // a trader never reaches discovery tools (D25)

    const bad = await call("POST", `/opportunities/candidates/${parentId}/contract`, t, { expiry: "2031-01-30", strike: 24500, optionType: "CE", entry: 120, stopLoss: 130, targets: [150] });
    expect(bad.statusCode).toBe(422); expect((bad.json() as { reasons: string[] }).reasons.some((r) => r.startsWith("stop_loss_"))).toBe(true);
    const ok = await call("POST", `/opportunities/candidates/${parentId}/contract`, t, { expiry: "2031-01-30", strike: 24500, optionType: "CE", entry: 120, stopLoss: 96, targets: [150, 170] });
    expect(ok.statusCode).toBe(200); const childId = (ok.json() as { candidateId: string }).candidateId;

    const child = await getCandidate(db, childId), parent = await getCandidate(db, parentId);
    expect(child).toMatchObject({ source: "INDEPENDENT", state: "NEW", underlying: U, strike: 24500, optionType: "CE", expiry: "2031-01-30", side: "BUY", entryLow: 120, stopLoss: 96, targets: [150, 170], dataSource: "LIVE" });
    expect(parent).toMatchObject({ state: "SUPERSEDED", supersededBy: childId, stateReason: "CONTRACT_CHOSEN_BY_PERSON" });
    expect(await q("select actor_id from audit_events where event_type = 'candidate.contract_chosen' and entity_id = $1", [childId])).toEqual([{ actor_id: owner.userId }]);
    const ev = (await q("select evidence from opportunity_candidates where id = $1", [childId]))[0]?.["evidence"] as Array<Record<string, unknown>>;
    expect(ev.at(-1)).toMatchObject({ kind: "CONTRACT_CHOSEN_BY_PERSON", parentCandidateId: parentId, chosenBy: `user:${owner.userId}`, levels: { basis: "premium", enteredBy: "person" }, quoteAtChoice: { premium: 120 } });
    // the same index candidate cannot take a second contract: it is superseded
    expect((await call("POST", `/opportunities/candidates/${parentId}/contract`, t, { expiry: "2031-01-30", strike: 24500, optionType: "CE", entry: 120, stopLoss: 96, targets: [150] })).statusCode).toBe(422);
    expect((await call("GET", `/opportunities/candidates/${childId}/contracts`, t)).json()).toMatchObject({ available: false, reason: "already_names_a_contract" });

    // the risk engine sizes the NEW candidate for a TRADER's account on the option's own terms (test-only terms and fees for the synthetic index's option)
    await appendCapitalProfile(db, tr.userId, { accountId: tr.accountId, totalCapital: "1000000", availableCapital: "1000000", maxPositionNotionalPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
    await appendRiskPolicy(db, tr.userId, { accountId: tr.accountId, riskPercent: "1", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 5, maxLots: 1000, minRewardToRisk: "1.5", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
    const specs = memorySpecProvider({ instruments: [{ ...SPEC, underlying: U, instrumentType: "option", segment: "OPT-TEST", lotSize: "25" }], fees: [{ ...FEES, segment: "OPT-TEST" }] });
    const portfolio = { name: "t", portfolioFor: async () => ({ openPositions: [], realizedLossToday: "0", equityCurve: null, asOf: NOW.toISOString() }) };
    await evaluateCandidateForAccount({ db, specs, regime: null, portfolio, quotes: null, strategy: null, now: () => NOW }, { userId: tr.userId, accountId: tr.accountId, candidate: (await getCandidate(db, childId))! });
    const ra = await q("select verdict, blockers::text as b, jsonb_path_query_first(result, 'lax $.**.lots') #>> '{}' as lots from risk_assessments where user_id = $1 and candidate_id = $2", [tr.userId, childId]);
    expect(ra).toHaveLength(1);
    expect(String(ra[0]?.["b"])).not.toMatch(/SPEC_UNAVAILABLE|FEES_UNAVAILABLE/); // the contract has terms: it is sized, unlike the index it came from
    expect(Number(ra[0]?.["lots"])).toBeGreaterThan(0);
  });
});
