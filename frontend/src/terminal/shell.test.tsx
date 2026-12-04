// @vitest-environment jsdom
/**
 * Terminal frame (FE-04, FE-19): the top-bar inbox entry is a working link with a count from the existing hooks (never a dead control, never a made-up zero), and no area label names two
 * different screens across roles. Hooks are mocked (vi.mock), as in the area tests; every value is SYNTHETIC.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicUser } from "@twins/api-contracts";

const H = vi.hoisted(() => ({ inbox: { data: undefined as unknown, isError: false }, ops: { data: undefined as unknown, isError: false }, path: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => H.path, useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/api/inboxHooks", () => ({ useInbox: () => H.inbox }));
vi.mock("@/api/opsHooks", () => ({ useOpsOverview: () => H.ops }));
vi.mock("@/api/hooks", () => ({ useSession: (u: PublicUser) => u, signOut: vi.fn() }));
vi.mock("@/components/Providers", () => ({ UserCacheGuard: () => null }));

import { TerminalShell } from "./TerminalShell";
import { areasFor } from "./nav";

const TRADER: PublicUser = { id: "00000000-0000-4000-8000-0000000000aa", email: "t@example.test", displayName: "Test Trader", role: "TRADER", isActive: true };
const ADMIN: PublicUser = { ...TRADER, id: "00000000-0000-4000-8000-0000000000bb", email: "a@example.test", displayName: "Test Admin", role: "ADMIN" };
const item = (status: string) => ({ id: status, status });
const mount = (u: PublicUser) => render(<TerminalShell initialUser={u}><p>body</p></TerminalShell>);
afterEach(() => { cleanup(); H.inbox = { data: undefined, isError: false }; H.ops = { data: undefined, isError: false }; });

describe("terminal top bar: inbox entry (FE-04)", () => {
  it("TRADER: links to the approval inbox with the open count and how many are not yet seen", () => {
    H.inbox = { data: { items: [item("DELIVERED"), item("VIEWED"), item("ACKNOWLEDGED")] }, isError: false }; mount(TRADER);
    const a = screen.getByTestId("top-inbox");
    expect(a.tagName).toBe("A"); expect(a.getAttribute("href")).toBe("/signals#approval-inbox");
    expect(a.getAttribute("aria-label")).toBe("Approval inbox: 3 open, 1 not yet seen"); expect(a.textContent).toContain("3");
    expect(screen.queryByTestId("top-alerts")).toBeNull();
  });
  it("TRADER: a full page reads 50+, an empty inbox reads 0, a failed read shows no number and says so", () => {
    H.inbox = { data: { items: Array.from({ length: 50 }, () => item("VIEWED")) }, isError: false }; mount(TRADER);
    expect(screen.getByTestId("top-inbox").textContent).toContain("50+"); cleanup();
    H.inbox = { data: { items: [] }, isError: false }; mount(TRADER);
    expect(screen.getByTestId("top-inbox").getAttribute("aria-label")).toBe("Approval inbox: 0 open"); cleanup();
    H.inbox = { data: undefined, isError: true }; mount(TRADER);
    const a = screen.getByTestId("top-inbox"); expect(a.getAttribute("aria-label")).toMatch(/could not be read/); expect(a.textContent).toBe("Inbox");
  });
  it("ADMIN: links to the Command Centre with the open and critical operational-alert counts", () => {
    H.ops = { data: { tiles: { alerts: { state: "DEGRADED", open: 4, critical: 1 } } }, isError: false }; mount(ADMIN);
    const a = screen.getByTestId("top-alerts");
    expect(a.getAttribute("href")).toBe("/admin/operations"); expect(a.getAttribute("aria-label")).toBe("Operational alerts: 4 open, 1 critical"); expect(a.textContent).toContain("4");
    expect(screen.queryByTestId("top-inbox")).toBeNull();
  });
  it("ADMIN: an unread overview shows no number (never a zero)", () => {
    H.ops = { data: undefined, isError: true }; mount(ADMIN);
    expect(screen.getByTestId("top-alerts").textContent).toBe("Alerts"); expect(screen.getByTestId("top-alerts").getAttribute("aria-label")).toMatch(/could not be read/);
  });
});

describe("terminal navigation names (FE-19)", () => {
  it("no area label means a different screen for ADMIN and TRADER", () => {
    const byLabel = (r: "ADMIN" | "TRADER") => new Map(areasFor(r).flatMap((g) => g.areas).map((a) => [a.label, a.path]));
    const admin = byLabel("ADMIN"), trader = byLabel("TRADER");
    const clashes = [...admin].filter(([l, p]) => trader.has(l) && trader.get(l) !== p).map(([l]) => l);
    expect(clashes).toEqual([]);
    expect(trader.get("Signals")).toBe("/signals"); expect(admin.get("Opportunities")).toBe("/opportunities");
    expect(trader.get("Decisions")).toBe("/approvals"); expect(admin.get("Playbooks & policy")).toBe("/strategies");
  });
});
