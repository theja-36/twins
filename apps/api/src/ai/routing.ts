import type { AiModelRow } from "@twins/database";
import { capabilitiesOf } from "./openrouter.js";

/**
 * D49: the central routing POLICY, as pure functions (no I/O). Model ids are NEVER assumed: the directive names model FAMILIES, the live catalogue supplies the ids and prices, and only models
 * the platform owner APPROVED can be assigned. A recommendation is never applied silently.
 */
export const GATEWAY_PROVIDER = "openrouter" as const;
export const FAMILIES = {
  DEEPSEEK_FLASH: { label: "DeepSeek Flash", role: "primary", test: (id: string, name: string) => /^deepseek\//i.test(id) && /flash/i.test(`${id} ${name}`) },
  QWEN_FLASH: { label: "Qwen Flash", role: "secondary", test: (id: string, name: string) => /^qwen\//i.test(id) && /flash/i.test(`${id} ${name}`) },
  GEMINI_FLASH_LITE: { label: "Gemini Flash Lite", role: "specialised (only if approved)", test: (id: string, name: string) => /^google\/gemini/i.test(id) && /flash[- ]lite/i.test(`${id} ${name}`) },
  DEEPSEEK_PRO: { label: "DeepSeek Pro", role: "escalation", test: (id: string, name: string) => /^deepseek\//i.test(id) && /(^|[^a-z])pro([^a-z]|$)/i.test(`${id} ${name}`) },
} as const;
export type Family = keyof typeof FAMILIES;
/**
 * Variants never recommended automatically (the owner may still approve and assign one by hand): asynchronous ":batch" endpoints, free endpoints, and specialised models (vision, image, audio,
 * speech, coding, omni, embeddings, guards) that are not general text models for TWINS's agents. Found on the live catalogue of 20 Nov 2026 (e.g. deepseek-v4.1-flash-1017:batch).
 */
export const SPECIALISED = /:(batch|free)$|(^|[-/.])(vision|image|audio|tts|coder|omni|embed\w*|guard)([-.:]|$)/i;
export const familyOf = (m: Pick<AiModelRow, "modelId" | "displayName">): Family | null => (SPECIALISED.test(m.modelId) ? null : (Object.keys(FAMILIES) as Family[]).find((f) => FAMILIES[f].test(m.modelId, m.displayName)) ?? null);

/** The directive's initial assignments (section 4), by family: primary / technical fallback (the "secondary") / quality escalation. */
export interface Assignment { primary: Family; fallback: Family | null; escalation: Family | null }
export const DIRECTIVE_ASSIGNMENTS: Readonly<Record<string, Assignment>> = {
  TELEGRAM_EXTRACTION: { primary: "DEEPSEEK_FLASH", fallback: "QWEN_FLASH", escalation: "DEEPSEEK_PRO" },
  SIGNAL_CLASSIFICATION: { primary: "DEEPSEEK_FLASH", fallback: "QWEN_FLASH", escalation: "DEEPSEEK_PRO" },
  NEWS_CLASSIFICATION: { primary: "DEEPSEEK_FLASH", fallback: "QWEN_FLASH", escalation: "DEEPSEEK_PRO" },
  NEWS_SUMMARY: { primary: "DEEPSEEK_FLASH", fallback: "QWEN_FLASH", escalation: "DEEPSEEK_PRO" },
  SENTIMENT: { primary: "DEEPSEEK_FLASH", fallback: null, escalation: null },
  RESEARCH_SUMMARY: { primary: "DEEPSEEK_FLASH", fallback: "DEEPSEEK_PRO", escalation: "DEEPSEEK_PRO" },
  CHALLENGER_EXPLANATION: { primary: "QWEN_FLASH", fallback: "DEEPSEEK_PRO", escalation: "DEEPSEEK_PRO" },
  OPTIONS_EXPLANATION: { primary: "DEEPSEEK_FLASH", fallback: "DEEPSEEK_PRO", escalation: "DEEPSEEK_PRO" },
  LEARNING_EXPLANATION: { primary: "DEEPSEEK_FLASH", fallback: "QWEN_FLASH", escalation: "DEEPSEEK_PRO" },
  GENERAL_ASSISTANT: { primary: "DEEPSEEK_FLASH", fallback: "DEEPSEEK_PRO", escalation: "DEEPSEEK_PRO" },
  INTEGRATION_DIAGNOSIS: { primary: "DEEPSEEK_FLASH", fallback: "DEEPSEEK_PRO", escalation: null },
};
/** Display names of the agents (task categories) the directive lists. */
export const AGENT_LABELS: Readonly<Record<string, string>> = {
  TELEGRAM_EXTRACTION: "Telegram extraction", SIGNAL_CLASSIFICATION: "Signal classification", NEWS_CLASSIFICATION: "News classification", NEWS_SUMMARY: "News summary and entities", SENTIMENT: "Sentiment analysis",
  RESEARCH_SUMMARY: "Research synthesis", CHALLENGER_EXPLANATION: "Independent challenger", OPTIONS_EXPLANATION: "Options research explanation", LEARNING_EXPLANATION: "Learning explanations", GENERAL_ASSISTANT: "Admin assistant",
  INTEGRATION_DIAGNOSIS: "Integration expert", EVENT_EXTRACTION: "Event extraction", MARKET_COMMENTARY: "Market commentary", STRATEGY_EXPLANATION: "Strategy explanation", DECISION_EXPLANATION: "Decision explanation",
};

/** D50: the requesting agents / modules (ai_agent_budgets.agent), with display names. Every AI run names one; an unknown or switched-off agent is refused inside the database. */
export const AGENT_NAMES: Readonly<Record<string, string>> = {
  "telegram-extraction": "Telegram extraction", "signal-classification": "Signal classification", "news-classification": "News classification", "news-summary": "News summary and entities", sentiment: "Sentiment analysis",
  "research-synthesis": "Research synthesis", challenger: "Independent challenger", "options-explanation": "Options research explanation", "learning-explanation": "Learning explanations", "admin-assistant": "Admin assistant",
  workspace: "AI workspace", "integration-expert": "Integration expert", internal: "Internal server tasks",
};

/** Tokens are bounded conservatively from characters (chars/3; real tokenisers give ~chars/4 for English). */
export const tokensFor = (chars: number): number => Math.ceil(chars / 3);
const r8 = (n: number): number => Math.round(n * 1e8) / 1e8;
/** Worst case of ONE request: the whole prompt at the input price + the whole output allowance at the output price + any per-request fee. Null = UNKNOWN price = cannot be bounded = never called. */
export function worstCaseUsd(m: Pick<AiModelRow, "inputPricePerMTok" | "outputPricePerMTok"> & { capabilities?: Record<string, unknown> }, promptChars: number, maxOut: number): number | null {
  if (m.inputPricePerMTok === null || m.outputPricePerMTok === null) return null;
  const fee = m.capabilities ? capabilitiesOf(m.capabilities).requestPriceUsd ?? 0 : 0;
  return r8((tokensFor(promptChars) * m.inputPricePerMTok + maxOut * m.outputPricePerMTok) / 1e6 + fee);
}

/** Why a model cannot be called for a request right now (null = it can). Every reason is recorded on the run; nothing is skipped silently. */
export function ineligible(m: AiModelRow | null, o: { promptTokens: number; maxOut: number; maxPriceAgeMs: number; now: number }): string | null {
  if (!m) return "NOT_IN_CATALOGUE";
  if (m.provider !== GATEWAY_PROVIDER) return "PROVIDER_RETIRED"; // OpenRouter is the only gateway; direct OpenAI / Anthropic rows are history
  if (m.approval !== "APPROVED") return "MODEL_NOT_APPROVED";
  if (!m.listed) return "MODEL_NOT_LISTED";
  const c = capabilitiesOf(m.capabilities);
  if (c.free) return "FREE_VARIANT_EXCLUDED"; // free endpoints have their own logging and limits; TWINS never routes to them
  if (m.inputPricePerMTok === null || m.outputPricePerMTok === null) return "PRICE_UNKNOWN";
  if (m.priceSource === "PROVIDER_API" && (m.priceVerifiedAt === null || o.now - Date.parse(m.priceVerifiedAt) > o.maxPriceAgeMs)) return "PRICE_STALE";
  if (m.inputModalities.length && !m.inputModalities.includes("text")) return "NO_TEXT_INPUT";
  if (m.outputModalities.length && !m.outputModalities.includes("text")) return "NO_TEXT_OUTPUT";
  if (m.contextWindow !== null && o.promptTokens + o.maxOut > m.contextWindow) return "CONTEXT_TOO_SMALL";
  if (m.maxOutputTokens !== null && o.maxOut > m.maxOutputTokens) return "OUTPUT_LIMIT_TOO_SMALL";
  return null;
}

/** Observed behaviour of one model over a recent window (from the usage ledger): attempts that reached the provider, valid answers, invalid answers, failures, mean latency. */
export interface ModelHealth { attempts: number; ok: number; invalid: number; failed: number; meanLatencyMs: number | null; lastFailure: string | null }
export type HealthState = "HEALTHY" | "DEGRADED" | "FAILING" | "UNKNOWN" | "UNAVAILABLE";
export function healthState(m: Pick<AiModelRow, "listed">, h: ModelHealth | undefined): HealthState {
  if (!m.listed) return "UNAVAILABLE";
  if (!h || h.attempts < 3) return "UNKNOWN";
  const success = h.ok / h.attempts; return success >= 0.9 ? "HEALTHY" : success >= 0.6 ? "DEGRADED" : "FAILING";
}

/**
 * Model EVALUATION for one family and task: never on price alone. Each eligible model gets a score from compatibility (structured output, context), JSON reliability (observed share of valid
 * answers), availability (observed success), latency and price relative to the family. Unknown behaviour is neither rewarded nor punished hard (neutral defaults).
 */
export interface Evaluation { modelId: string; displayName: string; family: Family; approved: boolean; score: number; parts: { compatibility: number; reliability: number; availability: number; latency: number; price: number }; worstCaseUsd: number | null; reasons: string[]; excluded: string | null }
export function evaluateFamily(models: readonly AiModelRow[], family: Family, health: ReadonlyMap<string, ModelHealth>, need: { promptTokens: number; maxOut: number; maxPriceAgeMs: number; now: number }): Evaluation[] {
  const pool = models.filter((m) => m.provider === GATEWAY_PROVIDER && familyOf(m) === family);
  const priced = pool.map((m) => worstCaseUsd(m, need.promptTokens * 3, need.maxOut)).filter((x): x is number => x !== null), cheapest = priced.length ? Math.min(...priced) : null;
  const out = pool.map((m): Evaluation => {
    const why = ineligible({ ...m, approval: "APPROVED" }, need), c = capabilitiesOf(m.capabilities), h = health.get(m.modelId), wc = worstCaseUsd(m, need.promptTokens * 3, need.maxOut), reasons: string[] = [];
    const compatibility = (c.structuredOutputs ? 1 : c.jsonMode ? 0.9 : 0.5) * (m.contextWindow === null ? 0.8 : 1); if (!c.jsonMode) reasons.push("no JSON mode: answers rely on the prompt alone");
    const answered = h ? h.ok + h.invalid : 0, reliability = answered >= 3 ? h!.ok / answered : 0.7; if (answered >= 3 && reliability < 0.9) reasons.push(`valid JSON in ${Math.round(reliability * 100)}% of answers`);
    const availability = !m.listed ? 0 : h && h.attempts >= 3 ? (h.ok + h.invalid) / h.attempts : 0.8; if (h && h.attempts >= 3 && availability < 0.9) reasons.push(`answered ${Math.round(availability * 100)}% of requests`);
    const latency = h?.meanLatencyMs == null ? 0.7 : Math.max(0, Math.min(1, 1 - (h.meanLatencyMs - 2000) / 28000)); if (h?.meanLatencyMs != null && h.meanLatencyMs > 10000) reasons.push(`slow: ${Math.round(h.meanLatencyMs / 1000)} s on average`);
    const price = wc === null || cheapest === null ? 0 : wc <= 0 ? 0 : Math.min(1, cheapest / wc);
    const score = Math.round((0.25 * compatibility + 0.25 * reliability + 0.2 * availability + 0.1 * latency + 0.2 * price) * 1000) / 1000;
    return { modelId: m.modelId, displayName: m.displayName, family, approved: m.approval === "APPROVED", score: why ? 0 : score, parts: { compatibility, reliability, availability, latency, price }, worstCaseUsd: wc, reasons, excluded: why };
  });
  return out.sort((a, b) => (a.excluded ? 1 : 0) - (b.excluded ? 1 : 0) || b.score - a.score || (a.worstCaseUsd ?? 1e9) - (b.worstCaseUsd ?? 1e9) || ((capabilitiesOf(pool.find((p) => p.modelId === b.modelId)!.capabilities).created ?? 0) - (capabilitiesOf(pool.find((p) => p.modelId === a.modelId)!.capabilities).created ?? 0)) || a.modelId.localeCompare(b.modelId));
}
