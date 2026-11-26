// @vitest-environment jsdom
/** Stage 09.9: the manage-position panel. The fetch double stands in for the BFF; bodies, confirmation, states and error copy are asserted. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ManagePositionPanel } from "./ManagePositionPanel";
import { reasonText, tradeError } from "@/api/tradeHooks";
import { ApiError } from "@/state/dataState";
import type { PaperPositionT } from "@/api/controlTypes";

const ID = "00000000-0000-4000-8000-000000000600";
const POS = { id: ID, accountId: ID, decisionId: ID, instrument: "INDCO2", exchange: "NSE", side: "BUY", quantity: "50", initialQuantity: "50", avgEntryPrice: "100.50", initialStop: "95", stopLoss: "95", targets: ["110"], realizedPnl: "0", realizedCosts: "0", status: "OPEN", exitReason: null, openedAt: "2026-11-13T10:00:00.000Z", closedAt: null, mark: null, unrealizedPnl: null } as unknown as PaperPositionT;
interface Post { url: string; body: Record<string, unknown> }
function serve(replies: Array<{ status: number; json: unknown }>) { const posts: Post[] = []; let i = 0; vi.stubGlobal("fetch", vi.fn(async (url: string, init: { body?: string } = {}) => { posts.push({ url, body: JSON.parse(init.body ?? "{}") }); const r = replies[Math.min(i++, replies.length - 1)]!; return new Response(JSON.stringify(r.json), { status: r.status }); })); return posts; }
const wrap = (p = POS) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}><ManagePositionPanel p={p} orders={[]} onFills={() => undefined} onEvents={() => undefined} onClose={() => undefined} /></QueryClientProvider>);
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const EXIT_OK = { mode: "PAPER", simulated: true, positionId: ID, orderId: ID, status: "FILLED", quantity: "50", filledQuantity: "50", duplicate: false, positionStatus: "CLOSED", remainingQuantity: "0", price: { value: "101", source: "FIXTURE" } };

describe("ManagePositionPanel", () => {
  it("shows realised and unrealised apart, says when there is no fresh price, and labels a mark with its source", () => {
    wrap(); expect(screen.getByText(/no fresh price: no mark, no unrealised figure/)).toBeTruthy(); cleanup();
    wrap({ ...POS, mark: { price: "101", asOf: "2026-11-13T10:00:00.000Z", source: "FIXTURE" }, unrealizedPnl: "25.00" } as PaperPositionT); expect(screen.getByText(/marked at 101/)).toBeTruthy(); expect(screen.getAllByText(/FIXTURE/).length).toBeGreaterThan(0);
  });
  it("a closed position offers no action", () => { wrap({ ...POS, status: "CLOSED", quantity: "0" } as PaperPositionT); expect(screen.queryByRole("button", { name: "Exit all" })).toBeNull(); expect(screen.getByText(/cannot be exited again/)).toBeTruthy(); });
  it("exit all asks to confirm, then sends ONLY an idempotency key", async () => {
    const posts = serve([{ status: 200, json: EXIT_OK }]); wrap(); fireEvent.click(screen.getByRole("button", { name: "Exit all" })); expect(posts).toHaveLength(0); fireEvent.click(screen.getByRole("button", { name: "Confirm exit" }));
    expect((await screen.findByTestId("manage-done")).textContent).toMatch(/Exit filled \(simulated\)\. Reference price 101\.00 \(FIXTURE\), before slippage and fees.*closed/); expect(posts[0]!.url).toBe(`/api/session/execution/positions/${ID}/exit`); expect(Object.keys(posts[0]!.body)).toEqual(["idempotencyKey"]);
  });
  it("a partial exit needs a valid decimal before anything is sent, and then sends the quantity as a string", async () => {
    const posts = serve([{ status: 200, json: { ...EXIT_OK, quantity: "20", positionStatus: "OPEN", remainingQuantity: "30" } }]); wrap(); fireEvent.click(screen.getByRole("button", { name: "Exit part" })); const ok = screen.getByRole("button", { name: "Confirm exit" }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText("Quantity to exit"), { target: { value: "-3" } }); expect(ok.disabled).toBe(true); fireEvent.change(screen.getByLabelText("Quantity to exit"), { target: { value: "20" } }); expect(ok.disabled).toBe(false); fireEvent.click(ok);
    expect((await screen.findByTestId("manage-done")).textContent).toMatch(/30 remain open/); expect(posts[0]!.body["quantity"]).toBe("20"); expect(typeof posts[0]!.body["quantity"]).toBe("string");
  });
  it("a refusal stays in the dialog with plain language and a retry reuses the same key; a double click sends once", async () => {
    const posts = serve([{ status: 422, json: { error: "VALIDATION", message: "x", reasons: ["quantity_not_whole_lots"] } }, { status: 422, json: { error: "VALIDATION", message: "x", reasons: ["quantity_not_whole_lots"] } }]); wrap();
    fireEvent.click(screen.getByRole("button", { name: "Exit part" })); fireEvent.change(screen.getByLabelText("Quantity to exit"), { target: { value: "15" } }); const ok = screen.getByRole("button", { name: "Confirm exit" }); fireEvent.click(ok); fireEvent.click(ok);
    expect((await screen.findAllByRole("alert"))[0]!.textContent).toMatch(/whole number of lots/); expect(posts).toHaveLength(1); await waitFor(() => expect((screen.getByRole("button", { name: "Confirm exit" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Confirm exit" })); await waitFor(() => expect(posts).toHaveLength(2)); expect(posts[1]!.body["idempotencyKey"]).toBe(posts[0]!.body["idempotencyKey"]);
  });
  it("tighten stop sends a decimal string; error copy covers price, conflict and validation", async () => {
    const posts = serve([{ status: 200, json: { mode: "PAPER", simulated: true, positionId: ID, stopLoss: "99", previousStopLoss: "95", changed: true } }]); wrap(); fireEvent.click(screen.getByRole("button", { name: "Tighten stop" })); fireEvent.change(screen.getByLabelText("New stop-loss"), { target: { value: "99" } }); fireEvent.click(screen.getByRole("button", { name: "Confirm new stop" }));
    expect((await screen.findByTestId("manage-done")).textContent).toMatch(/Stop moved from 95\.00 to 99\.00/); expect(posts[0]!.body).toEqual({ stopLoss: "99" });
    expect(tradeError(new ApiError(409, "STALE_DATA", "m", ["no usable price: NO_PRICE"])).title).toBe("No fresh price"); expect(tradeError(new ApiError(409, "CONFLICT", "m", ["position_closed"])).detail).toMatch(/already closed/); expect(tradeError(new ApiError(422, "VALIDATION", "m", [])).kind).toBe("validation"); expect(reasonText("a_stop_can_only_be_tightened")).toMatch(/closer to the price/);
  });
});
