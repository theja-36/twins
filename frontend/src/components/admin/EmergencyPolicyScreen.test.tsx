// @vitest-environment jsdom
/**
 * Phase 9 step 37 (EX-12): the Emergency policy screen. The fetch double returns what the relay returns: the REAL route output (e2e/fixtures/emergencyPolicy.sample.json, captured by
 * tests/integration/trading/emergencyPolicy.test.ts) parsed by the STRICT relay schema; the write is checked against the strict body schema.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApprovePolicyBody, ApprovePolicyRelay, EmergencyPolicyRelay } from "@/bff/schemas.emergencyPolicy";
import { EmergencyPolicyScreen } from "./EmergencyPolicyScreen";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
const S = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/emergencyPolicy.sample.json"), "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
function serve(view: unknown, post: { status: number; body?: unknown } = { status: 201 }) {
  const posts: unknown[] = []; let now = view; // after an accepted write the server answers with the new version, as the real route does
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    if (init?.method === "POST") { const b = ApprovePolicyBody.parse(JSON.parse(String(init.body))); posts.push(b); if (post.status === 201) { now = S["configured"]; return json(201, ApprovePolicyRelay.parse(S["approved"])); } return json(post.status, post.body); }
    if (new URL(input, "http://x").pathname === "/api/session/admin/emergency-policy") return json(200, EmergencyPolicyRelay.parse(now));
    return json(404, { error: "NOT_FOUND", message: "x" });
  }));
  return { posts };
}
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><EmergencyPolicyScreen /></QueryClientProvider>);
const choose = (mode: string, action: string) => fireEvent.click(within(screen.getByRole("radiogroup", { name: mode })).getByRole("radio", { name: action }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Emergency policy (EX-12)", () => {
  it("NO policy: says nothing is changed in an emergency, every mode shows 'nothing is changed', and the kill switch state", async () => {
    serve(S["missing"]); mount();
    expect((await screen.findByTestId("emergency-missing")).textContent).toMatch(/In an emergency TWINS changes nothing: each open position keeps its own stop, targets and time exits/);
    for (const m of ["KILL_SWITCH", "DAILY_LOSS_HALT", "DRAWDOWN_HALT"]) expect(screen.getByTestId(`emergency-action-${m}`).textContent).toBe("nothing is changed (no policy)");
    expect(screen.getByTestId("emergency-kill-switch").textContent).toBe("Kill switch: ON.");
    expect(screen.getByRole("button", { name: "Approve version 1" })).toHaveProperty("disabled", true);
  });
  it("approving needs an action for EVERY mode, a reason and the confirmation; it sends the version it showed (0 when none)", async () => {
    const { posts } = serve(S["missing"]); mount(); await screen.findByTestId("emergency-missing");
    const btn = screen.getByRole("button", { name: "Approve version 1" });
    choose("Kill switch on", "Close every open position"); choose("A trader's daily-loss halt", "Leave protection as it is");
    fireEvent.change(screen.getByLabelText("Why (10-300 characters)"), { target: { value: "close everything when the kill switch is on" } }); fireEvent.click(screen.getByTestId("emergency-confirm"));
    expect(btn).toHaveProperty("disabled", true); // the drawdown halt has no action yet: a partial policy cannot be sent
    choose("A trader's drawdown halt", "Stop to breakeven (in profit only)"); expect(btn).toHaveProperty("disabled", false);
    fireEvent.click(btn); await vi.waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ actions: { KILL_SWITCH: "CLOSE_ALL", DAILY_LOSS_HALT: "LEAVE_PROTECTION", DRAWDOWN_HALT: "TIGHTEN_TO_BREAKEVEN" }, note: "close everything when the kill switch is on", expectedVersion: 0 });
    expect((await screen.findByTestId("emergency-approved")).textContent).toContain(`Version ${S["approved"].policy.version} is in force`);
    await vi.waitFor(() => expect(screen.getByTestId("emergency-action-KILL_SWITCH").textContent).toBe("Close every open position")); // the page re-reads the policy in force...
    expect(screen.getByTestId("emergency-approved")).toBeTruthy(); expect(screen.queryByTestId("emergency-missing")).toBeNull(); // ...and the confirmation stays
  });
  it("a configured policy: what each mode does, the version history; a stale write says the policy changed meanwhile", async () => {
    const v = S["configured"]; serve(v, { status: 409, body: { error: "CONFLICT", message: "the policy changed since you read it: nothing was written", details: ["concurrent_change"] } }); mount();
    expect((await screen.findByTestId("emergency-action-KILL_SWITCH")).textContent).toBe("Close every open position");
    expect(screen.getByTestId("emergency-action-DRAWDOWN_HALT").textContent).toBe("Stop to breakeven (in profit only)");
    expect(screen.queryByTestId("emergency-missing")).toBeNull();
    const t = screen.getByRole("table", { name: "Versions" }); expect(within(t).getAllByRole("row")).toHaveLength(1 + v.history.length);
    const btn = screen.getByRole("button", { name: `Approve version ${v.current.version + 1}` });
    fireEvent.change(screen.getByLabelText("Why (10-300 characters)"), { target: { value: "keep the same policy, reason restated" } }); fireEvent.click(screen.getByTestId("emergency-confirm")); fireEvent.click(btn);
    expect((await screen.findByTestId("emergency-error")).textContent).toBe("Not approved: the policy changed since this page loaded. Reload it and decide again.");
  });
});
