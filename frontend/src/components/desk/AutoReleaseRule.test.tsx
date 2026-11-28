// @vitest-environment jsdom
/** Phase 10 step 42 (0100): the administrator's auto-release rule card. It shows the rule in force; a change is sent only with a reason and the confirmation, carries the version shown, and a stale write is explained; it renders nothing for someone the server refuses. SYNTHETIC values. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApproveAutoReleaseBody, ApproveAutoReleaseRelay, AutoReleaseRelay } from "@/bff/schemas.autoRules";
import { AutoReleaseRule } from "./AutoReleaseRule";

const C1 = "00000000-0000-4000-8000-0000000000a1";
const OFF = { version: "auto-release-v1", strengthModel: "confidence-strength-v1", status: "OFF", current: null, history: [], recent: [], notes: ["A signal at or above the minimum strength reaches traders without your manual review."] };
const ON = { ...OFF, status: "ON", current: { version: 1, enabled: true, minStrength: 85, approvedAt: "2031-01-06T04:00:00.000Z", approvedByMe: true, note: "release at 85 and above" },
  recent: [{ candidateId: C1, underlying: "AAA", source: "TELEGRAM", side: "BUY", strength: 88, minStrength: 85, ruleVersion: 1, releasedAt: "2031-01-06T05:00:00.000Z" }] };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function serve(get: { status: number; body: unknown }, post?: { status: number; body: unknown }, after?: { status: number; body: unknown }) {
  const sent: Array<{ url: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const r = init?.method === "POST" ? (sent.push({ url, body: JSON.parse(init.body ?? "null") }), post!) : sent.length && after ? after : get;
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  }));
  return sent;
}
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><AutoReleaseRule /></QueryClientProvider>);

describe("the administrator's automatic release rule", () => {
  it("off: says every signal waits; turning it on at 85 needs a reason and the confirmation, and sends exactly the rule and the version seen (0)", async () => {
    expect(AutoReleaseRelay.safeParse(OFF).success).toBe(true);
    const answer = { rule: ON.current, version: "auto-release-v1" }; expect(ApproveAutoReleaseRelay.safeParse(answer).success).toBe(true);
    const sent = serve({ status: 200, body: OFF }, { status: 201, body: answer }, { status: 200, body: ON }); wrap();
    expect((await screen.findByTestId("auto-release-fold")).textContent).toMatch(/Automatic release: off \(every signal waits for your review\)/);
    expect(screen.getByTestId("auto-release-current").textContent).toMatch(/No rule yet/);
    expect((screen.getByLabelText("Minimum strength (1-100)") as HTMLInputElement).value).toBe("85");
    fireEvent.click(screen.getByTestId("auto-release-on"));
    const save = screen.getByRole("button", { name: "Save as version 1" }); expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Why (10-300 characters)"), { target: { value: "owner asked for 85 and above" } });
    expect((save as HTMLButtonElement).disabled).toBe(true); // the confirmation is still missing
    fireEvent.click(screen.getByTestId("auto-release-confirm")); expect((save as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(save);
    expect((await screen.findByTestId("auto-release-saved")).textContent).toMatch(/version 1, on at 85 and above/);
    expect(sent).toEqual([{ url: "/api/session/admin/auto-release", body: { enabled: true, minStrength: 85, note: "owner asked for 85 and above", expectedVersion: 0 } }]);
    expect(ApproveAutoReleaseBody.safeParse(sent[0]!.body).success).toBe(true);
    await waitFor(() => expect(screen.getByTestId("auto-release-current").textContent).toMatch(/version 1, on at 85/)); // refreshed: the form started afresh for version 2...
    expect(screen.getByRole("button", { name: "Save as version 2" })).toBeTruthy(); expect(screen.getByTestId("auto-release-saved").textContent).toMatch(/version 1/); // ...the confirmation stays
  });
  it("on: shows the rule in force and the signals it released; an out-of-range minimum cannot be sent; a stale write is explained", async () => {
    expect(AutoReleaseRelay.safeParse(ON).success).toBe(true);
    serve({ status: 200, body: ON }, { status: 409, body: { error: "CONFLICT", message: "the rule changed since you read it: nothing was written", reasons: ["concurrent_change"] } }); wrap();
    expect((await screen.findByTestId("auto-release-fold")).textContent).toMatch(/on, strength 85 and above/);
    expect(screen.getByTestId("auto-release-current").textContent).toMatch(/version 1, on at 85 and above.*\(by you\).*release at 85 and above/);
    expect(screen.getByLabelText("Signals released automatically").textContent).toMatch(/AAA.*buy.*strength 88 ≥ 85.*rule v1/);
    fireEvent.change(screen.getByLabelText("Minimum strength (1-100)"), { target: { value: "101" } });
    fireEvent.change(screen.getByLabelText("Why (10-300 characters)"), { target: { value: "raising the bar for a week" } }); fireEvent.click(screen.getByTestId("auto-release-confirm"));
    const save = screen.getByRole("button", { name: "Save as version 2" }) as HTMLButtonElement; expect(save.disabled).toBe(true); expect(screen.getByText("a whole number from 1 to 100")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Minimum strength (1-100)"), { target: { value: "90" } }); expect(save.disabled).toBe(false); fireEvent.click(save);
    expect((await screen.findByTestId("auto-release-error")).textContent).toMatch(/the rule changed since this page loaded/);
  });
  it("renders nothing for someone the server refuses (403)", async () => {
    serve({ status: 403, body: { error: "FORBIDDEN", message: "not permitted" } }); const { container } = wrap();
    await new Promise((r) => setTimeout(r, 30)); expect(container.textContent).toBe("");
  });
});
