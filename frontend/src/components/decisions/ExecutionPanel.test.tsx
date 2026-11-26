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
});
