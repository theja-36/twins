// @vitest-environment jsdom
/**
 * Terminal · AI Agents. The fetch double stands in for the BFF (as in AdminAiScreen.test.tsx and ops.test.tsx). Checks: the tab from the path, the honest agent inventory (deterministic vs LLM,
 * real route state, the Telegram gate, routes no agent uses, experts), loading/empty/error/permission states, and EVERY write with its exact request body (the classic bodies; the ops
 * reconciliation is also parsed with the strict ReconcileBody schema). No key ever appears.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicUser } from "@twins/api-contracts";
import { ReconcileBody } from "@/bff/schemas.ops";
import { AgentsArea, PATHS } from "./AgentsArea";

const T = "2026-12-03T10:00:00.000Z", INST = "11111111-1111-4111-8111-111111111111", RUN = "22222222-2222-4222-8222-222222222222";
const POLICY = { monthlyTotalUsd: 10, warnPct: 70, criticalPct: 90, hardLimitPct: 100, resetPeriod: "CALENDAR_MONTH", currency: "USD", weeklyTargetUsd: 2.25, dailyTargetUsd: 0.3, defaultRequestUsd: 0.02, complexRequestUsd: 0.05, maxInputTokens: 6000, maxOutputTokens: 1200, maxConcurrent: 3, dataCollectionDeny: true, zeroDataRetention: false,
  paused: false, pausedReason: null, pausedAt: null, pausedBy: null, overrideUsd: null, overrideMonth: null, overrideReason: null, version: 4, updatedAt: T, updatedBy: "aaaaaaaa" };
const AGENT_BUDGETS = [{ agent: "telegram-extraction", label: "Telegram extraction", enabled: true, monthlyBudgetUsd: null, updatedAt: T, updatedBy: null, monthCommittedUsd: 0, monthActualUsd: 0, runs: 0 }, { agent: "workspace", label: "AI workspace", enabled: false, monthlyBudgetUsd: 0.5, updatedAt: T, updatedBy: "aaaaaaaa", monthCommittedUsd: 0, monthActualUsd: 0, runs: 0 }];
const overview = (o: { canEdit?: boolean; policy?: Record<string, unknown>; budget?: Record<string, unknown>; alerts?: unknown[]; state?: string } = {}) => ({
  gateway: { state: o.state ?? "READY", instanceId: INST, ownedByCaller: true, adminState: "ENABLED", authState: "AUTHENTICATED", connectivityState: "CONNECTED", lastTestAt: T, lastTestOk: true, lastErrorCode: null, credentialVersion: 2, connections: 1, provider: "openrouter",
    key: { checkedAt: T, limitUsd: 9, limitReset: null, limitRemainingUsd: 8.6, usageMonthlyUsd: 0, freeTier: false }, catalogue: { refreshedAt: T, models: 312, complete: true, error: null } },
  policy: { ...POLICY, ...(o.policy ?? {}) }, canEdit: o.canEdit ?? true,
  budget: { month: "2026-12-01", hardLimitUsd: 10, baseLimitUsd: 10, overrideUsd: null, warnUsd: 7, criticalUsd: 9, state: "OK", ...(o.budget ?? {}) },
  spend: { dayCommittedUsd: 0, weekCommittedUsd: 0, monthCommittedUsd: 0, monthActualUsd: 0, monthEstimatedUsd: 0, monthUncertainUsd: 0, monthReconciledUsd: 0, reservedUsd: 0, inFlight: 0, monthRuns: 0, remainingUsd: 10, usedPct: 0 },
  alerts: o.alerts ?? [], agents: [{ task: "TELEGRAM_EXTRACTION", agent: "Telegram extraction", enabled: false, monthlyBudgetUsd: 1.5, complex: false, monthCommittedUsd: 0, monthActualUsd: 0, runs: 0 }, { task: "RESEARCH_SUMMARY", agent: "Research synthesis", enabled: true, monthlyBudgetUsd: 2, complex: true, monthCommittedUsd: 0.2, monthActualUsd: 0.2, runs: 3 }],
  agentBudgets: AGENT_BUDGETS, note: "Committed = what counts against the limits.",
});
const model = (id: string, approval: string) => ({ provider: "openrouter", modelId: id, displayName: id, listed: true, lifecycle: null, contextWindow: 128000, maxOutputTokens: 8192, inputModalities: ["text"], outputModalities: ["text"], capabilities: { jsonMode: true }, inputPricePerMTok: 0.2, outputPricePerMTok: 0.8, priceSource: "PROVIDER_API", priceReference: null, priceVerifiedAt: T, catalogueSeenAt: T, approval, approvalAt: null, approvalNote: null, lastSuccessAt: null });
const MODELS = [model("deepseek/deepseek-v4-flash", "APPROVED"), model("deepseek/deepseek-v4-pro", "APPROVED"), model("qwen/qwen3.5-flash", "UNREVIEWED")];
const route = (task: string, o: Record<string, unknown> = {}) => ({ task, enabled: false, primary: null, fallback: null, escalation: null, maxOutputTokens: 400, timeoutMs: 30000, updatedAt: T, updatedBy: null, monthlyBudgetUsd: 1.5, complex: false, maxInputTokens: 3000, qualityMin: 0.6, ...o });
const ROUTES = [route("TELEGRAM_EXTRACTION"), route("RESEARCH_SUMMARY", { enabled: true, primary: { provider: "openrouter", model: "deepseek/deepseek-v4-flash" }, complex: true, monthlyBudgetUsd: 2 }), route("EVENT_EXTRACTION")];
const ev = (id: string, approved: boolean) => ({ modelId: id, displayName: id, family: "X", approved, score: 0.8, parts: { compatibility: 1, reliability: 0.7, availability: 0.8, latency: 0.7, price: 1 }, worstCaseUsd: 0.0005, reasons: [], excluded: null });
const RECS = { tasks: [{ task: "RESEARCH_SUMMARY", agent: "Research synthesis", primary: { family: "DEEPSEEK_FLASH", label: "DeepSeek Flash", best: ev("deepseek/deepseek-v4-flash", true), candidates: [] }, fallback: { family: "QWEN_FLASH", label: "Qwen Flash", best: ev("qwen/qwen3.5-flash", false), candidates: [] }, escalation: null }] };
const ANALYTICS = { from: T, to: T, model: null, task: null, totals: { requests: 3, successful: 3, failed: 0, budgetBlocked: 0, invalidOutput: 0, inputTokens: 900, outputTokens: 120, cachedTokens: 0, actualUsd: 0.2, estimatedUsd: 0, meanLatencyMs: 1200, fallbacks: 0, escalations: 0, fallbackRate: 0, escalationRate: 0 },
  byModel: [], byTask: [], byAgent: [], byFailure: [], daily: [], note: "Actual = reported by OpenRouter." };
const REQUESTS = { requests: [{ occurredAt: T, task: "RESEARCH_SUMMARY", agent: "research-synthesis", provider: "openrouter", model: "deepseek/deepseek-v4-flash", actualModel: "deepseek/deepseek-v4-flash", upstreamProvider: null, routeRole: "PRIMARY", outcome: "OK", failureClass: "NONE", errorKind: null, latencyMs: 900, inputTokens: 300, outputTokens: 40, costUsd: 0.0001, providerCostUsd: 0.0001, costClass: "ACTUAL", runId: null, cachedTokens: 0, providerRequestId: null, attempt: 1 }] };
const HEALTH = { models: [] };
const HISTORY = { current: { version: 4, hardLimitUsd: 10 }, versions: [], months: [], note: "Calendar months in UTC." };
const LLM = { agents: [{ id: "telegram-extraction", task: "TELEGRAM_EXTRACTION", label: "Telegram extraction", source: "text" }, { id: "research-synthesis", task: "RESEARCH_SUMMARY", label: "Research synthesis", source: "research" }] };
const agentRow = (agentId: string, o: Record<string, unknown> = {}) => ({ agentId, name: agentId, version: "1.0.0", role: "TECHNICAL", supplementsRoles: [], required: true, canBlock: true, advisoryOnly: false, weight: 50, timeoutMs: 2000, dependsOn: [], softDependsOn: [], requiredInputs: ["ohlc"], optionalInputs: [], ...o });
const REGISTRY = { agents: [agentRow("technical-structure-v1"), agentRow("macro-global-v1", { required: false, advisoryOnly: true, role: "MACRO" })], roles: [], extraSpecialists: [], note: "Deterministic rule engines." };
const expert = (id: string, availability: string) => ({ id, name: id, version: "1", category: "MARKET_DATA", providerId: id === "upstox-expert" ? null : "kite", capabilities: [], tools: [], requiredPermissions: [], tasks: [], contextRequirements: [], outputSchema: "integration-diagnosis/1", modelRequirements: "", budgetPolicy: "", limits: { maxToolCalls: 10, maxEvidenceChars: 8000, maxQuestionChars: 500 }, availability, unavailableReason: availability === "AVAILABLE" ? null : "No adapter for this provider.", enabled: true, sampleQuestions: [] });
const EXPERTS = { agents: [expert("kite-expert", "AVAILABLE"), expert("upstox-expert", "NOT_IMPLEMENTED")], route: { enabled: false, primary: null, fallback: null }, toolAllowList: [], usage: [] };
const OPS_BUDGETS = { asOf: T, ai: { state: "HEALTHY", data: { platformMonthUsd: 0.2, platformActualMonthUsd: 0.2, platformEstimatedMonthUsd: 0, platformUncertainMonthUsd: 0.05, platformReservedMonthUsd: 0 } }, news: { state: "HEALTHY", data: { actualUsd: 0, reservedUsd: 0 } }, uncertainSummary: { state: "HEALTHY", data: [{ kind: "AI", category: "AI_UNCERTAIN_COST", n: 1, totalUsd: 0.05, oldestAt: T }] }, classes: { ACTUAL: "Reported by the provider." } };
const ITEM = { kind: "AI", runId: RUN, ownerRef: "0123456789ab", category: "AI_UNCERTAIN_COST", createdAt: T, reservationState: "UNCERTAIN", reservedUsd: 0.05, uncertainUsd: 0.05, actualUsd: null, estimatedUsd: null, runStatus: "UNCERTAIN", task: "RESEARCH_SUMMARY", provider: "openrouter", model: "deepseek/deepseek-v4-flash", sourceId: null, actorId: null, externalRunRecorded: null, externalRunId: null, costCapUsd: null, attempts: [{ outcome: "UNCERTAIN", code: "TIMEOUT" }], escalations: 0 };

interface Req { url: string; method: string; body: Record<string, unknown> }
type Over = { ov?: ReturnType<typeof overview>; status?: Record<string, number>; data?: Record<string, unknown>; post?: (url: string, body: Record<string, unknown>) => [number, unknown] };
function serve(o: Over = {}) {
  const reqs: Req[] = [], ov = o.ov ?? overview();
  const GET: Record<string, unknown> = { "/admin/ai/overview": ov, "/admin/ai/models": { models: MODELS, tasks: [] }, "/admin/ai/routes": { routes: ROUTES }, "/admin/ai/recommendations": RECS, "/admin/ai/analytics": ANALYTICS, "/admin/ai/requests": REQUESTS,
    "/admin/ai/health": HEALTH, "/admin/ai/agent-budgets": { canEdit: ov.canEdit, agents: AGENT_BUDGETS }, "/admin/ai/history": HISTORY, "/admin/ai/agents": LLM, "/research/agents": REGISTRY, "/admin/experts": EXPERTS,
    "/admin/operations/budgets": OPS_BUDGETS, "/admin/operations/reservations": { asOf: T, items: [ITEM], note: "x" }, "/admin/operations/reconciliations": { asOf: T, items: [] }, ...(o.data ?? {}) };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    const body = JSON.parse(init.body ?? "{}") as Record<string, unknown>; reqs.push({ url, method: init.method ?? "GET", body });
    const json = (s: number, j: unknown) => new Response(JSON.stringify(j), { status: s });
    if (init.method === "POST") { const [s, j] = o.post?.(url, body) ?? [200, {}]; return json(s, j); }
    const p = new URL(url, "http://x").pathname.replace("/api/session", "");
    if (o.status?.[p]) return json(o.status[p], { error: o.status[p] === 403 ? "FORBIDDEN" : "INTERNAL", message: "the service failed" });
    return p in GET ? json(200, GET[p]) : json(404, { error: "NOT_FOUND", message: "x" });
  }));
  return reqs;
}
const USER = { id: "u1", email: "owner@example.test", displayName: "Owner", role: "ADMIN" } as unknown as PublicUser;
const wrap = (ui: ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } })}><div className="tw-ds">{ui}</div></QueryClientProvider>);
const mount = () => wrap(<AgentsArea user={USER} path="/admin/ai" />);
const tab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));
const posted = (reqs: Req[], path: string) => reqs.filter((r) => r.method === "POST" && r.url.endsWith(path)).at(-1)?.body;
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("AI Agents area: rendering and states", () => {
  it("serves /admin/ai and opens on Agents: deterministic vs LLM agents with their real state, the Telegram gate, routes no agent uses, experts; no key is shown", async () => {
    expect(PATHS).toEqual(["/admin/ai"]); serve(); mount();
    expect(await screen.findByRole("heading", { name: "AI Agents", level: 1 })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Agents" }).getAttribute("aria-selected")).toBe("true");
    const det = await screen.findByRole("table", { name: "Deterministic research agents" }); expect(det.textContent).toMatch(/technical-structure-v1.*Deterministic.*Required/); expect(det.textContent).toMatch(/macro-global-v1.*Advisory only/);
    const llm = await screen.findByRole("table", { name: "LLM agents and their routes" }); expect(llm.textContent).toMatch(/LLM/);
    expect(screen.getByTestId("llm-route-telegram-extraction").textContent).toBe("Blocked: Telegram AI gate");
    await waitFor(() => expect(screen.getByTestId("llm-route-research-synthesis").textContent).toMatch(/On.*deepseek\/deepseek-v4-flash/));
    expect((await screen.findByRole("table", { name: "AI task routes that no TWINS agent uses" })).textContent).toMatch(/EVENT_EXTRACTION.*Off.*AI workspace only/);
    expect(screen.getByText("1 of 3")).toBeTruthy(); // routes on, from the server's routes
    const ex = await screen.findByRole("table", { name: "Integration Experts" }); expect(ex.textContent).toMatch(/upstox-expert.*Not implemented.*No adapter/);
    expect(document.body.textContent).not.toMatch(/sk-or-|api_key|Bearer/i);
  });
  it("an error loading the overview shows the error with a retry; a 403 shows the permission state", async () => {
    serve({ status: { "/admin/ai/overview": 500 } }); mount();
    expect((await screen.findByRole("alert")).textContent).toMatch(/This could not be loaded.*the service failed/); expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    cleanup(); vi.unstubAllGlobals(); serve({ status: { "/admin/ai/overview": 403 } }); mount();
    expect(await screen.findByText("Not available to your role")).toBeTruthy();
  });
  it("empty registries and an empty reservation list say so", async () => {
    serve({ data: { "/research/agents": { ...REGISTRY, agents: [] }, "/admin/ai/agents": { agents: [] }, "/admin/operations/reservations": { asOf: T, items: [], note: "x" } } }); mount();
    expect(await screen.findByText("No research agent is registered")).toBeTruthy(); expect(await screen.findByText("No LLM agent is registered")).toBeTruthy();
    tab("Spend & monitoring"); expect(await screen.findByText("Nothing is uncertain")).toBeTruthy(); expect(await screen.findByText("No reconciliation decision has been recorded")).toBeTruthy();
  });
  it("a reached limit is a banner that is never folded", async () => {
    serve({ ov: overview({ budget: { state: "EXHAUSTED" }, alerts: [{ level: "STOP", code: "BUDGET_MONTHLY_EXHAUSTED", text: "This month's AI budget is used up. Trading checks are not affected." }] }) }); mount();
    const b = await screen.findByTestId("ai-alert-BUDGET_MONTHLY_EXHAUSTED"); expect(b.textContent).toMatch(/AI stopped.*used up.*Trading checks are not affected/); expect(b.closest("details")).toBeNull();
    expect(screen.getAllByTestId("budget-state")[0]?.textContent).toBe("Budget used up");
  });
});

describe("AI Agents area: every write sends the classic body", () => {
  it("try an agent: agent, idempotency key and text only", async () => {
    const reqs = serve({ post: () => [200, { agent: "admin-assistant", task: "GENERAL_ASSISTANT", run: { id: "r1", task: "GENERAL_ASSISTANT", status: "BLOCKED", requestedAt: T, respondedAt: null, provider: null, model: null, attempts: [], promptId: null, promptVersion: null, promptSha256: null, inputChars: 5, evidenceRefs: [], label: "AI_DERIVED", output: null, inputTokens: null, outputTokens: null, costClass: "NONE", actualCostUsd: null, estimatedCostUsd: null, errorCode: "TASK_NOT_ENABLED" }, escalation: null, created: true }] });
    mount(); const f = await screen.findByTestId("ai-try");
    fireEvent.change(within(f).getByLabelText("Agent"), { target: { value: "admin-assistant" } }); fireEvent.change(within(f).getByLabelText("Text"), { target: { value: "hello there" } }); fireEvent.click(within(f).getByRole("button", { name: "Run" }));
    await waitFor(() => expect(posted(reqs, "/admin/ai/agents/run")).toBeTruthy());
    const b = posted(reqs, "/admin/ai/agents/run") ?? {}; expect(Object.keys(b).sort()).toEqual(["agent", "idempotencyKey", "text"]); expect(b).toMatchObject({ agent: "admin-assistant", text: "hello there" });
    expect((await screen.findByTestId("ai-try-result")).textContent).toMatch(/This task is not enabled by an administrator/);
  });
  it("connection: check key and refresh models post empty bodies; the key is only 'configured'", async () => {
    const reqs = serve({ post: (u) => [200, u.endsWith("catalogue/refresh") ? { models: 6 } : { key: { accepted: true } }] }); mount(); await screen.findByRole("heading", { name: "AI Agents" }); tab("Models & providers");
    expect((await screen.findByTestId("ai-connection")).textContent).toMatch(/Configured \(the key is never shown\)/); expect(screen.getByTestId("ai-key-limit").textContent).toMatch(/\$9\.00 · never resets · optional/);
    fireEvent.click(screen.getByRole("button", { name: "Check key" })); await waitFor(() => expect(posted(reqs, "/admin/ai/gateway/check-key")).toEqual({})); expect((await screen.findByTestId("ai-gw-done")).textContent).toBe("Key checked.");
    fireEvent.click(screen.getByRole("button", { name: "Refresh models" })); await waitFor(() => expect(posted(reqs, "/admin/ai/catalogue/refresh")).toEqual({})); expect((await screen.findByTestId("ai-gw-done")).textContent).toBe("Models refreshed: 6 listed.");
  });
  it("models: approve, disable and record a verified price", async () => {
    const reqs = serve({ post: () => [200, { model: MODELS[0] }] }); mount(); await screen.findByRole("heading", { name: "AI Agents" }); tab("Models & providers");
    await screen.findByTestId("model-card-deepseek/deepseek-v4-flash"); expect(screen.queryByTestId("model-card-qwen/qwen3.5-flash")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Disable deepseek/deepseek-v4-pro" })); await waitFor(() => expect(posted(reqs, "/admin/ai/models/approval")).toEqual({ provider: "openrouter", model: "deepseek/deepseek-v4-pro", approval: "DISABLED" }));
    fireEvent.click(screen.getByRole("button", { name: "Preferred families" })); fireEvent.click(await screen.findByRole("button", { name: "Approve qwen/qwen3.5-flash" }));
    await waitFor(() => expect(posted(reqs, "/admin/ai/models/approval")).toEqual({ provider: "openrouter", model: "qwen/qwen3.5-flash", approval: "APPROVED" }));
    fireEvent.click(screen.getByRole("button", { name: "Price qwen/qwen3.5-flash" })); const f = await screen.findByTestId("admin-ai-price");
    expect((within(f).getByRole("button", { name: "Record price" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(f).getByLabelText("Official pricing page (https)"), { target: { value: "https://example.test/pricing" } }); fireEvent.click(within(f).getByRole("button", { name: "Record price" }));
    await waitFor(() => expect(posted(reqs, "/admin/ai/models/price")).toEqual({ provider: "openrouter", model: "qwen/qwen3.5-flash", inputPerMTok: 0.2, outputPerMTok: 0.8, reference: "https://example.test/pricing" }));
  });
  it("routing: only approved models are offered; a route saves exactly what was chosen; recommendations apply in one action", async () => {
    const reqs = serve({ post: (u) => [200, u.endsWith("apply-recommended") ? { results: [{ task: "RESEARCH_SUMMARY", applied: true, reason: null }] } : { route: ROUTES[1] }] }); mount(); await screen.findByRole("heading", { name: "AI Agents" }); tab("Models & providers");
    fireEvent.click(await screen.findByRole("button", { name: "Edit Research synthesis" })); const f = await screen.findByTestId("route-form-RESEARCH_SUMMARY");
    const sel = within(f).getByLabelText("If quality is low") as HTMLSelectElement; expect([...sel.options].map((o) => o.value)).toEqual(["", "deepseek/deepseek-v4-flash", "deepseek/deepseek-v4-pro"]);
    fireEvent.change(sel, { target: { value: "deepseek/deepseek-v4-pro" } }); fireEvent.click(within(f).getByRole("button", { name: "Save Research synthesis" }));
    await waitFor(() => expect(posted(reqs, "/admin/ai/routes")).toEqual({ task: "RESEARCH_SUMMARY", enabled: true, primary: { provider: "openrouter", model: "deepseek/deepseek-v4-flash" }, fallback: null, escalation: { provider: "openrouter", model: "deepseek/deepseek-v4-pro" }, monthlyBudgetUsd: 2, qualityMin: 0.6 }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    const recs = await screen.findByTestId("ai-recommendations"); expect(recs.textContent).toMatch(/qwen\/qwen3\.5-flash.*approve first/);
    fireEvent.click(within(recs).getByRole("button", { name: "Apply recommended" })); await waitFor(() => expect(posted(reqs, "/admin/ai/routes/apply-recommended")).toEqual({ tasks: ["RESEARCH_SUMMARY"], enable: true }));
    expect((await screen.findByTestId("admin-ai-done")).textContent).toBe("Applied to 1 agent.");
  });
  it("budget: policy with its version, pause with a reason, override with a reason, remove override, per-agent switch and cap", async () => {
    const reqs = serve({ ov: overview({ budget: { overrideUsd: 1 } }), post: (u) => [200, u.endsWith("/agent-budgets") ? { agent: AGENT_BUDGETS[1] } : { policy: POLICY }] }); mount(); await screen.findByRole("heading", { name: "AI Agents" }); tab("Budget");
    expect((await screen.findByTestId("ai-thresholds")).textContent).toMatch(/Warning at \$7\.00 \(70%\) · critical at \$9\.00 \(90%\) · AI stops at \$10\.00/);
    fireEvent.change(screen.getByLabelText("Warning at (%)"), { target: { value: "75" } }); fireEvent.click(screen.getByRole("button", { name: "Save budget" }));
    await waitFor(() => expect(posted(reqs, "/admin/ai/policy")).toEqual({ version: 4, monthlyTotalUsd: 10, warnPct: 75, criticalPct: 90, hardLimitPct: 100, dailyTargetUsd: 0.3, weeklyTargetUsd: 2.25, defaultRequestUsd: 0.02, complexRequestUsd: 0.05, maxInputTokens: 6000, maxOutputTokens: 1200, maxConcurrent: 3, dataCollectionDeny: true, zeroDataRetention: false }));
    expect((await screen.findByTestId("ai-policy-done")).textContent).toBe("Budget saved.");
    const pause = screen.getByRole("button", { name: "Pause AI" }) as HTMLButtonElement; expect(pause.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Reason", { selector: "#ai-pause-reason" }), { target: { value: "provider incident" } }); fireEvent.click(pause);
    await waitFor(() => expect(posted(reqs, "/admin/ai/pause")).toEqual({ version: 4, paused: true, reason: "provider incident" }));
    fireEvent.change(screen.getByLabelText("Extra this month (USD)"), { target: { value: "2" } }); fireEvent.change(screen.getByLabelText("Reason", { selector: "#ai-ovr-reason" }), { target: { value: "month-end burst" } });
    fireEvent.click(screen.getByRole("button", { name: "Set override" })); await waitFor(() => expect(posted(reqs, "/admin/ai/override")).toEqual({ version: 4, usd: 2, reason: "month-end burst" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove override" })); await waitFor(() => expect(posted(reqs, "/admin/ai/override")).toEqual({ version: 4, clear: true }));
    const w = await screen.findByTestId("agent-budget-workspace"); fireEvent.click(within(w).getByRole("checkbox")); fireEvent.change(within(w).getByLabelText(/Own monthly cap/), { target: { value: "" } });
    fireEvent.click(within(w).getByRole("button", { name: "Save AI workspace" })); await waitFor(() => expect(posted(reqs, "/admin/ai/agent-budgets")).toEqual({ agent: "workspace", enabled: true, monthlyBudgetUsd: null }));
  });
  it("budget: a paused platform offers only Resume; a refused write shows the server's reason", async () => {
    const reqs = serve({ ov: overview({ policy: { paused: true, pausedReason: "provider incident", pausedAt: T } }), post: () => [409, { error: "CONFLICT", message: "x", reasons: ["stale_version"] }] }); mount(); await screen.findByRole("heading", { name: "AI Agents" }); tab("Budget");
    expect((await screen.findByTestId("ai-switch")).textContent).toMatch(/Paused.*provider incident/); expect(screen.queryByRole("button", { name: "Pause AI" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Resume AI" })); await waitFor(() => expect(posted(reqs, "/admin/ai/pause")).toEqual({ version: 4, paused: false }));
    expect((await within(screen.getByTestId("ai-switch")).findByRole("alert")).textContent).toMatch(/Not possible right now.*The budget changed meanwhile/);
  });
  it("spend: checking estimates with OpenRouter posts an empty body; the evidenced reconciliation sends exactly ReconcileBody with a typed RECONCILE", async () => {
    const reqs = serve({ post: (u) => [u.endsWith("/reconcile") && u.includes("operations") ? 201 : 200, u.includes("operations") ? { result: "RECORDED" } : { checked: 2, reconciled: 2, pending: 0, failed: 0, deltaUsd: 0 }] });
    mount(); await screen.findByRole("heading", { name: "AI Agents" }); tab("Spend & monitoring");
    fireEvent.click(await screen.findByRole("button", { name: "Check with OpenRouter" })); await waitFor(() => expect(posted(reqs, "/admin/ai/reconcile")).toEqual({})); expect((await screen.findByTestId("ai-reconcile-done")).textContent).toBe("Checked 2: 2 updated to actual.");
    fireEvent.click(await screen.findByRole("button", { name: `Reconcile ${RUN}` }));
    const rec = screen.getByRole("button", { name: "Record decision" }) as HTMLButtonElement; expect(rec.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Settle on the provider-reported cost"));
    fireEvent.change(screen.getByLabelText(/Evidence reference/), { target: { value: "gen-abc123" } }); fireEvent.change(screen.getByLabelText(/Provider-reported amount/), { target: { value: "0.03" } });
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: "usage report shows the charge" } });
    expect(rec.disabled).toBe(true); fireEvent.change(screen.getByLabelText("Type RECONCILE to confirm"), { target: { value: "RECONCILE" } }); expect(rec.disabled).toBe(false); fireEvent.click(rec);
    await waitFor(() => expect(posted(reqs, "/admin/operations/reservations/reconcile")).toBeTruthy());
    const b = posted(reqs, "/admin/operations/reservations/reconcile") ?? {}; expect(() => ReconcileBody.parse(b)).not.toThrow();
    expect(b).toEqual({ kind: "AI", runId: RUN, decision: "SETTLE_ACTUAL", amountUsd: 0.03, evidenceKind: "PROVIDER_USAGE_REPORT", evidenceRef: "gen-abc123", reason: "usage report shows the charge", idempotencyKey: b["idempotencyKey"], confirm: "RECONCILE" });
    expect(String(b["idempotencyKey"])).toMatch(/^ops-[0-9a-f]{32}$/); expect((await screen.findByText("Recorded.")).textContent).toBe("Recorded.");
  });
  it("another administrator reads everything but is offered no write", async () => {
    serve({ ov: overview({ canEdit: false }) }); mount(); await screen.findByRole("heading", { name: "AI Agents" }); tab("Models & providers");
    expect((await screen.findByTestId("ai-manage-connection")).textContent).toBe("View connection"); await screen.findByTestId("model-card-deepseek/deepseek-v4-flash");
    expect(screen.queryByRole("button", { name: /^(Approve|Disable) / })).toBeNull(); expect(screen.queryByTestId("ai-recommendations")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "View Research synthesis" })); expect(((await screen.findByTestId("route-form-RESEARCH_SUMMARY")).querySelector("select") as HTMLSelectElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save Research synthesis" })).toBeNull(); fireEvent.click(screen.getByRole("button", { name: "Close" }));
    tab("Budget"); expect((await screen.findByLabelText("Daily budget (USD)") as HTMLInputElement).disabled).toBe(true); expect(screen.queryByRole("button", { name: "Save budget" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Pause AI" })).toBeNull(); expect(screen.queryByRole("button", { name: "Set override" })).toBeNull();
  });
});
