// @vitest-environment jsdom
/** 26 Nov 2026: Apify Actor discovery panel. The fetch double stands in for the relay; every value is SYNTHETIC. Nothing is searched until the person searches; every request is a GET; no
 *  control runs or approves an Actor; choosing one only hands its reference to the approval-request form; an Actor whose site prohibits collection cannot be chosen. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActorDiscovery, actorPrice } from "./ActorDiscovery";

const CID = "22222222-2222-4222-8222-222222222222";
const base = (id: string, name: string, title: string, verdict: string, concerns: Array<{ site: string; permission: string; note: string }>, approval: string | null = null) => ({
  id, name, username: "data_dev", title, description: `${title} description`, categories: [], url: null, isVerified: false, stats: { totalUsers: 9, totalRuns: 120, rating: null, reviews: null },
  pricing: { model: "PAY_PER_EVENT", events: [{ key: "result-item", title: "Result", priceUsd: 0.002, tiered: false, primary: true, oneTime: false }], platformUsagePaidByUser: false }, concerns, verdict, approval,
});
const NSE = base("NseAnnc0123456789A", "nse-corporate-announcements", "NSE Corporate Announcements", "NEEDS_TERMS_REVIEW", [{ site: "nseindia.com", permission: "NOT_REVIEWED", note: "n" }]);
const MC = base("MoneyCtl0123456789", "moneycontrol-news", "Moneycontrol News", "BLOCKED_BY_SOURCE_TERMS", [{ site: "moneycontrol.com", permission: "PROHIBITED", note: "n" }]);
const PENDING = base("Pending0123456789X", "bse-filings", "BSE Filings", "NEEDS_TERMS_REVIEW", [{ site: "bseindia.com", permission: "NOT_REVIEWED", note: "n" }], "PENDING");
const DETAIL = { summary: null, isPublic: true, defaultRunOptions: { timeoutSecs: 300, memoryMbytes: 512, maxItems: null, maxTotalChargeUsd: null }, input: { fields: [{ name: "symbols", type: "array", title: "Symbols", description: "NSE symbols", required: true, editor: null, hasDefault: false }], truncated: false }, concerns: [], verdict: "NEEDS_TERMS_REVIEW" };
function serve() {
  const seen: Array<{ url: string; method: string }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => { seen.push({ url, method: init.method ?? "GET" }); return new Response(JSON.stringify(url.includes("/actor-store/detail") ? DETAIL : { total: 45, dropped: 1, actors: [NSE, MC, PENDING] }), { status: 200 }); }));
  return seen;
}
const wrap = (node: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Actor discovery panel", () => {
  it("says plainly that no actor is needed for trading, names the recommended one, and its button only SEARCHES for it (GET; nothing runs or is approved)", async () => {
    const seen = serve(), onUse = vi.fn();
    wrap(<ActorDiscovery connectionId={CID} onUse={onUse} />);
    const advice = screen.getByTestId("actor-advice");
    expect(advice.textContent).toMatch(/None is needed for trading/); expect(advice.textContent).toContain("apify/website-content-crawler");
    expect(seen).toEqual([]); // nothing until asked
    fireEvent.click(within(advice).getByRole("button", { name: "Find Website Content Crawler" }));
    await screen.findByRole("table", { name: "Actors found" });
    expect(seen).toEqual([{ url: `/api/session/news/connections/${CID}/actor-store?q=website%20content%20crawler`, method: "GET" }]);
    expect(onUse).not.toHaveBeenCalled();
  });
  it("searches only when asked (GET); shows publisher, use, Apify's price, the site register and the verdict; nothing to run or approve", async () => {
    const seen = serve(), onUse = vi.fn();
    wrap(<ActorDiscovery connectionId={CID} onUse={onUse} />);
    expect(seen).toEqual([]);
    fireEvent.change(screen.getByLabelText("Search the Apify Store"), { target: { value: "NSE announcements" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    const table = await screen.findByRole("table", { name: "Actors found" });
    expect(seen).toEqual([{ url: `/api/session/news/connections/${CID}/actor-store?q=NSE%20announcements`, method: "GET" }]);
    expect(table.textContent).toContain("data_dev~nse-corporate-announcements");
    expect(table.textContent).toContain("$0.002 per Result");
    expect(table.textContent).toMatch(/Not reviewed.*nseindia\.com/i);
    expect(table.textContent).toMatch(/Prohibited.*moneycontrol\.com/i);
    expect(screen.getByTestId("actor-total").textContent).toContain("of 45");
    expect(screen.getByText(/left out because Apify sent them/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^(run|start|approve|collect)/i })).toBeNull();
  });
  it("'Use in a request' hands over username~name only; a prohibited site's Actor cannot be chosen; an Actor already requested shows its status instead", async () => {
    serve(); const onUse = vi.fn();
    wrap(<ActorDiscovery connectionId={CID} onUse={onUse} />);
    fireEvent.change(screen.getByLabelText("Search the Apify Store"), { target: { value: "news" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByRole("table", { name: "Actors found" });
    fireEvent.click(screen.getByRole("button", { name: "Use NSE Corporate Announcements in an approval request" }));
    expect(onUse).toHaveBeenCalledWith("data_dev~nse-corporate-announcements");
    expect((screen.getByRole("button", { name: "Use Moneycontrol News in an approval request" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Use BSE Filings in an approval request" })).toBeNull();
    expect(screen.getByTestId("actor-approval").textContent).toMatch(/pending/i);
  });
  it("details load on request: one GET by Actor id; input schema and default limits shown", async () => {
    const seen = serve();
    wrap(<ActorDiscovery connectionId={CID} onUse={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Search the Apify Store"), { target: { value: "news" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByRole("table", { name: "Actors found" });
    fireEvent.click(screen.getByRole("button", { name: "Details of NSE Corporate Announcements" }));
    const d = await screen.findByTestId("actor-detail");
    expect(within(d).getByRole("table", { name: "Input of NSE Corporate Announcements" }).textContent).toContain("symbols");
    expect(d.textContent).toContain("timeout 300 s");
    expect(seen.map((s) => s.method)).toEqual(["GET", "GET"]);
    expect(seen[1]!.url).toBe(`/api/session/news/connections/${CID}/actor-store/detail?actor=NseAnnc0123456789A`);
  });
  it("an out-of-pattern search is refused in the form and never sent", () => {
    const seen = serve();
    wrap(<ActorDiscovery connectionId={CID} onUse={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Search the Apify Store"), { target: { value: "<script>" } });
    expect((screen.getByRole("button", { name: "Search" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Use 2 to 100 letters/)).toBeTruthy();
    expect(seen).toEqual([]);
  });
  it("a tiered price says it shows the free-plan price; a missing price is not invented", () => {
    expect(actorPrice({ pricing: { model: "PAY_PER_EVENT", events: [{ key: "r", title: "Result", priceUsd: 0.003, tiered: true, primary: true, oneTime: false }], platformUsagePaidByUser: null } })).toMatch(/tiered; the free-plan price/);
    expect(actorPrice({ pricing: { model: "PAY_PER_EVENT", events: [{ key: "r", title: null, priceUsd: null, tiered: false, primary: true, oneTime: false }], platformUsagePaidByUser: null } })).toMatch(/price not reported per r/);
  });
});
