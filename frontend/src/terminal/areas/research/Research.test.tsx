// @vitest-environment jsdom
/**
 * Research area (terminal). The hook modules are mocked (as the classic *.test.tsx files mock fetch): each test states exactly what the server returned, so the area is checked for
 * permission-filtered tabs, the tab chosen from the path, empty and error states, and its primary interactions (tab switch → URL, hypothesis → the same mutation body).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicUser } from "@twins/api-contracts";

const replace = vi.fn();
let query = "";
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }), useSearchParams: () => new URLSearchParams(query), usePathname: () => "/research" }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

type Q = { isLoading: boolean; error: unknown; data: unknown; refetch: () => void; dataUpdatedAt: number };
const ok = (data: unknown): Q => ({ isLoading: false, error: null, data, refetch: vi.fn(), dataUpdatedAt: Date.now() });
const failed = (message: string, status = 500): Q => ({ isLoading: false, error: Object.assign(new Error(message), { status }), data: undefined, refetch: vi.fn(), dataUpdatedAt: 0 });
const mutation = () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null });
const OVERVIEW = { usage: { datasets: 0, bars: 0, strategies: 0, openRuns: 0 }, limits: { maxBarsPerUser: 100000, maxOpenRuns: 2 }, validationThresholds: { minOutOfSampleTrades: 30, minProfitFactor: 1.2, maxDrawdownPct: 25, minFolds: 3 }, versions: { engine: "v1" }, families: [], categories: ["BREAKOUT", "MEAN_REVERSION"], setupEvidence: [] };
const S = {
  candidates: ok({ state: "EMPTY", note: "n", candidates: [] }) as Q,
  agents: ok({ note: "Registry.", agents: [], roles: [], extraSpecialists: [] }) as Q,
  overview: ok(OVERVIEW) as Q, datasets: ok({ datasets: [] }) as Q, strategies: ok({ strategies: [] }) as Q, strategy: ok(undefined) as Q,
  links: ok({ validation: { policyVersion: "p1", isDefault: true, thresholds: {} }, gate: { mode: "ENFORCE", version: "g1", maxValidationAgeDays: 90 }, links: [], strategies: [] }) as Q,
  learning: ok({ strategies: [], findings: [], policy: { minTrades: 20 } }) as Q,
};
const M = { create: mutation(), add: mutation(), move: mutation(), imp: mutation(), rollback: mutation(), review: mutation() };
vi.mock("@/api/hooks", () => ({ useCandidates: () => S.candidates }));
vi.mock("@/api/researchHooks", () => ({ useAgentRegistry: () => S.agents }));
vi.mock("@/api/quantHooks", () => ({
  useQuantOverview: () => S.overview, useQuantDatasets: () => S.datasets, useQuantStrategies: () => S.strategies, useQuantStrategy: () => S.strategy,
  useCreateStrategy: () => M.create, useAddVersion: () => M.add, useTransitionStrategy: () => M.move, useImportDataset: () => M.imp,
  quantError: () => ({ title: "Not accepted", detail: "x" }),
}));
vi.mock("@/api/quantIntelHooks", () => ({ useOpportunityLinks: () => S.links, useRunSensitivity: () => ok(undefined), useRollbackStrategy: () => M.rollback, useLearning: () => S.learning, useStrategyLearning: () => ok(undefined), useReviewFinding: () => M.review }));
vi.mock("@/components/quant/BacktestStudio", () => ({ BacktestStudio: () => <div data-testid="backtest-studio">classic backtesting studio</div> }));
vi.mock("@/components/insights/InsightsScreen", () => ({ SECTIONS: [{ id: "overview", label: "Overview", Body: () => <p>overview body</p> }, { id: "outcomes", label: "Outcomes", Body: () => <p>outcomes body</p> }] }));

import { PATHS, ResearchArea } from "./ResearchArea";

const ADMIN = { id: "a", email: "admin@example.test", displayName: "Admin", role: "ADMIN" } as unknown as PublicUser;
const TRADER = { id: "t", email: "trader@example.test", displayName: "Trader", role: "TRADER" } as unknown as PublicUser;
const mount = (user: PublicUser, path: string) => render(<QueryClientProvider client={new QueryClient()}><ResearchArea user={user} path={path} /></QueryClientProvider>);
const tabNames = () => within(screen.getByRole("tablist", { name: "Research sections" })).getAllByRole("tab").map((t) => t.textContent);
afterEach(() => { cleanup(); replace.mockReset(); query = ""; S.candidates = ok({ state: "EMPTY", note: "n", candidates: [] }); S.learning = ok({ strategies: [], findings: [], policy: { minTrades: 20 } }); M.create = mutation(); });

describe("Research area: tabs by role (registry canView)", () => {
  it("serves the seven former paths", () => { expect(PATHS).toEqual(["/research", "/quant", "/quant/validation", "/quant/opportunities", "/quant/learning", "/quant/alerts", "/insights"]); });
  it("ADMIN: packages and the quant tools (quant:read, research list), never Insights (analytics:read is private to a trader)", () => {
    mount(ADMIN, "/research");
    expect(tabNames()).toEqual(["Research packages", "Quant lab", "Validation", "Learning"]);
    expect(screen.getByRole("tab", { name: "Research packages" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("tablist", { name: "Validation views" })).toBeNull();
  });
  it("TRADER: only the tabs their permissions allow, and nothing links to an admin-only or quant page", () => {
    mount(TRADER, "/insights");
    expect(tabNames()).toEqual(["Insights"]);
    expect(screen.getByText("overview body")).toBeTruthy();
    const hrefs = [...document.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "");
    expect(hrefs.filter((h) => /^\/(research|quant|admin|opportunities)/.test(h))).toEqual([]);
  });
  it("a TRADER sent to a quant path lands on a tab they may open (never an admin-only one)", () => { mount(TRADER, "/quant"); expect(tabNames()).toEqual(["Insights"]); expect(screen.queryByText(/Strategy research lab/)).toBeNull(); });
});

describe("Research area: the tab opens from the path", () => {
  it("each admin path opens its own tab", () => {
    for (const [p, group, view] of [["/quant", "Quant lab", null], ["/quant/validation", "Validation", "Strategy validation"], ["/quant/opportunities", "Validation", "Opportunity validation"], ["/quant/learning", "Learning", "Paper results against validation"], ["/quant/alerts", "Learning", "Degradation alerts"]] as const) {
      mount(ADMIN, p); expect(screen.getByRole("tab", { name: group }).getAttribute("aria-selected"), p).toBe("true");
      if (view) expect(screen.getByRole("tab", { name: view }).getAttribute("aria-selected"), p).toBe("true");
      cleanup();
    }
  });
  it("FE-16: the quant pairs are ONE tab each; the inner switch keeps each former URL", () => {
    mount(ADMIN, "/quant/validation");
    expect(within(screen.getByRole("tablist", { name: "Validation views" })).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Strategy validation", "Opportunity validation"]);
    fireEvent.click(screen.getByRole("tab", { name: "Opportunity validation" })); expect(replace).toHaveBeenLastCalledWith("/quant/opportunities");
    fireEvent.click(screen.getByRole("tab", { name: "Learning" })); expect(replace).toHaveBeenLastCalledWith("/quant/learning");
    expect(within(screen.getByRole("tablist", { name: "Learning views" })).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Paper results against validation", "Degradation alerts"]);
  });
  it("a path the admin may not open falls back to their landing tab", () => { mount(ADMIN, "/insights"); expect(screen.getByRole("tab", { name: "Research packages" }).getAttribute("aria-selected")).toBe("true"); });
  it("the Insights section comes from ?section= and switching it keeps the classic URL", () => {
    query = "section=outcomes"; mount(TRADER, "/insights"); expect(screen.getByText("outcomes body")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Overview" })); expect(replace).toHaveBeenCalledWith("/insights");
  });
});

describe("Research area: states", () => {
  it("EMPTY: no attributed outcome says what is needed, and the empty candidate list explains itself", () => {
    mount(ADMIN, "/quant/learning"); expect(screen.getByText("No attributed paper outcome yet")).toBeTruthy(); cleanup();
    mount(ADMIN, "/research"); expect(screen.getByText("No candidates yet")).toBeTruthy();
  });
  it("ERROR: the server's message and a Try again that re-requests", () => {
    S.candidates = failed("The service did not answer in time."); mount(ADMIN, "/research");
    expect(screen.getByText("The service did not answer in time.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" })); expect(S.candidates.refetch).toHaveBeenCalled();
  });
  it("PERMISSION: a 403 is shown as not available, never as data", () => { S.learning = failed("forbidden", 403); mount(ADMIN, "/quant/alerts"); expect(screen.getAllByText("Not available to your role").length).toBeGreaterThan(0); });
});

describe("Research area: interactions", () => {
  it("a candidate row opens its review drawer, which links to the research workspace (the package is read only there)", () => {
    const T = "2031-01-06T04:30:00.000Z", id = "00000000-0000-4000-8000-000000000001";
    S.candidates = ok({ state: "OK", note: "n", candidates: [{ id, source: "INDEPENDENT", state: "READY_FOR_DECISION", stateReason: null, supersededBy: null, underlying: "INFY", exchange: "NSE", setup: "BREAKOUT_LONG", side: "BUY", entryKind: "above", entryLow: 100, entryHigh: 101, stopLoss: 95, targets: [110], strike: null, optionType: null, expiry: null, rankScore: null, dataSource: "FIXTURE", createdAt: T, expiresAt: T, lastValidatedAt: null, researchAttempts: 2 }] });
    mount(ADMIN, "/research");
    const table = screen.getByRole("table", { name: "Research candidates" }); expect(within(table).getByText("Test data")).toBeTruthy();
    fireEvent.click(within(table).getAllByRole("row")[1]!);
    const dlg = screen.getByRole("dialog"); expect(within(dlg).getByText("Open research workspace").getAttribute("href")).toBe(`/research/${id}`); expect(within(dlg).getByText("95")).toBeTruthy();
  });
  it("switching tabs updates the URL with router.replace", () => {
    mount(ADMIN, "/research"); fireEvent.click(screen.getByRole("tab", { name: "Validation" }));
    expect(replace).toHaveBeenCalledWith("/quant/validation"); expect(screen.getByRole("tab", { name: "Strategy validation" }).getAttribute("aria-selected")).toBe("true");
  });
  it("records a hypothesis with exactly the classic request body; the button waits for a name and ten characters", () => {
    mount(ADMIN, "/quant"); expect(screen.getByTestId("backtest-studio")).toBeTruthy();
    const btn = screen.getByRole("button", { name: "Record hypothesis" }) as HTMLButtonElement; expect(btn.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: " Gap fade " } });
    fireEvent.change(screen.getByLabelText("Research category"), { target: { value: "MEAN_REVERSION" } });
    fireEvent.change(screen.getByLabelText("Hypothesis (what you expect, and why)"), { target: { value: "Opening gaps tend to fill by noon." } });
    expect(btn.disabled).toBe(false); fireEvent.click(btn);
    expect(M.create.mutate).toHaveBeenCalledWith({ name: "Gap fade", category: "MEAN_REVERSION", hypothesis: "Opening gaps tend to fill by noon." }, expect.anything());
  });
});
