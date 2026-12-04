// @vitest-environment jsdom
/**
 * Terminal · TRADER Overview. The fetch double plays the BFF: every body is parsed by the STRICT relay schema the BFF applies (captured real paper and analytics outputs where they exist,
 * synthetic rows otherwise). Checks: the first step without an account, the key figures from server values only, the next decision card (trade, validity, pager, link), closed-trade
 * results from useOutcomes, `?account=` selection, every link is one a TRADER may open, empty and error states, and that the page sends no write at all.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicUser } from "@twins/api-contracts";
import { RELAY_RESPONSE_SCHEMAS } from "@/bff/schemas";
import { TraderSignalsRelay } from "@/bff/schemas.traders";
import { DecisionListRelay } from "@/bff/schemas.decisions";
import { ANALYTICS_RELAY_SCHEMAS } from "@/bff/schemas.insights";
import { SCREENS, canView, canViewDetail, findScreen } from "@/nav/registry";
import { TraderOverview } from "./TraderOverview";

const nav = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useSearchParams: () => new URLSearchParams(nav.search), useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const fx = (n: string) => JSON.parse(readFileSync(join(process.cwd(), `e2e/fixtures/${n}.sample.json`), "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const PAPER = fx("paper"), A = fx("analytics");
const TRADER: PublicUser = { id: "22222222-2222-4222-8222-222222222222", email: "trader@example.test", displayName: "Synthetic trader", role: "TRADER", isActive: true };
const ACC = "33333333-3333-4333-8333-333333333333", ACC2 = "44444444-4444-4444-8444-444444444444";
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FUTURE = new Date(Date.now() + 3 * 3600_000).toISOString(), T = "2026-11-27T09:00:00.000Z";
const pend = (n: number, o: Record<string, unknown> = {}) => ({ id: ID(n), accountId: ACC, candidateId: ID(n + 100), outcome: "QUALIFIED", workflowState: "PENDING", validFrom: T, validUntil: FUTURE, createdAt: T, invalidated: null, expired: false, action: { available: true }, ...o });
const sig = (n: number, o: Record<string, unknown> = {}) => ({ candidateId: ID(n + 100), distributedAt: new Date().toISOString(), source: "TELEGRAM", underlying: `TELCO${n}`, exchange: "NSE", side: "BUY", setup: "BREAKOUT", strike: null, optionType: null, expiry: null,
  entryLow: 100, entryHigh: 102, stopLoss: 95, targets: [110, 120], state: "DISTRIBUTED", expiresAt: FUTURE, dataSource: "LIVE", decision: { id: ID(n), workflowState: "PENDING", outcome: "QUALIFIED", validUntil: FUTURE }, ...o });
const cand = (n: number) => ({ candidate: { id: ID(n + 100), source: "TELEGRAM", state: "DISTRIBUTED", stateReason: null, supersededBy: null, underlying: `TELCO${n}`, exchange: "NSE", setup: "BREAKOUT", side: "SELL", entryKind: "RANGE", entryLow: 100, entryHigh: 102, stopLoss: 105, targets: [90, 80],
  strike: 21000, optionType: "PE", expiry: "2026-12-31", rankScore: null, dataSource: "LIVE", createdAt: T, expiresAt: FUTURE, lastValidatedAt: null, researchAttempts: 0 }, lifecycle: [], evidence: [], research: { status: null, packageId: null, packageVersion: null, assessment: null } });

interface Opts { accounts?: unknown[]; pending?: unknown[]; signals?: unknown[]; outcomes?: unknown; status?: Record<string, number> }
function serve(o: Opts = {}) {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    calls.push({ url: input, method: init?.method ?? "GET", body: init?.body });
    const u = new URL(input, "http://x"), p = u.pathname.replace("/api/session", ""), json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    if (o.status?.[p]) return json(o.status[p], { error: o.status[p] === 403 ? "FORBIDDEN" : "INTERNAL", message: "The service did not answer." });
    if (p.startsWith("/opportunities/candidates/")) return json(200, RELAY_RESPONSE_SCHEMAS["opportunities.candidate"]!.parse(cand(Number(p.slice(-3)) - 100)));
    switch (p) {
      case "/accounts": return json(200, RELAY_RESPONSE_SCHEMAS["accounts.list"]!.parse({ accounts: o.accounts ?? [{ id: ACC, name: "Paper account", tradingMode: "paper", baseCurrency: "INR", isActive: true }] }));
      case "/portfolio": return json(200, RELAY_RESPONSE_SCHEMAS["portfolio.get"]!.parse({ ...PAPER["portfolioCapitalVariant"], accountId: u.searchParams.get("accountId") }));
      case "/approvals": return json(200, RELAY_RESPONSE_SCHEMAS["approvals.list"]!.parse({ pending: o.pending ?? [pend(1), pend(2, { expired: true })], history: [] }));
      case "/decisions": return json(200, DecisionListRelay.parse({ decisions: [{ id: ID(3), accountId: ACC, candidateId: ID(103), outcome: "QUALIFIED", workflowState: "APPROVED", validFrom: T, validUntil: FUTURE, createdAt: T, invalidated: null, explanation: null, supersedesId: null }] }));
      case "/execution/positions": return json(200, RELAY_RESPONSE_SCHEMAS["positions.list"]!.parse({ positions: [PAPER["positionOpenVariant"]], nextCursor: null }));
      case "/signals": return json(200, TraderSignalsRelay.parse({ signals: o.signals ?? [sig(1), sig(2)], note: "synthetic" }));
      case "/analytics/outcomes": return json(200, ANALYTICS_RELAY_SCHEMAS["analytics.outcomes"].parse(o.outcomes ?? A["outcomes"]));
    }
    return json(404, { error: "NOT_FOUND", message: "x" });
  }));
  return calls;
}
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><div className="tw-ds"><TraderOverview user={TRADER} path="/" /></div></QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); nav.search = ""; });

describe("Trader Overview", () => {
  it("key figures are server values; the next decision card shows the trade, its validity and steps through the queue; it links to the decision", async () => {
    const calls = serve(); mount();
    expect(screen.getByRole("heading", { name: "Overview", level: 1 })).toBeTruthy();
    const figs = screen.getByRole("group", { name: "Today" });
    await waitFor(() => expect(within(figs).getByText("Available capital").parentElement?.textContent).toMatch(/15,00,000\.50/));
    await waitFor(() => expect(within(figs).getByText("Waiting for you").parentElement?.textContent).toMatch(/^Waiting for you2/));
    expect(screen.getByTestId("next-sub").textContent).toMatch(/^Next: TELCO1 · until/);
    const card = await screen.findByTestId("home-next-decision");
    await waitFor(() => expect(card.textContent).toMatch(/TELCO1.*SELL PE.*Pending approval.*NSE · Options · Expiry 2026-12-31/));
    expect(card.textContent).toMatch(/Valid until/); expect(card.textContent).toMatch(/Not provided with the queue/); // the approvals relay carries no headline
    expect(within(card).getByRole("link", { name: "Review and decide" }).getAttribute("href")).toBe(`/decisions/${ID(1)}`);
    fireEvent.click(within(card).getByRole("button", { name: "Next decision" })); expect(within(card).getByRole("status").textContent).toBe("2 of 2");
    await waitFor(() => expect(card.textContent).toMatch(/TELCO2.*Expired/));
    expect(calls.filter((c) => c.method !== "GET" || c.body !== undefined)).toEqual([]); // a read-only page
  });
  it("closed-trade results come from useOutcomes as recorded (net P&L, exit, final/partial), labelled when they contain test data, with the all-outcomes link", async () => {
    serve(); mount();
    const t = await screen.findByRole("table", { name: "Net result of the last 1 closed paper trades" });
    expect(t.textContent).toMatch(/T86199A83.*BUY.*stop hit.*6,172\.18/); expect(t.textContent).toMatch(/Final/);
    const panel = screen.getByRole("region", { name: "Results of closed trades" }); expect(within(panel).getByText("Contains test data")).toBeTruthy();
    expect(within(panel).getByRole("link", { name: "Open all outcomes" }).getAttribute("href")).toBe("/performance?section=outcomes");
  });
  it("no paper account: the one first step; no closed trade and no signal are empty states", async () => {
    serve({ accounts: [], signals: [], pending: [], outcomes: { ...A["outcomes"], data: [] } }); mount();
    expect(await screen.findByTestId("home-next")).toBeTruthy(); expect(screen.getByRole("link", { name: /open a paper account/ }).getAttribute("href")).toBe("/capital-risk");
    expect(await screen.findByText("No paper position has closed yet")).toBeTruthy(); expect(await screen.findByText("No signals yet")).toBeTruthy(); expect(await screen.findByText("Nothing waits for you")).toBeTruthy();
  });
  it("?account= selects the paper account (as the classic Home) and its name is shown when there are several", async () => {
    nav.search = `account=${ACC2}`; const calls = serve({ accounts: [{ id: ACC, name: "First", tradingMode: "paper", baseCurrency: "INR", isActive: true }, { id: ACC2, name: "Second", tradingMode: "paper", baseCurrency: "INR", isActive: true }] }); mount();
    await waitFor(() => expect(calls.some((c) => c.url.includes(`/portfolio?accountId=${ACC2}`))).toBe(true));
    expect(await within(screen.getByRole("region", { name: "Capital" })).findByText("Second")).toBeTruthy();
  });
  it("an error shows the error with a retry; a 403 shows the permission state", async () => {
    serve({ status: { "/approvals": 500, "/analytics/outcomes": 403 } }); mount();
    const w = screen.getByRole("region", { name: "Waiting for your decision" }); expect((await within(w).findByRole("alert")).textContent).toMatch(/The service did not answer/); expect(within(w).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(await within(screen.getByRole("region", { name: "Results of closed trades" })).findByText("Not available to your role")).toBeTruthy();
  });
  it("every link on the page goes to a page a TRADER may open (the pipeline names admin-only stages without linking them)", async () => {
    serve(); mount(); await screen.findByTestId("home-next-decision"); await screen.findByRole("table", { name: /closed paper trades/ });
    const hrefs = [...document.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "");
    expect(hrefs.length).toBeGreaterThan(10);
    for (const h of hrefs) {
      const path = h.split("?")[0]!, detail = /^\/decisions\/[0-9a-f-]{36}$/.test(path), s = detail ? findScreen("/decisions") : findScreen(path);
      expect(s, h).toBeTruthy(); expect(detail ? canViewDetail("TRADER", s!) : canView("TRADER", s!), h).toBe(true);
    }
    const flow = screen.getByRole("list", { name: "How TWINS works" }); expect(within(flow).getByText("Evidence").closest("a")).toBeNull(); // /market is administrator-only
    expect(within(flow).getByText("Approval").closest("a")?.getAttribute("href")).toBe("/approvals");
    expect(SCREENS.some((s) => s.path === "/market" && !canView("TRADER", s))).toBe(true);
  });
});
