// @vitest-environment jsdom
/**
 * ADMIN · Decisions area (terminal). The fetch double answers like the relay: the policy reads are the REAL captured route outputs (e2e/fixtures/*Policy.sample.json) parsed by the
 * STRICT relay schemas, and every write is parsed by the STRICT body schema. Equivalence of each write is proven by driving the CLASSIC screen and the terminal tab through the
 * same choices and asserting that the two raw request bodies (the exact bytes handed to fetch) and the request paths are identical.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PublicUser } from "@twins/api-contracts";
import { ApprovePolicyBody, ApprovePolicyRelay, EmergencyPolicyRelay } from "@/bff/schemas.emergencyPolicy";
import { ApproveManagementBody, ApproveManagementRelay, ManagementPolicyRelay } from "@/bff/schemas.managementPolicy";
import { PlaybooksRelay } from "@/bff/schemas.strategies";
import { AdminDistributionsRelay, AdminTradersRelay, ReassignBody, ReassignmentsRelay } from "@/bff/schemas.traders";
import { EmergencyPolicyScreen } from "@/components/admin/EmergencyPolicyScreen";
import { ManagementPolicyScreen } from "@/components/admin/ManagementPolicyScreen";
import { DistributionScreen } from "@/components/admin/DistributionScreen";
import { DecisionsArea, PATHS } from "./DecisionsArea";

const nav = vi.hoisted(() => ({ replace: vi.fn(), search: new URLSearchParams(), pathname: "/admin/distribution" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: nav.replace, push: vi.fn(), refresh: vi.fn() }), useSearchParams: () => nav.search, usePathname: () => nav.pathname }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: ReactNode }) => <a href={href} {...p}>{children}</a> }));

/* eslint-disable @typescript-eslint/no-explicit-any */
const EP = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/emergencyPolicy.sample.json"), "utf8")) as Record<string, any>;
const MP = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/managementPolicy.sample.json"), "utf8")) as Record<string, any>;
/* eslint-enable @typescript-eslint/no-explicit-any */
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TS = "2026-12-01T09:30:00.000Z";
const PLAYBOOKS = PlaybooksRelay.parse({ state: "OK", playbooks: [
  { id: ID(700), sourceKind: "TELEGRAM_CHANNEL", telegramSourceId: null, name: "Breakout playbook", createdAt: TS, versions: 2, activeVersion: 1, latestVersion: 2 },
  { id: ID(701), sourceKind: "INDEPENDENT", telegramSourceId: null, name: "Mean reversion", createdAt: TS, versions: 1, activeVersion: null, latestVersion: 1 },
] });
const TRADERS = AdminTradersRelay.parse({ total: 2, traders: [
  { id: ID(1), email: "asha@example.test", displayName: "Asha", isActive: true, createdAt: TS, policy: null },
  { id: ID(2), email: "ravi@example.test", displayName: "Ravi", isActive: true, createdAt: TS, policy: null },
] });
const DISTRIBUTIONS = AdminDistributionsRelay.parse({ distributions: [
  { id: ID(900), candidateId: ID(50), userId: ID(1), outcome: "DISTRIBUTED", reason: "policy_allows", policyVersion: 3, createdAt: TS },
  { id: ID(901), candidateId: ID(50), userId: ID(2), outcome: "WITHHELD", reason: "source_not_allowed", policyVersion: 1, createdAt: TS },
] });
const REASSIGNMENTS = ReassignmentsRelay.parse({ reassignments: [] });

type Answer = [number, unknown];
interface Post { path: string; raw: string }
/** One fetch double for every route the area reads; `over` replaces one route's answer; POSTs are parsed by the strict body schema and recorded byte for byte. */
function serve(over: Record<string, Answer> = {}, post: Record<string, Answer> = {}) {
  const posts: Post[] = [], state = { emergency: EP["missing"] as unknown, management: MP["none"] as unknown };
  const json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const path = new URL(input, "http://x").pathname.replace("/api/session", "");
    if (init?.method === "POST") {
      const raw = String(init.body); posts.push({ path, raw }); const body = JSON.parse(raw);
      if (post[path]) return json(post[path][0], post[path][1]);
      if (path === "/admin/emergency-policy") { ApprovePolicyBody.parse(body); state.emergency = EP["configured"]; return json(201, ApprovePolicyRelay.parse(EP["approved"])); }
      if (path === "/admin/management-policy") { ApproveManagementBody.parse(body); state.management = MP["after"]; return json(201, ApproveManagementRelay.parse(MP["approved"])); }
      if (path === "/admin/distribution/reassign") { ReassignBody.parse(body); return json(201, { status: "APPLIED", cancelledDecisions: 1, note: "moved" }); }
      return json(404, { error: "NOT_FOUND", message: "x" });
    }
    if (over[path]) return json(over[path][0], over[path][1]);
    switch (path) {
      case "/intelligence/playbooks": return json(200, PLAYBOOKS);
      case "/admin/traders": return json(200, TRADERS);
      case "/admin/distributions": return json(200, DISTRIBUTIONS);
      case "/admin/distribution/reassignments": return json(200, REASSIGNMENTS);
      case "/admin/emergency-policy": return json(200, EmergencyPolicyRelay.parse(state.emergency));
      case "/admin/management-policy": return json(200, ManagementPolicyRelay.parse(state.management));
      default: return json(404, { error: "NOT_FOUND", message: "x" });
    }
  }));
  return { posts, state };
}
const ADMIN: PublicUser = { id: ID(99), email: "owner@example.test", displayName: "Owner", role: "ADMIN", isActive: true };
const TRADER: PublicUser = { ...ADMIN, role: "TRADER" };
const wrap = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><div className="tw-ds">{ui}</div></QueryClientProvider>);
const area = (path: string, user: PublicUser = ADMIN) => wrap(<DecisionsArea user={user} path={path} />);
const choose = (group: string, option: string) => fireEvent.click(within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", { name: option }));
const fetched = () => (vi.mocked(fetch).mock.calls as unknown as Array<[string, RequestInit | undefined]>).map(([u]) => String(u));

beforeAll(() => { HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); }; HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); }; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); nav.replace.mockReset(); nav.search = new URLSearchParams(); });

describe("Decisions area: tabs", () => {
  it("serves exactly the four classic paths", () => { expect(PATHS).toEqual(["/strategies", "/admin/distribution", "/admin/emergency-policy", "/admin/management-policy"]); });
  it.each([["/strategies", "Playbooks"], ["/admin/distribution", "Distribution"], ["/admin/emergency-policy", "Emergency policy"], ["/admin/management-policy", "Management policy"]])("%s opens the %s tab", async (path, name) => {
    serve(); area(path);
    expect(screen.getByRole("tab", { name }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getAllByRole("tab").filter((t) => t.getAttribute("aria-selected") === "true")).toHaveLength(1);
  });
  it("switching a tab replaces the URL with that tab's own path and shows it", async () => {
    serve(); area("/strategies");
    fireEvent.click(screen.getByRole("tab", { name: "Management policy" }));
    expect(nav.replace).toHaveBeenCalledWith("/admin/management-policy");
    expect(await screen.findByTestId("mgmt-none")).toBeTruthy();
  });
  it("a TRADER sees no tab and nothing is requested (every tab is filtered by canView)", () => {
    serve(); area("/admin/emergency-policy", TRADER);
    expect(screen.queryAllByRole("tab")).toHaveLength(0); expect(screen.getByText("Not available to your role")).toBeTruthy(); expect(fetched()).toEqual([]);
  });
});

describe("Playbooks tab (read-only)", () => {
  it("lists the page by the API's limit and offset, links to the classic detail and offers no write", async () => {
    nav.search = new URLSearchParams("page=2"); serve(); area("/strategies");
    const t = await screen.findByRole("table", { name: "Playbooks" }); expect(within(t).getAllByRole("row")).toHaveLength(3);
    expect(fetched()).toContain("/api/session/intelligence/playbooks?limit=25&offset=25");
    expect(within(t).getByRole("link", { name: "Breakout playbook" }).getAttribute("href")).toBe(`/strategies/${ID(700)}`);
    fireEvent.click(screen.getByRole("button", { name: "Previous" })); expect(nav.replace).toHaveBeenCalledWith("/strategies");
    expect(screen.getByRole("button", { name: "Next" })).toHaveProperty("disabled", true); // fewer than 25 rows: no next page
    fireEvent.click(screen.getByRole("button", { name: "Preview Mean reversion" })); expect(screen.getByRole("dialog", { name: "Playbook review: Mean reversion" }).textContent).toContain("No active version");
    expect(screen.queryByRole("button", { name: /^(activate|deactivate|retire|edit|create|delete|enable|disable)\b/i })).toBeNull();
  });
  it("EMPTY: says none is created or sample-filled here", async () => {
    serve({ "/intelligence/playbooks": [200, { state: "EMPTY", playbooks: [] }] }); area("/strategies");
    expect(await screen.findByText("No playbooks yet")).toBeTruthy(); expect(screen.getByText(/none is created or sample-filled here/)).toBeTruthy(); expect(screen.queryByRole("table")).toBeNull();
  });
  it("ERROR has a working Try again; 403 is a permission state, never data", async () => {
    const s = { fail: true }; serve(); const base = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation(async (input, init) => (s.fail && String(input).includes("/playbooks") ? new Response(JSON.stringify({ error: "INTERNAL", message: "playbooks failed" }), { status: 500, headers: { "content-type": "application/json" } }) : (base as typeof fetch)(input, init)));
    area("/strategies"); expect(await screen.findByText("This could not be loaded")).toBeTruthy(); expect(screen.getByText("playbooks failed")).toBeTruthy();
    s.fail = false; fireEvent.click(screen.getByRole("button", { name: "Try again" })); expect(await screen.findByRole("table", { name: "Playbooks" })).toBeTruthy();
    cleanup(); serve({ "/intelligence/playbooks": [403, { error: "FORBIDDEN", message: "x" }] }); area("/strategies");
    expect(await screen.findByText("Not available to your role")).toBeTruthy(); expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("Distribution tab", () => {
  it("shows the record with the classic reasons; EMPTY says nothing has been distributed", async () => {
    serve(); area("/admin/distribution");
    const t = await screen.findByRole("table", { name: "Distribution decisions" }); expect(within(t).getAllByRole("row")).toHaveLength(3);
    expect(t.textContent).toContain("Allowed by the trader's policy"); expect(t.textContent).toContain("Origin not allowed for this trader");
    expect(fetched()).toContain("/api/session/admin/distributions?limit=200");
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "WITHHELD" } }); await vi.waitFor(() => expect(fetched()).toContain("/api/session/admin/distributions?limit=200&outcome=WITHHELD"));
    cleanup(); serve({ "/admin/distributions": [200, { distributions: [] }] }); area("/admin/distribution");
    expect(await screen.findByText("Nothing distributed yet")).toBeTruthy(); expect(await screen.findByText("No recommendation has been reassigned.")).toBeTruthy();
  });

  async function reassign(open: () => Promise<void>, dialog: () => HTMLElement) {
    await open(); const dlg = dialog(), btn = within(dlg).getByRole("button", { name: "Reassign" });
    expect(btn).toHaveProperty("disabled", true);
    fireEvent.change(within(dlg).getByLabelText("Send it to"), { target: { value: ID(2) } });
    fireEvent.change(within(dlg).getByLabelText(/Why/), { target: { value: "  four" } }); expect(btn).toHaveProperty("disabled", true); // 4 characters after trimming
    fireEvent.change(within(dlg).getByLabelText(/Why/), { target: { value: "  covering for a colleague  " } }); expect(btn).toHaveProperty("disabled", false);
    fireEvent.click(btn);
  }
  it("REASSIGN: the request body is byte-identical to the classic dialog's, and the sender is never a receiver", async () => {
    const classic = serve(); wrap(<DistributionScreen />);
    await reassign(async () => { fireEvent.click((await screen.findAllByRole("button", { name: /^Reassign the recommendation sent to Asha/ }))[0] as HTMLElement); }, () => screen.getByRole("dialog", { name: "Reassign this recommendation?" }));
    await vi.waitFor(() => expect(classic.posts).toHaveLength(1)); cleanup(); vi.unstubAllGlobals();

    const term = serve(); area("/admin/distribution");
    await reassign(async () => { fireEvent.click(await screen.findByRole("button", { name: "Reassign the recommendation sent to Asha" })); }, () => screen.getByRole("dialog", { name: "Reassign this recommendation?" }));
    expect(within(screen.getByRole("dialog")).getByLabelText("Send it to").textContent).not.toContain("Asha");
    await vi.waitFor(() => expect(term.posts).toHaveLength(1));
    expect(term.posts[0]).toEqual(classic.posts[0]);
    expect(term.posts[0]).toEqual({ path: "/admin/distribution/reassign", raw: JSON.stringify({ candidateId: ID(50), fromTraderId: ID(1), toTraderId: ID(2), reason: "covering for a colleague" }) });
    await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "Reassign this recommendation?" })).toBeNull()); // closed on success, as the classic dialog
  });
  it("REASSIGN refused: the server's message is shown and the dialog stays open", async () => {
    serve({}, { "/admin/distribution/reassign": [409, { error: "CONFLICT", message: "receiver's policy excludes this origin" }] }); area("/admin/distribution");
    await reassign(async () => { fireEvent.click(await screen.findByRole("button", { name: "Reassign the recommendation sent to Asha" })); }, () => screen.getByRole("dialog", { name: "Reassign this recommendation?" }));
    expect((await screen.findByTestId("reassign-error")).textContent).toBe("receiver's policy excludes this origin"); expect(screen.getByRole("dialog", { name: "Reassign this recommendation?" })).toBeTruthy();
  });
});

describe("Emergency policy tab (EX-12)", () => {
  it("NO policy: nothing is changed in an emergency; every mode says so; the kill switch state; approving is disabled", async () => {
    serve(); area("/admin/emergency-policy");
    expect((await screen.findByTestId("emergency-missing")).textContent).toMatch(/In an emergency TWINS changes nothing: each open position keeps its own stop, targets and time exits/);
    for (const m of ["KILL_SWITCH", "DAILY_LOSS_HALT", "DRAWDOWN_HALT"]) expect(screen.getByTestId(`emergency-action-${m}`).textContent).toBe("nothing is changed (no policy)");
    expect(screen.getByTestId("emergency-kill-switch").textContent).toBe("Kill switch: ON.");
    expect(screen.getByRole("button", { name: "Approve version 1" })).toHaveProperty("disabled", true);
  });

  const fill = (btnName: string) => {
    const btn = screen.getByRole("button", { name: btnName });
    choose("Kill switch on", "Close every open position"); choose("A trader's daily-loss halt", "Leave protection as it is");
    fireEvent.change(screen.getByLabelText("Why (10-300 characters)"), { target: { value: "  close everything when the kill switch is on " } }); fireEvent.click(screen.getByTestId("emergency-confirm"));
    expect(btn).toHaveProperty("disabled", true); // the drawdown halt has no action yet: a partial policy cannot be sent
    choose("A trader's drawdown halt", "Stop to breakeven (in profit only)"); expect(btn).toHaveProperty("disabled", false);
    fireEvent.click(btn);
  };
  it("APPROVE: the request body is byte-identical to the classic screen's (every mode, trimmed reason, the version shown)", async () => {
    const classic = serve(); wrap(<EmergencyPolicyScreen />); await screen.findByTestId("emergency-missing"); fill("Approve version 1");
    await vi.waitFor(() => expect(classic.posts).toHaveLength(1)); cleanup(); vi.unstubAllGlobals();

    const term = serve(); area("/admin/emergency-policy"); await screen.findByTestId("emergency-missing"); fill("Approve version 1");
    await vi.waitFor(() => expect(term.posts).toHaveLength(1));
    expect(term.posts[0]).toEqual(classic.posts[0]);
    expect(JSON.parse((term.posts[0] as Post).raw)).toEqual({ actions: { KILL_SWITCH: "CLOSE_ALL", DAILY_LOSS_HALT: "LEAVE_PROTECTION", DRAWDOWN_HALT: "TIGHTEN_TO_BREAKEVEN" }, note: "close everything when the kill switch is on", expectedVersion: 0 }); // the classic unit test's expectation
    expect((await screen.findByTestId("emergency-approved")).textContent).toContain(`Version ${EP["approved"].policy.version} is in force`);
    await vi.waitFor(() => expect(screen.getByTestId("emergency-action-KILL_SWITCH").textContent).toBe("Close every open position")); // re-read the policy in force...
    expect(screen.getByTestId("emergency-approved")).toBeTruthy(); expect(screen.queryByTestId("emergency-missing")).toBeNull(); // ...and the confirmation stays
  });
  it("a configured policy shows its versions; a stale write says the policy changed meanwhile (409)", async () => {
    const v = EP["configured"]; const s = serve({}, { "/admin/emergency-policy": [409, { error: "CONFLICT", message: "the policy changed since you read it: nothing was written" }] }); s.state.emergency = v; area("/admin/emergency-policy");
    expect((await screen.findByTestId("emergency-action-KILL_SWITCH")).textContent).toBe("Close every open position");
    expect(within(screen.getByRole("table", { name: "Versions" })).getAllByRole("row")).toHaveLength(1 + v.history.length);
    fireEvent.change(screen.getByLabelText("Why (10-300 characters)"), { target: { value: "keep the same policy, reason restated" } }); fireEvent.click(screen.getByTestId("emergency-confirm"));
    fireEvent.click(screen.getByRole("button", { name: `Approve version ${v.current.version + 1}` }));
    expect((await screen.findByTestId("emergency-error")).textContent).toBe("Not approved: the policy changed since this page loaded. Reload it and decide again.");
    expect(JSON.parse((s.posts[0] as Post).raw).expectedVersion).toBe(v.current.version);
  });
  it("ERROR: a failed read is an error with Try again, never an empty policy", async () => {
    serve({ "/admin/emergency-policy": [500, { error: "INTERNAL", message: "emergency read failed" }] }); area("/admin/emergency-policy");
    expect(await screen.findByText("emergency read failed")).toBeTruthy(); expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy(); expect(screen.queryByTestId("emergency-missing")).toBeNull();
  });
});

describe("Management policy tab (EX-06, RE-06)", () => {
  const fill = () => {
    const btn = screen.getByRole("button", { name: "Approve version 1" }); expect(btn).toHaveProperty("disabled", true);
    choose("When the review passes", "Lock in part of the risk"); fireEvent.change(screen.getByLabelText("Share of the initial risk to lock in (0.01 to 1)"), { target: { value: "1.5" } });
    choose("When the review fails", "Exit what remains"); choose("When the thesis is invalidated", "Alert only");
    fireEvent.change(screen.getByLabelText("Minimum minutes left to the holding deadline (blank: not checked)"), { target: { value: "45" } });
    fireEvent.change(screen.getByLabelText("Why (10-300 characters)"), { target: { value: "lock a quarter of the risk at each checkpoint " } }); fireEvent.click(screen.getByTestId("mgmt-confirm"));
    expect(btn).toHaveProperty("disabled", true); // 1.5 is above 1: refused before anything is sent
    fireEvent.change(screen.getByLabelText("Minimum minutes left to the holding deadline (blank: not checked)"), { target: { value: "2000" } }); // and minutes above 1440
    fireEvent.change(screen.getByLabelText("Share of the initial risk to lock in (0.01 to 1)"), { target: { value: "0.25" } }); expect(btn).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText("Minimum minutes left to the holding deadline (blank: not checked)"), { target: { value: "45" } }); expect(btn).toHaveProperty("disabled", false);
    fireEvent.click(btn);
  };
  it("APPROVE: the request body is byte-identical to the classic screen's (LOCK_R share, minutes as a number, the version shown)", async () => {
    const classic = serve(); wrap(<ManagementPolicyScreen />); await screen.findByTestId("mgmt-none"); fill();
    await vi.waitFor(() => expect(classic.posts).toHaveLength(1)); cleanup(); vi.unstubAllGlobals();

    const term = serve(); area("/admin/management-policy");
    expect((await screen.findByTestId("mgmt-none")).textContent).toMatch(/Every position is managed by the fixed rules/); expect(screen.getByTestId("mgmt-rules").textContent).toBe("The fixed rules only.");
    fill(); await vi.waitFor(() => expect(term.posts).toHaveLength(1));
    expect(term.posts[0]).toEqual(classic.posts[0]);
    expect(JSON.parse((term.posts[0] as Post).raw)).toEqual({ rules: { onReviewPass: "LOCK_R", lockR: "0.25", onReviewFail: "EXIT_REMAINING", onInvalidation: "ALERT_ONLY", minMinutesLeft: 45 }, note: "lock a quarter of the risk at each checkpoint", expectedVersion: 0 }); // the classic unit test's expectation
    expect((await screen.findByTestId("mgmt-approved")).textContent).toContain(`Version ${MP["approved"].policy.version} is approved`);
    await vi.waitFor(() => expect(screen.getByTestId("mgmt-rules").textContent).toMatch(new RegExp(`^Version ${MP["after"].current.version}: `))); expect(screen.getByTestId("mgmt-approved")).toBeTruthy();
  });
  it("a policy without LOCK_R sends lockR null and blank minutes as null, exactly as the classic screen", async () => {
    const steps = () => { choose("When the review passes", "Stop to the entry"); choose("When the review fails", "Keep the fixed rules"); choose("When the thesis is invalidated", "Exit what remains");
      fireEvent.change(screen.getByLabelText("Why (10-300 characters)"), { target: { value: "breakeven at each checkpoint" } }); fireEvent.click(screen.getByTestId("mgmt-confirm")); fireEvent.click(screen.getByRole("button", { name: "Approve version 1" })); };
    const classic = serve(); wrap(<ManagementPolicyScreen />); await screen.findByTestId("mgmt-none"); steps(); await vi.waitFor(() => expect(classic.posts).toHaveLength(1)); cleanup(); vi.unstubAllGlobals();
    const term = serve(); area("/admin/management-policy"); await screen.findByTestId("mgmt-none"); steps(); await vi.waitFor(() => expect(term.posts).toHaveLength(1));
    expect(term.posts[0]).toEqual(classic.posts[0]); expect(JSON.parse((term.posts[0] as Post).raw).rules).toEqual({ onReviewPass: "BREAKEVEN", lockR: null, onReviewFail: "HOLD_UNDER_RULES", onInvalidation: "EXIT_REMAINING", minMinutesLeft: null });
  });
  it("a configured policy: the rules new positions bind and the history; a stale write is refused (409)", async () => {
    const v = MP["configured"]; const s = serve({}, { "/admin/management-policy": [409, { error: "CONFLICT", message: "x" }] }); s.state.management = v; area("/admin/management-policy");
    expect((await screen.findByTestId("mgmt-rules")).textContent).toMatch(new RegExp(`^Version ${v.current.version}: passed review: `)); expect(screen.queryByTestId("mgmt-none")).toBeNull();
    expect(within(screen.getByRole("table", { name: "Versions" })).getAllByRole("row")).toHaveLength(1 + v.history.length);
    fireEvent.change(screen.getByLabelText("Why (10-300 characters)"), { target: { value: "restate the same policy here" } }); fireEvent.click(screen.getByTestId("mgmt-confirm"));
    fireEvent.click(screen.getByRole("button", { name: `Approve version ${v.current.version + 1}` }));
    expect((await screen.findByTestId("mgmt-error")).textContent).toBe("Not approved: the policy changed since this page loaded. Reload it and decide again.");
  });
});
