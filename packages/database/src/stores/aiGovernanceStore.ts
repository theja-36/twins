import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

/**
 * Persistence for AI governance (Stage 10.6, migration 0054). The model catalogue and task routes are PLATFORM data (no user data in them); approval, administrator prices and routes are changed only
 * under an ADMIN binding (the database guard refuses anyone else). Task runs are owner-scoped (FORCE RLS). Budget reservations are reached only through the SECURITY DEFINER functions.
 */
type X = Pick<Db, "execute">;
const x = (tx: unknown): X => tx as X;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

export type AiProviderId = "openai" | "anthropic" | "openrouter";
export interface CatalogueEntry { modelId: string; displayName: string; lifecycle: string | null; contextWindow: number | null; maxOutputTokens: number | null; inputModalities: string[]; outputModalities: string[]; capabilities: Record<string, unknown>; price: { inputPerMTok: number; outputPerMTok: number } | null }
export interface AiModelRow { provider: AiProviderId; modelId: string; displayName: string; listed: boolean; lifecycle: string | null; contextWindow: number | null; maxOutputTokens: number | null; inputModalities: string[]; outputModalities: string[]; capabilities: Record<string, unknown>;
  inputPricePerMTok: number | null; outputPricePerMTok: number | null; priceSource: "PROVIDER_API" | "ADMIN_ENTERED" | null; priceReference: string | null; priceVerifiedAt: string | null; catalogueSeenAt: string; approval: "UNREVIEWED" | "APPROVED" | "DISABLED"; approvalAt: string | null; approvalNote: string | null; lastSuccessAt: string | null }
const mapModel = (r: Record<string, unknown>): AiModelRow => ({ provider: r["provider"] as AiProviderId, modelId: r["model_id"] as string, displayName: r["display_name"] as string, listed: r["listed"] === true, lifecycle: (r["lifecycle"] as string | null) ?? null, contextWindow: num(r["context_window"]), maxOutputTokens: num(r["max_output_tokens"]),
  inputModalities: (r["input_modalities"] as string[] | null) ?? [], outputModalities: (r["output_modalities"] as string[] | null) ?? [], capabilities: (r["capabilities"] ?? {}) as Record<string, unknown>, inputPricePerMTok: num(r["input_price_per_mtok"]), outputPricePerMTok: num(r["output_price_per_mtok"]),
  priceSource: (r["price_source"] as AiModelRow["priceSource"]) ?? null, priceReference: (r["price_reference"] as string | null) ?? null, priceVerifiedAt: iso(r["price_verified_at"]), catalogueSeenAt: iso(r["catalogue_seen_at"]) as string, approval: r["approval"] as AiModelRow["approval"], approvalAt: iso(r["approval_at"]), approvalNote: (r["approval_note"] as string | null) ?? null, lastSuccessAt: iso(r["last_success_at"]) });
const arr = (a: readonly string[]) => sql`${`{${a.map((s) => `"${s.replace(/["\\]/g, "")}"`).join(",")}}`}::text[]`;

/** Upserts what ONE provider listed. A provider-API price is written only when the provider exposed one and never over an administrator-entered price. `complete` = every page was read: models no longer listed are marked so (never deleted). */
export async function upsertAiCatalogue(db: Pick<Db, "transaction">, userId: string, provider: AiProviderId, entries: readonly CatalogueEntry[], complete: boolean): Promise<{ upserted: number; delisted: number }> {
  return withUser(db, userId, async (tx) => {
    for (const e of entries) {
      const p = e.price;
      await x(tx).execute(sql`insert into ai_models (provider, model_id, display_name, listed, lifecycle, context_window, max_output_tokens, input_modalities, output_modalities, capabilities, input_price_per_mtok, output_price_per_mtok, price_source, price_verified_at, catalogue_seen_at)
        values (${provider}, ${e.modelId}, ${e.displayName}, true, ${e.lifecycle}, ${e.contextWindow}, ${e.maxOutputTokens}, ${arr(e.inputModalities)}, ${arr(e.outputModalities)}, ${JSON.stringify(e.capabilities)}::jsonb, ${p?.inputPerMTok ?? null}, ${p?.outputPerMTok ?? null}, ${p ? "PROVIDER_API" : null}, ${p ? sql`now()` : null}, now())
        on conflict (provider, model_id) do update set display_name = excluded.display_name, listed = true, lifecycle = excluded.lifecycle, context_window = excluded.context_window, max_output_tokens = excluded.max_output_tokens, input_modalities = excluded.input_modalities, output_modalities = excluded.output_modalities, capabilities = excluded.capabilities, catalogue_seen_at = now(),
          input_price_per_mtok = case when ai_models.price_source = 'ADMIN_ENTERED' then ai_models.input_price_per_mtok when excluded.price_source is null then null else excluded.input_price_per_mtok end,
          output_price_per_mtok = case when ai_models.price_source = 'ADMIN_ENTERED' then ai_models.output_price_per_mtok when excluded.price_source is null then null else excluded.output_price_per_mtok end,
          price_verified_at = case when ai_models.price_source = 'ADMIN_ENTERED' then ai_models.price_verified_at when excluded.price_source is null then null else now() end,
          price_source = case when ai_models.price_source = 'ADMIN_ENTERED' then 'ADMIN_ENTERED' else excluded.price_source end`);
    }
    let delisted = 0;
    if (complete) { const ids = entries.map((e) => e.modelId); delisted = rowsOf(await x(tx).execute(sql`update ai_models set listed = false where provider = ${provider} and listed and not (model_id = any(${arr(ids)})) returning model_id`)).length; }
    return { upserted: entries.length, delisted };
  });
}
export async function listAiModels(db: Pick<Db, "transaction">, userId: string): Promise<AiModelRow[]> { return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from ai_models order by provider, model_id limit 5000`)).map(mapModel)); }
export async function getAiModel(db: Pick<Db, "transaction">, userId: string, provider: string, modelId: string): Promise<AiModelRow | null> { return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from ai_models where provider = ${provider} and model_id = ${modelId}`)); return r[0] ? mapModel(r[0]) : null; }); }
export async function setAiModelApproval(db: Pick<Db, "transaction">, adminId: string, provider: string, modelId: string, approval: "APPROVED" | "DISABLED" | "UNREVIEWED", note: string | null): Promise<AiModelRow | null> {
  return withUser(db, adminId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`update ai_models set approval = ${approval}, approval_note = ${note} where provider = ${provider} and model_id = ${modelId} returning *`)); return r[0] ? mapModel(r[0]) : null; });
}
/** An administrator records a price they verified on the provider's official pricing page (with that page as the reference). Pass null prices to clear it (back to UNKNOWN). */
export async function setAiModelPrice(db: Pick<Db, "transaction">, adminId: string, provider: string, modelId: string, p: { inputPerMTok: number; outputPerMTok: number; reference: string } | null): Promise<AiModelRow | null> {
  return withUser(db, adminId, async (tx) => { const r = rowsOf(await x(tx).execute(p
    ? sql`update ai_models set input_price_per_mtok = ${p.inputPerMTok}, output_price_per_mtok = ${p.outputPerMTok}, price_source = 'ADMIN_ENTERED', price_reference = ${p.reference}, price_verified_at = now() where provider = ${provider} and model_id = ${modelId} returning *`
    : sql`update ai_models set input_price_per_mtok = null, output_price_per_mtok = null, price_source = null, price_reference = null, price_verified_at = null where provider = ${provider} and model_id = ${modelId} returning *`)); return r[0] ? mapModel(r[0]) : null; });
}
export async function markAiModelSuccess(db: Pick<Db, "transaction">, userId: string, provider: string, modelId: string): Promise<void> { await withUser(db, userId, async (tx) => { await x(tx).execute(sql`update ai_models set last_success_at = now() where provider = ${provider} and model_id = ${modelId}`); }); }

export interface ModelRef { provider: string; model: string }
export interface AiRouteRow { task: string; enabled: boolean; primary: ModelRef | null; fallback: ModelRef | null; maxOutputTokens: number; timeoutMs: number; updatedAt: string; updatedBy: string | null;
  /** D49 (0077): the quality-escalation model (kept apart from the technical fallback), the agent's monthly allowance, its request-ceiling class, its input bound and the minimum quality score. */
  escalation: ModelRef | null; monthlyBudgetUsd: number; complex: boolean; maxInputTokens: number; qualityMin: number }
const ref = (p: unknown, m: unknown): ModelRef | null => (p ? { provider: p as string, model: m as string } : null);
const mapRoute = (r: Record<string, unknown>): AiRouteRow => ({ task: r["task"] as string, enabled: r["enabled"] === true, primary: ref(r["primary_provider"], r["primary_model"]), fallback: ref(r["fallback_provider"], r["fallback_model"]), maxOutputTokens: Number(r["max_output_tokens"]), timeoutMs: Number(r["timeout_ms"]), updatedAt: iso(r["updated_at"]) as string, updatedBy: r["updated_by"] ? String(r["updated_by"]).slice(0, 8) : null,
  escalation: ref(r["escalation_provider"], r["escalation_model"]), monthlyBudgetUsd: Number(r["monthly_budget_usd"] ?? 0), complex: r["complex"] === true, maxInputTokens: Number(r["max_input_tokens"] ?? 4000), qualityMin: Number(r["quality_min"] ?? 0.6) });
export async function listAiRoutes(db: Pick<Db, "transaction">, userId: string): Promise<AiRouteRow[]> { return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from ai_task_routes order by task`)).map(mapRoute)); }
export interface AiRouteUpdate { enabled: boolean; primary: ModelRef | null; fallback: ModelRef | null; maxOutputTokens: number; timeoutMs: number; escalation?: ModelRef | null; monthlyBudgetUsd?: number; complex?: boolean; maxInputTokens?: number; qualityMin?: number }
export async function updateAiRoute(db: Pick<Db, "transaction">, adminId: string, task: string, o: AiRouteUpdate): Promise<AiRouteRow | null> {
  return withUser(db, adminId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`update ai_task_routes set enabled = ${o.enabled}, primary_provider = ${o.primary?.provider ?? null}, primary_model = ${o.primary?.model ?? null}, fallback_provider = ${o.fallback?.provider ?? null}, fallback_model = ${o.fallback?.model ?? null}, max_output_tokens = ${o.maxOutputTokens}, timeout_ms = ${o.timeoutMs},
    escalation_provider = ${o.escalation === undefined ? sql`escalation_provider` : (o.escalation?.provider ?? null)}, escalation_model = ${o.escalation === undefined ? sql`escalation_model` : (o.escalation?.model ?? null)},
    monthly_budget_usd = ${o.monthlyBudgetUsd === undefined ? sql`monthly_budget_usd` : o.monthlyBudgetUsd}, complex = ${o.complex === undefined ? sql`complex` : o.complex}, max_input_tokens = ${o.maxInputTokens === undefined ? sql`max_input_tokens` : o.maxInputTokens}, quality_min = ${o.qualityMin === undefined ? sql`quality_min` : o.qualityMin}
    where task = ${task} returning *`)); return r[0] ? mapRoute(r[0]) : null; });
}

export interface AiRunRow { id: string; task: string; status: "RUNNING" | "SUCCEEDED" | "FAILED" | "BLOCKED" | "UNCERTAIN"; requestedAt: string; respondedAt: string | null; provider: string | null; model: string | null; attempts: Array<Record<string, unknown>>; promptId: string | null; promptVersion: string | null; promptSha256: string | null; inputChars: number; evidenceRefs: Array<{ kind: string; id: string }>; label: "AI_DERIVED"; output: Record<string, unknown> | null; inputTokens: number | null; outputTokens: number | null; costClass: string | null; actualCostUsd: number | null; estimatedCostUsd: number | null; errorCode: string | null;
  /** D49 (0077) */ agent: string | null; routeRole: "PRIMARY" | "ESCALATION"; parentRunId: string | null; quality: Record<string, unknown> | null; upstreamProvider: string | null }
const mapRun = (r: Record<string, unknown>): AiRunRow => ({ id: r["id"] as string, task: r["task"] as string, status: r["status"] as AiRunRow["status"], requestedAt: iso(r["requested_at"]) as string, respondedAt: iso(r["responded_at"]), provider: (r["provider"] as string | null) ?? null, model: (r["model"] as string | null) ?? null, attempts: (r["attempts"] ?? []) as Array<Record<string, unknown>>, promptId: (r["prompt_id"] as string | null) ?? null, promptVersion: (r["prompt_version"] as string | null) ?? null, promptSha256: (r["prompt_sha256"] as string | null) ?? null,
  inputChars: Number(r["input_chars"]), evidenceRefs: (r["evidence_refs"] ?? []) as Array<{ kind: string; id: string }>, label: "AI_DERIVED", output: (r["output"] ?? null) as Record<string, unknown> | null, inputTokens: num(r["input_tokens"]), outputTokens: num(r["output_tokens"]), costClass: (r["cost_class"] as string | null) ?? null, actualCostUsd: num(r["actual_cost_usd"]), estimatedCostUsd: num(r["estimated_cost_usd"]), errorCode: (r["error_code"] as string | null) ?? null,
  agent: (r["agent"] as string | null) ?? null, routeRole: (r["route_role"] as AiRunRow["routeRole"] | undefined) ?? "PRIMARY", parentRunId: (r["parent_run_id"] as string | null) ?? null, quality: (r["quality"] ?? null) as Record<string, unknown> | null, upstreamProvider: (r["upstream_provider"] as string | null) ?? null });
export async function startAiRun(db: Pick<Db, "transaction">, userId: string, o: { task: string; idempotencyKey: string; inputSha256: string; inputChars: number; evidenceRefs: Array<{ kind: string; id: string }>; agent?: string | null; routeRole?: "PRIMARY" | "ESCALATION"; parentRunId?: string | null }): Promise<{ run: AiRunRow; created: boolean }> {
  return withUser(db, userId, async (tx) => {
    const ins = rowsOf(await x(tx).execute(sql`insert into ai_task_runs (id, user_id, task, idempotency_key, input_sha256, input_chars, evidence_refs, agent, route_role, parent_run_id) values (gen_random_uuid(), ${userId}::uuid, ${o.task}, ${o.idempotencyKey}, ${o.inputSha256}, ${o.inputChars}, ${JSON.stringify(o.evidenceRefs)}::jsonb, ${o.agent ?? null}, ${o.routeRole ?? "PRIMARY"}, ${o.parentRunId ?? null}::uuid) on conflict (user_id, idempotency_key) do nothing returning *`));
    if (ins[0]) return { run: mapRun(ins[0]), created: true };
    return { run: mapRun(rowsOf(await x(tx).execute(sql`select * from ai_task_runs where user_id = ${userId}::uuid and idempotency_key = ${o.idempotencyKey}`))[0] as Record<string, unknown>), created: false };
  });
}
export async function finishAiRun(db: Pick<Db, "transaction">, userId: string, runId: string, o: { status: Exclude<AiRunRow["status"], "RUNNING">; provider: string | null; model: string | null; attempts: Array<Record<string, unknown>>; promptId: string | null; promptVersion: string | null; promptSha256: string | null; output: Record<string, unknown> | null; inputTokens: number | null; outputTokens: number | null; costClass: string | null; actualCostUsd: number | null; estimatedCostUsd: number | null; errorCode: string | null; quality?: Record<string, unknown> | null; upstreamProvider?: string | null }): Promise<AiRunRow | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`update ai_task_runs set status = ${o.status}, responded_at = now(), provider = ${o.provider}, model = ${o.model}, attempts = ${JSON.stringify(o.attempts)}::jsonb, prompt_id = ${o.promptId}, prompt_version = ${o.promptVersion}, prompt_sha256 = ${o.promptSha256}, output = ${o.output === null ? null : JSON.stringify(o.output)}::jsonb, input_tokens = ${o.inputTokens}, output_tokens = ${o.outputTokens}, cost_class = ${o.costClass}, actual_cost_usd = ${o.actualCostUsd}, estimated_cost_usd = ${o.estimatedCostUsd}, error_code = ${o.errorCode}, quality = ${o.quality ? JSON.stringify(o.quality) : null}::jsonb, upstream_provider = ${o.upstreamProvider ?? null} where id = ${runId}::uuid and user_id = ${userId}::uuid and status = 'RUNNING' returning *`)); return r[0] ? mapRun(r[0]) : null; });
}
export async function listAiRuns(db: Pick<Db, "transaction">, userId: string, limit = 50): Promise<AiRunRow[]> { return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from ai_task_runs where user_id = ${userId}::uuid order by requested_at desc, id limit ${limit}`)).map(mapRun)); }
export async function getAiRun(db: Pick<Db, "transaction">, userId: string, id: string): Promise<AiRunRow | null> { return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from ai_task_runs where id = ${id}::uuid and user_id = ${userId}::uuid`)); return r[0] ? mapRun(r[0]) : null; }); }

/** D50 (0078): the Stage 10.6 env-limit reservation (twins_ai_reserve) is retired in the database (it always answers DENIED); every reservation goes through reserveAiBudgetPolicy. */
export async function settleAiBudget(db: Pick<Db, "transaction">, userId: string, runId: string, o: { actualUsd: number | null; estimatedUsd: number | null; uncertainUsd: number; release: boolean }): Promise<"SETTLED" | "RELEASED" | "NOOP" | "DENIED"> {
  return withUser(db, userId, async (tx) => String(rowsOf(await x(tx).execute(sql`select twins_ai_settle(${runId}::uuid, ${o.actualUsd}::numeric, ${o.estimatedUsd}::numeric, ${o.uncertainUsd}::numeric, ${o.release}) as r`))[0]?.["r"] ?? "DENIED") as "SETTLED" | "RELEASED" | "NOOP" | "DENIED");
}
export async function aiBudgetUsage(db: Pick<Db, "transaction">, userId: string): Promise<Record<string, number>> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from twins_ai_budget_usage()`))[0] ?? {}; return { userDayUsd: Number(r["user_day"] ?? 0), userMonthUsd: Number(r["user_month"] ?? 0), platformDayUsd: Number(r["platform_day"] ?? 0), platformMonthUsd: Number(r["platform_month"] ?? 0), platformActualMonthUsd: Number(r["platform_actual_month"] ?? 0), platformEstimatedMonthUsd: Number(r["platform_estimated_month"] ?? 0), platformUncertainMonthUsd: Number(r["platform_uncertain_month"] ?? 0), platformReservedMonthUsd: Number(r["platform_reserved_month"] ?? 0) }; });
}
export interface UsageBreakdownRow { provider: string; model: string; task: string; outcome: string; costClass: string; requests: number; inputTokens: number; outputTokens: number; costUsd: number }
const mapBd = (r: Record<string, unknown>): UsageBreakdownRow => ({ provider: r["provider"] as string, model: r["model"] as string, task: r["task"] as string, outcome: r["outcome"] as string, costClass: r["cost_class"] as string, requests: Number(r["requests"]), inputTokens: Number(r["input_tokens"]), outputTokens: Number(r["output_tokens"]), costUsd: Number(r["cost_usd"]) });
export async function aiPlatformBreakdown(db: Pick<Db, "transaction">, userId: string): Promise<UsageBreakdownRow[]> { return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from twins_ai_platform_breakdown()`)).map(mapBd)); }
export async function aiUserBreakdown(db: Pick<Db, "transaction">, userId: string): Promise<UsageBreakdownRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select provider, model, task, outcome, cost_class, count(*) as requests, coalesce(sum(input_tokens), 0) as input_tokens, coalesce(sum(output_tokens), 0) as output_tokens, coalesce(sum(coalesce(provider_cost_usd, cost_usd)), 0) as cost_usd
    from ai_usage_records where user_id = ${userId}::uuid and occurred_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC' group by 1, 2, 3, 4, 5 order by 1, 2, 3, 4, 5 limit 500`)).map(mapBd));
}

// ---- D49 (migration 0077): the platform budget policy, THE OpenRouter connection, spend and analytics -----------------------------------------------------------------------------------------------
export type AiPolicyReserveResult = "RESERVED" | "ALREADY" | "PAUSED" | "MONTHLY" | "WEEKLY" | "DAILY" | "TASK" | "AGENT_UNKNOWN" | "AGENT_DISABLED" | "AGENT" | "REQUEST" | "CONCURRENCY" | "NO_POLICY" | "DENIED";
/** Reserves a run's worst case against the platform policy (every limit is read from the policy row and the run's route INSIDE the database, under the global lock). */
export async function reserveAiBudgetPolicy(db: Pick<Db, "transaction">, userId: string, runId: string, capUsd: number, maxSingleUsd: number): Promise<AiPolicyReserveResult> {
  return withUser(db, userId, async (tx) => String(rowsOf(await x(tx).execute(sql`select twins_ai_reserve_policy(${runId}::uuid, ${capUsd}::numeric, ${maxSingleUsd}::numeric) as r`))[0]?.["r"] ?? "DENIED") as AiPolicyReserveResult);
}
/**
 * D50 (0078): TWINS owns the AI budget. The hard stop is monthlyTotalUsd x hardLimitPct (+ this calendar month's owner override); warnPct / criticalPct raise alerts. Calendar month (UTC), USD.
 * The OpenRouter key's own credit limit is NOT part of the policy (it is shown as a provider fact only).
 */
export interface AiBudgetPolicy { monthlyTotalUsd: number; warnPct: number; criticalPct: number; hardLimitPct: number; resetPeriod: "CALENDAR_MONTH"; currency: "USD"; weeklyTargetUsd: number; dailyTargetUsd: number; defaultRequestUsd: number; complexRequestUsd: number;
  maxInputTokens: number; maxOutputTokens: number; maxConcurrent: number; dataCollectionDeny: boolean; zeroDataRetention: boolean; paused: boolean; pausedReason: string | null; pausedAt: string | null; pausedBy: string | null;
  overrideUsd: number | null; overrideMonth: string | null; overrideReason: string | null; version: number; updatedAt: string; updatedBy: string | null }
const day10 = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const mapPolicy = (r: Record<string, unknown>): AiBudgetPolicy => ({ monthlyTotalUsd: Number(r["monthly_total_usd"]), warnPct: Number(r["warn_pct"]), criticalPct: Number(r["critical_pct"]), hardLimitPct: Number(r["hard_limit_pct"]), resetPeriod: "CALENDAR_MONTH", currency: "USD",
  weeklyTargetUsd: Number(r["weekly_target_usd"]), dailyTargetUsd: Number(r["daily_target_usd"]), defaultRequestUsd: Number(r["default_request_usd"]), complexRequestUsd: Number(r["complex_request_usd"]),
  maxInputTokens: Number(r["max_input_tokens"]), maxOutputTokens: Number(r["max_output_tokens"]), maxConcurrent: Number(r["max_concurrent"]), dataCollectionDeny: r["data_collection_deny"] === true, zeroDataRetention: r["zero_data_retention"] === true,
  paused: r["paused"] === true, pausedReason: (r["paused_reason"] as string | null) ?? null, pausedAt: iso(r["paused_at"]), pausedBy: r["paused_by"] ? String(r["paused_by"]).slice(0, 8) : null,
  overrideUsd: num(r["override_usd"]), overrideMonth: day10(r["override_month"]), overrideReason: (r["override_reason"] as string | null) ?? null, version: Number(r["version"]), updatedAt: iso(r["updated_at"]) as string, updatedBy: r["updated_by"] ? String(r["updated_by"]).slice(0, 8) : null });
export async function getAiBudgetPolicy(db: Pick<Db, "transaction">, userId: string): Promise<AiBudgetPolicy | null> { return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from ai_budget_policy where id = 1`)); return r[0] ? mapPolicy(r[0]) : null; }); }
export type AiBudgetPolicyInput = Pick<AiBudgetPolicy, "monthlyTotalUsd" | "warnPct" | "criticalPct" | "hardLimitPct" | "weeklyTargetUsd" | "dailyTargetUsd" | "defaultRequestUsd" | "complexRequestUsd" | "maxInputTokens" | "maxOutputTokens" | "maxConcurrent" | "dataCollectionDeny" | "zeroDataRetention">;
/** Optimistic: the update applies only to the version the owner was looking at (null = a newer version exists). The database guard refuses anyone but the platform owner. */
export async function updateAiBudgetPolicy(db: Pick<Db, "transaction">, adminId: string, expectedVersion: number, p: AiBudgetPolicyInput): Promise<AiBudgetPolicy | null> {
  return withUser(db, adminId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`update ai_budget_policy set monthly_total_usd = ${p.monthlyTotalUsd}, warn_pct = ${p.warnPct}, critical_pct = ${p.criticalPct}, hard_limit_pct = ${p.hardLimitPct}, weekly_target_usd = ${p.weeklyTargetUsd}, daily_target_usd = ${p.dailyTargetUsd},
    default_request_usd = ${p.defaultRequestUsd}, complex_request_usd = ${p.complexRequestUsd}, max_input_tokens = ${p.maxInputTokens}, max_output_tokens = ${p.maxOutputTokens}, max_concurrent = ${p.maxConcurrent}, data_collection_deny = ${p.dataCollectionDeny}, zero_data_retention = ${p.zeroDataRetention}
    where id = 1 and version = ${expectedVersion} returning *`)); return r[0] ? mapPolicy(r[0]) : null; });
}
/** Pauses or resumes ALL paid AI (owner only, optimistic). The database records who and when; resuming clears the reason. */
export async function setAiPaused(db: Pick<Db, "transaction">, ownerId: string, expectedVersion: number, paused: boolean, reason: string | null): Promise<AiBudgetPolicy | null> {
  return withUser(db, ownerId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`update ai_budget_policy set paused = ${paused}, paused_reason = ${paused ? reason : null} where id = 1 and version = ${expectedVersion} returning *`)); return r[0] ? mapPolicy(r[0]) : null; });
}
/** A month-scoped budget override (owner only, optimistic): extra USD for ONE calendar month (UTC), expiring by itself; null clears it. */
export async function setAiOverride(db: Pick<Db, "transaction">, ownerId: string, expectedVersion: number, o: { usd: number; month: string; reason: string } | null): Promise<AiBudgetPolicy | null> {
  return withUser(db, ownerId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`update ai_budget_policy set override_usd = ${o?.usd ?? null}, override_month = ${o?.month ?? null}::date, override_reason = ${o?.reason ?? null} where id = 1 and version = ${expectedVersion} returning *`)); return r[0] ? mapPolicy(r[0]) : null; });
}
export interface AiPolicyVersion { version: number; changedAt: string; changedBy: string | null; snapshot: Record<string, unknown> }
/** Budget history: every policy version, newest first (immutable snapshots written by the policy's own trigger). */
export async function aiPolicyHistory(db: Pick<Db, "transaction">, userId: string, limit = 50): Promise<AiPolicyVersion[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select version, snapshot, changed_by, changed_at from ai_budget_policy_history order by version desc limit ${Math.max(1, Math.min(limit, 200))}`)).map((r) => ({ version: Number(r["version"]), changedAt: iso(r["changed_at"]) as string, changedBy: r["changed_by"] ? String(r["changed_by"]).slice(0, 8) : null, snapshot: (r["snapshot"] ?? {}) as Record<string, unknown> })));
}
export interface AiMonthRow { month: string; committedUsd: number; actualUsd: number; estimatedUsd: number; uncertainUsd: number; reconciledUsd: number; runs: number; released: number }
export async function aiMonthlyHistory(db: Pick<Db, "transaction">, userId: string, months: number): Promise<AiMonthRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from twins_ai_monthly_history(${months}::integer)`)).map((r) => ({ month: day10(r["month"]) as string, committedUsd: Number(r["committed"]), actualUsd: Number(r["actual"]), estimatedUsd: Number(r["estimated"]), uncertainUsd: Number(r["uncertain"]), reconciledUsd: Number(r["reconciled"]), runs: Number(r["runs"]), released: Number(r["released"]) })));
}
export interface AiAgentBudgetRow { agent: string; enabled: boolean; monthlyBudgetUsd: number | null; updatedAt: string; updatedBy: string | null }
const mapAgentBudget = (r: Record<string, unknown>): AiAgentBudgetRow => ({ agent: r["agent"] as string, enabled: r["enabled"] === true, monthlyBudgetUsd: num(r["monthly_budget_usd"]), updatedAt: iso(r["updated_at"]) as string, updatedBy: r["updated_by"] ? String(r["updated_by"]).slice(0, 8) : null });
export async function listAiAgentBudgets(db: Pick<Db, "transaction">, userId: string): Promise<AiAgentBudgetRow[]> { return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from ai_agent_budgets order by agent`)).map(mapAgentBudget)); }
/** The platform owner switches an agent on or off and sets (or clears, with null) its own monthly cap. The database guard refuses anyone else. */
export async function updateAiAgentBudget(db: Pick<Db, "transaction">, ownerId: string, agent: string, o: { enabled: boolean; monthlyBudgetUsd: number | null }): Promise<AiAgentBudgetRow | null> {
  return withUser(db, ownerId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`update ai_agent_budgets set enabled = ${o.enabled}, monthly_budget_usd = ${o.monthlyBudgetUsd} where agent = ${agent} returning *`)); return r[0] ? mapAgentBudget(r[0]) : null; });
}
export async function aiAgentBudgetSpend(db: Pick<Db, "transaction">, userId: string): Promise<Array<{ agent: string; monthCommittedUsd: number; monthActualUsd: number; runs: number }>> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from twins_ai_agent_budget_spend()`)).map((r) => ({ agent: r["agent"] as string, monthCommittedUsd: Number(r["month_committed"]), monthActualUsd: Number(r["month_actual"]), runs: Number(r["runs"]) })));
}
export async function aiReconcileCandidates(db: Pick<Db, "transaction">, userId: string, limit: number): Promise<Array<{ runId: string; generationId: string; estimatedUsd: number; createdAt: string }>> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from twins_ai_reconcile_candidates(${limit}::integer)`)).map((r) => ({ runId: r["run_id"] as string, generationId: r["generation_id"] as string, estimatedUsd: Number(r["estimated_usd"]), createdAt: iso(r["created_at"]) as string })));
}
export type AiReconcileResult = "RECONCILED" | "ALREADY" | "NOT_RECONCILABLE" | "DENIED";
export async function aiReconcileActual(db: Pick<Db, "transaction">, adminId: string, runId: string, generationId: string, actualUsd: number, cachedTokens: number | null): Promise<AiReconcileResult> {
  return withUser(db, adminId, async (tx) => String(rowsOf(await x(tx).execute(sql`select twins_ai_reconcile_actual(${runId}::uuid, ${generationId}, ${actualUsd}::numeric, ${cachedTokens}::integer) as r`))[0]?.["r"] ?? "DENIED") as AiReconcileResult);
}
export interface AiSpendSummary { dayCommittedUsd: number; weekCommittedUsd: number; monthCommittedUsd: number; monthActualUsd: number; monthEstimatedUsd: number; monthUncertainUsd: number; monthReconciledUsd: number; reservedUsd: number; inFlight: number; monthRuns: number }
export async function aiSpendSummary(db: Pick<Db, "transaction">, userId: string): Promise<AiSpendSummary> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from twins_ai_spend_summary()`))[0] ?? {}; return { dayCommittedUsd: Number(r["day_committed"] ?? 0), weekCommittedUsd: Number(r["week_committed"] ?? 0), monthCommittedUsd: Number(r["month_committed"] ?? 0), monthActualUsd: Number(r["month_actual"] ?? 0), monthEstimatedUsd: Number(r["month_estimated"] ?? 0), monthUncertainUsd: Number(r["month_uncertain"] ?? 0), monthReconciledUsd: Number(r["month_reconciled"] ?? 0), reservedUsd: Number(r["month_reserved"] ?? 0), inFlight: Number(r["in_flight"] ?? 0), monthRuns: Number(r["month_runs"] ?? 0) }; });
}
export async function aiAgentSpend(db: Pick<Db, "transaction">, userId: string): Promise<Array<{ task: string; monthCommittedUsd: number; monthActualUsd: number; runs: number }>> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from twins_ai_agent_spend()`)).map((r) => ({ task: r["task"] as string, monthCommittedUsd: Number(r["month_committed"]), monthActualUsd: Number(r["month_actual"]), runs: Number(r["runs"]) })));
}
export interface AiAnalyticsRow { day: string; provider: string; model: string; task: string; agent: string; routeRole: string; outcome: string; failureClass: string | null; costClass: string; requests: number; inputTokens: number; outputTokens: number; cachedTokens: number; actualUsd: number; estimatedUsd: number; latencyMsSum: number; latencyMsMax: number }
export async function aiUsageAnalytics(db: Pick<Db, "transaction">, userId: string, f: { from: string; to: string; model: string | null; task: string | null }): Promise<AiAnalyticsRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from twins_ai_usage_analytics(${f.from}::timestamptz, ${f.to}::timestamptz, ${f.model}, ${f.task})`)).map((r) => ({ day: String(r["day"] instanceof Date ? (r["day"] as Date).toISOString().slice(0, 10) : r["day"]).slice(0, 10), provider: r["provider"] as string, model: r["model"] as string, task: r["task"] as string, agent: (r["agent"] as string | null) ?? "unattributed", routeRole: r["route_role"] as string, outcome: r["outcome"] as string, failureClass: (r["failure_class"] as string | null) ?? null, costClass: r["cost_class"] as string,
    requests: Number(r["requests"]), inputTokens: Number(r["input_tokens"]), outputTokens: Number(r["output_tokens"]), cachedTokens: Number(r["cached_tokens"] ?? 0), actualUsd: Number(r["actual_usd"]), estimatedUsd: Number(r["estimated_usd"]), latencyMsSum: Number(r["latency_ms_sum"]), latencyMsMax: Number(r["latency_ms_max"]) })));
}
export interface AiRequestRow { occurredAt: string; task: string; agent: string | null; provider: string; model: string; actualModel: string | null; upstreamProvider: string | null; routeRole: string; outcome: string; failureClass: string | null; errorKind: string | null; latencyMs: number; inputTokens: number; outputTokens: number; costUsd: number; providerCostUsd: number | null; costClass: string; runId: string | null; cachedTokens: number | null; providerRequestId: string | null; attempt: number }
export async function aiRecentRequests(db: Pick<Db, "transaction">, userId: string, limit: number, failuresOnly: boolean): Promise<AiRequestRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from twins_ai_recent_requests(${limit}::integer, ${failuresOnly})`)).map((r) => ({ occurredAt: iso(r["occurred_at"]) as string, task: r["task"] as string, agent: (r["agent"] as string | null) ?? null, provider: r["provider"] as string, model: r["model"] as string, actualModel: (r["actual_model"] as string | null) ?? null, upstreamProvider: (r["upstream_provider"] as string | null) ?? null, routeRole: r["route_role"] as string, outcome: r["outcome"] as string, failureClass: (r["failure_class"] as string | null) ?? null, errorKind: (r["error_kind"] as string | null) ?? null,
    latencyMs: Number(r["latency_ms"]), inputTokens: Number(r["input_tokens"]), outputTokens: Number(r["output_tokens"]), costUsd: Number(r["cost_usd"]), providerCostUsd: num(r["provider_cost_usd"]), costClass: r["cost_class"] as string, runId: (r["run_id"] as string | null) ?? null, cachedTokens: num(r["cached_tokens"]), providerRequestId: (r["provider_request_id"] as string | null) ?? null, attempt: Number(r["attempt"] ?? 1) })));
}
/** THE OpenRouter connection, seen through the gateway door (any active administrator). `envelope` is SEALED: it is opened only by the API's key ring and never leaves the process. */
export interface AiGatewayConnectionRow { instanceId: string; ownerId: string; adminState: string; authState: string; connectivityState: string; lastTestAt: string | null; lastTestOk: boolean | null; lastErrorCode: string | null; updatedAt: string; credentialVersion: number | null; keyId: string | null; envelope: string | null }
export async function aiGatewayConnections(db: Pick<Db, "transaction">, userId: string): Promise<AiGatewayConnectionRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from twins_ai_gateway()`)).map((r) => ({ instanceId: r["instance_id"] as string, ownerId: r["owner_id"] as string, adminState: r["admin_state"] as string, authState: r["auth_state"] as string, connectivityState: r["connectivity_state"] as string, lastTestAt: iso(r["last_test_at"]), lastTestOk: (r["last_test_ok"] as boolean | null) ?? null, lastErrorCode: (r["last_error_code"] as string | null) ?? null, updatedAt: iso(r["updated_at"]) as string,
    credentialVersion: num(r["credential_version"]), keyId: (r["key_id"] as string | null) ?? null, envelope: (r["envelope"] as string | null) ?? null })));
}
export interface AiGatewayState { keyCheckedAt: string | null; keyLimitUsd: number | null; keyLimitReset: string | null; keyLimitRemainingUsd: number | null; keyUsageMonthlyUsd: number | null; keyFreeTier: boolean | null; catalogueRefreshedAt: string | null; catalogueModels: number | null; catalogueComplete: boolean | null; catalogueError: string | null }
const mapState = (r: Record<string, unknown>): AiGatewayState => ({ keyCheckedAt: iso(r["key_checked_at"]), keyLimitUsd: num(r["key_limit_usd"]), keyLimitReset: (r["key_limit_reset"] as string | null) ?? null, keyLimitRemainingUsd: num(r["key_limit_remaining_usd"]), keyUsageMonthlyUsd: num(r["key_usage_monthly_usd"]), keyFreeTier: (r["key_free_tier"] as boolean | null) ?? null, catalogueRefreshedAt: iso(r["catalogue_refreshed_at"]), catalogueModels: num(r["catalogue_models"]), catalogueComplete: (r["catalogue_complete"] as boolean | null) ?? null, catalogueError: (r["catalogue_error"] as string | null) ?? null });
export async function getAiGatewayState(db: Pick<Db, "transaction">, userId: string): Promise<AiGatewayState> { return withUser(db, userId, async (tx) => mapState(rowsOf(await x(tx).execute(sql`select * from ai_gateway_state where id = 1`))[0] ?? {})); }
export async function recordAiKeyCheck(db: Pick<Db, "transaction">, adminId: string, k: { limitUsd: number | null; limitReset: string | null; limitRemainingUsd: number | null; usageMonthlyUsd: number | null; freeTier: boolean | null }): Promise<void> {
  await withUser(db, adminId, async (tx) => { await x(tx).execute(sql`update ai_gateway_state set key_checked_at = now(), key_limit_usd = ${k.limitUsd}, key_limit_reset = ${k.limitReset}, key_limit_remaining_usd = ${k.limitRemainingUsd}, key_usage_monthly_usd = ${k.usageMonthlyUsd}, key_free_tier = ${k.freeTier} where id = 1`); });
}
export async function recordAiCatalogueRefresh(db: Pick<Db, "transaction">, adminId: string, c: { models: number | null; complete: boolean | null; error: string | null }): Promise<void> {
  await withUser(db, adminId, async (tx) => { await x(tx).execute(c.error ? sql`update ai_gateway_state set catalogue_error = ${c.error} where id = 1` : sql`update ai_gateway_state set catalogue_refreshed_at = now(), catalogue_models = ${c.models}, catalogue_complete = ${c.complete}, catalogue_error = null where id = 1`); });
}
/** Marks one model as no longer available (OpenRouter answered 404 for it) without waiting for the next complete listing. Never deleted. */
export async function markAiModelUnlisted(db: Pick<Db, "transaction">, userId: string, provider: string, modelId: string): Promise<void> { await withUser(db, userId, async (tx) => { await x(tx).execute(sql`update ai_models set listed = false where provider = ${provider} and model_id = ${modelId}`); }); }
