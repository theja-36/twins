import type { z } from "zod";
import type { AdminAiUsageRelay, AiAgentBudgetsRelay, AiAgentRunRelay, AiAgentsRelay, AiHistoryRelay, AiReconcileRelay, AiAnalyticsRelay, AiHealthRelay, AiKeyCheckRelay, AiModel, AiOverviewRelay, AiPolicy, AiRecommendationsRelay, AiRequestsRelay, AiRoute, AiRun, AiUsageRelay } from "@/bff/schemas.ai";

export type AiModelT = z.infer<typeof AiModel>;
export type AiRouteT = z.infer<typeof AiRoute>;
export type AiRunT = z.infer<typeof AiRun>;
export type AiUsageT = z.infer<typeof AiUsageRelay>;
export type AdminAiUsageT = z.infer<typeof AdminAiUsageRelay>;
// D49: THE OpenRouter gateway
export type AiOverviewT = z.infer<typeof AiOverviewRelay>;
export type AiPolicyT = z.infer<typeof AiPolicy>;
export type AiHealthT = z.infer<typeof AiHealthRelay>;
export type AiRecommendationsT = z.infer<typeof AiRecommendationsRelay>;
export type AiAnalyticsT = z.infer<typeof AiAnalyticsRelay>;
export type AiRequestsT = z.infer<typeof AiRequestsRelay>;
export type AiAgentsT = z.infer<typeof AiAgentsRelay>;
export type AiKeyCheckT = z.infer<typeof AiKeyCheckRelay>;
export type AiAgentRunT = z.infer<typeof AiAgentRunRelay>;
// D50: TWINS owns the AI budget
export type AiAgentBudgetsT = z.infer<typeof AiAgentBudgetsRelay>;
export type AiHistoryT = z.infer<typeof AiHistoryRelay>;
export type AiReconcileT = z.infer<typeof AiReconcileRelay>;
