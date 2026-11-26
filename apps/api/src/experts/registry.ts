import { TOOL_NAMES } from "./tools.js";
import type { ToolProvider } from "./tools.js";

/**
 * The Integration Expert CONTRACT and registry (Stage 10.7). Every specialist declares the same fields; `validateAgent` refuses a contract that names an unknown tool, an unsupported task, a bad id or version, or unbounded limits.
 * A specialist whose provider has no TWINS adapter is registered as NOT_IMPLEMENTED with the reason, and cannot run: there is no fake implementation.
 */
export const AGENT_CATEGORIES = ["MARKET_DATA", "NEWS_RESEARCH", "COMMUNICATION", "AI_INFRASTRUCTURE"] as const;
export interface ToolStep { tool: string; provider?: ToolProvider }
export interface ExpertAgent {
  id: string; name: string; version: string; category: (typeof AGENT_CATEGORIES)[number];
  /** the integration-control-plane provider this specialist diagnoses (null = platform-level, e.g. AI routing) */ providerId: string | null;
  capabilities: readonly string[]; tools: readonly ToolStep[]; requiredPermissions: readonly string[]; tasks: readonly ["INTEGRATION_DIAGNOSIS"];
  contextRequirements: readonly string[]; outputSchema: "integration-diagnosis/1"; modelRequirements: string; budgetPolicy: string; limits: { maxToolCalls: number; maxEvidenceChars: number; maxQuestionChars: number };
  availability: "AVAILABLE" | "NOT_IMPLEMENTED"; unavailableReason: string | null; sampleQuestions: readonly string[];
}
const MODEL = "An APPROVED, PRICED model routed by an administrator for the INTEGRATION_DIAGNOSIS task (Stage 10.6 router), reached through the user's own enabled AI connection.";
const BUDGET = "Stage 10.6 per-user and platform AI budgets: the worst case is reserved before the call and reconciled after it.";
const LIMITS = { maxToolCalls: 10, maxEvidenceChars: 8000, maxQuestionChars: 500 };
const base = { version: "1.0.0", requiredPermissions: ["integrations:read", "integrations:configure"], tasks: ["INTEGRATION_DIAGNOSIS"] as const, outputSchema: "integration-diagnosis/1" as const, modelRequirements: MODEL, budgetPolicy: BUDGET, limits: LIMITS, availability: "AVAILABLE" as const, unavailableReason: null };
const connTools = (p: ToolProvider, extra: ToolStep[] = []): ToolStep[] => [{ tool: "get_provider_capabilities", provider: p }, { tool: "get_connection_status", provider: p }, { tool: "get_health_history" }, { tool: "get_recent_errors" }, ...extra, { tool: "get_audit_summary" }];
const ai = (p: "openai" | "anthropic" | "openrouter", name: string): ExpertAgent => ({ ...base, id: `${p}-expert`, name, category: "AI_INFRASTRUCTURE", providerId: p,
  capabilities: ["Connection and key status", "Model catalogue and approval state", "Whether this provider can serve routed tasks", "Recent failures"], tools: connTools(p, [{ tool: "get_model_catalogue", provider: p }, { tool: "get_model_approval_status", provider: p }, { tool: "get_ai_routing" }]),
  contextRequirements: ["connection status", "model catalogue", "routing"], sampleQuestions: [`Is my ${name.replace(" Expert", "")} connection working?`, "Which models can my tasks use?"] });

export const EXPERT_AGENTS: readonly ExpertAgent[] = [
  { ...base, id: "kite-expert", name: "Kite Expert", category: "MARKET_DATA", providerId: "kite", capabilities: ["Authentication and daily token state", "Deployment feed status and data age", "Connection test failures"], tools: [{ tool: "get_provider_status", provider: "kite-market-data" }, ...connTools("kite")], contextRequirements: ["deployment status", "connection status", "last test", "recent errors"], sampleQuestions: ["Why is my Kite connection failing?", "Is Kite data fresh?"] },
  { ...base, id: "dhan-expert", name: "Dhan Expert", category: "MARKET_DATA", providerId: "dhan", capabilities: ["Authentication state", "Account/token validity as tested", "Option-chain import status"], tools: [{ tool: "get_provider_status", provider: "dhan-option-chain" }, ...connTools("dhan")], contextRequirements: ["connection status", "last test", "recent errors"], sampleQuestions: ["Is my Dhan connection authenticated?"] },
  { ...base, id: "upstox-expert", name: "Upstox Expert", category: "MARKET_DATA", providerId: null, capabilities: [], tools: [], contextRequirements: [], sampleQuestions: [], availability: "NOT_IMPLEMENTED", unavailableReason: "TWINS has no Upstox adapter: there is no connection, status or data to diagnose." },
  { ...base, id: "apify-expert", name: "Apify Expert", category: "NEWS_RESEARCH", providerId: "apify", capabilities: ["Actor approvals and caps", "Run history and failures", "Budget blocks (per user and platform)", "Token state"], tools: connTools("apify", [{ tool: "get_approval_status" }, { tool: "get_collection_runs" }, { tool: "get_ingestion_stats" }, { tool: "get_usage_budget" }]), contextRequirements: ["connection", "approvals", "runs", "errors", "budget"], sampleQuestions: ["Why is Apify not collecting data?"] },
  { ...base, id: "news-source-expert", name: "News Source Expert", category: "NEWS_RESEARCH", providerId: "news-feed", capabilities: ["Licence approval state", "Collection runs and rejected items", "Feed reachability failures"], tools: connTools("news-feed", [{ tool: "get_source_licence_status" }, { tool: "get_approval_status" }, { tool: "get_collection_runs" }, { tool: "get_ingestion_stats" }]), contextRequirements: ["licence", "approvals", "runs", "ingest errors"], sampleQuestions: ["Why was this news source rejected?"] },
  { ...base, id: "fred-expert", name: "FRED Expert", category: "NEWS_RESEARCH", providerId: "fred-macro", capabilities: ["Key state", "Tracked series freshness", "Missing values and revisions", "Collection failures"], tools: [{ tool: "get_provider_status", provider: "fred-macro" }, ...connTools("fred-macro", [{ tool: "get_collection_runs" }, { tool: "get_series_freshness" }])], contextRequirements: ["connection", "tracked series", "runs", "observation dates", "errors"], sampleQuestions: ["Is FRED returning outdated observations?"] },
  { ...base, id: "telegram-expert", name: "Telegram Expert", category: "COMMUNICATION", providerId: "telegram-intake", capabilities: ["Bot authentication", "Webhook registration and health", "Accepted, replayed and rejected updates"], tools: [{ tool: "get_provider_status", provider: "telegram-intake" }, ...connTools("telegram-intake", [{ tool: "get_webhook_health" }])], contextRequirements: ["bot status", "webhook state", "intake counters"], sampleQuestions: ["Why is my Telegram webhook not receiving messages?"] },
  { ...base, id: "notification-expert", name: "Notification Expert", category: "COMMUNICATION", providerId: null, capabilities: [], tools: [], contextRequirements: [], sampleQuestions: [], availability: "NOT_IMPLEMENTED", unavailableReason: "TWINS has no external notification provider integration (alerts are in-app only), so there is nothing to diagnose." },
  ai("openai", "OpenAI Expert"), ai("anthropic", "Anthropic Expert"), ai("openrouter", "OpenRouter Expert"),
  { ...base, id: "ai-routing-expert", name: "AI Routing and Budget Expert", category: "AI_INFRASTRUCTURE", providerId: null, capabilities: ["Why an AI request was blocked", "Routing and approval gaps", "Budget consumption"], tools: [{ tool: "get_ai_routing" }, { tool: "get_model_approval_status", provider: "all" }, { tool: "get_usage_budget" }, { tool: "get_ai_rejections" }], contextRequirements: ["routes", "approvals", "budgets", "recent rejections"], sampleQuestions: ["Why was my AI task rejected by the budget controller?", "Which AI provider is available?"] },
];

export function validateAgent(a: ExpertAgent): string[] {
  const e: string[] = [];
  if (!/^[a-z][a-z0-9-]{1,40}$/.test(a.id)) e.push("bad id"); if (!/^\d+\.\d+\.\d+$/.test(a.version)) e.push("bad version"); if (!(AGENT_CATEGORIES as readonly string[]).includes(a.category)) e.push("bad category");
  if (a.tasks.length !== 1 || a.tasks[0] !== "INTEGRATION_DIAGNOSIS") e.push("unsupported task"); if (a.outputSchema !== "integration-diagnosis/1") e.push("bad output schema");
  for (const t of a.tools) if (!TOOL_NAMES.includes(t.tool)) e.push(`unknown tool ${t.tool}`);
  if (a.tools.length > a.limits.maxToolCalls || a.limits.maxToolCalls > 12 || a.limits.maxEvidenceChars > 8000 || a.limits.maxQuestionChars > 500) e.push("limits out of bounds");
  if (a.availability === "AVAILABLE" && a.tools.length === 0) e.push("an available agent needs tools"); if (a.availability === "NOT_IMPLEMENTED" && (a.tools.length > 0 || !a.unavailableReason)) e.push("a not-implemented agent has no tools and states why");
  return e;
}
for (const a of EXPERT_AGENTS) { const e = validateAgent(a); if (e.length) throw new Error(`invalid expert agent ${a.id}: ${e.join(", ")}`); }
export const agentById = (id: unknown): ExpertAgent | undefined => (typeof id === "string" ? EXPERT_AGENTS.find((a) => a.id === id) : undefined);
