/**
 * Phase 7 step 9 (GR-04, migration 0090) against REAL PostgreSQL: an administrator's own idea is the third candidate origin, ADMIN_IDEA, kept apart from Telegram claims and the scanner's discovery.
 *  - the database refuses an idea without an author, a thesis, a stop, an invalidation or an identity, one that claims a scan or a claim, and one "at market";
 *  - it is created NEW with its lifecycle event and its audit row in one transaction; the same idea the same day is a duplicate; its thesis never changes;
 *  - it is claimed by the SAME research queue as any candidate, and REFUSED BY THE SAME RISK RULE as a scanner candidate with the same levels;
 *  - the route admits an administrator who is the feed owner only, explains every refusal with rule codes, audits refusals, and stops when the safety state refuses.
 * SYNTHETIC instruments, levels and bars; nothing here touches a provider.
 */
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { memoryOhlcProvider } from "../../../packages/agents/src/index";
import { ACTIVE_CANDIDATE_STATES, appendCapitalProfile, appendRiskPolicy, auditRefusedAdminIdea, beginScan, createCandidateQueue, getCandidate, insertAdminIdea, insertScanCandidates, listCandidateEvents, listCandidates, type AdminIdeaInsert } from "../../../packages/database/src/index";
import { evaluateCandidateForAccount, memorySpecProvider } from "../../../packages/planning/src/index";
import { evaluateAdminIdea, parseAdminIdea } from "../../../packages/opportunity/src/index";
import { registerAdminIdeaRoutes } from "../../../apps/api/src/adminIdeaApi";
import { FEES, SPEC } from "../../unit/planning/fixtures";
import { NOW, breakoutUp, cfg } from "../../unit/opportunity/fixtures";
import { closeClients, db, newUser, ownerShared } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
async function sessionFor(userId: string): Promise<string> { const token = newSessionToken(), at = new Date(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(token), createdAt: at, expiresAt: new Date(at.getTime() + 3600_000) }); return token; }
async function newAdmin(): Promise<string> { const c = await ownerShared(), id = randomUUID(); await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)"); await c.query("insert into users (id, email, password_hash, role) values ($1, $2, 'x', 'ADMIN')", [id, `${id}@example.invalid`]); await c.query("commit"); return id; }
const q = async (sql: string, p: unknown[] = []) => (await (await ownerShared()).query(sql, p)).rows as Array<Record<string, unknown>>;
const sym = () => `AI${randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase()}`;
const config = cfg({ universe: [] });
const raw = (u: string, o: Record<string, unknown> = {}) => ({ underlying: u, side: "BUY", entryKind: "at", entryLow: 100, entryHigh: 100, stopLoss: 98, targets: [104, 106], invalidationPrice: 98, invalidationCondition: "a close below 98 voids it", thesis: "The synthetic instrument holds its breakout with the trend up", timeframe: "POSITIONAL", ttlMinutes: 600, ...o });
function draftOf(author: string, u: string, o: Record<string, unknown> = {}): AdminIdeaInsert {
  const p = parseAdminIdea(raw(u, o)); if (!p.ok) throw new Error(p.problems.join());
  const r = evaluateAdminIdea(p.idea, { authorUserId: author, now: NOW, config, market: { series: null, seriesProblem: "no market feed is configured", peers: new Map(), active: [] } });
  if (!r.ok) throw new Error(r.problems.join());
  return { ...r.draft, dataSource: "FIXTURE", correlationId: randomUUID() };
}

describe("the database keeps the third origin apart", () => {
  it("refuses an idea that claims a scan or a claim, names no author, states no thesis, has no identity or is at market; accepts a complete one", async () => {
    const author = await newAdmin(), u = sym(), base = { u, author };
    const ins = (cols: Record<string, string | null>) => q(`insert into opportunity_candidates (id, source, state, underlying, exchange, side, entry_kind, entry_low, entry_high, stop_loss, targets, evidence, data_source, correlation_id, created_at, expires_at, dedupe_key, invalidation, thesis, provenance, scan_id)
      values (gen_random_uuid(), 'ADMIN_IDEA', 'NEW', $1, 'NSE', 'BUY', $2, 100, 100, $3, '[104]'::jsonb, '[]'::jsonb, 'FIXTURE', gen_random_uuid(), $4::timestamptz, $4::timestamptz + interval '1 hour', $5, $6::jsonb, $7, $8::jsonb, $9::uuid)`,
      [base.u, cols["entry_kind"] ?? "at", cols["stop_loss"] === undefined ? "98" : cols["stop_loss"], NOW.toISOString(), cols["dedupe_key"] === undefined ? randomUUID() : cols["dedupe_key"], cols["invalidation"] === undefined ? '{"price":98}' : cols["invalidation"],
        cols["thesis"] === undefined ? "a thesis long enough to be accepted here" : cols["thesis"], cols["provenance"] === undefined ? JSON.stringify({ authorUserId: base.author }) : cols["provenance"], cols["scan_id"] ?? null]);
    await expect(ins({ provenance: "{}" })).rejects.toThrow(/admin_idea_check/);
    await expect(ins({ provenance: JSON.stringify({ authorUserId: 7 }) })).rejects.toThrow(/admin_idea_check/);
    await expect(ins({ thesis: null })).rejects.toThrow(/admin_idea_check/);
    await expect(ins({ thesis: "too short" })).rejects.toThrow(/admin_idea_check/);
    await expect(ins({ stop_loss: null })).rejects.toThrow(/admin_idea_check/);
    await expect(ins({ invalidation: null })).rejects.toThrow(/admin_idea_check/);
    await expect(ins({ dedupe_key: null })).rejects.toThrow(/admin_idea_check/);
    await expect(ins({ entry_kind: "market" })).rejects.toThrow(/admin_idea_check/);
    const scan = (await beginScan(db, { scanKind: "TEST", slotKey: randomUUID(), parameters: {}, detectorVersion: "t", dataSource: "FIXTURE", now: NOW, leaseMs: 60_000 })).scanId;
    await expect(ins({ scan_id: scan })).rejects.toThrow(/origin_check/);
    await ins({});
    expect(await q("select count(*)::int n from opportunity_candidates where underlying = $1 and source = 'ADMIN_IDEA'", [u])).toEqual([{ n: 1 }]);
    // the unknown origin is still refused, and the attribution table accepts exactly the three
    await expect(q("update opportunity_candidates set source = 'MANUAL' where underlying = $1", [u])).rejects.toThrow();
    const def = await q("select pg_get_constraintdef(oid) d from pg_constraint where conname = 'outcome_attributions_candidate_source_check'");
    expect(String(def[0]?.["d"])).toMatch(/TELEGRAM.*INDEPENDENT.*ADMIN_IDEA/);
  });
});

describe("the store", () => {
  it("creates a NEW candidate with its lifecycle event and audit row; the same idea the same day is a duplicate; the thesis never changes", async () => {
    const author = await newAdmin(), u = sym(), d = draftOf(author, u);
    const a = await insertAdminIdea(db, d);
    expect(a.status).toBe("CREATED");
    expect(await getCandidate(db, a.candidateId)).toMatchObject({ source: "ADMIN_IDEA", state: "NEW", underlying: u, side: "BUY", entryKind: "at", stopLoss: 98, targets: [104, 106], rankScore: null, stateReason: "ADMIN_IDEA_SUBMITTED" });
    expect(await listCandidateEvents(db, a.candidateId)).toMatchObject([{ fromState: null, toState: "NEW", reason: "ADMIN_IDEA_SUBMITTED" }]);
    const row = (await q("select scan_id, claim_id, thesis, provenance, validation_status, missing_information from opportunity_candidates where id = $1", [a.candidateId]))[0]!;
    expect(row).toMatchObject({ scan_id: null, claim_id: null, validation_status: "UNVERIFIED", provenance: { authorUserId: author, policyVersion: "admin-idea-v1" } });
    expect(await q("select actor_id, metadata->>'origin' o from audit_events where event_type = 'candidate.admin_idea_submitted' and entity_id = $1", [a.candidateId])).toEqual([{ actor_id: author, o: "ADMIN_IDEA" }]);
    expect(await insertAdminIdea(db, { ...d, correlationId: randomUUID() })).toEqual({ status: "DUPLICATE", candidateId: a.candidateId });
    expect(await q("select count(*)::int n from audit_events where event_type = 'candidate.admin_idea_submitted' and entity_id = $1", [a.candidateId])).toEqual([{ n: 1 }]);
    await expect(q("update opportunity_candidates set thesis = 'a different thesis that is long enough' where id = $1", [a.candidateId])).rejects.toThrow(/never change/);
    await expect(q("update opportunity_candidates set provenance = '{\"authorUserId\":\"someone\"}'::jsonb where id = $1", [a.candidateId])).rejects.toThrow(/never change/);
    await auditRefusedAdminIdea(db, { authorUserId: author, underlying: u, side: "BUY", problems: ["stopLoss:NOT_PROTECTIVE", "free text that is not a code!"] });
    expect(await q("select metadata->'problems' p from audit_events where event_type = 'candidate.admin_idea_refused' and actor_id = $1", [author])).toEqual([{ p: ["stopLoss:NOT_PROTECTIVE"] }]);
  });
  it("is claimed by the same research queue as any candidate", async () => {
    const author = await newAdmin(), u = sym(), { candidateId } = await insertAdminIdea(db, draftOf(author, u));
    const queue = createCandidateQueue(db, { underlyings: [u] }), c = await queue.claimNext(NOW, []);
    expect(c).toMatchObject({ id: candidateId, source: "ADMIN_IDEA" });
    expect((await getCandidate(db, candidateId))!.state).toBe("IN_RESEARCH");
    expect((await listCandidates(db, { states: ACTIVE_CANDIDATE_STATES, source: "ADMIN_IDEA", limit: 5, scope: { underlyings: [u] } })).map((x) => x.id)).toEqual([candidateId]);
  });
  it("is refused by the SAME risk rule as a scanner candidate with the same levels", async () => {
    const author = await newAdmin(), u = sym(), tr = await newUser();
    await appendCapitalProfile(db, tr.userId, { accountId: tr.accountId, totalCapital: "1000000", availableCapital: "1000000", maxPositionNotionalPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
    await appendRiskPolicy(db, tr.userId, { accountId: tr.accountId, riskPercent: "1", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 5, maxLots: 1000, minRewardToRisk: "5", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
    const idea = (await insertAdminIdea(db, draftOf(author, u))).candidateId;
    const scan = (await beginScan(db, { scanKind: "TEST", slotKey: randomUUID(), parameters: {}, detectorVersion: "t", dataSource: "FIXTURE", now: NOW, leaseMs: 60_000 })).scanId;
    const [scanned] = (await insertScanCandidates(db, scan, [{ dedupeKey: randomUUID(), underlying: u, exchange: "NSE", side: "BUY", setup: "BREAKOUT", entryKind: "at", entryLow: 100, entryHigh: 100, stopLoss: 98, targets: [104, 106], invalidation: { price: 98 }, rankScore: 60, evidence: [], dataSource: "FIXTURE", correlationId: randomUUID(), createdAt: NOW, expiresAt: new Date(NOW.getTime() + 3600_000) }])).created;
    const specs = memorySpecProvider({ instruments: [{ ...SPEC, underlying: u }], fees: [FEES] });
    const portfolio = { name: "t", portfolioFor: async () => ({ openPositions: [], realizedLossToday: "0", equityCurve: null, asOf: NOW.toISOString() }) };
    for (const id of [idea, scanned!]) await evaluateCandidateForAccount({ db, specs, regime: null, portfolio, quotes: null, strategy: null, now: () => NOW }, { userId: tr.userId, accountId: tr.accountId, candidate: (await getCandidate(db, id))! });
    const rows = await q("select candidate_id, verdict, blockers::text b from risk_assessments where user_id = $1 order by candidate_id", [tr.userId]);
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(String(r["b"])).toContain("REWARD_TO_RISK_TOO_LOW");
    expect(rows[0]!["verdict"]).toBe(rows[1]!["verdict"]);
  });
});

describe("the route", () => {
  it("admits the feed owner's administrator session only, explains refusals with codes and audits them, and stops when the safety state refuses", async () => {
    const owner = await newAdmin(), other = await newAdmin(), tr = await newUser(), u = sym();
    const series = breakoutUp(u), last = series.bars[series.bars.length - 1]!.close, ohlc = memoryOhlcProvider({ name: "fixture-ohlc", asOf: NOW.toISOString(), series: { [`NSE:${u}`]: series } });
    let safe = true;
    const app = Fastify();
    registerAdminIdeaRoutes(app, { auth, marketFeed: { mode: "OWNER_ONLY", ownerUserId: owner } as never, config, ohlc, now: () => NOW,
      refuse: async () => { if (!safe) throw Object.assign(new Error("refused"), { code: "safety_refused" }); },
      store: { activePeers: async () => [], insert: (d) => insertAdminIdea(db, d), refused: (o) => auditRefusedAdminIdea(db, o) } });
    const call = (token: string, payload: unknown) => app.inject({ method: "POST", url: "/admin/opportunities/ideas", headers: { authorization: `Bearer ${token}` }, payload: payload as object });
    const t = await sessionFor(owner), o = await sessionFor(other), tt = await sessionFor(tr.userId);
    const good = raw(u, { entryLow: last, entryHigh: last, stopLoss: last - 2, invalidationPrice: last - 2, targets: [last + 3, last + 5] });

    expect((await call(tt, good)).statusCode).toBe(403); // a trader
    expect((await call(o, good)).statusCode).toBe(403); // an administrator who is not the feed owner (D3)
    const bad = await call(t, { ...good, side: "LONG", thesis: "short" });
    expect(bad.statusCode).toBe(422); expect((bad.json() as { reasons: string[] }).reasons).toEqual(["side:INVALID", "thesis:LENGTH_20_TO_1000"]);
    const refused = await call(t, { ...good, stopLoss: last + 1 });
    expect(refused.statusCode).toBe(422); expect((refused.json() as { reasons: string[] }).reasons).toContain("stopLoss:NOT_PROTECTIVE");
    expect((await q("select metadata from audit_events where event_type = 'candidate.admin_idea_refused' and actor_id = $1", [owner]))[0]?.["metadata"]).toMatchObject({ origin: "ADMIN_IDEA", underlying: u, problems: expect.arrayContaining(["stopLoss:NOT_PROTECTIVE"]) });
    expect((await call(t, { ...good, userId: tr.userId })).statusCode).toBe(422); // an unknown field (here an identity) is refused

    safe = false; const stop = await call(t, good); safe = true;
    expect(stop.statusCode).toBe(409); expect((stop.json() as { reasons: string[] }).reasons).toEqual(["safety_refused"]);

    const ok = await call(t, good);
    expect(ok.statusCode).toBe(200);
    const body = ok.json() as { state: string; candidateId: string; validationStatus: string; structureChecked: boolean };
    expect(body).toMatchObject({ state: "CREATED", origin: "ADMIN_IDEA", validationStatus: "PARTIALLY_VERIFIED", structureChecked: true });
    expect(await getCandidate(db, body.candidateId)).toMatchObject({ source: "ADMIN_IDEA", state: "NEW", underlying: u });
    expect((await call(t, good)).json()).toMatchObject({ state: "DUPLICATE", candidateId: body.candidateId });
    expect(await q("select count(*)::int n from opportunity_candidates where underlying = $1", [u])).toEqual([{ n: 1 }]);
  });
});
