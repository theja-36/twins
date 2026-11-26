import type { CatalogueEntry } from "@twins/database";
import { readBoundedText } from "@twins/shared";

/**
 * D49: THE OpenRouter client. OpenRouter is the ONLY external AI gateway of TWINS; this is the only module that speaks to it for inference, discovery and key facts. Written against the official
 * documentation read on 20 November 2026 (models list, chat completions, errors, limits, provider routing, structured outputs, usage accounting):
 *  - GET  /api/v1/models   public catalogue (no key is sent): id, name, created, context_length, architecture.input/output_modalities, pricing.* as USD PER TOKEN strings ("-1" = dynamic router,
 *                          "0" = free variant), top_provider.max_completion_tokens / is_moderated, supported_parameters (tools, response_format, structured_outputs, reasoning, ...), expiration_date.
 *  - GET  /api/v1/key      the key's own facts: limit, limit_reset, limit_remaining, usage_monthly, is_free_tier (wrapped in `data`).
 *  - POST /api/v1/chat/completions  non-streaming only; `usage` is always returned (prompt_tokens, completion_tokens, prompt_tokens_details.cached_tokens, cost in USD); `model` is the model
 *                          actually used; `id` is the generation id; a 200 can still carry an `error` (top level or in choices[0] with finish_reason "error").
 *  - GET  /api/v1/generation?id=gen-...  (D50) one generation's own accounting: total_cost (USD), native_tokens_cached; used to replace an ESTIMATED cost with OpenRouter's actual one.
 * Errors are classified, not just counted: a rate limit, a provider outage, a malformed answer, a budget refusal (ours), an invalid input, a key problem and a missing model each lead to a different
 * decision (retry the same model, use the approved fallback, or stop). The key travels only in the Authorization header and never appears in a result, an error or a log.
 * Privacy: every completion asks OpenRouter to route only to providers that do not collect data (`provider.data_collection: "deny"`, the platform default) and, when the owner turns it on, only to
 * zero-data-retention endpoints. OpenRouter's own MODEL fallback (`models`) is NEVER used: TWINS alone decides which approved model is called. No user identifier is ever sent.
 */
export const OPENROUTER_API = "https://openrouter.ai/api/v1";
export const MODEL_ID = /^(?!.*\/\/)[A-Za-z0-9][A-Za-z0-9._:/@-]{0,159}$/;
export type FailureClass = "RATE_LIMIT" | "PROVIDER_OUTAGE" | "TIMEOUT" | "NETWORK" | "MALFORMED_RESPONSE" | "INVALID_INPUT" | "AUTH" | "CREDITS" | "MODEL_UNAVAILABLE" | "CONTENT_FILTER";
/** `billed`: NO = refused before any work (safe to retry or fall back without counting it); MAYBE = the request may have been processed and billed (its worst case stays counted until reconciled). */
export interface OrFailure { ok: false; failure: FailureClass; status: number | null; retryAfterMs: number | null; billed: "NO" | "MAYBE"; detail: string | null }
export interface OrCompletion { text: string; inputTokens: number | null; outputTokens: number | null; cachedTokens: number | null; costUsd: number | null; model: string | null; upstreamProvider: string | null; generationId: string | null; finishReason: string | null }
/** D50: one generation's accounting as OpenRouter reports it (GET /generation). */
export interface OrGeneration { id: string; totalCostUsd: number; cachedTokens: number | null; promptTokens: number | null; completionTokens: number | null; model: string | null }
export const GENERATION_ID = /^[A-Za-z0-9_-]{4,128}$/;
export interface OrKeyFacts { limitUsd: number | null; limitReset: string | null; limitRemainingUsd: number | null; usageMonthlyUsd: number | null; freeTier: boolean | null }
export interface OrPrivacy { dataCollectionDeny: boolean; zeroDataRetention: boolean }
type Ok<T> = { ok: true; value: T };

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown, max = 200): string | null => (typeof v === "string" && v.length > 0 ? v.slice(0, max) : null);
const posInt = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v > 0 && v < 1e9 ? v : null);
const count = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 1e9 ? v : null);
const money = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 1e7 ? v : null);
const MODALITY = /^[a-z_]{1,30}$/, PARAM = /^[a-z_]{1,40}$/, PROVIDER_NAME = /^[A-Za-z0-9 ._/()-]{1,80}$/;
const modalities = (v: unknown): string[] => (Array.isArray(v) ? v.filter((m): m is string => typeof m === "string" && MODALITY.test(m)).slice(0, 12) : []);
/** USD per TOKEN (decimal string) -> USD per MILLION tokens. Anything else (incl. the "-1" dynamic-router sentinel) is UNKNOWN (null), never 0. */
export const perMTok = (v: unknown): number | null => { if (typeof v !== "string" || !/^\d+(\.\d+)?(e-?\d+)?$/i.test(v.trim())) return null; const n = Number(v) * 1e6; return Number.isFinite(n) && n >= 0 ? Math.round(n * 1e6) / 1e6 : null; };
const perUnit = (v: unknown): number | null => { if (typeof v !== "string" || !/^\d+(\.\d+)?(e-?\d+)?$/i.test(v.trim())) return null; const n = Number(v); return Number.isFinite(n) && n >= 0 && n < 100 ? n : null; };

/** The capabilities TWINS keeps for one model: only what the catalogue itself says. */
export interface ModelCapabilities { supported_parameters: string[]; tools: boolean; structuredOutputs: boolean; jsonMode: boolean; reasoning: boolean; moderated: boolean | null; free: boolean; created: number | null; requestPriceUsd: number | null; expiresOn: string | null }
export function capabilitiesOf(c: Record<string, unknown>): ModelCapabilities {
  const sp = Array.isArray(c["supported_parameters"]) ? (c["supported_parameters"] as unknown[]).filter((s): s is string => typeof s === "string") : [];
  return { supported_parameters: sp, tools: c["tools"] === true || sp.includes("tools"), structuredOutputs: c["structuredOutputs"] === true || sp.includes("structured_outputs"), jsonMode: c["jsonMode"] === true || sp.includes("response_format") || sp.includes("structured_outputs"), reasoning: c["reasoning"] === true || sp.includes("reasoning") || sp.includes("include_reasoning"),
    moderated: typeof c["moderated"] === "boolean" ? c["moderated"] : null, free: c["free"] === true, created: typeof c["created"] === "number" ? c["created"] : null, requestPriceUsd: typeof c["requestPriceUsd"] === "number" ? c["requestPriceUsd"] : null, expiresOn: typeof c["expiresOn"] === "string" ? c["expiresOn"] : null };
}

/** Parses ONE page of GET /models. Entries that are not valid are dropped (counted), never repaired. */
export function parseModels(body: unknown): { entries: CatalogueEntry[]; dropped: number; complete: boolean } | null {
  const b = rec(body), d = b?.["data"]; if (!b || !Array.isArray(d)) return null;
  const entries: CatalogueEntry[] = []; let dropped = 0;
  for (const m of d.slice(0, 3000)) {
    const x = rec(m), id = str(x?.["id"], 160); if (!x || !id || !MODEL_ID.test(id)) { dropped++; continue; }
    const arch = rec(x["architecture"]), pr = rec(x["pricing"]), top = rec(x["top_provider"]), pIn = perMTok(pr?.["prompt"]), pOut = perMTok(pr?.["completion"]);
    const sp = Array.isArray(x["supported_parameters"]) ? x["supported_parameters"].filter((s): s is string => typeof s === "string" && PARAM.test(s)).slice(0, 40) : [];
    const free = id.endsWith(":free") || (pIn === 0 && pOut === 0), exp = str(x["expiration_date"], 30);
    const caps: Record<string, unknown> = { supported_parameters: sp, tools: sp.includes("tools"), structuredOutputs: sp.includes("structured_outputs"), jsonMode: sp.includes("response_format") || sp.includes("structured_outputs"), reasoning: sp.includes("reasoning") || sp.includes("include_reasoning"),
      moderated: typeof top?.["is_moderated"] === "boolean" ? top["is_moderated"] : null, free, created: typeof x["created"] === "number" && Number.isInteger(x["created"]) && x["created"] > 0 && x["created"] < 1e11 ? x["created"] : null, requestPriceUsd: perUnit(pr?.["request"]), expiresOn: exp && /^\d{4}-\d{2}-\d{2}/.test(exp) ? exp.slice(0, 10) : null };
    entries.push({ modelId: id, displayName: str(x["name"]) ?? id, lifecycle: exp ? "expiring" : null, contextWindow: posInt(x["context_length"]) ?? posInt(top?.["context_length"]), maxOutputTokens: posInt(top?.["max_completion_tokens"]), inputModalities: modalities(arch?.["input_modalities"]), outputModalities: modalities(arch?.["output_modalities"]), capabilities: caps,
      price: pIn !== null && pOut !== null ? { inputPerMTok: pIn, outputPerMTok: pOut } : null });
  }
  const links = rec(b["links"]); return { entries, dropped, complete: !(links && typeof links["next"] === "string" && links["next"].length > 0) };
}

/** The decision a failure leads to. A failure does not always mean switching model: a bad key, no credits or an invalid request stop everything; a rate limit is retried once on the same model. */
export function failureDecision(f: FailureClass): "RETRY_SAME" | "FALLBACK" | "STOP" {
  switch (f) { case "RATE_LIMIT": return "RETRY_SAME"; case "PROVIDER_OUTAGE": case "TIMEOUT": case "NETWORK": case "MALFORMED_RESPONSE": case "MODEL_UNAVAILABLE": return "FALLBACK"; default: return "STOP"; }
}
/** HTTP status + OpenRouter error metadata -> failure class. 402 is a credit problem unless OpenRouter says it is its own in-flight budget (then it is a wait-and-retry limit). */
export function classifyStatus(status: number, meta: Record<string, unknown> | null): { failure: FailureClass; billed: "NO" | "MAYBE" } {
  const type = typeof meta?.["error_type"] === "string" ? (meta["error_type"] as string) : "", source = typeof meta?.["limit_source"] === "string" ? (meta["limit_source"] as string) : "";
  if (status === 400 || status === 413 || status === 422) return { failure: "INVALID_INPUT", billed: "NO" };
  if (status === 401) return { failure: "AUTH", billed: "NO" };
  if (status === 402) return source === "openrouter_in_flight_budget" ? { failure: "RATE_LIMIT", billed: "NO" } : { failure: "CREDITS", billed: "NO" };
  if (status === 403) return { failure: type === "content_policy_violation" || meta?.["flagged_input"] !== undefined || meta?.["reasons"] !== undefined ? "CONTENT_FILTER" : "AUTH", billed: "NO" };
  if (status === 404) return { failure: "MODEL_UNAVAILABLE", billed: "NO" };
  if (status === 408) return { failure: "TIMEOUT", billed: "MAYBE" };
  if (status === 429) return { failure: "RATE_LIMIT", billed: "NO" };
  if (status === 503) return { failure: "PROVIDER_OUTAGE", billed: "NO" }; // no provider meets the routing requirements: nothing ran
  return { failure: "PROVIDER_OUTAGE", billed: "MAYBE" }; // 500, 502, 524, 529 and anything else: the model may have run
}

export interface OpenRouterClientOptions { fetch?: typeof fetch; signal?: AbortSignal }
export function createOpenRouterClient(o: OpenRouterClientOptions = {}) {
  const doFetch = o.fetch ?? fetch;
  async function call(path: string, init: { method: "GET" | "POST"; key: string | null; body?: unknown; signal?: AbortSignal; maxBytes?: number }): Promise<Ok<Record<string, unknown>> | OrFailure> {
    let res: Response;
    const signal = init.signal ?? o.signal;
    try {
      res = await doFetch(`${OPENROUTER_API}${path}`, { method: init.method, redirect: "error", headers: { accept: "application/json", ...(init.key ? { authorization: `Bearer ${init.key}` } : {}), ...(init.body !== undefined ? { "content-type": "application/json" } : {}) }, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}), ...(signal ? { signal } : {}) });
    } catch (e) { const aborted = signal?.aborted || (e as { name?: string })?.name === "AbortError"; return { ok: false, failure: aborted ? "TIMEOUT" : "NETWORK", status: null, retryAfterMs: null, billed: init.method === "POST" ? "MAYBE" : "NO", detail: null }; }
    const ra = Number(res.headers.get("retry-after")), retryAfterMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 10_000) : null;
    const raw = await readBoundedText(res, init.maxBytes ?? 8_000_000);
    if (!raw.ok) return { ok: false, failure: raw.reason === "too_large" ? "MALFORMED_RESPONSE" : "NETWORK", status: res.status, retryAfterMs: null, billed: init.method === "POST" ? "MAYBE" : "NO", detail: null };
    let j: Record<string, unknown> | null = null; try { j = rec(JSON.parse(raw.text)); } catch { j = null; }
    if (res.status < 200 || res.status >= 300) { const err = rec(j?.["error"]), c = classifyStatus(res.status, rec(err?.["metadata"])); return { ok: false, ...c, status: res.status, retryAfterMs, detail: typeof (rec(err?.["metadata"])?.["error_type"]) === "string" ? String(rec(err?.["metadata"])?.["error_type"]).slice(0, 60) : null }; }
    if (!j) return { ok: false, failure: "MALFORMED_RESPONSE", status: res.status, retryAfterMs: null, billed: init.method === "POST" ? "MAYBE" : "NO", detail: "not_json" };
    return { ok: true, value: j };
  }
  return {
    /** The public catalogue: NO key is sent (OpenRouter documents it as public), so discovery never exposes the key. */
    async models(signal?: AbortSignal): Promise<Ok<{ entries: CatalogueEntry[]; dropped: number; complete: boolean }> | OrFailure> {
      const r = await call("/models", { method: "GET", key: null, ...(signal ? { signal } : {}) }); if (!r.ok) return r;
      const p = parseModels(r.value); return p ? { ok: true, value: p } : { ok: false, failure: "MALFORMED_RESPONSE", status: 200, retryAfterMs: null, billed: "NO", detail: "no_data_array" };
    },
    /** The key's own facts (limit, its reset period, what remains, this month's usage). Proves the key; the numbers are OpenRouter's, shown as such. */
    async key(apiKey: string, signal?: AbortSignal): Promise<Ok<OrKeyFacts> | OrFailure> {
      const r = await call("/key", { method: "GET", key: apiKey, maxBytes: 200_000, ...(signal ? { signal } : {}) }); if (!r.ok) return r;
      const d = rec(r.value["data"]) ?? r.value;
      if (!(typeof d["usage"] === "number" || d["limit"] === null || typeof d["limit"] === "number")) return { ok: false, failure: "MALFORMED_RESPONSE", status: 200, retryAfterMs: null, billed: "NO", detail: "no_key_facts" };
      const reset = typeof d["limit_reset"] === "string" && /^[a-z_]{1,20}$/.test(d["limit_reset"]) ? d["limit_reset"] : null;
      return { ok: true, value: { limitUsd: money(d["limit"]), limitReset: reset, limitRemainingUsd: typeof d["limit_remaining"] === "number" && Number.isFinite(d["limit_remaining"]) ? d["limit_remaining"] : null, usageMonthlyUsd: money(d["usage_monthly"]), freeTier: typeof d["is_free_tier"] === "boolean" ? d["is_free_tier"] : null } };
    },
    /** ONE non-streaming completion. JSON mode is requested where the model supports it (and then only providers that honour it are used). The output text is UNTRUSTED. */
    async complete(apiKey: string, req: { model: string; system: string; prompt: string; maxOutputTokens: number; jsonMode: boolean; privacy: OrPrivacy; signal?: AbortSignal }): Promise<Ok<OrCompletion> | OrFailure> {
      if (!MODEL_ID.test(req.model) || req.maxOutputTokens < 1 || req.maxOutputTokens > 4000) return { ok: false, failure: "INVALID_INPUT", status: null, retryAfterMs: null, billed: "NO", detail: "bad_request" };
      const body = { model: req.model, stream: false, temperature: 0, max_tokens: req.maxOutputTokens, messages: [{ role: "system", content: req.system }, { role: "user", content: req.prompt }],
        ...(req.jsonMode ? { response_format: { type: "json_object" } } : {}),
        provider: { data_collection: req.privacy.dataCollectionDeny ? "deny" : "allow", ...(req.privacy.zeroDataRetention ? { zdr: true } : {}), require_parameters: req.jsonMode, allow_fallbacks: true } };
      const r = await call("/chat/completions", { method: "POST", key: apiKey, body, maxBytes: 2_000_000, ...(req.signal ? { signal: req.signal } : {}) }); if (!r.ok) return r;
      const v = r.value, top = rec(v["error"]), ch = Array.isArray(v["choices"]) ? rec(v["choices"][0]) : null, chErr = rec(ch?.["error"]), u = rec(v["usage"]);
      if (top || chErr || ch?.["finish_reason"] === "error") { const e = top ?? chErr, code = typeof e?.["code"] === "number" ? (e["code"] as number) : 502, c = classifyStatus(code, rec(e?.["metadata"])); return { ok: false, failure: c.failure, status: 200, retryAfterMs: null, billed: "MAYBE", detail: "error_in_body" }; }
      const msg = rec(ch?.["message"]);
      if (ch?.["finish_reason"] === "content_filter" || typeof msg?.["refusal"] === "string") return { ok: false, failure: "CONTENT_FILTER", status: 200, retryAfterMs: null, billed: "MAYBE", detail: "refused" };
      if (!msg || typeof msg["content"] !== "string") return { ok: false, failure: "MALFORMED_RESPONSE", status: 200, retryAfterMs: null, billed: "MAYBE", detail: "no_message" };
      const meta = rec(v["openrouter_metadata"]), prov = str(v["provider"], 80) ?? str(meta?.["provider_name"], 80), model = str(v["model"], 160);
      const gen = str(v["id"], 128);
      return { ok: true, value: { text: msg["content"], inputTokens: typeof u?.["prompt_tokens"] === "number" ? u["prompt_tokens"] : null, outputTokens: typeof u?.["completion_tokens"] === "number" ? u["completion_tokens"] : null, cachedTokens: count(rec(u?.["prompt_tokens_details"])?.["cached_tokens"]), costUsd: money(u?.["cost"]),
        model: model && MODEL_ID.test(model) ? model : null, upstreamProvider: prov && PROVIDER_NAME.test(prov) ? prov : null, generationId: gen && GENERATION_ID.test(gen) ? gen : null, finishReason: str(ch?.["finish_reason"], 30) } };
    },
    /** D50: OpenRouter's own accounting for ONE generation (GET /generation, with the key). A generation that is not (yet) available answers MODEL_UNAVAILABLE (404); nothing is assumed. */
    async generation(apiKey: string, id: string, signal?: AbortSignal): Promise<Ok<OrGeneration> | OrFailure> {
      if (!GENERATION_ID.test(id)) return { ok: false, failure: "INVALID_INPUT", status: null, retryAfterMs: null, billed: "NO", detail: "bad_id" };
      const r = await call(`/generation?${new URLSearchParams({ id }).toString()}`, { method: "GET", key: apiKey, maxBytes: 200_000, ...(signal ? { signal } : {}) }); if (!r.ok) return r;
      const d = rec(r.value["data"]); const cost = money(d?.["total_cost"]);
      if (!d || cost === null || str(d["id"], 128) !== id) return { ok: false, failure: "MALFORMED_RESPONSE", status: 200, retryAfterMs: null, billed: "NO", detail: "no_generation_cost" };
      const model = str(d["model"], 160);
      return { ok: true, value: { id, totalCostUsd: cost, cachedTokens: count(d["native_tokens_cached"]), promptTokens: count(d["tokens_prompt"]), completionTokens: count(d["tokens_completion"]), model: model && MODEL_ID.test(model) ? model : null } };
    },
  };
}
