import { sql } from "drizzle-orm";
import { aiBudgetUsage, auditSummaryForEntity, getTelegramConnection, listAiModels, listAiRoutes, listAiRuns, listApprovals, listCollectionRuns, listIngestErrors, listIntegrationEvents, listIntegrationInstances, listIntegrationTestRuns, newsUsage, type IntegrationInstanceRow } from "@twins/database";
import type { Catalogue } from "../integrations/catalogue.js";
import type { ProviderStatusView } from "../providerRegistry.js";
import { sourceById } from "../news/sourceCatalogue.js";
import { classifyFreshness, SERIES_ID } from "../integrations/adapters/fred.js";

/**
 * The Integration Expert TOOL ALLOW-LIST (Stage 10.7). Every tool is READ-ONLY, typed and bounded, and wraps an existing service or store under the CALLER's identity (row-level security applies).
 * There is deliberately no tool that writes, changes state, reads a credential, runs SQL, fetches a URL, executes code or touches the filesystem: such tools do not exist, so no agent can be given one.
 * Tools take only two kinds of argument: a provider id from a fixed list, and a connection id that must be the caller's own connection of the agent's provider. Results are redacted and size-bounded.
 * Live provider calls are NOT made by tools (no network): webhook health, model lists and statuses come from what TWINS has already recorded.
 */
type Db = Parameters<typeof listIntegrationInstances>[0] & Parameters<typeof auditSummaryForEntity>[0];
export interface ToolDeps { db: Db; catalogue: Catalogue; platformStatus: () => Promise<ProviderStatusView>; now?: () => Date }
export interface ToolContext { userId: string; connection: IntegrationInstanceRow | null; deps: ToolDeps }
export const TOOL_PROVIDERS = ["kite", "dhan", "apify", "news-feed", "fred-macro", "telegram-intake", "openai", "anthropic", "openrouter", "kite-market-data", "dhan-option-chain", "all"] as const;
export type ToolProvider = (typeof TOOL_PROVIDERS)[number];
export type ToolArgs = { provider?: ToolProvider };
export interface ToolResult { ok: true; data: unknown; count: number; missing: string | null } // `missing` labels information that does not exist (never filled in)
export interface ToolDef { name: string; description: string; args: readonly ("provider" | "connection")[]; readOnly: true; run(ctx: ToolContext, a: ToolArgs): Promise<ToolResult> }
const ok = (data: unknown, count: number, missing: string | null = null): ToolResult => ({ ok: true, data, count, missing });
const NO_CONN = (): ToolResult => ok(null, 0, "NO_CONNECTION: the user has no connection of this provider (or none selected)");
const conn = (i: IntegrationInstanceRow) => ({ connectionId: i.id, name: i.name, provider: i.providerId, configuration: i.configState, authentication: i.authState, connectivity: i.connectivityState, ingestion: i.ingestionState, quality: i.qualityState, admin: i.adminState, disconnectedAt: i.disconnectedAt, lastTest: { at: i.lastTestAt, ok: i.lastTestOk, errorCode: i.lastErrorCode }, updatedAt: i.updatedAt });

const defs: ToolDef[] = [
  { name: "get_provider_status", description: "Deployment-level provider status recorded by TWINS (data label, last source timestamp, last pass, failures, notes).", args: ["provider"], readOnly: true, async run(c, a) {
    const v = await c.deps.platformStatus(), p = v.providers.find((x) => x.id === a.provider); if (!p) return ok(null, 0, `NOT_IN_PLATFORM_STATUS: ${a.provider} has no deployment-level status entry`);
    return ok({ id: p.id, label: p.label, connection: p.connection, configuration: p.configuration, credentials: p.credentials.map((x) => ({ env: x.env, state: x.state })), lastSourceTimestamp: p.lastSourceTimestamp, dataAgeSeconds: p.dataAgeSeconds, lastIngestedAt: p.lastIngestedAt, lastPass: p.lastPass, consecutiveFailures: p.consecutiveFailures, notes: p.notes.slice(0, 5), limitations: p.limitations.slice(0, 5), generatedAt: v.generatedAt }, 1);
  } },
  { name: "get_provider_capabilities", description: "What the provider integration supports in TWINS (hub support, authentication method, capabilities, required configuration fields by name).", args: ["provider"], readOnly: true, async run(c, a) {
    const m = c.deps.catalogue.manifests.find((x) => x.id === a.provider); if (!m) return ok(null, 0, `NOT_IN_CATALOGUE: ${a.provider}`);
    return ok({ id: m.id, name: m.name, category: m.category, hubSupport: m.hubSupport, authMethod: m.authMethod, capabilities: m.capabilities, fields: m.fields.map((f) => ({ key: f.key, required: f.required, secret: f.secret })), externalSteps: (m.externalSteps ?? []).slice(0, 6), licensingNote: m.licensingNote }, 1);
  } },
  { name: "get_connection_status", description: "The caller's connections of this provider: the six lifecycle dimensions and the last connection test (no credential values).", args: ["provider"], readOnly: true, async run(c, a) {
    const all = (await listIntegrationInstances(c.deps.db, c.userId)).filter((i) => i.providerId === a.provider).slice(0, 5); return all.length ? ok(all.map(conn), all.length) : ok([], 0, "NO_CONNECTION: no connection of this provider");
  } },
  { name: "get_health_history", description: "Recent connection tests and lifecycle events of the selected connection (codes and states only).", args: ["connection"], readOnly: true, async run(c) {
    if (!c.connection) return NO_CONN(); const [t, e] = await Promise.all([listIntegrationTestRuns(c.deps.db, c.userId, c.connection.id, 15), listIntegrationEvents(c.deps.db, c.userId, c.connection.id, 15)]);
    return ok({ tests: t, events: e.map((x) => ({ at: x.at, kind: x.kind, dimension: x.dimension, from: x.from, to: x.to })) }, t.length + e.length, t.length + e.length ? null : "NO_HISTORY");
  } },
  { name: "get_recent_errors", description: "Recent error codes of the selected connection: failed tests, failed lifecycle events and ingestion errors.", args: ["connection"], readOnly: true, async run(c) {
    if (!c.connection) return NO_CONN(); const [t, ie] = await Promise.all([listIntegrationTestRuns(c.deps.db, c.userId, c.connection.id, 20), listIngestErrors(c.deps.db, c.userId, c.connection.id, 20)]);
    const failed = t.filter((x) => !x.ok).map((x) => ({ at: x.at, errorCode: x.errorCode })); return ok({ lastErrorCode: c.connection.lastErrorCode, failedTests: failed, ingestErrors: ie.map((x) => ({ at: x.at, reason: x.reason, ref: x.ref })) }, failed.length + ie.length, failed.length + ie.length ? null : "NO_RECORDED_ERRORS");
  } },
  { name: "get_collection_runs", description: "Recent collection runs of the selected connection (status, counts, error code, provenance, cost cap and provider-reported cost).", args: ["connection"], readOnly: true, async run(c) {
    if (!c.connection) return NO_CONN(); const r = await listCollectionRuns(c.deps.db, c.userId, c.connection.id, 12);
    return ok(r.map((x) => ({ startedAt: x.startedAt, finishedAt: x.finishedAt, status: x.status, fetched: x.fetched, inserted: x.inserted, duplicates: x.duplicates, rejected: x.rejected, errorCode: x.errorCode, provenance: x.provenance, actorId: x.actorId, costCapUsd: x.costCapUsd, actualCostUsd: x.actualCostUsd })), r.length, r.length ? null : "NO_RUNS");
  } },
  { name: "get_ingestion_stats", description: "Aggregate of the selected connection's recent collection runs (by status, totals).", args: ["connection"], readOnly: true, async run(c) {
    if (!c.connection) return NO_CONN(); const r = await listCollectionRuns(c.deps.db, c.userId, c.connection.id, 30); const by: Record<string, number> = {}; for (const x of r) by[x.status] = (by[x.status] ?? 0) + 1;
    return ok({ runs: r.length, byStatus: by, inserted: r.reduce((a, x) => a + x.inserted, 0), duplicates: r.reduce((a, x) => a + x.duplicates, 0), rejected: r.reduce((a, x) => a + x.rejected, 0), lastSuccessAt: r.find((x) => x.status === "SUCCEEDED" || x.status === "PARTIAL")?.startedAt ?? null }, r.length, r.length ? null : "NO_RUNS");
  } },
  { name: "get_source_licence_status", description: "The recorded licence status, permitted use and restrictions of the source behind the selected connection.", args: ["connection"], readOnly: true, async run(c) {
    if (!c.connection) return NO_CONN(); const s = sourceById(c.connection.providerId === "apify" ? "apify" : String(c.connection.config["source"] ?? "")); if (!s) return ok(null, 0, "UNKNOWN_SOURCE");
    return ok({ sourceId: s.id, name: s.name, licence: s.licence, approvalRequired: s.approvalRequired, permittedUse: s.permittedUse, restrictions: s.restrictions, minFrequencyMinutes: s.minFrequencyMinutes, paid: s.paid }, 1);
  } },
  { name: "get_approval_status", description: "Licence and actor approvals requested for the selected connection (status, subject, caps; decided by an administrator).", args: ["connection"], readOnly: true, async run(c) {
    if (!c.connection) return NO_CONN(); const a = await listApprovals(c.deps.db, c.userId, c.connection.id); return ok(a.slice(0, 15).map((x) => ({ kind: x.kind, subject: x.subject, status: x.status, maxItems: x.maxItems, maxCostUsd: x.maxCostUsd, requestedAt: x.requestedAt, decidedAt: x.decidedAt })), a.length, a.length ? null : "NO_APPROVALS");
  } },
  { name: "get_model_catalogue", description: "Models the platform catalogue lists for this AI provider (approval, listed, verified price known, context window, last seen working).", args: ["provider"], readOnly: true, async run(c, a) {
    const m = (await listAiModels(c.deps.db, c.userId)).filter((x) => a.provider === "all" || x.provider === a.provider); return ok(m.slice(0, 25).map((x) => ({ provider: x.provider, model: x.modelId, approval: x.approval, listed: x.listed, priceKnown: x.inputPricePerMTok !== null, priceSource: x.priceSource, contextWindow: x.contextWindow, lastSuccessAt: x.lastSuccessAt })), m.length, m.length ? null : "NO_MODELS_IN_CATALOGUE");
  } },
  { name: "get_model_approval_status", description: "Counts of models by approval status and price knowledge for this AI provider (or all).", args: ["provider"], readOnly: true, async run(c, a) {
    const m = (await listAiModels(c.deps.db, c.userId)).filter((x) => a.provider === "all" || x.provider === a.provider), by: Record<string, number> = {}; for (const x of m) by[x.approval] = (by[x.approval] ?? 0) + 1;
    return ok({ total: m.length, byApproval: by, approvedWithPrice: m.filter((x) => x.approval === "APPROVED" && x.inputPricePerMTok !== null).length, approvedWithoutPrice: m.filter((x) => x.approval === "APPROVED" && x.inputPricePerMTok === null).length, notListed: m.filter((x) => !x.listed).length }, m.length, m.length ? null : "NO_MODELS_IN_CATALOGUE");
  } },
  { name: "get_ai_routing", description: "AI task routing set by administrators (enabled, primary, fallback, bounds).", args: [], readOnly: true, async run(c) { const r = await listAiRoutes(c.deps.db, c.userId); return ok(r.map((x) => ({ task: x.task, enabled: x.enabled, primary: x.primary, fallback: x.fallback, maxOutputTokens: x.maxOutputTokens, timeoutMs: x.timeoutMs })), r.length); } },
  { name: "get_usage_budget", description: "The caller's AI and paid-collection usage against limits, and platform aggregates (no other user's data).", args: [], readOnly: true, async run(c) {
    const [ai, news] = await Promise.all([aiBudgetUsage(c.deps.db, c.userId), newsUsage(c.deps.db, c.userId)]); return ok({ ai, apify: news }, 1);
  } },
  { name: "get_ai_rejections", description: "The caller's recent AI requests that were blocked or failed, with the router's actual reason.", args: [], readOnly: true, async run(c) {
    const r = (await listAiRuns(c.deps.db, c.userId, 40)).filter((x) => x.status !== "SUCCEEDED").slice(0, 12); return ok(r.map((x) => ({ at: x.requestedAt, task: x.task, status: x.status, errorCode: x.errorCode, attempts: x.attempts.slice(0, 3) })), r.length, r.length ? null : "NO_REJECTIONS");
  } },
  { name: "get_webhook_health", description: "Recorded Telegram webhook state and intake counters of the selected connection (no live call to Telegram).", args: ["connection"], readOnly: true, async run(c) {
    if (!c.connection) return NO_CONN(); const t = await getTelegramConnection(c.deps.db, c.userId, c.connection.id); if (!t) return ok(null, 0, "WEBHOOK_NEVER_REGISTERED");
    return ok({ webhookState: t.webhookState, registeredAt: t.registeredAt, removedAt: t.removedAt, lastUpdateAt: t.lastUpdateAt, accepted: t.accepted, replays: t.replays, ignored: t.ignored, rejectedFromUnapprovedChats: t.rejected, approvedChats: String(c.connection.config["chat_ids"] ?? "").split(",").filter(Boolean).length }, 1);
  } },
  { name: "get_series_freshness", description: "For the selected FRED connection: each tracked series' latest stored observation date and its freshness (observation-date based).", args: ["connection"], readOnly: true, async run(c) {
    if (!c.connection) return NO_CONN(); const ids = String(c.connection.config["series"] ?? "").split(",").map((s) => s.trim()).filter((s) => SERIES_ID.test(s)).slice(0, 10); if (!ids.length) return ok([], 0, "NO_TRACKED_SERIES");
    const res = await c.deps.db.execute(sql`select series_code, max(observed_at) as latest, count(*)::int as n, (array_agg(raw_payload->>'frequency' order by observed_at desc))[1] as frequency from macro_observations where source = 'FRED' and series_code = any(${`{${ids.join(",")}}`}::text[]) group by series_code`);
    const rows = ((Array.isArray(res) ? res : (res as { rows?: unknown[] }).rows) ?? []) as Array<Record<string, unknown>>, now = (c.deps.now ?? (() => new Date()))();
    return ok(ids.map((id) => { const r = rows.find((x) => x["series_code"] === id); const latest = r ? new Date(r["latest"] as string).toISOString().slice(0, 10) : null; return { series: id, stored: r ? Number(r["n"]) : 0, latestObservation: latest, frequency: (r?.["frequency"] as string | null) ?? null, freshness: classifyFreshness(String(r?.["frequency"] ?? ""), latest, now).state }; }), ids.length);
  } },
  { name: "get_audit_summary", description: "Recent audit event types and times for the selected connection (no metadata).", args: ["connection"], readOnly: true, async run(c) {
    if (!c.connection) return NO_CONN(); const a = await auditSummaryForEntity(c.deps.db, c.connection.id, 20); return ok(a, a.length, a.length ? null : "NO_AUDIT_EVENTS");
  } },
];
export const TOOLS: ReadonlyMap<string, ToolDef> = new Map(defs.map((d) => [d.name, d]));
export const TOOL_NAMES: readonly string[] = defs.map((d) => d.name);

export class ToolRefusal extends Error { constructor(readonly code: "UNKNOWN_TOOL" | "TOOL_NOT_ALLOWED" | "INVALID_ARGUMENTS") { super(code); this.name = "ToolRefusal"; } }
/** The ONLY way a tool runs: it must exist, be on the agent's allow-list, and receive exactly its declared arguments with valid values. */
export async function callTool(name: unknown, args: unknown, allowed: readonly string[], ctx: ToolContext): Promise<ToolResult> {
  if (typeof name !== "string" || !TOOLS.has(name)) throw new ToolRefusal("UNKNOWN_TOOL");
  if (!allowed.includes(name)) throw new ToolRefusal("TOOL_NOT_ALLOWED");
  const def = TOOLS.get(name) as ToolDef, a = (args ?? {}) as Record<string, unknown>;
  if (typeof a !== "object" || Array.isArray(a)) throw new ToolRefusal("INVALID_ARGUMENTS");
  const keys = Object.keys(a), want = def.args.filter((x) => x === "provider");
  if (keys.some((k) => k !== "provider") || keys.length !== want.length) throw new ToolRefusal("INVALID_ARGUMENTS");
  if (want.length && !(TOOL_PROVIDERS as readonly unknown[]).includes(a["provider"])) throw new ToolRefusal("INVALID_ARGUMENTS");
  return def.run(ctx, a as ToolArgs);
}

const SECRET_KEY = /secret|password|passphrase|api_?key|apikey|envelope|authorization|cookie|private_?key|public_?ref|^(token|access_?token|bot_?token|refresh_?token|session_?token)$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Any long unbroken run of letters/digits (24+) that is not a UUID is treated as a possible credential and masked: TWINS records never need one in evidence. */
const LONG_TOKEN = /[A-Za-z0-9_\-]*[A-Za-z0-9]{24,}[A-Za-z0-9_\-]*/g;
const SECRET_VAL = [/\bsk-[A-Za-z0-9_-]{12,}/g, /\b\d{5,15}:[A-Za-z0-9_-]{30,60}\b/g, /\b[a-z0-9]{32}\b/g, /\bBearer\s+\S+/gi, /\btws_[A-Za-z0-9_-]{20,}/g];
/** Deep redaction and bounding: secret-looking keys are dropped, secret-looking values masked, control characters removed, strings and arrays capped. External text stays DATA. */
export function redact(v: unknown, depth = 0): unknown {
  if (depth > 6) return "[truncated]";
  if (typeof v === "string") { let s = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " "); for (const re of SECRET_VAL) s = s.replace(re, "[redacted]"); s = s.replace(LONG_TOKEN, (m) => (UUID_RE.test(m) ? m : "[redacted]")); return s.length > 300 ? `${s.slice(0, 300)}…` : s; }
  if (Array.isArray(v)) return v.slice(0, 25).map((x) => redact(x, depth + 1));
  if (v && typeof v === "object") { const out: Record<string, unknown> = {}; for (const [k, x] of Object.entries(v).slice(0, 40)) { if (SECRET_KEY.test(k)) continue; out[k] = redact(x, depth + 1); } return out; }
  return v;
}
