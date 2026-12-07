/**
 * Stage 10.6: STRICT relay schemas for AI governance. Responses: undeclared fields are stripped, so no key, prompt text or another user's data can reach the browser. Requests: bodies are rebuilt from parsed values;
 * a task request carries only the task, an idempotency key, the user's own text, optional evidence references and an optional permitted model.
 */
import { z } from "zod";

const txt = (n = 300) => z.string().max(n), ts = z.string().max(40), KEY = /^[A-Za-z0-9_.:-]{8,128}$/, MODEL = /^(?!.*\/\/)[A-Za-z0-9][A-Za-z0-9._:/@-]{0,159}$/, UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const Provider = z.enum(["openai", "anthropic", "openrouter"]);
const Task = z.enum(["RESEARCH_SUMMARY", "NEWS_CLASSIFICATION", "SENTIMENT", "EVENT_EXTRACTION", "MARKET_COMMENTARY", "STRATEGY_EXPLANATION", "DECISION_EXPLANATION", "GENERAL_ASSISTANT", "INTEGRATION_DIAGNOSIS", "TELEGRAM_EXTRACTION", "SIGNAL_CLASSIFICATION", "NEWS_SUMMARY", "CHALLENGER_EXPLANATION", "OPTIONS_EXPLANATION", "LEARNING_EXPLANATION"]);
const Cap = z.union([z.boolean(), z.string().max(80), z.number(), z.null(), z.array(txt(40)).max(30)]);
export const AiModel = z.object({
  provider: Provider, modelId: txt(160), displayName: txt(200), listed: z.boolean(), lifecycle: txt(30).nullable(), contextWindow: z.number().int().nullable(), maxOutputTokens: z.number().int().nullable(), inputModalities: z.array(txt(30)).max(12), outputModalities: z.array(txt(30)).max(12),
  capabilities: z.record(z.string().max(40), Cap), inputPricePerMTok: z.number().nullable(), outputPricePerMTok: z.number().nullable(), priceSource: z.enum(["PROVIDER_API", "ADMIN_ENTERED"]).nullable(), priceReference: txt(260).nullable(), priceVerifiedAt: ts.nullable(), catalogueSeenAt: ts,
  approval: z.enum(["UNREVIEWED", "APPROVED", "DISABLED"]), approvalAt: ts.nullable(), approvalNote: txt(500).nullable(), lastSuccessAt: ts.nullable(),
});
export const AiModelsRelay = z.object({ models: z.array(AiModel).max(5000), tasks: z.array(Task).max(20) });
const Pair = z.object({ provider: Provider, model: txt(160) });
export const AiRoute = z.object({ task: Task, enabled: z.boolean(), primary: Pair.nullable(), fallback: Pair.nullable(), maxOutputTokens: z.number().int(), timeoutMs: z.number().int(), updatedAt: ts, updatedBy: txt(8).nullable(),
  /* D49 */ escalation: Pair.nullable().optional(), monthlyBudgetUsd: z.number().optional(), complex: z.boolean().optional(), maxInputTokens: z.number().int().optional(), qualityMin: z.number().optional() });
export const AiRoutesRelay = z.object({ routes: z.array(AiRoute).max(20) });
const Breakdown = z.object({ provider: txt(20), model: txt(160), task: txt(40), outcome: txt(20), costClass: txt(12), requests: z.number().int(), inputTokens: z.number(), outputTokens: z.number(), costUsd: z.number() });
const Limits = z.object({ userDayUsd: z.number(), userMonthUsd: z.number(), platformDayUsd: z.number(), platformMonthUsd: z.number() });
export const AiUsageRelay = z.object({ limits: Limits, budget: z.object({ userDayUsd: z.number(), userMonthUsd: z.number(), platformDayUsd: z.number(), platformMonthUsd: z.number(), platformActualMonthUsd: z.number(), platformEstimatedMonthUsd: z.number(), platformUncertainMonthUsd: z.number(), platformReservedMonthUsd: z.number() }), mine: z.array(Breakdown).max(500), platform: z.array(Breakdown).max(500), note: txt(400) });
export const AdminAiUsageRelay = z.object({ limits: Limits, budget: z.object({ platformDayUsd: z.number(), platformMonthUsd: z.number(), platformActualMonthUsd: z.number(), platformEstimatedMonthUsd: z.number(), platformUncertainMonthUsd: z.number(), platformReservedMonthUsd: z.number() }), platform: z.array(Breakdown).max(500), note: txt(400) });
const Attempt = z.object({ provider: txt(20), model: txt(160), outcome: z.enum(["SKIPPED", "FAILED", "UNCERTAIN", "RESPONDED"]), reason: txt(40).optional(), code: txt(40).optional(), ms: z.number().optional(), /* D49 */ leg: z.enum(["PRIMARY", "FALLBACK", "ESCALATION"]).optional(), attempt: z.number().int().optional(), actualModel: txt(160).optional(), worstCaseUsd: z.number().optional(), ceilingUsd: z.number().optional() });
const Quality = z.object({ score: z.number(), passed: z.boolean(), reasons: z.array(txt(200)).max(10), minScore: z.number().optional(), escalation: z.object({ runId: z.string().max(64), status: txt(12), score: z.number().nullable() }).nullable().optional(), accepted: z.enum(["PRIMARY", "ESCALATION", "NONE"]).optional(), /* D50 */ escalationSkipped: z.literal("BUDGET_CRITICAL").optional() });
export const AiRun = z.object({
  id: z.string().max(64), task: Task, status: z.enum(["RUNNING", "SUCCEEDED", "FAILED", "BLOCKED", "UNCERTAIN"]), requestedAt: ts, respondedAt: ts.nullable(), provider: txt(20).nullable(), model: txt(160).nullable(), attempts: z.array(Attempt).max(5),
  promptId: txt(60).nullable(), promptVersion: txt(20).nullable(), promptSha256: txt(64).nullable(), inputChars: z.number().int(), evidenceRefs: z.array(z.object({ kind: txt(30), id: txt(64) })).max(40), label: z.literal("AI_DERIVED"), /* Stage 10.10 (D-04): an expert diagnosis run carries one reference per tool call (the API bounds internal runs at 40); 5 is the bound for USER-submitted evidence only (AiRunBody) */
  output: z.record(z.string().max(40), z.unknown()).nullable(), inputTokens: z.number().int().nullable(), outputTokens: z.number().int().nullable(), costClass: z.enum(["ACTUAL", "ESTIMATED", "UNKNOWN", "NONE"]).nullable(), actualCostUsd: z.number().nullable(), estimatedCostUsd: z.number().nullable(), errorCode: txt(60).nullable(),
  /* D49 */ agent: txt(41).nullable().optional(), routeRole: z.enum(["PRIMARY", "ESCALATION"]).optional(), parentRunId: z.string().max(64).nullable().optional(), quality: Quality.nullable().optional(), upstreamProvider: txt(80).nullable().optional(),
});
export const AiRunsRelay = z.object({ runs: z.array(AiRun).max(100) });
export const AiRunRelay = z.object({ run: AiRun, created: z.boolean(), escalation: AiRun.nullable().optional() });
export const AiRefreshRelay = z.object({ provider: Provider, models: z.number().int(), delisted: z.number().int(), complete: z.boolean(), dropped: z.number().int().optional() });

// ---- D49: THE OpenRouter gateway, the budget policy, recommendations, analytics, monitoring, agents. Never a key: the gateway view carries states and OpenRouter's own non-secret key facts only. ----
const usdN = z.number().min(-1e7).max(1e7), int = z.number().int(), GState = z.enum(["NOT_CONNECTED", "AMBIGUOUS", "NO_CREDENTIAL", "NOT_TESTED", "AUTH_FAILED", "DISABLED", "READY"]);
export const AiPolicy = z.object({ monthlyTotalUsd: usdN, warnPct: int, criticalPct: int, hardLimitPct: int, resetPeriod: z.literal("CALENDAR_MONTH"), currency: z.literal("USD"), weeklyTargetUsd: usdN, dailyTargetUsd: usdN, defaultRequestUsd: usdN, complexRequestUsd: usdN,
  maxInputTokens: int, maxOutputTokens: int, maxConcurrent: int, dataCollectionDeny: z.boolean(), zeroDataRetention: z.boolean(), paused: z.boolean(), pausedReason: txt(300).nullable(), pausedAt: ts.nullable(), pausedBy: txt(8).nullable(),
  overrideUsd: usdN.nullable(), overrideMonth: txt(10).nullable(), overrideReason: txt(300).nullable(), version: int, updatedAt: ts, updatedBy: txt(8).nullable() });
export const AiPolicyRelay = z.object({ policy: AiPolicy });
const Budget = z.object({ month: txt(10), hardLimitUsd: usdN, baseLimitUsd: usdN, overrideUsd: usdN.nullable(), warnUsd: usdN, criticalUsd: usdN, state: z.enum(["OK", "WARNING", "CRITICAL", "EXHAUSTED", "PAUSED"]) });
const AgentBudget = z.object({ agent: txt(41), label: txt(60), enabled: z.boolean(), monthlyBudgetUsd: usdN.nullable(), updatedAt: ts, updatedBy: txt(8).nullable(), monthCommittedUsd: usdN, monthActualUsd: usdN, runs: int });
const Spend = z.object({ dayCommittedUsd: usdN, weekCommittedUsd: usdN, monthCommittedUsd: usdN, monthActualUsd: usdN, monthEstimatedUsd: usdN, monthUncertainUsd: usdN, monthReconciledUsd: usdN, reservedUsd: usdN, inFlight: int, monthRuns: int, remainingUsd: usdN, usedPct: z.number() });
export const AiOverviewRelay = z.object({
  gateway: z.object({ state: GState, instanceId: z.string().regex(UUID).nullable(), ownedByCaller: z.boolean(), adminState: txt(20).nullable(), authState: txt(20).nullable(), connectivityState: txt(20).nullable(), lastTestAt: ts.nullable(), lastTestOk: z.boolean().nullable(), lastErrorCode: txt(60).nullable(), credentialVersion: int.nullable(), connections: int, provider: z.literal("openrouter"),
    key: z.object({ checkedAt: ts.nullable(), limitUsd: usdN.nullable(), limitReset: txt(20).nullable(), limitRemainingUsd: usdN.nullable(), usageMonthlyUsd: usdN.nullable(), freeTier: z.boolean().nullable() }),
    catalogue: z.object({ refreshedAt: ts.nullable(), models: int.nullable(), complete: z.boolean().nullable(), error: txt(60).nullable() }) }),
  policy: AiPolicy, canEdit: z.boolean(), /* D50 */ budget: Budget, spend: Spend, alerts: z.array(z.object({ level: z.enum(["INFO", "WARN", "STOP"]), code: txt(60), text: txt(300) })).max(10),
  agents: z.array(z.object({ task: Task, agent: txt(60), enabled: z.boolean(), monthlyBudgetUsd: usdN, complex: z.boolean(), monthCommittedUsd: usdN, monthActualUsd: usdN, runs: int })).max(20), agentBudgets: z.array(AgentBudget).max(40), note: txt(400),
});
const Health = z.enum(["HEALTHY", "DEGRADED", "FAILING", "UNKNOWN", "UNAVAILABLE"]);
export const AiHealthRelay = z.object({ models: z.array(z.object({ modelId: txt(160), displayName: txt(200), approval: z.enum(["UNREVIEWED", "APPROVED", "DISABLED"]), listed: z.boolean(), state: Health, window: txt(8), attempts: int, ok: int, invalid: int, failed: int, meanLatencyMs: int.nullable(), lastFailure: txt(40).nullable(), lastSuccessAt: ts.nullable() })).max(500) });
const Evaluation = z.object({ modelId: txt(160), displayName: txt(200), family: txt(30), approved: z.boolean(), score: z.number(), parts: z.object({ compatibility: z.number(), reliability: z.number(), availability: z.number(), latency: z.number(), price: z.number() }), worstCaseUsd: z.number().nullable(), reasons: z.array(txt(200)).max(8), excluded: txt(40).nullable() });
const Leg = z.object({ family: txt(30), label: txt(40), best: Evaluation.nullable(), candidates: z.array(Evaluation).max(5) }).nullable();
export const AiRecommendationsRelay = z.object({ tasks: z.array(z.object({ task: Task, agent: txt(60), primary: Leg, fallback: Leg, escalation: Leg })).max(20) });
const Group = z.object({ key: txt(160), requests: int, ok: int, failed: int, actualUsd: usdN, estimatedUsd: usdN, inputTokens: int, outputTokens: int, successRate: z.number().nullable(), agent: txt(60).optional() });
export const AiAnalyticsRelay = z.object({ from: ts, to: ts, model: txt(160).nullable(), task: txt(40).nullable(),
  totals: z.object({ requests: int, successful: int, failed: int, budgetBlocked: int, invalidOutput: int, inputTokens: int, outputTokens: int, cachedTokens: int, actualUsd: usdN, estimatedUsd: usdN, meanLatencyMs: int.nullable(), fallbacks: int, escalations: int, fallbackRate: z.number().nullable(), escalationRate: z.number().nullable() }),
  byModel: z.array(Group).max(200), byTask: z.array(Group).max(40), byAgent: z.array(Group).max(40), byFailure: z.array(Group).max(40), daily: z.array(z.object({ day: txt(10), actualUsd: usdN, estimatedUsd: usdN, requests: int, barPct: z.number().optional() })).max(100), note: txt(400) });
export const AiRequestsRelay = z.object({ requests: z.array(z.object({ occurredAt: ts, task: txt(40), agent: txt(41).nullable(), provider: txt(20), model: txt(160), actualModel: txt(160).nullable(), upstreamProvider: txt(80).nullable(), routeRole: txt(12), outcome: txt(20), failureClass: txt(30).nullable(), errorKind: txt(20).nullable(), latencyMs: int, inputTokens: int, outputTokens: int, costUsd: usdN, providerCostUsd: usdN.nullable(), costClass: txt(12), runId: z.string().max(64).nullable(), cachedTokens: int.nullable(), providerRequestId: txt(128).nullable(), attempt: int })).max(200) });
export const AiAgentsRelay = z.object({ agents: z.array(z.object({ id: txt(41), task: Task, label: txt(60), source: z.enum(["text", "news", "research", "outcome"]) })).max(20) });
export const AiKeyCheckRelay = z.object({ key: z.object({ accepted: z.boolean(), limitUsd: usdN.nullable(), limitReset: txt(20).nullable(), limitRemainingUsd: usdN.nullable(), usageMonthlyUsd: usdN.nullable(), freeTier: z.boolean().nullable() }) });
export const AiApplyRelay = z.object({ results: z.array(z.object({ task: Task, applied: z.boolean(), reason: txt(200).nullable() })).max(20) });
export const AiAgentRunRelay = z.object({ agent: txt(41), task: Task, run: AiRun, escalation: AiRun.nullable(), created: z.boolean(), deterministic: z.record(z.string().max(30), z.union([z.string().max(80), z.number(), z.null(), z.array(z.union([z.string().max(80), z.number()])).max(6)])).nullable().optional(), agreement: z.record(z.string().max(30), z.boolean().nullable()).nullable().optional() });
export const AiModelRelay = z.object({ model: AiModel });
// ---- D50: TWINS owns the AI budget ----
export const AiAgentBudgetsRelay = z.object({ canEdit: z.boolean(), agents: z.array(AgentBudget).max(40) });
export const AiAgentBudgetRelay = z.object({ agent: z.object({ agent: txt(41), enabled: z.boolean(), monthlyBudgetUsd: usdN.nullable(), updatedAt: ts, updatedBy: txt(8).nullable() }) });
const HistVal = z.union([z.number(), z.string().max(300), z.boolean(), z.null()]);
export const AiHistoryRelay = z.object({ current: z.object({ version: int, hardLimitUsd: usdN }), versions: z.array(z.object({ version: int, changedAt: ts, changedBy: txt(8).nullable(), values: z.record(z.string().max(40), HistVal) })).max(50),
  months: z.array(z.object({ month: txt(10), committedUsd: usdN, actualUsd: usdN, estimatedUsd: usdN, uncertainUsd: usdN, reconciledUsd: usdN, runs: int, released: int })).max(24), note: txt(400) });
export const AiReconcileRelay = z.object({ checked: int, reconciled: int, pending: int, failed: int, deltaUsd: usdN });
export const AiRouteRelay = z.object({ route: AiRoute });
export const AI_RELAY_SCHEMAS = { "ai.models": AiModelsRelay, "ai.routes": AiRoutesRelay, "ai.usage": AiUsageRelay, "ai.runs": AiRunsRelay, "admin.ai.models": AiModelsRelay, "admin.ai.routes": AiRoutesRelay, "admin.ai.usage": AdminAiUsageRelay,
  "admin.ai.overview": AiOverviewRelay, "admin.ai.policy": AiPolicyRelay, "admin.ai.health": AiHealthRelay, "admin.ai.recommendations": AiRecommendationsRelay, "admin.ai.analytics": AiAnalyticsRelay, "admin.ai.requests": AiRequestsRelay, "admin.ai.runs": AiRunsRelay, "admin.ai.agents": AiAgentsRelay, "admin.ai.agentBudgets": AiAgentBudgetsRelay, "admin.ai.history": AiHistoryRelay } as const;

const PairBody = z.object({ provider: Provider, model: z.string().regex(MODEL) }).strict();
export const AiRunBody = z.object({ task: Task, idempotencyKey: z.string().regex(KEY), input: z.string().min(3).max(1800).regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f]*$/), evidence: z.array(z.object({ kind: z.enum(["news_evidence", "macro_observation"]), id: z.string().regex(UUID) }).strict()).max(5).optional(), model: PairBody.optional() }).strict();
export const AiApprovalBody = z.object({ provider: Provider, model: z.string().regex(MODEL), approval: z.enum(["APPROVED", "DISABLED", "UNREVIEWED"]), note: z.string().max(500).regex(/^[^\u0000-\u001f]*$/).optional() }).strict();
export const AiPriceBody = z.object({ provider: Provider, model: z.string().regex(MODEL), inputPerMTok: z.number().min(0).max(1000).optional(), outputPerMTok: z.number().min(0).max(1000).optional(), reference: z.string().regex(/^https:\/\/[^\s]{4,250}$/).optional(), clear: z.boolean().optional() }).strict();
const OrPair = z.object({ provider: z.literal("openrouter"), model: z.string().regex(MODEL) }).strict(); // D49: only OpenRouter models can be routed
export const AiRouteBody = z.object({ task: Task, enabled: z.boolean(), primary: OrPair.nullable().optional(), fallback: OrPair.nullable().optional(), escalation: OrPair.nullable().optional(), maxOutputTokens: z.number().int().min(16).max(4000).optional(), timeoutMs: z.number().int().min(1000).max(120000).optional(),
  monthlyBudgetUsd: z.number().min(0).max(10000).optional(), complex: z.boolean().optional(), maxInputTokens: z.number().int().min(256).max(32000).optional(), qualityMin: z.number().min(0).max(1).optional() }).strict();
const money = z.number().min(0).max(10000);
const pct = (lo: number, hi: number) => z.number().int().min(lo).max(hi);
export const AiPolicyBody = z.object({ version: z.number().int().min(1), monthlyTotalUsd: money.optional(), warnPct: pct(1, 98).optional(), criticalPct: pct(2, 99).optional(), hardLimitPct: pct(10, 100).optional(), weeklyTargetUsd: money.optional(), dailyTargetUsd: money.optional(),
  defaultRequestUsd: money.optional(), complexRequestUsd: money.optional(), maxInputTokens: z.number().int().min(256).max(32000).optional(), maxOutputTokens: z.number().int().min(16).max(4000).optional(), maxConcurrent: z.number().int().min(1).max(20).optional(), dataCollectionDeny: z.boolean().optional(), zeroDataRetention: z.boolean().optional() }).strict();
const Reason = z.string().min(3).max(300).regex(/^[^\u0000-\u001f]*$/);
export const AiPauseBody = z.object({ version: z.number().int().min(1), paused: z.boolean(), reason: Reason.optional() }).strict();
export const AiOverrideBody = z.object({ version: z.number().int().min(1), usd: z.number().min(0.0001).max(10000).optional(), reason: Reason.optional(), clear: z.literal(true).optional() }).strict();
const AgentId = z.string().regex(/^[a-z][a-z0-9-]{1,40}$/);
export const AiAgentBudgetBody = z.object({ agent: AgentId, enabled: z.boolean(), monthlyBudgetUsd: money.nullable().optional() }).strict();
export const AiReconcileBody = z.object({ limit: z.number().int().min(1).max(50).optional() }).strict();
const AGENT = z.enum(["telegram-extraction", "signal-classification", "news-classification", "news-summary", "sentiment", "research-synthesis", "challenger", "options-explanation", "learning-explanation", "admin-assistant"]);
export const AiAgentRunBody = z.object({ agent: AGENT, idempotencyKey: z.string().regex(KEY), text: z.string().min(3).max(1600).regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f]*$/).optional(), newsIds: z.array(z.string().regex(UUID)).min(1).max(5).optional(), packageId: z.string().regex(UUID).optional(), outcomeId: z.string().regex(UUID).optional() }).strict();
export const AiApplyBody = z.object({ tasks: z.array(Task).min(1).max(20), enable: z.boolean() }).strict();
export const AI_WRITE_BODIES = { "ai.catalogueRefresh": z.object({}).strict(), "ai.run": AiRunBody, "admin.ai.approval": AiApprovalBody, "admin.ai.price": AiPriceBody, "admin.ai.routeSet": AiRouteBody,
  "admin.ai.policySet": AiPolicyBody, "admin.ai.catalogueRefresh": z.object({}).strict(), "admin.ai.checkKey": z.object({}).strict(), "admin.ai.applyRecommended": AiApplyBody, "admin.ai.agentRun": AiAgentRunBody,
  "admin.ai.pause": AiPauseBody, "admin.ai.override": AiOverrideBody, "admin.ai.agentBudgetSet": AiAgentBudgetBody, "admin.ai.reconcile": AiReconcileBody } as const;
export const AI_WRITE_RESPONSES = { "ai.catalogueRefresh": AiRefreshRelay, "ai.run": AiRunRelay, "admin.ai.approval": AiModelRelay, "admin.ai.price": AiModelRelay, "admin.ai.routeSet": AiRouteRelay,
  "admin.ai.policySet": AiPolicyRelay, "admin.ai.catalogueRefresh": AiRefreshRelay, "admin.ai.checkKey": AiKeyCheckRelay, "admin.ai.applyRecommended": AiApplyRelay, "admin.ai.agentRun": AiAgentRunRelay,
  "admin.ai.pause": AiPolicyRelay, "admin.ai.override": AiPolicyRelay, "admin.ai.agentBudgetSet": AiAgentBudgetRelay, "admin.ai.reconcile": AiReconcileRelay } as const;
