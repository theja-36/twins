// @vitest-environment jsdom
/**
 * Terminal · ADMIN Command Centre. The fetch double returns what the relay returns: the REAL operations API output parsed by the STRICT relay schemas (e2e/fixtures/ops.sample.json, as
 * ops.test.tsx does) and synthetic administrator reads parsed by their relay schemas. Checks: the tab from every served path, each classic capability rendered from real output, empty,
 * error and 403 states, and the only write (platform events "Mark all as read", kept in this browser exactly as the classic screen did): no request is ever sent with a body.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicUser } from "@twins/api-contracts";
import { OPS_RELAY_SCHEMAS } from "@/bff/schemas.ops";
import { ADMIN_RELAY_SCHEMAS } from "@/bff/schemas.admin";
import { TRADER_RELAY_SCHEMAS } from "@/bff/schemas.traders";
import { NEWS_RELAY_SCHEMAS } from "@/bff/schemas.news";
import { CommandCentre, PATHS } from "./CommandCentre";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const F = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/ops.sample.json"), "utf8")) as { real: Record<string, unknown>; variants: Record<string, unknown> };
const T = "2026-12-03T10:00:00.000Z", T2 = "2026-12-03T11:00:00.000Z";
const ADMIN: PublicUser = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", email: "owner@example.test", displayName: "Owner", role: "ADMIN", isActive: true };
const SYSTEM = { status: "ok", service: "api", uptimeSeconds: 3600, database: { ok: true, latencyMs: 3 }, redis: { ok: false, code: "timeout" }, runtimeState: { available: true, TRADING_ENABLED: true, INTAKE_ENABLED: false, KILL_SWITCH_ACTIVE: false },
  outbox: { available: true, pending: 4, processing: 1, deadLetter: 2, completed: 90 }, lastSuccessfulBackupAt: T, lastSuccessfulAuditVerificationAt: null };
const OBS = { asOf: T, queues: [{ name: "signal_queue", available: true, counts: { waiting: 3, active: 0, delayed: 1, failed: 2, completed: 40 }, workers: 0, newestJobAt: T, newestFailedAt: T }, { name: "market_queue", available: false }] };
const NOTES = { notifications: [{ id: "n1", at: T, kind: "safety_control", severity: "critical", title: "Kill switch engaged", detail: "by the owner tool" }, { id: "n2", at: T2, kind: "paper_event", severity: "info", title: "Paper order filled", detail: null }], unavailableSources: [], note: "System events from audited tables." };
const REQ = (status: string) => ({ id: `r-${status}`, kind: "TRADER", status, email: "x@example.test", displayName: "X", createdAt: T, decidedAt: null, decidedBy: null, reason: null, userId: null, approvedVia: null });

type Over = { ops?: Record<string, unknown>; admin?: Record<string, unknown>; status?: Record<string, number> };
interface Call { url: string; method: string; body: unknown }
function serve(o: Over = {}) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    calls.push({ url: input, method: init?.method ?? "GET", body: init?.body });
    const p = new URL(input, "http://x").pathname.replace("/api/session", ""), json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    for (const [k, s] of Object.entries(o.status ?? {})) if (p === k) return json(s, { error: s === 403 ? "FORBIDDEN" : "INTERNAL", message: "the service failed" });
    if (p.startsWith("/admin/operations/")) {
      const key = p.replace("/admin/operations/", ""), schema = (OPS_RELAY_SCHEMAS as Record<string, { parse: (x: unknown) => unknown }>)[`admin.operations.${key}`];
      return schema ? json(200, schema.parse(o.ops?.[key] ?? F.real[key])) : json(404, { error: "NOT_FOUND", message: "x" });
    }
    const a = o.admin ?? {};
    switch (p) {
      case "/admin/system": return json(200, ADMIN_RELAY_SCHEMAS["admin.system.status"].parse(a["system"] ?? SYSTEM));
      case "/admin/observability": return json(200, ADMIN_RELAY_SCHEMAS["admin.observability"].parse(a["observability"] ?? OBS));
      case "/admin/notifications": return json(200, ADMIN_RELAY_SCHEMAS["admin.notifications"].parse(a["notifications"] ?? NOTES));
      case "/admin/account-requests": return json(200, TRADER_RELAY_SCHEMAS["admin.accountRequests.list"].parse(a["requests"] ?? { requests: [REQ("PENDING_APPROVAL"), REQ("APPROVED")], delivery: "NONE" }));
      case "/admin/news-approvals": return json(200, NEWS_RELAY_SCHEMAS["admin.newsApprovals.list"].parse({ approvals: [] }));
    }
    return json(404, { error: "NOT_FOUND", message: "x" });
  }));
  return calls;
}
const mount = (path = "/admin/operations") => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><div className="tw-ds"><CommandCentre user={ADMIN} path={path} /></div></QueryClientProvider>);
const tab = (name: string) => fireEvent.click(screen.getByRole("tab", { name: new RegExp(`^${name}`) }));
const selected = () => screen.getAllByRole("tab").filter((t) => t.getAttribute("aria-selected") === "true").map((t) => t.textContent);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); try { window.localStorage.clear(); } catch { /* none */ } });

describe("Command Centre: paths and overview", () => {
  it("serves the four classic admin paths and an ADMIN's /alerts, each opening its tab", async () => {
    expect(PATHS).toEqual(["/admin/operations", "/admin/system", "/admin/observability", "/admin/alerts", "/alerts"]);
    for (const [path, want] of [["/admin/operations", "Overview"], ["/admin/system", "Overview"], ["/admin/observability", "Workers & queues"], ["/admin/alerts", "Alerts"], ["/alerts", "Alerts"]] as const) {
      serve(); mount(path); expect(await screen.findByRole("heading", { name: "Command Centre", level: 1 })).toBeTruthy();
      expect(selected()[0], path).toMatch(new RegExp(`^${want}`)); cleanup(); vi.unstubAllGlobals();
    }
    serve(); mount("/admin/alerts"); expect(selected()).toContain("Platform events"); cleanup(); vi.unstubAllGlobals(); // classic /admin/alerts = platform events
    serve(); mount("/alerts"); expect(selected()).toContain("Operational alerts");
  });
  it("overview: what needs the admin first (each a server count), platform status from recorded progress, safety posture and the intake outbox", async () => {
    serve(); mount("/admin/system");
    const need = await screen.findByRole("group", { name: "Needs your attention" });
    await waitFor(() => expect(within(need).getByText("Account requests waiting").parentElement?.textContent).toMatch(/1/));
    await waitFor(() => expect(within(need).getByText("Dead-lettered intake messages").parentElement?.textContent).toMatch(/2/));
    await waitFor(() => expect(within(need).getByText("Open alerts").parentElement?.textContent).toMatch(/^Open alerts1/));
    const status = await screen.findByRole("table", { name: /Platform status by component/ }); expect(within(status).getAllByRole("row")).toHaveLength(11); // header + ten tiles (no host tile in the real capture)
    expect(document.querySelector("[data-ops-state='FAILED']")).toBeTruthy();
    const posture = await screen.findByRole("region", { name: "Safety posture and dependencies" });
    await waitFor(() => expect(posture.textContent).toMatch(/Enabled \(paper only\).*Disabled.*Off.*Up \(3 ms\).*Down \(timeout\)/));
    expect(posture.textContent).toMatch(/Dead letter2needs the operator/);
    expect(document.body.textContent).not.toMatch(/no status route|not exposed by any read route|no browser read route/); // FIXED: the classic contradiction is gone
    fireEvent.click(within(status).getByText("Scheduler")); expect(selected()[0]).toBe("Scheduler");
  });
  it("step 45: a host-disk row shows the free space cut, never rounded up", async () => {
    serve({ ops: { overview: F.variants["overviewFailed"] } }); mount();
    expect((await screen.findByTestId("host-disk")).textContent).toBe("3.4 GiB free of 228.0 GiB (1.5%) · critically low");
  });
  it("a 403 shows the permission state; a failed read shows the error with a retry; an unreadable runtime state is said to be fail-closed", async () => {
    serve({ status: { "/admin/operations/overview": 403 } }); mount();
    expect((await screen.findAllByText("Not available to your role")).length).toBeGreaterThan(0); cleanup(); vi.unstubAllGlobals();
    serve({ status: { "/admin/system": 500 } }); mount();
    const posture = await screen.findByRole("region", { name: "Safety posture and dependencies" });
    expect((await within(posture).findByRole("alert")).textContent).toMatch(/the service failed/); expect(within(posture).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(await screen.findByText("The outbox counts could not be read")).toBeTruthy(); cleanup(); vi.unstubAllGlobals();
    serve({ admin: { system: { ...SYSTEM, runtimeState: { available: false, TRADING_ENABLED: false, INTAKE_ENABLED: false, KILL_SWITCH_ACTIVE: true }, outbox: { available: false } } } }); mount();
    expect(await screen.findByText(/fail-closed values/)).toBeTruthy(); expect(screen.getByText("ACTIVE: new risk is blocked")).toBeTruthy();
  });
});

describe("Command Centre: every classic section from real output", () => {
  it("Services: API routes, database pools, Redis clients", async () => {
    serve(); mount(); tab("Services");
    expect(await screen.findByRole("table", { name: "Requests by route template" })).toBeTruthy();
    expect(await screen.findByRole("table", { name: /Connection pools/ })).toBeTruthy(); expect(await screen.findByRole("table", { name: "Redis clients" })).toBeTruthy();
  });
  it("Workers & queues: processes with a detail drawer, degraded reasons, earlier instances folded, and the queue system's connected workers", async () => {
    serve({ ops: { workers: F.variants["workersWithPrevious"] } }); mount("/admin/observability");
    const procs = await screen.findByRole("table", { name: "Processes (own heartbeat)" });
    const fold = screen.getByTestId("ops-previous-instances"); expect(fold.textContent).toMatch(/Earlier instances: 46 \(replaced by a later start; not counted in the health\)/); expect(fold.hasAttribute("open")).toBe(false);
    fireEvent.click(within(procs).getAllByRole("row")[1]!); expect(await screen.findByRole("dialog")).toBeTruthy(); expect(screen.getByRole("table", { name: /Jobs done \/ failed/ })).toBeTruthy();
    const bull = await screen.findByRole("table", { name: "Queues as the queue system reports them" }); expect(bull.textContent).toMatch(/signal_queue.*Telegram intake processing/);
    expect(screen.getByText(/Not readable: market_queue/)).toBeTruthy(); expect(screen.getByText(/waiting jobs and no connected worker/)).toBeTruthy();
    cleanup(); vi.unstubAllGlobals(); serve({ ops: { workers: F.variants["workersDegraded"] } }); mount("/admin/observability");
    expect((await screen.findAllByText(/LOOP_STALLED:management/)).length).toBeGreaterThan(0);
  });
  it("Scheduler: schedules with catch-up policy and job history; no heartbeat is UNKNOWN with an explanation", async () => {
    serve(); mount(); tab("Scheduler");
    expect(await screen.findByRole("table", { name: "Schedules and their catch-up policy" })).toBeTruthy(); expect(screen.getByRole("table", { name: /Scheduled runs/ })).toBeTruthy();
    cleanup(); vi.unstubAllGlobals(); serve({ ops: { scheduler: F.variants["schedulerNoHeartbeat"] } }); mount(); tab("Scheduler");
    expect(await screen.findByText(/No scheduler heartbeat has been recorded, so no schedule can be evaluated/)).toBeTruthy(); expect(screen.getByTestId("cc-scheduler").querySelector("[data-ops-state='UNKNOWN']")).toBeTruthy();
  });
  it("Integrations and Telegram capture: separate auth/ingestion states; gaps, delay, blind spots, types, review; nothing stored is never healthy; empty says so", async () => {
    serve(); mount(); tab("Integrations"); expect(await screen.findByRole("table", { name: /authentication and ingestion are separate/ })).toBeTruthy();
    tab("Telegram capture");
    const frame = await screen.findByTestId("cc-capture"); expect((await within(frame).findByTestId("capture-state")).textContent).toBe("Ids not stored; captured late");
    expect(frame.querySelector("[data-ops-state]")?.getAttribute("data-ops-state")).toBe("DEGRADED");
    expect(within(within(frame).getByRole("table", { name: /Runs of message ids not stored/ })).getByText("7005 and 7031")).toBeTruthy();
    expect(within(frame).getByRole("table", { name: "Channels" }).textContent).toMatch(/1\.0 s \/ 15\.0 min \/ 15\.0 min over 10 live message\(s\)/);
    expect(within(frame).getByTestId("capture-unclassified").textContent).toBe("1"); expect(within(frame).getByText("the parser found it ambiguous")).toBeTruthy();
    expect(within(frame).getByRole("link", { name: /blind labels/ }).getAttribute("href")).toBe("/admin/message-labels");
    cleanup(); vi.unstubAllGlobals(); serve({ ops: { capture: { ...(F.real["capture"] as object), channels: [] } } }); mount(); tab("Telegram capture");
    expect(await screen.findByText("No channel to report")).toBeTruthy();
  });
  it("AI & Apify spend: usage and uncertain items are read here; reconciling is linked to AI Agents, never sent from here; an empty worklist says nothing is uncertain", async () => {
    const calls = serve(); mount(); tab("AI & Apify spend");
    expect((await screen.findAllByText(/never shown as actual/)).length).toBeGreaterThan(0); expect(await screen.findByRole("table", { name: "Uncertain AI and Apify reservations" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Reconcile/ })).toBeNull(); expect(screen.getByRole("link", { name: /AI Agents → Spend & monitoring/ }).getAttribute("href")).toBe("/admin/ai");
    expect(document.body.textContent).toMatch(/[0-9a-f]{12}/); expect(document.body.textContent).not.toMatch(/@[a-z0-9.-]+\.(example|invalid)/);
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
    cleanup(); vi.unstubAllGlobals(); serve({ ops: { reservations: F.variants["reservationsEmpty"] } }); mount(); tab("AI & Apify spend");
    expect(await screen.findByText("Nothing is uncertain")).toBeTruthy();
  });
  it("Canary & backups: the canary's failed stage, every stage and recent runs; backup evidence exactly as the status files allow", async () => {
    serve(); mount(); tab("Canary & backups");
    expect((await screen.findByTestId("canary-state")).textContent).toBe("Failed");
    expect(screen.getByTestId("canary-failure").textContent).toMatch(/Failed at paper_execution: execution refused: price_stale/);
    const stages = screen.getByRole("table", { name: "Stages, in order" }); expect(within(stages).getAllByRole("row")).toHaveLength(14); expect(within(stages).getAllByText("Not reached")).toHaveLength(2);
    expect(await screen.findByText("VERIFIED OFFHOST")).toBeTruthy();
    const real = F.real["canary"] as Record<string, unknown>;
    cleanup(); vi.unstubAllGlobals(); serve({ ops: { canary: { asOf: real["asOf"], state: "NEVER_RUN", opsState: "UNKNOWN", note: "n" } } }); mount(); tab("Canary & backups");
    expect((await screen.findByTestId("canary-state")).textContent).toBe("Never run"); expect(screen.getByTestId("cc-canary").querySelector("[data-ops-state]")?.getAttribute("data-ops-state")).toBe("UNKNOWN");
  });
  it("Operational audit: events with actor pseudonym and detail codes, filtered by type", async () => {
    serve(); mount(); tab("Operational audit");
    const t = await screen.findByRole("table", { name: /Operations audit events/ }); expect(t.textContent).toMatch(/decision=ESCALATE/);
    fireEvent.change(screen.getByLabelText("Event type"), { target: { value: "budget.reconciliation_requested" } }); expect(screen.getByRole("table", { name: /Operations audit events/ })).toBeTruthy();
  });
});

describe("Command Centre: alerts", () => {
  it("operational alerts: open by default, all on request, a drawer with the rule; delivery state is never shown as delivered unless confirmed", async () => {
    serve(); mount("/alerts");
    const t = await screen.findByRole("table", { name: /Operational alerts/ }); expect(within(t).getAllByRole("row")).toHaveLength(2); // the one OPEN alert in the real capture
    expect(t.textContent).toMatch(/not configured/);
    fireEvent.click(screen.getByRole("tab", { name: /^All/ })); expect(within(screen.getByRole("table", { name: /Operational alerts/ })).getAllByRole("row").length).toBeGreaterThan(2);
    fireEvent.click(within(t).getAllByRole("row")[1]!); expect((await screen.findByRole("dialog")).textContent).toMatch(/Trigger/);
  });
  it("platform events: severity filter, search, sources; 'Mark all as read' writes only this browser's marker (the classic key) and sends nothing", async () => {
    const calls = serve(); mount("/admin/alerts");
    const t = await screen.findByRole("table", { name: "Platform events (newest first)" }); expect(within(t).getAllByRole("row")).toHaveLength(3);
    expect(screen.getByText("2 unread")).toBeTruthy(); expect(screen.getByTestId("events-sources").textContent).toBe("Every audited source was read.");
    fireEvent.click(screen.getByRole("tab", { name: /^Critical/ })); expect(within(screen.getByRole("table", { name: "Platform events (newest first)" })).getAllByRole("row")).toHaveLength(2);
    fireEvent.click(screen.getByRole("tab", { name: /^All/ })); fireEvent.change(screen.getByLabelText("Search events"), { target: { value: "paper" } });
    expect(within(screen.getByRole("table", { name: "Platform events (newest first)" })).getAllByRole("row")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));
    expect(window.localStorage.getItem(`twins-alerts-seen:admin:${ADMIN.id}`)).toBe(String(Date.parse(T2))); expect(screen.getByText("All read")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Mark all as read" }) as HTMLButtonElement).disabled).toBe(true);
    expect(calls.filter((c) => c.method !== "GET" || c.body !== undefined)).toEqual([]);
  });
  it("platform events: an unreadable source is named; no event at all is an empty state", async () => {
    serve({ admin: { notifications: { notifications: [], unavailableSources: ["paper_orders"], note: "n" } } }); mount("/admin/alerts");
    expect(await screen.findByText(/These sources could not be read: paper_orders/)).toBeTruthy(); expect(screen.getByText("The platform has recorded no notable event yet")).toBeTruthy();
  });
});
