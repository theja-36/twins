// @vitest-environment jsdom
/**
 * Terminal · System & Audit area. A fetch double answers the same-origin routes the existing hooks and the shared client call (nothing reaches a server). Checks: tab from path and
 * role-filtered tabs (Settings is not offered to an ADMIN: its permission is private to a trader), audit empty/error/verification states and the limit read, and the account writes
 * with their classic bodies (change password, sign out everywhere else, sign out).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ADMIN, USER } from "@/test/helpers";

const replace = vi.fn(), refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, refresh, push: vi.fn() }), usePathname: () => "/admin/audit" }));
import { PATHS, SystemArea } from "./SystemArea";

const AT = "2026-12-01T10:00:00.000Z";
const EVENTS = [
  { id: "e1", at: AT, eventType: "trader.access_code_rotated", entityType: "user", entityId: "11111111-aaaa", actorType: "ADMIN", actorId: "22222222-bbbb", chainIndex: 41, hashPrefix: "ab12cd" },
  { id: "e2", at: AT, eventType: "auth.trader_login", entityType: "session", entityId: null, actorType: "TRADER", actorId: null, chainIndex: null, hashPrefix: null },
];
type Answer = [number, unknown];
const posts: Array<{ path: string; body: unknown }> = [], gets: string[] = [];
function serve(over: Record<string, Answer> = {}) {
  const json = (s: number, b: unknown) => new Response(s === 204 ? null : JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
  const f = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, "http://x"), p = url.pathname, method = init?.method ?? "GET";
    if (method === "POST") {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined; posts.push({ path: p, body });
      const o = over[`POST ${p}`]; if (o) return json(o[0], o[1]);
      if (p === "/api/auth/change-password") return json(204, null);
      if (p === "/api/auth/sessions/revoke-others") return json(200, { revoked: 2 });
      if (p === "/api/auth/logout") return json(200, null);
      return json(404, { error: "NOT_FOUND", message: "x" });
    }
    gets.push(`${p}${url.search}`);
    const o = over[p]; if (o) return json(o[0], o[1]);
    if (p === "/api/session/admin/audit") return json(200, { limit: Number(url.searchParams.get("limit")), events: EVENTS, verification: { state: "FAIL", checkedAt: AT, lastPassAt: AT, firstFailure: "row 12", chains: [{ chain: "audit", rows: 41, head: 41 }] } });
    if (p === "/api/auth/me") return json(200, { profile: { traderId: null, adminId: "ADM-AAAA-BBBB", emailVerified: true, superAdmin: false, signIn: "EMAIL" } });
    return json(404, { error: "NOT_FOUND", message: "x" });
  });
  vi.stubGlobal("fetch", f); return f;
}
const mount = (path: string, user: typeof ADMIN | typeof USER = ADMIN) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><div className="tw-ds"><SystemArea user={user} path={path} /></div></QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); posts.length = 0; gets.length = 0; replace.mockReset(); refresh.mockReset(); });

describe("System & Audit: tabs", () => {
  it("serves its paths; the tab comes from the path; a tab change replaces the URL", async () => {
    expect(PATHS).toEqual(["/admin/audit", "/settings", "/account"]);
    serve(); mount("/account");
    expect(screen.getByRole("tab", { name: "Account" }).getAttribute("aria-selected")).toBe("true");
    expect(await screen.findByTestId("account-admin-id")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Audit trail" })); expect(replace).toHaveBeenCalledWith("/admin/audit");
    expect(await screen.findByRole("table", { name: "Audit events" })).toBeTruthy();
  });
  it("an ADMIN is not offered Settings (capital:read is a trader's private permission); /settings explains instead of rendering it", () => {
    serve(); mount("/settings");
    expect(screen.queryByRole("tab", { name: "Settings" })).toBeNull(); expect(screen.getByText("Not available to your role")).toBeTruthy();
  });
  it("a TRADER is not offered the audit trail, and their account shows the Access Code note, never a password form", async () => {
    serve({ "/api/auth/me": [200, { profile: { traderId: "TRD-ABCD-EFGH", traderAdminId: "ADM-ABCD-EFGH", emailVerified: true, superAdmin: false, signIn: "ACCESS_CODE", adminId: null } }] }); mount("/account", USER);
    expect(screen.queryByRole("tab", { name: "Audit trail" })).toBeNull();
    expect(screen.getByTestId("access-code-note")).toBeTruthy(); expect(screen.queryByRole("form", { name: "Change password" })).toBeNull();
    expect((await screen.findByTestId("account-trader-id")).textContent).toBe("TRD-ABCD-EFGH");
  });
});

describe("System & Audit: audit trail", () => {
  it("shows the rows, the verifier's FAIL without claiming a pass, and re-reads with the chosen limit", async () => {
    serve(); mount("/admin/audit");
    const table = await screen.findByRole("table", { name: "Audit events" }); expect(within(table).getByText("trader.access_code_rotated")).toBeTruthy();
    const v = screen.getByTestId("audit-verification"); expect(v.getAttribute("data-state")).toBe("FAIL"); expect(v.textContent).toContain("FOUND AN INTEGRITY PROBLEM"); expect(v.textContent).toContain("row 12");
    expect(gets).toContain("/api/session/admin/audit?limit=50");
    fireEvent.change(screen.getByLabelText("Rows to show"), { target: { value: "100" } });
    await waitFor(() => expect(gets).toContain("/api/session/admin/audit?limit=100")); await screen.findByRole("table", { name: "Audit events" });
    fireEvent.change(screen.getByLabelText("Event family"), { target: { value: "auth" } });
    expect(within(screen.getByRole("table", { name: "Audit events" })).queryByText("trader.access_code_rotated")).toBeNull();
    fireEvent.change(screen.getByLabelText("Search loaded events"), { target: { value: "nothing-like-this" } }); expect(screen.getByText("No loaded event matches.")).toBeTruthy();
  });
  it("EMPTY and ERROR", async () => {
    serve({ "/api/session/admin/audit": [200, { limit: 50, events: [], verification: null }] }); mount("/admin/audit");
    expect(await screen.findByText("The audit log has no rows.")).toBeTruthy(); cleanup();
    serve({ "/api/session/admin/audit": [503, { error: "DEPENDENCY_UNAVAILABLE", message: "audit read failed" }] }); mount("/admin/audit");
    expect(await screen.findByText("audit read failed")).toBeTruthy(); expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy(); cleanup();
    serve({ "/api/session/admin/audit": [403, { error: "FORBIDDEN", message: "x" }] }); mount("/admin/audit");
    expect(await screen.findByText("Not available to your role")).toBeTruthy();
  });
});

describe("System & Audit: account writes", () => {
  it("change password posts exactly { currentPassword, newPassword }; a wrong current password changes nothing", async () => {
    serve({ "POST /api/auth/change-password": [400, { error: "WRONG_CURRENT_PASSWORD", message: "x" }] }); mount("/account");
    const f = await screen.findByRole("form", { name: "Change password" }), go = within(f).getByRole("button", { name: "Change password" }) as HTMLButtonElement;
    fireEvent.change(within(f).getByLabelText("Current password"), { target: { value: "old password 123" } });
    fireEvent.change(within(f).getByLabelText("New password (at least 12 characters)"), { target: { value: "a brand new long password 9" } });
    fireEvent.change(within(f).getByLabelText("Confirm new password"), { target: { value: "a brand new long password 9x" } });
    expect(within(f).getByText("The two new passwords do not match.")).toBeTruthy(); expect(go.disabled).toBe(true);
    fireEvent.change(within(f).getByLabelText("Confirm new password"), { target: { value: "a brand new long password 9" } }); fireEvent.click(go);
    expect((await within(f).findByTestId("pw-result")).textContent).toBe("The current password is not correct. Nothing was changed.");
    expect(posts.find((p) => p.path === "/api/auth/change-password")!.body).toEqual({ currentPassword: "old password 123", newPassword: "a brand new long password 9" });
    cleanup(); posts.length = 0;
    serve(); mount("/account");
    const g = await screen.findByRole("form", { name: "Change password" });
    fireEvent.change(within(g).getByLabelText("Current password"), { target: { value: "old password 123" } });
    fireEvent.change(within(g).getByLabelText("New password (at least 12 characters)"), { target: { value: "a brand new long password 9" } });
    fireEvent.change(within(g).getByLabelText("Confirm new password"), { target: { value: "a brand new long password 9" } });
    fireEvent.click(within(g).getByRole("button", { name: "Change password" }));
    expect((await within(g).findByTestId("pw-result")).textContent).toContain("Password changed. Every other device was signed out");
    expect(Object.keys(posts[0]!.body as object).sort()).toEqual(["currentPassword", "newPassword"]);
    expect((within(g).getByLabelText("Current password") as HTMLInputElement).value).toBe("");
  });
  it("sign out everywhere else posts {}; sign out posts to logout and goes to /login", async () => {
    serve(); mount("/account");
    fireEvent.click(await screen.findByRole("button", { name: "Sign out everywhere else" }));
    expect((await screen.findByTestId("signed-out-others")).textContent).toBe("2 other sessions ended.");
    expect(posts.find((p) => p.path === "/api/auth/sessions/revoke-others")!.body).toEqual({});
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login")); expect(posts.some((p) => p.path === "/api/auth/logout")).toBe(true); expect(refresh).toHaveBeenCalled();
  });
  it("the profile read failing says what is missing and offers a retry", async () => {
    serve({ "/api/auth/me": [500, { error: "INTERNAL", message: "x" }] }); mount("/account");
    expect((await screen.findByTestId("account-profile-error")).textContent).toContain("could not be loaded"); expect(screen.queryByTestId("account-admin-id")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
