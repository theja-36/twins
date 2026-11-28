// @vitest-environment jsdom
/**
 * D49 + D50: the AI control centre. The fetch double stands in for the BFF; every control is asserted to call a real route with the right body. Shows: OpenRouter as the single provider, the
 * connection state, TWINS's own budget (hard limit, warning and critical levels, state) at a glance from server figures only, alerts that are never folded, owner-only changes, the Budget tab
 * (pause / resume, thresholds, override, per-agent budgets, history), model cards, agent routing with fallback and escalation, recommendations, analytics and request history. No key is ever shown.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminAiScreen } from "./AdminAiScreen";

const T = "2026-11-20T10:00:00.000Z", INST = "11111111-1111-4111-8111-111111111111";
const POLICY = { monthlyTotalUsd: 10, warnPct: 70, criticalPct: 90, hardLimitPct: 100, resetPeriod: "CALENDAR_MONTH", currency: "USD", weeklyTargetUsd: 2.25, dailyTargetUsd: 0.3, defaultRequestUsd: 0.02, complexRequestUsd: 0.05, maxInputTokens: 6000, maxOutputTokens: 1200, maxConcurrent: 3, dataCollectionDeny: true, zeroDataRetention: false,
  paused: false, pausedReason: null, pausedAt: null, pausedBy: null, overrideUsd: null, overrideMonth: null, overrideReason: null, version: 4, updatedAt: T, updatedBy: "aaaaaaaa" };
const AGENT_BUDGETS = [{ agent: "telegram-extraction", label: "Telegram extraction", enabled: true, monthlyBudgetUsd: null, updatedAt: T, updatedBy: null, monthCommittedUsd: 0.9, monthActualUsd: 0.9, runs: 400 }, { agent: "workspace", label: "AI workspace", enabled: false, monthlyBudgetUsd: 0.5, updatedAt: T, updatedBy: "aaaaaaaa", monthCommittedUsd: 0, monthActualUsd: 0, runs: 0 }];
const HISTORY = { current: { version: 4, hardLimitUsd: 10 }, versions: [{ version: 4, changedAt: T, changedBy: "aaaaaaaa", values: { monthly_total_usd: 10, hard_limit_pct: 100, warn_pct: 70, critical_pct: 90, paused: false, override_usd: null } }], months: [{ month: "2026-11-01", committedUsd: 3.1, actualUsd: 3, estimatedUsd: 0.05, uncertainUsd: 0.05, reconciledUsd: 0, runs: 812, released: 3 }], note: "Calendar months in UTC. A request counts in the month in which it was reserved (when it started), also when it settles, fails or is reconciled in a later month; it never counts in two months." };
const overview = (o: { canEdit?: boolean; state?: string; alerts?: unknown[]; monthCommittedUsd?: number; policy?: Record<string, unknown>; budget?: Record<string, unknown> } = {}) => ({
  gateway: { state: o.state ?? "READY", instanceId: INST, ownedByCaller: o.canEdit ?? true, adminState: "ENABLED", authState: "AUTHENTICATED", connectivityState: "CONNECTED", lastTestAt: T, lastTestOk: true, lastErrorCode: null, credentialVersion: 2, connections: 1, provider: "openrouter",
    key: { checkedAt: T, limitUsd: 9, limitReset: null, limitRemainingUsd: 8.6, usageMonthlyUsd: 0.4, freeTier: false }, catalogue: { refreshedAt: T, models: 312, complete: true, error: null } },
  policy: { ...POLICY, ...(o.policy ?? {}) }, canEdit: o.canEdit ?? true,
  budget: { month: "2026-11-01", hardLimitUsd: 10, baseLimitUsd: 10, overrideUsd: null, warnUsd: 7, criticalUsd: 9, state: "OK", ...(o.budget ?? {}) },
  spend: { dayCommittedUsd: 0.12, weekCommittedUsd: 0.8, monthCommittedUsd: o.monthCommittedUsd ?? 3.1, monthActualUsd: 3, monthEstimatedUsd: 0.05, monthUncertainUsd: 0.05, monthReconciledUsd: 0, reservedUsd: 0, inFlight: 0, monthRuns: 812, remainingUsd: 5.9, usedPct: 34.4 },
  alerts: o.alerts ?? [], agents: [{ task: "TELEGRAM_EXTRACTION", agent: "Telegram extraction", enabled: true, monthlyBudgetUsd: 1.5, complex: false, monthCommittedUsd: 0.9, monthActualUsd: 0.9, runs: 400 }, { task: "RESEARCH_SUMMARY", agent: "Research synthesis", enabled: true, monthlyBudgetUsd: 2, complex: true, monthCommittedUsd: 1.2, monthActualUsd: 1.2, runs: 90 }],
  agentBudgets: AGENT_BUDGETS,
  note: "Committed = what counts against the limits.",
});
const model = (id: string, approval: string, o: Record<string, unknown> = {}) => ({ provider: "openrouter", modelId: id, displayName: id, listed: true, lifecycle: null, contextWindow: 128000, maxOutputTokens: 8192, inputModalities: ["text"], outputModalities: ["text"], capabilities: { jsonMode: true }, inputPricePerMTok: 0.2, outputPricePerMTok: 0.8, priceSource: "PROVIDER_API", priceReference: null, priceVerifiedAt: T, catalogueSeenAt: T, approval, approvalAt: null, approvalNote: null, lastSuccessAt: null, ...o });
const MODELS = [model("deepseek/deepseek-v4-flash", "APPROVED"), model("deepseek/deepseek-v4-pro", "APPROVED"), model("qwen/qwen3.5-flash", "UNREVIEWED"), model("openai/gpt-x", "UNREVIEWED"), { ...model("gpt-legacy", "DISABLED"), provider: "openai" }];
const route = (task: string, o: Record<string, unknown> = {}) => ({ task, enabled: true, primary: { provider: "openrouter", model: "deepseek/deepseek-v4-flash" }, fallback: null, escalation: null, maxOutputTokens: 400, timeoutMs: 30000, updatedAt: T, updatedBy: null, monthlyBudgetUsd: 1.5, complex: false, maxInputTokens: 3000, qualityMin: 0.6, ...o });
const ROUTES = [route("TELEGRAM_EXTRACTION"), route("RESEARCH_SUMMARY", { complex: true, monthlyBudgetUsd: 2 })];
const ev = (id: string, approved: boolean) => ({ modelId: id, displayName: id, family: "X", approved, score: 0.8, parts: { compatibility: 1, reliability: 0.7, availability: 0.8, latency: 0.7, price: 1 }, worstCaseUsd: 0.0005, reasons: [], excluded: null });
const RECS = { tasks: [{ task: "TELEGRAM_EXTRACTION", agent: "Telegram extraction", primary: { family: "DEEPSEEK_FLASH", label: "DeepSeek Flash", best: ev("deepseek/deepseek-v4-flash", true), candidates: [] }, fallback: { family: "QWEN_FLASH", label: "Qwen Flash", best: ev("qwen/qwen3.5-flash", false), candidates: [] }, escalation: { family: "DEEPSEEK_PRO", label: "DeepSeek Pro", best: ev("deepseek/deepseek-v4-pro", true), candidates: [] } }] };
const ANALYTICS = { from: T, to: T, model: null, task: null, totals: { requests: 812, successful: 790, failed: 22, budgetBlocked: 3, invalidOutput: 5, inputTokens: 240000, outputTokens: 31000, cachedTokens: 12000, actualUsd: 3, estimatedUsd: 0.05, meanLatencyMs: 1800, fallbacks: 12, escalations: 9, fallbackRate: 1.5, escalationRate: 1.1 },
  byModel: [{ key: "deepseek/deepseek-v4-flash", requests: 700, ok: 690, failed: 10, actualUsd: 2.2, estimatedUsd: 0, inputTokens: 1, outputTokens: 1, successRate: 98.6 }], byTask: [{ key: "TELEGRAM_EXTRACTION", agent: "Telegram extraction", requests: 400, ok: 395, failed: 5, actualUsd: 0.9, estimatedUsd: 0, inputTokens: 1, outputTokens: 1, successRate: 98.8 }], byAgent: [{ key: "telegram-extraction", agent: "Telegram extraction", requests: 400, ok: 395, failed: 5, actualUsd: 0.9, estimatedUsd: 0, inputTokens: 1, outputTokens: 1, successRate: 98.8 }], byFailure: [],
  daily: [{ day: "2026-11-19", actualUsd: 0.2, estimatedUsd: 0, requests: 50, barPct: 100 }, { day: "2026-11-20", actualUsd: 0.1, estimatedUsd: 0, requests: 20, barPct: 50 }], note: "Actual = reported by OpenRouter." };
const REQUESTS = (failures: boolean) => ({ requests: [...(failures ? [] : [{ occurredAt: T, task: "SENTIMENT", agent: "sentiment", provider: "openrouter", model: "deepseek/deepseek-v4-flash", actualModel: "deepseek/deepseek-v4-flash", upstreamProvider: "DeepInfra", routeRole: "PRIMARY", outcome: "OK", failureClass: "NONE", errorKind: null, latencyMs: 900, inputTokens: 300, outputTokens: 40, costUsd: 0.00009, providerCostUsd: 0.0001, costClass: "ACTUAL", runId: null, cachedTokens: 0, providerRequestId: "gen-1", attempt: 1 }]),
  { occurredAt: T, task: "SIGNAL_CLASSIFICATION", agent: "signal-classification", provider: "openrouter", model: "deepseek/deepseek-v4-flash", actualModel: null, upstreamProvider: null, routeRole: "PRIMARY", outcome: "PROVIDER_ERROR", failureClass: "PROVIDER_OUTAGE", errorKind: "SERVER", latencyMs: 5000, inputTokens: 0, outputTokens: 0, costUsd: 0, providerCostUsd: null, costClass: "NONE", runId: null, cachedTokens: null, providerRequestId: null, attempt: 1 }] });
const HEALTH = { models: [{ modelId: "deepseek/deepseek-v4-flash", displayName: "DeepSeek V4 Flash", approval: "APPROVED", listed: true, state: "HEALTHY", window: "7d", attempts: 700, ok: 690, invalid: 4, failed: 6, meanLatencyMs: 1700, lastFailure: "PROVIDER_OUTAGE", lastSuccessAt: T }] };
interface Req { url: string; method: string; body: Record<string, unknown> }
function serve(o: { ov?: ReturnType<typeof overview>; post?: (url: string) => { status: number; json: unknown } } = {}) {
  const reqs: Req[] = [], ov = o.ov ?? overview();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    reqs.push({ url, method: init.method ?? "GET", body: JSON.parse(init.body ?? "{}") });
    const ok = (j: unknown) => new Response(JSON.stringify(j), { status: 200 });
    if (init.method === "POST") { const r = o.post?.(url) ?? { status: 200, json: {} }; return new Response(JSON.stringify(r.json), { status: r.status }); }
    if (url.endsWith("/admin/ai/overview")) return ok(ov); if (url.endsWith("/admin/ai/models")) return ok({ models: MODELS, tasks: [] }); if (url.endsWith("/admin/ai/routes")) return ok({ routes: ROUTES });
    if (url.endsWith("/admin/ai/recommendations")) return ok(RECS); if (url.includes("/admin/ai/analytics")) return ok(ANALYTICS); if (url.includes("/admin/ai/requests")) return ok(REQUESTS(url.includes("failures=true"))); if (url.endsWith("/admin/ai/health")) return ok(HEALTH);
    if (url.endsWith("/admin/ai/agent-budgets")) return ok({ canEdit: ov.canEdit, agents: AGENT_BUDGETS }); if (url.includes("/admin/ai/history")) return ok(HISTORY);
    return new Response("{}", { status: 404 });
  }));
  return reqs;
}
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const tab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("AI control centre (D49 + D50)", () => {
  it("shows OpenRouter's state and TWINS's own budget at a glance from server figures; OpenRouter's key limit is an optional fact, never a requirement; no key appears anywhere", async () => {
    serve(); wrap(<AdminAiScreen />);
    expect(await screen.findByRole("heading", { name: "AI control centre", level: 1 })).toBeTruthy(); expect((await screen.findAllByTestId("gateway-state"))[0]!.textContent).toBe("Connected"); expect(screen.getAllByTestId("budget-state")[0]!.textContent).toBe("Within budget");
    expect(screen.getByTestId("ai-month-spend").textContent).toBe("$3.10"); expect(screen.getByTestId("ai-remaining").textContent).toBe("$5.90");
    expect(screen.getByTestId("ai-key-limit").textContent).toMatch(/\$9\.00 · never resets · optional, set on openrouter\.ai/); expect(screen.getByTestId("ai-key-limit").querySelector(".b-warn")).toBeNull();
    expect(within(screen.getByTestId("ai-meters")).getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual(["Month", "Week", "Today"]);
    expect(screen.getByTestId("ai-thresholds").textContent).toBe("Warning at $7.00 (70%) · critical at $9.00 (90%) · AI stops at $10.00"); expect(document.body.textContent).not.toMatch(/sk-or-|api_key|Bearer|fee and tax reserve/i);
    expect(screen.getByTestId("ai-manage-connection").getAttribute("href")).toBe("/integrations");
  });
  it("a reached limit is a banner that is never folded; an exhausted month says paid AI is stopped and trading checks are unaffected", async () => {
    serve({ ov: overview({ budget: { state: "EXHAUSTED" }, alerts: [{ level: "STOP", code: "BUDGET_MONTHLY_EXHAUSTED", text: "This month's AI budget is used up. New AI requests are blocked until next month (00:00 UTC on the 1st) or until the owner changes the budget. Trading checks are not affected." }, { level: "INFO", code: "BUDGET_OVERRIDE_ACTIVE", text: "A budget override of $2.00 is in force for this month: burst" }] }) }); wrap(<AdminAiScreen />);
    const b = await screen.findByTestId("ai-alert-BUDGET_MONTHLY_EXHAUSTED"); expect(b.textContent).toMatch(/AI STOPPED.*New AI requests are blocked.*Trading checks are not affected/); expect(b.closest("details")).toBeNull();
    expect(screen.getByTestId("ai-alert-BUDGET_OVERRIDE_ACTIVE").textContent).toMatch(/override of \$2\.00/); expect(screen.getAllByTestId("budget-state")[0]!.textContent).toBe("Budget used up");
  });
  it("the platform owner approves a model from its card; the price form needs the official page", async () => {
    const reqs = serve({ post: () => ({ status: 200, json: { model: MODELS[2] } }) }); wrap(<AdminAiScreen />); await screen.findByTestId("ai-overview"); tab("Models");
    expect(screen.queryByTestId("model-card-qwen/qwen3.5-flash")).toBeNull(); fireEvent.click(screen.getByRole("button", { name: "Preferred families" }));
    const card = await screen.findByTestId("model-card-qwen/qwen3.5-flash"); expect(screen.queryByTestId("model-card-openai/gpt-x")).toBeNull(); expect(screen.queryByTestId("model-card-gpt-legacy")).toBeNull(); // OpenRouter only; the retired direct provider is never offered
    fireEvent.click(within(card).getByRole("button", { name: "Approve qwen/qwen3.5-flash" })); await waitFor(() => expect(reqs.some((r) => r.method === "POST")).toBe(true));
    expect(reqs.find((r) => r.method === "POST")).toMatchObject({ url: "/api/session/admin/ai/models/approval", body: { provider: "openrouter", model: "qwen/qwen3.5-flash", approval: "APPROVED" } });
    fireEvent.click(within(card).getByRole("button", { name: "Price qwen/qwen3.5-flash" })); const f = await screen.findByTestId("admin-ai-price"); expect((within(f).getByRole("button", { name: "Record price" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("routing offers only APPROVED OpenRouter models for the model, its fallback and its escalation, and saves exactly what was chosen; recommendations are applied in one action", async () => {
    const reqs = serve({ post: (u) => ({ status: 200, json: u.endsWith("apply-recommended") ? { results: [{ task: "TELEGRAM_EXTRACTION", applied: false, reason: "approve qwen/qwen3.5-flash first" }] } : { route: ROUTES[0] } }) }); wrap(<AdminAiScreen />); await screen.findByTestId("ai-overview"); tab("Routing");
    const r = await screen.findByTestId("route-TELEGRAM_EXTRACTION"); const sel = within(r).getByLabelText("If quality is low") as HTMLSelectElement;
    expect([...sel.options].map((o) => o.value)).toEqual(["", "deepseek/deepseek-v4-flash", "deepseek/deepseek-v4-pro"]); fireEvent.change(sel, { target: { value: "deepseek/deepseek-v4-pro" } });
    fireEvent.click(within(r).getByRole("button", { name: "Save Telegram extraction" })); await waitFor(() => expect(reqs.some((x) => x.method === "POST" && x.url.endsWith("/admin/ai/routes"))).toBe(true));
    expect(reqs.find((x) => x.method === "POST" && x.url.endsWith("/admin/ai/routes"))!.body).toEqual({ task: "TELEGRAM_EXTRACTION", enabled: true, primary: { provider: "openrouter", model: "deepseek/deepseek-v4-flash" }, fallback: null, escalation: { provider: "openrouter", model: "deepseek/deepseek-v4-pro" }, monthlyBudgetUsd: 1.5, qualityMin: 0.6 });
    const recs = await screen.findByTestId("ai-recommendations"); expect(recs.textContent).toMatch(/qwen\/qwen3\.5-flash.*approve first/);
    fireEvent.click(within(recs).getByRole("button", { name: "Apply recommended" })); await waitFor(() => expect(reqs.some((x) => x.url.endsWith("apply-recommended"))).toBe(true));
    expect(reqs.find((x) => x.url.endsWith("apply-recommended"))!.body).toEqual({ tasks: ["TELEGRAM_EXTRACTION"], enable: true }); expect((await screen.findByTestId("admin-ai-done")).textContent).toMatch(/Applied to 0 agents; 1 need an approved model first/);
  });
  it("spending: analytics from the server (actual separate from estimated, cost per model, agent and task, cached tokens), a minimal daily chart whose bars come from the server, and checking estimates with OpenRouter", async () => {
    const reqs = serve({ post: () => ({ status: 200, json: { checked: 4, reconciled: 3, pending: 1, failed: 0, deltaUsd: 0.0002 } }) }); wrap(<AdminAiScreen />); await screen.findByTestId("ai-overview"); tab("Spending");
    expect((await screen.findByTestId("ai-actual")).textContent).toBe("$3.0000"); expect(screen.getByText(/\+ \$0\.0500 estimated/)).toBeTruthy(); expect(screen.getByText(/12,000 cached/)).toBeTruthy();
    expect(screen.getByRole("table", { name: "Cost per agent" }).textContent).toMatch(/Telegram extraction/); expect(screen.getByRole("table", { name: "Cost per task" }).textContent).toMatch(/Telegram extraction/);
    expect([...screen.getByTestId("ai-daily-chart").querySelectorAll("rect")].map((r) => r.getAttribute("height"))).toEqual(["100", "50"]);
    expect(screen.queryByTestId("ai-policy-form")).toBeNull(); // the budget lives in its own tab
    fireEvent.click(screen.getByRole("button", { name: "Check with OpenRouter" })); await waitFor(() => expect(reqs.some((x) => x.method === "POST" && x.url.endsWith("/admin/ai/reconcile"))).toBe(true));
    expect((await screen.findByTestId("ai-reconcile-done")).textContent).toBe("Checked 4: 3 updated to actual, 1 not available yet.");
    fireEvent.click(screen.getByRole("button", { name: "7 days" })); await waitFor(() => expect(reqs.some((x) => x.url.includes("/admin/ai/analytics?since="))).toBe(true));
  });
  it("budget tab (platform owner): thresholds and hard limit post with the version; pause needs a reason; an override for this month needs a reason; per-agent switches and caps; the budget history", async () => {
    const reqs = serve({ post: (u) => ({ status: 200, json: u.endsWith("/agent-budgets") ? { agent: AGENT_BUDGETS[1] } : { policy: { ...POLICY, version: 5 } } }) }); wrap(<AdminAiScreen />); await screen.findByTestId("ai-overview"); tab("Budget");
    const posted = (path: string) => reqs.filter((x) => x.method === "POST" && x.url.endsWith(path)).at(-1)?.body;
    fireEvent.change(await screen.findByLabelText("Warning at (%)"), { target: { value: "75" } }); fireEvent.change(screen.getByLabelText("Hard limit (% of budget)"), { target: { value: "95" } }); fireEvent.change(screen.getByLabelText("Daily budget (USD)"), { target: { value: "0.25" } });
    fireEvent.click(screen.getByRole("button", { name: "Save budget" })); await waitFor(() => expect(posted("/admin/ai/policy")).toBeTruthy());
    expect(posted("/admin/ai/policy")).toEqual({ version: 4, monthlyTotalUsd: 10, warnPct: 75, criticalPct: 90, hardLimitPct: 95, dailyTargetUsd: 0.25, weeklyTargetUsd: 2.25, defaultRequestUsd: 0.02, complexRequestUsd: 0.05, maxInputTokens: 6000, maxOutputTokens: 1200, maxConcurrent: 3, dataCollectionDeny: true, zeroDataRetention: false });
    expect(screen.getByText("Calendar month (UTC)")).toBeTruthy();
    const pause = screen.getByRole("button", { name: "Pause AI" }) as HTMLButtonElement; expect(pause.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Reason", { selector: "#ai-pause-reason" }), { target: { value: "provider incident" } }); fireEvent.click(pause);
    await waitFor(() => expect(posted("/admin/ai/pause")).toEqual({ version: 4, paused: true, reason: "provider incident" }));
    fireEvent.change(screen.getByLabelText("Extra this month (USD)"), { target: { value: "2" } }); fireEvent.change(screen.getByLabelText("Reason", { selector: "#ai-ovr-reason" }), { target: { value: "month-end burst" } });
    fireEvent.click(screen.getByRole("button", { name: "Set override" })); await waitFor(() => expect(posted("/admin/ai/override")).toEqual({ version: 4, usd: 2, reason: "month-end burst" }));
    const w = await screen.findByTestId("agent-budget-workspace"); expect((within(w).getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    fireEvent.click(within(w).getByRole("checkbox")); fireEvent.change(within(w).getByLabelText(/Own monthly cap/), { target: { value: "" } }); fireEvent.click(within(w).getByRole("button", { name: "Save AI workspace" }));
    await waitFor(() => expect(posted("/admin/ai/agent-budgets")).toEqual({ agent: "workspace", enabled: true, monthlyBudgetUsd: null }));
    const h = await screen.findByTestId("ai-history"); expect(within(h).getByRole("table", { name: "Spend by month" }).textContent).toMatch(/November 2026.*\$3\.1000.*812/); expect(within(h).getByRole("table", { name: "Budget changes" }).textContent).toMatch(/budget 10 · hard % 100 · warning % 70 · critical % 90 · paused false/); expect(screen.getByTestId("ai-history-note").textContent).toMatch(/counts in the month in which it was reserved.*never counts in two months/);
  });
  it("step 25: a saved budget is reported, and the form unlocks, only once the screen holds the server's new version, so the next edit is never lost to a late refresh", async () => {
    let version = 4, release: () => void = () => undefined; const held = new Promise<void>((r) => { release = r; }); const reqs: Req[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
      reqs.push({ url, method: init.method ?? "GET", body: JSON.parse(init.body ?? "{}") });
      if (init.method === "POST") { version = 5; return new Response(JSON.stringify({ policy: { ...POLICY, version: 5 } }), { status: 200 }); }
      if (url.endsWith("/admin/ai/overview")) { if (version === 5) await held; return new Response(JSON.stringify(overview({ policy: { version, dailyTargetUsd: version === 5 ? 0.25 : 0.3 } })), { status: 200 }); } // the refresh after the save waits until released
      if (url.endsWith("/admin/ai/agent-budgets")) return new Response(JSON.stringify({ canEdit: true, agents: AGENT_BUDGETS }), { status: 200 }); if (url.includes("/admin/ai/history")) return new Response(JSON.stringify(HISTORY), { status: 200 });
      return new Response(JSON.stringify({ models: [], routes: [], tasks: [], requests: [] }), { status: 200 });
    }));
    wrap(<AdminAiScreen />); await screen.findByTestId("ai-overview"); tab("Budget");
    fireEvent.change(await screen.findByLabelText("Daily budget (USD)"), { target: { value: "0.25" } }); fireEvent.click(screen.getByRole("button", { name: "Save budget" }));
    await waitFor(() => expect(reqs.some((x) => x.method === "POST" && x.url.endsWith("/admin/ai/policy"))).toBe(true));
    await new Promise((r) => setTimeout(r, 50)); // the refresh is in flight and held
    expect(screen.queryByTestId("ai-policy-done")).toBeNull(); expect((screen.getByRole("button", { name: "Save budget" }) as HTMLButtonElement).disabled).toBe(true); // not "saved" yet, and nothing can be typed into a form about to be rebuilt
    release(); expect((await screen.findByTestId("ai-policy-done")).textContent).toBe("Budget saved."); expect(screen.getByTestId("ai-policy-form").textContent).toMatch(/Version 5/);
    fireEvent.change(screen.getByLabelText("Warning at (%)"), { target: { value: "95" } }); await new Promise((r) => setTimeout(r, 50));
    expect((screen.getByLabelText("Warning at (%)") as HTMLInputElement).value).toBe("95"); // the next edit survives: no late refresh can rebuild the form under it
  });
  it("step 26: every save that re-creates the form still says it was saved: three saves in a row, each a new version (the save belongs to the tab, not to the form it replaces)", async () => {
    let version = 4; const reqs: Req[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
      reqs.push({ url, method: init.method ?? "GET", body: JSON.parse(init.body ?? "{}") });
      if (init.method === "POST") { version += 1; return new Response(JSON.stringify({ policy: { ...POLICY, version } }), { status: 200 }); }
      if (url.endsWith("/admin/ai/overview")) { await new Promise((r) => setTimeout(r, 30)); return new Response(JSON.stringify(overview({ policy: { version } })), { status: 200 }); } // a refresh that lands a moment later, carrying the new version
      if (url.endsWith("/admin/ai/agent-budgets")) return new Response(JSON.stringify({ canEdit: true, agents: AGENT_BUDGETS }), { status: 200 }); if (url.includes("/admin/ai/history")) return new Response(JSON.stringify(HISTORY), { status: 200 });
      return new Response(JSON.stringify({ models: [], routes: [], tasks: [], requests: [] }), { status: 200 });
    }));
    wrap(<AdminAiScreen />); await screen.findByTestId("ai-overview"); tab("Budget");
    for (const v of [5, 6, 7]) {
      fireEvent.change(await screen.findByLabelText("Daily budget (USD)"), { target: { value: String(0.2 + v / 100) } }); fireEvent.click(screen.getByRole("button", { name: "Save budget" }));
      await waitFor(() => expect(screen.getByTestId("ai-policy-form").textContent).toMatch(new RegExp(`Version ${v}`))); // the form was re-created from the server's new version
      expect((await screen.findByTestId("ai-policy-done")).textContent).toBe("Budget saved."); // and the save still says so
      await waitFor(() => expect((screen.getByRole("button", { name: "Save budget" }) as HTMLButtonElement).disabled).toBe(false));
    }
    expect(reqs.filter((x) => x.method === "POST" && x.url.endsWith("/admin/ai/policy")).map((x) => x.body["version"])).toEqual([4, 5, 6]); // each save names the version it was made from
  });
  it("a paused platform shows who paused and why, and offers only Resume", async () => {
    const reqs = serve({ ov: overview({ policy: { paused: true, pausedReason: "provider incident", pausedAt: T, pausedBy: "aaaaaaaa" }, budget: { state: "PAUSED" }, alerts: [{ level: "STOP", code: "AI_PAUSED", text: "AI is paused by the platform owner: provider incident. No AI request is sent until it is resumed. Trading checks are not affected." }] }), post: () => ({ status: 200, json: { policy: POLICY } }) });
    wrap(<AdminAiScreen />); expect((await screen.findByTestId("ai-alert-AI_PAUSED")).textContent).toMatch(/AI STOPPED.*provider incident/); tab("Budget");
    expect((await screen.findByTestId("ai-switch")).textContent).toMatch(/Paused.*provider incident/); expect(screen.queryByRole("button", { name: "Pause AI" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Resume AI" })); await waitFor(() => expect(reqs.find((x) => x.method === "POST" && x.url.endsWith("/admin/ai/pause"))?.body).toEqual({ version: 4, paused: false }));
  });
  it("another administrator reads everything but changes nothing", async () => {
    serve({ ov: overview({ canEdit: false }) }); wrap(<AdminAiScreen />); await screen.findByTestId("ai-overview"); expect(screen.getByTestId("ai-manage-connection").textContent).toBe("View connection");
    tab("Budget"); expect((await screen.findByLabelText("Daily budget (USD)") as HTMLInputElement).disabled).toBe(true); expect(screen.queryByRole("button", { name: "Save budget" })).toBeNull(); expect(screen.getByText(/Only the platform owner changes the budget/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pause AI" })).toBeNull(); expect(screen.queryByRole("button", { name: "Set override" })).toBeNull(); expect(((await screen.findByTestId("agent-budget-workspace")).querySelector("input") as HTMLInputElement).disabled).toBe(true);
    tab("Models"); expect(screen.queryByRole("button", { name: /^(Approve|Disable) / })).toBeNull();
    tab("Routing"); expect(screen.queryByTestId("ai-recommendations")).toBeNull(); expect(((await screen.findByTestId("route-TELEGRAM_EXTRACTION")).querySelector("select") as HTMLSelectElement).disabled).toBe(true);
  });
  it("monitoring: model health and the request history, with an errors-only view that says what failed", async () => {
    const reqs = serve(); wrap(<AdminAiScreen />); await screen.findByTestId("ai-overview"); tab("Monitoring");
    expect((await screen.findByTestId("health-deepseek/deepseek-v4-flash")).textContent).toMatch(/700 requests.*Healthy/);
    expect((await screen.findByRole("table", { name: "Recent AI requests" })).textContent).toMatch(/OK.*Provider outage/);
    fireEvent.click(screen.getByTestId("ai-failures-only")); await waitFor(() => expect(reqs.some((x) => x.url.includes("failures=true"))).toBe(true));
  });
});
