// @vitest-environment jsdom
/** Design system v2 shell behaviour: the phone menu drawer, the collapsible rail, the navigation hierarchy and the theme control. Role separation itself is pinned in Shell.test.tsx. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PublicUser } from "@twins/api-contracts";
import { ADMIN, USER } from "@/test/helpers";

let path = "/";
vi.mock("next/navigation", () => ({ usePathname: () => path, useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
const accounts = { data: { accounts: [{ id: "a1", name: "paper account", tradingMode: "paper", baseCurrency: "INR", isActive: true }] }, isLoading: false, error: null, refetch: vi.fn() };
let me: PublicUser = USER;
vi.mock("@/api/hooks", () => ({ useSession: () => me, useAccounts: () => accounts, signOut: vi.fn() }));
import { Shell } from "./Shell";

afterEach(cleanup);
beforeAll(() => { HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.setAttribute("open", ""); }; HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) { this.removeAttribute("open"); this.dispatchEvent(new Event("close")); }; });
const view = (u: PublicUser, p = "/") => { me = u; path = p; return render(<QueryClientProvider client={new QueryClient()}><Shell initialUser={u}><h1>Page</h1></Shell></QueryClientProvider>); };
const rail = () => screen.getByRole("complementary", { name: "Primary" });
const names = (root: HTMLElement) => within(root).getAllByRole("link").map((a) => a.textContent?.trim());

describe("phone menu drawer", () => {
  it.each([["TRADER", USER, "/"], ["ADMIN", ADMIN, "/admin/system"]] as const)("%s: the menu is closed by default and, once opened, offers exactly the destinations of the rail", (_r, user, p) => {
    view(user, p);
    expect(screen.queryByRole("dialog", { name: "Menu" })?.hasAttribute("open") ?? false).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const menu = screen.getByRole("dialog", { name: "Menu" }); expect(menu.hasAttribute("open")).toBe(true);
    expect(names(menu)).toEqual(names(rail()));
    fireEvent.click(within(menu).getByRole("button", { name: "Close menu" })); expect(menu.hasAttribute("open")).toBe(false);
  });
  it("choosing a destination in the menu closes it", () => {
    view(USER); fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const menu = screen.getByRole("dialog", { name: "Menu" }); fireEvent.click(within(menu).getByRole("link", { name: "Trading" })); expect(menu.hasAttribute("open")).toBe(false);
  });
  it("an administrator's menu never contains a trader's private trading screen; a trader's never an intelligence tool (D25)", () => {
    view(ADMIN, "/admin/system"); fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const got = names(screen.getByRole("dialog", { name: "Menu" }));
    for (const t of ["Approval Center", "Trading", "Portfolio", "Capital & Risk", "Signals", "Settings"]) expect(got, t).not.toContain(t);
    expect(got).toEqual(expect.arrayContaining(["Users & Access", "Trader Management", "Quant Lab", "Integration Hub"])); cleanup();
    view(USER); fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const mine = names(screen.getByRole("dialog", { name: "Menu" })); for (const t of ["Quant Lab", "Integration Hub", "Signal Intelligence", "Opportunities", "Research"]) expect(mine, t).not.toContain(t);
  });
});

describe("rail", () => {
  it("collapses and expands on request, announces its state, and keeps every link reachable by name", () => {
    const { container } = view(USER); const app = container.querySelector(".app") as HTMLElement, before = names(rail());
    const btn = screen.getByRole("button", { name: "Collapse sidebar" }); expect(btn.getAttribute("aria-expanded")).toBe("true"); expect(app.dataset["rail"]).toBeUndefined();
    fireEvent.click(btn); expect(app.dataset["rail"]).toBe("collapsed");
    const again = screen.getByRole("button", { name: "Expand sidebar" }); expect(again.getAttribute("aria-expanded")).toBe("false"); expect(names(rail())).toEqual(before);
    fireEvent.click(again); expect(app.dataset["rail"]).toBe("expanded");
  });
  it("the Quant Lab's pages are listed as children of the Quant Lab, and exactly one destination is current", () => {
    view(ADMIN, "/quant/data"); const links = within(rail()).getAllByRole("link");
    const sub = links.filter((a) => a.classList.contains("sub")).map((a) => a.textContent?.trim());
    expect(sub).toEqual(["Historical Data Centre", "Strategy Validation", "Opportunity Validation", "Learning & Performance", "Degradation Alerts", "Options Data Coverage"]); // Signal Intelligence sits in its own group (Intelligence), so it is not indented
    expect(links.find((a) => a.textContent?.trim() === "Quant Lab")?.classList.contains("sub")).toBe(false);
    expect(links.filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent?.trim())).toEqual(["Historical Data Centre"]);
  });
  it("a detail page keeps its parent destination current", () => {
    view(ADMIN, "/strategies/00000000-0000-4000-8000-000000000500");
    expect(within(rail()).getAllByRole("link").filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent?.trim())).toEqual(["Playbooks"]);
  });
  it("shows who is signed in, with initials, and the role in words (v5: in the top bar's account menu button)", () => {
    view(USER); const chip = document.querySelector("header.top .userchip") as HTMLElement;
    expect(chip.textContent).toContain(USER.displayName ?? USER.email); expect(chip.textContent).toContain("Trader"); expect(chip.querySelector(".av")?.getAttribute("aria-hidden")).toBe("true");
    expect(chip.getAttribute("aria-expanded")).toBe("false"); fireEvent.click(chip); expect(chip.getAttribute("aria-expanded")).toBe("true");
    const pop = document.querySelector(".acct-pop") as HTMLElement; for (const n of ["Account", "Settings"]) expect(within(pop).getByRole("link", { name: n })).toBeTruthy(); expect(within(pop).getByRole("button", { name: "Sign out of this device" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" }); expect(chip.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("theme", () => {
  afterEach(() => { delete document.documentElement.dataset["theme"]; document.cookie = "twins_theme=; Max-Age=0; Path=/"; });
  it("is light by default; a dark preference stored by the old opt-in (removed 22 Nov 2026) changes nothing", () => {
    try { window.localStorage.setItem("twins-theme", "dark"); } catch { /* storage blocked */ }
    view(USER); const tog = screen.getByRole("button", { name: "Dark theme" });
    expect(tog.getAttribute("aria-pressed")).toBe("false"); expect(document.documentElement.dataset["theme"]).toBeUndefined();
  });
  it("the top-bar switch turns the dark theme on and off, and remembers the choice in this browser's twins_theme cookie", () => {
    view(USER); const tog = screen.getByRole("button", { name: "Dark theme" });
    expect(tog.closest("header.top")).not.toBeNull();
    fireEvent.click(tog); expect(document.documentElement.dataset["theme"]).toBe("dark"); expect(document.cookie).toContain("twins_theme=dark"); expect(tog.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(tog); expect(document.documentElement.dataset["theme"]).toBe("light"); expect(document.cookie).toContain("twins_theme=light"); expect(tog.getAttribute("aria-pressed")).toBe("false");
  });
});
