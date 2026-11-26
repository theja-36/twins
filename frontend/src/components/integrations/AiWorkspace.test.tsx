// @vitest-environment jsdom
/** Stage 10.6: AI workspace (trader) and AI governance (admin). The fetch double stands in for the BFF; every control is asserted to call a real route with the right body; UNKNOWN is never shown as a number. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiProviderPanel, AiWorkspace } from "./AiWorkspace";
import type { IntegrationInstanceT } from "@/api/integrationTypes";

const T = "2026-11-14T10:00:00.000Z", ID = "11111111-1111-4111-8111-111111111111", EV = "22222222-2222-4222-8222-222222222222";
const model = (o: Record<string, unknown>) => ({ provider: "openrouter", modelId: "x/a", displayName: "Model A", listed: true, lifecycle: null, contextWindow: 128000, maxOutputTokens: 4096, inputModalities: ["text"], outputModalities: ["text"], capabilities: { supported_parameters: ["temperature"] }, inputPricePerMTok: 2, outputPricePerMTok: 8, priceSource: "PROVIDER_API", priceReference: null, priceVerifiedAt: T, catalogueSeenAt: T, approval: "APPROVED", approvalAt: T, approvalNote: null, lastSuccessAt: T, ...o });
const MODELS = [model({}), model({ provider: "openai", modelId: "gpt-x", displayName: "gpt-x", contextWindow: null, maxOutputTokens: null, inputModalities: [], outputModalities: [], capabilities: {}, inputPricePerMTok: null, outputPricePerMTok: null, priceSource: null, priceVerifiedAt: null, approval: "UNREVIEWED", lastSuccessAt: null })];
const TASKS = ["RESEARCH_SUMMARY", "NEWS_CLASSIFICATION", "SENTIMENT", "EVENT_EXTRACTION", "MARKET_COMMENTARY", "STRATEGY_EXPLANATION", "DECISION_EXPLANATION", "GENERAL_ASSISTANT"];
const ROUTES = TASKS.map((t) => ({ task: t, enabled: t === "SENTIMENT", primary: t === "SENTIMENT" ? { provider: "openrouter", model: "x/a" } : null, fallback: null, maxOutputTokens: 400, timeoutMs: 30000, updatedAt: T, updatedBy: null }));
const RUN = { id: "33333333-3333-4333-8333-333333333333", task: "SENTIMENT", status: "SUCCEEDED", requestedAt: T, respondedAt: T, provider: "openrouter", model: "x/a", attempts: [{ provider: "openrouter", model: "x/a", outcome: "RESPONDED", ms: 10 }], promptId: "twins.ai.sentiment", promptVersion: "1.0.0", promptSha256: "a".repeat(64), inputChars: 20, evidenceRefs: [{ kind: "news_evidence", id: EV }], label: "AI_DERIVED", output: { label: "POSITIVE", confidence: 0.7, rationale: "rates held", _label: "AI_DERIVED", _advisory: true }, inputTokens: 110, outputTokens: 25, costClass: "ACTUAL", actualCostUsd: 0.000123, estimatedCostUsd: 0.00042, errorCode: null };
const BLOCKED = { ...RUN, id: "44444444-4444-4444-8444-444444444444", status: "BLOCKED", provider: null, model: null, attempts: [{ provider: "openrouter", model: "x/a", outcome: "SKIPPED", reason: "PRICE_UNKNOWN" }], output: null, costClass: null, actualCostUsd: null, errorCode: "PRICE_UNKNOWN" };
const USAGE = { limits: { userDayUsd: 1, userMonthUsd: 10, platformDayUsd: 10, platformMonthUsd: 100 }, budget: { userDayUsd: 0.01, userMonthUsd: 0.02, platformDayUsd: 0.5, platformMonthUsd: 2, platformActualMonthUsd: 1, platformEstimatedMonthUsd: 0.5, platformUncertainMonthUsd: 0.25, platformReservedMonthUsd: 0.25 }, mine: [{ provider: "openrouter", model: "x/a", task: "SENTIMENT", outcome: "BUDGET_BLOCKED", costClass: "NONE", requests: 2, inputTokens: 0, outputTokens: 0, costUsd: 0 }], platform: [], note: "ACTUAL = cost the provider reported." };
interface Req { url: string; method: string; body: Record<string, unknown> }
function serve(o: { post?: (url: string) => { status: number; json: unknown } } = {}) {
  const reqs: Req[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    reqs.push({ url, method: init.method ?? "GET", body: JSON.parse(init.body ?? "{}") });
    if (init.method === "POST") { const r = o.post?.(url) ?? { status: 201, json: { run: RUN, created: true } }; return new Response(JSON.stringify(r.json), { status: r.status }); }
    if (url.endsWith("/ai/models")) return new Response(JSON.stringify({ models: MODELS, tasks: TASKS }), { status: 200 });
    if (url.endsWith("/ai/routes")) return new Response(JSON.stringify({ routes: ROUTES }), { status: 200 });
    if (url.endsWith("/admin/ai/usage")) return new Response(JSON.stringify({ limits: USAGE.limits, budget: { platformDayUsd: 0.5, platformMonthUsd: 2, platformActualMonthUsd: 1, platformEstimatedMonthUsd: 0.5, platformUncertainMonthUsd: 0.25, platformReservedMonthUsd: 0.25 }, platform: USAGE.mine, note: "n" }), { status: 200 });
    if (url.endsWith("/ai/usage")) return new Response(JSON.stringify(USAGE), { status: 200 });
    if (url.endsWith("/ai/runs")) return new Response(JSON.stringify({ runs: [RUN, BLOCKED] }), { status: 200 });
    return new Response("{}", { status: 404 });
  }));
  return reqs;
}
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>{ui}</QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("AI workspace (trader)", () => {
  it("the catalogue shows only provider-exposed facts: unknown context and price read UNKNOWN; approval and 'seen working' are separate; filters work", async () => {
    serve(); wrap(<AiWorkspace />); const t = await screen.findByRole("table", { name: "AI model catalogue" });
    const row = within(t).getByText("gpt-x").closest("tr")!; expect(row.textContent).toMatch(/UNKNOWN.*UNKNOWN/); expect(row.textContent).toMatch(/never/); expect(row.textContent).toMatch(/Unreviewed/i);
    fireEvent.change(screen.getByLabelText("Approval"), { target: { value: "APPROVED" } }); expect(within(screen.getByRole("table", { name: "AI model catalogue" })).queryByText("gpt-x")).toBeNull();
    fireEvent.change(screen.getByLabelText("Approval"), { target: { value: "" } }); fireEvent.click(within(screen.getByRole("table", { name: "AI model catalogue" })).getByRole("button", { name: "Details of gpt-x" }));
    const d = await screen.findByTestId("ai-model-detail"); expect(d.textContent).toMatch(/Context windowUNKNOWN \(not exposed\)/); expect(d.textContent).toMatch(/PricingUNKNOWN/); expect(d.textContent).toMatch(/none exposed/);
  });
  it("runs a task through the real route with only the task's permitted models; results show AI-DERIVED output, provenance, and ACTUAL cost separate from estimates; a blocked run says why", async () => {
    const reqs = serve(); wrap(<AiWorkspace />); await screen.findByRole("table", { name: "AI task routing" });
    const sel = screen.getByLabelText(/^Model/) as HTMLSelectElement; await waitFor(() => expect([...sel.options].map((o) => o.value)).toEqual(["", "openrouter/x/a"]));
    fireEvent.change(screen.getByLabelText(/Evidence references/), { target: { value: "not-a-uuid" } }); fireEvent.change(screen.getByLabelText(/Your request/), { target: { value: "Sentiment of the RBI news?" } }); fireEvent.click(screen.getByRole("button", { name: "Run task" }));
    expect(await screen.findByText(/Evidence must be up to 5/)).toBeTruthy(); expect(reqs.some((r) => r.method === "POST")).toBe(false);
    fireEvent.change(screen.getByLabelText(/Evidence references/), { target: { value: EV } }); fireEvent.change(sel, { target: { value: "openrouter/x/a" } }); fireEvent.click(screen.getByRole("button", { name: "Run task" }));
    await waitFor(() => expect(reqs.some((r) => r.method === "POST")).toBe(true)); const p = reqs.find((r) => r.method === "POST")!; expect(p.url).toBe("/api/session/ai/run"); expect(p.body).toMatchObject({ task: "SENTIMENT", input: "Sentiment of the RBI news?", evidence: [{ kind: "news_evidence", id: EV }], model: { provider: "openrouter", model: "x/a" } }); expect(String(p.body["idempotencyKey"])).toMatch(/^[A-Za-z0-9_.:-]{8,128}$/);
    const runs = await screen.findByRole("table", { name: "AI results and provenance" }); expect(within(runs).getByTestId("ai-output").textContent).toMatch(/AI-DERIVED.*label: POSITIVE/); expect(within(runs).getByTestId("ai-output").textContent).not.toMatch(/_advisory/);
    expect(runs.textContent).toMatch(/actual \$0\.000123/); expect(runs.textContent).not.toMatch(/0\.000420/); expect(runs.textContent).toMatch(/No verified price: the cost cannot be bounded/); expect(runs.textContent).toMatch(/openrouter:skipped\(PRICE_UNKNOWN\)/);
  });
  it("usage shows per-user and platform budgets, actual vs estimated vs uncertain, and budget rejections", async () => {
    serve(); wrap(<AiWorkspace />); expect((await screen.findByTestId("ai-budget")).textContent).toMatch(/You: today \$0\.010000 of \$1\.00/); expect(screen.getByTestId("ai-cost-split").textContent).toMatch(/actual \(provider-reported\) \$1\.000000 · estimated \$0\.500000 · uncertain .* \$0\.250000/); expect(screen.getByText("Budget rejected")).toBeTruthy();
  });
  it("the provider panel refreshes the catalogue through the real route and is disabled until the key is proven", async () => {
    const reqs = serve({ post: () => ({ status: 200, json: { provider: "openrouter", models: 12, delisted: 1, complete: true } }) }); const inst = { id: ID, name: "OR", dimensions: { auth: "AUTHENTICATED" }, disconnected: false, lastTest: { at: T, ok: true, errorCode: null } } as unknown as IntegrationInstanceT;
    wrap(<AiProviderPanel inst={inst} />); fireEvent.click(screen.getByRole("button", { name: "Refresh model catalogue" })); await waitFor(() => expect(reqs.some((r) => r.url === `/api/session/ai/connections/${ID}/catalogue/refresh`)).toBe(true)); expect((await screen.findByTestId("ai-refresh-done")).textContent).toMatch(/12 models listed, 1 no longer listed/);
    cleanup(); wrap(<AiProviderPanel inst={{ ...inst, dimensions: { auth: "PENDING" } } as unknown as IntegrationInstanceT} />); expect((screen.getByRole("button", { name: "Refresh model catalogue" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
// D49: the administrator's AI gateway screen (which replaced the Stage 10.6 governance screen) is tested in src/components/admin/AdminAiScreen.test.tsx
