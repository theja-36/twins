// @vitest-environment jsdom
/**
 * Opportunity detail (terminal /opportunities/[id]). Every GET body is parsed by the STRICT relay schema the BFF applies (synthetic FIXTURE values). The page is read-only:
 * the tests assert that nothing is ever POSTed, and FE-05: every link out goes to a page the viewer's role may open (a trader goes back to Signals, never to the admin-only list).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RELAY_RESPONSE_SCHEMAS } from "@/bff/schemas";
import { canView, canViewDetail, findScreen } from "@/nav/registry";
import { OpportunityDetail, backLink } from "./OpportunityDetail";

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: nav.push, replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/opportunities", useSearchParams: () => new URLSearchParams() }));

const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, T = "2031-01-06T05:00:00.000Z";
const cand = (o: Record<string, unknown> = {}) => ({ id: ID(1), source: "INDEPENDENT", state: "READY_FOR_DECISION", stateReason: null, supersededBy: null, underlying: "AAA", exchange: "NSE", setup: "BREAKOUT_LONG", side: "BUY", entryKind: "at",
  entryLow: 107.75, entryHigh: 107.75, stopLoss: 106.8, targets: [109.25, 109.65], strike: null, optionType: null, expiry: null, rankScore: 0.71, dataSource: "FIXTURE", createdAt: T, expiresAt: T, lastValidatedAt: null, researchAttempts: 0, ...o });
const DETAIL = (o: Record<string, unknown> = {}) => ({ candidate: cand(o), lifecycle: [{ from: "NEW", to: "READY_FOR_DECISION", reason: "research supportive", at: T }],
  evidence: [{ kind: "evidence_balance", supporting: [{ code: "HTF_ALIGNED", note: "higher timeframe aligned" }], contradicting: [{ code: "CORRELATED_OPPOSITE_SIDE", note: "a peer is short" }], neutral: [], missing: ["VOLUME_UNKNOWN"] }, { kind: "spread", medianPct: 0.4 }],
  research: { status: "COMPLETED", packageId: null, packageVersion: 2, assessment: "SUPPORTIVE" } });
const decRow = (n: number, candidateId: string) => ({ id: ID(n), accountId: ID(900), candidateId, outcome: "QUALIFIED", workflowState: "PENDING", validFrom: T, validUntil: T, createdAt: T, invalidated: null, supersedesId: null, explanation: { headline: `Headline ${n}` } });
const schema = (k: string) => RELAY_RESPONSE_SCHEMAS[k]!;

function serve(o: { detail?: unknown; status?: number; reasons?: string[] } = {}) {
  const calls: Array<{ url: string; method: string }> = [];
  const json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string } = {}) => {
    calls.push({ url, method: init.method ?? "GET" });
    if (init.method === "POST") return json(500, { error: "INTERNAL", message: "no write is expected here" });
    const p = new URL(url, "http://x").pathname.replace("/api/session", "");
    if (/^\/opportunities\/candidates\/[0-9a-f-]{36}$/.test(p)) {
      if (o.status) return json(o.status, { error: o.status === 404 ? "NOT_FOUND" : o.status === 403 ? "FORBIDDEN" : "INTERNAL", message: o.status === 500 ? "The opportunity service did not answer." : "x", reasons: o.reasons ?? [] });
      return json(200, schema("opportunities.candidate").parse(o.detail ?? DETAIL()));
    }
    if (/^\/research\/candidates\/[0-9a-f-]{36}\/package$/.test(p)) return json(200, schema("research.package").parse({ candidateId: ID(1), status: "PENDING", researchAttempts: 0, package: null, note: "No research package has been stored for this candidate; nothing is inferred." }));
    if (p === "/decisions") return json(200, schema("decisions.list").parse({ decisions: [decRow(500, ID(1)), decRow(501, ID(2))] }));
    return json(404, { error: "NOT_FOUND", message: "x" });
  }));
  return calls;
}
const mount = (role: "ADMIN" | "TRADER") => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><OpportunityDetail id={ID(1)} role={role} /></QueryClientProvider>);
const hrefs = () => [...document.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "");
afterEach(() => { cleanup(); vi.unstubAllGlobals(); nav.push.mockReset(); });

describe("Opportunity detail (terminal): render", () => {
  it("shows the plan as recorded, the evidence for and against, lifecycle, provenance and the proposal-only note; nothing is ever written", async () => {
    const calls = serve(); mount("ADMIN");
    expect(await screen.findByTestId("opportunity-detail")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/AAA/);
    expect(screen.getByText(/Proposal only\./)).toBeTruthy(); expect(screen.getByText(/Contains test data/)).toBeTruthy();
    expect(within(screen.getByTestId("ev-supporting")).getByText(/higher timeframe aligned/)).toBeTruthy(); expect(within(screen.getByTestId("ev-contradicting")).getByText(/a peer is short/)).toBeTruthy();
    expect(screen.getByRole("table", { name: "Candidate lifecycle" })).toBeTruthy();
    expect(screen.getByText(/Decisions are private to traders/)).toBeTruthy(); // an administrator sees no trader's decisions
    expect(calls.some((c) => c.url.startsWith("/api/session/decisions"))).toBe(false);
    expect(screen.queryByRole("button", { name: /approve|reject|order|size|execute/i })).toBeNull();
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });
  it("a trader sees their own decisions for this candidate only (matched on candidateId), and the regime pointer stays administrator-only", async () => {
    serve(); mount("TRADER");
    const t = await screen.findByRole("table", { name: "Decisions for this candidate" }); expect(within(t).getAllByRole("row")).toHaveLength(2); // header + the one matching row
    expect(screen.getByTestId("regime-pointer").textContent).toMatch(/not shown on this page/);
  });
  it("a superseded candidate opens the newer one as a page", async () => {
    serve({ detail: DETAIL({ supersededBy: ID(2) }) }); mount("ADMIN");
    fireEvent.click(await screen.findByRole("button", { name: "Open the newer candidate" })); expect(nav.push).toHaveBeenCalledWith(`/opportunities/${ID(2)}`);
  });
});

describe("Opportunity detail (terminal): states", () => {
  it("not found (404), not available (403, incl. the no-feed reason) and a failed read (500, with Try again)", async () => {
    serve({ status: 404 }); mount("TRADER"); expect(await screen.findByText("Opportunity not found")).toBeTruthy(); expect(screen.getByText(/No opportunity with this id exists, or you cannot see it/)).toBeTruthy(); expect(screen.queryByTestId("opportunity-detail")).toBeNull(); cleanup(); vi.unstubAllGlobals();
    serve({ status: 403 }); mount("TRADER"); expect(await screen.findByText("This opportunity is not available to you.")).toBeTruthy(); expect(screen.queryByTestId("opportunity-detail")).toBeNull(); cleanup(); vi.unstubAllGlobals();
    serve({ status: 500 }); mount("ADMIN"); expect(await screen.findByText(/did not answer/)).toBeTruthy(); expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("Opportunity detail (terminal): FE-05, back-links only to pages the role may open", () => {
  it("the back-link is the first list the role may open: ADMIN All opportunities, TRADER Signals", () => {
    expect(backLink("ADMIN")).toEqual({ href: "/opportunities", text: "← All opportunities" });
    expect(backLink("TRADER")).toEqual({ href: "/signals", text: "← Signals" });
  });
  it("an administrator goes back to /opportunities and gets the research workspace, no Approval Center", async () => {
    serve(); mount("ADMIN"); await screen.findByTestId("opportunity-detail");
    expect(screen.getByRole("link", { name: "← All opportunities" }).getAttribute("href")).toBe("/opportunities");
    expect(screen.getAllByRole("link", { name: "Research workspace" })[0]!.getAttribute("href")).toBe(`/research/${ID(1)}`);
    expect(screen.queryByRole("link", { name: "Approval Center" })).toBeNull();
  });
  it("a trader goes back to /signals, never to the admin-only list; every page-level link is one the trader may open", async () => {
    serve(); mount("TRADER"); await screen.findByTestId("opportunity-detail");
    expect(screen.getByRole("link", { name: "← Signals" }).getAttribute("href")).toBe("/signals");
    expect(hrefs()).not.toContain("/opportunities"); expect(hrefs()).not.toContain("/market");
    expect(screen.getByRole("link", { name: "Approval Center" }).getAttribute("href")).toBe("/approvals");
    for (const h of hrefs()) {
      const detail = /^\/(research|opportunities|decisions)\/[0-9a-f-]{36}$/.exec(h), s = findScreen(detail ? `/${detail[1]}` : h);
      expect(s, h).toBeTruthy(); expect(detail ? canViewDetail("TRADER", s!) : canView("TRADER", s!), h).toBe(true);
    }
  });
});
