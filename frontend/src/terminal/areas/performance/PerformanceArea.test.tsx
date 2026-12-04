// @vitest-environment jsdom
/**
 * Terminal · Performance area. The fetch double plays the BFF with the REAL captured outputs parsed by the STRICT relay schemas (analytics.sample.json, counterfactuals.sample.json).
 * The area is read-only: it has no write, so the tests assert that opening each tab makes exactly ONE read of its own route and never a POST.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicUser } from "@twins/api-contracts";
import { ANALYTICS_RELAY_SCHEMAS } from "@/bff/schemas.insights";
import { RELAY_RESPONSE_SCHEMAS } from "@/bff/schemas";
import { InsightsTab, PATHS, PerformanceArea } from "./PerformanceArea";
import { MODULES } from "./lessons";

let search = "";
const replace = vi.fn();
vi.mock("next/navigation", () => ({ usePathname: () => "/performance", useSearchParams: () => new URLSearchParams(search), useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const A = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/analytics.sample.json"), "utf8")) as Record<string, unknown>;
const C = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/counterfactuals.sample.json"), "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const TRADER: PublicUser = { id: "22222222-2222-4222-8222-222222222222", email: "trader@example.test", displayName: "Synthetic trader", role: "TRADER", isActive: true };
function serve(o: { counterfactuals?: unknown; cfStatus?: number; analyticsStatus?: number } = {}) {
  const urls: string[] = [], methods: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: { method?: string }) => {
    urls.push(input); methods.push(init?.method ?? "GET");
    const u = new URL(input, "http://x"), p = u.pathname.replace("/api/session", ""), json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    if (p === "/counterfactuals") return o.cfStatus ? json(o.cfStatus, { error: "NOT_FOUND", message: "x" }) : json(200, RELAY_RESPONSE_SCHEMAS["counterfactuals.list"]!.parse(o.counterfactuals ?? C["traderA"]));
    if (p.startsWith("/analytics/")) {
      if (o.analyticsStatus) return json(o.analyticsStatus, { error: "INTERNAL", message: "internal error" });
      const name = p.replace("/analytics/", ""); return json(200, ANALYTICS_RELAY_SCHEMAS[`analytics.${name}` as keyof typeof ANALYTICS_RELAY_SCHEMAS].parse(A[name]));
    }
    return json(404, { error: "NOT_FOUND", message: "x" });
  }));
  return { urls, methods };
}
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); replace.mockReset(); search = ""; });

describe("Performance area: tabs", () => {
  it("serves /performance, /what-if and /learn; opens the tab of the path; a change replaces the URL", async () => {
    expect(PATHS).toEqual(["/performance", "/what-if", "/learn"]);
    serve(); wrap(<PerformanceArea user={TRADER} path="/what-if" />);
    expect(screen.getByRole("tab", { name: "What if" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "Insights" })).toBeTruthy(); // a trader reaches Insights from Performance (FE-17)
    fireEvent.click(screen.getByRole("tab", { name: "Learn" })); expect(replace).toHaveBeenCalledWith("/learn");
  });
  it("Results: one analytics read for the overview; a section change replaces ?section=; PAPER and LIVE UNAVAILABLE are stated", async () => {
    const { urls, methods } = serve(); wrap(<PerformanceArea user={TRADER} path="/performance" />);
    expect(screen.getByText("LIVE PERFORMANCE UNAVAILABLE")).toBeTruthy(); expect(screen.getByTestId("perf-about").textContent).toMatch(/not linked to a decision here/);
    expect(await screen.findByRole("heading", { name: /Performance overview/ })).toBeTruthy();
    expect(urls).toEqual(["/api/session/analytics/overview"]);
    fireEvent.click(within(screen.getByRole("tablist", { name: "Performance sections" })).getByRole("tab", { name: "Outcomes" }));
    expect(replace).toHaveBeenCalledWith("/performance?section=outcomes", { scroll: false });
    expect(methods.every((m) => m === "GET")).toBe(true);
  });
  it("an unknown ?section= falls back to the overview", async () => {
    search = "section=..%2Fadmin"; const { urls } = serve(); wrap(<PerformanceArea user={TRADER} path="/performance" />);
    expect(within(screen.getByRole("tablist", { name: "Performance sections" })).getByRole("tab", { name: "Overview" }).getAttribute("aria-selected")).toBe("true");
    await screen.findByRole("heading", { name: /Performance overview/ }); expect(urls).toEqual(["/api/session/analytics/overview"]);
  });
  it("Insights appears when the path is /insights: eleven sections, one read", async () => {
    const { urls } = serve(); wrap(<PerformanceArea user={TRADER} path="/insights" />);
    expect(within(screen.getByRole("tablist", { name: "Performance" })).getByRole("tab", { name: "Insights" }).getAttribute("aria-selected")).toBe("true");
    expect(within(screen.getByRole("tablist", { name: "Analytics sections" })).getAllByRole("tab")).toHaveLength(11);
    await screen.findByRole("heading", { name: /Performance overview/ }); expect(urls).toEqual(["/api/session/analytics/overview"]);
    cleanup(); serve(); wrap(<InsightsTab />); expect(screen.getByText("LIVE ANALYTICS UNAVAILABLE")).toBeTruthy();
  });
});

describe("Performance area: What if (hypothetical)", () => {
  it("says HYPOTHETICAL, reads only its own route and shows the captured plan", async () => {
    const { urls } = serve(); wrap(<PerformanceArea user={TRADER} path="/what-if" />);
    expect(screen.getByTestId("hypothetical-badge").textContent).toBe("HYPOTHETICAL · NOT YOUR PERFORMANCE");
    const t = await screen.findByRole("table", { name: "Plans you did not take, and what they would have done" }), row = within(t).getAllByRole("row")[1]!;
    expect(row.textContent).toContain(C["traderA"].counterfactuals[0].plan.underlying); expect(row.textContent).toContain("You declined it"); expect(row.textContent).toContain("+2.00 R");
    expect(screen.getByTestId("whatif-mean").textContent).toBe("+2.00 R gross per plan, over 1"); expect(screen.getByTestId("whatif-targets").textContent).toBe("1 of 1");
    expect(screen.getByTestId("whatif-sample").textContent).toMatch(/^1 outcome\(s\) is too few to read anything into/);
    expect(urls).toEqual(["/api/session/counterfactuals?limit=200"]);
  });
  it("empty: says why nothing is shown; refused (404): Not available to you, never a figure", async () => {
    serve({ counterfactuals: { ...C["traderA"], summary: { total: 0, byStatus: {}, concluded: 0, notEntered: 0, notMeasurable: 0, meanRGross: null, targetShare: null, enoughToRead: false }, counterfactuals: [] } });
    wrap(<PerformanceArea user={TRADER} path="/what-if" />);
    expect(await screen.findByText(/No recommendation you did not take has been checked yet/)).toBeTruthy(); expect(screen.queryByRole("table")).toBeNull();
    cleanup(); serve({ cfStatus: 404 }); wrap(<PerformanceArea user={TRADER} path="/what-if" />);
    expect(await screen.findByText("Not available to you")).toBeTruthy(); expect(screen.queryByTestId("whatif-mean")).toBeNull();
  });
  it("error on Results: the classic section shows the failure with a Try again", async () => {
    serve({ analyticsStatus: 500 }); wrap(<PerformanceArea user={TRADER} path="/performance" />);
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("Performance area: Learn", () => {
  it("filters by module and search, opens a lesson, and never links a trader to an administrator page", async () => {
    const { urls } = serve(); wrap(<PerformanceArea user={TRADER} path="/learn" />);
    expect(screen.getByRole("heading", { name: "The parts of a recommendation" })).toBeTruthy(); expect(screen.getByTestId("lesson").textContent).toMatch(/Stop-loss/);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search lessons" }), { target: { value: "zzzz-no-match" } }); expect(screen.getByText("No lesson matches")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search lessons" }), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /Options intelligence/ }));
    fireEvent.click(screen.getByRole("button", { name: "Implied volatility, skew and term structure" }));
    expect(screen.getByTestId("lesson").textContent).toMatch(/Contango/);
    expect(screen.queryByRole("link", { name: /Market Intelligence/ })).toBeNull(); // /market is an administrator screen
    expect(urls).toHaveLength(0); // static teaching content: no request
  });
});

describe("Performance area: Learn copy (FE-03)", () => {
  it("the approval lesson states the real delivery: always in TWINS, Telegram once linked while the bot is on, WhatsApp and e-mail not connected; never 'Telegram not connected'", () => {
    const l = MODULES.flatMap((m) => m.lessons).find((x) => x.id === "approval");
    expect(l?.inTwins).toMatch(/always reach you in TWINS/); expect(l?.inTwins).toMatch(/linked your Telegram on Capital & risk/); expect(l?.inTwins).toMatch(/WhatsApp and e-mail delivery are not connected/);
    expect(JSON.stringify(MODULES)).not.toMatch(/Telegram[^.]*not connected/i);
  });
});
