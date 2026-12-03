import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { parseStructured, PlatformError, untrusted } from "@twins/types";
import {
  aiAgentBudgetSpend, aiAgentSpend, aiBudgetUsage, aiMonthlyHistory, aiPlatformBreakdown, aiPolicyHistory, aiRecentRequests, aiReconcileActual, aiReconcileCandidates, aiSpendSummary, aiUsageAnalytics, aiUserBreakdown, createAiUsageStore, finishAiRun,
  getAiBudgetPolicy, getAiGatewayState, getAiModel, listAiAgentBudgets, listAiModels, listAiRoutes, listAiRuns, listIntegrationInstances, markAiModelSuccess, markAiModelUnlisted, recordAiCatalogueRefresh, recordAiKeyCheck, reserveAiBudgetPolicy,
  setAiModelApproval, setAiModelPrice, setAiOverride, setAiPaused, settleAiBudget, startAiRun, updateAiAgentBudget, updateAiBudgetPolicy, updateAiRoute, upsertAiCatalogue,
  type AiBudgetPolicy, type AiBudgetPolicyInput, type AiModelRow, type AiRouteRow, type AiRunRow, type ModelRef,
} from "@twins/database";
import type { EnvelopeCipher } from "../integrations/secretCipher.js";
import { AiGateway, type GatewayStatus } from "./gateway.js";
import { createOpenRouterClient, failureDecision, MODEL_ID, type FailureClass, type OrCompletion } from "./openrouter.js";
import { evaluateQuality, type QualityResult } from "./quality.js";
import { fenceUntrusted, redactForAi } from "./redact.js";
import { AGENT_LABELS, AGENT_NAMES, DIRECTIVE_ASSIGNMENTS, evaluateFamily, FAMILIES, GATEWAY_PROVIDER, healthState, ineligible, tokensFor, worstCaseUsd, type Family, type ModelHealth } from "./routing.js";
import { AI_TASKS, TASK_SPECS, isAiTask, renderPrompt, type AiTask } from "./tasks.js";
import { hasTelegramEvidence, isTelegramSourcedTask, TELEGRAM_AI_BLOCK, TELEGRAM_AI_MESSAGE, TELEGRAM_AI_REASON } from "./telegramGate.js";

export { worstCaseUsd };
type Db = Parameters<typeof listAiModels>[0] & { execute: (q: unknown) => Promise<unknown> };
export interface AiServiceDeps { db: Db; cipher: EnvelopeCipher; env?: Record<string, string | undefined>; fetch?: typeof fetch; now?: () => Date; liveRate?: { max: number; windowMs: number }; sleep?: (ms: number) => Promise<void> }
const KEY = /^[A-Za-z0-9_.:-]{8,128}$/, UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, AGENT = /^[a-z][a-z0-9-]{1,40}$/;
const bad = (m: string, d?: string[]): PlatformError => new PlatformError("VALIDATION", m, d);
/** The database guard's refusal (insufficient_privilege) is answered as FORBIDDEN-as-not-found; anything else is a real error and is not hidden. */
const refused = (e: unknown): boolean => { const c = (e as { code?: string; cause?: { code?: string } })?.cause?.code ?? (e as { code?: string })?.code; return c === "42501"; };
const r8 = (n: number): number => Math.round(n * 1e8) / 1e8;
const sha = (s: string): string => createHash("sha256").update(s).digest("hex");
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
class Window { private readonly hits = new Map<string, number[]>(); constructor(private readonly max: number, private readonly windowMs: number, private readonly now: () => number) {} allow(k: string): boolean { const t = this.now(), l = (this.hits.get(k) ?? []).filter((x) => t - x < this.windowMs); if (l.length >= this.max) { this.hits.set(k, l); return false; } l.push(t); this.hits.set(k, l); return true; } }
/** D50: the alert levels come from the policy (warning, critical, the hard limit at 100% of it). */
export const alertLevels = (p: Pick<AiBudgetPolicy, "warnPct" | "criticalPct">): number[] => [p.warnPct, p.criticalPct, 100];
/** Share of the month's hard limit committed, in %. Less than a hundredth of a cent left counts as 100% (no request can fit any more: the hard stop is in force). */
export const exhaustedPct = (ceilingUsd: number, committedUsd: number): number => (ceilingUsd <= 0 || ceilingUsd - committedUsd < 0.0001 ? 100 : (committedUsd / ceilingUsd) * 100);
/** The calendar month (UTC) of a time, as YYYY-MM-01. */
export const monthOf = (d: Date): string => `${d.toISOString().slice(0, 7)}-01`;
/**
 * D50 ACCOUNTING POLICY (periods): every period (UTC day, Monday-start UTC week, UTC calendar month) counts a request by the time its budget was RESERVED, i.e. when the request started. Settling,
 * failing, being released or being reconciled later changes the request's AMOUNT in that period, never its period: a request reserved at 23:59 UTC on the 31st and settled at 00:01 on the 1st
 * belongs to the old month. While in flight it counts at its reserved worst case; settled, at OpenRouter's actual cost (else the estimate) plus anything uncertain; released, at zero. One
 * reservation = one period of each kind, so nothing is counted in two months. The in-flight limit is a rolling 15 minutes and ignores the reset; a week that began last month still counts that
 * week's days. An override belongs to one calendar month. The database applies the same rule (twins_ai_reserve_policy, twins_ai_spend_summary, twins_ai_monthly_history).
 */
/** D50: THE monthly hard limit in USD: budget x hard limit % plus the owner's override when it is for this calendar month (UTC). The database computes the same figure inside the reservation. */
export const hardLimitUsd = (p: Pick<AiBudgetPolicy, "monthlyTotalUsd" | "hardLimitPct" | "overrideUsd" | "overrideMonth">, now: Date): number => r8((p.monthlyTotalUsd * p.hardLimitPct) / 100 + (p.overrideUsd !== null && p.overrideMonth === monthOf(now) ? p.overrideUsd : 0));
const failureOutcome = (f: FailureClass): string => (f === "TIMEOUT" ? "TIMEOUT" : f === "RATE_LIMIT" ? "RATE_LIMITED" : "PROVIDER_ERROR");
const errorKindOf = (f: FailureClass): string => (f === "RATE_LIMIT" ? "RATE_LIMIT" : f === "TIMEOUT" ? "TIMEOUT" : f === "AUTH" || f === "CREDITS" ? "AUTH" : f === "PROVIDER_OUTAGE" || f === "MALFORMED_RESPONSE" ? "SERVER" : "CLIENT");
export interface RunResult { run: AiRunRow; created: boolean; escalation?: AiRunRow | null }
type Usable = { model: string; m: AiModelRow; worst: number; jsonMode: boolean };
interface ExecOpts { idempotencyKey: string; input: string; evidenceRefs: Array<{ kind: string; id: string }>; evidenceText: string | null; evidenceItems?: number; pick: ModelRef | null; agent: string | null; routeRole?: "PRIMARY" | "ESCALATION"; parentRunId?: string | null }

/**
 * AI governance and THE central AI router (Stage 10.6, rebuilt for D49 "OpenRouter central AI infrastructure").
 * AI Task -> Task Classification -> Model Policy -> Budget Check -> Model Selection -> OpenRouter Request -> Response Validation -> Quality Evaluation -> Optional Escalation -> Evidence Association -> Result.
 *  - ONE gateway: every call goes through THE platform OpenRouter connection (gateway.ts). Direct OpenAI / Anthropic connections are retired; their catalogue rows are history and never routed.
 *  - Routing is DETERMINISTIC and owner-approved: the task's route names a primary, a technical fallback and a quality-escalation model; each must be APPROVED, LISTED, freshly PRICED, fit the
 *    request and its request ceiling, or it is SKIPPED with the reason recorded. Never a silent switch to an unapproved or more expensive model.
 *  - BUDGET: before the first call the worst case of every candidate is reserved atomically in the database against the platform policy (monthly hard stop, weekly, daily, the agent's allowance,
 *    the request ceiling, requests in flight); afterwards it is settled with OpenRouter's reported cost (ACTUAL), never an estimate shown as actual; a call that may have been billed stays counted.
 *  - FAILURES are classified (rate limit -> one retry on the same model; outage / timeout / malformed / unavailable model -> the approved fallback; bad key, no credits, invalid input,
 *    content filter -> stop). QUALITY is separate: a valid but weak answer (or one that broke its shape) may be ESCALATED once, as its own budgeted, linked run.
 *  - The output is stored labelled AI_DERIVED and ADVISORY, with provenance; an answer that fails its closed shape or cites evidence that was not supplied is never accepted.
 * This module has no access to orders, risk limits, sizing, approvals, capital or circuit breakers.
 */
export class AiService {
  private readonly env: Record<string, string | undefined>; private readonly now: () => Date; private readonly live: Window; private readonly sleep: (ms: number) => Promise<void>;
  readonly gateway: AiGateway; private readonly or: ReturnType<typeof createOpenRouterClient>; private lastRefreshTry = 0;
  constructor(private readonly d: AiServiceDeps) {
    this.env = d.env ?? process.env; this.now = d.now ?? (() => new Date()); const r = d.liveRate ?? { max: 20, windowMs: 60_000 }; this.live = new Window(r.max, r.windowMs, () => this.now().getTime());
    this.sleep = d.sleep ?? ((ms) => new Promise((res) => setTimeout(res, ms))); this.gateway = new AiGateway({ db: d.db, cipher: d.cipher }); this.or = createOpenRouterClient(d.fetch ? { fetch: d.fetch } : {});
  }
  private hours(name: string, dflt: number): number { const v = Number(this.env[name]); return Number.isFinite(v) && v > 0 ? v : dflt; }
  /** A provider price older than this is STALE and the model is not called until the catalogue is refreshed (never assume a price stays valid). */
  private get maxPriceAgeMs(): number { return this.hours("TWINS_AI_PRICE_MAX_AGE_HOURS", 72) * 3_600_000; }
  /** The catalogue is refreshed (free, public, no key) when an administrator uses AI and it is older than this. */
  private get refreshAfterMs(): number { return this.hours("TWINS_AI_CATALOGUE_REFRESH_HOURS", 24) * 3_600_000; }
  private audit(actorId: string, eventType: string, entityType: string, entityId: string | null, meta: Record<string, string | number | boolean | null>): Promise<unknown> {
    return this.d.db.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), ${eventType}, ${entityType}, ${entityId}::uuid, 'user', ${actorId}, ${JSON.stringify(meta)}::jsonb)`);
  }
  private limit(userId: string): void { if (!this.live.allow(userId)) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "too many requests, try again shortly", ["rate_limited"]); }
  private async isOwner(userId: string): Promise<boolean> { return rowsOf(await this.d.db.execute(sql`select public.twins_is_super_admin(${userId}::uuid) as s`))[0]?.["s"] === true; }
  private async requireOwner(userId: string): Promise<void> { if (!(await this.isOwner(userId))) throw new PlatformError("FORBIDDEN", "only the platform owner changes AI settings", ["platform_owner_only"]); }

  // ---- catalogue (the dynamic model registry) -----------------------------------------------------------------------------------------------------------------------------
  /** Reads OpenRouter's public catalogue (no key) and upserts it. A complete listing marks models no longer listed (never deleted); approval and administrator prices are never touched. */
  async refreshPlatformCatalogue(userId: string): Promise<{ provider: "openrouter"; models: number; delisted: number; complete: boolean; dropped: number }> {
    this.limit(userId); this.lastRefreshTry = this.now().getTime();
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 20_000);
    let r; try { r = await this.or.models(ac.signal); } finally { clearTimeout(t); }
    if (!r.ok) { await recordAiCatalogueRefresh(this.d.db, userId, { models: null, complete: null, error: r.failure }).catch(() => undefined); await this.audit(userId, "AI_CATALOGUE_REFRESH_FAILED", "ai_gateway", null, { provider: GATEWAY_PROVIDER, code: r.failure }); throw new PlatformError(r.failure === "RATE_LIMIT" || r.failure === "PROVIDER_OUTAGE" || r.failure === "TIMEOUT" || r.failure === "NETWORK" ? "DEPENDENCY_UNAVAILABLE" : "CONFLICT", "OpenRouter's model list could not be read", [r.failure.toLowerCase()]); }
    const out = await upsertAiCatalogue(this.d.db, userId, GATEWAY_PROVIDER, r.value.entries, r.value.complete);
    await recordAiCatalogueRefresh(this.d.db, userId, { models: out.upserted, complete: r.value.complete, error: null }).catch(() => undefined);
    await this.audit(userId, "AI_CATALOGUE_REFRESHED", "ai_gateway", null, { provider: GATEWAY_PROVIDER, models: out.upserted, delisted: out.delisted, complete: r.value.complete, dropped: r.value.dropped });
    return { provider: GATEWAY_PROVIDER, models: out.upserted, delisted: out.delisted, complete: r.value.complete, dropped: r.value.dropped };
  }
  /** The Stage 10.6 per-connection route, kept: it now refreshes THE platform catalogue when the connection named is the platform's OpenRouter connection. */
  async refreshCatalogue(userId: string, instanceId: string) {
    if (!UUID.test(instanceId)) throw bad("invalid id");
    const inst = (await listIntegrationInstances(this.d.db, userId)).find((i) => i.id === instanceId);
    if (!inst) throw new PlatformError("NOT_FOUND", "not found");
    if (inst.providerId !== GATEWAY_PROVIDER) throw new PlatformError("CONFLICT", "OpenRouter is the only AI gateway of TWINS", ["provider_retired"]);
    if (inst.disconnectedAt !== null) throw new PlatformError("CONFLICT", "reconnect the connection first", ["disconnected"]);
    return this.refreshPlatformCatalogue(userId);
  }
  /** Lazy periodic refresh: when an administrator uses AI and the catalogue is older than the refresh age (at most one try every ten minutes). A failure leaves the old catalogue, whose prices then go stale. */
  private async ensureFreshCatalogue(userId: string): Promise<void> {
    const st = await getAiGatewayState(this.d.db, userId), last = st.catalogueRefreshedAt ? Date.parse(st.catalogueRefreshedAt) : 0, now = this.now().getTime();
    if (now - last < this.refreshAfterMs || now - this.lastRefreshTry < 10 * 60_000) return;
    try { await this.refreshPlatformCatalogue(userId); } catch { /* recorded and audited; routing then refuses stale prices */ }
  }
  async models(userId: string) { return listAiModels(this.d.db, userId); }
  async setApproval(adminId: string, provider: unknown, modelId: unknown, approval: unknown, note: unknown) {
    if (typeof provider !== "string" || !["openai", "anthropic", "openrouter"].includes(provider) || typeof modelId !== "string" || !MODEL_ID.test(modelId)) throw bad("unknown model");
    if (approval !== "APPROVED" && approval !== "DISABLED" && approval !== "UNREVIEWED") throw bad("approval must be APPROVED, DISABLED or UNREVIEWED");
    if (approval === "APPROVED" && provider !== GATEWAY_PROVIDER) throw new PlatformError("CONFLICT", "OpenRouter is the only AI gateway: a model of a retired direct provider cannot be approved", ["provider_retired"]);
    const n = note === undefined || note === null || note === "" ? null : typeof note === "string" && note.length <= 500 && !/[\u0000-\u001f]/.test(note) ? note : (() => { throw bad("the note must be plain text of at most 500 characters"); })();
    let r: AiModelRow | null; try { r = await setAiModelApproval(this.d.db, adminId, provider, modelId, approval, n); } catch (e) { if (refused(e)) throw new PlatformError("FORBIDDEN", "only the platform owner approves or disables a model", ["platform_owner_only"]); throw e; }
    if (!r) throw new PlatformError("NOT_FOUND", "not found");
    await this.audit(adminId, `AI_MODEL_${approval}`, "ai_model", null, { provider, model: modelId.slice(0, 120) }); return r;
  }
  async setPrice(adminId: string, provider: unknown, modelId: unknown, input: unknown, output: unknown, reference: unknown, clear: unknown) {
    if (typeof provider !== "string" || !["openai", "anthropic", "openrouter"].includes(provider) || typeof modelId !== "string" || !MODEL_ID.test(modelId)) throw bad("unknown model");
    let p: { inputPerMTok: number; outputPerMTok: number; reference: string } | null = null;
    if (clear !== true) {
      const i = Number(input), o = Number(output); if (!Number.isFinite(i) || i < 0 || i > 1000 || !Number.isFinite(o) || o < 0 || o > 1000) throw bad("prices are USD per million tokens, 0-1000");
      if (typeof reference !== "string" || !/^https:\/\/[^\s]{4,250}$/.test(reference)) throw bad("give the https address of the provider's official pricing page you verified");
      p = { inputPerMTok: i, outputPerMTok: o, reference };
    }
    let r: AiModelRow | null; try { r = await setAiModelPrice(this.d.db, adminId, provider, modelId, p); } catch (e) { if (refused(e)) throw new PlatformError("FORBIDDEN", "only the platform owner records a price", ["platform_owner_only"]); throw e; }
    if (!r) throw new PlatformError("NOT_FOUND", "not found");
    await this.audit(adminId, p ? "AI_MODEL_PRICE_SET" : "AI_MODEL_PRICE_CLEARED", "ai_model", null, { provider, model: modelId.slice(0, 120), input: p?.inputPerMTok ?? null, output: p?.outputPerMTok ?? null }); return r;
  }

  // ---- routing policy ---------------------------------------------------------------------------------------------------------------------------------------------------
  async routes(userId: string) { return listAiRoutes(this.d.db, userId); }
  async setRoute(adminId: string, task: unknown, b: Record<string, unknown>) {
    if (!isAiTask(task)) throw bad("unknown task");
    const cur = (await listAiRoutes(this.d.db, adminId)).find((r) => r.task === task); if (!cur) throw new PlatformError("NOT_FOUND", "not found");
    const pair = (v: unknown, name: string): ModelRef | null | undefined => { if (v === undefined) return undefined; if (v === null) return null; const o = v as Record<string, unknown>; if (typeof o !== "object" || o["provider"] !== GATEWAY_PROVIDER || typeof o["model"] !== "string" || !MODEL_ID.test(o["model"])) throw bad(`invalid ${name}: only OpenRouter models can be routed`, ["provider_retired"]); return { provider: GATEWAY_PROVIDER, model: o["model"] }; };
    if (typeof b["enabled"] !== "boolean") throw bad("enabled must be true or false");
    const primary = pair(b["primary"], "primary") ?? null, fallback = pair(b["fallback"], "fallback") ?? null, escalation = pair(b["escalation"], "escalation"), enabled = b["enabled"] === true;
    const maxOut = Number(b["maxOutputTokens"] ?? cur.maxOutputTokens), timeout = Number(b["timeoutMs"] ?? cur.timeoutMs);
    if (!Number.isInteger(maxOut) || maxOut < 16 || maxOut > 4000 || !Number.isInteger(timeout) || timeout < 1000 || timeout > 120000) throw bad("maxOutputTokens 16-4000, timeoutMs 1000-120000");
    const num = (k: string, lo: number, hi: number, int = false): number | undefined => { if (b[k] === undefined) return undefined; const v = Number(b[k]); if (!Number.isFinite(v) || v < lo || v > hi || (int && !Number.isInteger(v))) throw bad(`${k} must be ${lo}-${hi}`); return v; };
    const monthlyBudgetUsd = num("monthlyBudgetUsd", 0, 10000), maxInputTokens = num("maxInputTokens", 256, 32000, true), qualityMin = num("qualityMin", 0, 1);
    if (b["complex"] !== undefined && typeof b["complex"] !== "boolean") throw bad("complex must be true or false");
    if (enabled && !primary) throw bad("an enabled route needs a primary model");
    if (enabled && isTelegramSourcedTask(task)) throw bad(TELEGRAM_AI_MESSAGE, [TELEGRAM_AI_REASON]); // telegramGate.ts: such a route can be configured but never enabled
    for (const c of [primary, fallback, escalation ?? null]) { if (!c) continue; const m = await getAiModel(this.d.db, adminId, c.provider, c.model); if (!m) throw bad("the model is not in the catalogue", ["unknown_model"]); if (enabled && m.approval !== "APPROVED") throw bad("only APPROVED models can be routed", ["model_not_approved"]); }
    if (primary && fallback && primary.model === fallback.model) throw bad("the fallback must differ from the primary");
    if (primary && escalation && primary.model === escalation.model) throw bad("the escalation model must differ from the primary");
    let r: AiRouteRow | null;
    try { r = await updateAiRoute(this.d.db, adminId, task, { enabled, primary, fallback, maxOutputTokens: maxOut, timeoutMs: timeout, ...(escalation !== undefined ? { escalation } : {}), ...(monthlyBudgetUsd !== undefined ? { monthlyBudgetUsd } : {}), ...(typeof b["complex"] === "boolean" ? { complex: b["complex"] } : {}), ...(maxInputTokens !== undefined ? { maxInputTokens } : {}), ...(qualityMin !== undefined ? { qualityMin } : {}) }); }
    catch (e) { if (refused(e)) throw new PlatformError("FORBIDDEN", "only the platform owner changes task routing", ["platform_owner_only"]); throw e; }
    if (!r) throw new PlatformError("NOT_FOUND", "not found");
    await this.audit(adminId, "AI_ROUTE_UPDATED", "ai_task_route", null, { task, enabled, primary: primary?.model.slice(0, 160) ?? null, fallback: fallback?.model.slice(0, 160) ?? null, escalation: r.escalation?.model.slice(0, 160) ?? null, monthlyBudgetUsd: r.monthlyBudgetUsd, budgetChanged: monthlyBudgetUsd !== undefined && monthlyBudgetUsd !== cur.monthlyBudgetUsd, complex: r.complex, qualityMin: r.qualityMin });
    return r;
  }

  // ---- model health and evaluation ---------------------------------------------------------------------------------------------------------------------------------------
  private async healthMap(userId: string, days = 7): Promise<Map<string, ModelHealth>> {
    const to = this.now(), from = new Date(to.getTime() - days * 86_400_000), rows = await aiUsageAnalytics(this.d.db, userId, { from: from.toISOString(), to: new Date(to.getTime() + 60_000).toISOString(), model: null, task: null });
    const h = new Map<string, ModelHealth & { latSum: number; latN: number }>();
    for (const r of rows) {
      if (r.outcome === "BUDGET_BLOCKED") continue; // never reached the provider
      const x = h.get(r.model) ?? { attempts: 0, ok: 0, invalid: 0, failed: 0, meanLatencyMs: null, lastFailure: null, latSum: 0, latN: 0 };
      x.attempts += r.requests; if (r.outcome === "OK") x.ok += r.requests; else if (r.outcome === "INVALID_OUTPUT") x.invalid += r.requests; else { x.failed += r.requests; x.lastFailure = r.failureClass ?? x.lastFailure; }
      if (r.outcome === "OK" || r.outcome === "INVALID_OUTPUT") { x.latSum += r.latencyMsSum; x.latN += r.requests; }
      h.set(r.model, x);
    }
    return new Map([...h].map(([k, v]) => [k, { attempts: v.attempts, ok: v.ok, invalid: v.invalid, failed: v.failed, meanLatencyMs: v.latN ? Math.round(v.latSum / v.latN) : null, lastFailure: v.lastFailure }]));
  }
  async modelHealth(adminId: string) {
    const [models, h] = await Promise.all([listAiModels(this.d.db, adminId), this.healthMap(adminId)]);
    return models.filter((m) => m.provider === GATEWAY_PROVIDER && (m.approval === "APPROVED" || h.has(m.modelId))).map((m) => ({ modelId: m.modelId, displayName: m.displayName, approval: m.approval, listed: m.listed, state: healthState(m, h.get(m.modelId)), window: "7d", ...(h.get(m.modelId) ?? { attempts: 0, ok: 0, invalid: 0, failed: 0, meanLatencyMs: null, lastFailure: null }), lastSuccessAt: m.lastSuccessAt }));
  }
  /** The directive's family assignments resolved against the live catalogue, with each candidate's evaluation (never on price alone). Nothing is applied here. */
  async recommendations(adminId: string) {
    const [models, routes, h] = await Promise.all([listAiModels(this.d.db, adminId), listAiRoutes(this.d.db, adminId), this.healthMap(adminId)]), now = this.now().getTime();
    return Object.entries(DIRECTIVE_ASSIGNMENTS).map(([task, a]) => {
      const r = routes.find((x) => x.task === task), need = { promptTokens: Math.min(r?.maxInputTokens ?? 3000, 3000), maxOut: r?.maxOutputTokens ?? 400, maxPriceAgeMs: this.maxPriceAgeMs, now };
      // the best APPROVED eligible model of the family, if the owner approved one; otherwise the best eligible one (shown as "approve first"): never an unapproved model over an approved one
      const pick = (f: Family | null) => { if (!f) return null; const ev = evaluateFamily(models, f, h, need); const best = ev.find((e) => !e.excluded && e.approved) ?? ev.find((e) => !e.excluded) ?? null; return { family: f, label: FAMILIES[f].label, best, candidates: ev.slice(0, 5) }; };
      return { task, agent: AGENT_LABELS[task] ?? task, primary: pick(a.primary), fallback: pick(a.fallback), escalation: pick(a.escalation) };
    });
  }
  /**
   * Applies the directive's assignments for the given tasks where EVERY resolved model is already APPROVED by the platform owner; otherwise the task is left unchanged and the reason is returned.
   * Never routes to an unapproved model; enables the route only when the owner asked for it.
   */
  async applyRecommended(ownerId: string, b: { tasks: unknown; enable: unknown }) {
    await this.requireOwner(ownerId);
    const tasks = Array.isArray(b.tasks) ? b.tasks : null; if (!tasks || tasks.length < 1 || tasks.length > 20 || !tasks.every((t) => typeof t === "string" && DIRECTIVE_ASSIGNMENTS[t])) throw bad("tasks: 1-20 of the directive's agents");
    if (typeof b.enable !== "boolean") throw bad("enable must be true or false");
    const recs = await this.recommendations(ownerId), out: Array<{ task: string; applied: boolean; reason: string | null }> = [];
    for (const t of tasks as string[]) {
      if (b.enable === true && isTelegramSourcedTask(t)) { out.push({ task: t, applied: false, reason: TELEGRAM_AI_MESSAGE }); continue; } // telegramGate.ts
      const r = recs.find((x) => x.task === t)!, legs = [r.primary, r.fallback, r.escalation].filter((x): x is NonNullable<typeof x> => x !== null);
      const missing = legs.find((l) => !l.best); if (missing) { out.push({ task: t, applied: false, reason: `no eligible ${missing.label} model is listed` }); continue; }
      const unapproved = legs.find((l) => !l.best!.approved); if (unapproved) { out.push({ task: t, applied: false, reason: `approve ${unapproved.best!.modelId} first` }); continue; }
      const ref = (l: typeof r.primary): ModelRef | null => (l?.best ? { provider: GATEWAY_PROVIDER, model: l.best.modelId } : null), p = ref(r.primary), f = ref(r.fallback), e = ref(r.escalation);
      await this.setRoute(ownerId, t, { enabled: b.enable, primary: p, fallback: f && p && f.model === p.model ? null : f, escalation: e && p && e.model === p.model ? null : e });
      out.push({ task: t, applied: true, reason: null });
    }
    await this.audit(ownerId, "AI_ROUTING_RECOMMENDATION_APPLIED", "ai_task_route", null, { applied: out.filter((o) => o.applied).length, refused: out.filter((o) => !o.applied).length, enable: b.enable as boolean });
    return { results: out };
  }

  // ---- budget policy, spend, alerts --------------------------------------------------------------------------------------------------------------------------------------
  async policy(userId: string): Promise<AiBudgetPolicy> { const p = await getAiBudgetPolicy(this.d.db, userId); if (!p) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the AI budget policy is missing", ["no_policy"]); return p; }
  private stale(): PlatformError { return new PlatformError("CONFLICT", "the budget changed meanwhile: reload and try again", ["stale_version"]); }
  private ownerOnly(e: unknown, what: string): never { if (refused(e)) throw new PlatformError("FORBIDDEN", `only the platform owner ${what}`, ["platform_owner_only"]); throw e; }
  /** The platform owner changes the budget (never automatic, never a credit purchase). Optimistic: `version` must be the one being changed. Audited with old and new values; every version is kept (history). */
  async setPolicy(ownerId: string, b: Record<string, unknown>): Promise<AiBudgetPolicy> {
    await this.requireOwner(ownerId);
    const cur = await this.policy(ownerId), money = (k: keyof AiBudgetPolicyInput, lo: number, hi: number): number => { const v = b[k] === undefined ? (cur[k] as number) : Number(b[k]); if (!Number.isFinite(v) || v < lo || v > hi || Math.abs(Math.round(v * 10000) - v * 10000) > 1e-6) throw bad(`${String(k)} must be ${lo}-${hi} USD (at most 4 decimals)`); return v; };
    const int = (k: keyof AiBudgetPolicyInput, lo: number, hi: number): number => { const v = b[k] === undefined ? (cur[k] as number) : Number(b[k]); if (!Number.isInteger(v) || v < lo || v > hi) throw bad(`${String(k)} must be a whole number ${lo}-${hi}`); return v; };
    const flag = (k: "dataCollectionDeny" | "zeroDataRetention"): boolean => { const v = b[k] === undefined ? cur[k] : b[k]; if (typeof v !== "boolean") throw bad(`${k} must be true or false`); return v; };
    if (!Number.isInteger(b["version"])) throw bad("version is required (the version you are changing)");
    const p: AiBudgetPolicyInput = { monthlyTotalUsd: money("monthlyTotalUsd", 0.01, 10000), warnPct: int("warnPct", 1, 98), criticalPct: int("criticalPct", 2, 99), hardLimitPct: int("hardLimitPct", 10, 100), weeklyTargetUsd: money("weeklyTargetUsd", 0.01, 10000), dailyTargetUsd: money("dailyTargetUsd", 0.01, 10000),
      defaultRequestUsd: money("defaultRequestUsd", 0.0001, 100), complexRequestUsd: money("complexRequestUsd", 0.0001, 100), maxInputTokens: int("maxInputTokens", 256, 32000), maxOutputTokens: int("maxOutputTokens", 16, 4000), maxConcurrent: int("maxConcurrent", 1, 20), dataCollectionDeny: flag("dataCollectionDeny"), zeroDataRetention: flag("zeroDataRetention") };
    const problems = [p.warnPct >= p.criticalPct ? "the warning threshold must be below the critical one" : null, p.criticalPct >= p.hardLimitPct ? "the critical threshold must be below the hard limit" : null,
      p.dailyTargetUsd > p.weeklyTargetUsd ? "the daily budget must not exceed the weekly one" : null, p.weeklyTargetUsd > p.monthlyTotalUsd ? "the weekly budget must not exceed the monthly budget" : null,
      p.defaultRequestUsd > p.complexRequestUsd ? "the default request ceiling must not exceed the complex one" : null, p.complexRequestUsd > p.dailyTargetUsd ? "a request ceiling must not exceed the daily budget" : null].filter((x): x is string => x !== null);
    if (problems.length) throw bad(problems[0]!, problems);
    let r: AiBudgetPolicy | null; try { r = await updateAiBudgetPolicy(this.d.db, ownerId, b["version"] as number, p); } catch (e) { this.ownerOnly(e, "changes the AI budget"); }
    if (!r) throw this.stale();
    const changed = (Object.keys(p) as Array<keyof AiBudgetPolicyInput>).filter((k) => p[k] !== cur[k]);
    await this.audit(ownerId, "AI_BUDGET_POLICY_CHANGED", "ai_budget_policy", null, { version: r.version, changed: changed.join(",").slice(0, 300), ...Object.fromEntries(changed.map((k) => [`old_${k}`, cur[k] as number | boolean])), ...Object.fromEntries(changed.map((k) => [`new_${k}`, p[k] as number | boolean])) });
    return r;
  }
  /** Pause or resume ALL paid AI at once (platform owner). Paused, every reservation is refused inside the database; deterministic controls are untouched. */
  async setPaused(ownerId: string, b: Record<string, unknown>): Promise<AiBudgetPolicy> {
    await this.requireOwner(ownerId);
    if (!Number.isInteger(b["version"])) throw bad("version is required (the version you are changing)");
    if (typeof b["paused"] !== "boolean") throw bad("paused must be true or false");
    const reason = b["paused"] ? (typeof b["reason"] === "string" && b["reason"].trim().length >= 3 && b["reason"].length <= 300 && !/[\u0000-\u001f]/.test(b["reason"]) ? b["reason"].trim() : (() => { throw bad("give a reason of 3-300 characters"); })()) : null;
    let r: AiBudgetPolicy | null; try { r = await setAiPaused(this.d.db, ownerId, b["version"] as number, b["paused"], reason); } catch (e) { this.ownerOnly(e, "pauses or resumes AI"); }
    if (!r) throw this.stale();
    await this.audit(ownerId, b["paused"] ? "AI_PAUSED" : "AI_RESUMED", "ai_budget_policy", null, { version: r.version, ...(reason ? { reason: reason.slice(0, 300) } : {}) });
    return r;
  }
  /** A budget OVERRIDE for the current calendar month only (platform owner): extra USD on top of the hard limit, with a reason; it expires by itself when the month ends. `clear: true` removes it. */
  async setOverride(ownerId: string, b: Record<string, unknown>): Promise<AiBudgetPolicy> {
    await this.requireOwner(ownerId);
    if (!Number.isInteger(b["version"])) throw bad("version is required (the version you are changing)");
    const cur = await this.policy(ownerId); let o: { usd: number; month: string; reason: string } | null = null;
    if (b["clear"] !== true) {
      const usd = Number(b["usd"]); if (!Number.isFinite(usd) || usd <= 0 || usd > 10000 || Math.abs(Math.round(usd * 10000) - usd * 10000) > 1e-6) throw bad("usd must be 0.0001-10000 (at most 4 decimals)");
      const reason = typeof b["reason"] === "string" && b["reason"].trim().length >= 3 && b["reason"].length <= 300 && !/[\u0000-\u001f]/.test(b["reason"]) ? b["reason"].trim() : (() => { throw bad("give a reason of 3-300 characters"); })();
      o = { usd, month: monthOf(this.now()), reason };
    }
    let r: AiBudgetPolicy | null; try { r = await setAiOverride(this.d.db, ownerId, b["version"] as number, o); } catch (e) { this.ownerOnly(e, "overrides the AI budget"); }
    if (!r) throw this.stale();
    await this.audit(ownerId, o ? "AI_BUDGET_OVERRIDE_SET" : "AI_BUDGET_OVERRIDE_CLEARED", "ai_budget_policy", null, { version: r.version, month: o?.month ?? cur.overrideMonth, oldUsd: cur.overrideUsd, newUsd: o?.usd ?? null, ...(o ? { reason: o.reason.slice(0, 300) } : {}) });
    return r;
  }
  /** Per-agent (requesting module) switches and caps, with this month's spend. */
  async agentBudgets(adminId: string) {
    const [rows, spend, canEdit] = await Promise.all([listAiAgentBudgets(this.d.db, adminId), aiAgentBudgetSpend(this.d.db, adminId), this.isOwner(adminId)]);
    return { canEdit, agents: rows.map((r) => { const s = spend.find((x) => x.agent === r.agent); return { ...r, label: AGENT_NAMES[r.agent] ?? r.agent, monthCommittedUsd: s?.monthCommittedUsd ?? 0, monthActualUsd: s?.monthActualUsd ?? 0, runs: s?.runs ?? 0 }; }) };
  }
  async setAgentBudget(ownerId: string, b: Record<string, unknown>) {
    await this.requireOwner(ownerId);
    if (typeof b["agent"] !== "string" || !AGENT.test(b["agent"])) throw bad("unknown agent");
    if (typeof b["enabled"] !== "boolean") throw bad("enabled must be true or false");
    const cap = b["monthlyBudgetUsd"] === null || b["monthlyBudgetUsd"] === undefined ? null : Number(b["monthlyBudgetUsd"]);
    if (cap !== null && (!Number.isFinite(cap) || cap < 0 || cap > 10000 || Math.abs(Math.round(cap * 10000) - cap * 10000) > 1e-6)) throw bad("monthlyBudgetUsd must be 0-10000 USD (at most 4 decimals) or null");
    const before = (await listAiAgentBudgets(this.d.db, ownerId)).find((r) => r.agent === b["agent"]); if (!before) throw new PlatformError("NOT_FOUND", "not found");
    let r; try { r = await updateAiAgentBudget(this.d.db, ownerId, b["agent"], { enabled: b["enabled"], monthlyBudgetUsd: cap }); } catch (e) { this.ownerOnly(e, "changes agent budgets"); }
    if (!r) throw new PlatformError("NOT_FOUND", "not found");
    await this.audit(ownerId, "AI_AGENT_BUDGET_UPDATED", "ai_agent_budget", null, { agent: r.agent, oldEnabled: before.enabled, newEnabled: r.enabled, oldUsd: before.monthlyBudgetUsd, newUsd: r.monthlyBudgetUsd });
    return r;
  }
  /** Budget history: every policy version (immutable snapshots) and spend per calendar month. */
  async history(adminId: string, q: Record<string, string>) {
    const months = q["months"] === undefined ? 12 : Number(q["months"]); if (!Number.isInteger(months) || months < 1 || months > 24) throw bad("months 1-24");
    const [versions, monthsRows, p] = await Promise.all([aiPolicyHistory(this.d.db, adminId, 50), aiMonthlyHistory(this.d.db, adminId, months), this.policy(adminId)]);
    const keep = ["monthly_total_usd", "warn_pct", "critical_pct", "hard_limit_pct", "weekly_target_usd", "daily_target_usd", "default_request_usd", "complex_request_usd", "max_concurrent", "paused", "paused_reason", "override_usd", "override_month", "override_reason"];
    return { current: { version: p.version, hardLimitUsd: hardLimitUsd(p, this.now()) }, versions: versions.map((v) => ({ version: v.version, changedAt: v.changedAt, changedBy: v.changedBy, values: Object.fromEntries(keep.filter((k) => k in v.snapshot).map((k) => [k, v.snapshot[k] as string | number | boolean | null])) })),
      months: monthsRows, note: "Calendar months in UTC. A request counts in the month in which it was reserved (when it started), also when it settles, fails or is reconciled in a later month; it never counts in two months. Committed = OpenRouter's actual cost where reported, else the estimate, plus anything uncertain." };
  }
  /**
   * Reconciles ESTIMATED costs against OpenRouter's own accounting (GET /generation) for up to `limit` runs of the last two months. Each actual is recorded once, through the budget door, and replaces the
   * estimate in every total (never added to it). A generation OpenRouter cannot report yet is left for the next try.
   */
  async reconcile(adminId: string, b: Record<string, unknown>) {
    this.limit(adminId);
    const n = b["limit"] === undefined ? 20 : Number(b["limit"]); if (!Number.isInteger(n) || n < 1 || n > 50) throw bad("limit 1-50");
    const todo = await aiReconcileCandidates(this.d.db, adminId, n), out = { checked: todo.length, reconciled: 0, pending: 0, failed: 0, deltaUsd: 0 };
    if (!todo.length) return out;
    const r = await this.gateway.withKey(adminId, async (key) => {
      for (const c of todo) {
        const ac = new AbortController(), t = setTimeout(() => ac.abort(), 10_000); let g; try { g = await this.or.generation(key, c.generationId, ac.signal); } finally { clearTimeout(t); }
        if (!g.ok) { if (g.failure === "MODEL_UNAVAILABLE" || g.failure === "RATE_LIMIT") out.pending++; else out.failed++; if (g.failure === "AUTH" || g.failure === "CREDITS") return; continue; }
        const res = await aiReconcileActual(this.d.db, adminId, c.runId, c.generationId, g.value.totalCostUsd, g.value.cachedTokens);
        if (res === "RECONCILED") { out.reconciled++; out.deltaUsd = r8(out.deltaUsd + g.value.totalCostUsd - c.estimatedUsd); } else if (res !== "ALREADY") out.failed++;
      }
    });
    if (!r.ok) throw new PlatformError("CONFLICT", "the OpenRouter connection is not ready", [`gateway_${r.state.toLowerCase()}`]);
    await this.audit(adminId, "AI_COST_RECONCILED", "ai_gateway", null, { checked: out.checked, reconciled: out.reconciled, pending: out.pending, failed: out.failed, deltaUsd: out.deltaUsd });
    return out;
  }
  /** Alerts the administrator must see at a glance: pause, warning / critical / exhausted (of the month's hard limit), daily/weekly pauses, an override in force, the gateway's state. Each threshold crossing is audited once per month. */
  private alertsOf(p: AiBudgetPolicy, s: Awaited<ReturnType<typeof aiSpendSummary>>, gw: GatewayStatus): Array<{ level: "INFO" | "WARN" | "STOP"; code: string; text: string }> {
    const now = this.now(), hard = hardLimitUsd(p, now), pct = exhaustedPct(hard, s.monthCommittedUsd), out: Array<{ level: "INFO" | "WARN" | "STOP"; code: string; text: string }> = [];
    if (p.paused) out.push({ level: "STOP", code: "AI_PAUSED", text: `AI is paused by the platform owner${p.pausedReason ? `: ${p.pausedReason}` : ""}. No AI request is sent until it is resumed. Trading checks are not affected.` });
    if (pct >= 100) out.push({ level: "STOP", code: "BUDGET_MONTHLY_EXHAUSTED", text: "This month's AI budget is used up. New AI requests are blocked until next month (00:00 UTC on the 1st) or until the owner changes the budget. Trading checks are not affected." });
    else if (pct >= p.criticalPct) out.push({ level: "WARN", code: "BUDGET_MONTHLY_CRITICAL", text: `${Math.floor(pct)}% of this month's AI budget is used (critical level ${p.criticalPct}%). Quality escalation to a more capable model is skipped until next month.` });
    else if (pct >= p.warnPct) out.push({ level: "INFO", code: "BUDGET_MONTHLY_WARNING", text: `${Math.floor(pct)}% of this month's AI budget is used (warning level ${p.warnPct}%).` });
    if (s.dayCommittedUsd >= p.dailyTargetUsd - 1e-9) out.push({ level: "WARN", code: "BUDGET_DAILY_REACHED", text: "Today's AI budget is reached. AI resumes tomorrow (00:00 UTC)." });
    if (s.weekCommittedUsd >= p.weeklyTargetUsd - 1e-9) out.push({ level: "WARN", code: "BUDGET_WEEKLY_REACHED", text: "This week's AI budget is reached. AI resumes on Monday (00:00 UTC)." });
    if (p.overrideUsd !== null && p.overrideMonth === monthOf(now)) out.push({ level: "INFO", code: "BUDGET_OVERRIDE_ACTIVE", text: `A budget override of $${p.overrideUsd.toFixed(2)} is in force for this month: ${p.overrideReason ?? ""}`.trim() });
    if (gw.state !== "READY") out.push({ level: gw.state === "NOT_CONNECTED" ? "INFO" : "WARN", code: `GATEWAY_${gw.state}`, text: gw.state === "NOT_CONNECTED" ? "OpenRouter is not connected. AI features are off; everything else works." : gw.state === "AMBIGUOUS" ? "More than one OpenRouter connection exists. Disconnect all but one." : "The OpenRouter connection needs attention before AI can run." });
    return out;
  }
  private async auditThresholds(userId: string, p: AiBudgetPolicy, monthCommittedUsd: number): Promise<void> {
    const now = this.now(), hard = hardLimitUsd(p, now), pct = exhaustedPct(hard, monthCommittedUsd), month = now.toISOString().slice(0, 7);
    for (const level of alertLevels(p).filter((l) => pct >= l)) {
      const seen = rowsOf(await this.d.db.execute(sql`select 1 from audit_events where event_type = 'AI_BUDGET_THRESHOLD' and metadata->>'month' = ${month} and metadata->>'level' = ${String(level)} limit 1`)).length > 0;
      if (!seen) await this.audit(userId, "AI_BUDGET_THRESHOLD", "ai_budget_policy", null, { month, level: String(level), kind: level === 100 ? "EXHAUSTED" : level === p.criticalPct ? "CRITICAL" : "WARNING", committedUsd: r8(monthCommittedUsd), hardLimitUsd: hard });
    }
  }
  /** One read for the administrator's AI page: the connection, the budget and where spend stands, alerts, per-task and per-agent spend. Never a key. */
  async overview(adminId: string) {
    const [gw, p, s, tasks, routes, st, owner, ab] = await Promise.all([this.gateway.status(adminId), this.policy(adminId), aiSpendSummary(this.d.db, adminId), aiAgentSpend(this.d.db, adminId), listAiRoutes(this.d.db, adminId), getAiGatewayState(this.d.db, adminId), this.isOwner(adminId), this.agentBudgets(adminId)]);
    const now = this.now(), hard = hardLimitUsd(p, now), remaining = r8(Math.max(0, hard - s.monthCommittedUsd)), usedPct = exhaustedPct(hard, s.monthCommittedUsd);
    await this.auditThresholds(adminId, p, s.monthCommittedUsd).catch(() => undefined); // a crossing is audited once a month, whichever comes first: a settlement or an administrator looking
    return { gateway: { ...gw, provider: GATEWAY_PROVIDER, key: { checkedAt: st.keyCheckedAt, limitUsd: st.keyLimitUsd, limitReset: st.keyLimitReset, limitRemainingUsd: st.keyLimitRemainingUsd, usageMonthlyUsd: st.keyUsageMonthlyUsd, freeTier: st.keyFreeTier },
        catalogue: { refreshedAt: st.catalogueRefreshedAt, models: st.catalogueModels, complete: st.catalogueComplete, error: st.catalogueError } },
      policy: p, canEdit: owner,
      budget: { month: monthOf(now), hardLimitUsd: hard, baseLimitUsd: r8((p.monthlyTotalUsd * p.hardLimitPct) / 100), overrideUsd: p.overrideUsd !== null && p.overrideMonth === monthOf(now) ? p.overrideUsd : null, warnUsd: r8((hard * p.warnPct) / 100), criticalUsd: r8((hard * p.criticalPct) / 100),
        state: p.paused ? "PAUSED" : usedPct >= 100 ? "EXHAUSTED" : usedPct >= p.criticalPct ? "CRITICAL" : usedPct >= p.warnPct ? "WARNING" : "OK" },
      spend: { ...s, remainingUsd: remaining, usedPct: Math.min(100, Math.round(usedPct * 10) / 10) },
      alerts: this.alertsOf(p, s, gw),
      agents: routes.map((r) => { const sp = tasks.find((a) => a.task === r.task); return { task: r.task, agent: AGENT_LABELS[r.task] ?? r.task, enabled: r.enabled, monthlyBudgetUsd: r.monthlyBudgetUsd, complex: r.complex, monthCommittedUsd: sp?.monthCommittedUsd ?? 0, monthActualUsd: sp?.monthActualUsd ?? 0, runs: sp?.runs ?? 0 }; }),
      agentBudgets: ab.agents,
      note: "TWINS enforces this budget itself, in the database, before every AI request. Committed = what counts against the limits: OpenRouter's reported cost (ACTUAL), else the estimate, plus anything uncertain or still reserved. Estimates are never shown as actual. Periods are UTC calendar periods; amounts are USD." };
  }
  /** OpenRouter's own facts about THE key (limit, reset, remaining, month usage). Proves the key with a real request. The provider-side limit is informational: TWINS's budget never depends on it. */
  async checkKey(adminId: string) {
    this.limit(adminId);
    const r = await this.gateway.withKey(adminId, async (key) => { const ac = new AbortController(), t = setTimeout(() => ac.abort(), 10_000); try { return await this.or.key(key, ac.signal); } finally { clearTimeout(t); } });
    if (!r.ok) throw new PlatformError("CONFLICT", "the OpenRouter connection is not ready", [`gateway_${r.state.toLowerCase()}`]);
    if (!r.value.ok) { await this.audit(adminId, "AI_KEY_CHECK_FAILED", "ai_gateway", null, { code: r.value.failure }); throw new PlatformError(r.value.failure === "AUTH" ? "CONFLICT" : "DEPENDENCY_UNAVAILABLE", "OpenRouter did not accept the key check", [r.value.failure.toLowerCase()]); }
    await recordAiKeyCheck(this.d.db, adminId, r.value.value); await this.audit(adminId, "AI_KEY_CHECKED", "ai_gateway", null, { limitSet: r.value.value.limitUsd !== null, limitReset: r.value.value.limitReset });
    return { accepted: true, ...r.value.value };
  }
  async analytics(adminId: string, q: Record<string, string>) {
    const to = q["until"] ? new Date(q["until"]) : new Date(this.now().getTime() + 60_000), from = q["since"] ? new Date(q["since"]) : new Date(to.getTime() - 30 * 86_400_000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from || to.getTime() - from.getTime() > 93 * 86_400_000) throw bad("since/until: an ISO time range of at most 93 days");
    const model = q["model"] ? q["model"] : null, task = q["task"] ? q["task"] : null; if (model !== null && !MODEL_ID.test(model)) throw bad("invalid model"); if (task !== null && !isAiTask(task)) throw bad("invalid task");
    const rows = await aiUsageAnalytics(this.d.db, adminId, { from: from.toISOString(), to: to.toISOString(), model, task });
    const sum = (f: (r: (typeof rows)[number]) => number, w: (r: (typeof rows)[number]) => boolean = () => true) => rows.filter(w).reduce((a, r) => a + f(r), 0);
    const attempts = sum((r) => r.requests, (r) => r.outcome !== "BUDGET_BLOCKED"), ok = sum((r) => r.requests, (r) => r.outcome === "OK"), answered = sum((r) => r.requests, (r) => r.outcome === "OK" || r.outcome === "INVALID_OUTPUT");
    const by = (key: (r: (typeof rows)[number]) => string) => { const m = new Map<string, { requests: number; ok: number; failed: number; actualUsd: number; estimatedUsd: number; inputTokens: number; outputTokens: number }>(); for (const r of rows) { if (r.outcome === "BUDGET_BLOCKED") continue; const k = key(r), x = m.get(k) ?? { requests: 0, ok: 0, failed: 0, actualUsd: 0, estimatedUsd: 0, inputTokens: 0, outputTokens: 0 }; x.requests += r.requests; if (r.outcome === "OK") x.ok += r.requests; else x.failed += r.requests; x.actualUsd = r8(x.actualUsd + r.actualUsd); x.estimatedUsd = r8(x.estimatedUsd + r.estimatedUsd); x.inputTokens += r.inputTokens; x.outputTokens += r.outputTokens; m.set(k, x); } return [...m].map(([k, v]) => ({ key: k, ...v, successRate: v.requests ? Math.round((v.ok / v.requests) * 1000) / 10 : null })); };
    const days = new Map<string, { actualUsd: number; estimatedUsd: number; requests: number }>(); for (const r of rows) { const x = days.get(r.day) ?? { actualUsd: 0, estimatedUsd: 0, requests: 0 }; x.actualUsd = r8(x.actualUsd + r.actualUsd); x.estimatedUsd = r8(x.estimatedUsd + r.estimatedUsd); if (r.outcome !== "BUDGET_BLOCKED") x.requests += r.requests; days.set(r.day, x); }
    const runsTotal = sum((r) => r.requests, (r) => r.routeRole !== "FALLBACK" && r.outcome !== "BUDGET_BLOCKED");
    return { from: from.toISOString(), to: to.toISOString(), model, task,
      totals: { requests: attempts, successful: ok, failed: attempts - ok, budgetBlocked: sum((r) => r.requests, (r) => r.outcome === "BUDGET_BLOCKED"), invalidOutput: sum((r) => r.requests, (r) => r.outcome === "INVALID_OUTPUT"), inputTokens: sum((r) => r.inputTokens), outputTokens: sum((r) => r.outputTokens), actualUsd: r8(sum((r) => r.actualUsd)), estimatedUsd: r8(sum((r) => r.estimatedUsd)),
        cachedTokens: sum((r) => r.cachedTokens),
        meanLatencyMs: answered ? Math.round(sum((r) => r.latencyMsSum, (r) => r.outcome === "OK" || r.outcome === "INVALID_OUTPUT") / answered) : null, fallbacks: sum((r) => r.requests, (r) => r.routeRole === "FALLBACK"), escalations: sum((r) => r.requests, (r) => r.routeRole === "ESCALATION"),
        fallbackRate: runsTotal ? Math.round((sum((r) => r.requests, (r) => r.routeRole === "FALLBACK") / runsTotal) * 1000) / 10 : null, escalationRate: runsTotal ? Math.round((sum((r) => r.requests, (r) => r.routeRole === "ESCALATION") / runsTotal) * 1000) / 10 : null },
      byModel: by((r) => r.model), byTask: by((r) => r.task).map((x) => ({ ...x, agent: AGENT_LABELS[x.key] ?? x.key })), byAgent: by((r) => r.agent).map((x) => ({ ...x, agent: AGENT_NAMES[x.key] ?? x.key })), byFailure: by((r) => r.failureClass ?? (r.outcome === "OK" ? "NONE" : r.outcome)).filter((x) => x.key !== "NONE"), daily: (() => { const d = [...days].map(([day, v]) => ({ day, ...v })).sort((a, b) => a.day.localeCompare(b.day)), top = Math.max(0, ...d.map((x) => x.actualUsd + x.estimatedUsd)); return d.map((x) => ({ ...x, barPct: top > 0 ? Math.round(((x.actualUsd + x.estimatedUsd) / top) * 100) : 0 })); })(), // barPct: the day's share of the busiest day, for the chart (the browser computes nothing)
      note: "Actual = the cost OpenRouter reported for each request; estimated = tokens x a verified price where OpenRouter reported none. They are never added together as actual." };
  }
  async requests(adminId: string, q: Record<string, string>) {
    const n = q["limit"] === undefined ? 50 : Number(q["limit"]); if (!Number.isInteger(n) || n < 1 || n > 200) throw bad("limit 1-200");
    const f = q["failures"] === undefined ? false : q["failures"] === "true" ? true : q["failures"] === "false" ? false : (() => { throw bad("failures must be true or false"); })();
    return { requests: await aiRecentRequests(this.d.db, adminId, n, f) };
  }
  /** Stage 10.6 shape kept for the AI workspace: the platform policy now sets the limits (no per-user env limits remain). */
  async usage(userId: string) {
    const [b, mine, platform, p] = await Promise.all([aiBudgetUsage(this.d.db, userId), aiUserBreakdown(this.d.db, userId), aiPlatformBreakdown(this.d.db, userId), this.policy(userId)]);
    const hard = hardLimitUsd(p, this.now());
    return { limits: { userDayUsd: p.dailyTargetUsd, userMonthUsd: hard, platformDayUsd: p.dailyTargetUsd, platformMonthUsd: hard }, budget: b, mine, platform, note: "ACTUAL = cost OpenRouter reported; ESTIMATED = reported tokens x a verified price; UNKNOWN = no verified price. Estimates are never shown as actual. Uncertain (timed-out) calls stay counted at their worst case." };
  }
  async runs(userId: string) { return listAiRuns(this.d.db, userId); }

  // ---- task execution -------------------------------------------------------------------------------------------------------------------------------------------------
  async run(userId: string, task: unknown, body: { idempotencyKey: unknown; input: unknown; evidence?: unknown; model?: unknown }): Promise<RunResult> {
    if (!isAiTask(task)) throw new PlatformError("NOT_FOUND", "unknown task");
    if (typeof body.idempotencyKey !== "string" || !KEY.test(body.idempotencyKey)) throw bad("idempotencyKey must be 8-128 characters (letters, digits, _ . : -)");
    if (typeof body.input !== "string" || body.input.trim().length < 3 || body.input.length > 1800 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(body.input)) throw bad("the request must be 3-1800 characters of plain text");
    const refs = body.evidence === undefined ? [] : body.evidence;
    if (!Array.isArray(refs) || refs.length > 5 || !refs.every((r) => typeof r === "object" && r !== null && ["news_evidence", "macro_observation"].includes((r as { kind?: unknown }).kind as string) && typeof (r as { id?: unknown }).id === "string" && UUID.test((r as { id: string }).id) && Object.keys(r).length === 2)) throw bad("evidence: up to 5 references {kind: news_evidence|macro_observation, id}");
    const pick = body.model === undefined ? null : body.model;
    if (pick !== null && (typeof pick !== "object" || typeof (pick as Record<string, unknown>)["provider"] !== "string" || typeof (pick as Record<string, unknown>)["model"] !== "string")) throw bad("model must be {provider, model}");
    if (task === "INTEGRATION_DIAGNOSIS") throw new PlatformError("NOT_FOUND", "unknown task"); // diagnosis runs only through the Integration Expert framework, with server-built evidence
    this.limit(userId);
    return this.execute(userId, task as AiTask, { idempotencyKey: body.idempotencyKey, input: body.input, evidenceRefs: refs as Array<{ kind: string; id: string }>, evidenceText: null, pick: pick as ModelRef | null, agent: "workspace" });
  }
  /**
   * INTERNAL entry point for server-side callers (the Integration Expert framework, the TWINS agents in agents.ts): the evidence is text the CALLER built from typed, read-only reads (never fetched from
   * a reference here) and the references are recorded as given. Everything else is identical: route, approval, price, gateway, reservation, classification, settlement, shape, quality, provenance.
   */
  async runInternal(userId: string, task: AiTask, o: { idempotencyKey: string; input: string; evidenceText: string; evidenceRefs: Array<{ kind: string; id: string }>; evidenceItems?: number; agent?: string }): Promise<RunResult> {
    if (!KEY.test(o.idempotencyKey) || o.input.length < 3 || o.input.length > 1800 || o.evidenceRefs.length > 40 || (o.agent !== undefined && !AGENT.test(o.agent))) throw bad("invalid internal AI request");
    this.limit(userId);
    return this.execute(userId, task, { idempotencyKey: o.idempotencyKey, input: o.input, evidenceText: o.evidenceText, evidenceRefs: o.evidenceRefs, ...(o.evidenceItems !== undefined ? { evidenceItems: o.evidenceItems } : {}), pick: null, agent: o.agent ?? (task === "INTEGRATION_DIAGNOSIS" ? "integration-expert" : "internal") });
  }

  private async execute(userId: string, task: AiTask, o: ExecOpts): Promise<RunResult> {
    const role = o.routeRole ?? "PRIMARY";
    const started = await startAiRun(this.d.db, userId, { task, idempotencyKey: o.idempotencyKey, inputSha256: sha(o.input), inputChars: o.input.length, evidenceRefs: o.evidenceRefs, agent: o.agent, routeRole: role, parentRunId: o.parentRunId ?? null });
    if (!started.created) return started; // a repeat of the same request never calls OpenRouter again (idempotency)
    const run = started.run, spec = TASK_SPECS[task];
    const finish = async (f: Partial<Parameters<typeof finishAiRun>[3]> & { status: Exclude<AiRunRow["status"], "RUNNING"> }, escalation: AiRunRow | null = null): Promise<RunResult> => {
      const r = await finishAiRun(this.d.db, userId, run.id, { provider: null, model: null, attempts: [], promptId: spec.prompt.id, promptVersion: spec.prompt.version, promptSha256: spec.prompt.sha256, output: null, inputTokens: null, outputTokens: null, costClass: null, actualCostUsd: null, estimatedCostUsd: null, errorCode: null, ...f });
      return { run: r ?? run, created: true, escalation };
    };
    // 0. Telegram AI compliance gate (telegramGate.ts): Telegram-sourced content never reaches a model; refused before the route, the budget or any model is consulted
    if (isTelegramSourcedTask(task) || (await hasTelegramEvidence(this.d.db as never, o.evidenceRefs))) return finish({ status: "BLOCKED", errorCode: TELEGRAM_AI_BLOCK });
    // 1. task classification + model policy: the route, enabled; the leg this run uses (primary + fallback, or the escalation model)
    const route = (await listAiRoutes(this.d.db, userId)).find((r) => r.task === task);
    if (!route || !route.enabled || !route.primary) return finish({ status: "BLOCKED", errorCode: "TASK_NOT_ENABLED" });
    let candidates: ModelRef[] = role === "ESCALATION" ? (route.escalation ? [route.escalation] : []) : [route.primary, ...(route.fallback ? [route.fallback] : [])];
    if (!candidates.length) return finish({ status: "BLOCKED", errorCode: "NO_ESCALATION_MODEL" });
    if (o.pick) { const p = o.pick; candidates = candidates.filter((c) => c.provider === p.provider && c.model === p.model); if (!candidates.length) return finish({ status: "BLOCKED", errorCode: "MODEL_NOT_PERMITTED_FOR_TASK" }); }
    const policy = await getAiBudgetPolicy(this.d.db, userId); if (!policy) return finish({ status: "BLOCKED", errorCode: "NO_BUDGET_POLICY" });
    // 2. evidence (server-side, public or caller-built), REDACTED and FENCED; the request bounded by the policy's and the route's input limits
    let evidenceText = o.evidenceText ?? "", items = o.evidenceItems ?? o.evidenceRefs.length;
    if (o.evidenceText === null) { try { const e = await this.evidence(o.evidenceRefs); evidenceText = e.text; items = e.items; } catch { return finish({ status: "BLOCKED", errorCode: "EVIDENCE_NOT_FOUND" }); } }
    const red = redactForAi(o.input), redEv = redactForAi(evidenceText);
    let promptText: string;
    try { promptText = renderPrompt(spec.prompt, { user_request: fenceUntrusted("request", red.text.slice(0, 1800)), evidence: evidenceText ? fenceUntrusted("evidence", redEv.text) : "(none)" }); } catch { return finish({ status: "BLOCKED", errorCode: "INPUT_TOO_LARGE" }); }
    const promptChars = spec.prompt.system.length + promptText.length, promptTokens = tokensFor(promptChars), maxOut = Math.min(route.maxOutputTokens, policy.maxOutputTokens);
    if (promptTokens > Math.min(route.maxInputTokens, policy.maxInputTokens)) return finish({ status: "BLOCKED", errorCode: "INPUT_TOO_LARGE" });
    // 3. the gateway must be ready (one connection, keyed, tested, switched on): otherwise nothing is called and nothing is reserved
    const gw = await this.gateway.status(userId); if (gw.state !== "READY") return finish({ status: "BLOCKED", errorCode: `GATEWAY_${gw.state}` });
    if (role === "PRIMARY") await this.ensureFreshCatalogue(userId);
    // 4. model selection: per-candidate eligibility incl. the request ceiling (a model too expensive for ONE request is never used, not even as a fallback). Skips are recorded, never silent.
    const ceiling = route.complex ? policy.complexRequestUsd : policy.defaultRequestUsd, attempts: Array<Record<string, unknown>> = [], usable: Usable[] = [], now = this.now().getTime();
    for (const c of candidates) {
      const m = await getAiModel(this.d.db, userId, c.provider, c.model), skip0 = ineligible(m, { promptTokens, maxOut, maxPriceAgeMs: this.maxPriceAgeMs, now }), worst = m && !skip0 ? worstCaseUsd(m, promptChars, maxOut) : null;
      const skip = skip0 ?? (worst === null ? "PRICE_UNKNOWN" : worst <= 0 ? "PRICE_UNKNOWN" : worst > ceiling ? "REQUEST_CEILING" : null);
      if (skip) { attempts.push({ provider: c.provider, model: c.model, outcome: "SKIPPED", reason: skip, ...(skip === "REQUEST_CEILING" ? { worstCaseUsd: worst, ceilingUsd: ceiling } : {}) }); continue; }
      usable.push({ model: c.model, m: m as AiModelRow, worst: worst as number, jsonMode: Boolean((m as AiModelRow).capabilities["jsonMode"]) });
    }
    if (!usable.length) return finish({ status: "BLOCKED", attempts, errorCode: (attempts[0]?.["reason"] as string) ?? "NO_USABLE_MODEL" });
    // 5. budget check + atomic reservation of the worst case of EVERY usable candidate (a primary that times out may still be billed, so the fallback must fit too)
    const cap = r8(usable.reduce((a, u) => a + u.worst, 0)), maxSingle = Math.max(...usable.map((u) => u.worst)), rsv = await reserveAiBudgetPolicy(this.d.db, userId, run.id, cap, maxSingle);
    // D50: ONLY a fresh reservation lets the run call OpenRouter. A refusal never falls through to another (paid) model: the whole run stops, visibly, and nothing is sent.
    if (rsv !== "RESERVED") {
      await this.audit(userId, "AI_BUDGET_REJECTED", "ai_task_run", run.id, { task, agent: o.agent, capUsd: cap, result: rsv });
      await this.recordUsage(userId, run.id, task, o.agent, usable[0]!.model, role === "ESCALATION" ? "ESCALATION" : "PRIMARY", "BUDGET_BLOCKED", "BUDGET", null, 0, null);
      return finish({ status: "BLOCKED", attempts, errorCode: `BUDGET_${rsv}` });
    }
    await this.audit(userId, "AI_BUDGET_RESERVED", "ai_task_run", run.id, { task, capUsd: cap });
    // 6. the OpenRouter requests, through THE connection. Retry a rate limit once on the same model; fall back only to the approved fallback; stop on a key, credit, input or content problem.
    let uncertain = 0, lastCode = "ALL_PROVIDERS_FAILED", result: { u: Usable; c: OrCompletion; ms: number; leg: "PRIMARY" | "FALLBACK" | "ESCALATION"; attempt: number } | null = null;
    const called = await this.gateway.withKey(userId, async (key) => {
      for (const [i, u] of usable.entries()) {
        const leg = role === "ESCALATION" ? "ESCALATION" : i === 0 ? "PRIMARY" : "FALLBACK";
        for (let attempt = 1; attempt <= 2; attempt++) {
          const ac = new AbortController(), t0 = Date.now(), timer = setTimeout(() => ac.abort(), route.timeoutMs);
          let r; try { r = await this.or.complete(key, { model: u.model, system: spec.prompt.system, prompt: promptText, maxOutputTokens: maxOut, jsonMode: u.jsonMode, privacy: { dataCollectionDeny: policy.dataCollectionDeny, zeroDataRetention: policy.zeroDataRetention }, signal: ac.signal }); } finally { clearTimeout(timer); }
          const ms = Date.now() - t0;
          if (r.ok) { result = { u, c: r.value, ms, leg, attempt }; attempts.push({ provider: GATEWAY_PROVIDER, model: u.model, leg, outcome: "RESPONDED", ms, ...(r.value.model && r.value.model !== u.model ? { actualModel: r.value.model } : {}) }); return; }
          lastCode = r.failure; if (r.billed === "MAYBE") uncertain += u.worst;
          attempts.push({ provider: GATEWAY_PROVIDER, model: u.model, leg, outcome: r.billed === "MAYBE" ? "UNCERTAIN" : "FAILED", code: r.failure, ms, attempt });
          await this.recordUsage(userId, run.id, task, o.agent, u.model, leg, failureOutcome(r.failure), r.failure, null, ms, errorKindOf(r.failure), attempt);
          if (r.failure === "MODEL_UNAVAILABLE") await markAiModelUnlisted(this.d.db, userId, GATEWAY_PROVIDER, u.model).catch(() => undefined);
          const next = failureDecision(r.failure);
          if (next === "STOP") return; // same key, same input: another model would fail the same way
          if (next === "RETRY_SAME" && attempt === 1 && (r.retryAfterMs ?? 1000) <= 5000) { await this.sleep(r.retryAfterMs ?? 1000); continue; }
          break; // to the approved fallback, if any
        }
      }
    });
    if (!called.ok) { await settleAiBudget(this.d.db, userId, run.id, { actualUsd: null, estimatedUsd: null, uncertainUsd: 0, release: true }); await this.audit(userId, "AI_BUDGET_RELEASED", "ai_task_run", run.id, { reason: called.state }); return finish({ status: "BLOCKED", attempts, errorCode: `GATEWAY_${called.state}` }); }
    if (!result) {
      const nothingBilled = uncertain === 0;
      await settleAiBudget(this.d.db, userId, run.id, { actualUsd: null, estimatedUsd: null, uncertainUsd: r8(uncertain), release: nothingBilled });
      await this.audit(userId, nothingBilled ? "AI_BUDGET_RELEASED" : "AI_BUDGET_SETTLED", "ai_task_run", run.id, { uncertainUsd: r8(uncertain) });
      return finish({ status: nothingBilled ? "FAILED" : "UNCERTAIN", attempts, errorCode: lastCode, costClass: nothingBilled ? "NONE" : "UNKNOWN" });
    }
    // 7. reconcile against what OpenRouter reported: ACTUAL when it reported a cost; ESTIMATED from reported tokens x the verified price; otherwise UNKNOWN and the worst case stays counted
    const { u, c, ms, leg, attempt: okAttempt } = result as { u: Usable; c: OrCompletion; ms: number; leg: "PRIMARY" | "FALLBACK" | "ESCALATION"; attempt: number };
    const est = c.inputTokens !== null && c.outputTokens !== null && u.m.inputPricePerMTok !== null && u.m.outputPricePerMTok !== null ? r8((c.inputTokens * u.m.inputPricePerMTok + c.outputTokens * u.m.outputPricePerMTok) / 1e6) : null;
    const costClass = c.costUsd !== null ? "ACTUAL" : est !== null ? "ESTIMATED" : "UNKNOWN";
    await settleAiBudget(this.d.db, userId, run.id, { actualUsd: c.costUsd, estimatedUsd: est, uncertainUsd: r8(uncertain + (costClass === "UNKNOWN" ? u.worst : 0)), release: false });
    await this.audit(userId, "AI_BUDGET_SETTLED", "ai_task_run", run.id, { actualUsd: c.costUsd, estimatedUsd: est, costClass, reservedUsd: cap });
    // 8. response validation (closed shape) + 9. quality evaluation + evidence association
    const parsed = parseStructured(untrusted(c.text), spec.guard, { provider: GATEWAY_PROVIDER, model: c.model ?? u.model, promptVersion: spec.prompt.version, requestId: run.id, receivedAt: this.now().toISOString() });
    const q: QualityResult | null = parsed.ok ? evaluateQuality(task, parsed.value as Record<string, unknown>, { minScore: route.qualityMin, evidenceSupplied: items }) : null;
    const invalid = !parsed.ok ? `OUTPUT_${parsed.reason}` : q?.invalid ? `OUTPUT_${q.invalid}` : null;
    await this.recordUsage(userId, run.id, task, o.agent, u.model, leg, invalid ? "INVALID_OUTPUT" : "OK", invalid ? "SCHEMA_INVALID" : q && !q.passed ? "LOW_QUALITY" : "NONE", { inT: c.inputTokens ?? 0, outT: c.outputTokens ?? 0, cached: c.cachedTokens, est, actual: c.costUsd, costClass, actualModel: c.model, upstream: c.upstreamProvider, generationId: c.generationId }, ms, null, okAttempt);
    if (!invalid) await markAiModelSuccess(this.d.db, userId, GATEWAY_PROVIDER, u.model);
    const monthCommitted = (await aiSpendSummary(this.d.db, userId).catch(() => null))?.monthCommittedUsd ?? null;
    if (monthCommitted !== null) await this.auditThresholds(userId, policy, monthCommitted).catch(() => undefined);
    // 10. optional QUALITY escalation (separate from technical fallback): once, as its own budgeted run linked to this one; only to the route's approved escalation model.
    // D50 (Balanced routing): the more capable model is used only while the budget permits: from the CRITICAL level of the month's hard limit on, escalation is skipped (recorded on the run).
    let esc: AiRunRow | null = null, escalationSkipped: string | null = null;
    const wantsEscalation = role === "PRIMARY" && route.escalation !== null && (invalid !== null || (q !== null && !q.passed));
    if (wantsEscalation && (monthCommitted === null || exhaustedPct(hardLimitUsd(policy, this.now()), monthCommitted) >= policy.criticalPct)) escalationSkipped = "BUDGET_CRITICAL";
    if (wantsEscalation && !escalationSkipped) {
      const child = await this.execute(userId, task, { ...o, idempotencyKey: `esc:${sha(run.id).slice(0, 40)}`, routeRole: "ESCALATION", parentRunId: run.id, evidenceText, evidenceItems: items, pick: null });
      esc = child.run;
    }
    const escScore = typeof esc?.quality?.["score"] === "number" ? (esc.quality["score"] as number) : null, escOk = esc?.status === "SUCCEEDED";
    const accepted = escOk && (invalid || escScore === null || q === null || escScore >= q.score) ? "ESCALATION" : invalid ? "NONE" : "PRIMARY";
    const quality = { score: q?.score ?? 0, passed: q?.passed ?? false, reasons: invalid ? [`the answer was refused: ${invalid}`] : q?.reasons ?? [], minScore: route.qualityMin, escalation: esc ? { runId: esc.id, status: esc.status, score: escScore } : null, accepted, ...(escalationSkipped ? { escalationSkipped } : {}) };
    const base = { provider: GATEWAY_PROVIDER, model: c.model ?? u.model, attempts, inputTokens: c.inputTokens, outputTokens: c.outputTokens, costClass, actualCostUsd: c.costUsd, estimatedCostUsd: est, quality, upstreamProvider: c.upstreamProvider };
    if (invalid) return finish({ status: "FAILED", ...base, errorCode: invalid }, esc);
    return finish({ status: "SUCCEEDED", ...base, output: { ...(parsed as { ok: true; value: Record<string, unknown> }).value, _label: "AI_DERIVED", _advisory: true } }, esc);
  }
  /** ONE billing row per run, leg, model and attempt (the database refuses a duplicate). A failed attempt costs 0 here; what it may have cost stays counted on the reservation as uncertain. */
  private async recordUsage(userId: string, runId: string, task: string, agent: string | null, model: string, leg: "PRIMARY" | "FALLBACK" | "ESCALATION", outcome: string, failure: string, c: { inT: number; outT: number; cached: number | null; est: number | null; actual: number | null; costClass: string; actualModel: string | null; upstream: string | null; generationId: string | null } | null, ms: number, err: string | null, attempt = 1): Promise<void> {
    const spec = TASK_SPECS[task as AiTask];
    await createAiUsageStore(this.d.db, userId).record({ id: randomUUID(), at: this.now().toISOString(), userId, task, provider: GATEWAY_PROVIDER, model, promptId: spec.prompt.id, promptVersion: spec.prompt.version, promptSha256: spec.prompt.sha256, inputTokens: c?.inT ?? 0, outputTokens: c?.outT ?? 0, costUsd: c?.est ?? 0, latencyMs: Math.max(0, ms), attempt, outcome, errorKind: err,
      requestId: runId, gatewayVersion: "openrouter-router-v2", costClass: (c?.costClass ?? "NONE") as "ACTUAL" | "ESTIMATED" | "UNKNOWN" | "NONE", providerCostUsd: c?.actual ?? null, runId, failureClass: failure, routeRole: leg, actualModel: c?.actualModel && MODEL_ID.test(c.actualModel) ? c.actualModel : null, upstreamProvider: c?.upstream ?? null,
      cachedTokens: c?.cached ?? null, providerRequestId: c?.generationId ?? null, agent: agent && AGENT.test(agent) ? agent : null });
  }
  /** Public evidence only, read-only, bounded; each item is numbered (E1, E2, ...) and labelled with its source. Unknown references fail the run (nothing is fabricated). */
  private async evidence(refs: Array<{ kind: string; id: string }>): Promise<{ text: string; items: number }> {
    const lines: string[] = [];
    for (const [i, r] of refs.entries()) {
      const res = r.kind === "news_evidence"
        ? await this.d.db.execute(sql`select e.headline, e.source_url, e.source_timestamp, s.name from news_evidence e join news_sources s on s.id = e.news_source_id where e.id = ${r.id}::uuid`)
        : await this.d.db.execute(sql`select source, series_code, observed_at, value::text as value, unit from macro_observations where id = ${r.id}::uuid`);
      const row = rowsOf(res)[0]; if (!row) throw new Error("missing evidence");
      lines.push(r.kind === "news_evidence" ? `E${i + 1} [news_evidence ${r.id}] ${String(row["name"]).slice(0, 80)} | ${new Date(row["source_timestamp"] as string).toISOString()} | ${String(row["headline"]).slice(0, 300)}` : `E${i + 1} [macro_observation ${r.id}] ${row["source"]} ${row["series_code"]} ${new Date(row["observed_at"] as string).toISOString().slice(0, 10)} = ${row["value"]} ${row["unit"] ?? ""}`);
    }
    return { text: lines.join("\n").slice(0, 1900), items: lines.length };
  }
}
export { AI_TASKS };
