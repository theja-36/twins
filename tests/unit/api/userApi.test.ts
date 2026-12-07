import Fastify from "fastify";
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AuthService, memoryAuthStore } from "@twins/auth";
import { ApprovalError } from "@twins/decision";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerUserRoutes } from "../../../apps/api/src/userApi";
import type { UserOps } from "../../../apps/api/src/userOps";
import { traderSession } from "../../support/traderSession";

const PW = "correct horse battery staple", NOW = new Date("2031-01-06T05:00:00Z");
const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const dec = (n: number, user: string, o: Record<string, unknown> = {}) => ({ id: ID(n), userId: user, accountId: ID(900 + n), candidateId: ID(500 + n), outcome: "QUALIFIED", workflowState: "PENDING", confidenceAssessmentId: null, riskAssessmentId: null, simulationId: null, researchPackageId: null, explanation: {}, stopLossValidation: null, permittedSize: null, evidenceRefs: [], versions: {}, validFrom: NOW, validUntil: new Date(NOW.getTime() + 3600_000), supersedesId: null, createdAt: NOW, invalidated: null, ...o });

/** Fake data layer keyed by user: it can only return what belongs to the user id it is given, exactly like the SQL stores, so any route that passed the WRONG id would show up as a leak. */
function fakeOps(calls: string[] = []) {
  const staleUsers = new Set<string>(), decisions = new Map<string, ReturnType<typeof dec>[]>(), approvals = new Set<string>(), watching = new Map<string, boolean>(), watchKeys = new Set<string>(), markers = new Map<string, Date>();
  const accounts = new Map<string, Array<{ id: string; name: string; tradingMode: string; baseCurrency: string; isActive: boolean }>>();
  const ops: UserOps = {
    async accounts(u) { calls.push(`accounts:${u}`); return accounts.get(u) ?? []; },
    async listDecisions(u, o) { calls.push(`list:${u}`); return (decisions.get(u) ?? []).filter((d) => !o.states || o.states.includes(d.workflowState)) as never; },
    async decisionsPage(u, o) { calls.push(`list:${u}`); return { rows: (decisions.get(u) ?? []).filter((d) => !o.states || o.states.includes(d.workflowState)) as never, next: null }; },
    async getDecision(u, id) { calls.push(`get:${u}`); return ((decisions.get(u) ?? []).find((d) => d.id === id) ?? null) as never; },
    async decisionEvents() { return []; }, async approvalOf() { return null; },
    async approve(u, o) {
      const d = (decisions.get(u) ?? []).find((x) => x.id === o.decisionId); if (!d) throw new ApprovalError("NOT_FOUND", "no such decision for this user");
      if (d.workflowState !== "PENDING") throw new ApprovalError("ALREADY_ACTIONED", `the decision is ${d.workflowState}`);
      if (d.validUntil.getTime() < Date.now()) throw new ApprovalError("EXPIRED", "the decision has expired");
      d.workflowState = "APPROVED"; approvals.add(o.decisionId); calls.push(`approve:${u}`); return { status: "APPROVED" };
    },
    async reject(u, o) { const d = (decisions.get(u) ?? []).find((x) => x.id === o.decisionId); if (!d) throw new ApprovalError("NOT_FOUND", "x"); d.workflowState = "REJECTED"; return { status: "REJECTED" }; },
    async watch(u, o) { calls.push(`watch:${u}`); const d = (decisions.get(u) ?? []).find((x) => x.id === o.decisionId); if (!d) return { status: "NOT_FOUND", watching: false }; const k = `${u}:${o.idempotencyKey}`; const dup = watchKeys.has(k); watchKeys.add(k); if (!dup) watching.set(`${u}:${o.decisionId}`, o.action === "WATCH"); calls.push(`watch:${u}:${o.action}`); return { status: dup ? "DUPLICATE" : "RECORDED", watching: watching.get(`${u}:${o.decisionId}`) === true }; },
    async watched(u, id) { return watching.get(`${u}:${id}`) === true; },
    async alertReadMarker(u) { return markers.get(u) ?? null; },
    async markAlertsRead(u, seenThrough) { const cur = markers.get(u) ?? null; if (cur !== null && cur.getTime() >= seenThrough.getTime()) return { status: "UNCHANGED", seenThrough: cur }; markers.set(u, seenThrough); return { status: "RECORDED", seenThrough }; },
    async comparables(u, id) { return (decisions.get(u) ?? []).some((x) => x.id === id) ? ({ state: "NOT_AVAILABLE", version: "comparables-v1", reason: "NO_PATTERN_REPORT", detail: "none", patterns: [] } as never) : null; },
    async cancel(u, o) { return (decisions.get(u) ?? []).some((d) => d.id === o.decisionId) ? "CANCELLED" : "NOT_FOUND"; },
    async capital(u) { return { effective: { id: "c", accountId: "a", version: 1, totalCapital: "100000.00", availableCapital: "90000.00", maxPositionNotionalPct: null, currency: "INR", effectiveFrom: NOW, createdBy: u }, versions: [] } as never; },
    async riskPolicy() { return null; }, async controls() { return []; },
    async orders(u) { calls.push(`orders:${u}`); return { rows: [], next: null }; }, async fills() { return []; }, async positions(u) { calls.push(`positions:${u}`); return { rows: [], next: null }; }, async positionEvents() { return []; },
    async portfolio(u) { calls.push(`portfolio:${u}`); return null; },
    async analytics(u) {
      calls.push(`analytics:${u}`); const n = (decisions.get(u) ?? []).length ? 1 : 0, stale = staleUsers.has(u);
      return { report: { generatedAt: NOW.toISOString(), modes: { PAPER: { overview: { u }, validatedOnly: {}, fixtureOnly: {}, strategy: { byConfidenceBand: [], bySignalPattern: { status: "NOT_AVAILABLE" } }, telegram: {}, independent: {}, agents: {}, decisionQuality: {} } }, drift: {}, dataQuality: { partial: 0, records: n }, calibration: {} } as never,
        snapshot: { id: `snap-${u}`, asOf: NOW.toISOString(), createdAt: NOW.toISOString(), verifiedAt: NOW.toISOString(), evidenceHash: "e".repeat(64), inputHash: "a".repeat(64), configHash: "c".repeat(64), algorithmVersions: { snapshot: "analytics-snapshot-v1" }, createdBy: "API", freshness: stale ? "STALE" : "CURRENT", staleReason: stale ? "the current evidence could not be analysed" : null, complete: true, maxAgeSeconds: 3600 } };
    },
    async outcomes(u) { calls.push(`outcomes:${u}`); return []; },
    async insights() { return []; },
    async counterfactuals() { return []; },
    async probabilityEvent() { return null; },
    async twinsPlan() { return null; },
    async strength() { return null; },
    async autoExecution() { return { current: null, usedToday: 0 }; }, async telegramLink() { return { link: null, bot: { enabled: true, username: "twins_test_bot" } }; }, async telegramLinkCode() { return { code: "TW-ABCDEFGH", expiresAt: "2031-01-06T05:10:00.000Z" }; }, async telegramUnlink() { return false; }, telegramBot() { return { enabled: true, username: "twins_test_bot" }; },
    async setAutoExecution() { throw new Error("not used here"); },
    async eventHistory() { return { calendar: { missing: "NO_EVENT_CALENDAR" }, prices: null }; },
  };
  return { ops, decisions, accounts, approvals, staleUsers };
}
async function build() {
  const store = memoryAuthStore(), calls: string[] = [];
  const auth = new AuthService({ store, audit: async () => undefined, config: { scrypt: { N: 2 ** 10, r: 8, p: 1 }, sessionIdleSeconds: 3600 } });
  const f = fakeOps(calls), app = Fastify(); registerAuthRoutes(app, { auth }); registerUserRoutes(app, { auth, ops: f.ops, now: () => NOW });
  const mk = (email: string) => traderSession(store, email);
  const call = (method: "GET" | "POST", url: string, token?: string, payload?: unknown) => app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { app, auth, store, call, mk, calls, ...f };
}
const GETS = ["/accounts", `/portfolio?accountId=${ID(1)}`, `/capital/profile?accountId=${ID(1)}`, `/risk/policy?accountId=${ID(1)}`, "/risk/controls", `/risk/stress?accountId=${ID(1)}`, "/decisions", `/decisions/${ID(1)}`, "/approvals", "/execution/orders", `/execution/orders/${ID(1)}/fills`, "/execution/positions", `/execution/positions/${ID(1)}/events`,
  "/analytics/overview", "/analytics/strategies", "/analytics/channels", "/analytics/independent", "/analytics/agents", "/analytics/decisions", "/analytics/outcomes", "/analytics/insights", "/analytics/drift", "/analytics/data-quality", "/analytics/calibration"];
const POSTS = [`/decisions/${ID(1)}/approve`, `/decisions/${ID(1)}/reject`, `/decisions/${ID(1)}/cancel`, `/decisions/${ID(1)}/watch`, `/decisions/${ID(1)}/unwatch`];

describe("B-11: GET /risk/stress (the trader's own open paper positions)", () => {
  it("stresses only THIS account's marked equity positions; options and unmarked positions are listed as left out; the limit is the trader's own daily loss", async () => {
    const b = await build(), a = await b.mk("a@example.com");
    b.accounts.set(a.id, [{ id: ID(1), name: "x", tradingMode: "PAPER", baseCurrency: "INR", isActive: true }, { id: ID(2), name: "y", tradingMode: "PAPER", baseCurrency: "INR", isActive: true }]);
    const mark = { price: "3000", asOf: NOW.toISOString(), source: "memory-fixture" };
    const row = (n: number, o: Record<string, unknown>) => ({ id: ID(700 + n), userId: a.id, accountId: ID(1), decisionId: ID(800 + n), instrument: `S${n}`, exchange: "NSE", side: "BUY", quantity: "30", initialQuantity: "30", avgEntryPrice: "2990", initialStop: "2850", stopLoss: "2850", targets: [], rules: { instrumentKind: "equity" }, status: "OPEN", mark, unrealizedPnl: "300.00", ...o });
    const rows = [row(1, {}), row(2, { mark: null }), row(3, { exchange: "NFO", rules: { instrumentKind: "option" } }), row(4, { accountId: ID(2) })];
    const ops = { ...b.ops, positions: async () => ({ rows, next: null }) as never, riskPolicy: async () => ({ maxDailyLoss: "1800" }) as never };
    const app2 = Fastify(); registerAuthRoutes(app2, { auth: b.auth }); registerUserRoutes(app2, { auth: b.auth, ops, now: () => NOW });
    const r = await app2.inject({ method: "GET", url: `/risk/stress?accountId=${ID(1)}`, headers: { authorization: `Bearer ${a.token}` } });
    expect(r.statusCode).toBe(200); const body = r.json();
    expect(body).toMatchObject({ accountId: ID(1), mode: "PAPER", state: "OK", capital: 90000, maxLossPct: 2, version: "portfolio-stress-v1" });
    expect(body.stressed.map((x: { instrument: string }) => x.instrument)).toEqual(["S1"]); // S4 belongs to the other account
    expect(body.excluded).toEqual([{ instrument: "S2", exchange: "NSE", reason: "NO_FRESH_MARK" }, { instrument: "S3", exchange: "NFO", reason: "OPTION_NEEDS_RATE" }]);
    expect(body.report.results.map((x: { id: string }) => x.id)).toEqual(["MARKET_DOWN_3", "MARKET_DOWN_7", "MARKET_UP_5", "GAP_DOWN_10", "VOL_SPIKE"]); expect(body.report.grantsApproval).toBe(false);
  });
  it("RA-07 (step 31): without an economic calendar or market-history bars there is NO event scenario, and the response names what is missing", async () => {
    const b = await build(), a = await b.mk("a@example.com"); b.accounts.set(a.id, [{ id: ID(1), name: "x", tradingMode: "PAPER", baseCurrency: "INR", isActive: true }]);
    const body = (await b.call("GET", `/risk/stress?accountId=${ID(1)}`, a.token)).json();
    expect(body.events).toEqual({ version: "event-scenario-v1", state: "NOT_AVAILABLE", instrument: "NSE:NIFTY", missing: ["NO_EVENT_CALENDAR", "NO_PRICE_HISTORY"], calendar: null, dataset: null, measurement: null, stress: null });
  });
  it("RA-07 (step 31): synthetic bars are refused for a shock; ten measured RBI days of market history give a measured scenario, run on the same position (hand-calculated)", async () => {
    const b = await build(), a = await b.mk("a@example.com"); b.accounts.set(a.id, [{ id: ID(1), name: "x", tradingMode: "PAPER", baseCurrency: "INR", isActive: true }]);
    const mark = { price: "100", asOf: NOW.toISOString(), source: "memory-fixture" }, pos = { id: ID(701), userId: a.id, accountId: ID(1), decisionId: ID(801), instrument: "S1", exchange: "NSE", side: "BUY", quantity: "100", initialQuantity: "100", avgEntryPrice: "100", initialStop: "99", stopLoss: "99", targets: [], rules: { instrumentKind: "equity" }, status: "OPEN", mark };
    // twenty sessions: an RBI decision (10:00 IST) on every second one; each event day opens at 99 and closes at 98 after a close of 100 (-2%, gap -1%); every other day closes back at 100
    const day = (k: number): string => new Date(Date.UTC(2031, 0, 1) + k * 86_400_000).toISOString().slice(0, 10);
    const bars = Array.from({ length: 21 }, (_, k) => k % 2 === 1 ? { t: `${day(k)}T03:45:00.000Z`, o: "99", h: "99", l: "98", c: "98", v: null } : { t: `${day(k)}T03:45:00.000Z`, o: "98", h: "100", l: "98", c: "100", v: null });
    const events = Array.from({ length: 10 }, (_, j) => ({ id: `rbi-${j}`, name: "RBI policy decision", at: `${day(2 * j + 1)}T10:00:00+05:30`, impact: "HIGH", category: "RBI policy" }));
    const run = async (provenance: string) => { const ops = { ...b.ops, positions: async () => ({ rows: [pos], next: null }) as never, riskPolicy: async () => ({ maxDailyLoss: "1800" }) as never,
      eventHistory: async () => ({ calendar: { source: "file:test-calendar", asOf: "2031-02-01T00:00:00+05:30", events }, prices: { dataset: { id: ID(950), datasetKey: "nifty-daily", version: "v1", provider: "test", provenance }, bars } }) };
      const app2 = Fastify(); registerAuthRoutes(app2, { auth: b.auth }); registerUserRoutes(app2, { auth: b.auth, ops, now: () => NOW });
      return (await app2.inject({ method: "GET", url: `/risk/stress?accountId=${ID(1)}`, headers: { authorization: `Bearer ${a.token}` } })).json().events; };
    for (const p of ["FIXTURE", "SIMULATED"]) expect(await run(p), p).toMatchObject({ state: "NOT_AVAILABLE", missing: ["NOT_MARKET_HISTORY"], measurement: null, stress: null, dataset: { provenance: p, bars: 21 } });
    const fixtureRefused = await run("FIXTURE"), e = await run("REAL");
    if (process.env["R5_CAPTURE"] === "1") writeFileSync("frontend/e2e/fixtures/eventStress.sample.json", JSON.stringify({ _note: "The REAL route GET /risk/stress (apps/api/src/userApi.ts) on TEST inputs, captured by tests/unit/api/userApi.test.ts (R5_CAPTURE=1): hand-made bars and events, NOT market data. `measured` is the route's events section with a dataset labelled REAL in the test double; `refused` is the same with a FIXTURE dataset.", measured: e, refused: fixtureRefused }, null, 1));
    expect(e).toMatchObject({ state: "OK", missing: [], calendar: { source: "file:test-calendar", events: 10 }, dataset: { datasetKey: "nifty-daily", provenance: "REAL", bars: 21 } });
    expect(e.measurement.groups).toMatchObject([{ key: "RBI_POLICY", measured: 10, status: "SCENARIO", worstDownPct: -2, worstUpPct: -2, worstGapDownPct: -1 }]); // every RBI day fell 2%: no rise to make an UP scenario
    expect(e.measurement.scenarios).toEqual([{ id: "EVENT_RBI_POLICY_DOWN", label: "RBI policy: worst measured fall (10 events)", marketMovePct: -2, volShockPoints: 0, gapThroughPct: 1 }]);
    // long 100 at 100, stop 99: -2% is -200; the stop caps it at 1 x 100 + 1% x 100 x 100 = 200: -200, which is -0.22% of the 90000 capital
    expect(e.stress.report.results.map((x: { id: string; pnl: number; pnlPctOfCapital: number }) => [x.id, x.pnl, x.pnlPctOfCapital])).toEqual([["EVENT_RBI_POLICY_DOWN", -200, -0.22]]);
  });
  it("an account the trader does not hold is 404; a missing account is a validation error", async () => {
    const b = await build(), a = await b.mk("a@example.com"); b.accounts.set(a.id, [{ id: ID(1), name: "x", tradingMode: "PAPER", baseCurrency: "INR", isActive: true }]);
    expect((await b.call("GET", `/risk/stress?accountId=${ID(9)}`, a.token)).statusCode).toBe(404);
    expect((await b.call("GET", "/risk/stress", a.token)).statusCode).toBe(422);
  });
});

describe("authentication on every user-scoped route", () => {
  it("rejects a missing, malformed, foreign (service-key) and garbage credential on every route with 401", async () => {
    const b = await build();
    for (const url of GETS) for (const t of [undefined, "", "test-api-key-default", "tws_short"]) expect((await b.call("GET", url, t)).statusCode, `${url} ${t}`).toBe(401);
    for (const url of POSTS) for (const t of [undefined, "test-api-key-default"]) expect((await b.call("POST", url, t, { idempotencyKey: "abcdefgh1234", reason: "because" })).statusCode, url).toBe(401);
    expect(b.calls).toEqual([]); // nothing reached the data layer
  });
  it("rejects expired and revoked sessions", async () => {
    const b = await build(), u = await b.mk("a@example.com");
    expect((await b.call("GET", "/decisions", u.token)).statusCode).toBe(200);
    await b.auth.logout(u.token); expect((await b.call("GET", "/decisions", u.token)).statusCode).toBe(401);
    const v = await b.mk("b@example.com"); for (const s of b.store.sessions.values()) if (s.userId === v.id) s.expiresAt = new Date(0);
    expect((await b.call("GET", "/decisions", v.token)).statusCode).toBe(401);
  });
  it("a deactivated user's session stops working immediately", async () => {
    const b = await build(), u = await b.mk("a@example.com"); b.store.users.get(u.id)!.isActive = false;
    expect((await b.call("GET", "/approvals", u.token)).statusCode).toBe(401);
  });
  it("an ADMIN holds no private permission: every private route reports NOT_FOUND, never data", async () => {
    const b = await build(); await b.auth.bootstrapAdmin({ email: "root@example.com", password: PW });
    const t = (await b.auth.login({ email: "root@example.com", password: PW })).token;
    for (const url of GETS) expect((await b.call("GET", url, t)).statusCode, url).toBe(404);
    for (const url of POSTS) expect((await b.call("POST", url, t, { idempotencyKey: "abcdefgh1234", reason: "because" })).statusCode, url).toBe(404);
    expect(b.calls).toEqual([]);
  });
});

describe("ownership and spoofing", () => {
  it("a user sees only their own decisions; another user's id is NOT_FOUND on read and on every action", async () => {
    const b = await build(), a = await b.mk("a@example.com"), c = await b.mk("c@example.com");
    b.decisions.set(a.id, [dec(1, a.id)]); b.decisions.set(c.id, [dec(2, c.id)]);
    const mine = (await b.call("GET", "/decisions", a.token)).json().decisions as Array<{ id: string }>;
    expect(mine.map((d) => d.id)).toEqual([ID(1)]);
    expect((await b.call("GET", `/decisions/${ID(2)}`, a.token)).statusCode).toBe(404);
    for (const verb of ["approve", "reject", "cancel"]) expect((await b.call("POST", `/decisions/${ID(2)}/${verb}`, a.token, verb === "cancel" ? { reason: "because" } : { idempotencyKey: "abcdefgh1234", reason: "because" })).statusCode, verb).toBe(404);
    expect(b.decisions.get(c.id)![0]!.workflowState).toBe("PENDING"); // untouched
  });
  it("every data call carries the SESSION's user id and nothing else", async () => {
    const b = await build(), a = await b.mk("a@example.com"); await b.mk("c@example.com");
    b.accounts.set(a.id, [{ id: ID(1), name: "x", tradingMode: "PAPER", baseCurrency: "INR", isActive: true }]);
    for (const url of GETS) await b.call("GET", url, a.token);
    for (const c of b.calls) expect(c.endsWith(a.id), c).toBe(true);
    expect(b.calls.length).toBeGreaterThan(5);
  });
  it("a request-supplied user id (query, body) is refused, not ignored", async () => {
    const b = await build(), a = await b.mk("a@example.com"), c = await b.mk("c@example.com");
    for (const q of ["userId", "user_id", "ownerId", "owner"]) { const r = await b.call("GET", `/decisions?${q}=${c.id}`, a.token); expect(r.statusCode, q).toBe(422); expect(r.json().error).toBe("VALIDATION"); }
    b.decisions.set(a.id, [dec(1, a.id)]);
    for (const extra of [{ userId: c.id }, { approverUserId: c.id }, { actorId: c.id }, { owner: c.id }]) expect((await b.call("POST", `/decisions/${ID(1)}/approve`, a.token, { idempotencyKey: "abcdefgh1234", ...extra })).statusCode, JSON.stringify(extra)).toBe(422);
    expect(b.decisions.get(a.id)![0]!.workflowState).toBe("PENDING");
    expect((await b.call("GET", "/decisions?bogus=1", a.token)).statusCode).toBe(422);
  });
  it("capital and risk need an account the session user owns", async () => {
    const b = await build(), a = await b.mk("a@example.com"), c = await b.mk("c@example.com");
    b.accounts.set(c.id, [{ id: ID(7), name: "other", tradingMode: "PAPER", baseCurrency: "INR", isActive: true }]);
    expect((await b.call("GET", `/capital/profile?accountId=${ID(7)}`, a.token)).statusCode).toBe(404);
    expect((await b.call("GET", `/risk/policy?accountId=${ID(7)}`, a.token)).statusCode).toBe(404);
    expect((await b.call("GET", `/capital/profile?accountId=${ID(7)}`, c.token)).json()).toMatchObject({ isolation: "PER_USER_ACCOUNT" });
    expect((await b.call("GET", "/capital/profile?accountId=nope", c.token)).statusCode).toBe(422);
  });
});

describe("approval API (G-26)", () => {
  it("approves a pending decision once; a replay or a second action is ALREADY_ACTIONED and changes nothing", async () => {
    const b = await build(), a = await b.mk("a@example.com"); b.decisions.set(a.id, [dec(1, a.id, { validUntil: new Date(Date.now() + 3600_000) })]);
    const first = await b.call("POST", `/decisions/${ID(1)}/approve`, a.token, { idempotencyKey: "key-12345678", reason: "looks right" });
    expect(first.statusCode).toBe(200); expect(first.json()).toMatchObject({ decisionId: ID(1), status: "APPROVED" });
    const replay = await b.call("POST", `/decisions/${ID(1)}/approve`, a.token, { idempotencyKey: "key-12345678" });
    expect(replay.statusCode).toBe(409); expect(replay.json()).toMatchObject({ error: "ALREADY_ACTIONED", state: "ALREADY_ACTIONED" });
    expect((await b.call("POST", `/decisions/${ID(1)}/reject`, a.token, { idempotencyKey: "other-key-1234" })).statusCode).toBeLessThan(500);
    expect(b.calls.filter((c) => c.startsWith("approve:")).length).toBe(1);
  });
  it("an expired decision cannot be approved: EXPIRED, nothing executed", async () => {
    const b = await build(), a = await b.mk("a@example.com"); b.decisions.set(a.id, [dec(1, a.id, { validUntil: new Date(Date.now() - 1000) })]);
    const r = await b.call("POST", `/decisions/${ID(1)}/approve`, a.token, { idempotencyKey: "key-12345678" });
    expect(r.statusCode).toBe(409); expect(r.json()).toMatchObject({ error: "EXPIRED", state: "EXPIRED" }); expect(b.decisions.get(a.id)![0]!.workflowState).toBe("PENDING");
  });
  it("a failed revalidation reports INVALIDATED with the names of the failed checks only", async () => {
    const b = await build(), a = await b.mk("a@example.com");
    const app2 = Fastify(); const ops = { ...b.ops, approve: async () => { throw new ApprovalError("REVALIDATION_FAILED", "revalidation failed: price_fresh", { passed: false, at: NOW.toISOString(), checks: [{ name: "price_fresh", ok: false, detail: "secret detail" }, { name: "stop_valid", ok: true, detail: "" }] } as never); } };
    registerUserRoutes(app2, { auth: b.auth, ops, now: () => NOW });
    const r = await app2.inject({ method: "POST", url: `/decisions/${ID(1)}/approve`, headers: { authorization: `Bearer ${a.token}` }, payload: { idempotencyKey: "key-12345678" } });
    expect(r.statusCode).toBe(409); expect(r.json()).toMatchObject({ error: "REVALIDATION_FAILED", state: "INVALIDATED", reasons: ["price_fresh"] }); expect(r.body).not.toContain("secret detail");
  });
  it("requires a well-formed idempotency key and a reason to cancel; unknown fields are refused", async () => {
    const b = await build(), a = await b.mk("a@example.com"); b.decisions.set(a.id, [dec(1, a.id)]);
    for (const k of [undefined, "short", "has space in it!!", 5]) expect((await b.call("POST", `/decisions/${ID(1)}/approve`, a.token, { ...(k !== undefined ? { idempotencyKey: k } : {}) })).statusCode, String(k)).toBe(422);
    expect((await b.call("POST", `/decisions/${ID(1)}/cancel`, a.token, {})).statusCode).toBe(422);
    expect((await b.call("POST", `/decisions/${ID(1)}/cancel`, a.token, { reason: "changed my mind" })).statusCode).toBe(200);
    expect((await b.call("POST", `/decisions/${ID(1)}/approve`, a.token, { idempotencyKey: "key-12345678", force: true })).statusCode).toBe(422);
  });
  it("the pending list shows only QUALIFIED pending decisions and flags the expired", async () => {
    const b = await build(), a = await b.mk("a@example.com");
    b.decisions.set(a.id, [dec(1, a.id), dec(2, a.id, { outcome: "WAIT" }), dec(3, a.id, { validUntil: new Date(NOW.getTime() - 1) }), dec(4, a.id, { workflowState: "APPROVED" })]);
    const j = (await b.call("GET", "/approvals", a.token)).json();
    expect(j.pending.map((d: { id: string }) => d.id).sort()).toEqual([ID(1), ID(3)]);
    expect(j.pending.find((d: { id: string }) => d.id === ID(3))).toMatchObject({ expired: true, action: { available: false } });
    expect(j.history.map((d: { id: string }) => d.id)).toEqual([ID(4)]);
  });
});

describe("analytics API", () => {
  it("returns the contract envelope (paper only, live unavailable) with a state, owner-scoped", async () => {
    const b = await build(), a = await b.mk("a@example.com"), c = await b.mk("c@example.com"); b.decisions.set(c.id, [dec(2, c.id)]);
    const none = (await b.call("GET", "/analytics/overview", a.token)).json();
    expect(none).toMatchObject({ contractVersion: "analytics-contract-v1", dataset: "PAPER", mode: "PAPER", liveStatus: "UNAVAILABLE", state: "EMPTY" }); expect(none.data.all).toEqual({ u: a.id }); // computed for A, not C
    const some = (await b.call("GET", "/analytics/overview", c.token)).json(); expect(some.state).toBe("OK"); expect(some.data.all).toEqual({ u: c.id });
  });
  it("every analytics response names the stored snapshot and says whether it is current; a stale snapshot is served only as STALE, with the reason", async () => {
    const b = await build(), a = await b.mk("a@example.com");
    for (const url of ["/analytics/overview", "/analytics/strategies", "/analytics/drift", "/analytics/outcomes", "/analytics/insights"]) {
      const j = (await b.call("GET", url, a.token)).json();
      expect(j, url).toMatchObject({ freshness: "CURRENT", snapshot: { id: `snap-${a.id}`, freshness: "CURRENT", staleReason: null, complete: true, algorithmVersions: { snapshot: "analytics-snapshot-v1" } } });
      expect(j.snapshot.evidenceHash).toMatch(/^[0-9a-f]{64}$/); expect(j.snapshot.inputHash).toMatch(/^[0-9a-f]{64}$/);
    }
    b.staleUsers.add(a.id);
    const stale = (await b.call("GET", "/analytics/overview", a.token)).json();
    expect(stale).toMatchObject({ freshness: "STALE", snapshot: { freshness: "STALE" } }); expect(stale.snapshot.staleReason).toMatch(/could not be analysed/);
  });
  it("dimension and dataset narrow the response to exactly that view; unknown or misplaced values are refused, never ignored", async () => {
    const b = await build(), a = await b.mk("a@example.com");
    const all = (await b.call("GET", "/analytics/overview", a.token)).json(), one = (await b.call("GET", "/analytics/overview?dataset=VALIDATED", a.token)).json();
    expect(Object.keys(all.data).sort()).toEqual(["all", "fixtureOnly", "validatedOnly"]); expect(Object.keys(one.data)).toEqual(["validatedOnly"]);
    expect(Object.keys((await b.call("GET", "/analytics/strategies?dimension=confidence", a.token)).json().data)).toEqual(["byConfidenceBand"]);
    expect(Object.keys((await b.call("GET", "/analytics/strategies?dimension=pattern", a.token)).json().data)).toEqual(["bySignalPattern"]);
    for (const url of ["/analytics/strategies?dimension=bogus", "/analytics/overview?dimension=strategy", "/analytics/strategies?dataset=ALL", "/analytics/drift?dataset=ALL"]) expect((await b.call("GET", url, a.token)).statusCode, url).toBe(422);
  });
  it("validates its parameters", async () => {
    const b = await build(), a = await b.mk("a@example.com");
    for (const url of ["/analytics/overview?dataset=REAL", "/analytics/outcomes?limit=0", "/analytics/outcomes?finality=X", "/analytics/insights?kind=bad kind", "/analytics/overview?userId=x"]) expect((await b.call("GET", url, a.token)).statusCode, url).toBe(422);
  });
});

describe("static guarantees", () => {
  const api = readFileSync("apps/api/src/userApi.ts", "utf8"), ops = readFileSync("apps/api/src/userOps.ts", "utf8");
  it("no route reads a user id from the request: every handler gets it from who()", () => {
    expect(api).not.toMatch(/req\.(query|body|params)\)?\.?\[?["']?userId/); expect(api).toContain("ownerScope(a.principal)");
    expect(ops).not.toMatch(/process\.env\[["']TWINS_API_KEY/);
  });
  it("the user routes never accept the shared service key", () => { expect(api).not.toMatch(/checkBearerToken|TWINS_API_KEY|constantTimeCompare/); });
  it("every ANALYTICS endpoint of the Stage 08 contract is registered", () => { for (const p of ["/analytics/overview", "/analytics/outcomes", "/analytics/insights", "/analytics/calibration"]) expect(readFileSync("packages/outcomes/src/contracts.ts", "utf8")).toContain(p); expect(api).toContain("ANALYTICS_ENDPOINTS"); });
});

describe("alert read marker (WS-5): one timestamp per user, kept on the server", () => {
  const T1 = "2026-01-05T09:30:00.000Z", T0 = "2026-01-05T09:00:00.000Z";
  it("starts empty, moves forward only, and belongs to the signed-in user alone", async () => {
    const b = await build(), a = await b.mk("m1@example.com"), c = await b.mk("m2@example.com");
    expect((await b.call("GET", "/alerts/read-marker")).statusCode).toBe(401);
    expect((await b.call("GET", "/alerts/read-marker", a.token)).json()).toEqual({ scope: "TRADER_ALERTS", seenThrough: null });
    const first = await b.call("POST", "/alerts/read-marker", a.token, { seenThrough: T1 });
    expect(first.statusCode).toBe(200); expect(first.json()).toEqual({ scope: "TRADER_ALERTS", seenThrough: T1 });
    // an earlier time does not move it back; the answer is the marker in force
    expect((await b.call("POST", "/alerts/read-marker", a.token, { seenThrough: T0 })).json()).toEqual({ scope: "TRADER_ALERTS", seenThrough: T1 });
    expect((await b.call("GET", "/alerts/read-marker", a.token)).json()).toEqual({ scope: "TRADER_ALERTS", seenThrough: T1 });
    // another user's marker is their own: nothing of A's is visible to C, and C cannot write A's
    expect((await b.call("GET", "/alerts/read-marker", c.token)).json()).toEqual({ scope: "TRADER_ALERTS", seenThrough: null });
    expect((await b.call("POST", "/alerts/read-marker", c.token, { seenThrough: T1, userId: a.id })).statusCode).toBe(422); // identity comes from the session
    expect((await b.call("GET", "/alerts/read-marker", c.token)).json()).toEqual({ scope: "TRADER_ALERTS", seenThrough: null });
  });
  it.each([
    ["no body", undefined], ["a missing time", {}], ["a number", { seenThrough: 1767605400000 }], ["a date without a time", { seenThrough: "2026-01-05" }], ["a local time", { seenThrough: "2026-01-05T09:30:00+05:30" }],
    ["an impossible date", { seenThrough: "2026-13-45T09:30:00Z" }], ["a time in the future", { seenThrough: new Date(Date.now() + 3_600_000).toISOString() }], ["an unknown field", { seenThrough: T1, scope: "ADMIN" }],
  ])("refuses %s", async (_n, body) => {
    const b = await build(), a = await b.mk(`m-${Math.random().toString(36).slice(2, 10)}@example.com`);
    expect((await b.call("POST", "/alerts/read-marker", a.token, body as never)).statusCode).toBe(422);
    expect((await b.call("GET", "/alerts/read-marker", a.token)).json()).toEqual({ scope: "TRADER_ALERTS", seenThrough: null });
  });
  it("an administrator has no alert marker route (no private trader surface)", async () => {
    const b = await build();
    await b.auth.bootstrapAdmin({ email: "root-m@example.com", password: PW });
    const t = (await b.auth.login({ email: "root-m@example.com", password: PW })).token;
    expect((await b.call("GET", "/alerts/read-marker", t)).statusCode).toBe(404);
    expect((await b.call("POST", "/alerts/read-marker", t, { seenThrough: T1 })).statusCode).toBe(404);
  });
});

describe("WATCH / UNWATCH and comparables (G-27)", () => {
  it("watch is a private bookmark: owner-only, idempotent, strict body, grants no approval and changes no state", async () => {
    const b = await build(), a = await b.mk("w1@example.com"), c = await b.mk("w2@example.com");
    b.decisions.set(a.id, [dec(1, a.id) as never]);
    expect((await b.call("POST", `/decisions/${ID(1)}/watch`, undefined, { idempotencyKey: "key-12345678" })).statusCode).toBe(401);
    const first = await b.call("POST", `/decisions/${ID(1)}/watch`, a.token, { idempotencyKey: "key-12345678", reason: "keep an eye" });
    expect(first.statusCode).toBe(200); expect(first.json()).toMatchObject({ status: "RECORDED", watching: true, grantsApproval: false });
    expect((await b.call("POST", `/decisions/${ID(1)}/watch`, a.token, { idempotencyKey: "key-12345678" })).json()).toMatchObject({ status: "DUPLICATE", watching: true });
    expect((await b.call("GET", `/decisions/${ID(1)}`, a.token)).json()).toMatchObject({ watching: true, decision: { workflowState: "PENDING" } });
    expect((await b.call("POST", `/decisions/${ID(1)}/unwatch`, a.token, { idempotencyKey: "key-87654321" })).json()).toMatchObject({ watching: false });
    expect(b.approvals.size).toBe(0); expect(b.calls.some((x) => x.startsWith("approve:"))).toBe(false);
    // another user cannot see or watch it; a missing key or an injected owner field is refused
    expect((await b.call("POST", `/decisions/${ID(1)}/watch`, c.token, { idempotencyKey: "key-12345678" })).statusCode).toBe(404);
    expect((await b.call("POST", `/decisions/${ID(1)}/watch`, a.token, {})).statusCode).toBe(422);
    expect((await b.call("POST", `/decisions/${ID(1)}/watch`, a.token, { idempotencyKey: "key-12345678", userId: c.id })).statusCode).toBe(422);
  });
  it("watch has its OWN narrow permission (decisions:watch): it is not served under decisions:read, and it is not decisions:approve", () => {
    const src = readFileSync("apps/api/src/userApi.ts", "utf8");
    expect(src).toMatch(/watchRoute = .*post<\{ id: string \}>\(`\/decisions\/:id\/\$\{verb\}`, "decisions:watch"/);
    expect(src).not.toMatch(/\/decisions\/:id\/\$\{verb\}`, "decisions:read"/); // no decisions:read route writes
    expect((src.match(/"decisions:approve"/g) ?? []).length).toBe(8); // approve + reject (one registration) and cancel, plus the approval inbox (0086): approve, reject and a link redemption, which call the SAME approval service (inboxOps.ts); plus (step 42, 0100) setting the trader's OWN auto-execution rule, a delegation of the approve permission whose approvals go through the SAME approval service; plus (step 43, 0101) a Telegram link code and unlinking: the linked chat's buttons redeem through the SAME inbox path and approval service; these remain the only decision mutations under decisions:approve
    for (const read of ['get("/decisions", "decisions:read"', 'get<{ id: string }>("/decisions/:id", "decisions:read"', 'get("/approvals", "decisions:read"']) expect(src).toContain(read); // reading stays read-only
  });
  it("one user's watch and unwatch can never touch another user's list, the decision, or an approval (the data layer only ever sees the session's own user id)", async () => {
    const b = await build(), a = await b.mk("w5@example.com"), c = await b.mk("w6@example.com");
    b.decisions.set(a.id, [dec(1, a.id) as never]);
    expect((await b.call("POST", `/decisions/${ID(1)}/watch`, a.token, { idempotencyKey: "key-aaaaaaaa" })).json()).toMatchObject({ watching: true });
    // the other user tries both verbs on the owner's decision, and tries to name the owner in the body
    expect((await b.call("POST", `/decisions/${ID(1)}/unwatch`, c.token, { idempotencyKey: "key-bbbbbbbb" })).statusCode).toBe(404);
    expect((await b.call("POST", `/decisions/${ID(1)}/watch`, c.token, { idempotencyKey: "key-cccccccc" })).statusCode).toBe(404);
    for (const field of ["userId", "user_id", "ownerId", "accountId"]) expect((await b.call("POST", `/decisions/${ID(1)}/unwatch`, c.token, { idempotencyKey: "key-dddddddd", [field]: a.id })).statusCode, field).toBe(422);
    const watchUsers = b.calls.filter((x) => x.startsWith("watch:")).map((x) => x.split(":")[1]);
    expect(watchUsers.every((id) => id === a.id || id === c.id)).toBe(true); // only session identities ever reach the data layer, never an id taken from a body or path
    expect(b.calls.filter((x) => x === `watch:${c.id}`)).toHaveLength(2); // the other user's two attempts ran as THAT user, so the store saw no decision of theirs (404) ...
    expect(b.calls.filter((x) => x === `watch:${a.id}`)).toHaveLength(1); // ... and the owner's list was only ever written by the owner's own single watch
    // the owner's bookmark and the decision are exactly as they were
    expect((await b.call("GET", `/decisions/${ID(1)}`, a.token)).json()).toMatchObject({ watching: true, decision: { workflowState: "PENDING" } });
    expect(b.approvals.size).toBe(0);
    // an ADMIN holds neither the permission nor any route to it
    await b.auth.bootstrapAdmin({ email: "root2@example.com", password: PW });
    const t = (await b.auth.login({ email: "root2@example.com", password: PW })).token;
    for (const verb of ["watch", "unwatch"]) expect((await b.call("POST", `/decisions/${ID(1)}/${verb}`, t, { idempotencyKey: "key-eeeeeeee" })).statusCode, verb).toBe(404);
    expect(b.calls.filter((x) => x === `watch:${a.id}`)).toHaveLength(1); // the admin's attempts never reached the data layer at all
  });
  it("comparables are owner-only and honest when no pattern provider ran", async () => {
    const b = await build(), a = await b.mk("w3@example.com"), c = await b.mk("w4@example.com");
    b.decisions.set(a.id, [dec(1, a.id) as never]);
    expect((await b.call("GET", `/decisions/${ID(1)}/comparables`, a.token)).json()).toMatchObject({ comparables: { state: "NOT_AVAILABLE", patterns: [] } });
    expect((await b.call("GET", `/decisions/${ID(1)}/comparables`, c.token)).statusCode).toBe(404);
    expect((await b.call("GET", `/decisions/${ID(1)}/comparables`)).statusCode).toBe(401);
  });
});
