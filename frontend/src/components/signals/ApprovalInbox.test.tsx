// @vitest-environment jsdom
/** 26 Nov 2026: the trader's approval inbox panel. The fetch double stands in for the relay; every value is SYNTHETIC. Shown items are marked viewed once; approving needs a second, explicit
 *  confirmation and sends only the card's fingerprint; rejecting needs a reason; a server refusal is shown as such; external channels read "not connected", never "sent". */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApprovalInbox } from "./ApprovalInbox";

const NID = "11111111-1111-4111-8111-111111111111", DID = "22222222-2222-4222-8222-222222222222", FP = "c".repeat(64), FUTURE = new Date(Date.now() + 3 * 3600_000).toISOString(), T = "2026-11-27T09:00:00.000Z";
const CARD = { contractVersion: "approval-card-v1", decisionId: DID, candidateId: "33333333-3333-4333-8333-333333333333", title: "BUY NIFTY (PAPER)", lines: ["entry 24400, stop 24300"], permittedSize: { lots: 1, quantity: 75, maxLossAtStop: "7500.00", grossExposure: "1830000.00" }, stopLoss: 24300, targets: [24550, 24650], validUntil: FUTURE, actions: ["APPROVE", "REJECT"], mode: "PAPER", notice: "Simulated.", evidenceRefs: [] };
const item = (o: Record<string, unknown> = {}) => ({ id: NID, kind: "APPROVAL_REQUEST", decisionId: DID, title: "BUY NIFTY (PAPER)", card: CARD, fingerprint: FP, engineVersion: "trader-notify-v1", status: "DELIVERED", outcome: null, expiresAt: FUTURE, createdAt: T, viewedAt: null, acknowledgedAt: null, closedAt: null,
  deliveries: [{ channel: "IN_APP", attempt: 1, outcome: "DELIVERED", errorCode: null, nextRetryAt: null, at: T }, { channel: "TELEGRAM_BOT", attempt: 1, outcome: "SKIPPED_NOT_CONFIGURED", errorCode: "CHANNEL_NOT_CONFIGURED", nextRetryAt: null, at: T }], ...o });
function serve(items: unknown[], answer: (url: string, body: unknown) => { status: number; body: unknown } = () => ({ status: 200, body: { notificationId: NID, decisionId: DID, status: "APPROVED" } })) {
  const seen: Array<{ url: string; method: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : undefined; seen.push({ url, method: init.method ?? "GET", body });
    if ((init.method ?? "GET") === "GET") return new Response(JSON.stringify({ items }), { status: 200 });
    if (url.endsWith("/viewed") || url.endsWith("/acknowledged")) return new Response(JSON.stringify({ id: NID, result: "UPDATED" }), { status: 200 });
    const a = answer(url, body); return new Response(JSON.stringify(a.body), { status: a.status });
  }));
  return seen;
}
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ApprovalInbox /></QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Approval inbox panel", () => {
  it("shows the card's size, stop, targets and loss at the stop, and how it was delivered; a new item is marked viewed once", async () => {
    const seen = serve([item()]); wrap();
    const card = await screen.findByTestId("inbox-item");
    expect(card.textContent).toContain("1 lot(s) · 75 units"); expect(card.textContent).toContain("24300"); expect(card.textContent).toContain("24550, 24650"); expect(card.textContent).toContain("7500.00");
    expect(screen.getByTestId("inbox-deliveries").textContent).toMatch(/In TWINS: delivered.*Telegram: not connected/);
    expect(screen.getByTestId("inbox-deliveries").textContent).not.toMatch(/Telegram: sent/);
    await waitFor(() => expect(seen.filter((s) => s.url.endsWith("/viewed"))).toHaveLength(1));
    expect(seen[0]!.url).toBe("/api/session/inbox?open=true&limit=50");
  });
  it("approving needs a second, explicit confirmation and sends only the fingerprint", async () => {
    const seen = serve([item({ status: "VIEWED" })]); wrap();
    fireEvent.click(await screen.findByRole("button", { name: "Approve…" }));
    expect(seen.some((s) => s.url.endsWith("/approve"))).toBe(false);
    expect(screen.getByTestId("inbox-confirm").textContent).toMatch(/at most 7500\.00 lost at the stop/);
    fireEvent.click(screen.getByRole("button", { name: "Confirm approval" }));
    await waitFor(() => expect(seen.filter((s) => s.url.endsWith("/approve"))).toHaveLength(1));
    const a = seen.find((s) => s.url.endsWith("/approve"))!; expect(a.url).toBe(`/api/session/inbox/${NID}/approve`); expect(a.method).toBe("POST"); expect(a.body).toEqual({ fingerprint: FP });
  });
  it("rejecting needs a reason of at least 5 characters", async () => {
    const seen = serve([item({ status: "VIEWED" })]); wrap();
    fireEvent.click(await screen.findByRole("button", { name: "Reject…" }));
    const btn = screen.getByRole("button", { name: "Reject" }) as HTMLButtonElement; expect(btn.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Why are you rejecting it/), { target: { value: "not my setup" } }); expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    await waitFor(() => expect(seen.find((s) => s.url.endsWith("/reject"))?.body).toEqual({ fingerprint: FP, reason: "not my setup" }));
  });
  it("a server refusal is shown as the server worded it; nothing claims success", async () => {
    serve([item({ status: "VIEWED" })], () => ({ status: 409, body: { error: "VERSION_CHANGED", state: "VERSION_CHANGED", message: "The recommendation changed or was withdrawn after it was sent to you. Nothing was approved.", reasons: [] } })); wrap();
    fireEvent.click(await screen.findByRole("button", { name: "Approve…" })); fireEvent.click(screen.getByRole("button", { name: "Confirm approval" }));
    expect((await screen.findByTestId("inbox-error")).textContent).toMatch(/changed or was withdrawn.*Nothing was approved/);
  });
  it("a closed item shows its outcome and offers no action", async () => {
    serve([item({ status: "ACTIONED", outcome: "APPROVED", closedAt: T, viewedAt: T })]); wrap();
    expect((await screen.findByTestId("inbox-outcome")).textContent).toContain("You approved it");
    expect(screen.queryByRole("button", { name: "Approve…" })).toBeNull(); expect(screen.queryByRole("button", { name: "Reject…" })).toBeNull();
  });
});
