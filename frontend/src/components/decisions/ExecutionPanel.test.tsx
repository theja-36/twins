// @vitest-environment jsdom
/** Stage 09.8: the explicit paper-order panel. The fetch double stands in for the BFF; every state and the strict request body are asserted. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExecutionPanel } from "./ExecutionPanel";

const D = "00000000-0000-4000-8000-000000000500";
const PREVIEW = { decisionId: D, mode: "PAPER", simulated: true, approved: true, invalidated: false, expired: false, executionEnabled: true, instrument: "ACME", exchange: "NSE", side: "BUY", quantity: "100", lots: 4, orderType: "MARKET", maxLossAtStop: "1000.00", slippageBps: 5, maxPriceAgeSeconds: 60, fillFraction: 1, priceSource: { name: "file-last-price", dataSource: "FIXTURE" }, requestState: null };
interface Post { url: string; body: Record<string, unknown> }
function serve(post: Array<{ status: number; json: unknown }>, preview: unknown = PREVIEW) {
  const posts: Post[] = []; let i = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    if (init.method === "POST") { posts.push({ url, body: JSON.parse(init.body ?? "{}") }); const r = post[Math.min(i++, post.length - 1)]!; return new Response(JSON.stringify(r.json), { status: r.status }); }
    return new Response(JSON.stringify(preview), { status: 200 });
  }));
  return posts;
}
const wrap = (d: { id: string; workflowState: string; invalidated?: unknown } = { id: D, workflowState: "APPROVED" }) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}><ExecutionPanel d={d} /></QueryClientProvider>);
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("ExecutionPanel", () => {
  it("renders nothing unless the decision is approved and not invalidated", () => {
    serve([]); const a = wrap({ id: D, workflowState: "PENDING" }); expect(a.container.textContent).toBe(""); a.unmount();
    const b = wrap({ id: D, workflowState: "APPROVED", invalidated: { reasonCode: "X" } }); expect(b.container.textContent).toBe("");
  });
  it("shows the preview with the price assumption and its FIXTURE label, and sends nothing until confirmed", async () => {
    const posts = serve([]); wrap();
    expect(await screen.findByTestId("execution-preview")).toBeTruthy(); expect(screen.getByText("ACME")).toBeTruthy(); expect(screen.getByText(/MARKET \(simulated\)/)).toBeTruthy(); expect(screen.getByText("FIXTURE")).toBeTruthy(); expect(screen.getByText(/5 bps entry slippage/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Request paper order" })); expect(posts).toHaveLength(0); expect(screen.getByRole("button", { name: "Confirm paper order" })).toBeTruthy();
  });
  it("confirm sends ONLY an idempotency key and reports a fill as simulated", async () => {
    const posts = serve([{ status: 200, json: { decisionId: D, mode: "PAPER", simulated: true, status: "FILLED", requestId: D, orderId: D, duplicate: false, filledQuantity: "100" } }]); wrap();
    await screen.findByTestId("execution-preview"); fireEvent.click(screen.getByRole("button", { name: "Request paper order" })); fireEvent.click(screen.getByRole("button", { name: "Confirm paper order" }));
    expect((await screen.findByTestId("execution-done")).textContent).toMatch(/Filled \(simulated\)/); expect(posts).toHaveLength(1); expect(posts[0]!.url).toBe(`/api/session/decisions/${D}/execute`); expect(Object.keys(posts[0]!.body)).toEqual(["idempotencyKey"]);
  });
  it("an open, unfilled order is reported honestly (no price invented)", async () => {
    serve([{ status: 200, json: { decisionId: D, mode: "PAPER", simulated: true, status: "ORDER_OPEN", requestId: D, orderId: D, duplicate: false, filledQuantity: "0", reason: "no usable price: NO_PROVIDER" } }]); wrap();
    await screen.findByTestId("execution-preview"); fireEvent.click(screen.getByRole("button", { name: "Request paper order" })); fireEvent.click(screen.getByRole("button", { name: "Confirm paper order" }));
    expect((await screen.findByTestId("execution-done")).textContent).toMatch(/NOT filled.*no price was invented/);
  });
  it("a refusal keeps the dialog open with the reason, and a retry reuses the same key", async () => {
    const posts = serve([{ status: 422, json: { error: "RISK_BLOCKED", message: "paper execution was refused", reasons: ["revalidation:risk_evaluation"] } }, { status: 422, json: { error: "RISK_BLOCKED", message: "paper execution was refused", reasons: [] } }]); wrap();
    await screen.findByTestId("execution-preview"); fireEvent.click(screen.getByRole("button", { name: "Request paper order" })); fireEvent.click(screen.getByRole("button", { name: "Confirm paper order" }));
    expect((await screen.findAllByRole("alert"))[0]!.textContent).toMatch(/Refused by a safety check.*revalidation:risk_evaluation/); expect(screen.queryByTestId("execution-done")).toBeNull();
    await waitFor(() => expect((screen.getByRole("button", { name: "Confirm paper order" }) as HTMLButtonElement).disabled).toBe(false)); fireEvent.click(screen.getByRole("button", { name: "Confirm paper order" })); await waitFor(() => expect(posts).toHaveLength(2)); expect(posts[1]!.body["idempotencyKey"]).toBe(posts[0]!.body["idempotencyKey"]);
  });
  it("a double click sends one request", async () => {
    let release: (r: Response) => void = () => undefined; const f = vi.fn(async (_u: string, init: { method?: string } = {}) => (init.method === "POST" ? new Promise<Response>((r) => { release = r; }) : new Response(JSON.stringify(PREVIEW), { status: 200 }))); vi.stubGlobal("fetch", f); wrap();
    await screen.findByTestId("execution-preview"); fireEvent.click(screen.getByRole("button", { name: "Request paper order" })); const b = screen.getByRole("button", { name: "Confirm paper order" }); fireEvent.click(b); fireEvent.click(b);
    await waitFor(() => expect(f.mock.calls.filter((c) => c[1]?.method === "POST")).toHaveLength(1)); release(new Response(JSON.stringify({ decisionId: D, mode: "PAPER", simulated: true, status: "FILLED", requestId: D, orderId: D, duplicate: false, filledQuantity: "100" }), { status: 200 })); expect(await screen.findByTestId("execution-done")).toBeTruthy();
  });

  // step 45 (stop entries): the trigger, the limit (required since the owner decision of 2 Dec 2026), what is sent, and how a waiting order and a refusal are worded
  const OPEN = (reason: string) => ({ status: 200, json: { decisionId: D, mode: "PAPER", simulated: true, status: "ORDER_OPEN", requestId: D, orderId: D, duplicate: false, filledQuantity: "0", reason } });
  const openStop = async () => { await screen.findByTestId("execution-preview"); fireEvent.click(screen.getByRole("button", { name: "Request paper order" })); fireEvent.click(screen.getByRole("radio", { name: /^Stop:/ })); };
  const confirm = () => screen.getByRole("button", { name: "Confirm paper order" }) as HTMLButtonElement;
  it("a stop entry needs a trigger above zero AND a limit (owner decision 2 Dec 2026): without a limit it cannot be sent, and says so in plain words", async () => {
    const posts = serve([OPEN("price has not reached the stop trigger")]); wrap(); await openStop();
    expect(confirm().disabled).toBe(true); // no trigger yet
    expect(screen.getByTestId("stop-limit-needed").textContent).toBe("A stop entry needs a limit price.");
    for (const bad of ["abc", "-5", "0", "1e3", "101.123456789"]) { fireEvent.change(screen.getByLabelText("Trigger price"), { target: { value: bad } }); expect(confirm().disabled, bad).toBe(true); }
    fireEvent.change(screen.getByLabelText("Trigger price"), { target: { value: " 101.50 " } });
    expect(confirm().disabled).toBe(true); expect(screen.getByTestId("stop-limit-needed").textContent).toBe("A stop entry needs a limit price."); // a valid trigger alone is not enough
    expect(screen.getByLabelText("Limit after the trigger").getAttribute("aria-required")).toBe("true");
    fireEvent.click(confirm()); expect(posts).toHaveLength(0); // a disabled confirm sends nothing
    for (const bad of ["   ", "abc", "0", "-1"]) { fireEvent.change(screen.getByLabelText("Limit after the trigger"), { target: { value: bad } }); expect(confirm().disabled, JSON.stringify(bad)).toBe(true); }
    fireEvent.change(screen.getByLabelText("Limit after the trigger"), { target: { value: " 102 " } }); expect(confirm().disabled).toBe(false); expect(screen.queryByTestId("stop-limit-needed")).toBeNull();
    expect(screen.getByText(/never at the trigger itself/)).toBeTruthy(); expect(screen.getByText(/refused if the price is already at or through the trigger/)).toBeTruthy(); expect(screen.getByText(/a gap beyond the limit does not fill/)).toBeTruthy();
    fireEvent.click(confirm());
    const done = (await screen.findByTestId("execution-done")).textContent ?? "";
    expect(done).toMatch(/waiting \(simulated\): the price has not reached your trigger/); expect(done).toMatch(/Nothing was filled and no price was invented/); expect(done).not.toMatch(/there was no fresh price/);
    expect(posts).toHaveLength(1); expect(posts[0]!.body).toEqual({ idempotencyKey: posts[0]!.body["idempotencyKey"], stopPrice: "101.50", limitPrice: "102" }); expect(Object.keys(posts[0]!.body).sort()).toEqual(["idempotencyKey", "limitPrice", "stopPrice"]);
  });
  it("the server's refusal of a stop entry without a limit (stop_entry_needs_limit) is explained in plain words", async () => {
    serve([{ status: 422, json: { error: "RISK_BLOCKED", message: "paper execution was refused", reasons: ["stop_entry_needs_limit"] } }]); wrap(); await openStop();
    fireEvent.change(screen.getByLabelText("Trigger price"), { target: { value: "101.50" } }); fireEvent.change(screen.getByLabelText("Limit after the trigger"), { target: { value: "102" } }); fireEvent.click(confirm());
    const refusal = (await screen.findAllByRole("alert"))[0]!.textContent ?? "";
    expect(refusal).toMatch(/Refused by a safety check/); expect(refusal).toMatch(/stop_entry_needs_limit/); expect(refusal).toMatch(/A stop entry needs a limit price\. Add a limit between the trigger and the planned entry/);
    expect(screen.queryByTestId("execution-done")).toBeNull();
  });
  it("a stop-limit entry sends the trigger and the limit; a limit on the wrong side of the trigger cannot be sent (buy: at or above it)", async () => {
    const posts = serve([OPEN("the stop was triggered but the price is beyond the limit")]); wrap(); await openStop();
    fireEvent.change(screen.getByLabelText("Trigger price"), { target: { value: "101.50" } });
    fireEvent.change(screen.getByLabelText("Limit after the trigger"), { target: { value: "101" } }); // below the trigger of a BUY
    expect(confirm().disabled).toBe(true); expect(screen.getByText("For a buy, the limit must be at or above the trigger.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Limit after the trigger"), { target: { value: "x" } }); expect(confirm().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Limit after the trigger"), { target: { value: "102" } }); expect(confirm().disabled).toBe(false); expect(screen.queryByText(/the limit must be at or above the trigger/)).toBeNull();
    fireEvent.click(confirm());
    expect((await screen.findByTestId("execution-done")).textContent).toMatch(/the trigger was reached, but the price is beyond your limit\. It fills only at your limit or better/);
    expect(posts[0]!.body).toEqual({ idempotencyKey: posts[0]!.body["idempotencyKey"], stopPrice: "101.50", limitPrice: "102" });
  });
  it("for a SELL the limit must be at or below the trigger", async () => {
    serve([], { ...PREVIEW, side: "SELL" }); wrap(); await openStop();
    fireEvent.change(screen.getByLabelText("Trigger price"), { target: { value: "99" } }); fireEvent.change(screen.getByLabelText("Limit after the trigger"), { target: { value: "99.5" } });
    expect(confirm().disabled).toBe(true); expect(screen.getByText("For a sell, the limit must be at or below the trigger.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Limit after the trigger"), { target: { value: "98.5" } }); expect(confirm().disabled).toBe(false);
  });
  it("a stop entry refused because the price is already through the trigger says so in plain words and creates nothing", async () => {
    const posts = serve([{ status: 422, json: { error: "RISK_BLOCKED", message: "paper execution was refused", reasons: ["stop_trigger_not_yet_reached"] } }]); wrap(); await openStop();
    fireEvent.change(screen.getByLabelText("Trigger price"), { target: { value: "99" } }); fireEvent.change(screen.getByLabelText("Limit after the trigger"), { target: { value: "99.5" } }); fireEvent.click(confirm());
    const refusal = (await screen.findAllByRole("alert"))[0]!.textContent ?? "";
    expect(refusal).toMatch(/Refused by a safety check/); expect(refusal).toMatch(/stop_trigger_not_yet_reached/); expect(refusal).toMatch(/already at or through your trigger/);
    expect(screen.queryByTestId("execution-done")).toBeNull(); expect(posts).toHaveLength(1);
  });
  it("a trigger outside the approved plan is explained; switching back to a market entry sends no price at all", async () => {
    const posts = serve([{ status: 422, json: { error: "RISK_BLOCKED", message: "paper execution was refused", reasons: ["stop_entry_within_plan"] } }, { status: 200, json: { decisionId: D, mode: "PAPER", simulated: true, status: "FILLED", requestId: D, orderId: D, duplicate: false, filledQuantity: "100" } }]); wrap(); await openStop();
    fireEvent.change(screen.getByLabelText("Trigger price"), { target: { value: "150" } }); fireEvent.change(screen.getByLabelText("Limit after the trigger"), { target: { value: "151" } }); fireEvent.click(confirm());
    expect((await screen.findAllByRole("alert"))[0]!.textContent).toMatch(/outside the approved plan, or the limit is missing/);
    await waitFor(() => expect(confirm().disabled).toBe(false)); fireEvent.click(screen.getByRole("radio", { name: /^Market:/ })); fireEvent.click(confirm());
    await waitFor(() => expect(posts).toHaveLength(2)); expect(Object.keys(posts[1]!.body)).toEqual(["idempotencyKey"]);
  });
  it("a resting LIMIT entry is also reported as waiting, and a price seen before the order is said not to count", async () => {
    serve([OPEN("price has not reached the limit")]); const a = wrap();
    await screen.findByTestId("execution-preview"); fireEvent.click(screen.getByRole("button", { name: "Request paper order" })); fireEvent.click(screen.getByRole("radio", { name: /^Limit:/ }));
    fireEvent.change(screen.getByLabelText("Limit price"), { target: { value: "99.5" } }); fireEvent.click(confirm());
    expect((await screen.findByTestId("execution-done")).textContent).toMatch(/waiting \(simulated\): the price has not reached your limit/); a.unmount(); vi.unstubAllGlobals();
    serve([OPEN("the price at the stop trigger was observed before the order was placed")]); wrap(); await openStop();
    fireEvent.change(screen.getByLabelText("Trigger price"), { target: { value: "101.50" } }); fireEvent.change(screen.getByLabelText("Limit after the trigger"), { target: { value: "102" } }); fireEvent.click(confirm());
    expect((await screen.findByTestId("execution-done")).textContent).toMatch(/seen before the order was placed, so it does not count/);
  });
  it("asking again after the entry order expired is not reported as a waiting order or a missing price", async () => {
    serve([OPEN("order is EXPIRED")]); wrap(); await openStop();
    fireEvent.change(screen.getByLabelText("Trigger price"), { target: { value: "101.50" } }); fireEvent.change(screen.getByLabelText("Limit after the trigger"), { target: { value: "102" } }); fireEvent.click(confirm());
    const done = (await screen.findByTestId("execution-done")).textContent ?? "";
    expect(done).toMatch(/No order is open: this decision's entry order has already ended/); expect(done).not.toMatch(/waiting|no fresh price/);
  });
});
