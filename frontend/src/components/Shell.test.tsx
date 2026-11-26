// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PublicUser } from "@twins/api-contracts";
import { violations } from "@/test/axe";
import { ADMIN, USER } from "@/test/helpers";

let path = "/";
vi.mock("next/navigation", () => ({ usePathname: () => path, useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
const accounts = { data: { accounts: [{ id: "a1", name: "paper account", tradingMode: "paper", baseCurrency: "INR", isActive: true }] }, isLoading: false, error: null, refetch: vi.fn() };
let me: PublicUser = USER;
vi.mock("@/api/hooks", () => ({ useSession: () => me, useAccounts: () => accounts, signOut: vi.fn() }));
import { Shell } from "./Shell";

afterEach(cleanup);
beforeAll(() => { HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.setAttribute("open", ""); }; HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) { this.removeAttribute("open"); }; });
const view = (u: PublicUser, p = "/") => { me = u; path = p; return render(<QueryClientProvider client={new QueryClient()}><Shell initialUser={u}><h1>Page</h1></Shell></QueryClientProvider>); };
const railLinks = () => within(screen.getByRole("complementary", { name: "Primary" })).getAllByRole("link").map((a) => a.textContent?.trim());

describe("application shell: role-specific navigation", () => {
  it("TRADER: Home and the six trader screens only (D25; Phase 2 + Learn), account selector, Trader chip", () => {
    view(USER); const links = railLinks();
    expect(links).toEqual(["Home", "Signals", "Trading", "Portfolio", "Performance", "Learn", "Settings"]); // Phase 2: + Learn (trading education)
    for (const t of ["Integration Hub", "Market Intelligence", "Quant Lab", "Opportunities", "Research", "Platform overview", "Users & Access", "Trader Management"]) expect(links, t).not.toContain(t);
    const rail = screen.getByRole("complementary", { name: "Primary" }); expect(within(rail).getByText("Trade")).toBeTruthy(); expect(within(rail).queryByRole("button", { name: /Research workspace/ })).toBeNull();
    expect(screen.getByTestId("role-chip").textContent).toBe("Trader"); expect(screen.getByTestId("account-single").textContent).toContain("paper account"); expect(document.documentElement.dataset["role"]).toBe("trader");
  });
  it("ADMIN: the platform in groups, no private trading screen, no account selector, Administrator chip and the console label", () => {
    view(ADMIN, "/admin/system"); const links = railLinks(), rail = screen.getByRole("complementary", { name: "Primary" });
    for (const g of ["Intelligence", "Quant & learning", "Traders", "Integrations", "Monitoring"]) expect(within(rail).getByText(g, { exact: true }), g).toBeTruthy();
    expect(links).toEqual(expect.arrayContaining(["Platform overview", "Signal Intelligence", "Quant Lab", "Trader Management", "Distribution", "Integration Hub", "Operations Centre"]));
    for (const p of ["Approval Center", "Trading", "Portfolio", "Capital & Risk", "Learning Insights", "Decision History", "Performance", "Home", "Settings", "Signals"]) expect(links, p).not.toContain(p);
    expect(screen.queryByTestId("account-single")).toBeNull(); expect(screen.queryByRole("combobox")).toBeNull(); expect(screen.getByTestId("role-chip").textContent).toBe("Administrator"); expect(screen.getByText("Administration console")).toBeTruthy(); expect(document.documentElement.dataset["role"]).toBe("admin");
  });
  it("mobile bottom navigation differs by role", () => {
    view(USER); expect(within(screen.getByRole("navigation", { name: "Workspaces" })).getAllByRole("link").map((a) => a.textContent)).toEqual(["Home", "Signals", "Trading", "Portfolio", "Results"]); cleanup();
    view(ADMIN, "/admin/system"); expect(within(screen.getByRole("navigation", { name: "Workspaces" })).getAllByRole("link").map((a) => a.textContent)).toEqual(["Platform", "Intelligence", "Quant", "Traders"]);
  });
  it("the current page is marked, breadcrumbs name workspace and screen", () => {
    view(USER, "/paper"); expect(screen.getAllByRole("link", { name: /^Trading$/ }).some((a) => a.getAttribute("aria-current") === "page")).toBe(true);
    const crumbs = within(screen.getByRole("navigation", { name: "Breadcrumb" })).getAllByRole("listitem").map((l) => l.textContent); expect(crumbs).toEqual(["Trade", "Trading"]);
  });
  it("states the safety posture on every page and offers a skip link, a main landmark and notifications as UNAVAILABLE", () => {
    view(USER); expect(document.querySelector(".safety")?.textContent ?? "").toMatch(/Paper trading only · live trading disabled · no broker connected · FIXTURE marks synthetic data/); expect(screen.getByText("Skip to content").getAttribute("href")).toBe("#main"); expect(screen.getByRole("main")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Notifications" })).toBeTruthy();
    expect(screen.getByTestId("market-status").textContent).toMatch(/Market (open|closed).*by the clock/); // the session is by the clock: exchange holidays are never claimed
  });
  for (const [name, u, p] of [["TRADER", USER, "/"], ["ADMIN", ADMIN, "/admin/system"]] as const) it(`${name} shell has no structural accessibility violations (axe)`, async () => { const { container } = view(u, p); expect(await violations(container)).toEqual([]); });
});
