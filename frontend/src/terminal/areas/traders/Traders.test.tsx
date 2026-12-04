// @vitest-environment jsdom
/**
 * Terminal · Traders area. A fetch double answers the same-origin BFF routes the existing hooks call (nothing reaches a server). Checks: the tab comes from the path and a tab change
 * replaces the URL; empty, error and permission states; and every write sends exactly the classic body (the BFF strict schemas are parsed here too). A one-time Access Code is shown
 * once and forgotten on Done.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TRADER_WRITE_BODIES } from "@/bff/schemas.traders";
import { ADMIN } from "@/test/helpers";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/admin/traders" }));
import { PATHS, TradersArea } from "./TradersArea";

const T1 = "11111111-1111-4111-8111-111111111111", T2 = "22222222-2222-4222-8222-222222222222", T3 = "33333333-3333-4333-8333-333333333333", R1 = "44444444-4444-4444-8444-444444444444";
const CODE = "ABCD-EFGH-JKMN-PQRS-TVWX-YZ23", AT = "2026-12-01T10:00:00.000Z";
const trader = (id: string, name: string, o: Record<string, unknown> = {}) => ({ id, email: `${name.split(" ")[0]!.toLowerCase()}@example.test`, displayName: name, isActive: true, createdAt: AT, traderId: `TRD-${id.slice(0, 4)}-AAAA`.replace(/[a-f]/g, "B").toUpperCase(), adminId: "ADM-AAAA-BBBB", emailVerified: false, accessCodeIssuedAt: AT, policy: null, accessCodeState: "ACTIVE", accessCodeExpiresAt: null, lastSignInAt: null, updatedAt: AT, ...o });
const TRADERS = [trader(T1, "Alex Rao"), trader(T2, "Lena Legacy", { accessCodeState: "NONE", accessCodeIssuedAt: null }), trader(T3, "Mira Held", { isActive: false })];
const REQUESTS = { requests: [{ id: R1, kind: "TRADER", status: "PENDING_APPROVAL", email: "asha@example.test", displayName: "Asha Trader", createdAt: AT, decidedAt: null, decidedBy: null, reason: null, userId: null, approvedVia: null }], delivery: "LOCAL_OUTBOX" };
const DELIVERY = { channel: "LOCAL_OUTBOX", sent: true };

type Answer = [number, unknown];
const posts: Array<{ path: string; body: unknown }> = [];
function serve(over: Record<string, Answer> = {}) {
  const json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
  const f = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, "http://x"), p = url.pathname.replace("/api/session", ""), method = init?.method ?? "GET";
    if (method === "POST") {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined; posts.push({ path: p, body });
      const o = over[`POST ${p}`]; if (o) return json(o[0], o[1]);
      if (p.endsWith("/approve")) return json(200, { id: R1, status: "APPROVED", traderId: "TRD-ASHA-0001", accessCode: CODE, delivery: DELIVERY, note: "ok" });
      if (p.endsWith("/reject")) return json(200, { id: R1, status: "REJECTED", delivery: null, note: "ok" });
      if (p.endsWith("/access-code")) return json(200, { id: T1, traderId: "TRD-AAAA-AAAA", status: "ISSUED", accessCode: CODE, expiresAt: null, delivery: DELIVERY, note: "ok" });
      if (p.endsWith("/access-code/revoke")) return json(200, { id: T1, status: "REVOKED", sessionsRevoked: 1, note: "Access Code revoked; 1 session ended." });
      if (p.endsWith("/disable")) return json(200, { id: T1, isActive: false, codeRevoked: true, sessionsRevoked: 0, note: "Disabled." });
      if (p.endsWith("/active")) return json(200, { id: T1, isActive: false });
      if (p.endsWith("/profile")) return json(200, { id: T1, displayName: "Alex R.", changed: true });
      if (p.endsWith("/sessions/revoke")) return json(200, { id: T1, revoked: 2 });
      if (p.endsWith("/policy")) return json(200, { traderId: T1, version: 1, note: "ok" });
      if (p === "/admin/traders") return json(201, { id: "55555555-5555-4555-8555-555555555555", traderId: "TRD-RAVI-0001", adminId: "ADM-AAAA-BBBB", isActive: true, policyVersion: null, accessCode: CODE, expiresAt: null, delivery: DELIVERY, note: "Created." });
      if (p === "/admin/trader-groups") return json(201, { id: "66666666-6666-4666-8666-666666666666" });
      if (p === "/admin/administrators/invitations") return json(201, { invitation: { id: "7", email: "second@example.test", role: "ADMIN", expiresAt: AT }, delivery: null, note: "ok" });
      return json(404, { error: "NOT_FOUND", message: "x" });
    }
    const o = over[p]; if (o) return json(o[0], o[1]);
    if (url.pathname === "/api/auth/me") return json(200, { user: ADMIN, profile: { traderId: null, adminId: "ADM-AAAA-BBBB", emailVerified: true, superAdmin: true } });
    if (p === "/admin/traders") return json(200, { traders: TRADERS, total: TRADERS.length });
    if (p === "/admin/account-requests") return json(200, REQUESTS);
    if (p === "/admin/trader-groups") return json(200, { groups: [] });
    if (p === "/admin/administrators") return json(200, { administrators: [], invitations: [], delivery: "LOCAL_OUTBOX" });
    if (p === "/admin/trader-activity") return json(200, { events: [] });
    if (/^\/admin\/traders\/[^/]+\/activity$/.test(p)) return json(200, { traderId: T1, events: [{ at: AT, type: "auth.trader_login", actor: "TRADER", facts: {} }] });
    if (p === "/admin/distribution/reassignments") return json(200, { reassignments: [] });
    if (p === "/admin/users") return json(200, { users: [{ id: T1, email: "alex@example.test", displayName: "Alex Rao", role: "TRADER", isActive: true, createdAt: AT }, { id: "a", email: "admin@example.test", displayName: null, role: "ADMIN", isActive: true, createdAt: AT }], total: 2, truncated: false });
    return json(404, { error: "NOT_FOUND", message: "x" });
  });
  vi.stubGlobal("fetch", f); return f;
}
const mount = (path = "/admin/traders") => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><div className="tw-ds"><TradersArea user={ADMIN} path={path} /></div></QueryClientProvider>);
const lastPost = (suffix: string) => [...posts].reverse().find((x) => x.path.endsWith(suffix));
/** The body must be what the BFF strict schema accepts, exactly as the classic screen sent it. */
const strict = (k: keyof typeof TRADER_WRITE_BODIES, body: unknown) => expect(() => TRADER_WRITE_BODIES[k].parse(body)).not.toThrow();
afterEach(() => { cleanup(); vi.unstubAllGlobals(); posts.length = 0; replace.mockReset(); });

const openTrader = async (name: string) => { fireEvent.click(await screen.findByRole("button", { name: `Manage ${name}` })); return screen.findByTestId("trader-profile"); };

describe("Traders area: tabs and states", () => {
  it("serves its two paths and opens the tab named by the path; a tab change replaces the URL", async () => {
    expect(PATHS).toEqual(["/admin/traders", "/admin/users"]);
    serve(); mount("/admin/users");
    expect(screen.getByRole("tab", { name: /Users & access/ }).getAttribute("aria-selected")).toBe("true");
    expect(await screen.findByRole("table", { name: "Platform users" })).toBeTruthy(); expect(screen.getByText("alex@example.test")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Traders" })); expect(replace).toHaveBeenCalledWith("/admin/traders");
    expect(await screen.findByRole("table", { name: "Active traders" })).toBeTruthy();
  });
  it("EMPTY: no trader and no request say so", async () => {
    serve({ "/admin/traders": [200, { traders: [], total: 0 }], "/admin/account-requests": [200, { requests: [], delivery: "SMTP" }] }); mount();
    expect(await screen.findByText("No active trader yet.")).toBeTruthy(); expect(await screen.findByText("No request is waiting.")).toBeTruthy();
  });
  it("ERROR and PERMISSION: a failed read shows the server's text with a retry; a 403 is explained, never rendered as data", async () => {
    serve({ "/admin/traders": [500, { error: "INTERNAL", message: "traders read failed" }] }); mount();
    expect(await screen.findByText("traders read failed")).toBeTruthy(); expect(screen.getAllByRole("button", { name: "Try again" }).length).toBeGreaterThan(0); cleanup();
    serve({ "/admin/users": [403, { error: "FORBIDDEN", message: "x" }] }); mount("/admin/users");
    expect(await screen.findByText("Not available to your role")).toBeTruthy();
  });
});

describe("Traders area: writes send the classic bodies", () => {
  it("approve a request: { kind }; the Access Code is shown once and forgotten on Done", async () => {
    serve(); mount();
    fireEvent.click(await screen.findByRole("button", { name: "Approve Asha Trader" }));
    expect(await screen.findByTestId("one-time-code-value")).toBeTruthy(); expect(screen.getByTestId("one-time-code-value").textContent).toBe(CODE);
    const p = lastPost("/approve")!; expect(p.path).toBe(`/admin/account-requests/${R1}/approve`); expect(p.body).toEqual({ kind: "TRADER" }); strict("admin.accountRequests.approve", p.body);
    expect(screen.getByTestId("request-decided").textContent).toContain("local outbox");
    fireEvent.click(screen.getByRole("button", { name: "Done, I have given it to them" }));
    expect(screen.queryByTestId("one-time-code")).toBeNull(); expect(document.body.innerHTML).not.toContain(CODE);
  });
  it("reject a request: { kind, reason }, and only with a reason of three characters or more", async () => {
    serve(); mount();
    fireEvent.click(await screen.findByRole("button", { name: "Reject Asha Trader" }));
    const form = screen.getByRole("form", { name: "Reject Asha Trader" }), go = within(form).getByRole("button", { name: "Confirm reject" }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.change(within(form).getByLabelText("Reason (kept in the audit trail)"), { target: { value: "not on the desk" } }); fireEvent.click(go);
    await waitFor(() => expect(lastPost("/reject")).toBeTruthy());
    expect(lastPost("/reject")!.body).toEqual({ kind: "TRADER", reason: "not on the desk" }); strict("admin.accountRequests.reject", lastPost("/reject")!.body);
  });
  it("Access Code: issue with a validity sends { validDays }, replace without one sends {}; the code shows once in the drawer", async () => {
    serve(); mount();
    let prof = await openTrader("Lena Legacy");
    fireEvent.click(within(prof).getByRole("button", { name: "Issue Access Code for Lena Legacy" }));
    fireEvent.change(within(prof).getByLabelText("New code works"), { target: { value: "7" } });
    fireEvent.click(within(prof).getByRole("button", { name: "Confirm new code" }));
    expect((await within(prof).findByTestId("one-time-code-value")).textContent).toBe(CODE);
    expect(lastPost("/access-code")).toEqual({ path: `/admin/traders/${T2}/access-code`, body: { validDays: 7 } }); strict("admin.traders.accessCode", { validDays: 7 });
    expect(within(prof).getByTestId("access-code-issued").textContent).toContain("local outbox");
    fireEvent.click(within(prof).getByRole("button", { name: "Done, I have given it to them" })); expect(document.body.innerHTML).not.toContain(CODE);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    prof = await openTrader("Alex Rao");
    fireEvent.click(within(prof).getByRole("button", { name: "New Access Code for Alex Rao" })); fireEvent.click(within(prof).getByRole("button", { name: "Confirm new code" }));
    await within(prof).findByTestId("one-time-code-value");
    expect(lastPost("/access-code")).toEqual({ path: `/admin/traders/${T1}/access-code`, body: {} });
    fireEvent.click(screen.getByRole("button", { name: "Close" })); expect(document.body.innerHTML).not.toContain(CODE); // closing the drawer forgets the code
  });
  it("revoke and disable send { reason }; suspend sends { active: false }; rename sends { displayName }; end sessions sends {}", async () => {
    serve(); mount();
    const prof = await openTrader("Alex Rao");
    fireEvent.click(within(prof).getByRole("button", { name: "Revoke Access Code for Alex Rao" }));
    let form = within(prof).getByRole("form", { name: "Revoke Access Code for Alex Rao" });
    fireEvent.change(within(form).getByLabelText("Reason (kept in the audit trail)"), { target: { value: "lost phone" } }); fireEvent.click(within(form).getByRole("button", { name: "Confirm revoke" }));
    await waitFor(() => expect(lastPost("/access-code/revoke")).toBeTruthy());
    expect(lastPost("/access-code/revoke")).toEqual({ path: `/admin/traders/${T1}/access-code/revoke`, body: { reason: "lost phone" } }); strict("admin.traders.accessCodeRevoke", { reason: "lost phone" });
    expect(await within(prof).findByTestId("access-code-revoked")).toBeTruthy();

    fireEvent.click(within(prof).getByRole("button", { name: "Disable account for Alex Rao" }));
    form = within(prof).getByRole("form", { name: "Disable account for Alex Rao" });
    fireEvent.change(within(form).getByLabelText("Reason (kept in the audit trail)"), { target: { value: "left the desk" } }); fireEvent.click(within(form).getByRole("button", { name: "Confirm disable" }));
    await waitFor(() => expect(lastPost("/disable")).toEqual({ path: `/admin/traders/${T1}/disable`, body: { reason: "left the desk" } }));

    fireEvent.click(within(prof).getByRole("button", { name: "Suspend" })); fireEvent.click(within(prof).getByRole("button", { name: "Confirm suspend" }));
    await waitFor(() => expect(lastPost("/active")).toEqual({ path: `/admin/traders/${T1}/active`, body: { active: false } })); strict("admin.traders.active", { active: false });

    fireEvent.change(within(prof).getByLabelText("Name"), { target: { value: "Alex R." } }); fireEvent.click(within(prof).getByRole("button", { name: "Save name" }));
    await waitFor(() => expect(lastPost("/profile")).toEqual({ path: `/admin/traders/${T1}/profile`, body: { displayName: "Alex R." } })); strict("admin.traders.profile", { displayName: "Alex R." });

    fireEvent.click(within(prof).getByRole("button", { name: "End sessions for alex@example.test" }));
    await waitFor(() => expect(lastPost("/sessions/revoke")).toEqual({ path: `/admin/users/${T1}/sessions/revoke`, body: {} }));
    expect(await within(prof).findByText("2 ended")).toBeTruthy();
  });
  it("permissions and limits: the classic policy body (strings as typed, nulls when empty, a note required)", async () => {
    serve(); mount();
    const prof = await openTrader("Alex Rao");
    fireEvent.click(within(prof).getByRole("button", { name: "Permissions and limits" }));
    const ed = within(prof).getByTestId("policy-editor");
    fireEvent.click(within(ed).getByRole("button", { name: "Save" })); expect(within(ed).getByRole("alert").textContent).toContain("Add a short note");
    fireEvent.change(within(ed).getByLabelText("Most risk per trade (%)"), { target: { value: "1.5" } }); fireEvent.change(within(ed).getByLabelText("Why (kept with the policy)"), { target: { value: "desk rule" } });
    fireEvent.click(within(ed).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(lastPost("/policy")).toBeTruthy());
    const body = { signalsEnabled: true, sources: null, underlyings: null, maxRiskPct: "1.5", maxDailyLoss: null, maxLots: null, paperAllowed: true, note: "desk rule", maxCapital: null };
    expect(lastPost("/policy")).toEqual({ path: `/admin/traders/${T1}/policy`, body }); strict("admin.traders.policySet", body);
    expect(await within(ed).findByTestId("policy-saved")).toBeTruthy();
  });
  it("create a trader: { email, displayName, active } (no policy, no validity when not chosen); the code is shown once", async () => {
    serve(); mount();
    fireEvent.click(await screen.findByRole("button", { name: "Create trader" }));
    const dlg = screen.getByRole("dialog", { name: "Create trader" });
    fireEvent.change(within(dlg).getByLabelText("Trader name"), { target: { value: "Ravi Created" } }); fireEvent.change(within(dlg).getByLabelText("E-mail"), { target: { value: "ravi@example.test" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Continue" })); fireEvent.click(within(dlg).getByRole("button", { name: "Continue" }));
    expect(within(dlg).getByTestId("create-review").textContent).toContain("Platform default");
    fireEvent.click(within(dlg).getByRole("button", { name: "Create trader" }));
    const done = await screen.findByRole("dialog", { name: "Trader created" });
    expect(within(done).getByTestId("one-time-code-value").textContent).toBe(CODE);
    const p = posts.find((x) => x.path === "/admin/traders")!; expect(p.body).toEqual({ email: "ravi@example.test", displayName: "Ravi Created", active: true }); strict("admin.traders.create", p.body);
    fireEvent.click(within(done).getByRole("button", { name: "Done, I have given it to them" })); expect(within(done).getByTestId("trader-created").textContent).toContain("no longer shown"); expect(document.body.innerHTML).not.toContain(CODE);
  });
  it("groups and administrators: create group { name }; authorize an administrator { email, expiresInHours, sendEmail }", async () => {
    serve(); mount();
    fireEvent.change(await screen.findByRole("textbox", { name: "New group" }), { target: { value: "Options desk" } }); fireEvent.click(screen.getByRole("button", { name: "Create group" }));
    await waitFor(() => expect(posts.find((x) => x.path === "/admin/trader-groups")?.body).toEqual({ name: "Options desk" })); strict("admin.traderGroups.create", { name: "Options desk" });
    const form = await screen.findByRole("form", { name: "Authorize an administrator" });
    fireEvent.change(within(form).getByLabelText("Email"), { target: { value: "second@example.test" } }); fireEvent.click(within(form).getByRole("button", { name: "Authorize this e-mail" }));
    await waitFor(() => expect(posts.find((x) => x.path === "/admin/administrators/invitations")?.body).toEqual({ email: "second@example.test", expiresInHours: 168, sendEmail: false }));
    strict("admin.administrators.invite", { email: "second@example.test", expiresInHours: 168, sendEmail: false });
    expect(await screen.findByTestId("admin-authorized")).toBeTruthy();
  });
});
