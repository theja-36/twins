// @vitest-environment jsdom
/** Phase 8 step 10 (GR-05): the administrator's approval before distribution. The panel sends exactly one decision (and the stated reason) for one candidate; refusals are explained in words; it renders nothing for someone the server refuses. SYNTHETIC values. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReviewBody, ReviewQueueRelay, ReviewRelay } from "@/bff/schemas.adminReview";
import { AdminReviewQueue } from "./AdminReviewQueue";

const C1 = "00000000-0000-4000-8000-0000000000a1", C2 = "00000000-0000-4000-8000-0000000000a2", ADMIN = "00000000-0000-4000-8000-0000000000ad", R1 = "00000000-0000-4000-8000-0000000000f1";
const cand = (id: string, o: Record<string, unknown> = {}) => ({ candidateId: id, source: "INDEPENDENT", state: "READY_FOR_DECISION", underlying: "AAA", exchange: "NSE", side: "BUY", setup: "BREAKOUT_LONG", entryLow: 107.75, entryHigh: 107.75, stopLoss: 106.8, targets: [109.25, 109.65], rankScore: 0.71, dataSource: "FIXTURE", createdAt: "2031-01-06T05:00:00.000Z", expiresAt: "2031-01-06T09:00:00.000Z", ...o });
const QUEUE = { mode: "required", pending: [cand(C1), cand(C2, { underlying: "BBB", side: "SELL", source: "ADMIN_IDEA", dataSource: "LIVE" })], reviewed: [{ reviewId: R1, candidateId: "00000000-0000-4000-8000-0000000000a0", decision: "REJECTED", reason: "stop inside the noise", reviewedBy: ADMIN, reviewedAt: "2031-01-06T04:00:00.000Z", candidateState: "READY_FOR_DECISION", candidateSource: "TELEGRAM", candidate: null }], note: "No candidate reaches any trader until you approve it. A rejection withholds it from every trader. A review is final." };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
/** `after`: what the queue returns once a review was sent (the server no longer lists a reviewed candidate). */
function serve(post: { status: number; body: unknown }, get: { status: number; body: unknown } = { status: 200, body: QUEUE }, after?: { status: number; body: unknown }) {
  const sent: Array<{ url: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const r = init?.method === "POST" ? (sent.push({ url, body: JSON.parse(init.body ?? "null") }), post) : sent.length && after ? after : get;
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  }));
  return sent;
}
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><AdminReviewQueue /></QueryClientProvider>);

describe("the administrator's approval before distribution", () => {
  it("lists the waiting candidates (open while any waits) with origin, side, levels and fixture provenance; approving sends exactly the decision for that candidate", async () => {
    expect(ReviewQueueRelay.safeParse(QUEUE).success).toBe(true);
    const answer = { state: "APPLIED", reviewId: R1, candidateId: C1, decision: "APPROVED", note: "Approved. The distribution step offers it to each trader whose own policy allows it." };
    expect(ReviewRelay.safeParse(answer).success).toBe(true);
    const sent = serve({ status: 200, body: answer }, undefined, { status: 200, body: { ...QUEUE, pending: [QUEUE.pending[1]], reviewed: [{ ...QUEUE.reviewed[0], reviewId: R1, candidateId: C1, decision: "APPROVED", reason: null, candidate: QUEUE.pending[0] }, QUEUE.reviewed[0]] } }); wrap();
    const fold = await screen.findByTestId("review-fold");
    expect(fold.hasAttribute("open")).toBe(true); expect(screen.getByText(/2 waiting/)).toBeTruthy();
    const rows = screen.getAllByTestId("review-row"); expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toMatch(/AAA.*Buy.*FIXTURE.*entry 107\.75.*stop 106\.8/); expect(rows[1]!.textContent).toMatch(/BBB.*Administrator.*Sell/); expect(rows[1]!.textContent).not.toMatch(/FIXTURE/);
    fireEvent.click(screen.getAllByRole("button", { name: "Approve for distribution" })[0]!);
    expect((await screen.findByTestId("review-done")).textContent).toMatch(/^AAA: approved\. Approved\./);
    expect(sent).toEqual([{ url: `/api/session/admin/opportunities/${C1}/review`, body: { decision: "APPROVED" } }]);
    expect(ReviewBody.safeParse(sent[0]!.body).success).toBe(true);
    // the queue refreshes and no longer lists the reviewed candidate: its row is gone, the confirmation stays
    await waitFor(() => expect(screen.getAllByTestId("review-row")).toHaveLength(1));
    expect(screen.getByTestId("review-done").textContent).toMatch(/^AAA: approved/);
    expect(screen.getByText(/Recent reviews \(2\)/)).toBeTruthy();
  });
  it("a rejection asks for a reason first (nothing sent without one) and sends it; a refusal is explained in words", async () => {
    const sent = serve({ status: 409, body: { error: "CONFLICT", message: "refused", reasons: ["ALREADY_REVIEWED"] } }); wrap();
    await screen.findByTestId("review-fold");
    fireEvent.click(screen.getAllByRole("button", { name: "Reject…" })[1]!);
    fireEvent.click(screen.getByRole("button", { name: "Reject for every trader" }));
    expect(screen.getByRole("alert").textContent).toMatch(/at least 5 characters/); expect(sent).toEqual([]);
    fireEvent.change(screen.getByLabelText("Why should it reach no trader?"), { target: { value: "  duplicates an open idea  " } });
    fireEvent.click(screen.getByRole("button", { name: "Reject for every trader" }));
    await screen.findByTestId("review-refused");
    expect(sent).toEqual([{ url: `/api/session/admin/opportunities/${C2}/review`, body: { decision: "REJECTED", reason: "duplicates an open idea" } }]);
    expect(ReviewBody.safeParse(sent[0]!.body).success).toBe(true);
    expect(screen.getByTestId("review-refused").textContent).toMatch(/BBB: not recorded\. This candidate already has a review\. A review is final/);
  });
  it("the safety refusal is explained; an empty queue says so and stays folded; the gate-off mode is labelled", async () => {
    serve({ status: 409, body: { error: "CONFLICT", message: "refused", reasons: ["safety_refused"] } }); wrap();
    await screen.findByTestId("review-fold");
    fireEvent.click(screen.getAllByRole("button", { name: "Approve for distribution" })[0]!);
    expect((await screen.findByTestId("review-refused")).textContent).toMatch(/safety state refuses new approvals now.*A rejection is still possible/);
    cleanup(); vi.unstubAllGlobals();
    serve({ status: 200, body: {} }, { status: 200, body: { ...QUEUE, mode: "off", pending: [], reviewed: [], note: "The approval gate is OFF." } }); wrap();
    const fold = await screen.findByTestId("review-fold");
    expect(fold.hasAttribute("open")).toBe(false); expect(screen.getByText(/nothing waiting \(gate off\)/)).toBeTruthy(); expect(screen.getByText("No candidate is waiting for your review.")).toBeTruthy();
  });
  it("renders nothing for a trader or an administrator the server refuses (403), and says so when the queue fails otherwise", async () => {
    serve({ status: 200, body: {} }, { status: 403, body: { error: "FORBIDDEN", message: "not permitted", reasons: [] } });
    const { container } = wrap();
    await waitFor(() => expect((fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 20)); expect(container.textContent).toBe("");
    cleanup(); vi.unstubAllGlobals();
    serve({ status: 200, body: {} }, { status: 503, body: { error: "DEPENDENCY_UNAVAILABLE", message: "down", reasons: [] } }); wrap();
    expect((await screen.findByRole("alert")).textContent).toMatch(/could not be loaded/);
  });
});
