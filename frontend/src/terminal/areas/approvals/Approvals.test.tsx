// @vitest-environment jsdom
/**
 * TRADER · Decisions (terminal). The fetch double stands in for the BFF relay (fixtures pass the STRICT relay schema the BFF applies); every value is SYNTHETIC.
 * The write assertions are the classic ones (src/components/decisions/DecisionActions.test.tsx): approve sends only a keyed body, reject a trimmed reason, cancel a reason and no key,
 * a retry reuses the same key, a refusal (EXPIRED, risk re-check) shows the server's conflict and never claims success.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicUser } from "@twins/api-contracts";
import { DecisionListRelay } from "@/bff/schemas.decisions";
import { ApprovalsArea, PATHS } from "./ApprovalsArea";
import { DecideActions } from "./DecideActions";

const nav = vi.hoisted(() => ({ replace: vi.fn(), path: "/approvals", search: "" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: nav.replace, push: vi.fn(), refresh: vi.fn() }), usePathname: () => nav.path, useSearchParams: () => new URLSearchParams(nav.search) }));

const TRADER: PublicUser = { id: "00000000-0000-4000-8000-0000000000aa", email: "t@example.test", displayName: "Test Trader", role: "TRADER", isActive: true };
const ADMIN: PublicUser = { ...TRADER, role: "ADMIN" };
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FUTURE = new Date(Date.now() + 3 * 3600_000).toISOString(), PAST = new Date(Date.now() - 3600_000).toISOString(), T = "2026-11-27T09:00:00.000Z";
const row = (n: number, o: Record<string, unknown> = {}) => ({ id: ID(n), accountId: ID(900), candidateId: ID(n + 100), outcome: "QUALIFIED", workflowState: "PENDING", validFrom: T, validUntil: FUTURE, createdAt: T, invalidated: null, supersedesId: null, explanation: { headline: `Headline ${n}` }, ...o });
const list = (rows: unknown[]) => DecisionListRelay.parse({ decisions: rows });

interface Call { url: string; method: string; body: Record<string, string> | undefined }
function serve(o: { pending?: unknown[]; history?: unknown[]; listStatus?: number; post?: Array<{ status: number; json: unknown }> } = {}) {
  const calls: Call[] = []; let i = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET", body = init.body ? JSON.parse(String(init.body)) as Record<string, string> : undefined; calls.push({ url, method, body });
    const json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s });
    if (method === "POST") { const r = (o.post ?? [{ status: 200, json: { decisionId: ID(1), status: "APPROVED" } }])[Math.min(i++, (o.post?.length ?? 1) - 1)]!; return json(r.status, r.json); }
    if (url.startsWith("/api/session/decisions?")) {
      if (o.listStatus) return json(o.listStatus, { error: o.listStatus === 403 ? "FORBIDDEN" : "INTERNAL", message: "The decision service did not answer." });
      return json(200, url.includes("state=PENDING") ? list(o.pending ?? []) : list(o.history ?? o.pending ?? []));
    }
    return json(404, { error: "NOT_FOUND", message: "x" });
  }));
  return calls;
}
const posts = (c: Call[]) => c.filter((x) => x.method === "POST");
const mount = (path = "/approvals", user = TRADER) => { nav.path = path; return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><ApprovalsArea user={user} path={path} /></QueryClientProvider>); };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); nav.replace.mockReset(); nav.search = ""; });

describe("Decisions area: tabs and states", () => {
  it("serves /approvals and /decisions; the tab follows the path and a tab click replaces the URL", async () => {
    expect(PATHS).toEqual(["/approvals", "/decisions"]);
    serve({ pending: [row(1)] }); mount("/approvals");
    expect(screen.getByRole("tab", { name: /Waiting for you/ }).getAttribute("aria-selected")).toBe("true");
    await screen.findByRole("table", { name: "Decisions awaiting approval" });
    fireEvent.click(screen.getByRole("tab", { name: "History" }));
    expect(nav.replace).toHaveBeenCalledWith("/decisions");
    expect(screen.getByRole("tab", { name: "History" }).getAttribute("aria-selected")).toBe("true");
    cleanup(); serve({ history: [row(2, { workflowState: "APPROVED" })] }); mount("/decisions");
    expect(screen.getByRole("tab", { name: "History" }).getAttribute("aria-selected")).toBe("true");
    expect(await screen.findByRole("table", { name: "Decisions" })).toBeTruthy();
  });
  it("an administrator gets no tab (both screens are private to a trading account)", () => {
    serve(); mount("/approvals", ADMIN);
    expect(screen.queryByRole("tab")).toBeNull(); expect(screen.getByText("Not available to your role")).toBeTruthy();
  });
  it("an empty queue says so; a failed read shows the error with a retry", async () => {
    serve({ pending: [] }); mount();
    expect(await screen.findByText("Nothing is waiting for your decision.")).toBeTruthy();
    cleanup(); serve({ listStatus: 500 }); mount();
    const alerts = await screen.findAllByRole("alert"); expect(alerts.some((a) => /did not answer/.test(a.textContent ?? ""))).toBe(true);
    expect(screen.getAllByRole("button", { name: "Try again" }).length).toBeGreaterThan(0);
  });
  it("the queue shows each decision with its verdict, validity and a link to the full decision; paper-only wording is shown", async () => {
    serve({ pending: [row(1), row(2, { outcome: "REJECTED_BY_RISK" })] }); mount();
    const table = await screen.findByRole("table", { name: "Decisions awaiting approval" });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(within(table).getByText("Headline 1").closest("td")?.querySelector("a")?.getAttribute("href")).toBe(`/decisions/${ID(1)}`);
    expect(within(table).getAllByText(/left$/).length).toBe(2);
    // a decision that did not qualify can only be rejected
    const r2 = within(table).getByText("Headline 2").closest("tr") as HTMLElement;
    expect(within(r2).queryByRole("button", { name: "Approve for paper" })).toBeNull(); expect(within(r2).getByRole("button", { name: "Reject" })).toBeTruthy();
    expect(screen.getAllByText(/never places a broker order/).length).toBeGreaterThan(0);
    expect(screen.getByText("Paper trading only")).toBeTruthy();
  });
});

describe("Decisions area: approve, reject, cancel (the classic request)", () => {
  it("approve needs an explicit confirmation, sends a keyed body with no user field, and reports success without claiming an order", async () => {
    const calls = serve({ pending: [row(1)], post: [{ status: 200, json: { decisionId: ID(1), status: "APPROVED" } }] }); mount();
    const table = await screen.findByRole("table", { name: "Decisions awaiting approval" });
    fireEvent.click(within(table).getByRole("button", { name: "Approve for paper" })); expect(posts(calls)).toHaveLength(0);
    const dlg = screen.getByRole("dialog", { name: "Approve this decision?" }); expect(dlg.textContent).toContain("does not place any order");
    fireEvent.click(within(dlg).getByRole("button", { name: "Confirm approval" }));
    expect((await screen.findByTestId("center-note")).textContent).toContain("Approved. No paper order has been requested yet.");
    const p = posts(calls); expect(p).toHaveLength(1); expect(p[0]!.url).toBe(`/api/session/decisions/${ID(1)}/approve`);
    expect(Object.keys(p[0]!.body!)).toEqual(["idempotencyKey"]); expect(p[0]!.body!["idempotencyKey"]).toMatch(/^ui-[A-Za-z0-9-]{8,}$/);
    await waitFor(() => expect(calls.filter((c) => c.method === "GET" && c.url.includes("state=PENDING")).length).toBeGreaterThan(1)); // the queue is re-read
  });
  it("reject needs a reason of 5 to 300 characters before the confirm button works; the reason is sent trimmed with the key", async () => {
    const calls = serve({ pending: [row(1)], post: [{ status: 200, json: { decisionId: ID(1), status: "REJECTED" } }] }); mount();
    fireEvent.click(within(await screen.findByRole("table", { name: "Decisions awaiting approval" })).getByRole("button", { name: "Reject" }));
    const ok = screen.getByRole("button", { name: "Confirm rejection" }) as HTMLButtonElement; expect(ok.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "no" } }); expect(ok.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "  stop too wide for my loss cap  " } }); expect(ok.disabled).toBe(false); fireEvent.click(ok);
    expect((await screen.findByTestId("center-note")).textContent).toContain("Rejected. The decision is closed.");
    const p = posts(calls)[0]!; expect(p.url).toBe(`/api/session/decisions/${ID(1)}/reject`); expect(p.body!["reason"]).toBe("stop too wide for my loss cap"); expect(Object.keys(p.body!).sort()).toEqual(["idempotencyKey", "reason"]);
  });
  it("an expired decision: the validity says it passed, the dialog warns, and the server's EXPIRED refusal is shown; nothing claims success", async () => {
    const calls = serve({ pending: [row(1, { validUntil: PAST })], post: [{ status: 409, json: { error: "EXPIRED", message: "expired", reasons: [] } }] }); mount();
    const table = await screen.findByRole("table", { name: "Decisions awaiting approval" });
    expect(within(table).getByText("Validity passed")).toBeTruthy();
    fireEvent.click(within(table).getByRole("button", { name: "Approve for paper" }));
    const dlg = screen.getByRole("dialog", { name: "Approve this decision?" }); expect(dlg.textContent).toMatch(/validity window passed/);
    fireEvent.click(within(dlg).getByRole("button", { name: "Confirm approval" }));
    await waitFor(() => expect(within(dlg).getByRole("alert").textContent).toMatch(/Decision expired.*can no longer be approved/));
    expect(screen.queryByTestId("action-done")).toBeNull(); expect(screen.getByTestId("center-note").textContent).toMatch(/^Not done\. Decision expired/);
    expect(posts(calls)).toHaveLength(1); expect(Object.keys(posts(calls)[0]!.body!)).toEqual(["idempotencyKey"]);
  });
  it("a conflict keeps the dialog open and a retry reuses the SAME idempotency key", async () => {
    const refuse = { status: 409, json: { error: "REVALIDATION_FAILED", message: "risk", reasons: ["DAILY_LOSS_LIMIT"] } };
    const calls = serve({ pending: [row(1)], post: [refuse, refuse] }); mount();
    fireEvent.click(within(await screen.findByRole("table", { name: "Decisions awaiting approval" })).getByRole("button", { name: "Approve for paper" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm approval" }));
    expect((await within(screen.getByRole("dialog")).findByRole("alert")).textContent).toMatch(/Risk re-check failed.*DAILY_LOSS_LIMIT/);
    await waitFor(() => expect((screen.getByRole("button", { name: "Confirm approval" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Confirm approval" })); await waitFor(() => expect(posts(calls)).toHaveLength(2));
    expect(posts(calls)[1]!.body!["idempotencyKey"]).toBe(posts(calls)[0]!.body!["idempotencyKey"]);
  });
  it("cancel withdraws an approval with a required reason and no idempotency key; an invalidated decision offers nothing", async () => {
    const calls = serve({ post: [{ status: 200, json: { decisionId: ID(1), result: "INVALIDATED" } }] });
    const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    render(<QueryClientProvider client={qc}><DecideActions d={{ id: ID(1), workflowState: "APPROVED", outcome: "QUALIFIED", validUntil: FUTURE }} /></QueryClientProvider>);
    expect(screen.queryByRole("button", { name: "Approve for paper" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel approval" }));
    const ok = screen.getByRole("button", { name: "Confirm withdrawal" }) as HTMLButtonElement; expect(ok.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "market gapped overnight" } }); fireEvent.click(ok);
    expect((await screen.findByTestId("action-done")).textContent).toMatch(/withdrawn/);
    expect(posts(calls)[0]!.url).toBe(`/api/session/decisions/${ID(1)}/cancel`); expect(posts(calls)[0]!.body).toEqual({ reason: "market gapped overnight" });
    cleanup(); render(<QueryClientProvider client={qc}><DecideActions d={{ id: ID(1), workflowState: "APPROVED", outcome: "QUALIFIED", validUntil: FUTURE, invalidated: { reasonCode: "CANCELLED_BY_OWNER" } }} /></QueryClientProvider>);
    expect(screen.queryAllByRole("button")).toHaveLength(0); expect(screen.getByText(/withdrawn \(invalidated\)/)).toBeTruthy();
  });
});

describe("Decisions area: history", () => {
  it("lists every loaded decision read-only, links each to its full decision, filters by state through the URL and by text locally", async () => {
    const calls = serve({ history: [row(1, { workflowState: "APPROVED" }), row(2, { workflowState: "REJECTED", explanation: { headline: "Stop too wide" } }), row(3, { workflowState: "EXPIRED", invalidated: { reasonCode: "EXPIRED_WINDOW", at: T } })] });
    mount("/decisions");
    const table = await screen.findByRole("table", { name: "Decisions" });
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(within(table).queryByRole("button", { name: /Approve|Reject|Cancel approval/ })).toBeNull();
    expect(table.querySelector(`a[href="/decisions/${ID(2)}"]`)).toBeTruthy();
    expect(calls.some((c) => c.url === "/api/session/decisions?limit=200")).toBe(true);
    fireEvent.change(screen.getByLabelText("Workflow state"), { target: { value: "APPROVED" } });
    expect(nav.replace).toHaveBeenCalledWith("/decisions?state=APPROVED");
    fireEvent.change(screen.getByRole("searchbox", { name: "Outcome or headline" }), { target: { value: "stop too" } });
    expect(within(screen.getByRole("table", { name: "Decisions" })).getAllByRole("row")).toHaveLength(2);
    fireEvent.change(screen.getByRole("searchbox", { name: "Outcome or headline" }), { target: { value: "zzz" } });
    expect(screen.getByText(/No loaded row matches/)).toBeTruthy();
  });
  it("the state filter in the URL is the API's own parameter; a row opens a read-only summary with the link to the full decision; the timeline groups by day", async () => {
    nav.search = "state=REJECTED";
    const calls = serve({ history: [row(2, { workflowState: "REJECTED" })] }); mount("/decisions");
    await screen.findByRole("table", { name: "Decisions" });
    expect(calls.some((c) => c.url === "/api/session/decisions?state=REJECTED&limit=200")).toBe(true);
    fireEvent.click(screen.getByText("Headline 2").closest("tr") as HTMLElement);
    const drawer = screen.getByRole("dialog"); expect(within(drawer).getByRole("link", { name: "Open full decision" }).getAttribute("href")).toBe(`/decisions/${ID(2)}`);
    expect(within(drawer).queryByRole("button", { name: /Approve|Reject/ })).toBeNull();
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("tab", { name: "Timeline by day" }));
    expect(screen.getByRole("group", { name: "Decisions by day" }).textContent).toContain("Headline 2");
  });
  it("an empty history and an empty state filter say so", async () => {
    serve({ history: [] }); mount("/decisions");
    expect(await screen.findByText("No decisions yet")).toBeTruthy();
    cleanup(); nav.search = "state=CANCELLED"; serve({ history: [] }); mount("/decisions");
    expect(await screen.findByText("No decisions in this state")).toBeTruthy();
  });
});
