// @vitest-environment jsdom
/**
 * Step 45 (stop entries, migration 0103): how a resting stop entry reads in the Paper Trading orders table. The rows pass through the STRICT relay schema first (as in production), so what is asserted is
 * what a trader can actually be shown: the order type, its trigger, what happens after the trigger (a limit, or a market fill), that nothing is filled yet, and that it can be cancelled.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RELAY_RESPONSE_SCHEMAS } from "@/bff/schemas";
import { PaperTradingScreen } from "./PaperTradingScreen";

vi.mock("next/navigation", () => ({ usePathname: () => "/paper", useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
const S = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/paper.sample.json"), "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ACC = "33333333-3333-4333-8333-333333333333";
const ord = (n: number, o: Record<string, unknown>) => ({ ...JSON.parse(JSON.stringify(S["orders"][0])), id: `00000000-0000-4000-8000-${String(7000 + n).padStart(12, "0")}`, accountId: ACC, instrument: `STOPCO${n}`, ...o });
const RESTING = { status: "ACCEPTED", filledQuantity: "0", avgFillPrice: null, stateReason: "acknowledged by the paper broker (simulated)" };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function serve(orders: unknown[]) {
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const p = new URL(input, "http://x").pathname.replace("/api/session", ""), json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
    if (p === "/accounts") return json(RELAY_RESPONSE_SCHEMAS["accounts.list"]!.parse({ accounts: [{ id: ACC, name: "Paper account", tradingMode: "paper", baseCurrency: "INR", isActive: true }] }));
    if (p === "/execution/positions") return json(RELAY_RESPONSE_SCHEMAS["positions.list"]!.parse({ positions: [], nextCursor: null }));
    if (p === "/execution/orders") return json(RELAY_RESPONSE_SCHEMAS["orders.list"]!.parse({ orders, nextCursor: null }));
    return new Response(JSON.stringify({ error: "NOT_FOUND", message: "x" }), { status: 404 });
  }));
}
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PaperTradingScreen /></QueryClientProvider>);
const rowOf = async (instrument: string): Promise<HTMLElement> => { const t = await screen.findByRole("table", { name: "Simulated orders" }); return within(t).getByText(instrument).closest("tr") as HTMLElement; };

describe("Paper Trading: a resting stop entry (step 45)", () => {
  it("shows the type, the trigger and what follows it; says nothing is filled; and offers the cancel", async () => {
    serve([
      ord(1, { ...RESTING, orderType: "STOP", stopPrice: "101.50000000", limitPrice: null }),
      ord(2, { ...RESTING, orderType: "STOP_LIMIT", stopPrice: "101.5", limitPrice: "102.25" }),
      ord(3, { ...RESTING, orderType: "LIMIT", stopPrice: null, limitPrice: "99.5" }),
      ord(4, { orderType: "MARKET", stopPrice: null }), // the real, filled market order
      ord(5, { orderType: "MARKET" }), // a row from a service before step 45: no stopPrice key at all
    ]);
    wrap();
    const stop = await rowOf("STOPCO1");
    expect(within(stop).getByText("STOP")).toBeTruthy(); expect(stop.textContent).toMatch(/trigger\s*101\.50/); expect(stop.textContent).toMatch(/then market/); expect(stop.textContent).not.toMatch(/none \(market\)/);
    expect(stop.textContent).toMatch(/no fill yet/); expect(within(stop).getByRole("button", { name: "Cancel order: open STOPCO1 entry" })).toBeTruthy();
    const sl = await rowOf("STOPCO2");
    expect(within(sl).getByText("STOP LIMIT")).toBeTruthy(); expect(sl.textContent).toMatch(/trigger\s*101\.50/); expect(sl.textContent).toMatch(/limit\s*102\.25/); expect(sl.textContent).not.toMatch(/then market/);
    const lim = await rowOf("STOPCO3");
    expect(lim.textContent).toMatch(/limit\s*99\.50/); expect(lim.textContent).not.toMatch(/trigger/);
    for (const name of ["STOPCO4", "STOPCO5"]) { const mkt = await rowOf(name); expect(mkt.textContent).toMatch(/none \(market\)/); expect(mkt.textContent).not.toMatch(/trigger/); expect(within(mkt).queryByRole("button", { name: /Cancel order/ })).toBeNull(); }
  });
});
