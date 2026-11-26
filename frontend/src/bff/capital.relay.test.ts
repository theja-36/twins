/** Stage 09.5: capital profile, risk policy and risk controls through the REAL relay handler. Fixtures are the REAL backend output shapes proved by tests/integration/api-contracts/paperAndControlShapes.test.ts (CAPITAL_*, POLICY_*, CONTROL_KEYS). */
import { describe, expect, it } from "vitest";
import { relay } from "./handlers";
import { cfgHost, fakeFetch, get, sessionCookie, TOKEN } from "@/test/helpers";

const ACC = "33333333-3333-4333-8333-333333333333", ID = "11111111-1111-4111-8111-111111111111";
const PROFILE = { id: ID, accountId: ACC, version: 2, totalCapital: "2500000", availableCapital: "2100000.50", maxPositionNotionalPct: "25", currency: "INR", effectiveFrom: "2026-11-12T04:36:00.000Z" };
const CAPITAL = { accountId: ACC, isolation: "PER_USER_ACCOUNT", effective: PROFILE, versions: [PROFILE] };
const POLICY = { id: ID, accountId: ACC, version: 2, riskPercent: "1", maxRiskPerTrade: null, maxDailyLoss: "50000", maxConcurrentPositions: 6, maxLots: 20, minRewardToRisk: "1.5", allowedUnderlyings: ["NIFTY"], maxDrawdownPct: "10", maxPortfolioExposurePct: null, maxCorrelatedRiskPct: "3", effectiveFrom: "2026-11-12T04:36:00.000Z" };
const CONTROL = { id: ID, userId: ID, scope: "USER", scopeKey: null, kind: "DAILY_LOSS_HALT", reason: "daily loss limit reached", setAt: "2026-11-12T05:00:00.000Z", expiresAt: "2026-11-13T00:00:00.000Z" };
const rel = (path: string, headers: Record<string, string> = { cookie: sessionCookie }) => get(`/api/session${path}`, headers);
const run = (path: string, body: unknown, status = 200) => { const f = fakeFetch(() => ({ status, body })); return relay(rel(path), path.split("?")[0]!.split("/").filter(Boolean), { cfg: cfgHost(), fetcher: f.fetcher }).then((res) => ({ res, f })); };

describe("capital and risk reads through the relay", () => {
  it("capital profile: session token only, exact decimal strings, createdAt/createdBy never forwarded", async () => {
    const { res, f } = await run(`/capital/profile?accountId=${ACC}`, { ...CAPITAL, effective: { ...PROFILE, createdBy: "operator:secret" }, versions: [{ ...PROFILE, createdBy: "operator:secret" }] });
    expect(res.status).toBe(200); const u = f.seen[0]!; expect(u.headers["authorization"]).toBe(`Bearer ${TOKEN}`); expect(u.headers["x-api-key"]).toBeUndefined();
    const body = await res.json(); expect(body).toEqual(CAPITAL); expect(JSON.stringify(body)).not.toContain("operator:secret");
  });
  it("a numeric amount, or a non-decimal string, refuses the whole response (nothing is coerced)", async () => {
    expect((await run(`/capital/profile?accountId=${ACC}`, { ...CAPITAL, effective: { ...PROFILE, totalCapital: 2500000 } })).res.status).toBe(502);
    expect((await run(`/capital/profile?accountId=${ACC}`, { ...CAPITAL, effective: { ...PROFILE, availableCapital: "lots" } })).res.status).toBe(502);
  });
  it("no capital in force stays null, with an empty version list", async () => { expect(await (await run(`/capital/profile?accountId=${ACC}`, { accountId: ACC, isolation: "PER_USER_ACCOUNT", effective: null, versions: [] })).res.json()).toEqual({ accountId: ACC, isolation: "PER_USER_ACCOUNT", effective: null, versions: [] }); });
  it("risk policy: unset limits stay null (never zero); no policy is {policy: null}", async () => {
    const CEIL = { maxRiskPct: 1, maxRiskAmount: null, maxExposurePct: 100, maxGroupRiskPct: 3 };
    expect(await (await run(`/risk/policy?accountId=${ACC}`, { accountId: ACC, policy: { ...POLICY, createdBy: "x" }, ceilings: CEIL })).res.json()).toEqual({ accountId: ACC, policy: POLICY, ceilings: CEIL });
    expect(await (await run(`/risk/policy?accountId=${ACC}`, { accountId: ACC, policy: null, ceilings: CEIL })).res.json()).toEqual({ accountId: ACC, policy: null, ceilings: CEIL });
    expect((await run(`/risk/policy?accountId=${ACC}`, { accountId: ACC, policy: null })).res.status).toBe(502); // the ceilings are part of the answer: a reply without them is not trusted
  });
  it("risk controls: only the declared fields; an unknown control kind refuses the response", async () => {
    expect(await (await run("/risk/controls", { controls: [{ ...CONTROL, extra: "x" }] })).res.json()).toEqual({ controls: [CONTROL] });
    expect((await run("/risk/controls", { controls: [{ ...CONTROL, kind: "MADE_UP" }] })).res.status).toBe(502);
  });
  it("the account id is required for capital and policy (422 before any backend call), and an administrator's 404 passes through as fixed fields", async () => {
    const f = fakeFetch(() => ({ status: 200, body: {} })); expect((await relay(rel("/capital/profile"), ["capital", "profile"], { cfg: cfgHost(), fetcher: f.fetcher })).status).toBe(422); expect(f.seen).toHaveLength(0);
    const nf = await run(`/risk/policy?accountId=${ACC}`, { error: "NOT_FOUND", message: "not found", reasons: [], stack: "TRACE" }, 404); expect(nf.res.status).toBe(404); expect(await nf.res.json()).toEqual({ error: "NOT_FOUND", message: "not found", reasons: [] });
  });
});
