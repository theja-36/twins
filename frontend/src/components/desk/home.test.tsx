// @vitest-environment jsdom
/** Trader-first Home and Settings. The fetch double answers each route with a strict-schema-shaped body; SYNTHETIC values. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OverviewScreen, marketByClock } from "./OverviewScreen";
import { SettingsScreen } from "@/components/settings/SettingsScreen";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: () => undefined, replace: () => undefined }), usePathname: () => "/" }));
const USER = { id: "00000000-0000-4000-8000-000000000001", email: "t@example.test", role: "TRADER" as const, displayName: "Test Trader", isActive: true };
const ACC = "00000000-0000-4000-8000-000000000900";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function serve(routes: Record<string, unknown>) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const path = url.replace("/api/session", "").split("?")[0] as string, body = routes[path];
    return new Response(JSON.stringify(body ?? {}), { status: body === undefined ? 404 : 200, headers: { "content-type": "application/json" } });
  }));
}
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

describe("market status by the clock (holidays not checked, and the screen says so)", () => {
  it.each([["2031-01-06T03:40:00Z", false, "Opens 09:15 IST"], ["2031-01-06T05:00:00Z", true, "Open until 15:30 IST"], ["2031-01-06T10:05:00Z", false, "Closed for the day"], ["2031-01-04T05:00:00Z", false, "Closed (weekend)"]])("%s", (t, open, text) => {
    expect(marketByClock(new Date(t))).toEqual({ open, text });
  });
});

describe("Home", () => {
  it("a trader with no paper account is shown the one first step", async () => {
    serve({ "/accounts": { accounts: [] }, "/approvals": { pending: [], history: [] }, "/decisions": { decisions: [], nextCursor: null }, "/execution/positions": { positions: [], nextCursor: null }, "/signals": { signals: [], note: "n" } });
    wrap(<OverviewScreen user={USER} />);
    expect(await screen.findByTestId("home-next")).toBeTruthy(); expect(screen.getByRole("link", { name: /open a paper account/ }).getAttribute("href")).toBe("/settings");
    expect(screen.getByRole("heading", { name: "Personal overview", level: 1 })).toBeTruthy(); // v5: the trader's Home is the personal overview (the market session moved to the top bar)
    const figs = screen.getByRole("group", { name: "Today" }); for (const l of ["Available capital", "Realised P&L", "Open positions", "Pending approvals", "Signals today"]) expect(within(figs).getByText(l)).toBeTruthy();
    expect(within(figs).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/settings", "/performance", "/portfolio", "/approvals", "/signals"]);
  });
});

describe("Settings", () => {
  it("one card each for the account, capital, risk limits and connections, with the next action when something is missing", async () => {
    serve({ "/accounts": { accounts: [{ id: ACC, name: "Paper account", tradingMode: "paper", baseCurrency: "INR", isActive: true }] }, "/capital/profile": { accountId: ACC, isolation: "PER_USER_ACCOUNT", effective: null, versions: [] },
      "/risk/policy": { accountId: ACC, policy: null, ceilings: { maxRiskPct: 1, maxRiskAmount: null, maxExposurePct: 100, maxGroupRiskPct: 3 } }, "/integrations/instances": { instances: [] } });
    wrap(<SettingsScreen user={USER} />);
    await waitFor(() => expect(within(screen.getByTestId("set-capital")).getByRole("link", { name: "Set your paper capital" })).toBeTruthy());
    expect(within(screen.getByTestId("set-account")).getByText("t@example.test")).toBeTruthy();
    await waitFor(() => expect(within(screen.getByTestId("set-risk")).getByRole("link", { name: "Set your limits" })).toBeTruthy());
    await waitFor(() => expect(within(screen.getByTestId("set-connections")).getByRole("link", { name: "Connect your broker" })).toBeTruthy());
  });
});
