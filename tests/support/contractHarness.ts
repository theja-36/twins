/**
 * Harness for the api-contracts parity tests: the REAL auth and user routes on a Fastify instance with an in-memory auth store and a fake data layer.
 * The fake layer is keyed by user id exactly like the SQL stores, returns synthetic data only, and records nothing outside memory.
 */
import Fastify from "fastify";
import { AuthService, memoryAuthStore } from "@twins/auth";
import { ApprovalError } from "@twins/decision";
import { registerAuthRoutes } from "../../apps/api/src/authApi";
import { registerUserRoutes } from "../../apps/api/src/userApi";
import { registerTradingModeRoutes } from "../../apps/api/src/tradingModeApi";
import { registerBrokerRoutes } from "../../apps/api/src/brokerApi";
import { registerIntegrationRoutes } from "../../apps/api/src/integrationsApi";
import { registerNewsSourceRoutes } from "../../apps/api/src/newsSourcesApi";
import { registerWebIntelRoutes } from "../../apps/api/src/webIntelApi";
import { registerTelegramChannelRoutes } from "../../apps/api/src/telegramChannelsApi";
import { registerProviderPanelRoutes } from "../../apps/api/src/providerPanelsApi";
import { registerAiRoutes } from "../../apps/api/src/aiApi";
import { registerExpertRoutes } from "../../apps/api/src/expertsApi";
import { registerMarketplaceRoutes } from "../../apps/api/src/marketplaceApi";
import { registerQuantRoutes } from "../../apps/api/src/quantApi";
import { registerMarketRegimeRoute } from "../../apps/api/src/marketRegime";
import { registerScanNowRoutes } from "../../apps/api/src/scanNowApi";
import { registerContractChoiceRoutes } from "../../apps/api/src/contractChoiceApi";
import { registerTraderRoutes } from "../../apps/api/src/traderApi";
import { EnvelopeCipher } from "../../apps/api/src/integrations/secretCipher";
import type { UserOps } from "../../apps/api/src/userOps";
import { traderSession } from "./traderSession";

export const PW = "correct horse battery staple";
export const NOW = new Date("2031-01-06T05:00:00Z");
export const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const ACCOUNT = ID(900), DECISION = ID(1);

const decisionRow = (userId: string) => ({ id: DECISION, userId, accountId: ACCOUNT, candidateId: ID(500), outcome: "QUALIFIED", workflowState: "PENDING", confidenceAssessmentId: null, riskAssessmentId: null, simulationId: null, explanation: { summary: "synthetic" }, stopLossValidation: { status: "VALID" }, permittedSize: { lots: 28, quantity: 700, maxLossAtStop: "10010.00", riskPerLot: "357.50", grossExposure: "428715.00", sizeMultiplier: 1, binding: "risk_percent" }, evidenceRefs: [], versions: { riskPolicy: 3 }, validFrom: NOW, validUntil: new Date(NOW.getTime() + 3_600_000), supersedesId: null, createdAt: NOW, invalidated: null });
const snapshot = (stale: boolean) => ({ id: "snap-1", asOf: NOW.toISOString(), createdAt: NOW.toISOString(), verifiedAt: NOW.toISOString(), evidenceHash: "e".repeat(64), inputHash: "a".repeat(64), configHash: "c".repeat(64), algorithmVersions: { snapshot: "analytics-snapshot-v1" }, createdBy: "API", freshness: stale ? "STALE" : "CURRENT", staleReason: stale ? "the current evidence could not be analysed" : null, complete: true, maxAgeSeconds: 3600 });

export interface Behaviour { approveError?: { code: "NOT_FOUND" | "NOT_PENDING" | "NOT_QUALIFIED" | "EXPIRED" | "REVALIDATION_FAILED" | "ALREADY_ACTIONED" | "NOT_PERMITTED"; failedChecks?: string[] }; stale?: boolean; records?: number; partial?: number }

export function fakeOps(userIdOf: () => string[], b: Behaviour = {}): UserOps {
  const approve = async (): Promise<unknown> => {
    if (b.approveError) throw new ApprovalError(b.approveError.code, "synthetic", b.approveError.failedChecks ? ({ checks: b.approveError.failedChecks.map((name) => ({ name, ok: false })) } as never) : undefined);
    return { status: "APPROVED" };
  };
  const ops = {
    async accounts() { return [{ id: ACCOUNT, name: "paper account", tradingMode: "paper", baseCurrency: "INR", isActive: true }]; },
    async listDecisions(u: string) { userIdOf().push(u); return [decisionRow(u)]; },
    async decisionsPage(u: string) { userIdOf().push(u); return { rows: [decisionRow(u)], next: null }; },
    async getDecision(u: string) { return decisionRow(u); },
    // v8 P&L calendar: the trader's own daily totals (no closed outcome in the fake: no day, an empty summary)
    async dailyPnl(u: string) { userIdOf().push(u); return { days: [], summary: { netPnl: null, profitDays: 0, lossDays: 0, flatDays: 0, best: null, worst: null } }; },
    async decisionEvents() { return [{ fromState: null, toState: "PENDING", actor: "system", reason: null, at: NOW }]; },
    async approvalOf() { return null; }, approve, reject: approve,
    async cancel() { return "CANCELLED"; },
    async exitPosition() { return { ok: true, value: { positionId: ID(7), orderId: ID(9), status: "FILLED", quantity: "100", filledQuantity: "100", duplicate: false, positionStatus: "CLOSED", remainingQuantity: "0", price: { value: "100", source: "FIXTURE" } } } as never; },
    async moveStop() { return { ok: true, value: { positionId: ID(7), stopLoss: "99", previousStopLoss: "98", changed: true } } as never; },
    async cancelEntryOrder() { return { ok: true, value: { orderId: ID(9), status: "CANCELLED", filledQuantity: "0", changed: true, positionKept: false } } as never; },
    async execute(_u: string, _o: { decisionId: string }) { return { status: "FILLED", requestId: ID(8), orderId: ID(9), duplicate: false, filledQuantity: "100" } as never; },
    async executionPreview(_u: string, id: string) { return { decisionId: id, mode: "PAPER", simulated: true, approved: true, invalidated: false, expired: false, executionEnabled: true, instrument: "ACME", exchange: "NSE", side: "BUY", quantity: "100", lots: 4, orderType: "MARKET", maxLossAtStop: "1000.00", slippageBps: 5, maxPriceAgeSeconds: 60, fillFraction: 1, priceSource: { name: "memory-fixture", dataSource: "FIXTURE" }, requestState: null } as never; },
    async watch() { return { status: "RECORDED", watching: true }; }, async watched() { return false; }, async alertReadMarker() { return null; }, async markAlertsRead(_u: string, seenThrough: Date) { return { status: "RECORDED" as const, seenThrough }; },
    // approval inbox (0086): an empty inbox; marking an unknown item is NOT_FOUND-free here (UPDATED), an action names no stored item (NOT_FOUND). The real rules: tests/integration/decision/traderInbox.test.ts
    async inbox() { return []; }, async inboxItem(_u: string, id: string) { return { id, kind: "APPROVAL_REQUEST" as const, decisionId: DECISION, title: "BUY NIFTY (PAPER)", card: {}, fingerprint: "a".repeat(64), engineVersion: "trader-notify-v1", status: "DELIVERED" as const, outcome: null, expiresAt: "2031-01-01T00:00:00.000Z", createdAt: "2030-12-31T00:00:00.000Z", viewedAt: null, acknowledgedAt: null, closedAt: null, deliveries: [] }; }, async inboxMark() { return "UPDATED" as const; },
    async inboxAct(_u: string, o: { id: string; action: "APPROVE" | "REJECT" }) { return { ok: true as const, status: o.action === "APPROVE" ? "APPROVED" as const : "REJECTED" as const, notificationId: o.id, decisionId: DECISION }; }, async redeemLink(_u: string, o: { action: "APPROVE" | "REJECT" }) { return { ok: true as const, status: o.action === "APPROVE" ? "APPROVED" as const : "REJECTED" as const, notificationId: DECISION, decisionId: DECISION }; },
    async comparables() { return { state: "NOT_AVAILABLE" }; },
    async capital() { return { effective: { id: ID(2), accountId: ACCOUNT, version: 1, totalCapital: "1000000.00", availableCapital: "900000.00", maxPositionNotionalPct: null, currency: "INR", effectiveFrom: NOW, createdBy: "t" }, versions: [] }; },
    async riskPolicy() { return null; }, async controls() { return []; },
    riskCeilings() { return { maxRiskPct: 1, maxRiskAmount: null, maxExposurePct: 100, maxGroupRiskPct: 3 }; },
    async setCapital() { return { ok: true as const, version: 2 }; }, async openPaperAccount() { return { accountId: ACCOUNT, created: false }; }, async setRiskPolicy() { return { ok: true as const, version: 1 }; },
    async orders() { return { rows: [], next: null }; }, async fills() { return []; }, async positions() { return { rows: [], next: null }; }, async positionEvents() { return []; },
    async portfolio() { return { accountId: ACCOUNT, openPositions: 3, allocatedNotional: "1100920.00", realizedPnl: "3810.00", totalCapital: "1000000.00", availableCapital: "900000.00", unallocatedCapital: "0.00", capitalProfileVersion: 1 }; },
    async analytics() {
      const n = b.records ?? 1;
      return { report: { generatedAt: NOW.toISOString(), modes: { PAPER: { overview: { x: 1 }, validatedOnly: {}, fixtureOnly: {}, strategy: { byConfidenceBand: [], bySignalPattern: { status: "NOT_AVAILABLE" } }, telegram: {}, independent: {}, agents: {}, decisionQuality: {} } }, drift: {}, dataQuality: { partial: b.partial ?? 0, records: n }, calibration: {} } as never, snapshot: snapshot(b.stale === true) as never };
    },
    async outcomes() { return []; }, async insights() { return []; }, async counterfactuals() { return []; }, async probabilityEvent() { return null; }, async twinsPlan() { return null; }, async strength() { return null; }, async autoExecution() { return { current: null, usedToday: 0 }; }, async telegramLink() { return { link: null, bot: { enabled: true, username: "twins_test_bot" } }; }, async telegramLinkCode() { return { code: "TW-ABCDEFGH", expiresAt: "2031-01-06T05:10:00.000Z" }; }, async telegramUnlink() { return false; }, telegramBot() { return { enabled: true, username: "twins_test_bot" }; }, async setAutoExecution(_u: unknown, o: { enabled: boolean; minStrength: number; maxTradesPerDay: number; expectedLatest: number }) { return { id: ID(420), userId: ID(421), version: o.expectedLatest + 1, enabled: o.enabled, minStrength: o.minStrength, maxTradesPerDay: o.maxTradesPerDay, mode: "PAPER" as const, createdAt: new Date("2026-01-01T00:00:00Z") }; }, async eventHistory() { return { calendar: { missing: "NO_EVENT_CALENDAR" }, prices: null }; },
  };
  return ops as unknown as UserOps;
}

export async function build(b: Behaviour = {}) {
  const store = memoryAuthStore(), seen: string[] = [];
  const auth = new AuthService({ store, audit: async () => undefined, config: { scrypt: { N: 2 ** 10, r: 8, p: 1 }, sessionIdleSeconds: 3600 } });
  const app = Fastify(); registerAuthRoutes(app, { auth }); registerUserRoutes(app, { auth, ops: fakeOps(() => seen, b), now: () => NOW });
  // 0107: the trader's Paper / Live mode selection (fixed shapes; LIVE is always refused; the real rules are proven in tests/integration/trading/tradingModeSelection.test.ts)
  registerTradingModeRoutes(app, { auth, env: { TRADING_MODE: "paper" }, store: { selection: async (u: string) => { seen.push(u); return null; }, ownerAuthorisation: async () => null, accounts: async (u: string) => { seen.push(u); return []; }, autoExecution: async () => null,
    selectPaper: async (_u: string, o: { expectedLatest: number }) => ({ version: o.expectedLatest + 1, createdAt: NOW.toISOString() }), recordRefusedLive: async () => undefined } });
  // 5 Dec 2026: per-trader brokers and live trading (fixed shapes; the real rules are proven in tests/integration/trading/brokerLive.test.ts). Every call records the user it served.
  const liveFake = new Proxy({}, { get: (_t, name: string) => async (u: string) => { seen.push(u); return name === "limits" ? null : name === "positions" ? [] : name === "orders" ? { orders: [], tickets: [] } : name === "status" ? { connections: [] }
    : name === "preview" ? { ok: false, ticket: { id: ID(90), termsSha256: "a".repeat(64), expiresAt: NOW.toISOString(), terms: {} }, preview: { checks: [], quote: null, funds: null, requiredMargin: null, notional: null, adapterName: "kite" }, limits: [] }
    : name === "confirm" ? { status: "REFUSED", reasons: ["test"] } : {}; } });
  registerBrokerRoutes(app, { auth, live: liveFake as never });
  const inst = { id: "00000000-0000-4000-8000-000000000071", providerId: "mock-test", providerName: "Test provider", name: "t", scope: "USER", hubSupport: "FULL", testOnly: true, config: {}, dimensions: { config: "CONFIGURED", auth: "NONE", connectivity: "UNKNOWN", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED" }, summary: "CONFIGURED", provenance: "UNAVAILABLE", disconnected: false, credential: { state: "NONE", activeVersion: null, versions: 0 }, lastTest: { at: null, ok: null, errorCode: null }, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString() };
  const check = { id: "00000000-0000-4000-8000-000000000072", instrument: "NSE:NIFTY 50", observationType: "QUOTE", providers: ["mock-test"], verdict: "UNAVAILABLE", observations: [], issues: [], toleranceBps: null, differenceBps: null, createdAt: NOW.toISOString() };
  const feedScope: { mode: "OWNER_ONLY"; ownerUserId: string; alsoUserIds: string[] } = { mode: "OWNER_ONLY", ownerUserId: "", alsoUserIds: [] }; // D26: the bootstrapped administrator is the same licence holder in this harness
  const svc = { kiteSignIn: async () => ({ version: "kite-session-v1", state: "SIGN_IN_REQUIRED", instanceId: inst.id, sessionEndsAt: null, nextCutoffAt: NOW.toISOString(), cutoffIst: "06:00 IST", loginStartPath: `/integrations/instances/${inst.id}/login/start`, connectionsPath: "/integrations" }) /* T4: the one-click Kite sign-in target */, loginStart: async () => ({ url: "https://kite.zerodha.com/connect/login?v=3&api_key=testkey", state: `${inst.id}.state-000001`, expiresAt: NOW.toISOString(), codeParam: "request_token" }), loginComplete: async () => ({ instance: inst, result: { ok: false, errorCode: "AUTH_FAILED", version: null } }), readiness: async (u: string) => { seen.push(u); return []; }, marketDataChecks: async (u: string) => { seen.push(u); return [check]; }, checkMarketData: async (u: string) => { seen.push(u); return { check }; }, list: async (u: string) => { seen.push(u); return [inst]; }, get: async (u: string) => { seen.push(u); return inst; }, history: async () => ({ events: [], tests: [], credentials: [] }), create: async () => ({ instance: inst, created: false }), configure: async () => inst, putCredential: async () => ({ instance: inst, version: 1, created: true }), revokeCredentials: async () => inst, test: async () => ({ instance: inst, result: { ok: true, errorCode: null, latencyMs: 5, authenticated: true, receivingData: true } }), enable: async () => inst, disable: async () => inst, disconnect: async () => inst, reconnect: async () => inst };
  // Owner feed (D3 / D13): the harness's default trader is the feed owner, and the fake connection returns no bars, so a refresh answers 200 with nothing written.
  (svc as Record<string, unknown>)["feedSource"] = async () => ({ provider: "kite", bars: async () => [] });
  (svc as Record<string, unknown>)["feedRefreshStarting"] = async () => undefined; (svc as Record<string, unknown>)["feedRefreshFinished"] = async () => undefined;
  // Option data (D15): the fake connection's one read fails at the provider, so a refresh answers 200 with status PROVIDER_ERROR and nothing written.
  (svc as Record<string, unknown>)["optionFeedSource"] = async () => ({ provider: "kite", read: async () => ({ ok: false, errorCode: "NETWORK", stage: "INSTRUMENTS", latencyMs: 0 }) });
  // 0116: the market-data source choice (fixed shapes; the real rules are proven in tests/integration/integrations/marketDataSource.test.ts)
  (svc as Record<string, unknown>)["marketDataSource"] = async (u: string) => { seen.push(u); return { source: "KITE", chosenAt: null, actor: null }; };
  (svc as Record<string, unknown>)["chooseMarketDataSource"] = async (u: string, source: unknown) => { seen.push(u); return { source, chosenAt: NOW.toISOString(), actor: `user:${u.slice(0, 8)}` }; };
  (svc as Record<string, unknown>)["optionRefreshStarting"] = async () => undefined; (svc as Record<string, unknown>)["optionRefreshFinished"] = async () => undefined;
  // My broker account (26 Nov 2026): the fake connection's account read answers "not read" (no provider call in this harness); the real rules are in tests/integration/integrations/brokerAccountIsolation.test.ts
  (svc as Record<string, unknown>)["brokerAccount"] = async () => ({ account: null, errorCode: "AUTH_FAILED", latencyMs: 0 });
  registerIntegrationRoutes(app, { auth, service: svc as never, catalogue: { manifests: [], adapters: new Map() }, cipher: new EnvelopeCipher(null), ownerFeed: { scope: feedScope as never, dir: "/nonexistent/twins-contract-harness-feed", now: () => NOW } });
  const apr = { id: "00000000-0000-4000-8000-000000000081", instanceId: inst.id, kind: "LICENCE", subject: "rss-generic", permittedInput: {}, outputMap: {}, maxItems: null, maxCostUsd: null, timeoutSecs: null, status: "PENDING", requestedAt: "2026-11-02T04:00:00.000Z", decidedAt: null, note: null };
  const run = { id: "00000000-0000-4000-8000-000000000091", instanceId: inst.id, sourceId: "rss-generic", trigger: "MANUAL", status: "SUCCEEDED", startedAt: "2026-11-02T04:00:00.000Z", finishedAt: "2026-11-02T04:00:01.000Z", fetched: 0, inserted: 0, duplicates: 0, rejected: 0, errorCode: null, provenance: "UNAVAILABLE", externalRunId: null, actorId: null, costCapUsd: null, estimatedCostUsd: null, actualCostUsd: null };
  const nsvc = { sources: async (u: string) => { seen.push(u); return []; }, usage: async () => ({ runsToday: 0, monthActualUsd: 0, monthReservedUsd: 0, monthCommittedUsd: 0, platformActualUsd: 0, platformReservedUsd: 0, platformRunCapUsd: 5, platformMonthlyCeilingUsd: 100, note: "" }), runs: async () => [run], errors: async () => [], approvals: async () => [apr],
    collect: async () => ({ run, created: false }), refresh: async () => run, requestLicence: async () => ({ approval: apr, created: false }), requestActor: async () => ({ approval: apr, created: false }), revokeApprovalFor: async () => apr, pendingForAdmin: async () => [], termsEvidence: async (u: string) => { seen.push(u); return { approval: apr, evidence: null, audit: [] }; }, decide: async () => apr };
  // Actor discovery (26 Nov 2026): fixed empty answers; validation, GET-only calls, audit and boundaries are proven in tests/integration/auth/newsSourceManager.test.ts
  (nsvc as Record<string, unknown>)["discoverActors"] = async () => ({ total: 0, dropped: 0, actors: [] });
  (nsvc as Record<string, unknown>)["actorDetail"] = async () => ({ summary: null, isPublic: null, defaultRunOptions: { timeoutSecs: null, memoryMbytes: null, maxItems: null, maxTotalChargeUsd: null }, input: null, concerns: [], verdict: "NEEDS_REVIEW" });
  registerNewsSourceRoutes(app, { auth, service: nsvc as never, integrations: svc as never });
  // Web Intelligence (0079): fixed shapes; the real rules (rule validation, approvals, queueing, holds, crawling) are proven in tests/integration/webintel/*.test.ts
  const wjob = { id: "00000000-0000-4000-8000-0000000000e1", instanceId: "00000000-0000-4000-8000-0000000000e2", ruleVersionId: "00000000-0000-4000-8000-0000000000e3", trigger: "MANUAL", idempotencyKey: "key-0000001", replayOf: null, status: "PENDING", outcome: null, attemptCount: 0, maxAttempts: 4, availableAt: "2026-11-20T00:00:00.000Z", enqueuedAt: null, lockedAt: null, lockedBy: null, leaseExpiresAt: null, finishedAt: null, lastError: null, lastRunId: null, stats: {}, createdAt: "2026-11-20T00:00:00.000Z", updatedAt: "2026-11-20T00:00:00.000Z" };
  const wq = { byStatus: {}, oldestDueSeconds: null, processing: 0, deadLetters: 0, redis: null, note: "" }, wver = { id: wjob.ruleVersionId, version: 1, status: "DRAFT", rules: {}, rulesSha256: "0".repeat(64), baseline: null, note: null, basedOnVersion: null, createdAt: wjob.createdAt, decidedAt: null, decisionNote: null, supersededAt: null, decidedBySelf: false };
  const wsvc = { list: async (u: string) => { seen.push(u); return { sources: [], queue: wq, engine: { extractorVersion: "twins-webintel/1", httpAvailable: true, browserAvailable: false, limits: {} } }; }, detail: async () => ({ source: {}, licenceApproved: false, versions: [], state: null, jobs: [], health: {}, defaults: null }), versions: async () => ({ versions: [] }), jobs: async () => ({ jobs: [] }), job: async () => ({ job: wjob, runs: [], observations: [] }), queue: async () => wq,
    preview: async () => ({ issues: [], result: null }), propose: async () => ({ version: wver, baselineCaptured: false, previewStop: null }), decide: async () => ({ version: wver }), crawlNow: async () => ({ job: wjob, created: false, reason: "SAME_KEY", queued: false }), resume: async () => ({ resumed: true, previousHold: "STRUCTURE_CHANGED" }),
    retry: async () => ({ job: wjob, queued: false }), cancel: async () => ({ job: wjob }), replay: async () => ({ job: wjob, created: false, reason: "SAME_KEY", queued: false, sameRules: true }),
    // 0080 website governance (administrator routes)
    governance: async () => ({ policy: { requireSecondAdmin: true, version: 1, changeReason: null, updatedAt: "2026-11-21T00:00:00.000Z", updatedBySelf: false, updatedByRef: null }, isPlatformOwner: false, history: [] }),
    setGovernance: async () => ({ policy: { requireSecondAdmin: false, version: 2, changeReason: "x".repeat(10), updatedAt: "2026-11-21T00:00:00.000Z", updatedBySelf: true, updatedByRef: null }, isPlatformOwner: true, history: [] }),
    adminRules: async () => ({ versions: [], requireSecondAdmin: true }), adminDecideRules: async () => ({ version: wver }) };
  registerWebIntelRoutes(app, { auth, service: wsvc as never, news: { webTermsHistory: async () => [] } as never });
  // ADR-030: Telegram channels and source monitoring (fixed shapes; the real rules are proven in tests/integration/telegram/dataPlatform.test.ts)
  const T0 = "2026-11-21T00:00:00.000Z", zero = { messages: 0, lastMessageAt: null, edits: 0, deletions: 0, claims: 0, claimsParsed: 0, claimsRejected: 0, candidates: 0, newsEvidence: 0, newsAnnotated: 0, lastNewsAt: null };
  const tch = { id: "00000000-0000-4000-8000-0000000000f1", chatId: "-1001234567890", username: null, title: "Fixture channel", purpose: "NEWS", state: "ACTIVE", sourceClass: "UNVERIFIED", verifiedAt: T0, verifyPending: false, verification: {},
    backfill: { state: "NONE", maxMessages: null, maxDays: null, requestedAt: null, result: {} }, lastErrorCode: null, lastErrorAt: null, note: null, createdAt: T0, stateChangedAt: T0, stats: zero };
  const mon = { asOf: T0, sources: { total: 0, active: 0, approved: 0, blocked: 0, needsReview: 0, byKind: {} }, telegram: { channels: 0, active: 0, signal: 0, news: 0, pendingVerification: 0, accessDenied: 0, paused: 0,
    capture: { authorizationState: "NOT_CONNECTED", lastSeenAt: null, floodWaitUntil: null, lastErrorCode: null, channelsWatched: 0 }, messages24h: 0, lastMessageAt: null },
    ingestion: { lastSuccessAt: null, evidence24h: 0, evidence7d: 0, evidenceTotal: 0, annotatedShare: null, failedRuns24h: 0, failedCrawls24h: 0, duplicateRate7d: null, parsing7d: { messages: 0, parsed: 0, rate: null } },
    queues: { telegramOutboxPending: 0, telegramOutboxDeadLetter: 0, crawlJobsWaiting: 0, crawlJobsDeadLetter: 0 }, workers: [], reliability: "NOT_AVAILABLE", lastHealthCheckAt: null };
  const tsvc = { list: async () => ({ channels: [tch], capture: { authorizationState: "NOT_CONNECTED", floodWaitUntil: null, lastErrorCode: null, clientVersion: null, channelsWatched: 0, lastSeenAt: null, updatedAt: T0, status: "NOT_CONNECTED" }, limits: { maxChannels: 50, live: 1 } }),
    detail: async () => ({ channel: tch, history: [] }), add: async () => ({ channel: tch }), verify: async () => ({ channel: tch }), state: async () => ({ channel: tch, previousState: "PAUSED" }), backfill: async () => ({ channel: tch }),
    monitoring: async (u: string) => { seen.push(u); return mon; } };
  registerTelegramChannelRoutes(app, { auth, service: tsvc as never });
  const tgs = { webhook: { state: "NOT_REGISTERED", registeredAt: null, removedAt: null, baseConfigured: true, host: "hooks.example.org" }, intake: { acceptedCount: 0, replayCount: 0, ignoredCount: 0, rejectedCount: 0, lastUpdateAt: null, lastUpdateAgeSeconds: null, health: "NOT_RECEIVING" }, approvedChats: 1, provider: null, liveError: null, instanceId: inst.id };
  const tg = { status: async (u: string) => { seen.push(u); return tgs; }, register: async () => tgs, remove: async () => tgs };
  const fr = { search: async () => ({ query: "x", total: 0, series: [], tracked: [] }), series: async () => ({ series: {}, observations: [], freshness: {}, tracked: false }), history: async () => ({ seriesId: "X", observations: [], freshness: {}, provenance: "UNAVAILABLE", source: "FRED" }), runs: async () => [run], errors: async () => [], collect: async () => ({ run, created: false }) };
  registerProviderPanelRoutes(app, { auth, telegram: tg as never, fred: fr as never });
  const aiRun = { id: "00000000-0000-4000-8000-0000000000a1", task: "SENTIMENT", status: "BLOCKED", requestedAt: "2026-11-02T04:00:00.000Z", respondedAt: null, provider: null, model: null, attempts: [], promptId: null, promptVersion: null, promptSha256: null, inputChars: 3, evidenceRefs: [], label: "AI_DERIVED", output: null, inputTokens: null, outputTokens: null, costClass: null, actualCostUsd: null, estimatedCostUsd: null, errorCode: "TASK_NOT_ENABLED" };
  const ais = { models: async (u: string) => { seen.push(u); return []; }, routes: async () => [], usage: async () => ({ limits: {}, budget: {}, mine: [], platform: [], note: "" }), runs: async () => [aiRun], refreshCatalogue: async () => ({ provider: "openai", models: 0, delisted: 0, complete: true }), run: async () => ({ run: aiRun, created: false }), setApproval: async () => ({}), setPrice: async () => ({}), setRoute: async () => ({}) };
  // D49: the gateway's reads and writes (fixed shapes; the real rules are proven in tests/integration/auth/aiGovernance.test.ts)
  const pol = { monthlyTotalUsd: 10, monthlyInferenceUsd: 9, feeReserveUsd: 1, weeklyTargetUsd: 2.25, dailyTargetUsd: 0.3, defaultRequestUsd: 0.02, complexRequestUsd: 0.05, maxInputTokens: 6000, maxOutputTokens: 1200, maxConcurrent: 3, providerKeyLimitUsd: 9, dataCollectionDeny: true, zeroDataRetention: false, version: 1, updatedAt: "2026-11-02T04:00:00.000Z", updatedBy: null };
  Object.assign(ais, { overview: async (u: string) => { seen.push(u); return { gateway: { state: "NOT_CONNECTED" }, policy: pol, canEdit: true, spend: {}, alerts: [], agents: [], note: "" }; }, policy: async () => pol, setPolicy: async () => pol, refreshPlatformCatalogue: async () => ({ provider: "openrouter", models: 0, delisted: 0, complete: true, dropped: 0 }), checkKey: async () => ({ accepted: true }),
    modelHealth: async () => [], recommendations: async () => [], applyRecommended: async () => ({ results: [] }), analytics: async () => ({ totals: {}, byModel: [], byTask: [], byAgent: [], byFailure: [], daily: [] }), requests: async () => ({ requests: [] }),
    /* D50 */ setPaused: async () => pol, setOverride: async () => pol, agentBudgets: async () => ({ canEdit: true, agents: [] }), setAgentBudget: async () => ({ agent: "workspace", enabled: true, monthlyBudgetUsd: null }), history: async () => ({ current: {}, versions: [], months: [] }), reconcile: async () => ({ checked: 0, reconciled: 0, pending: 0, failed: 0, deltaUsd: 0 }) });
  const agentsFake = { list: () => [], run: async () => ({ agent: "admin-assistant", task: "GENERAL_ASSISTANT", run: aiRun, escalation: null, created: false }) };
  registerAiRoutes(app, { auth, ai: ais as never, agents: agentsFake as never });
  const exs = { catalogue: async (u: string) => { seen.push(u); return { agents: [], route: null, toolAllowList: [] }; }, preview: async () => ({ agentId: "kite-expert", connectionId: null, evidence: [], toolCalls: [], label: "TWINS_RECORDS" }), history: async () => [], diagnose: async () => ({ diagnosis: {}, aiRun: null, created: false }), adminCatalogue: async () => ({ agents: [], route: null, toolAllowList: [], usage: [] }), setEnabled: async () => ({}) };
  registerExpertRoutes(app, { auth, experts: exs as never });
  const mkJob = { id: "00000000-0000-4000-8000-0000000000b2", installationId: "00000000-0000-4000-8000-0000000000b1", kind: "INSTALL", status: "QUEUED", targetVersion: "1.0.0", operation: null, input: null, result: null, errorCode: null, createdAt: "2026-11-02T04:00:00.000Z", startedAt: null, finishedAt: null };
  const mkInst = { id: "00000000-0000-4000-8000-0000000000b1", moduleId: "twins-reference-sma", version: null, sha256: null, approvalId: null, previousVersion: null, status: "PENDING", enabled: false, lastHealth: null, sbom: null, files: [], createdAt: "2026-11-02T04:00:00.000Z", updatedAt: "2026-11-02T04:00:00.000Z" };
  const mks = { catalogue: async (u: string) => { seen.push(u); return { modules: [], installations: [], runtime: { status: "NOT_RUNNING", reportedAt: null, checks: [], engine: null, rootless: null, limits: null, detail: "" }, policy: { grantable: [], neverGranted: [] } }; }, detail: async () => ({ installation: mkInst, jobs: [mkJob], events: [] }), getJob: async () => ({ job: mkJob }), cancel: async () => ({ job: mkJob }), install: async () => ({ installation: mkInst, job: mkJob, created: false }), setEnabled: async () => ({ installation: mkInst }), job: async () => ({ job: mkJob, created: false }), adminView: async () => ({ modules: [], approvals: [], usage: [], runtime: { status: "NOT_RUNNING" }, policy: { grantable: [], neverGranted: [] } }), decide: async () => ({ approval: { id: "00000000-0000-4000-8000-0000000000b3" } }) };
  registerMarketplaceRoutes(app, { auth, marketplace: mks as never });
  // R5: quant research routes over a double (the real implementation is exercised against PostgreSQL in tests/integration/quant)
  const qRun = { id: "00000000-0000-4000-8000-0000000000c3", status: "QUEUED" }, qs = { overview: async (u: string) => { seen.push(u); return { usage: {}, families: [] }; }, datasets: async (u: string) => { seen.push(u); return []; }, dataset: async (u: string) => { seen.push(u); return { id: "00000000-0000-4000-8000-0000000000c1" }; }, importDataset: async () => ({ status: "EXISTS", dataset: {} }),
    strategies: async (u: string) => { seen.push(u); return []; }, strategy: async (u: string) => { seen.push(u); return { strategy: {}, versions: [], events: [], reports: [] }; }, createStrategy: async () => ({ strategy: {}, created: false }), addVersion: async () => ({ status: "UNCHANGED", version: {} }), transition: async () => ({}),
    configs: async (u: string) => { seen.push(u); return []; }, runs: async (u: string) => { seen.push(u); return []; }, run: async (u: string) => { seen.push(u); return { run: qRun, config: {}, metrics: {}, report: null }; }, trades: async () => [], createRun: async () => ({ config: {}, run: qRun }), cancel: async () => qRun,
    // R5 (continued)
    signalSets: async (u: string) => { seen.push(u); return { sets: [] }; }, signalSet: async (u: string) => { seen.push(u); return { set: {}, runs: [] }; }, signals: async (u: string) => { seen.push(u); return []; }, importSignalSet: async () => ({ status: "EXISTS", set: {} }), replay: async () => ({ runId: qRun.id }), reviewQueue: async (u: string) => { seen.push(u); return { policyVersion: "signal-review-v1", awaiting: 0, resolved: 0, items: [] }; }, reviewSignal: async () => ({ review: {} }),
    outcomes: async (u: string) => { seen.push(u); return []; }, sensitivity: async (u: string) => { seen.push(u); return { rows: [] }; }, dataCentre: async (u: string) => { seen.push(u); return { instruments: [], fees: [], providers: [] }; }, importCsv: async () => ({ status: "EXISTS", dataset: {} }), importProvider: async () => ({ status: "DISABLED", reason: "x", dataset: null }),
    saveInstruments: async () => ({ inserted: 0, existing: 0 }), saveFees: async () => ({ inserted: 0, existing: 0 }), importOptions: async () => ({ status: "EXISTS" }), optionCoverage: async (u: string) => { seen.push(u); return { contracts: 0 }; }, opportunityLinks: async (u: string) => { seen.push(u); return { links: [] }; },
    learning: async (u: string) => { seen.push(u); return { strategies: [], findings: [] }; }, chart: async (u: string) => { seen.push(u); return { runId: "x", instrument: null, intervalSeconds: null, provenance: null, bars: [], trades: [], truncated: false }; }, strategyLearning: async (u: string) => { seen.push(u); return { strategyId: "x" }; }, review: async () => ({ finding: {}, applied: null, notApplied: null }), rollback: async () => ({ newVersion: 2, state: "RESEARCH", carriedReportId: null }),
    platformIngest: async (u: string) => { seen.push(u); return { kind: "INSTRUMENTS", status: "EXISTS", id: null, count: 0 }; }, platformData: async (u: string) => { seen.push(u); return { datasets: [], instruments: [], fees: [], options: [] }; },
    knowledge: { overview: async (u: string) => { seen.push(u); return { models: [], publications: [], published: null, version: "signal-knowledge-v1", limits: { maxSets: 10, maxFingerprintsStored: 5000 } }; }, model: async (u: string) => { seen.push(u); return { id: "k" }; },
      build: async (u: string) => { seen.push(u); return { status: "EXISTS", model: { id: "k" } }; }, publish: async (u: string) => { seen.push(u); return { publication: { action: "PUBLISHED" } }; }, withdraw: async (u: string) => { seen.push(u); return { publication: { action: "WITHDRAWN" } }; } } };
  registerQuantRoutes(app, { auth, quant: qs as never });
  registerMarketRegimeRoute(app, { auth, snapshotDir: "/nonexistent-twins-snapshots" }); // G-16: no snapshot -> NO_SNAPSHOT (200)
  // "Scan now": the harness's default trader is the feed owner and the fake queue accepts every request, so a request answers 200 with nothing queued anywhere.
  registerScanNowRoutes(app, { auth, marketFeed: feedScope as never, queue: { request: async () => "QUEUED" }, now: () => NOW });
  // D22: a synthetic index candidate and one quoted call, so the contract-choice routes answer with real shapes
  registerContractChoiceRoutes(app, { auth, marketFeed: feedScope as never, now: () => NOW, quoted: () => ({ asOf: NOW.toISOString(), rows: [{ exchange: "NSE", underlying: "NIFTY", expiry: "2031-12-31", strike: 24500, optionType: "CE", premium: 120, bid: 119.5, ask: 120.5, asOf: NOW.toISOString() }] }),
    store: { getCandidate: async (id: string) => ({ id, source: "INDEPENDENT" as const, state: "READY_FOR_DECISION", underlying: "NIFTY", exchange: "NSE", side: "BUY" as const, strike: null, optionType: null, expiresAt: new Date(NOW.getTime() + 3600_000) }), choose: async () => ({ status: "CREATED" as const, candidateId: ID(777) }) } });
  // D27/D28: trader management (administrator) and the trader's own signals; the fake store records which user each private read ran for
  registerTraderRoutes(app, { auth, ops: { reassign: async () => ({ status: "APPLIED" as const, code: null, cancelledDecisions: 0 }), reassignments: async () => [], listTraders: async () => ({ traders: [], total: 0 }), policyHistory: async () => [], setPolicy: async () => 1, distributions: async () => [], manages: async () => true,
    groups: async () => [], createGroup: async () => "00000000-0000-4000-8000-000000000777", setMember: async () => true, groupPolicy: async () => ({ applied: [] }), invitations: async () => [], emailDelivery: () => false, deliveryChannel: () => "NONE" as const, administrators: async () => [],
    // D42-D45: the fake decides every request; delivery is "NONE" (no mailer), and no Trader ID or Access Code is ever in a response
    requests: async () => [], decideTraderRequest: async (_a: string, _r: string, o: { approve: boolean }) => ({ status: o.approve ? "APPROVED" as const : "REJECTED" as const, traderId: o.approve ? "TRD-4K7Q-9ZXM" : null, delivery: null }),
    decideAdminRequest: async (_a: string, _r: string, o: { approve: boolean }) => ({ status: o.approve ? "APPROVED" as const : "REJECTED" as const, adminId: o.approve ? "ADM-4K7Q-9ZXM" : null, delivery: null }),
    rotateAccessCode: async () => ({ status: "ISSUED" as const, traderId: "TRD-4K7Q-9ZXM", delivery: null }),
    // D51 (0085): direct creation (no mailer here, so the route refuses before calling it), revocation, rename and activity; whitelisted facts only, never a code
    createTrader: async () => ({ status: "NO_EMAIL" as const, userId: null, traderId: null, adminId: null, policyVersion: null, delivery: null }),
    revokeAccessCode: async () => ({ status: "REVOKED" as const, sessionsRevoked: 0 }), renameTrader: async () => "UPDATED" as const,
    activity: async () => [{ at: NOW.toISOString(), type: "trader.access_code_issued", actor: "YOU", facts: { reason: "created" } }], recentActivity: async () => [], portfolio: async () => ({ accounts: [], openPositions: [] }),
    inviteAdministrator: async () => ({ id: "00000000-0000-4000-8000-000000000778", expiresAt: "2031-01-13T00:00:00.000Z", delivery: null }),
    revokeInvitation: async () => true, ownPolicy: async (u: string) => { seen.push(u); return null; }, signals: async (u: string) => { seen.push(u); return []; } } });
  const trader = async (email = "trader@example.com") => { const t = await traderSession(store, email); if (email === "trader@example.com") feedScope.ownerUserId = t.id; return t; }; // D47: a trader has no password: an approved account and its session
  const admin = async (email = "admin@example.com") => { const u = await auth.bootstrapAdmin({ email, password: PW }); const l = await auth.login({ email, password: PW }); feedScope.alsoUserIds.push(u.id as string); return { id: u.id as string, token: l.token }; };
  const call = (method: "GET" | "POST", url: string, token?: string, payload?: unknown) => app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { app, auth, call, trader, admin, seen };
}
