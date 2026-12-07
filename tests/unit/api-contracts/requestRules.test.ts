/** Request contracts: required query parameters, body rules, idempotency key, reason rules and identity refusal, each driven against the REAL routes. */
import { describe, expect, it } from "vitest";
import { isAdministratorIntelligenceRoute, ADMIN_ROUTES, ANALYTICS_ROUTES, AUTH_ROUTES, IDEMPOTENCY_KEY, LIST_LIMIT, PRIVATE_ROUTES, REASON, REFUSED_IDENTITY_FIELDS, UUID_PATTERN } from "../../../packages/api-contracts/src/index";
import { ACCOUNT, DECISION, ID, build } from "../../support/contractHarness";

const fill = (p: string): string => p.replace(/:[A-Za-z]+/g, DECISION);
const status = async (h: Awaited<ReturnType<typeof build>>, m: "GET" | "POST", url: string, token: string, payload?: unknown): Promise<number> => (await h.call(m, url, token, payload)).statusCode;

describe("required and allowed query parameters", () => {
  it("every route whose catalogue entry requires accountId refuses a request without it, with a bad id, and a foreign id; accepts a valid own id", async () => {
    const h = await build(), t = await h.trader();
    const required = [...PRIVATE_ROUTES, ...ANALYTICS_ROUTES].filter((e) => e.query.required.includes("accountId"));
    expect(required.map((e) => e.path).sort()).toEqual(["/capital/profile", "/portfolio", "/risk/policy", "/risk/stress"]);
    for (const e of required) {
      expect(e.query.required).toEqual(["accountId"]);
      expect(await status(h, "GET", e.path, t.token), `${e.path} without`).toBe(422);
      expect(await status(h, "GET", `${e.path}?accountId=nope`, t.token), `${e.path} bad`).toBe(422);
      expect(await status(h, "GET", `${e.path}?accountId=${ID(77)}`, t.token), `${e.path} foreign`).toBe(404);
      expect(await status(h, "GET", `${e.path}?accountId=${ACCOUNT}`, t.token), `${e.path} own`).toBe(200);
    }
  });
  it("routes with no required parameter work without one, and every route refuses an unknown query key", async () => {
    const h = await build(), tr = await h.trader(), ad = await h.admin();
    for (const e of [...PRIVATE_ROUTES, ...ANALYTICS_ROUTES].filter((x) => x.method === "GET")) {
      const t = isAdministratorIntelligenceRoute(e) ? ad : tr; // D25: the intelligence routes are the administrator's
      const base = fill(e.path), q = e.query.required.map((n) => `${n}=${n === "from" ? "2026-11-01" : n === "to" ? "2026-11-30" : ACCOUNT}`); // v8: the daily P&L range takes IST dates, every other required key an account id
      expect(await status(h, "GET", `${base}${q.length ? `?${q.join("&")}` : ""}`, t.token), `${e.id} baseline`).toBe(200);
      expect(await status(h, "GET", `${base}?${[...q, "bogus=1"].join("&")}`, t.token), `${e.id} unknown key`).toBe(422);
    }
  });
  it("identity fields are REFUSED (422), never ignored, in the query and in the body", async () => {
    const h = await build(), t = await h.trader();
    for (const f of REFUSED_IDENTITY_FIELDS) {
      expect(await status(h, "GET", `/decisions?${f}=${ID(5)}`, t.token), `query ${f}`).toBe(422);
      expect(await status(h, "POST", `/decisions/${DECISION}/approve`, t.token, { idempotencyKey: "key-0000001", [f]: ID(5) }), `body ${f}`).toBe(422);
    }
  });
  it("list limit is an integer from 1 to 200; state must be a known decision state", async () => {
    const h = await build(), t = await h.trader();
    for (const [v, want] of [["0", 422], ["201", 422], ["1.5", 422], ["abc", 422], [String(LIST_LIMIT.min), 200], [String(LIST_LIMIT.max), 200]] as const) expect(await status(h, "GET", `/decisions?limit=${v}`, t.token), `limit=${v}`).toBe(want);
    expect(await status(h, "GET", "/decisions?state=PENDING", t.token)).toBe(200); expect(await status(h, "GET", "/decisions?state=BOGUS", t.token)).toBe(422);
  });
  it("analytics: dataset is accepted on overview only, dimension on strategies only, both validated; accountId is accepted and ignored", async () => {
    const h = await build(), t = await h.trader();
    expect(await status(h, "GET", "/analytics/overview?dataset=ALL", t.token)).toBe(200);
    expect(await status(h, "GET", "/analytics/overview?dataset=VALIDATED&accountId=" + ACCOUNT, t.token)).toBe(200);
    expect(await status(h, "GET", "/analytics/overview?dataset=NOPE", t.token)).toBe(422);
    expect(await status(h, "GET", "/analytics/channels?dataset=ALL", t.token)).toBe(422);
    expect(await status(h, "GET", "/analytics/strategies?dimension=instrument", t.token)).toBe(200);
    expect(await status(h, "GET", "/analytics/strategies?dimension=nope", t.token)).toBe(422);
    expect(await status(h, "GET", "/analytics/overview?dimension=instrument", t.token)).toBe(422);
    expect(await status(h, "GET", "/analytics/outcomes?finality=FINAL&limit=5", t.token)).toBe(200);
    expect(await status(h, "GET", "/analytics/outcomes?finality=BAD", t.token)).toBe(422);
    expect(await status(h, "GET", "/analytics/outcomes?limit=201", t.token)).toBe(422);
  });
});

describe("request bodies", () => {
  it("each catalogue body spec is exact: required keys are required, optional keys are accepted, anything else is refused (private POST routes)", async () => {
    const h = await build(), tr = await h.trader(), ad = await h.admin();
    const valid: Record<string, unknown> = { fingerprint: "a".repeat(64), token: "tl1_" + "A".repeat(43), channel: "@marketwire", purpose: "NEWS", action: "pause", maxMessages: 10, maxDays: 1, rules: {}, expiry: "2031-12-31", strike: 24500, optionType: "CE", entry: 120, stopLoss: 90, targets: [150, 180], name: "Paper account", accountId: ACCOUNT, totalCapital: "1000000", availableCapital: "900000", maxPositionNotionalPct: "20", riskPercent: "0.5", maxRiskPerTrade: "5000", maxDailyLoss: "10000", maxConcurrentPositions: 3, maxLots: 10, minRewardToRisk: "1.5", allowedUnderlyings: ["NIFTY"], maxDrawdownPct: "10", maxPortfolioExposurePct: "50", maxCorrelatedRiskPct: "2", instanceId: "00000000-0000-4000-8000-0000000000c3", sourceRef: "m-12", resolution: "NOT_A_SIGNAL", linkToRef: "m-3", seenThrough: "2026-01-05T09:30:00.000Z", dataset: {}, category: "BREAKOUT", hypothesis: "a hypothesis that is long enough", definition: {}, to: "CANDIDATE", strategyVersionId: "00000000-0000-4000-8000-0000000000c2", datasetId: "00000000-0000-4000-8000-0000000000c1", spec: {}, code: "code1234", state: "state-0000001", idempotencyKey: "key-0000001", reason: "a reason that is long enough", quantity: "100", stopLoss: "99.5", providerId: "mock-test", name: "a connection", config: {}, secret: { api_key: "valid-key-1234" }, apifyActor: "user~actor", input: {}, outputMap: { title: "t", url: "u", publishedAt: "p" }, maxItems: 10, maxCostUsd: 1, timeoutSecs: 60, task: "SENTIMENT", input: "a request", evidence: [], model: { provider: "openai", model: "m" }, agentId: "kite-expert", moduleId: "twins-reference-sma", version: "1.0.0", enabled: true, kind: "HEALTH", operation: "sma", question: "why is it failing", connectionId: "00000000-0000-4000-8000-000000000071", instrument: "NSE:NIFTY 50", instanceIds: ["00000000-0000-4000-8000-000000000071"], set: {}, file: {}, provider: "dhan", datasetKey: "a-key", request: {}, terms: {}, fees: {}, options: {}, decision: "DISMISSED", toVersion: 1, parameters: {}, source: "KITE" /* 0116: the market-data source choice */ };
    for (const e of PRIVATE_ROUTES.filter((x) => x.method === "POST")) {
      const t = isAdministratorIntelligenceRoute(e) ? ad : tr; // D25
      // a key two routes share with different types (stopLoss: a decimal string for a position stop move, a number for a chosen contract's premium) takes its per-route value here
      const per: Record<string, Record<string, unknown>> = { "brokers.connect": { broker: "kite", label: "My Kite", app: { apiKey: "abcd1234" } }, "brokers.session": { params: { requestToken: "abc123" }, state: "a".repeat(48) }, "brokers.mode": { mode: "PAPER", expectedVersion: 0, connectionId: ID(91), confirmation: "I UNDERSTAND LIVE ORDERS USE REAL MONEY" },
        "live.limits.set": { dailyLossLimit: 5000, maxOrderValue: 100000, maxOpenPositions: 3, marketOrdersAllowed: false, liveAutoExecute: false, defaultLots: 1, expectedVersion: 0 }, "live.orders.confirm": { termsHash: "b".repeat(64) },
        "live.orders.preview": { contract: { exchange: "NFO", tradingSymbol: "NIFTY26DEC24000CE", underlying: "NIFTY", instrumentType: "option", expiry: "2026-12-29", strike: 24000, optionType: "CE" }, side: "BUY", quantity: 75, orderType: "LIMIT", product: "NRML", decisionId: ID(92), exit: false, limitPrice: 100.5, triggerPrice: null }, "inbox.redeemLink": { action: "APPROVE" }, "opportunities.chooseContract": { stopLoss: 90 }, "quant.knowledgeBuild": { setIds: ["00000000-0000-4000-8000-0000000000c9"] }, "web.preview": { rules: {}, versionId: "00000000-0000-4000-8000-0000000000e3" }, "web.propose": { rules: {}, note: "n", basedOnVersion: 1 }, "web.decide": { decision: "APPROVED", note: "n" }, "web.resume": { note: "checked the listing page" }, "trader.autoExecution.set": { minStrength: 85, maxTradesPerDay: 5, expectedVersion: 0 }, "trader.tradingMode.set": { mode: "PAPER", expectedVersion: 0 } };
      const spec = e.body ?? { required: [], optional: [] }, url = fill(e.path), full = Object.fromEntries([...spec.required, ...spec.optional].map((k) => [k, per[e.id]?.[k] ?? valid[k]]));
      expect(await status(h, "POST", url, t.token, full), `${e.id} full`).toBe(200);
      expect(await status(h, "POST", url, t.token, { ...full, extra: 1 }), `${e.id} unknown field`).toBe(422);
      for (const k of spec.required) { const { [k]: _drop, ...rest } = full; void _drop; expect(await status(h, "POST", url, t.token, rest), `${e.id} missing ${k}`).toBe(422); }
      if (spec.optional.length === 0) continue;
      const onlyRequired = Object.fromEntries(spec.required.map((k) => [k, per[e.id]?.[k] ?? valid[k]])); expect(await status(h, "POST", url, t.token, onlyRequired), `${e.id} required only`).toBe(200);
    }
  });
  it("idempotencyKey is a BODY field: 8-128 characters of letters, digits and _ . : - ; the contract pattern agrees with the route on every sample", async () => {
    const h = await build(), t = await h.trader();
    const samples = ["abcdefgh", "a".repeat(128), "a.b_c:d-12345", "short", "a".repeat(7), "a".repeat(129), "has space 1", "bad/char/12", "émoji-key-1", ""];
    for (const k of samples) {
      const ok = IDEMPOTENCY_KEY.pattern.test(k);
      for (const verb of ["approve", "reject", "watch", "unwatch"]) expect(await status(h, "POST", `/decisions/${DECISION}/${verb}`, t.token, verb === "reject" ? { idempotencyKey: k, reason: "a valid reason" } : { idempotencyKey: k }), `${verb} ${JSON.stringify(k)}`).toBe(ok ? 200 : 422);
    }
    expect(IDEMPOTENCY_KEY.field).toBe("idempotencyKey");
    // a header does not substitute for the body field
    const viaHeader = await h.app.inject({ method: "POST", url: `/decisions/${DECISION}/approve`, headers: { authorization: `Bearer ${t.token}`, "idempotency-key": "key-0000001" }, payload: {} });
    expect(viaHeader.statusCode).toBe(422);
  });
  it("reason on approve / watch: optional; when present trimmed, 1-300 characters. On reject it is REQUIRED (5-300 after trimming)", async () => {
    const h = await build(), t = await h.trader();
    expect(await status(h, "POST", `/decisions/${DECISION}/reject`, t.token, { idempotencyKey: "key-0000001" }), "reject none").toBe(422);
    expect(await status(h, "POST", `/decisions/${DECISION}/reject`, t.token, { idempotencyKey: "key-0000001", reason: "nope" }), "reject 4 characters").toBe(422);
    expect(await status(h, "POST", `/decisions/${DECISION}/reject`, t.token, { idempotencyKey: "key-0000001", reason: "x".repeat(REASON.max) }), "reject 300").toBe(200);
    expect(await status(h, "POST", `/decisions/${DECISION}/reject`, t.token, { idempotencyKey: "key-0000001", reason: "x".repeat(REASON.max + 1) }), "reject 301").toBe(422);
    for (const verb of ["approve", "watch", "unwatch"]) {
      const url = `/decisions/${DECISION}/${verb}`, key = "key-0000001";
      expect(await status(h, "POST", url, t.token, { idempotencyKey: key }), `${verb} none`).toBe(200);
      expect(await status(h, "POST", url, t.token, { idempotencyKey: key, reason: "x".repeat(REASON.max) }), `${verb} 300`).toBe(200);
      expect(await status(h, "POST", url, t.token, { idempotencyKey: key, reason: "x".repeat(REASON.max + 1) }), `${verb} 301`).toBe(422);
      expect(await status(h, "POST", url, t.token, { idempotencyKey: key, reason: "   " }), `${verb} blank`).toBe(422);
      expect(await status(h, "POST", url, t.token, { idempotencyKey: key, reason: 5 }), `${verb} number`).toBe(422);
    }
  });
  it("cancel: reason REQUIRED, 5-300 characters after trimming; there is no idempotency key on cancel", async () => {
    const h = await build(), t = await h.trader(), url = `/decisions/${DECISION}/cancel`;
    expect(await status(h, "POST", url, t.token, {})).toBe(422);
    expect(await status(h, "POST", url, t.token, { reason: "abcd" })).toBe(422);
    expect(await status(h, "POST", url, t.token, { reason: "  abcd  " })).toBe(422);
    expect(await status(h, "POST", url, t.token, { reason: "abcde" })).toBe(200);
    expect(await status(h, "POST", url, t.token, { reason: "x".repeat(REASON.max) })).toBe(200);
    expect(await status(h, "POST", url, t.token, { reason: "x".repeat(REASON.max + 1) })).toBe(422);
    expect(await status(h, "POST", url, t.token, { reason: "valid reason", idempotencyKey: "key-0000001" })).toBe(422);
    expect(REASON.cancelMin).toBe(5);
  });
  it("a body must be a JSON object; ids in paths must be UUIDs", async () => {
    const h = await build(), t = await h.trader();
    expect(await status(h, "POST", `/decisions/${DECISION}/approve`, t.token, [1])).toBe(422);
    expect(await status(h, "POST", "/decisions/not-a-uuid/approve", t.token, { idempotencyKey: "key-0000001" })).toBe(422);
    expect(UUID_PATTERN.test(DECISION)).toBe(true); expect(UUID_PATTERN.test("not-a-uuid")).toBe(false);
  });
  it("auth bodies: login and change-password take exactly their catalogue fields", async () => {
    const h = await build(), t = await h.trader("rules@example.com");
    const login = AUTH_ROUTES.find((e) => e.id === "auth.login"), change = AUTH_ROUTES.find((e) => e.id === "auth.changePassword");
    expect(login?.body).toEqual({ required: ["email", "password"], optional: [] }); expect(change?.body).toEqual({ required: ["currentPassword", "newPassword"], optional: [] });
    expect((await h.call("POST", "/auth/login", undefined, { email: "rules@example.com", password: "correct horse battery staple", role: "ADMIN" })).statusCode).toBe(422);
    expect((await h.call("POST", "/auth/login", undefined, { email: "rules@example.com" })).statusCode).toBe(422);
    expect((await h.call("POST", "/auth/change-password", t.token, { currentPassword: "x" })).statusCode).toBe(422);
    expect(ADMIN_ROUTES.filter((e) => e.method !== "GET" && !["admin.newsApprovals.decide", "admin.webGovernance.set", "admin.webRules.decide", /* 0080: the governance policy (platform owner) and a second administrator's rules decision; the server and the database guards decide */ "admin.ai.approval", "admin.ai.price", "admin.ai.routeSet", "admin.ai.policySet", "admin.ai.catalogueRefresh", "admin.ai.checkKey", "admin.ai.applyRecommended", "admin.ai.agentRun", "admin.ai.pause", "admin.ai.override", "admin.ai.agentBudgetSet", "admin.ai.reconcile", /* D49/D50: AI governance writes the platform owner makes from the hub (the server and the database guard decide) */ "admin.experts.settings", "admin.marketplace.decide", "admin.operations.reconcile", "admin.quant.platformIngest", "admin.traders.active", "admin.traders.policySet", "admin.traderGroups.create", "admin.traderGroups.member", "admin.traderGroups.policy", "admin.invitations.revoke", "admin.administrators.invite", "admin.users.sessionsRevoke", "admin.accountRequests.approve", "admin.accountRequests.reject", "admin.traders.accessCode", "admin.traders.create", "admin.traders.accessCodeRevoke", "admin.traders.disable", "admin.reassign" /* Phase 2 (0088): the database door decides */, "admin.traders.profile" /* D51 (0085): trader creation, revocation, disable and name correction; the database doors decide */, "admin.opportunities.ideaCreate" /* Phase 7 step 9 (GR-04): an administrator's own idea; the server's rules decide */, "admin.opportunities.review" /* Phase 8 step 10 (GR-05, 0091): one final review per candidate; the database door decides */, "admin.messageLabels.create", "admin.messageLabels.label" /* Phase 9 step 32 (TG-10): drawing a label sample and one blind label; the database keeps both append-only */, "admin.emergencyPolicy.approve" /* Phase 9 step 37 (EX-12): a new emergency-position policy version; the server checks the version the administrator saw */, "admin.managementPolicy.approve" /* Phase 9 step 38 (EX-06): a new management policy version, likewise */, "admin.autoRelease.approve" /* Phase 10 step 42 (0100): a new auto-release rule version, likewise */, "admin.signalHistory.importStart", "admin.signalHistory.importCancel", "admin.signalHistory.evaluate", "admin.signalHistory.marketDataFetch", "admin.signalHistory.marketDataUpload", "admin.signalHistory.learn", "admin.signalHistory.ruleSetActivate", "admin.signalHistory.ruleSetRetire", "admin.signalHistory.trackRecordRebuild", "admin.signalHistory.playbookActivate" /* 5 Dec 2026: signal history and learned rules (the server checks; activating a rule set is the platform owner's) */].includes(e.id)).every((e) => !e.browser)).toBe(true); // D34-D35: invitations (an account is never created here: the invitee registers) and ending sessions (only ever removes access) // R3: + the evidenced reconciliation decision (the database door decides) // administrator user-changing WRITES are never browser-callable (the one browser write is the Stage 10.4 news-approval decision)
    expect(ADMIN_ROUTES.filter((e) => e.method === "GET").map((e) => e.id).sort()).toEqual(["admin.accountRequests.list", "admin.administrators.list", "admin.ai.agentBudgets", "admin.ai.agents", "admin.ai.analytics", "admin.ai.health", "admin.ai.history", "admin.ai.models", "admin.ai.overview", "admin.ai.policy", "admin.ai.recommendations", "admin.ai.requests", "admin.ai.routes", "admin.ai.runs", "admin.ai.usage", "admin.audit", "admin.autoRelease.get", "admin.dataQuality", "admin.dataSources", "admin.distributions", "admin.emergencyPolicy.get", "admin.experts", "admin.managementPolicy.get", "admin.marketplace", "admin.messageLabels.evaluation", "admin.messageLabels.list", "admin.messageLabels.next", "admin.newsApprovals.list", "admin.notifications", "admin.observability", "admin.operations.alerts", "admin.operations.api", "admin.operations.audit", "admin.operations.backups", "admin.operations.budgets", "admin.operations.canary", "admin.operations.capture", "admin.operations.database", "admin.operations.overview", "admin.operations.providers", "admin.operations.reconciliations", "admin.operations.redis", "admin.operations.reservations", "admin.operations.scheduler", "admin.operations.workers", "admin.opportunities.reviewQueue", "admin.quant.platform", "admin.reassignments", "admin.signalHistory.imports", "admin.signalHistory.job", "admin.signalHistory.marketData", "admin.signalHistory.performance", "admin.signalHistory.ruleSet", "admin.signalHistory.ruleSets", "admin.signalHistory.trackRecords", "admin.system.status", "admin.traderGroups.list", "admin.traders.activity", "admin.traders.activityRecent", "admin.traders.list", "admin.traders.policy", "admin.traders.portfolio", "admin.users.list", "admin.webGovernance.get", "admin.webRules.list", "admin.webTerms.evidence", "admin.webTerms.history"]); // the read-only administrator views (R3: + the 13 Operations Centre reads)
  });
});
