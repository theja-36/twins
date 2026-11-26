// @vitest-environment jsdom
/** Stage 10.7: Integration Expert Centre (trader) and expert governance (admin) against a fetch double for the BFF: real routes and bodies, evidence display, AI-DERIVED results, refusals explained. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExpertCentre } from "./ExpertCentre";
import { AdminExpertsScreen } from "@/components/admin/AdminExpertsScreen";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
const T = "2026-11-14T10:00:00.000Z", KITE = "11111111-1111-4111-8111-111111111111";
const agent = (o: Record<string, unknown>) => ({ id: "kite-expert", name: "Kite Expert", version: "1.0.0", category: "MARKET_DATA", providerId: "kite", capabilities: ["Authentication"], tools: [{ tool: "get_connection_status", provider: "kite", description: "d" }, { tool: "get_recent_errors", provider: null, description: "d" }], requiredPermissions: ["integrations:read"], tasks: ["INTEGRATION_DIAGNOSIS"], contextRequirements: [], outputSchema: "integration-diagnosis/1", modelRequirements: "approved model.", budgetPolicy: "budgets.", limits: { maxToolCalls: 10, maxEvidenceChars: 8000, maxQuestionChars: 500 }, availability: "AVAILABLE", unavailableReason: null, enabled: true, sampleQuestions: ["Why is my Kite connection failing?"], ...o });
const AGENTS = [agent({}), agent({ id: "upstox-expert", name: "Upstox Expert", providerId: null, tools: [], availability: "NOT_IMPLEMENTED", unavailableReason: "TWINS has no Upstox adapter.", sampleQuestions: [] })];
const EVIDENCE = [{ id: "E1", tool: "get_connection_status", provider: "kite", observedAt: T, missing: null, truncated: false, data: [{ authentication: "PENDING" }] }, { id: "E2", tool: "get_recent_errors", provider: "kite", observedAt: T, missing: "NO_RECORDED_ERRORS", truncated: false, data: null }];
const DIAG = { id: "22222222-2222-4222-8222-222222222222", agentId: "kite-expert", agentVersion: "1.0.0", connectionId: KITE, question: "Why is my Kite connection failing?", status: "COMPLETED", toolCalls: [{ evidenceId: "E1", tool: "get_connection_status", args: { provider: "kite" }, ok: true, count: 1, missing: false }, { evidenceId: "E2", tool: "get_recent_errors", args: {}, ok: true, count: 0, missing: true }], evidence: EVIDENCE, aiRunId: "33333333-3333-4333-8333-333333333333",
  diagnosis: { summary: "Never tested.", observedFacts: [{ fact: "Authentication is PENDING.", evidence: ["E1"] }], evidenceRefs: ["E1"], diagnosis: "The token was never verified.", confidence: "VERIFIED", possibleCauses: [{ cause: "No test was run.", likelihood: "LIKELY" }], nextSteps: ["Run Test connection."], userActions: ["Open the connection and click Test connection."], warnings: [], limitations: ["No deployment status."], evidenceInsufficient: false, label: "AI_DERIVED", advisory: true }, label: "AI_DERIVED", errorCode: null, createdAt: T, completedAt: T };
const RUN = { id: "33333333-3333-4333-8333-333333333333", status: "SUCCEEDED", provider: "openrouter", model: "x/a", promptId: "twins.ai.integration_diagnosis", promptVersion: "1.0.0", attempts: [{ provider: "openrouter", model: "x/a", outcome: "RESPONDED" }], inputTokens: 900, outputTokens: 120, costClass: "ACTUAL", actualCostUsd: 0.0002, estimatedCostUsd: 0.001, errorCode: null, requestedAt: T, respondedAt: T };
interface Req { url: string; method: string; body: Record<string, unknown> }
function serve(o: { post?: () => { status: number; json: unknown } } = {}) {
  const reqs: Req[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    reqs.push({ url, method: init.method ?? "GET", body: JSON.parse(init.body ?? "{}") });
    if (init.method === "POST") { const r = o.post?.() ?? { status: 201, json: { diagnosis: DIAG, aiRun: RUN, created: true } }; return new Response(JSON.stringify(r.json), { status: r.status }); }
    if (url.includes("/experts/context")) return new Response(JSON.stringify({ agentId: "kite-expert", connectionId: KITE, evidence: EVIDENCE, toolCalls: DIAG.toolCalls, label: "TWINS_RECORDS" }), { status: 200 });
    if (url.endsWith("/admin/experts")) return new Response(JSON.stringify({ agents: AGENTS, route: { enabled: true, primary: { provider: "openrouter", model: "x/a" }, fallback: null }, toolAllowList: [{ tool: "get_connection_status", description: "reads", readOnly: true }], usage: [{ agentId: "kite-expert", status: "COMPLETED", diagnoses: 3, toolCalls: 18 }] }), { status: 200 });
    if (url.endsWith("/experts")) return new Response(JSON.stringify({ agents: AGENTS, route: { enabled: true, primary: { provider: "openrouter", model: "x/a" }, fallback: null }, toolAllowList: [] }), { status: 200 });
    if (url.endsWith("/experts/diagnoses")) return new Response(JSON.stringify({ diagnoses: [{ diagnosis: DIAG, aiRun: RUN }] }), { status: 200 });
    if (url.endsWith("/integrations/instances")) return new Response(JSON.stringify({ instances: [{ id: KITE, providerId: "kite", name: "My Kite", providerName: "Kite", scope: "USER", hubSupport: "FULL", testOnly: false, config: {}, dimensions: { config: "CONFIGURED", auth: "PENDING", connectivity: "UNKNOWN", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED" }, summary: "AUTHENTICATION_PENDING", provenance: "UNAVAILABLE", disconnected: false, credential: { state: "ACTIVE", activeVersion: 1, versions: 1 }, lastTest: { at: null, ok: null, errorCode: null }, createdAt: T, updatedAt: T }] }), { status: 200 });
    return new Response("{}", { status: 404 });
  }));
  return reqs;
}
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>{ui}</QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Integration Expert Centre", () => {
  it("lists specialists with availability; a not-implemented specialist explains why and cannot be selected; the routed diagnosis model is shown", async () => {
    serve(); wrap(<ExpertCentre />); const t = await screen.findByRole("table", { name: "Expert agents" });
    expect(within(t).getByText(/TWINS has no Upstox adapter/)).toBeTruthy(); expect((within(t).getByRole("button", { name: "Select Upstox Expert" }) as HTMLButtonElement).disabled).toBe(true); expect(screen.getByTestId("expert-route").textContent).toMatch(/openrouter · x\/a/);
  });
  it("previews the actual evidence (missing information labelled) without a model, then runs a diagnosis through the real route and shows the structured AI-DERIVED result with steps, provenance and cost class", async () => {
    const reqs = serve(); wrap(<ExpertCentre />); fireEvent.click(await screen.findByRole("button", { name: "Select Kite Expert" })); const w = await screen.findByTestId("expert-workspace");
    await waitFor(() => expect((within(w).getByLabelText("Connection") as HTMLSelectElement).options.length).toBe(2)); fireEvent.change(within(w).getByLabelText("Connection"), { target: { value: KITE } });
    fireEvent.click(within(w).getByRole("button", { name: "Preview evidence" })); const p = await within(w).findByTestId("expert-preview"); expect(reqs.some((r) => r.url === `/api/session/experts/context?agent=kite-expert&connection=${KITE}`)).toBe(true); expect(p.textContent).toMatch(/MISSING: NO_RECORDED_ERRORS/); expect(reqs.some((r) => r.method === "POST")).toBe(false);
    fireEvent.click(within(w).getByRole("button", { name: "Run diagnosis" })); await waitFor(() => expect(reqs.some((r) => r.method === "POST")).toBe(true));
    const post = reqs.find((r) => r.method === "POST")!; expect(post.url).toBe("/api/session/experts/diagnose"); expect(post.body).toMatchObject({ agentId: "kite-expert", question: "Why is my Kite connection failing?", connectionId: KITE }); expect(String(post.body["idempotencyKey"])).toMatch(/^[A-Za-z0-9_.:-]{8,128}$/);
    const res = await within(w).findByTestId("expert-result"); expect(within(res).getByTestId("expert-diagnosis").textContent).toMatch(/VERIFIED/); expect(res.textContent).toMatch(/AI-DERIVED/); expect(res.textContent).toMatch(/nothing has been changed/); expect(within(res).getByTestId("expert-steps").textContent).toMatch(/E2 · get_recent_errors · 0 record\(s\) · information missing/);
    expect(within(res).getByTestId("expert-provenance").textContent).toMatch(/openrouter · x\/a · prompt twins\.ai\.integration_diagnosis 1\.0\.0 .* actual \$0\.000200/);
  });
  it("a router refusal is reported with its actual reason and no diagnosis is shown; history lists past runs with model, prompt and cost class", async () => {
    serve({ post: () => ({ status: 201, json: { diagnosis: { ...DIAG, status: "BLOCKED", errorCode: "BUDGET_USER_DAILY", diagnosis: null }, aiRun: { ...RUN, status: "BLOCKED", provider: null, model: null, errorCode: "BUDGET_USER_DAILY", costClass: null }, created: true } }) }); wrap(<ExpertCentre />);
    fireEvent.click(await screen.findByRole("button", { name: "Select Kite Expert" })); fireEvent.click(screen.getByRole("button", { name: "Run diagnosis" })); const r = await screen.findByTestId("expert-result"); expect(within(r).getByTestId("expert-reason").textContent).toMatch(/daily AI budget would be exceeded/); expect(within(r).queryByTestId("expert-diagnosis")).toBeNull();
    const h = await screen.findByRole("table", { name: "Diagnostic history" }); expect(h.textContent).toMatch(/kite-expert/); expect(h.textContent).toMatch(/openrouter · x\/a · 1\.0\.0/); expect(h.textContent).toMatch(/actual/);
  });
});

describe("expert governance (admin)", () => {
  it("shows tool allow-lists and aggregate usage, and switches a specialist through the real admin route with the note", async () => {
    const reqs = serve({ post: () => ({ status: 200, json: { agent: AGENTS[0] } }) }); wrap(<AdminExpertsScreen />); const t = await screen.findByRole("table", { name: "Admin expert agents" });
    expect(t.textContent).toMatch(/get_connection_status, get_recent_errors/); expect(screen.getByRole("table", { name: "Expert usage" }).textContent).toMatch(/kite-expert.*3.*18/); expect(within(t).queryByRole("button", { name: /^(Enable|Disable) Upstox/ })).toBeNull(); // Phase 4: every row also has a "Details" button; a not-implemented specialist has no toggle
    fireEvent.change(screen.getByLabelText(/Note for the change/), { target: { value: "maintenance" } }); fireEvent.click(within(t).getByRole("button", { name: "Disable Kite Expert" })); await waitFor(() => expect(reqs.some((r) => r.method === "POST")).toBe(true));
    expect(reqs.find((r) => r.method === "POST")).toMatchObject({ url: "/api/session/admin/experts/settings", body: { agentId: "kite-expert", enabled: false, note: "maintenance" } });
  });
});
