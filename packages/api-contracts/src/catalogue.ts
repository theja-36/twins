/**
 * The route catalogue: every backend route a browser-facing client may use, in two groups, plus the routes it must NEVER use.
 *
 *  - SESSION routes: authenticated by the user's session token (the BFF adds it from the HttpOnly cookie).
 *  - Platform routes: authenticated by the shared service key. They are NOT in this catalogue and are excluded below.
 *
 * Seeds (all read, none imported): apps/api/src/{authApi,userApi}.ts (route definitions), docs/api/openapi-session.json (the shared-intelligence routes),
 * ANALYTICS_ENDPOINTS in packages/outcomes/src/contracts.ts. Parity: tests/unit/api-contracts/catalogueParity.test.ts compares this file with the live Fastify route table,
 * the OpenAPI document, ANALYTICS_ENDPOINTS and the permission strings written in the route source.
 */
import type { Permission } from "./roles";

export type RouteScope = "PUBLIC" | "SESSION" | "PRIVATE" | "SHARED" | "ADMIN_ROLE";
export interface QuerySpec { required: readonly string[]; optional: readonly string[] }
export interface BodySpec { required: readonly string[]; optional: readonly string[] }
export interface RouteEntry {
  id: string;
  method: "GET" | "POST";
  /** Backend path syntax (`:id`). */
  path: string;
  /** PRIVATE: owner-scoped, TRADER only. SHARED: shared intelligence, any role holding the shared permission. SESSION: any valid session. ADMIN_ROLE: ADMIN role check (no permission string). PUBLIC: no session. */
  scope: RouteScope;
  permission: Permission | null;
  query: QuerySpec;
  body?: BodySpec;
  /** The wire type (see wire.ts / analytics.ts). `unverified` means the response shape is NOT guaranteed by a contract test. */
  response: string;
  unverified?: true;
  /** false: the route exists but must never be called from the browser. */
  browser: boolean;
}
const none: QuerySpec = { required: [], optional: [] };
const q = (required: readonly string[], optional: readonly string[] = []): QuerySpec => ({ required, optional });
const r = (e: Omit<RouteEntry, "browser"> & { browser?: boolean }): RouteEntry => ({ browser: true, ...e });

export const AUTH_ROUTES: readonly RouteEntry[] = [
  r({ id: "auth.login", method: "POST", path: "/auth/login", scope: "PUBLIC", permission: null, query: none, body: { required: ["email", "password"], optional: [] }, response: "LoginResponse" }),
  r({ id: "auth.logout", method: "POST", path: "/auth/logout", scope: "SESSION", permission: null, query: none, response: "204" }),
  r({ id: "auth.me", method: "GET", path: "/auth/me", scope: "SESSION", permission: null, query: none, response: "MeResponse" }),
  r({ id: "auth.changePassword", method: "POST", path: "/auth/change-password", scope: "SESSION", permission: null, query: none, body: { required: ["currentPassword", "newPassword"], optional: [] }, response: "204" }),
  // Registration is closed unless TWINS_REGISTRATION_OPEN=true; a private platform never exposes it to the browser.
  // D34-D38 (migration 0074): onboarding and recovery, no session. The BFF reaches each through its own handler (same origin, per-source throttle, strict body), never through the relay.
  // There is no role field anywhere: the role of a new account is its invitation's (the database decides). D30's link acceptance (/auth/invitations/accept) was retired by D35.
  r({ id: "auth.capabilities", method: "GET", path: "/auth/capabilities", scope: "PUBLIC", permission: null, query: none, response: "AuthCapabilitiesResponse" }),
  r({ id: "auth.setup", method: "POST", path: "/auth/setup", scope: "PUBLIC", permission: null, query: none, body: { required: ["setupCode", "email", "password"], optional: ["displayName"] }, response: "SetupCompletedResponse" }),
  // D43-D45 (migration 0075): trader sign-in with Admin ID + Trader ID + Access Code, and account REQUESTS (trader: Admin ID, name, e-mail; administrator: name, e-mail, password, then an
  // e-mail code). Nothing is activated and no Trader ID, Admin ID or Access Code exists until the request is approved. D35's invitation-code registration (/auth/registrations) was retired.
  r({ id: "auth.traderLogin", method: "POST", path: "/auth/trader-login", scope: "PUBLIC", permission: null, query: none, body: { required: ["adminId", "traderId", "accessCode"], optional: [] }, response: "LoginResponse" }),
  r({ id: "auth.requests.trader", method: "POST", path: "/auth/account-requests/trader", scope: "PUBLIC", permission: null, query: none, body: { required: ["adminId", "displayName", "email"], optional: [] }, response: "TraderRequestResponse" }),
  r({ id: "auth.requests.admin", method: "POST", path: "/auth/account-requests/admin", scope: "PUBLIC", permission: null, query: none, body: { required: ["displayName", "email", "password"], optional: [] }, response: "AdminRequestStartedResponse" }),
  r({ id: "auth.requests.adminVerify", method: "POST", path: "/auth/account-requests/admin/:id/verify", scope: "PUBLIC", permission: null, query: none, body: { required: ["code"], optional: [] }, response: "AdminRequestVerifiedResponse" }),
  r({ id: "auth.requests.adminResend", method: "POST", path: "/auth/account-requests/admin/:id/resend", scope: "PUBLIC", permission: null, query: none, body: { required: [], optional: [] }, response: "AdminRequestResentResponse" }),
  r({ id: "auth.password.forgot", method: "POST", path: "/auth/password/forgot", scope: "PUBLIC", permission: null, query: none, body: { required: ["email"], optional: [] }, response: "PasswordForgotResponse" }),
  r({ id: "auth.password.reset", method: "POST", path: "/auth/password/reset", scope: "PUBLIC", permission: null, query: none, body: { required: ["token", "password"], optional: [] }, response: "204" }),
  r({ id: "auth.sessions.revokeOthers", method: "POST", path: "/auth/sessions/revoke-others", scope: "SESSION", permission: null, query: none, body: { required: [], optional: [] }, response: "SessionsRevokedResponse" }),
  r({ id: "auth.register", method: "POST", path: "/auth/register", scope: "PUBLIC", permission: null, query: none, body: { required: ["email", "password"], optional: ["displayName"] }, response: "201", browser: false }),
];
/** ADMIN-role routes. The three user-changing writes stay NOT browser-callable (browser writes are not enabled). Stage 09.5/09.6 add read-only views for the administrator workspace: the user list, the platform status, the system-event feed, queue and worker observability, the audit trail and data-source freshness (an ADMIN session, no shared service key, no private trader data). */
export const ADMIN_ROUTES: readonly RouteEntry[] = [
  // D27/D28 (19 November 2026): trader management and distribution (apps/api/src/traderApi.ts). ADMIN session only; the database doors repeat every rule (migration 0071).
  r({ id: "admin.traders.list", method: "GET", path: "/admin/traders", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminTradersResponse" }),
  r({ id: "admin.traders.active", method: "POST", path: "/admin/traders/:id/active", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["active"], optional: [] }, response: "AdminTraderActiveResponse" }),
  r({ id: "admin.traders.policy", method: "GET", path: "/admin/traders/:id/policy", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminTraderPolicyResponse" }),
  r({ id: "admin.traders.policySet", method: "POST", path: "/admin/traders/:id/policy", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["signalsEnabled", "sources", "underlyings", "maxRiskPct", "maxDailyLoss", "maxLots", "paperAllowed", "note"], optional: ["maxCapital"] }, response: "AdminTraderPolicySetResponse" }),
  // D29 trader groups and D30 invitations (apps/api/src/traderApi.ts; migration 0072)
  r({ id: "admin.traderGroups.list", method: "GET", path: "/admin/trader-groups", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminTraderGroupsResponse" }),
  r({ id: "admin.traderGroups.create", method: "POST", path: "/admin/trader-groups", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["name"], optional: ["description"] }, response: "AdminTraderGroupCreatedResponse" }),
  r({ id: "admin.traderGroups.member", method: "POST", path: "/admin/trader-groups/:id/members", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["memberId", "add"], optional: [] }, response: "AdminTraderGroupMemberResponse" }),
  r({ id: "admin.traderGroups.policy", method: "POST", path: "/admin/trader-groups/:id/policy", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["signalsEnabled", "sources", "underlyings", "maxRiskPct", "maxDailyLoss", "maxLots", "paperAllowed", "note"], optional: ["maxCapital"] }, response: "AdminTraderGroupPolicyResponse" }),
  // D42-D45 (migration 0075): account requests addressed to this administrator (the platform owner also decides administrator requests), and Access Code reissue for one of MY traders.
  // Approval creates the account and e-mails the Trader ID and Access Code; neither is ever in a response. D35's trader invitation codes (/admin/invitations create/regenerate) were retired.
  r({ id: "admin.accountRequests.list", method: "GET", path: "/admin/account-requests", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminAccountRequestsResponse" }),
  r({ id: "admin.accountRequests.approve", method: "POST", path: "/admin/account-requests/:id/approve", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["kind"], optional: [] }, response: "AdminRequestDecidedResponse" }),
  r({ id: "admin.accountRequests.reject", method: "POST", path: "/admin/account-requests/:id/reject", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["kind", "reason"], optional: [] }, response: "AdminRequestDecidedResponse" }),
  r({ id: "admin.traders.accessCode", method: "POST", path: "/admin/traders/:id/access-code", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: [], optional: ["validDays"] }, response: "AdminAccessCodeIssuedResponse" }),
  // D51 (migration 0085): direct trader creation, Access Code revocation, disable, name correction and the trader activity history. ADMIN session only; the doors repeat every rule.
  r({ id: "admin.traders.create", method: "POST", path: "/admin/traders", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["email", "displayName", "active"], optional: ["policy", "codeValidDays"] }, response: "AdminTraderCreatedResponse" }),
  r({ id: "admin.traders.accessCodeRevoke", method: "POST", path: "/admin/traders/:id/access-code/revoke", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["reason"], optional: [] }, response: "AdminAccessCodeRevokedResponse" }),
  r({ id: "admin.traders.disable", method: "POST", path: "/admin/traders/:id/disable", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["reason"], optional: [] }, response: "AdminTraderDisabledResponse" }),
  r({ id: "admin.traders.profile", method: "POST", path: "/admin/traders/:id/profile", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["displayName"], optional: [] }, response: "AdminTraderProfileResponse" }),
  r({ id: "admin.traders.activity", method: "GET", path: "/admin/traders/:id/activity", scope: "ADMIN_ROLE", permission: null, query: { required: [], optional: ["limit"] }, response: "AdminTraderActivityResponse" }),
  r({ id: "admin.traders.portfolio", method: "GET", path: "/admin/traders/:id/portfolio", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminTraderPortfolioResponse" }), // D53: read-only, audited
  r({ id: "admin.traders.activityRecent", method: "GET", path: "/admin/trader-activity", scope: "ADMIN_ROLE", permission: null, query: { required: [], optional: ["limit"] }, response: "AdminTraderActivityRecentResponse" }),
  // D34: administrators and their invitations: the platform owner (SUPER_ADMIN) only; any other session gets 403 and the database doors repeat the rule
  r({ id: "admin.administrators.list", method: "GET", path: "/admin/administrators", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminAdministratorsResponse" }),
  r({ id: "admin.administrators.invite", method: "POST", path: "/admin/administrators/invitations", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["email"], optional: ["displayName", "expiresInHours", "sendEmail"] }, response: "AdminAdministratorInvitedResponse" }),
  r({ id: "admin.users.sessionsRevoke", method: "POST", path: "/admin/users/:id/sessions/revoke", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: [], optional: [] }, response: "AdminSessionsRevokedResponse" }),
  r({ id: "admin.invitations.revoke", method: "POST", path: "/admin/invitations/:id/revoke", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: [], optional: [] }, response: "AdminInvitationRevokedResponse" }),
  r({ id: "admin.distributions", method: "GET", path: "/admin/distributions", scope: "ADMIN_ROLE", permission: null, query: q([], ["limit", "userId", "outcome"]), response: "AdminDistributionsResponse" }),
  r({ id: "admin.reassign", method: "POST", path: "/admin/distribution/reassign", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["candidateId", "fromTraderId", "toTraderId", "reason"], optional: [] }, response: "AdminReassignResponse", unverified: true }),
  r({ id: "admin.reassignments", method: "GET", path: "/admin/distribution/reassignments", scope: "ADMIN_ROLE", permission: null, query: q([], ["limit", "candidateId"]), response: "AdminReassignmentsResponse", unverified: true }),
  r({ id: "admin.users.list", method: "GET", path: "/admin/users", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminUsersResponse" }),
  r({ id: "admin.system.status", method: "GET", path: "/admin/system", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminSystemResponse" }),
  r({ id: "admin.notifications", method: "GET", path: "/admin/notifications", scope: "ADMIN_ROLE", permission: null, query: q([], ["limit"]), response: "AdminNotificationsResponse" }),
  r({ id: "admin.observability", method: "GET", path: "/admin/observability", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminObservabilityResponse" }),
  r({ id: "admin.audit", method: "GET", path: "/admin/audit", scope: "ADMIN_ROLE", permission: null, query: q([], ["limit"]), response: "AdminAuditResponse" }),
  r({ id: "admin.dataSources", method: "GET", path: "/admin/data-sources", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminDataSourcesResponse" }),
  r({ id: "admin.dataQuality", method: "GET", path: "/admin/data-quality", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminDataQualityResponse" }),
  // Phase 7 step 9 (GR-04, migration 0090): an administrator's own idea becomes a NEW candidate of origin ADMIN_IDEA, after the same level rules and structure screen as a scanner candidate
  r({ id: "admin.opportunities.ideaCreate", method: "POST", path: "/admin/opportunities/ideas", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["underlying", "side", "entryKind", "entryLow", "entryHigh", "stopLoss", "targets", "invalidationPrice", "invalidationCondition", "thesis", "timeframe", "ttlMinutes"], optional: ["exchange", "family"] }, response: "AdminIdeaResponse" }),
  // Phase 8 step 10 (GR-05, migration 0091): the administrator's approval before distribution. The queue of candidates awaiting a review, and one final review per candidate
  r({ id: "admin.opportunities.reviewQueue", method: "GET", path: "/admin/opportunities/review-queue", scope: "ADMIN_ROLE", permission: null, query: q([], ["limit"]), response: "AdminReviewQueueResponse" }),
  r({ id: "admin.opportunities.review", method: "POST", path: "/admin/opportunities/:id/review", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["decision"], optional: ["reason"] }, response: "AdminReviewResponse" }),
  r({ id: "admin.newsApprovals.list", method: "GET", path: "/admin/news-approvals", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminNewsApprovalsResponse", unverified: true }),
  r({ id: "admin.quant.platform", method: "GET", path: "/admin/quant/platform", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminQuantPlatformResponse", unverified: true }),
  r({ id: "admin.quant.platformIngest", method: "POST", path: "/admin/quant/platform", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["kind", "payload"], optional: [] }, response: "AdminQuantPlatformIngestResponse", unverified: true }),
  r({ id: "admin.newsApprovals.decide", method: "POST", path: "/admin/news-approvals/:approvalId/decide", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["decision"], optional: ["note", "termsText", "termsVersion", "reviewedAt"] }, response: "NewsApprovalResponse", unverified: true }),
  // 0080 website governance (any active administrator reads and decides; only the platform owner changes the policy)
  r({ id: "admin.webGovernance.get", method: "GET", path: "/admin/web-governance", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminWebGovernanceResponse", unverified: true }),
  r({ id: "admin.webGovernance.set", method: "POST", path: "/admin/web-governance", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["requireSecondAdmin", "reason"], optional: [] }, response: "AdminWebGovernanceResponse", unverified: true }),
  r({ id: "admin.webRules.list", method: "GET", path: "/admin/web-rules", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminWebRulesResponse", unverified: true }),
  r({ id: "admin.webRules.decide", method: "POST", path: "/admin/web-rules/:versionId/decide", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["decision"], optional: ["note"] }, response: "WebVersionResponse", unverified: true }),
  r({ id: "admin.webTerms.history", method: "GET", path: "/admin/web-terms/history", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminWebTermsHistoryResponse", unverified: true }),
  r({ id: "admin.webTerms.evidence", method: "GET", path: "/admin/web-terms/:approvalId/evidence", scope: "ADMIN_ROLE", permission: null, query: none, response: "NewsApprovalEvidenceResponse", unverified: true }),
  r({ id: "admin.ai.models", method: "GET", path: "/admin/ai/models", scope: "ADMIN_ROLE", permission: null, query: none, response: "AiModelsResponse", unverified: true }),
  r({ id: "admin.ai.routes", method: "GET", path: "/admin/ai/routes", scope: "ADMIN_ROLE", permission: null, query: none, response: "AiRoutesResponse", unverified: true }),
  r({ id: "admin.ai.usage", method: "GET", path: "/admin/ai/usage", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminAiUsageResponse", unverified: true }),
  r({ id: "admin.ai.approval", method: "POST", path: "/admin/ai/models/approval", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["provider", "model", "approval"], optional: ["note"] }, response: "AiModelResponse", unverified: true }),
  r({ id: "admin.ai.price", method: "POST", path: "/admin/ai/models/price", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["provider", "model"], optional: ["inputPerMTok", "outputPerMTok", "reference", "clear"] }, response: "AiModelResponse", unverified: true }),
  r({ id: "admin.ai.routeSet", method: "POST", path: "/admin/ai/routes", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["task", "enabled"], optional: ["primary", "fallback", "escalation", "maxOutputTokens", "timeoutMs", "monthlyBudgetUsd", "complex", "maxInputTokens", "qualityMin"] }, response: "AiRouteResponse", unverified: true }),
  // D49: THE OpenRouter gateway, the budget policy, recommendations, analytics, monitoring and the TWINS agents (administrators; every change needs the platform owner)
  r({ id: "admin.ai.overview", method: "GET", path: "/admin/ai/overview", scope: "ADMIN_ROLE", permission: null, query: none, response: "AiOverviewResponse", unverified: true }),
  r({ id: "admin.ai.policy", method: "GET", path: "/admin/ai/policy", scope: "ADMIN_ROLE", permission: null, query: none, response: "AiPolicyResponse", unverified: true }),
  r({ id: "admin.ai.policySet", method: "POST", path: "/admin/ai/policy", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["version"], optional: ["monthlyTotalUsd", "warnPct", "criticalPct", "hardLimitPct", "weeklyTargetUsd", "dailyTargetUsd", "defaultRequestUsd", "complexRequestUsd", "maxInputTokens", "maxOutputTokens", "maxConcurrent", "dataCollectionDeny", "zeroDataRetention"] }, response: "AiPolicyResponse", unverified: true }),
  // D50: TWINS owns the AI budget (pause / resume, month-scoped override, per-agent budgets, budget history, estimate -> actual reconciliation)
  r({ id: "admin.ai.pause", method: "POST", path: "/admin/ai/pause", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["version", "paused"], optional: ["reason"] }, response: "AiPolicyResponse", unverified: true }),
  r({ id: "admin.ai.override", method: "POST", path: "/admin/ai/override", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["version"], optional: ["usd", "reason", "clear"] }, response: "AiPolicyResponse", unverified: true }),
  r({ id: "admin.ai.agentBudgets", method: "GET", path: "/admin/ai/agent-budgets", scope: "ADMIN_ROLE", permission: null, query: none, response: "AiAgentBudgetsResponse", unverified: true }),
  r({ id: "admin.ai.agentBudgetSet", method: "POST", path: "/admin/ai/agent-budgets", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["agent", "enabled"], optional: ["monthlyBudgetUsd"] }, response: "AiAgentBudgetResponse", unverified: true }),
  r({ id: "admin.ai.history", method: "GET", path: "/admin/ai/history", scope: "ADMIN_ROLE", permission: null, query: q([], ["months"]), response: "AiHistoryResponse", unverified: true }),
  r({ id: "admin.ai.reconcile", method: "POST", path: "/admin/ai/reconcile", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: [], optional: ["limit"] }, response: "AiReconcileResponse", unverified: true }),
  r({ id: "admin.ai.catalogueRefresh", method: "POST", path: "/admin/ai/catalogue/refresh", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: [], optional: [] }, response: "AiCatalogueRefreshResponse", unverified: true }),
  r({ id: "admin.ai.checkKey", method: "POST", path: "/admin/ai/gateway/check-key", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: [], optional: [] }, response: "AiKeyCheckResponse", unverified: true }),
  r({ id: "admin.ai.health", method: "GET", path: "/admin/ai/health", scope: "ADMIN_ROLE", permission: null, query: none, response: "AiHealthResponse", unverified: true }),
  r({ id: "admin.ai.recommendations", method: "GET", path: "/admin/ai/recommendations", scope: "ADMIN_ROLE", permission: null, query: none, response: "AiRecommendationsResponse", unverified: true }),
  r({ id: "admin.ai.applyRecommended", method: "POST", path: "/admin/ai/routes/apply-recommended", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["tasks", "enable"], optional: [] }, response: "AiApplyRecommendedResponse", unverified: true }),
  r({ id: "admin.ai.analytics", method: "GET", path: "/admin/ai/analytics", scope: "ADMIN_ROLE", permission: null, query: q([], ["since", "until", "model", "task"]), response: "AiAnalyticsResponse", unverified: true }),
  r({ id: "admin.ai.requests", method: "GET", path: "/admin/ai/requests", scope: "ADMIN_ROLE", permission: null, query: q([], ["limit", "failures"]), response: "AiRequestsResponse", unverified: true }),
  r({ id: "admin.ai.runs", method: "GET", path: "/admin/ai/runs", scope: "ADMIN_ROLE", permission: null, query: none, response: "AiRunsResponse", unverified: true }),
  r({ id: "admin.ai.agents", method: "GET", path: "/admin/ai/agents", scope: "ADMIN_ROLE", permission: null, query: none, response: "AiAgentsResponse", unverified: true }),
  r({ id: "admin.ai.agentRun", method: "POST", path: "/admin/ai/agents/run", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["agent", "idempotencyKey"], optional: ["text", "newsIds", "packageId", "outcomeId"] }, response: "AiAgentRunResponse", unverified: true }),
  r({ id: "admin.experts", method: "GET", path: "/admin/experts", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminExpertsResponse", unverified: true }),
  r({ id: "admin.experts.settings", method: "POST", path: "/admin/experts/settings", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["agentId", "enabled"], optional: ["note"] }, response: "ExpertAgentResponse", unverified: true }),
  r({ id: "admin.marketplace", method: "GET", path: "/admin/marketplace", scope: "ADMIN_ROLE", permission: null, query: none, response: "AdminMarketplaceResponse", unverified: true }),
  r({ id: "admin.marketplace.decide", method: "POST", path: "/admin/marketplace/decisions", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["moduleId", "version", "decision"], optional: ["note"] }, response: "MarketplaceApprovalResponse", unverified: true }),
  r({ id: "admin.users.create", method: "POST", path: "/admin/users", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["email", "password"], optional: ["displayName", "role"] }, response: "201", browser: false }),
  r({ id: "admin.users.role", method: "POST", path: "/admin/users/:id/role", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["role"], optional: [] }, response: "204", browser: false }),
  r({ id: "admin.users.active", method: "POST", path: "/admin/users/:id/active", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["active"], optional: [] }, response: "204", browser: false }),
  // R3 Operations Centre (ADMIN session; apps/api/src/opsApi.ts). Read-only views, plus ONE write: the evidenced budget reconciliation (the database door decides; strong confirmation in the body).
  r({ id: "admin.operations.overview", method: "GET", path: "/admin/operations/overview", scope: "ADMIN_ROLE", permission: null, query: none, response: "OpsOverviewResponse" }),
  r({ id: "admin.operations.api", method: "GET", path: "/admin/operations/api", scope: "ADMIN_ROLE", permission: null, query: none, response: "OpsApiResponse" }),
  r({ id: "admin.operations.database", method: "GET", path: "/admin/operations/database", scope: "ADMIN_ROLE", permission: null, query: none, response: "OpsDatabaseResponse" }),
  r({ id: "admin.operations.redis", method: "GET", path: "/admin/operations/redis", scope: "ADMIN_ROLE", permission: null, query: none, response: "OpsRedisResponse" }),
  r({ id: "admin.operations.workers", method: "GET", path: "/admin/operations/workers", scope: "ADMIN_ROLE", permission: null, query: none, response: "OpsWorkersResponse" }),
  r({ id: "admin.operations.scheduler", method: "GET", path: "/admin/operations/scheduler", scope: "ADMIN_ROLE", permission: null, query: none, response: "OpsSchedulerResponse" }),
  r({ id: "admin.operations.providers", method: "GET", path: "/admin/operations/providers", scope: "ADMIN_ROLE", permission: null, query: none, response: "OpsProvidersResponse" }),
  r({ id: "admin.operations.budgets", method: "GET", path: "/admin/operations/budgets", scope: "ADMIN_ROLE", permission: null, query: none, response: "OpsBudgetsResponse" }),
  r({ id: "admin.operations.reservations", method: "GET", path: "/admin/operations/reservations", scope: "ADMIN_ROLE", permission: null, query: none, response: "OpsReservationsResponse" }),
  r({ id: "admin.operations.reconciliations", method: "GET", path: "/admin/operations/reconciliations", scope: "ADMIN_ROLE", permission: null, query: none, response: "OpsReconciliationsResponse" }),
  r({ id: "admin.operations.alerts", method: "GET", path: "/admin/operations/alerts", scope: "ADMIN_ROLE", permission: null, query: q([], ["state"]), response: "OpsAlertsResponse" }),
  r({ id: "admin.operations.backups", method: "GET", path: "/admin/operations/backups", scope: "ADMIN_ROLE", permission: null, query: none, response: "OpsBackupsResponse" }),
  // Phase 8 step 11 (GR-11): the end-to-end canary's last result (a synthetic run on an isolated database), read from the status directory
  r({ id: "admin.operations.canary", method: "GET", path: "/admin/operations/canary", scope: "ADMIN_ROLE", permission: null, query: none, response: "OpsCanaryResponse" }),
  // Phase 9 step 22 (TG-14, TG-15): Telegram capture coverage, delay and message-sequence gaps (7 days, the stored rows only)
  r({ id: "admin.operations.capture", method: "GET", path: "/admin/operations/capture", scope: "ADMIN_ROLE", permission: null, query: none, response: "OpsCaptureResponse" }),
  // Phase 9 step 32 (TG-10): the human-labelled accuracy check of the message-typing rules (blind labelling of a reproducible sample; the evaluation against the rules)
  r({ id: "admin.messageLabels.list", method: "GET", path: "/admin/message-labels", scope: "ADMIN_ROLE", permission: null, query: none, response: "MessageLabelsResponse" }),
  r({ id: "admin.messageLabels.create", method: "POST", path: "/admin/message-labels/samples", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["size", "seed", "days"], optional: ["kind", "asOf", "expect", "agreementSet"] }, response: "MessageLabelSampleResponse" }),
  r({ id: "admin.messageLabels.next", method: "GET", path: "/admin/message-labels/samples/:id/next", scope: "ADMIN_ROLE", permission: null, query: q([], ["set"]), response: "MessageLabelNextResponse" }),
  r({ id: "admin.messageLabels.label", method: "POST", path: "/admin/message-labels/samples/:id/labels", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["messageId", "label"], optional: ["note"] }, response: "MessageLabelRecordedResponse" }),
  r({ id: "admin.messageLabels.evaluation", method: "GET", path: "/admin/message-labels/samples/:id/evaluation", scope: "ADMIN_ROLE", permission: null, query: none, response: "MessageLabelEvaluationResponse" }),
  // Phase 9 step 37 (EX-12): the owner's emergency-position policy (what happens to open paper positions in an emergency; none = no action, D-035)
  r({ id: "admin.emergencyPolicy.get", method: "GET", path: "/admin/emergency-policy", scope: "ADMIN_ROLE", permission: null, query: none, response: "EmergencyPolicyResponse" }),
  r({ id: "admin.emergencyPolicy.approve", method: "POST", path: "/admin/emergency-policy", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["actions", "note", "expectedVersion"], optional: [] }, response: "EmergencyPolicyApprovedResponse" }),
  // Phase 9 step 38 (EX-06, RE-06): the owner's management policy (checkpoint continuation reviews and the actions they permit; none = the fixed rules only)
  r({ id: "admin.managementPolicy.get", method: "GET", path: "/admin/management-policy", scope: "ADMIN_ROLE", permission: null, query: none, response: "ManagementPolicyResponse" }),
  r({ id: "admin.managementPolicy.approve", method: "POST", path: "/admin/management-policy", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["rules", "note", "expectedVersion"], optional: [] }, response: "ManagementPolicyApprovedResponse" }),
  // Phase 10 step 42: the administrator's auto-release rule at the review gate (a signal at or above the minimum strength reaches traders without a manual review)
  r({ id: "admin.autoRelease.get", method: "GET", path: "/admin/auto-release", scope: "ADMIN_ROLE", permission: null, query: none, response: "AutoReleaseResponse" }),
  r({ id: "admin.autoRelease.approve", method: "POST", path: "/admin/auto-release", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["enabled", "minStrength", "note", "expectedVersion"], optional: [] }, response: "AutoReleaseApprovedResponse" }),
  // 5 Dec 2026: signal history (the archive of a followed signal channel, decode and evaluation, performance, market data, learned rule sets)
  r({ id: "admin.signalHistory.imports", method: "GET", path: "/admin/signal-history/imports", scope: "ADMIN_ROLE", permission: null, query: { required: [], optional: ["channelId"] }, response: "SignalImportsResponse", unverified: true }),
  r({ id: "admin.signalHistory.job", method: "GET", path: "/admin/signal-history/imports/:id", scope: "ADMIN_ROLE", permission: null, query: none, response: "SignalImportResponse", unverified: true }),
  r({ id: "admin.signalHistory.importStart", method: "POST", path: "/admin/signal-history/imports", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["channelId"], optional: ["days", "from", "to", "maxMessages"] }, response: "SignalJobResponse", unverified: true }),
  r({ id: "admin.signalHistory.importCancel", method: "POST", path: "/admin/signal-history/imports/:id/cancel", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: [], optional: [] }, response: "SignalJobResponse", unverified: true }),
  r({ id: "admin.signalHistory.evaluate", method: "POST", path: "/admin/signal-history/evaluate", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: [], optional: [] }, response: "SignalEvaluateResponse", unverified: true }),
  r({ id: "admin.signalHistory.performance", method: "GET", path: "/admin/signal-history/performance", scope: "ADMIN_ROLE", permission: null, query: { required: [], optional: ["channel", "dimension"] }, response: "SignalPerformanceResponse", unverified: true }),
  r({ id: "admin.signalHistory.marketData", method: "GET", path: "/admin/signal-history/market-data", scope: "ADMIN_ROLE", permission: null, query: none, response: "SignalMarketDataResponse", unverified: true }),
  r({ id: "admin.signalHistory.marketDataFetch", method: "POST", path: "/admin/signal-history/market-data/fetch", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: [], optional: [] }, response: "SignalFetchResponse", unverified: true }),
  r({ id: "admin.signalHistory.marketDataUpload", method: "POST", path: "/admin/signal-history/market-data/upload", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["dataset"], optional: [] }, response: "SignalUploadResponse", unverified: true }),
  r({ id: "admin.signalHistory.learn", method: "POST", path: "/admin/signal-history/learning/run", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: [], optional: ["method"] }, response: "LearnSignalRulesResponse", unverified: true }),
  r({ id: "admin.signalHistory.ruleSets", method: "GET", path: "/admin/signal-history/learning/rule-sets", scope: "ADMIN_ROLE", permission: null, query: none, response: "SignalRuleSetsResponse", unverified: true }),
  r({ id: "admin.signalHistory.ruleSet", method: "GET", path: "/admin/signal-history/learning/rule-sets/:id", scope: "ADMIN_ROLE", permission: null, query: none, response: "SignalRuleSetResponse", unverified: true }),
  r({ id: "admin.signalHistory.ruleSetActivate", method: "POST", path: "/admin/signal-history/learning/rule-sets/:id/activate", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["note"], optional: [] }, response: "ActivateRuleSetResponse", unverified: true }),
  r({ id: "admin.signalHistory.ruleSetRetire", method: "POST", path: "/admin/signal-history/learning/rule-sets/:id/retire", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: [], optional: [] }, response: "RetireRuleSetResponse", unverified: true }),
  r({ id: "admin.signalHistory.trackRecords", method: "GET", path: "/admin/signal-history/track-records", scope: "ADMIN_ROLE", permission: null, query: none, response: "SignalTrackRecordsResponse", unverified: true }),
  r({ id: "admin.signalHistory.trackRecordRebuild", method: "POST", path: "/admin/signal-history/track-records/rebuild", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: [], optional: ["channel"] }, response: "SignalTrackRecordRebuildResponse", unverified: true }),
  r({ id: "admin.signalHistory.playbookActivate", method: "POST", path: "/admin/signal-history/track-records/playbook", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["channel", "expectedVersion", "idempotencyKey", "note"], optional: [] }, response: "SignalPlaybookActivateResponse", unverified: true }),
  r({ id: "admin.operations.audit", method: "GET", path: "/admin/operations/audit", scope: "ADMIN_ROLE", permission: null, query: none, response: "OpsAuditResponse" }),
  r({ id: "admin.operations.reconcile", method: "POST", path: "/admin/operations/reservations/reconcile", scope: "ADMIN_ROLE", permission: null, query: none, body: { required: ["kind", "runId", "decision", "evidenceKind", "evidenceRef", "reason", "idempotencyKey", "confirm"], optional: ["amountUsd"] }, response: "OpsReconcileResponse" }),
];

export const PRIVATE_ROUTES: readonly RouteEntry[] = [
  // D27: the trader's own view of distribution (apps/api/src/traderApi.ts)
  r({ id: "trader.policy", method: "GET", path: "/trader/policy", scope: "PRIVATE", permission: "risk-policy:read", query: none, response: "TraderPolicyResponse" }),
  r({ id: "trader.signals", method: "GET", path: "/signals", scope: "PRIVATE", permission: "decisions:read", query: q([], ["limit"]), response: "TraderSignalsResponse" }),
  // Phase 9 step 30 (OL-02): the HYPOTHETICAL results of the trader's own decisions not taken; a route of its own, never part of analytics or performance
  r({ id: "counterfactuals.list", method: "GET", path: "/counterfactuals", scope: "PRIVATE", permission: "analytics:read", query: q([], ["limit"]), response: "CounterfactualsResponse" }),
  // v8 P&L calendar: net P&L per IST day of the trader's own closed paper outcomes, summed by the database (latest outcome version per position)
  r({ id: "analytics.dailyPnl", method: "GET", path: "/analytics/daily-pnl", scope: "PRIVATE", permission: "analytics:read", query: q(["from", "to"], ["accountId"]), response: "DailyPnlResponse" }),
  r({ id: "accounts.list", method: "GET", path: "/accounts", scope: "PRIVATE", permission: "capital:read", query: none, response: "AccountsResponse" }),
  r({ id: "capital.profile", method: "GET", path: "/capital/profile", scope: "PRIVATE", permission: "capital:read", query: q(["accountId"]), response: "CapitalProfileResponse" }),
  r({ id: "risk.policy", method: "GET", path: "/risk/policy", scope: "PRIVATE", permission: "risk:read", query: q(["accountId"]), response: "RiskPolicyResponse" }),
  r({ id: "accounts.openPaper", method: "POST", path: "/accounts", scope: "PRIVATE", permission: "capital:write", query: none, body: { required: [], optional: ["name"] }, response: "PaperAccountResponse" }),
  r({ id: "capital.profileSet", method: "POST", path: "/capital/profile", scope: "PRIVATE", permission: "capital:write", query: none, body: { required: ["accountId", "totalCapital", "availableCapital"], optional: ["maxPositionNotionalPct"] }, response: "SettingSavedResponse" }),
  r({ id: "risk.policySet", method: "POST", path: "/risk/policy", scope: "PRIVATE", permission: "risk-policy:write", query: none, body: { required: ["accountId", "riskPercent", "maxDailyLoss", "maxConcurrentPositions", "maxLots", "minRewardToRisk"], optional: ["maxRiskPerTrade", "allowedUnderlyings", "maxDrawdownPct", "maxPortfolioExposurePct", "maxCorrelatedRiskPct"] }, response: "SettingSavedResponse" }),
  r({ id: "portfolio.get", method: "GET", path: "/portfolio", scope: "PRIVATE", permission: "positions:read", query: q(["accountId"]), response: "PortfolioResponse" }),
  r({ id: "risk.controls", method: "GET", path: "/risk/controls", scope: "PRIVATE", permission: "risk:read", query: none, response: "RiskControlsResponse" }),
  r({ id: "risk.stress", method: "GET", path: "/risk/stress", scope: "PRIVATE", permission: "risk:read", query: q(["accountId"]), response: "RiskStressResponse" }),
  r({ id: "decisions.list", method: "GET", path: "/decisions", scope: "PRIVATE", permission: "decisions:read", query: q([], ["state", "accountId", "limit", "cursor"]), response: "DecisionsResponse" }),
  r({ id: "decisions.get", method: "GET", path: "/decisions/:id", scope: "PRIVATE", permission: "decisions:read", query: none, response: "DecisionDetailResponse" }),
  r({ id: "approvals.list", method: "GET", path: "/approvals", scope: "PRIVATE", permission: "decisions:read", query: none, response: "ApprovalsResponse" }),
  // Phase 10 step 42: the trader's own auto-execution rule (PAPER only)
  r({ id: "trader.autoExecution.get", method: "GET", path: "/auto-execution", scope: "PRIVATE", permission: "decisions:read", query: none, response: "AutoExecutionResponse" }),
  r({ id: "trader.autoExecution.set", method: "POST", path: "/auto-execution", scope: "PRIVATE", permission: "decisions:approve", query: none, body: { required: ["enabled", "minStrength", "maxTradesPerDay", "expectedVersion"], optional: [] }, response: "AutoExecutionSetResponse" }),
  // 0107 (3 Dec 2026): the trader's own Paper / Live mode selection. LIVE is always refused (403 LIVE_MODE_LOCKED) while any live activation gate is unmet; the effective mode is computed by the server
  r({ id: "trader.tradingMode.get", method: "GET", path: "/trading-mode", scope: "PRIVATE", permission: "capital:read", query: none, response: "TradingModeResponse" }),
  r({ id: "trader.tradingMode.set", method: "POST", path: "/trading-mode", scope: "PRIVATE", permission: "settings:write", query: none, body: { required: ["mode", "expectedVersion"], optional: [] }, response: "TradingModeSetResponse" }),
  // owner decision 5 Dec 2026 (migrations 0109-0113): per-trader broker connections and live trading. Credentials go in sealed and are never returned; live orders need a preview and a confirmation.
  r({ id: "brokers.get", method: "GET", path: "/brokers", scope: "PRIVATE", permission: "broker:read", query: none, response: "BrokersResponse" }),
  r({ id: "brokers.connect", method: "POST", path: "/brokers/connections", scope: "PRIVATE", permission: "broker:write", query: none, body: { required: ["broker", "label"], optional: ["app"] }, response: "BrokerConnectionResponse" }),
  r({ id: "brokers.signIn", method: "POST", path: "/brokers/connections/:id/sign-in", scope: "PRIVATE", permission: "broker:write", query: none, body: { required: [], optional: [] }, response: "BrokerSignInResponse" }),
  r({ id: "brokers.session", method: "POST", path: "/brokers/connections/:id/session", scope: "PRIVATE", permission: "broker:write", query: none, body: { required: ["params"], optional: ["state"] }, response: "BrokerConnectionResponse" }),
  r({ id: "brokers.verify", method: "POST", path: "/brokers/connections/:id/verify", scope: "PRIVATE", permission: "broker:write", query: none, body: { required: [], optional: [] }, response: "BrokerConnectionResponse" }),
  r({ id: "brokers.disconnect", method: "POST", path: "/brokers/connections/:id/disconnect", scope: "PRIVATE", permission: "broker:write", query: none, body: { required: [], optional: [] }, response: "BrokerDisconnectResponse" }),
  r({ id: "brokers.mode", method: "POST", path: "/brokers/mode", scope: "PRIVATE", permission: "settings:write", query: none, body: { required: ["mode", "expectedVersion"], optional: ["connectionId", "confirmation"] }, response: "BrokerModeResponse" }),
  r({ id: "live.limits.get", method: "GET", path: "/live/limits", scope: "PRIVATE", permission: "broker:read", query: none, response: "LiveLimitsResponse" }),
  r({ id: "live.limits.set", method: "POST", path: "/live/limits", scope: "PRIVATE", permission: "settings:write", query: none, body: { required: ["dailyLossLimit", "maxOrderValue", "maxOpenPositions", "marketOrdersAllowed", "liveAutoExecute", "defaultLots", "expectedVersion"], optional: [] }, response: "LiveLimitsResponse" }),
  r({ id: "live.orders.preview", method: "POST", path: "/live/orders/preview", scope: "PRIVATE", permission: "orders:write", query: none, body: { required: ["contract", "side", "quantity", "orderType", "product"], optional: ["decisionId", "exit", "limitPrice", "triggerPrice"] }, response: "LivePreviewResponse" }),
  r({ id: "live.orders.confirm", method: "POST", path: "/live/orders/:id/confirm", scope: "PRIVATE", permission: "orders:write", query: none, body: { required: ["termsHash"], optional: [] }, response: "LiveConfirmResponse" }),
  r({ id: "live.orders.cancel", method: "POST", path: "/live/orders/:id/cancel", scope: "PRIVATE", permission: "orders:write", query: none, body: { required: [], optional: [] }, response: "LiveCancelResponse" }),
  r({ id: "live.orders.cancelAll", method: "POST", path: "/live/orders/cancel-all", scope: "PRIVATE", permission: "orders:write", query: none, body: { required: [], optional: [] }, response: "LiveCancelAllResponse" }),
  r({ id: "live.orders.list", method: "GET", path: "/live/orders", scope: "PRIVATE", permission: "orders:read", query: none, response: "LiveOrdersResponse" }),
  r({ id: "live.positions", method: "GET", path: "/live/positions", scope: "PRIVATE", permission: "positions:read", query: none, response: "LivePositionsResponse" }),
  r({ id: "live.funds", method: "GET", path: "/live/funds", scope: "PRIVATE", permission: "broker:read", query: none, response: "LiveFundsResponse" }),
  // Phase 10 step 43 (0101): the trader's own Telegram link (state, a one-time code for the platform's bot, unlinking)
  r({ id: "trader.telegram.get", method: "GET", path: "/telegram-link", scope: "PRIVATE", permission: "decisions:read", query: none, response: "TelegramLinkResponse" }),
  r({ id: "trader.telegram.linkCode", method: "POST", path: "/telegram-link/code", scope: "PRIVATE", permission: "decisions:approve", query: none, body: { required: [], optional: [] }, response: "TelegramLinkCodeResponse" }),
  r({ id: "trader.telegram.unlink", method: "POST", path: "/telegram-link/unlink", scope: "PRIVATE", permission: "decisions:approve", query: none, body: { required: [], optional: [] }, response: "TelegramUnlinkResponse" }),
  r({ id: "decisions.approve", method: "POST", path: "/decisions/:id/approve", scope: "PRIVATE", permission: "decisions:approve", query: none, body: { required: ["idempotencyKey"], optional: ["reason"] }, response: "ApprovalActionResponse" }),
  r({ id: "decisions.reject", method: "POST", path: "/decisions/:id/reject", scope: "PRIVATE", permission: "decisions:approve", query: none, body: { required: ["idempotencyKey", "reason"], optional: [] }, response: "ApprovalActionResponse" }),
  r({ id: "decisions.cancel", method: "POST", path: "/decisions/:id/cancel", scope: "PRIVATE", permission: "decisions:approve", query: none, body: { required: ["reason"], optional: [] }, response: "CancelResponse" }),
  // Approval inbox (migration 0086, 26 Nov 2026): the trader's own approval requests, delivery status and version-bound actions. approve/reject go through the same approval service as /decisions/:id/approve.
  r({ id: "inbox.list", method: "GET", path: "/inbox", scope: "PRIVATE", permission: "decisions:read", query: q([], ["open", "limit"]), response: "InboxListResponse", unverified: true }),
  r({ id: "inbox.get", method: "GET", path: "/inbox/:id", scope: "PRIVATE", permission: "decisions:read", query: none, response: "InboxItemResponse", unverified: true }),
  r({ id: "inbox.viewed", method: "POST", path: "/inbox/:id/viewed", scope: "PRIVATE", permission: "decisions:watch", query: none, body: { required: [], optional: [] }, response: "InboxMarkResponse", unverified: true }),
  r({ id: "inbox.acknowledged", method: "POST", path: "/inbox/:id/acknowledged", scope: "PRIVATE", permission: "decisions:watch", query: none, body: { required: [], optional: [] }, response: "InboxMarkResponse", unverified: true }),
  r({ id: "inbox.approve", method: "POST", path: "/inbox/:id/approve", scope: "PRIVATE", permission: "decisions:approve", query: none, body: { required: ["fingerprint"], optional: ["reason"] }, response: "InboxActResponse", unverified: true }),
  r({ id: "inbox.reject", method: "POST", path: "/inbox/:id/reject", scope: "PRIVATE", permission: "decisions:approve", query: none, body: { required: ["fingerprint", "reason"], optional: [] }, response: "InboxActResponse", unverified: true }),
  r({ id: "inbox.redeemLink", method: "POST", path: "/inbox/links/redeem", scope: "PRIVATE", permission: "decisions:approve", query: none, body: { required: ["token", "action"], optional: ["reason"] }, response: "InboxActResponse", unverified: true }),
  r({ id: "decisions.execute", method: "POST", path: "/decisions/:id/execute", scope: "PRIVATE", permission: "orders:write", query: none, body: { required: ["idempotencyKey"], optional: ["limitPrice", "stopPrice"] }, response: "ExecuteResponse" }),
  r({ id: "decisions.executionPreview", method: "GET", path: "/decisions/:id/execution-preview", scope: "PRIVATE", permission: "orders:read", query: none, response: "ExecutionPreviewResponse" }),
  r({ id: "positions.exit", method: "POST", path: "/execution/positions/:id/exit", scope: "PRIVATE", permission: "orders:write", query: none, body: { required: ["idempotencyKey"], optional: ["quantity"] }, response: "ExitResponse" }),
  r({ id: "positions.stop", method: "POST", path: "/execution/positions/:id/stop", scope: "PRIVATE", permission: "orders:write", query: none, body: { required: ["stopLoss"], optional: [] }, response: "StopMoveResponse" }),
  r({ id: "orders.cancel", method: "POST", path: "/execution/orders/:id/cancel", scope: "PRIVATE", permission: "orders:write", query: none, body: { required: ["reason"], optional: [] }, response: "OrderCancelResponse" }),
  r({ id: "decisions.comparables", method: "GET", path: "/decisions/:id/comparables", scope: "PRIVATE", permission: "decisions:read", query: none, response: "ComparablesResponse", unverified: true }),
  r({ id: "alerts.readMarker", method: "GET", path: "/alerts/read-marker", scope: "PRIVATE", permission: "decisions:read", query: none, response: "AlertReadMarkerResponse" }),
  r({ id: "alerts.markRead", method: "POST", path: "/alerts/read-marker", scope: "PRIVATE", permission: "settings:write", query: none, body: { required: ["seenThrough"], optional: [] }, response: "AlertReadMarkerResponse" }),
  r({ id: "decisions.watch", method: "POST", path: "/decisions/:id/watch", scope: "PRIVATE", permission: "decisions:watch", query: none, body: { required: ["idempotencyKey"], optional: ["reason"] }, response: "WatchResponse" }),
  r({ id: "decisions.unwatch", method: "POST", path: "/decisions/:id/unwatch", scope: "PRIVATE", permission: "decisions:watch", query: none, body: { required: ["idempotencyKey"], optional: ["reason"] }, response: "WatchResponse" }),
  r({ id: "orders.list", method: "GET", path: "/execution/orders", scope: "PRIVATE", permission: "orders:read", query: q([], ["decisionId", "status", "limit", "cursor"]), response: "OrdersResponse" }),
  r({ id: "orders.fills", method: "GET", path: "/execution/orders/:id/fills", scope: "PRIVATE", permission: "orders:read", query: none, response: "FillsResponse" }),
  r({ id: "positions.list", method: "GET", path: "/execution/positions", scope: "PRIVATE", permission: "positions:read", query: q([], ["status", "limit", "cursor", "decisionId"]), response: "PositionsResponse" }),
  r({ id: "integrations.catalogue", method: "GET", path: "/integrations/catalogue", scope: "PRIVATE", permission: "integrations:read", query: none, response: "IntegrationCatalogueResponse", unverified: true }),
  r({ id: "integrations.list", method: "GET", path: "/integrations/instances", scope: "PRIVATE", permission: "integrations:read", query: none, response: "IntegrationInstancesResponse", unverified: true }),
  r({ id: "integrations.get", method: "GET", path: "/integrations/instances/:id", scope: "PRIVATE", permission: "integrations:read", query: none, response: "IntegrationInstanceResponse", unverified: true }),
  r({ id: "integrations.history", method: "GET", path: "/integrations/instances/:id/history", scope: "PRIVATE", permission: "integrations:read", query: none, response: "IntegrationHistoryResponse", unverified: true }),
  r({ id: "integrations.brokerAccount", method: "GET", path: "/integrations/instances/:id/broker-account", scope: "PRIVATE", permission: "integrations:read", query: none, response: "IntegrationBrokerAccountResponse", unverified: true }),
  r({ id: "integrations.create", method: "POST", path: "/integrations/instances", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["providerId", "name"], optional: ["config"] }, response: "IntegrationInstanceResponse", unverified: true }),
  r({ id: "integrations.configure", method: "POST", path: "/integrations/instances/:id/config", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["config"], optional: [] }, response: "IntegrationInstanceResponse", unverified: true }),
  r({ id: "integrations.credentials", method: "POST", path: "/integrations/instances/:id/credentials", scope: "PRIVATE", permission: "integrations:credentials", query: none, body: { required: ["secret", "idempotencyKey"], optional: [] }, response: "IntegrationCredentialResponse", unverified: true }),
  r({ id: "integrations.credentialsRevoke", method: "POST", path: "/integrations/instances/:id/credentials/revoke", scope: "PRIVATE", permission: "integrations:credentials", query: none, body: { required: [], optional: [] }, response: "IntegrationInstanceResponse", unverified: true }),
  r({ id: "integrations.test", method: "POST", path: "/integrations/instances/:id/test", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: [], optional: [] }, response: "IntegrationTestResponse", unverified: true }),
  r({ id: "integrations.enable", method: "POST", path: "/integrations/instances/:id/enable", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: [], optional: [] }, response: "IntegrationInstanceResponse", unverified: true }),
  r({ id: "integrations.disable", method: "POST", path: "/integrations/instances/:id/disable", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: [], optional: [] }, response: "IntegrationInstanceResponse", unverified: true }),
  r({ id: "integrations.disconnect", method: "POST", path: "/integrations/instances/:id/disconnect", scope: "PRIVATE", permission: "integrations:credentials", query: none, body: { required: [], optional: [] }, response: "IntegrationInstanceResponse", unverified: true }),
  r({ id: "integrations.reconnect", method: "POST", path: "/integrations/instances/:id/reconnect", scope: "PRIVATE", permission: "integrations:credentials", query: none, body: { required: [], optional: [] }, response: "IntegrationInstanceResponse", unverified: true }),
  // R4: provider readiness (documented capability + the user's own connection facts) and read-only market-data verification
  r({ id: "integrations.loginStart", method: "POST", path: "/integrations/instances/:id/login/start", scope: "PRIVATE", permission: "integrations:credentials", query: none, body: { required: [], optional: [] }, response: "IntegrationLoginStartResponse", unverified: true }),
  r({ id: "integrations.loginComplete", method: "POST", path: "/integrations/instances/:id/login/complete", scope: "PRIVATE", permission: "integrations:credentials", query: none, body: { required: ["code", "state"], optional: [] }, response: "IntegrationLoginCompleteResponse", unverified: true }),
  // R5: quantitative research (datasets, research strategies, backtest configurations and runs). Research only; a run is queued here and executed by the worker.
  r({ id: "quant.overview", method: "GET", path: "/quant/overview", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantOverviewResponse", unverified: true }),
  r({ id: "quant.datasets", method: "GET", path: "/quant/datasets", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantDatasetsResponse", unverified: true }),
  r({ id: "quant.dataset", method: "GET", path: "/quant/datasets/:id", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantDatasetResponse", unverified: true }),
  r({ id: "quant.datasetImport", method: "POST", path: "/quant/datasets", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["dataset"], optional: [] }, response: "QuantDatasetImportResponse", unverified: true }),
  r({ id: "quant.strategies", method: "GET", path: "/quant/strategies", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantStrategiesResponse", unverified: true }),
  r({ id: "quant.strategy", method: "GET", path: "/quant/strategies/:id", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantStrategyResponse", unverified: true }),
  r({ id: "quant.strategyCreate", method: "POST", path: "/quant/strategies", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["name", "category", "hypothesis"], optional: [] }, response: "QuantStrategyCreateResponse", unverified: true }),
  r({ id: "quant.strategyVersion", method: "POST", path: "/quant/strategies/:id/versions", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["definition"], optional: [] }, response: "QuantStrategyVersionResponse", unverified: true }),
  r({ id: "quant.strategyTransition", method: "POST", path: "/quant/strategies/:id/transition", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["to", "reason"], optional: [] }, response: "QuantStrategyTransitionResponse", unverified: true }),
  r({ id: "quant.configs", method: "GET", path: "/quant/configs", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantConfigsResponse", unverified: true }),
  r({ id: "quant.runs", method: "GET", path: "/quant/runs", scope: "PRIVATE", permission: "quant:read", query: q([], ["limit"]), response: "QuantRunsResponse", unverified: true }),
  r({ id: "quant.run", method: "GET", path: "/quant/runs/:id", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantRunResponse", unverified: true }),
  r({ id: "quant.runTrades", method: "GET", path: "/quant/runs/:id/trades", scope: "PRIVATE", permission: "quant:read", query: q([], ["after", "limit"]), response: "QuantRunTradesResponse", unverified: true }),
  r({ id: "quant.runChart", method: "GET", path: "/quant/runs/:id/chart", scope: "PRIVATE", permission: "quant:read", query: q([], ["tf"]), response: "QuantRunChartResponse" }),
  r({ id: "quant.runCreate", method: "POST", path: "/quant/runs", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["strategyVersionId", "datasetId", "name", "spec"], optional: [] }, response: "QuantRunCreateResponse", unverified: true }),
  r({ id: "quant.runCancel", method: "POST", path: "/quant/runs/:id/cancel", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: [], optional: [] }, response: "QuantRunCancelResponse", unverified: true }),
  // R5 (continued): signal histories and their replay, the data centre, opportunity validation status, learning
  r({ id: "quant.signalSets", method: "GET", path: "/quant/signal-sets", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantSignalSetsResponse", unverified: true }),
  r({ id: "quant.signalSet", method: "GET", path: "/quant/signal-sets/:id", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantSignalSetResponse", unverified: true }),
  r({ id: "quant.signals", method: "GET", path: "/quant/signal-sets/:id/signals", scope: "PRIVATE", permission: "quant:read", query: q([], ["after", "limit", "relation", "state"]), response: "QuantSignalsResponse", unverified: true }),
  r({ id: "quant.signalSetImport", method: "POST", path: "/quant/signal-sets", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["set"], optional: [] }, response: "QuantSignalSetImportResponse", unverified: true }),
  r({ id: "quant.signalReviews", method: "GET", path: "/quant/signal-sets/:id/reviews", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantSignalReviewsResponse", unverified: true }),
  r({ id: "quant.signalReview", method: "POST", path: "/quant/signal-sets/:id/reviews", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["sourceRef", "resolution", "reason"], optional: ["linkToRef"] }, response: "QuantSignalReviewResponse", unverified: true }),
  r({ id: "quant.signalReplay", method: "POST", path: "/quant/signal-sets/:id/replay", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["datasetId", "name", "spec"], optional: ["parameters"] }, response: "QuantSignalReplayResponse", unverified: true }),
  r({ id: "quant.runOutcomes", method: "GET", path: "/quant/runs/:id/outcomes", scope: "PRIVATE", permission: "quant:read", query: q([], ["limit", "outcome"]), response: "QuantRunOutcomesResponse", unverified: true }),
  r({ id: "quant.runSensitivity", method: "GET", path: "/quant/runs/:id/sensitivity", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantRunSensitivityResponse", unverified: true }),
  r({ id: "quant.dataCentre", method: "GET", path: "/quant/data-centre", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantDataCentreResponse", unverified: true }),
  r({ id: "quant.datasetCsvImport", method: "POST", path: "/quant/datasets/csv", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["file"], optional: [] }, response: "QuantDatasetImportResponse", unverified: true }),
  r({ id: "quant.datasetProviderImport", method: "POST", path: "/quant/datasets/provider", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["provider", "datasetKey", "version", "request"], optional: [] }, response: "QuantProviderImportResponse", unverified: true }),
  r({ id: "quant.instrumentsSave", method: "POST", path: "/quant/instruments", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["terms"], optional: [] }, response: "QuantReferenceSaveResponse", unverified: true }),
  r({ id: "quant.feesSave", method: "POST", path: "/quant/fees", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["fees"], optional: [] }, response: "QuantReferenceSaveResponse", unverified: true }),
  r({ id: "quant.optionsImport", method: "POST", path: "/quant/options", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["options"], optional: [] }, response: "QuantOptionsImportResponse", unverified: true }),
  r({ id: "quant.optionCoverage", method: "GET", path: "/quant/options/coverage", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantOptionCoverageResponse", unverified: true }),
  r({ id: "quant.opportunityLinks", method: "GET", path: "/quant/opportunity-links", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantOpportunityLinksResponse", unverified: true }),
  r({ id: "quant.learning", method: "GET", path: "/quant/learning", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantLearningResponse", unverified: true }),
  r({ id: "quant.strategyLearning", method: "GET", path: "/quant/learning/strategies/:id", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantStrategyLearningResponse", unverified: true }),
  r({ id: "quant.findingReview", method: "POST", path: "/quant/learning/findings/:id/review", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["decision", "reason"], optional: [] }, response: "QuantFindingReviewResponse", unverified: true }),
  r({ id: "quant.strategyRollback", method: "POST", path: "/quant/strategies/:id/rollback", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["toVersion", "reason"], optional: [] }, response: "QuantStrategyRollbackResponse", unverified: true }),
  // G-16: the causal regime of each instrument in the market feed's own snapshot (administrator intelligence; behind the feed licence gate)
  r({ id: "quant.marketRegime", method: "GET", path: "/quant/market-regime", scope: "PRIVATE", permission: "quant:read", query: none, response: "MarketRegimeResponse" }),
  r({ id: "quant.optionChain", method: "GET", path: "/quant/options-chain", scope: "PRIVATE", permission: "quant:read", query: q([], ["key"]), response: "QuantOptionChainResponse", unverified: true }),
  r({ id: "quant.optionsAnalytics", method: "GET", path: "/quant/options-analytics", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantOptionsAnalyticsResponse", unverified: true }),
  r({ id: "quant.termStructure", method: "GET", path: "/quant/options-term-structure", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantTermStructureResponse", unverified: true }),
  // D32: historical signal intelligence. A learned model from the administrator's own replayed signal histories; publishing it lets the research agents cite it (evidence only).
  r({ id: "quant.knowledge", method: "GET", path: "/quant/knowledge", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantKnowledgeResponse" }),
  r({ id: "quant.knowledgeModel", method: "GET", path: "/quant/knowledge/:id", scope: "PRIVATE", permission: "quant:read", query: none, response: "QuantKnowledgeModelResponse" }),
  r({ id: "quant.knowledgeBuild", method: "POST", path: "/quant/knowledge", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["name", "setIds"], optional: [] }, response: "QuantKnowledgeBuildResponse" }),
  r({ id: "quant.knowledgePublish", method: "POST", path: "/quant/knowledge/:id/publish", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["reason"], optional: [] }, response: "QuantKnowledgePublicationResponse" }),
  r({ id: "quant.knowledgeWithdraw", method: "POST", path: "/quant/knowledge/:id/withdraw", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["reason"], optional: [] }, response: "QuantKnowledgePublicationResponse" }),
  // T4 (5 Dec 2026, kite-session-v1): the one-click Kite sign-in target (the caller own Kite connection, its state, the 06:00 IST cutoff and the login-start path)
  r({ id: "integrations.kiteSignIn", method: "GET", path: "/integrations/kite/sign-in", scope: "PRIVATE", permission: "integrations:read", query: none, response: "KiteSignInTarget", unverified: true }),
  r({ id: "integrations.readiness", method: "GET", path: "/integrations/readiness", scope: "PRIVATE", permission: "integrations:read", query: none, response: "IntegrationReadinessResponse", unverified: true }),
  r({ id: "integrations.marketDataChecks", method: "GET", path: "/integrations/market-data/checks", scope: "PRIVATE", permission: "integrations:read", query: none, response: "MarketDataChecksResponse", unverified: true }),
  // 0116 (7 Dec 2026): which read-only market-data source feeds TWINS (KITE default, UPSTOX via the Analytics Token, or DHAN via the Data API); the feed owner alone may change it
  r({ id: "integrations.marketDataSource", method: "GET", path: "/integrations/market-data-source", scope: "PRIVATE", permission: "integrations:read", query: none, response: "MarketDataSourceResponse", unverified: true }),
  r({ id: "opportunities.contractChoices", method: "GET", path: "/opportunities/candidates/:id/contracts", scope: "PRIVATE", permission: "quant:read", query: none, response: "ContractChoicesResponse" }),
  r({ id: "opportunities.chooseContract", method: "POST", path: "/opportunities/candidates/:id/contract", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: ["expiry", "strike", "optionType", "entry", "stopLoss", "targets"], optional: [] }, response: "ContractChosenResponse" }),
  r({ id: "opportunities.scanNow", method: "POST", path: "/opportunities/scans", scope: "PRIVATE", permission: "quant:write", query: none, body: { required: [], optional: [] }, response: "ScanRequestResponse", unverified: true }),
  r({ id: "integrations.marketFeedRefresh", method: "POST", path: "/integrations/market-feed/refresh", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["instanceId"], optional: [] }, response: "OwnerFeedRefreshResponse", unverified: true }),
  r({ id: "integrations.optionDataRefresh", method: "POST", path: "/integrations/option-data/refresh", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["instanceId"], optional: [] }, response: "OwnerOptionFeedRefreshResponse", unverified: true }),
  r({ id: "integrations.marketDataSourceSet", method: "POST", path: "/integrations/market-data-source", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["source"], optional: [] }, response: "MarketDataSourceResponse", unverified: true }),
  r({ id: "integrations.marketDataCheck", method: "POST", path: "/integrations/market-data/checks", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["instrument", "instanceIds"], optional: [] }, response: "MarketDataCheckResponse", unverified: true }),
  r({ id: "news.sources", method: "GET", path: "/news/sources", scope: "PRIVATE", permission: "integrations:read", query: none, response: "NewsSourcesResponse", unverified: true }),
  r({ id: "news.runs", method: "GET", path: "/news/connections/:id/runs", scope: "PRIVATE", permission: "integrations:read", query: none, response: "NewsRunsResponse", unverified: true }),
  r({ id: "news.errors", method: "GET", path: "/news/connections/:id/errors", scope: "PRIVATE", permission: "integrations:read", query: none, response: "NewsErrorsResponse", unverified: true }),
  r({ id: "news.approvals", method: "GET", path: "/news/connections/:id/approvals", scope: "PRIVATE", permission: "integrations:read", query: none, response: "NewsApprovalsResponse", unverified: true }),
  // 26 Nov 2026: Apify Actor discovery (GET only; nothing runs)
  r({ id: "news.actorStore", method: "GET", path: "/news/connections/:id/actor-store", scope: "PRIVATE", permission: "integrations:configure", query: q(["q"]), response: "NewsActorStoreResponse", unverified: true }),
  r({ id: "news.actorStoreDetail", method: "GET", path: "/news/connections/:id/actor-store/detail", scope: "PRIVATE", permission: "integrations:configure", query: q(["actor"]), response: "NewsActorDetailResponse", unverified: true }),
  r({ id: "news.approvalEvidence", method: "GET", path: "/news/connections/:id/approvals/:approvalId/evidence", scope: "PRIVATE", permission: "integrations:read", query: none, response: "NewsApprovalEvidenceResponse", unverified: true }),
  r({ id: "news.collect", method: "POST", path: "/news/connections/:id/collect", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["idempotencyKey"], optional: ["apifyActor"] }, response: "NewsRunResponse", unverified: true }),
  r({ id: "news.refresh", method: "POST", path: "/news/connections/:id/runs/:runId/refresh", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: [], optional: [] }, response: "NewsRunResponse", unverified: true }),
  r({ id: "news.licenceRequest", method: "POST", path: "/news/connections/:id/licence-request", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: [], optional: ["termsUrl"] }, response: "NewsApprovalResponse", unverified: true }),
  r({ id: "news.actorRequest", method: "POST", path: "/news/connections/:id/actor-request", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["apifyActor", "input", "outputMap", "maxItems", "maxCostUsd", "timeoutSecs"], optional: [] }, response: "NewsApprovalResponse", unverified: true }),
  r({ id: "news.approvalRevoke", method: "POST", path: "/news/connections/:id/approvals/:approvalId/revoke", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: [], optional: ["reason"] }, response: "NewsApprovalResponse", unverified: true }),
  r({ id: "telegram.status", method: "GET", path: "/telegram-connections/:id/status", scope: "PRIVATE", permission: "integrations:read", query: q([], ["live"]), response: "TelegramStatusResponse", unverified: true }),
  // Web Intelligence (Crawlee, 20 Nov 2026): administrators only (D25). The connection itself goes through /integrations/*, its website-terms approval through the news approval routes.
  r({ id: "web.sources", method: "GET", path: "/web/sources", scope: "PRIVATE", permission: "integrations:read", query: none, response: "WebSourcesResponse", unverified: true }),
  r({ id: "web.source", method: "GET", path: "/web/sources/:id", scope: "PRIVATE", permission: "integrations:read", query: none, response: "WebSourceDetailResponse", unverified: true }),
  r({ id: "web.versions", method: "GET", path: "/web/sources/:id/versions", scope: "PRIVATE", permission: "integrations:read", query: none, response: "WebVersionsResponse", unverified: true }),
  r({ id: "web.jobs", method: "GET", path: "/web/sources/:id/jobs", scope: "PRIVATE", permission: "integrations:read", query: none, response: "WebJobsResponse", unverified: true }),
  r({ id: "web.job", method: "GET", path: "/web/jobs/:id", scope: "PRIVATE", permission: "integrations:read", query: none, response: "WebJobDetailResponse", unverified: true }),
  r({ id: "web.queue", method: "GET", path: "/web/queue", scope: "PRIVATE", permission: "integrations:read", query: none, response: "WebQueueResponse", unverified: true }),
  r({ id: "web.preview", method: "POST", path: "/web/sources/:id/preview", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: [], optional: ["rules", "versionId"] }, response: "WebPreviewResponse", unverified: true }),
  r({ id: "web.propose", method: "POST", path: "/web/sources/:id/versions", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["rules"], optional: ["note", "basedOnVersion"] }, response: "WebProposeResponse", unverified: true }),
  r({ id: "web.decide", method: "POST", path: "/web/sources/:id/versions/:versionId/decide", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["decision"], optional: ["note"] }, response: "WebVersionResponse", unverified: true }),
  r({ id: "web.crawl", method: "POST", path: "/web/sources/:id/crawl", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["idempotencyKey"], optional: [] }, response: "WebJobResponse", unverified: true }),
  r({ id: "web.resume", method: "POST", path: "/web/sources/:id/resume", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["note"], optional: [] }, response: "WebResumeResponse", unverified: true }),
  r({ id: "web.retry", method: "POST", path: "/web/jobs/:id/retry", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: [], optional: [] }, response: "WebJobResponse", unverified: true }),
  r({ id: "web.cancel", method: "POST", path: "/web/jobs/:id/cancel", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: [], optional: [] }, response: "WebJobResponse", unverified: true }),
  // ADR-030: Telegram signal and news channels (administrators; the capture client carries the requests out) and the shared source monitoring
  r({ id: "telegram.channels", method: "GET", path: "/integrations/telegram/channels", scope: "PRIVATE", permission: "integrations:read", query: none, response: "TelegramChannelsResponse", unverified: true }),
  r({ id: "telegram.channel", method: "GET", path: "/integrations/telegram/channels/:id", scope: "PRIVATE", permission: "integrations:read", query: none, response: "TelegramChannelDetailResponse", unverified: true }),
  r({ id: "integrations.monitoring", method: "GET", path: "/integrations/monitoring", scope: "PRIVATE", permission: "integrations:read", query: none, response: "SourceMonitoringResponse", unverified: true }),
  r({ id: "telegram.add", method: "POST", path: "/integrations/telegram/channels", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["channel", "purpose"], optional: ["note"] }, response: "TelegramChannelResponse", unverified: true }),
  r({ id: "telegram.verify", method: "POST", path: "/integrations/telegram/channels/:id/verify", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: [], optional: [] }, response: "TelegramChannelResponse", unverified: true }),
  r({ id: "telegram.state", method: "POST", path: "/integrations/telegram/channels/:id/state", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["action"], optional: ["note"] }, response: "TelegramStateResponse", unverified: true }),
  r({ id: "telegram.backfill", method: "POST", path: "/integrations/telegram/channels/:id/backfill", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["maxMessages", "maxDays"], optional: [] }, response: "TelegramChannelResponse", unverified: true }),
  r({ id: "web.replay", method: "POST", path: "/web/jobs/:id/replay", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["idempotencyKey"], optional: [] }, response: "WebJobResponse", unverified: true }),
  r({ id: "telegram.register", method: "POST", path: "/telegram-connections/:id/webhook/register", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: [], optional: [] }, response: "TelegramStatusResponse", unverified: true }),
  r({ id: "telegram.remove", method: "POST", path: "/telegram-connections/:id/webhook/remove", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: [], optional: [] }, response: "TelegramStatusResponse", unverified: true }),
  r({ id: "fred.search", method: "GET", path: "/fred-connections/:id/search", scope: "PRIVATE", permission: "integrations:read", query: q(["q"], ["limit"]), response: "FredSearchResponse", unverified: true }),
  r({ id: "fred.series", method: "GET", path: "/fred-connections/:id/series", scope: "PRIVATE", permission: "integrations:read", query: q(["series"], []), response: "FredSeriesResponse", unverified: true }),
  r({ id: "fred.observations", method: "GET", path: "/fred-connections/:id/observations", scope: "PRIVATE", permission: "integrations:read", query: q(["series"], ["limit"]), response: "FredObservationsResponse", unverified: true }),
  r({ id: "fred.runs", method: "GET", path: "/fred-connections/:id/runs", scope: "PRIVATE", permission: "integrations:read", query: none, response: "NewsRunsResponse", unverified: true }),
  r({ id: "fred.errors", method: "GET", path: "/fred-connections/:id/errors", scope: "PRIVATE", permission: "integrations:read", query: none, response: "NewsErrorsResponse", unverified: true }),
  r({ id: "fred.collect", method: "POST", path: "/fred-connections/:id/collect", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["idempotencyKey"], optional: [] }, response: "NewsRunResponse", unverified: true }),
  r({ id: "ai.models", method: "GET", path: "/ai/models", scope: "PRIVATE", permission: "integrations:read", query: none, response: "AiModelsResponse", unverified: true }),
  r({ id: "ai.routes", method: "GET", path: "/ai/routes", scope: "PRIVATE", permission: "integrations:read", query: none, response: "AiRoutesResponse", unverified: true }),
  r({ id: "ai.usage", method: "GET", path: "/ai/usage", scope: "PRIVATE", permission: "integrations:read", query: none, response: "AiUsageResponse", unverified: true }),
  r({ id: "ai.runs", method: "GET", path: "/ai/runs", scope: "PRIVATE", permission: "integrations:read", query: none, response: "AiRunsResponse", unverified: true }),
  r({ id: "ai.catalogueRefresh", method: "POST", path: "/ai/connections/:id/catalogue/refresh", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: [], optional: [] }, response: "AiCatalogueRefreshResponse", unverified: true }),
  r({ id: "ai.run", method: "POST", path: "/ai/run", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["task", "idempotencyKey", "input"], optional: ["evidence", "model"] }, response: "AiRunResponse", unverified: true }),
  r({ id: "experts.list", method: "GET", path: "/experts", scope: "PRIVATE", permission: "integrations:read", query: none, response: "ExpertsResponse", unverified: true }),
  r({ id: "experts.context", method: "GET", path: "/experts/context", scope: "PRIVATE", permission: "integrations:read", query: q(["agent"], ["connection"]), response: "ExpertContextResponse", unverified: true }),
  r({ id: "experts.diagnoses", method: "GET", path: "/experts/diagnoses", scope: "PRIVATE", permission: "integrations:read", query: none, response: "ExpertDiagnosesResponse", unverified: true }),
  r({ id: "experts.diagnose", method: "POST", path: "/experts/diagnose", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["agentId", "question", "idempotencyKey"], optional: ["connectionId"] }, response: "ExpertDiagnoseResponse", unverified: true }),
  r({ id: "marketplace.modules", method: "GET", path: "/marketplace/modules", scope: "PRIVATE", permission: "integrations:read", query: none, response: "MarketplaceCatalogueResponse", unverified: true }),
  r({ id: "marketplace.installation", method: "GET", path: "/marketplace/installations/:id", scope: "PRIVATE", permission: "integrations:read", query: none, response: "MarketplaceInstallationDetail", unverified: true }),
  r({ id: "marketplace.job", method: "GET", path: "/marketplace/jobs/:id", scope: "PRIVATE", permission: "integrations:read", query: none, response: "MarketplaceJobResponse", unverified: true }),
  r({ id: "marketplace.install", method: "POST", path: "/marketplace/installations", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["moduleId", "version", "idempotencyKey"], optional: [] }, response: "MarketplaceInstallResponse", unverified: true }),
  r({ id: "marketplace.state", method: "POST", path: "/marketplace/installations/:id/state", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["enabled"], optional: [] }, response: "MarketplaceStateResponse", unverified: true }),
  r({ id: "marketplace.jobs", method: "POST", path: "/marketplace/installations/:id/jobs", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: ["kind", "idempotencyKey"], optional: ["version", "operation", "input"] }, response: "MarketplaceJobResponse", unverified: true }),
  r({ id: "marketplace.cancel", method: "POST", path: "/marketplace/jobs/:id/cancel", scope: "PRIVATE", permission: "integrations:configure", query: none, body: { required: [], optional: [] }, response: "MarketplaceJobResponse", unverified: true }),
  r({ id: "positions.events", method: "GET", path: "/execution/positions/:id/events", scope: "PRIVATE", permission: "positions:read", query: none, response: "PositionEventsResponse" }),
];

/** The 11 analytics endpoints (all `analytics:read`, owner-scoped). Seeded from ANALYTICS_ENDPOINTS; every route accepts `accountId` in the query allow-list but ignores it (userApi.ts:168). */
const analytics = (id: string, path: string, optional: readonly string[], response: string): RouteEntry => r({ id: `analytics.${id}`, method: "GET", path, scope: "PRIVATE", permission: "analytics:read", query: q([], optional), response });
export const ANALYTICS_ROUTES: readonly RouteEntry[] = [
  analytics("overview", "/analytics/overview", ["accountId", "dataset"], "AnalyticsResponse"),
  analytics("strategies", "/analytics/strategies", ["accountId", "dimension"], "AnalyticsResponse"),
  analytics("channels", "/analytics/channels", ["accountId"], "AnalyticsResponse"),
  analytics("independent", "/analytics/independent", ["accountId"], "AnalyticsResponse"),
  analytics("agents", "/analytics/agents", ["accountId"], "AnalyticsResponse"),
  analytics("decisions", "/analytics/decisions", ["accountId"], "AnalyticsResponse"),
  analytics("outcomes", "/analytics/outcomes", ["finality", "limit", "cursor"], "AnalyticsResponse<OutcomeRowView[]>"),
  analytics("insights", "/analytics/insights", ["kind", "limit"], "AnalyticsResponse<InsightRowView[]>"),
  analytics("drift", "/analytics/drift", ["accountId"], "AnalyticsResponse"),
  analytics("data-quality", "/analytics/data-quality", ["accountId"], "AnalyticsResponse"),
  analytics("calibration", "/analytics/calibration", ["accountId"], "AnalyticsResponse"),
];

/** Shared-intelligence routes (session-authenticated, no owner). Response bodies are NOT typed: docs/api/openapi-session.json describes them and no wire type is asserted here. */
const shared = (id: string, path: string, permission: Permission, optional: readonly string[] = []): RouteEntry => r({ id, method: "GET", path, scope: "SHARED", permission, query: q([], optional), response: "unverified", unverified: true });
export const SHARED_ROUTES: readonly RouteEntry[] = [
  shared("dataProviders.status", "/data-providers", "market:read"),
  shared("intelligence.channels", "/intelligence/channels", "channels:read", ["limit"]),
  shared("intelligence.channel", "/intelligence/channels/:id", "channels:read"),
  shared("intelligence.claims", "/intelligence/claims", "signals:read", ["channelId", "kind", "limit"]),
  shared("intelligence.claim", "/intelligence/claims/:id", "signals:read"),
  shared("intelligence.candidates", "/intelligence/candidates", "opportunities:read", ["state", "limit"]),
  shared("intelligence.pipeline", "/intelligence/pipeline", "opportunities:read"),
  shared("intelligence.historicalMatches", "/intelligence/claims/:id/historical-matches", "signals:read"),
  shared("intelligence.channelPerformance", "/intelligence/channels/:id/performance", "strategies:read"),
  shared("intelligence.playbooks", "/intelligence/playbooks", "strategies:read", ["channelId", "limit", "offset"]),
  shared("intelligence.playbook", "/intelligence/playbooks/:id", "strategies:read"),
  shared("research.package", "/research/candidates/:id/package", "research:read"),
  shared("research.packageById", "/research/packages/:id", "research:read"),
  shared("research.agents", "/research/agents", "research:read"),
  shared("opportunities.candidates", "/opportunities/candidates", "opportunities:read", ["source", "state", "limit", "offset"]),
  shared("opportunities.candidate", "/opportunities/candidates/:id", "opportunities:read"),
  shared("opportunities.scans", "/opportunities/scans", "opportunities:read", ["limit", "offset"]),
  shared("intelligence.archiveChannels", "/intelligence/archive/channels", "strategies:read", ["limit", "offset"]),
];

export const SESSION_ROUTE_CATALOGUE: readonly RouteEntry[] = [...AUTH_ROUTES, ...ADMIN_ROUTES, ...PRIVATE_ROUTES, ...ANALYTICS_ROUTES, ...SHARED_ROUTES];

/**
 * D25 (19 November 2026): the owner-scoped PRIVATE routes fall into three groups.
 *   administrator intelligence  Quant Lab (quant:*), discovery by hand (scan now, contract choice), AI providers, news sources, experts, marketplace and the signal-source panels: an ADMINISTRATOR's own rows.
 *   integration control plane   /integrations/*: both roles, each on their own connections; a TRADER may connect only their own broker (the server refuses any other provider).
 *   trading                     everything else (capital, risk policy, decisions, orders, positions, settings): a TRADER's own rows; an administrator gets 404.
 */
export const ADMIN_INTELLIGENCE_PREFIXES: readonly string[] = ["/ai/", "/news/", "/web/", "/experts", "/marketplace/", "/telegram-connections/", "/fred-connections/", "/integrations/telegram/", "/integrations/monitoring"]; // ADR-030: Telegram channels and source monitoring are the administrator's
export const isAdministratorIntelligenceRoute = (e: RouteEntry): boolean => e.permission === "quant:read" || e.permission === "quant:write" || ADMIN_INTELLIGENCE_PREFIXES.some((p) => e.path.startsWith(p));
/**
 * D33: shared intelligence is the administrator's (D25) and reaches a trader only through distribution (D27). A TRADER may read a SHARED route only when it is candidate-scoped AND that candidate
 * was distributed to them (or one of their own decisions names it); every other shared read answers a trader 404. Enforced on the server (sharedGet); the screens only follow it.
 */
export const CANDIDATE_SCOPED_SHARED_PATHS: readonly string[] = ["/opportunities/candidates/:id", "/research/candidates/:id/package", "/research/packages/:id"]; // same list as @twins/types (parity-tested)
export const isTraderReadableShared = (e: Pick<RouteEntry, "path" | "scope">): boolean => e.scope === "SHARED" && CANDIDATE_SCOPED_SHARED_PATHS.includes(e.path);
export const isIntegrationControlRoute = (e: RouteEntry): boolean => e.path.startsWith("/integrations/") && !isAdministratorIntelligenceRoute(e);
export const TRADING_PRIVATE_ROUTES: readonly RouteEntry[] = PRIVATE_ROUTES.filter((e) => !isAdministratorIntelligenceRoute(e) && !isIntegrationControlRoute(e));
export const ADMIN_INTELLIGENCE_ROUTES: readonly RouteEntry[] = PRIVATE_ROUTES.filter(isAdministratorIntelligenceRoute);
export const INTEGRATION_CONTROL_ROUTES: readonly RouteEntry[] = PRIVATE_ROUTES.filter(isIntegrationControlRoute);
/** Routes a browser-facing client may call. */
export const BROWSER_ROUTES: readonly RouteEntry[] = SESSION_ROUTE_CATALOGUE.filter((e) => e.browser);

/**
 * Platform (shared service key) routes that MUST NEVER be reachable from a TRADER browser and are deliberately absent from the catalogue.
 * Verified in the backend: they are registered with the shared key, not a session (apps/api/src/index.ts, intelligenceApi.ts `registerIntelligenceRoutes`).
 * The list is documentation plus a test fixture; it is not exhaustive of every legacy path.
 */
export const EXCLUDED_PLATFORM_ROUTES: readonly string[] = ["/health", "/health/ready", "/health/status", "/system/config", "/agents/status", "/intake/status", "/intelligence/source", "/intelligence/estimate", "/risk/decisions/:id/intelligence", "/admin/paper/switch", "/metrics"]; // /metrics (R3): Prometheus text, shared service key only
export const EXCLUDED_PLATFORM_PREFIXES: readonly string[] = ["/paper/", "/notifications", "/market/", "/news/telegram", "/telegram/"];
