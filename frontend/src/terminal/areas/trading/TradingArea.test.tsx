// @vitest-environment jsdom
/**
 * Terminal · Trading area. The fetch double plays the BFF: every GET answers the REAL engine output (e2e/fixtures/paper.sample.json) parsed by the STRICT relay schemas, as in production;
 * POSTs are recorded so each write's URL and body can be asserted against the classic tests (ManagePositionPanel.test.tsx, trade-management.spec.ts).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicUser } from "@twins/api-contracts";
import { RELAY_RESPONSE_SCHEMAS } from "@/bff/schemas";
import { PATHS, TradingArea } from "./TradingArea";

const replace = vi.fn(), push = vi.fn();
vi.mock("next/navigation", () => ({ usePathname: () => "/paper", useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace, push, refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const S = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/paper.sample.json"), "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ACC = "33333333-3333-4333-8333-333333333333", POS = S["positionOpenVariant"].id as string, ORD_PARTIAL = S["orderPartialVariant"].id as string;
const TRADER: PublicUser = { id: "22222222-2222-4222-8222-222222222222", email: "trader@example.test", displayName: "Synthetic trader", role: "TRADER", isActive: true };
const parse = (id: string, b: unknown) => RELAY_RESPONSE_SCHEMAS[id]!.parse(b);
interface Opts { positions?: unknown[]; orders?: unknown[]; fail?: string; post?: (url: string, body: Record<string, unknown>) => [number, unknown] }
function serve(o: Opts = {}) {
  const posts: Array<{ url: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: { method?: string; body?: string }) => {
    const u = new URL(input, "http://x"), p = u.pathname.replace("/api/session", ""), json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    if (init?.method === "POST") { const body = JSON.parse(init.body ?? "{}") as Record<string, unknown>; posts.push({ url: input, body }); const [s, b] = o.post ? o.post(input, body) : [200, {}]; return json(s, b); }
    if (o.fail && p === o.fail) return json(500, { error: "INTERNAL", message: "internal error", reasons: [] });
    if (p === "/accounts") return json(200, parse("accounts.list", { accounts: [{ id: ACC, name: "Paper account", tradingMode: "paper", baseCurrency: "INR", isActive: true }] }));
    if (p === "/execution/positions") return json(200, parse("positions.list", { positions: o.positions ?? [S["positionOpenVariant"], S["positionClosed"]], nextCursor: null }));
    if (p === "/execution/orders") return json(200, parse("orders.list", { orders: o.orders ?? [...S["orders"], S["orderPartialVariant"]], nextCursor: null }));
    if (p === "/portfolio") return json(200, parse("portfolio.get", S["portfolioReal"]));
    return json(404, { error: "NOT_FOUND", message: "x" });
  }));
  return posts;
}
const wrap = (path: string) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><TradingArea user={TRADER} path={path} /></QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); replace.mockReset(); push.mockReset(); });
const manage = async () => { fireEvent.click(await screen.findByRole("button", { name: "Manage TESTONLY position" })); return screen.getByTestId("manage-panel"); };

describe("Trading area: tabs", () => {
  it("serves /paper and /portfolio, opens the tab of the path and replaces the URL on change", async () => {
    expect(PATHS).toEqual(["/paper", "/portfolio"]);
    serve(); wrap("/portfolio");
    expect(screen.getByRole("tab", { name: "Portfolio" }).getAttribute("aria-selected")).toBe("true");
    expect(await screen.findByRole("group", { name: "Portfolio at a glance" })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Orders & fills" }));
    expect(replace).toHaveBeenCalledWith("/paper");
    expect(await screen.findByRole("table", { name: "Positions" })).toBeTruthy();
    expect(screen.getAllByText(/Paper trading only/).length).toBeGreaterThan(0);
  });
  it("an ADMIN gets no tab and no paper request", () => {
    serve(); render(<QueryClientProvider client={new QueryClient()}><TradingArea user={{ ...TRADER, role: "ADMIN" }} path="/paper" /></QueryClientProvider>);
    expect(screen.getByText("Not available to your role")).toBeTruthy(); expect(screen.queryByRole("tab")).toBeNull(); expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });
});

describe("Trading area: states", () => {
  it("empty: says there are no positions and no simulated orders", async () => {
    serve({ positions: [], orders: [] }); wrap("/paper");
    expect(await screen.findByText("No positions yet")).toBeTruthy(); expect(await screen.findByText("No simulated orders yet")).toBeTruthy();
  });
  it("error: names what failed and Try again re-requests", async () => {
    serve({ fail: "/execution/positions" }); wrap("/paper");
    expect(await screen.findByText("The positions could not be loaded")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
  it("portfolio: capital not provided (never zero), the realised result and the backend note", async () => {
    serve(); wrap("/portfolio");
    const figs = await screen.findByRole("group", { name: "Portfolio at a glance" });
    expect(figs.textContent).toMatch(/6,746\.40/); expect(figs.textContent).toMatch(/capital not set/);
    expect((await screen.findAllByText("not provided")).length).toBeGreaterThan(0);
    expect(screen.getByText(/no live portfolio source is connected/)).toBeTruthy();
  });
});

describe("Trading area: writes carry exactly the classic bodies", () => {
  it("exit all asks to confirm, then sends ONLY an idempotency key to the exit route", async () => {
    const posts = serve({ post: () => [200, { mode: "PAPER", simulated: true, positionId: POS, orderId: POS, status: "FILLED", quantity: "2250", filledQuantity: "2250", duplicate: false, positionStatus: "CLOSED", remainingQuantity: "0", price: { value: "101", source: "FIXTURE" } }] });
    wrap("/paper"); await manage();
    fireEvent.click(screen.getByRole("button", { name: "Exit all" })); expect(posts).toHaveLength(0);
    const dlg = screen.getByRole("dialog", { name: "Exit the whole position?" }); fireEvent.click(within(dlg).getByRole("button", { name: "Confirm exit" }));
    expect((await screen.findByTestId("manage-done")).textContent).toMatch(/Exit filled \(simulated\)\. Reference price 101\.00 \(FIXTURE\).*The position is closed/);
    expect(posts[0]!.url).toBe(`/api/session/execution/positions/${POS}/exit`); expect(Object.keys(posts[0]!.body)).toEqual(["idempotencyKey"]);
  });
  it("exit part needs a valid decimal, sends the quantity as a string, and a retry reuses the same key; a double click sends once", async () => {
    const posts = serve({ post: () => [422, { error: "VALIDATION", message: "x", reasons: ["quantity_not_whole_lots"] }] });
    wrap("/paper"); await manage();
    fireEvent.click(screen.getByRole("button", { name: "Exit part" })); const ok = screen.getByRole("button", { name: "Confirm exit" }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText("Quantity to exit"), { target: { value: "-3" } }); expect(ok.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Quantity to exit"), { target: { value: "15" } }); expect(ok.disabled).toBe(false); fireEvent.click(ok); fireEvent.click(ok);
    expect((await screen.findAllByRole("alert"))[0]!.textContent).toMatch(/whole number of lots/); expect(posts).toHaveLength(1);
    expect(posts[0]!.body["quantity"]).toBe("15"); expect(typeof posts[0]!.body["quantity"]).toBe("string");
    await waitFor(() => expect((screen.getByRole("button", { name: "Confirm exit" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Confirm exit" })); await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1]!.body["idempotencyKey"]).toBe(posts[0]!.body["idempotencyKey"]);
  });
  it("tighten stop sends { stopLoss } as a decimal string", async () => {
    const posts = serve({ post: () => [200, { mode: "PAPER", simulated: true, positionId: POS, stopLoss: "103", previousStopLoss: "102.95", changed: true }] });
    wrap("/paper"); await manage();
    fireEvent.click(screen.getByRole("button", { name: "Tighten stop" })); fireEvent.change(screen.getByLabelText("New stop-loss"), { target: { value: "103" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm new stop" }));
    expect((await screen.findByTestId("manage-done")).textContent).toMatch(/Stop moved from 102\.95 to 103\.00/);
    expect(posts).toEqual([{ url: `/api/session/execution/positions/${POS}/stop`, body: { stopLoss: "103" } }]);
  });
  it("cancel order: only an open entry offers it, a reason of 5+ characters is required, and the body is the trimmed reason", async () => {
    const posts = serve({ post: () => [200, { mode: "PAPER", simulated: true, orderId: ORD_PARTIAL, status: "CANCELLED", filledQuantity: "1000", changed: true, positionKept: true }] });
    wrap("/paper"); const ot = await screen.findByRole("table", { name: "Simulated orders" });
    expect(within(ot).getAllByRole("button", { name: /Cancel order: open .* entry/ })).toHaveLength(1);
    fireEvent.click(within(ot).getByRole("button", { name: "Cancel order: open TESTONLY entry" }));
    const ok = screen.getByRole("button", { name: "Confirm cancel" }) as HTMLButtonElement; expect(ok.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Reason (required)"), { target: { value: " no " } }); expect(ok.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Reason (required)"), { target: { value: "  no longer wanted " } }); fireEvent.click(ok);
    expect((await screen.findByTestId("cancel-done")).textContent).toMatch(/The part already filled stays as a position/);
    expect(posts).toEqual([{ url: `/api/session/execution/orders/${ORD_PARTIAL}/cancel`, body: { reason: "no longer wanted" } }]);
  });
  it("a closed position offers no exit", async () => {
    serve({ positions: [S["positionClosed"]] }); wrap("/paper");
    fireEvent.click(await screen.findByRole("button", { name: "Manage TE7A6ED5D position" }));
    expect(screen.queryByRole("button", { name: "Exit all" })).toBeNull(); expect(screen.getByText(/cannot be exited again/)).toBeTruthy();
  });
});
