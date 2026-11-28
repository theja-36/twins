// @vitest-environment jsdom
/**
 * R2-E / R2-D03 Paper Trading paging: the screen shows the latest rows first and reaches older ones only when the reader asks, by following the API's own `nextCursor`. Every response passes through the STRICT
 * relay schema (rows are the REAL engine output in e2e/fixtures/paper.sample.json; ids varied test-only). The first request is unchanged (no cursor); nothing sends an offset, a page number or an account filter.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RELAY_RESPONSE_SCHEMAS } from "@/bff/schemas";
import { PaperTradingScreen } from "./PaperTradingScreen";

vi.mock("next/navigation", () => ({ usePathname: () => "/paper", useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
const S = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/paper.sample.json"), "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const clone = <X,>(x: X): X => JSON.parse(JSON.stringify(x)) as X;
const ACC = "33333333-3333-4333-8333-333333333333";
const ord = (n: number) => ({ ...clone(S["orders"][0]), id: `00000000-0000-4000-8000-${String(5000 + n).padStart(12, "0")}`, accountId: ACC });
const C1 = "o1.1795457831123456.00000000-0000-4000-8000-000000005001", C2 = "o1.1795457831000000.00000000-0000-4000-8000-000000005002";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function serve(pages: Record<string, { orders: unknown[]; nextCursor?: string | null }>) {
  const urls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    urls.push(input); const u = new URL(input, "http://x"), p = u.pathname.replace("/api/session", ""), json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
    if (p === "/accounts") return json(RELAY_RESPONSE_SCHEMAS["accounts.list"]!.parse({ accounts: [{ id: ACC, name: "Paper account", tradingMode: "paper", baseCurrency: "INR", isActive: true }] }));
    if (p === "/execution/positions") return json(RELAY_RESPONSE_SCHEMAS["positions.list"]!.parse({ positions: [], nextCursor: null }));
    if (p === "/execution/orders") return json(RELAY_RESPONSE_SCHEMAS["orders.list"]!.parse(pages[u.searchParams.get("cursor") ?? ""]));
    return new Response(JSON.stringify({ error: "NOT_FOUND", message: "x" }), { status: 404 });
  }));
  return urls;
}
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PaperTradingScreen /></QueryClientProvider>);

describe("Paper Trading: older rows by cursor (R2-E)", () => {
  it("first page has no cursor; 'Show older' follows nextCursor exactly, appends in order, and says when everything is loaded", async () => {
    const urls = serve({ "": { orders: [ord(1)], nextCursor: C1 }, [C1]: { orders: [ord(2)], nextCursor: C2 }, [C2]: { orders: [ord(3)], nextCursor: null } });
    wrap();
    const t = await screen.findByRole("table", { name: "Simulated orders" });
    expect(within(t).getAllByRole("row")).toHaveLength(2);
    expect(urls.filter((u) => u.includes("/execution/orders"))).toEqual(["/api/session/execution/orders?limit=200"]);
    fireEvent.click(screen.getByRole("button", { name: "Show older simulated orders" }));
    await waitFor(() => expect(within(screen.getByRole("table", { name: "Simulated orders" })).getAllByRole("row")).toHaveLength(3));
    fireEvent.click(screen.getByRole("button", { name: "Show older simulated orders" }));
    await waitFor(() => expect(within(screen.getByRole("table", { name: "Simulated orders" })).getAllByRole("row")).toHaveLength(4));
    expect(urls.filter((u) => u.includes("/execution/orders"))).toEqual(["/api/session/execution/orders?limit=200", `/api/session/execution/orders?limit=200&cursor=${C1}`, `/api/session/execution/orders?limit=200&cursor=${C2}`]);
    expect(screen.queryByRole("button", { name: "Show older simulated orders" })).toBeNull();
    expect(screen.getByText(/All simulated orders are loaded/)).toBeTruthy();
    expect(urls.join()).not.toMatch(/offset|page=|accountId=/);
  });
  it("a backend older than R2 (no nextCursor field) keeps the old honest warning on a full page, and offers no button", async () => {
    serve({ "": { orders: Array.from({ length: 200 }, (_, i) => ord(100 + i)) } });
    wrap();
    expect(await screen.findByText(/The limit of 200 was reached, so older simulated orders exist that are not shown/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Show older/ })).toBeNull();
  }, 15_000); // renders a FULL page of 200 rows: 0.8-3.2 s on this machine, 5.6 s with the CPU starved by a parallel regression (27 Nov 2026). A stated budget for the work; the assertions are unchanged
  it("the scope statement says latest first and no total, and never claims a complete account history", async () => {
    serve({ "": { orders: [ord(1)], nextCursor: null } });
    wrap(); await screen.findByRole("table", { name: "Simulated orders" });
    expect(screen.getAllByText(/Showing the latest .* first, up to 200 at a time; there is no total/).length).toBe(2);
    expect(screen.getAllByText(/cannot filter by account/).length).toBe(2);
  });
});
