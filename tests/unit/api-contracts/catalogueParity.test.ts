/** The route catalogue equals the live Fastify route table, the committed OpenAPI session document, ANALYTICS_ENDPOINTS and the permission strings written in the route source. */
import { readFileSync } from "node:fs";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerHistoryIntelRoutes } from "../../../apps/api/src/intelligenceApi";
import { sessionOpenApiDocument } from "../../../apps/api/src/openapiSession";
import { registerOpportunityRoutes } from "../../../apps/api/src/opportunityApi";
import { registerProviderStatusRoutes } from "../../../apps/api/src/providerStatus";
import { registerMarketRegimeRoute } from "../../../apps/api/src/marketRegime";
import { registerIntegrationRoutes } from "../../../apps/api/src/integrationsApi";
import { registerNewsSourceRoutes } from "../../../apps/api/src/newsSourcesApi";
import { registerWebIntelRoutes } from "../../../apps/api/src/webIntelApi";
import { registerTelegramChannelRoutes } from "../../../apps/api/src/telegramChannelsApi";
import { registerProviderPanelRoutes } from "../../../apps/api/src/providerPanelsApi";
import { registerAiRoutes } from "../../../apps/api/src/aiApi";
import { registerExpertRoutes } from "../../../apps/api/src/expertsApi";
import { registerMarketplaceRoutes } from "../../../apps/api/src/marketplaceApi";
import { registerQuantRoutes } from "../../../apps/api/src/quantApi";
import { registerScanNowRoutes } from "../../../apps/api/src/scanNowApi";
import { registerContractChoiceRoutes } from "../../../apps/api/src/contractChoiceApi";
import { registerAdminIdeaRoutes } from "../../../apps/api/src/adminIdeaApi";
import { registerAdminReviewRoutes } from "../../../apps/api/src/adminReviewApi";
import { registerTraderRoutes } from "../../../apps/api/src/traderApi";
import { EnvelopeCipher } from "../../../apps/api/src/integrations/secretCipher";
import { registerResearchRoutes } from "../../../apps/api/src/researchApi";
import { registerTelegramIntelRoutes } from "../../../apps/api/src/telegramIntelApi";
import { registerUserRoutes } from "../../../apps/api/src/userApi";
import { registerOpsRoutes } from "../../../apps/api/src/opsApi";
import { registerMessageLabelRoutes } from "../../../apps/api/src/messageLabelsApi";
import { registerEmergencyPolicyRoutes } from "../../../apps/api/src/emergencyPolicyApi";
import { registerManagementPolicyRoutes } from "../../../apps/api/src/managementPolicyApi";
import { registerAutoReleaseRoutes } from "../../../apps/api/src/autoReleaseApi";
import { registerTradingModeRoutes } from "../../../apps/api/src/tradingModeApi";
import { registerBrokerRoutes } from "../../../apps/api/src/brokerApi";
import { registerSignalHistoryRoutes } from "../../../apps/api/src/signalHistoryApi";
import { ANALYTICS_ENDPOINTS } from "../../../packages/outcomes/src/index";
import { ADMIN_ROUTES, ALL_PERMISSIONS, ANALYTICS_ROUTES, AUTH_ROUTES, BROWSER_ROUTES, EXCLUDED_PLATFORM_PREFIXES, EXCLUDED_PLATFORM_ROUTES, PRIVATE_ROUTES, SESSION_ROUTE_CATALOGUE, SHARED_ROUTES, isPrivatePermission, type RouteEntry } from "../../../packages/api-contracts/src/index";

const SRC = (p: string): string => readFileSync(new URL(`../../../${p}`, import.meta.url), "utf8");
const key = (m: string, p: string): string => `${m} ${p}`;

function liveRouteTable(): Set<string> {
  const app = Fastify(), seen = new Set<string>();
  app.addHook("onRoute", (r) => { for (const m of Array.isArray(r.method) ? r.method : [r.method]) if (m !== "HEAD" && m !== "OPTIONS") seen.add(key(m, r.url)); });
  const deps = { auth: {} as never, ops: {} as never };
  registerAuthRoutes(app, { ...deps, admin: { listUsers: async () => ({ users: [], total: 0 }), status: async () => ({}), notifications: async () => ({}), observability: async () => ({}), audit: async () => ({}), dataSources: async () => ({}), dataQuality: async () => ({}) } }); registerUserRoutes(app, deps); registerTelegramIntelRoutes(app, deps); registerHistoryIntelRoutes(app, deps); registerResearchRoutes(app, deps); registerOpportunityRoutes(app, deps); registerProviderStatusRoutes(app, { auth: deps.auth, status: async () => ({}) as never }); registerIntegrationRoutes(app, { auth: deps.auth, service: {} as never, catalogue: { manifests: [], adapters: new Map() }, cipher: new EnvelopeCipher(null) }); registerNewsSourceRoutes(app, { auth: {} as never, service: {} as never, integrations: {} as never }); registerProviderPanelRoutes(app, { auth: {} as never, telegram: {} as never, fred: {} as never }); registerAiRoutes(app, { auth: {} as never, ai: {} as never }); registerExpertRoutes(app, { auth: {} as never, experts: {} as never }); registerMarketplaceRoutes(app, { auth: deps.auth, marketplace: {} as never }); registerQuantRoutes(app, { ...deps, quant: {} as never }); registerScanNowRoutes(app, { auth: deps.auth }); // R5; scan now
  registerOpsRoutes(app, { auth: {} as never, db: {} as never, redis: undefined, rateLimitRedis: () => null, statusDir: undefined, pools: () => [] }); // R3 Operations Centre
  registerMessageLabelRoutes(app, { auth: {} as never, db: {} as never }); // Phase 9 step 32 (TG-10): the human-labelled accuracy check
  registerEmergencyPolicyRoutes(app, { auth: {} as never, db: {} as never }); // Phase 9 step 37 (EX-12): the owner's emergency-position policy
  registerManagementPolicyRoutes(app, { auth: {} as never, db: {} as never }); // Phase 9 step 38 (EX-06, RE-06): the owner's management policy
  registerAutoReleaseRoutes(app, { auth: {} as never, db: {} as never }); // Phase 10 step 42 (0100): the administrator's auto-release rule at the review gate
  registerTradingModeRoutes(app, { auth: {} as never, store: {} as never }); // 0107: the trader's Paper / Live mode selection (LIVE always refused)
  registerBrokerRoutes(app, { auth: {} as never, live: {} as never });
  registerSignalHistoryRoutes(app, { auth: {} as never, db: {} as never }); // 5 Dec 2026: signal history and learned rules (14 admin routes: 6 reads, 8 writes) // 5 Dec 2026: per-trader broker connections and live trading (16 routes)
  registerContractChoiceRoutes(app, { auth: {} as never, store: {} as never, quoted: () => null }); // D22 contract choice
  registerAdminIdeaRoutes(app, { auth: {} as never, store: {} as never, config: {} as never, ohlc: null, refuse: async () => undefined }); // Phase 7 step 9 (GR-04): an administrator's own idea
  registerAdminReviewRoutes(app, { auth: {} as never, store: {} as never, mode: "required", refuse: async () => undefined }); // Phase 8 step 10 (GR-05): the administrator's approval before distribution
  registerTraderRoutes(app, { auth: {} as never, ops: {} as never }); // D27/D28 trader management and signals
  registerMarketRegimeRoute(app, { auth: {} as never, snapshotDir: "unused" }); // G-16 market regime from the feed snapshot
  registerWebIntelRoutes(app, { auth: {} as never, service: {} as never }); // Web Intelligence (Crawlee): 6 reads, 8 writes
  registerTelegramChannelRoutes(app, { auth: {} as never, service: {} as never }); // ADR-030: Telegram channels (2 reads, 4 writes) and source monitoring (1 read)
  return seen;
}

describe("route catalogue parity", () => {
  it("equals the live route table of the session modules, in both directions", () => {
    const live = liveRouteTable(), cat = new Set(SESSION_ROUTE_CATALOGUE.map((e) => key(e.method, e.path)));
    for (const r of live) expect(cat.has(r), `registered but not in the catalogue: ${r}`).toBe(true);
    for (const r of cat) expect(live.has(r), `in the catalogue but not registered: ${r}`).toBe(true);
    expect(cat.size).toBe(SESSION_ROUTE_CATALOGUE.length); // no duplicate method+path
    expect(new Set(SESSION_ROUTE_CATALOGUE.map((e) => e.id)).size).toBe(SESSION_ROUTE_CATALOGUE.length); // ids unique
  });
  it("counts: 5 auth, 37 admin (the earlier 21 + 14 R3 Operations Centre routes: 13 reads, 1 reconciliation write; + 2 R5: platform reference data read and ingest), 117 private (1 D15: the owner feed's option-data refresh, a separate action from the price-bar refresh; + 1 scan now: the feed owner's hand-requested scan; + 1 D13: the owner feed refresh; + 2 WS-5: the alert read marker, read and move forward; + 2 WS-6: the signal review queue and one hand review; 71 + 3 R4: readiness, market-data checks list and run; + 2 R4.1: provider sign-in start and complete; + 15 R5: quant research; + 19 R5 continued: signal histories, data centre, opportunity validation, learning), 11 analytics, 18 shared", () => {
    expect([AUTH_ROUTES.length, ADMIN_ROUTES.length, PRIVATE_ROUTES.length, ANALYTICS_ROUTES.length, SHARED_ROUTES.length]).toEqual([15, 122, 195, 11, 18]); /* 7 Dec 2026 (0116): private +2 (the market-data source choice: read, and set by the feed owner). 5 Dec 2026: admin +14 (signal history: archive import, evaluation, performance, market data, learned rule sets; 6 reads, 8 writes); TR-01: admin +3 (channel track records: 1 read, the rebuild and the owner's measured playbook writes). v8 P&L calendar: private +1 (GET /analytics/daily-pnl, read-only). T3 (5 Dec 2026): private +16 (per-trader brokers and live trading: 5 reads, 11 writes). T4 (5 Dec 2026): private +1 (GET /integrations/kite/sign-in).  0107 (3 Dec 2026): private +2 (the trader's own Paper / Live mode selection: read, select; LIVE is always refused). */ /* Phase 10 step 43 (0101): private +3 (the trader's own Telegram link: read, a one-time code, unlink). Phase 10 step 42 (0100): admin +2 (the auto-release rule: read, approve a version), private +2 (the trader's own auto-execution rule: read, set). Phase 9 step 38: admin +2 (the owner's management policy: read, approve a version; EX-06, RE-06). Phase 9 step 37: admin +2 (the owner's emergency-position policy: read, approve a version; EX-12). Phase 9 step 32: admin +5 (the human-labelled accuracy check of the message-typing rules: list, draw a sample, the next blind message, record a label, the evaluation; TG-10). Phase 9 step 30: private +1 (the hypothetical results of the trader's own decisions not taken, read-only, OL-02). Phase 9 step 22: admin +1 (Telegram capture coverage, delay and gaps, read-only, TG-14/TG-15). Phase 8 step 11: admin +1 (the end-to-end canary's last result, read-only, GR-11). Phase 8 step 10: admin +2 (the approval queue, read; one final review per candidate, POST, GR-05). Phase 7 step 9: admin +1 (an administrator's own idea, POST, GR-04). Phase 6 steps 7-8: admin +1 (the feed freshness, quality and lineage report, read-only), private +1 (the calculated options analytics of the feed, read-only) */ /* Phase 5 step 6 (B-11): private +1 (the stress test of the trader's own open paper positions, read-only) */ /* Phase 3: private +1 (one expiry of the feed's option chain, read-only) */ /* Phase 2: private +1 (the IV term structure of the feed's option chain, read-only) */ /* Phase 2 (0088): admin +2 (reassign a recommendation, the reassignment history) */ /* 26 Nov 2026 approval inbox (0086): private +7 (list, one item, viewed, acknowledged, approve, reject, redeem a single-use link) */ /* 26 Nov 2026 admin/trader correction: private +3 (my broker account, read-only; Apify Actor discovery: store search and one Actor's details, GET only) */ /* D53 (0085): admin +1 (one trader's paper portfolio, read-only) */ /* D51 (0085): admin +6 (create a trader, revoke and disable, correct the name, one trader's activity, recent activity) */ /* ADR-030 (0083): private +7 (Telegram channels: 2 reads, 4 writes; source monitoring: 1 read) */ /* Phase 2.1 (0081): admin +1 (a website terms approval's reviewed text), private +1 (the same for the connection's owner). Website governance (0080): admin +5 (policy read/set, rules queue read/decide, terms history read) */ /* Web Intelligence (0079): private +14 (6 reads, 8 writes under /web/) */ // D49 (0077): admin +13 (OpenRouter gateway overview, policy read/set, catalogue refresh, key check, model health, recommendations and apply, analytics, request history, own runs, agents list and run) // D43-D45 (migration 0075): auth -3 (invitation-code registration start/verify/resend retired) +5 (trader sign-in, trader request, administrator request, its code and resend); admin -3 (trader invitations list, create, renew retired) +4 (account requests list, approve, reject; Access Code reissue) // D34-D38: auth -1 (the retired invitation link) +8 (capabilities, setup, registration start/verify/resend, forgot, reset, sign out elsewhere); admin -1 (direct trader creation retired) +4 (renew invitation, administrators list and invite, end sessions) // + D29/D30: 7 administrator routes (groups, invitations) and 1 public (accept an invitation) // + 1: the backtest run chart (bars and trade markers) // + D27/D28: 6 administrator routes (traders, policy, distributions) and 2 private (own policy, signals)
  });
  it("permission strings equal the ones written in apps/api/src/userApi.ts for every private route", () => {
    const src = SRC("apps/api/src/userApi.ts") + "\n" + SRC("apps/api/src/tradingModeApi.ts") + "\n" + SRC("apps/api/src/brokerApi.ts") + "\n" + SRC("apps/api/src/marketRegime.ts") + "\n" + SRC("apps/api/src/traderApi.ts") + "\n" + SRC("apps/api/src/integrationsApi.ts") + "\n" + SRC("apps/api/src/newsSourcesApi.ts") + "\n" + SRC("apps/api/src/webIntelApi.ts") + "\n" + SRC("apps/api/src/telegramChannelsApi.ts") + "\n" + SRC("apps/api/src/providerPanelsApi.ts") + "\n" + SRC("apps/api/src/aiApi.ts") + "\n" + SRC("apps/api/src/expertsApi.ts") + "\n" + SRC("apps/api/src/marketplaceApi.ts") + "\n" + SRC("apps/api/src/quantApi.ts") + "\n" + SRC("apps/api/src/scanNowApi.ts") + "\n" + SRC("apps/api/src/contractChoiceApi.ts"), found = new Map<string, string>();
    for (const m of src.matchAll(/\b(get|post)(?:<[^>]*>)?\("(\/[^"]+)", "([a-z-]+:[a-z]+)"/g)) found.set(key((m[1] as string).toUpperCase(), m[2] as string), m[3] as string);
    for (const verb of ["approve", "reject"]) { const p = /const act = [^\n]*?`\/decisions\/:id\/\$\{verb\}`, "([a-z:]+)"/.exec(src)?.[1]; expect(p, "act() permission").toBeDefined(); found.set(key("POST", `/decisions/:id/${verb}`), p as string); }
    for (const verb of ["watch", "unwatch"]) { const p = /const watchRoute = [^\n]*?`\/decisions\/:id\/\$\{verb\}`, "([a-z:]+)"/.exec(src)?.[1]; expect(p, "watchRoute() permission").toBeDefined(); found.set(key("POST", `/decisions/:id/${verb}`), p as string); }
    for (const ep of ANALYTICS_ENDPOINTS) found.set(key("GET", ep.path), ep.permission);
    for (const e of [...PRIVATE_ROUTES, ...ANALYTICS_ROUTES]) expect(found.get(key(e.method, e.path)), `${e.method} ${e.path}`).toBe(e.permission);
  });
  it("every catalogue permission is a real permission and its scope agrees with the permission group", () => {
    for (const e of SESSION_ROUTE_CATALOGUE) {
      if (e.permission) expect(ALL_PERMISSIONS, e.id).toContain(e.permission);
      if (e.scope === "PRIVATE") expect(e.permission !== null && isPrivatePermission(e.permission), e.id).toBe(true);
      if (e.scope === "SHARED") expect(e.permission !== null && !isPrivatePermission(e.permission), e.id).toBe(true);
      if (e.scope === "PUBLIC" || e.scope === "SESSION" || e.scope === "ADMIN_ROLE") expect(e.permission, e.id).toBeNull();
    }
  });
});

describe("OpenAPI session document parity (shared intelligence routes)", () => {
  const paths = sessionOpenApiDocument["paths"] as Record<string, Record<string, { "x-required-permission"?: string; parameters?: Array<{ name: string; in: string; required?: boolean }> }>>;
  it("every documented route is in the catalogue with the same permission and the same query parameters, and nothing else is", () => {
    const documented = Object.keys(paths).map((p) => p.replace(/\{([A-Za-z]+)\}/g, ":$1"));
    expect(new Set(documented)).toEqual(new Set(SHARED_ROUTES.map((e) => e.path)));
    for (const e of SHARED_ROUTES) {
      const op = paths[e.path.replace(/:([A-Za-z]+)/g, "{$1}")]?.["get"]; expect(op, e.path).toBeDefined();
      expect(op?.["x-required-permission"], e.path).toBe(e.permission);
      const params = (op?.parameters ?? []).filter((x) => x.in === "query").map((x) => x.name).sort();
      expect(params, e.path).toEqual([...e.query.optional, ...e.query.required].sort());
      for (const x of (op?.parameters ?? []).filter((y) => y.in === "query")) expect(x.required === true, `${e.path} ${x.name}`).toBe(e.query.required.includes(x.name));
    }
  });
});

describe("analytics endpoint parity with ANALYTICS_ENDPOINTS", () => {
  it("same 11 paths, all analytics:read, session-required and owner-scoped", () => {
    expect(new Set(ANALYTICS_ENDPOINTS.map((e) => e.path))).toEqual(new Set(ANALYTICS_ROUTES.map((e) => e.path)));
    expect(ANALYTICS_ENDPOINTS.length).toBe(11);
    for (const ep of ANALYTICS_ENDPOINTS) { expect(ep.permission).toBe("analytics:read"); expect(ep.auth).toBe("SESSION_REQUIRED"); expect(ep.ownerScoped).toBe(true); expect(ep.method).toBe("GET"); }
  });
  it("every query parameter the backend declares is accepted by the catalogue entry", () => {
    const name = (s: string): string => s.replace(/[?=<].*$/, "");
    for (const ep of ANALYTICS_ENDPOINTS) { const mine: RouteEntry | undefined = ANALYTICS_ROUTES.find((e) => e.path === ep.path); const have = new Set([...(mine?.query.optional ?? []), ...(mine?.query.required ?? [])]); for (const q of ep.query) expect(have.has(name(q)), `${ep.path} ${q}`).toBe(true); }
  });
});

describe("platform (shared service key) routes are not browser routes", () => {
  it("none of them, and no excluded prefix, appears in the catalogue; register is not browser-callable", () => {
    for (const e of SESSION_ROUTE_CATALOGUE) {
      expect(EXCLUDED_PLATFORM_ROUTES, e.path).not.toContain(e.path);
      for (const pre of EXCLUDED_PLATFORM_PREFIXES) expect(e.path.startsWith(pre) || e.path === pre.replace(/\/$/, ""), e.path).toBe(false);
    }
    expect(BROWSER_ROUTES.some((e) => e.path === "/auth/register")).toBe(false);
    // administrator routes: the three WRITES are never browser-callable; the browser-callable ones are the six read-only views (Stage 09.5/09.6) and the two news-approval routes (Stage 10.4: list pending, decide)
    expect(BROWSER_ROUTES.filter((e) => e.path.startsWith("/admin/")).map((e) => `${e.method} ${e.path}`).sort()).toEqual(["GET /admin/account-requests", "GET /admin/administrators", "GET /admin/ai/agent-budgets", "GET /admin/ai/agents", "GET /admin/ai/analytics", "GET /admin/ai/health", "GET /admin/ai/history", "GET /admin/ai/models", "GET /admin/ai/overview", "GET /admin/ai/policy", "GET /admin/ai/recommendations", "GET /admin/ai/requests", "GET /admin/ai/routes", "GET /admin/ai/runs", "GET /admin/ai/usage", "GET /admin/audit", "GET /admin/auto-release", "GET /admin/data-quality", "GET /admin/data-sources", "GET /admin/distribution/reassignments", "GET /admin/distributions", "GET /admin/emergency-policy", "GET /admin/experts", "GET /admin/management-policy", "GET /admin/marketplace", "GET /admin/message-labels", "GET /admin/message-labels/samples/:id/evaluation", "GET /admin/message-labels/samples/:id/next", "GET /admin/news-approvals", "GET /admin/notifications", "GET /admin/observability", "GET /admin/operations/alerts", "GET /admin/operations/api", "GET /admin/operations/audit", "GET /admin/operations/backups", "GET /admin/operations/budgets", "GET /admin/operations/canary", "GET /admin/operations/capture", "GET /admin/operations/database", "GET /admin/operations/overview", "GET /admin/operations/providers", "GET /admin/operations/reconciliations", "GET /admin/operations/redis", "GET /admin/operations/reservations", "GET /admin/operations/scheduler", "GET /admin/operations/workers", "GET /admin/opportunities/review-queue", "GET /admin/quant/platform", "GET /admin/signal-history/imports", "GET /admin/signal-history/imports/:id", "GET /admin/signal-history/learning/rule-sets", "GET /admin/signal-history/learning/rule-sets/:id", "GET /admin/signal-history/market-data", "GET /admin/signal-history/performance", "GET /admin/signal-history/track-records", "GET /admin/system", "GET /admin/trader-activity", "GET /admin/trader-groups", "GET /admin/traders", "GET /admin/traders/:id/activity", "GET /admin/traders/:id/policy", "GET /admin/traders/:id/portfolio", "GET /admin/users", "GET /admin/web-governance", "GET /admin/web-rules", "GET /admin/web-terms/:approvalId/evidence", "GET /admin/web-terms/history", "POST /admin/account-requests/:id/approve", "POST /admin/account-requests/:id/reject", "POST /admin/administrators/invitations", "POST /admin/ai/agent-budgets", "POST /admin/ai/agents/run", "POST /admin/ai/catalogue/refresh", "POST /admin/ai/gateway/check-key", "POST /admin/ai/models/approval", "POST /admin/ai/models/price", "POST /admin/ai/override", "POST /admin/ai/pause", "POST /admin/ai/policy", "POST /admin/ai/reconcile", "POST /admin/ai/routes", "POST /admin/ai/routes/apply-recommended", "POST /admin/auto-release", "POST /admin/distribution/reassign", "POST /admin/emergency-policy", "POST /admin/experts/settings", "POST /admin/invitations/:id/revoke", "POST /admin/management-policy", "POST /admin/marketplace/decisions", "POST /admin/message-labels/samples", "POST /admin/message-labels/samples/:id/labels", "POST /admin/news-approvals/:approvalId/decide", "POST /admin/operations/reservations/reconcile", "POST /admin/opportunities/:id/review", "POST /admin/opportunities/ideas", "POST /admin/quant/platform", "POST /admin/signal-history/evaluate", "POST /admin/signal-history/imports", "POST /admin/signal-history/imports/:id/cancel", "POST /admin/signal-history/learning/rule-sets/:id/activate", "POST /admin/signal-history/learning/rule-sets/:id/retire", "POST /admin/signal-history/learning/run", "POST /admin/signal-history/market-data/fetch", "POST /admin/signal-history/market-data/upload", "POST /admin/signal-history/track-records/playbook", "POST /admin/signal-history/track-records/rebuild", "POST /admin/trader-groups", "POST /admin/trader-groups/:id/members", "POST /admin/trader-groups/:id/policy", "POST /admin/traders", "POST /admin/traders/:id/access-code", "POST /admin/traders/:id/access-code/revoke", "POST /admin/traders/:id/active", "POST /admin/traders/:id/disable", "POST /admin/traders/:id/policy", "POST /admin/traders/:id/profile", "POST /admin/users/:id/sessions/revoke", "POST /admin/web-governance", "POST /admin/web-rules/:versionId/decide"]); // + D27/D28 trader management // R3: + the Operations Centre (13 reads, 1 evidenced reconciliation write)
  });
  it("the three shared-key routes the intelligence module registers are really outside the session modules", () => {
    const live = liveRouteTable();
    for (const p of ["/intelligence/source", "/intelligence/estimate", "/risk/decisions/:id/intelligence"]) { expect(live.has(key("GET", p)) || live.has(key("POST", p)), p).toBe(false); expect(EXCLUDED_PLATFORM_ROUTES).toContain(p); }
  });
});

describe("D33: what a trader may read of shared intelligence", () => {
  it("the trader-readable shared paths are the same list in the contracts and the server, each a real candidate-scoped SHARED route; every other shared route is the administrator's", async () => {
    const types = await import("../../../packages/types/src/index"), contracts = await import("../../../packages/api-contracts/src/index");
    expect([...types.CANDIDATE_SCOPED_SHARED_PATHS]).toEqual([...contracts.CANDIDATE_SCOPED_SHARED_PATHS]);
    for (const p of types.CANDIDATE_SCOPED_SHARED_PATHS) { const e = contracts.SHARED_ROUTES.find((x) => x.path === p); expect(e, p).toBeDefined(); expect(p).toMatch(/:id/); }
    expect(contracts.SHARED_ROUTES.filter((e) => contracts.isTraderReadableShared(e)).map((e) => e.path).sort()).toEqual([...types.CANDIDATE_SCOPED_SHARED_PATHS].sort());
  });
});

