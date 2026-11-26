// @vitest-environment jsdom
/** Stage 09.7: the approve / reject / cancel UI. The fetch double stands in for the BFF write relay; every state (confirm, validation, pending, success, conflict, failure) and the idempotency-key reuse are asserted. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DecisionActions } from "./DecisionActions";
import { approvalBody, newIdempotencyKey, refusalCopy } from "@/api/approvalHooks";
import { ApiError } from "@/state/dataState";

const D = "00000000-0000-4000-8000-000000000500", base: { id: string; workflowState: string; outcome: string; validUntil: string; invalidated?: unknown } = { id: D, workflowState: "PENDING", outcome: "QUALIFIED", validUntil: "2031-01-07 10:00 IST" };
interface Call { url: string; body: Record<string, string> }
function serve(replies: Array<{ status: number; json: unknown }>) {
  const calls: Call[] = []; let i = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { body?: string }) => { calls.push({ url, body: JSON.parse(init.body ?? "{}") }); const r = replies[Math.min(i++, replies.length - 1)]!; return new Response(JSON.stringify(r.json), { status: r.status }); }));
  return calls;
}
const wrap = (d = base) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}><DecisionActions d={d} /></QueryClientProvider>);
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("DecisionActions", () => {
  it("shows only the actions the state allows", () => {
    wrap(); expect(screen.getByRole("button", { name: "Approve for paper" })).toBeTruthy(); expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy(); expect(screen.queryByRole("button", { name: "Cancel approval" })).toBeNull(); cleanup();
    wrap({ ...base, workflowState: "APPROVED" }); expect(screen.getByRole("button", { name: "Cancel approval" })).toBeTruthy(); expect(screen.queryByRole("button", { name: "Approve for paper" })).toBeNull(); cleanup();
    wrap({ ...base, workflowState: "REJECTED" }); expect(screen.queryAllByRole("button")).toHaveLength(0); expect(screen.getByText(/No action is available/)).toBeTruthy(); cleanup();
    wrap({ ...base, workflowState: "APPROVED", invalidated: { reasonCode: "CANCELLED_BY_OWNER" } }); expect(screen.queryAllByRole("button")).toHaveLength(0); expect(screen.getByText(/withdrawn \(invalidated\)/)).toBeTruthy(); cleanup();
    wrap({ ...base, outcome: "REJECTED_BY_RISK" }); expect(screen.queryByRole("button", { name: "Approve for paper" })).toBeNull(); expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy();
  });
  it("approve needs an explicit confirmation, sends a keyed body with no user field, and reports success without claiming an order", async () => {
    const calls = serve([{ status: 200, json: { decisionId: D, status: "APPROVED" } }]); wrap();
    fireEvent.click(screen.getByRole("button", { name: "Approve for paper" })); expect(calls).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Confirm approval" }));
    expect(await screen.findByTestId("action-done")).toBeTruthy(); expect(screen.getByTestId("action-done").textContent).toMatch(/No paper order has been requested/);
    expect(calls).toHaveLength(1); expect(calls[0]!.url).toBe(`/api/session/decisions/${D}/approve`); expect(Object.keys(calls[0]!.body)).toEqual(["idempotencyKey"]); expect(calls[0]!.body["idempotencyKey"]).toMatch(/^ui-[A-Za-z0-9-]{8,}$/);
  });
  it("reject needs a reason of 5 to 300 characters before the confirm button works", async () => {
    const calls = serve([{ status: 200, json: { decisionId: D, status: "REJECTED" } }]); wrap();
    fireEvent.click(screen.getByRole("button", { name: "Reject" })); const ok = screen.getByRole("button", { name: "Confirm rejection" }) as HTMLButtonElement;
    expect(ok.disabled).toBe(true); fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "no" } }); expect(ok.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "  stop too wide for my loss cap  " } }); expect(ok.disabled).toBe(false); fireEvent.click(ok);
    expect(await screen.findByTestId("action-done")).toBeTruthy(); expect(calls[0]!.body["reason"]).toBe("stop too wide for my loss cap");
  });
  it("a conflict keeps the dialog open with a clear message and a retry reuses the SAME idempotency key", async () => {
    const calls = serve([{ status: 409, json: { error: "REVALIDATION_FAILED", message: "risk", reasons: ["DAILY_LOSS_LIMIT"] } }, { status: 409, json: { error: "REVALIDATION_FAILED", message: "risk", reasons: ["DAILY_LOSS_LIMIT"] } }]); wrap();
    fireEvent.click(screen.getByRole("button", { name: "Approve for paper" })); fireEvent.click(screen.getByRole("button", { name: "Confirm approval" }));
    expect((await screen.findAllByRole("alert"))[0]!.textContent).toMatch(/Risk re-check failed.*DAILY_LOSS_LIMIT/); expect(screen.queryByTestId("action-done")).toBeNull();
    await waitFor(() => expect((screen.getByRole("button", { name: "Confirm approval" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Confirm approval" })); await waitFor(() => expect(calls).toHaveLength(2)); expect(calls[1]!.body["idempotencyKey"]).toBe(calls[0]!.body["idempotencyKey"]);
  });
  it("a double click while the request is in flight sends one request and the button is busy", async () => {
    let release: (r: Response) => void = () => undefined; const f = vi.fn(() => new Promise<Response>((r) => { release = r; })); vi.stubGlobal("fetch", f); wrap();
    fireEvent.click(screen.getByRole("button", { name: "Approve for paper" })); const b = screen.getByRole("button", { name: "Confirm approval" });
    fireEvent.click(b); fireEvent.click(b); await waitFor(() => expect(screen.getByRole("button", { name: "Working…" }).getAttribute("aria-busy")).toBe("true")); expect(f).toHaveBeenCalledTimes(1);
    release(new Response(JSON.stringify({ decisionId: D, status: "APPROVED" }), { status: 200 })); expect(await screen.findByTestId("action-done")).toBeTruthy();
  });
  it("cancel withdraws an approval with a required reason and no idempotency key", async () => {
    const calls = serve([{ status: 200, json: { decisionId: D, result: "INVALIDATED" } }]); wrap({ ...base, workflowState: "APPROVED" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel approval" })); fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "market gapped overnight" } }); fireEvent.click(screen.getByRole("button", { name: "Confirm withdrawal" }));
    expect((await screen.findByTestId("action-done")).textContent).toMatch(/withdrawn/); expect(calls[0]!.url).toBe(`/api/session/decisions/${D}/cancel`); expect(calls[0]!.body).toEqual({ reason: "market gapped overnight" });
  });
});

describe("approval helpers", () => {
  it("mints distinct, valid keys and builds exact bodies", () => {
    const a = newIdempotencyKey(), b = newIdempotencyKey(); expect(a).not.toBe(b); expect(a).toMatch(/^[A-Za-z0-9_.:-]{8,128}$/);
    expect(approvalBody({ id: D, verb: "approve", idempotencyKey: a })).toEqual({ idempotencyKey: a }); expect(approvalBody({ id: D, verb: "cancel", idempotencyKey: a, reason: "because" })).toEqual({ reason: "because" });
  });
  it("maps every backend refusal code and transport failure to honest copy", () => {
    for (const c of ["NOT_PENDING", "ALREADY_ACTIONED", "EXPIRED", "NOT_QUALIFIED", "REVALIDATION_FAILED"]) expect(refusalCopy(new ApiError(409, c, "m")).tone).toBe("conflict");
    expect(refusalCopy(new ApiError(422, "VALIDATION", "m")).tone).toBe("validation"); expect(refusalCopy(new ApiError(403, "FORBIDDEN", "m")).title).toBe("Session check failed");
    expect(refusalCopy(new ApiError(429, "X", "m")).title).toBe("Too many attempts"); expect(refusalCopy(new ApiError(401, "UNAUTHENTICATED", "m")).title).toBe("Signed out"); expect(refusalCopy(new Error("x")).tone).toBe("failure");
  });
});
