/**
 * D5 against REAL PostgreSQL under the real row-level security: a trader sets their OWN capital profile and risk policy through the real routes; the platform's ceilings and the
 * tighten-only rule hold; each save writes its audit row in the same transaction; another user cannot touch it; and the risk engine then sizes from exactly what was saved.
 * SYNTHETIC users, amounts and candidate (the shared trading pipeline's fixtures); nothing here touches a provider.
 */
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { registerUserRoutes } from "../../../apps/api/src/userApi";
import { buildUserOps } from "../../../apps/api/src/userOps";
import { closeClients, db, newUser, NOW, ownerShared, pipeline } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const app = Fastify(); registerUserRoutes(app, { auth, ops: buildUserOps(db, { TWINS_SIZING_MAX_RISK_PCT: "1" } as NodeJS.ProcessEnv), now: () => NOW });
const call = (method: "GET" | "POST", url: string, token: string, payload?: unknown) => app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload !== undefined ? { payload: payload as object } : {}) });
async function sessionFor(userId: string): Promise<string> { const token = newSessionToken(), at = new Date(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(token), createdAt: at, expiresAt: new Date(at.getTime() + 3600_000) }); return token; }
const policy = (o: Record<string, unknown> = {}) => ({ riskPercent: "0.5", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 20, maxLots: 1000, minRewardToRisk: "1.5", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, ...o });
const q = async (sql: string, p: unknown[]) => (await (await ownerShared()).query(sql, p)).rows as Array<Record<string, unknown>>;

describe("a trader's own capital and risk policy", () => {
  it("ceilings, tighten-only, audit, isolation, and sizing from what was saved", async () => {
    const A = await newUser(), B = await newUser(), a = await sessionFor(A.userId), b = await sessionFor(B.userId);
    const read = await call("GET", `/risk/policy?accountId=${A.accountId}`, a);
    expect(read.statusCode).toBe(200); expect(read.json()).toMatchObject({ policy: null, ceilings: { maxRiskPct: 1, maxRiskAmount: null } });

    // capital: a valid profile is saved; available above total is refused
    expect((await call("POST", "/capital/profile", a, { accountId: A.accountId, totalCapital: "1000000", availableCapital: "1200000" })).json()).toMatchObject({ error: "VALIDATION", reasons: ["availableCapital:INVALID:1000000"] });
    expect((await call("POST", "/capital/profile", a, { accountId: A.accountId, totalCapital: "1000000", availableCapital: "1000000" })).json()).toEqual({ accountId: A.accountId, version: 1 });

    // first policy: above the platform's ceiling is refused and nothing is stored
    const over = await call("POST", "/risk/policy", a, { accountId: A.accountId, ...policy({ riskPercent: "2" }) });
    expect(over.statusCode).toBe(422); expect(over.json().reasons).toEqual(["riskPercent:ABOVE_PLATFORM_CEILING:1"]);
    expect(await q("select 1 from user_risk_policies where account_id = $1", [A.accountId])).toHaveLength(0);
    expect((await call("POST", "/risk/policy", a, { accountId: A.accountId, ...policy() })).json()).toEqual({ accountId: A.accountId, version: 1 });

    // later: loosening is refused field by field; tightening is saved as the next version
    const loose = await call("POST", "/risk/policy", a, { accountId: A.accountId, ...policy({ riskPercent: "0.8", maxLots: 2000, minRewardToRisk: "1" }) });
    expect(loose.statusCode).toBe(422); expect(loose.json().reasons).toEqual(["riskPercent:LOOSENS_LIMIT:0.5", "maxLots:LOOSENS_LIMIT:1000", "minRewardToRisk:LOOSENS_LIMIT:1.5"]);
    expect((await call("POST", "/risk/policy", a, { accountId: A.accountId, ...policy({ riskPercent: "0.4" }) })).json()).toEqual({ accountId: A.accountId, version: 2 });

    // another trader cannot save to, or read, this account; a field naming a user is refused
    expect((await call("POST", "/capital/profile", b, { accountId: A.accountId, totalCapital: "1", availableCapital: "1" })).statusCode).toBe(404);
    expect((await call("POST", "/risk/policy", b, { accountId: A.accountId, ...policy() })).statusCode).toBe(404);
    expect((await call("GET", `/risk/policy?accountId=${A.accountId}`, b)).statusCode).toBe(404);
    expect((await call("POST", "/capital/profile", a, { accountId: A.accountId, totalCapital: "1", availableCapital: "1", userId: B.userId })).statusCode).toBe(422);
    expect(await q("select 1 from user_capital_profiles where account_id = $1", [A.accountId])).toHaveLength(1);

    // every save has its audit row, naming the owner; versions cannot be changed or removed
    const audit = await q("select event_type, actor_id, metadata->>'source' as source, metadata->>'version' as version from audit_events where actor_id = $1 and event_type in ('capital_profile.set_by_owner', 'risk_policy.set_by_owner') order by created_at, event_type", [A.userId]);
    expect(audit.map((r) => `${r["event_type"]} v${r["version"]} ${r["source"]}`).sort()).toEqual(["capital_profile.set_by_owner v1 owner_from_screen", "risk_policy.set_by_owner v1 owner_from_screen", "risk_policy.set_by_owner v2 owner_from_screen"]);
    await expect(q("update user_risk_policies set risk_percent = 5 where account_id = $1", [A.accountId])).rejects.toThrow();
    await expect(q("delete from user_capital_profiles where account_id = $1", [A.accountId])).rejects.toThrow();
    const created = await q("select created_by from user_risk_policies where account_id = $1 order by version", [A.accountId]);
    expect(created.map((r) => r["created_by"])).toEqual([`user:${A.userId}`, `user:${A.userId}`]);

    // the risk engine sizes A's next candidate from the version in force: policy v2 (0.4%) and the saved capital
    const p = await pipeline(A);
    const ra = await q("select policy_version, jsonb_path_query_first(result, 'lax $.**.riskPercent') #>> '{}' as risk_percent from risk_assessments where user_id = $1 and candidate_id = $2", [A.userId, p.candId]);
    expect(ra).toEqual([{ policy_version: 2, risk_percent: "0.4" }]);
  });
});

describe("a trader opens their own paper account (found on the running product: nothing created one)", () => {
  it("one paper account per trader, with its PAPER permission and audit row; a repeat returns it; another trader never sees it", async () => {
    // a user with NO account, as the persistent instance's trader was found (newUser() would create one)
    const fresh = randomUUID(); await (await ownerShared()).query("insert into users (id, email, password_hash) values ($1, $2, 'x')", [fresh, `${fresh}@example.invalid`]);
    const t = await sessionFor(fresh), other = await newUser(), o = await sessionFor(other.userId);
    expect((await call("GET", "/accounts", t)).json()).toEqual({ accounts: [] });
    const first = await call("POST", "/accounts", t, {}); expect(first.statusCode).toBe(200);
    const acc = first.json() as { accountId: string; created: boolean; tradingMode: string }; expect(acc).toMatchObject({ created: true, tradingMode: "paper" });
    expect((await call("POST", "/accounts", t, { name: "Second try" })).json()).toEqual({ accountId: acc.accountId, created: false, tradingMode: "paper" });
    expect((await call("GET", "/accounts", t)).json()).toMatchObject({ accounts: [{ id: acc.accountId, name: "Paper account", tradingMode: "paper", baseCurrency: "INR" }] });
    expect((await q("select mode, enabled, changed_by from user_execution_permissions where account_id = $1", [acc.accountId]))).toEqual([{ mode: "PAPER", enabled: true, changed_by: `user:${fresh}` }]);
    expect(await q("select 1 from audit_events where event_type = 'account.paper_opened_by_owner' and entity_id = $1 and actor_id = $2", [acc.accountId, fresh])).toHaveLength(1);
    expect((await call("GET", "/accounts", o)).json().accounts.map((a: { id: string }) => a.id)).not.toContain(acc.accountId);
    expect((await call("POST", "/capital/profile", o, { accountId: acc.accountId, totalCapital: "1", availableCapital: "1" })).statusCode).toBe(404);
    for (const bad of [{ name: "x" }, { name: "<script>" }, { tradingMode: "live" }, { userId: other.userId }]) expect((await call("POST", "/accounts", t, bad)).statusCode, JSON.stringify(bad)).toBe(422);
    // the new account is usable at once: capital and a first policy are accepted for it
    expect((await call("POST", "/capital/profile", t, { accountId: acc.accountId, totalCapital: "500000", availableCapital: "500000" })).json()).toEqual({ accountId: acc.accountId, version: 1 });
    expect((await call("POST", "/risk/policy", t, { accountId: acc.accountId, ...policy() })).json()).toEqual({ accountId: acc.accountId, version: 1 });
  });
});

