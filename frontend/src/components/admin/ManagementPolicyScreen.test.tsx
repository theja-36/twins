// @vitest-environment jsdom
/**
 * Phase 9 step 38 (EX-06, RE-06): the Management policy screen, over the REAL route output (e2e/fixtures/managementPolicy.sample.json, captured by tests/integration/trading/managementPolicy.test.ts)
 * parsed by the STRICT relay schema; the write is checked against the strict body schema.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApproveManagementBody, ApproveManagementRelay, ManagementPolicyRelay } from "@/bff/schemas.managementPolicy";
import { ManagementPolicyScreen } from "./ManagementPolicyScreen";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
const S = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/managementPolicy.sample.json"), "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
function serve(view: unknown, post: { status: number; body?: unknown } = { status: 201 }) {
  const posts: unknown[] = []; let now = view;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    if (init?.method === "POST") { const b = ApproveManagementBody.parse(JSON.parse(String(init.body))); posts.push(b); if (post.status === 201) { now = S["after"]; return json(201, ApproveManagementRelay.parse(S["approved"])); } return json(post.status, post.body); }
    if (new URL(input, "http://x").pathname === "/api/session/admin/management-policy") return json(200, ManagementPolicyRelay.parse(now));
    return json(404, { error: "NOT_FOUND", message: "x" });
  }));
  return { posts };
}
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ManagementPolicyScreen /></QueryClientProvider>);
const choose = (group: string, label: string) => fireEvent.click(within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", { name: label }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Management policy (EX-06, RE-06)", () => {
  it("NO version: says the fixed rules manage every position; approving needs every choice, a valid share for LOCK_R, a reason and the tick; it sends the version shown (0)", async () => {
    const { posts } = serve(S["none"]); mount();
    expect((await screen.findByTestId("mgmt-none")).textContent).toMatch(/Every position is managed by the fixed rules/); expect(screen.getByTestId("mgmt-rules").textContent).toBe("The fixed rules only.");
    const btn = screen.getByRole("button", { name: "Approve version 1" }); expect(btn).toHaveProperty("disabled", true);
    choose("When the review passes", "Lock in part of the risk"); fireEvent.change(screen.getByLabelText("Share of the initial risk to lock in (0.01 to 1)"), { target: { value: "1.5" } });
    choose("When the review fails", "Exit what remains"); choose("When the thesis is invalidated", "Alert only");
    fireEvent.change(screen.getByLabelText("Minimum minutes left to the holding deadline (blank: not checked)"), { target: { value: "45" } });
    fireEvent.change(screen.getByLabelText("Why (10-300 characters)"), { target: { value: "lock a quarter of the risk at each checkpoint" } }); fireEvent.click(screen.getByTestId("mgmt-confirm"));
    expect(btn).toHaveProperty("disabled", true); // 1.5 is above 1: refused before anything is sent
    fireEvent.change(screen.getByLabelText("Share of the initial risk to lock in (0.01 to 1)"), { target: { value: "0.25" } }); expect(btn).toHaveProperty("disabled", false);
    fireEvent.click(btn); await vi.waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ rules: { onReviewPass: "LOCK_R", lockR: "0.25", onReviewFail: "EXIT_REMAINING", onInvalidation: "ALERT_ONLY", minMinutesLeft: 45 }, note: "lock a quarter of the risk at each checkpoint", expectedVersion: 0 });
    expect((await screen.findByTestId("mgmt-approved")).textContent).toContain(`Version ${S["approved"].policy.version} is approved`);
    await vi.waitFor(() => expect(screen.getByTestId("mgmt-rules").textContent).toMatch(new RegExp(`^Version ${S["after"].current.version}: `))); expect(screen.getByTestId("mgmt-approved")).toBeTruthy(); // re-read, and the confirmation stays
  });
  it("a configured policy: the rules new positions bind and the history; a stale write says the policy changed meanwhile", async () => {
    const v = S["configured"]; serve(v, { status: 409, body: { error: "CONFLICT", message: "the policy changed since you read it: nothing was written", details: ["concurrent_change"] } }); mount();
    expect((await screen.findByTestId("mgmt-rules")).textContent).toMatch(new RegExp(`^Version ${v.current.version}: passed review: `)); expect(screen.queryByTestId("mgmt-none")).toBeNull();
    expect(within(screen.getByRole("table", { name: "Versions" })).getAllByRole("row")).toHaveLength(1 + v.history.length);
    fireEvent.change(screen.getByLabelText("Why (10-300 characters)"), { target: { value: "restate the same policy here" } }); fireEvent.click(screen.getByTestId("mgmt-confirm"));
    fireEvent.click(screen.getByRole("button", { name: `Approve version ${v.current.version + 1}` }));
    expect((await screen.findByTestId("mgmt-error")).textContent).toBe("Not approved: the policy changed since this page loaded. Reload it and decide again.");
  });
});
