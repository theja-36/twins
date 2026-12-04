// @vitest-environment jsdom
/**
 * TRADER · Decision detail (terminal /decisions/[id]). The fetch double returns what the relay returns: every GET body is parsed by the STRICT relay schema the BFF applies
 * (synthetic FIXTURE data shaped like the verified views; the paper records are e2e/fixtures/paper.sample.json). Every write is captured and compared, byte for byte after the
 * idempotency key is normalised, with what the CLASSIC components (DecisionActions, ExecutionPanel) send for the same steps.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RELAY_RESPONSE_SCHEMAS } from "@/bff/schemas";
import { DecisionActions as ClassicActions } from "@/components/decisions/DecisionActions";
import { ExecutionPanel as ClassicExecution } from "@/components/decisions/ExecutionPanel";
import { DecisionDetail } from "./DecisionDetail";
import { DecisionExecution } from "./DecisionExecution";
import { DecideActions } from "../approvals/DecideActions";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/decisions", useSearchParams: () => new URLSearchParams() }));

const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, T = "2031-01-06T04:30:00.000Z", FUTURE = new Date(Date.now() + 3 * 3600_000).toISOString();
const prov = (o: Record<string, unknown> = {}) => ({ candidateId: ID(1), candidateSource: "INDEPENDENT", dataSource: "FIXTURE", researchPackageId: ID(9), researchPackageSha256: "a".repeat(64), confidenceAssessmentId: null, riskAssessmentId: null, simulationId: null, ...o });
const expl = (o: Record<string, unknown> = {}) => ({ headline: "Breakout qualified", supporting: ["Trend agrees"], missing: ["No volume data"], contradictory: [], riskRestrictions: ["Loss cap applies"], sizeRestriction: "Limited by loss cap", expiry: "Next session", reassess: ["If the stop moves"], invalidatedBy: [], reasons: [{ code: "SETUP_CONFIRMED", category: "SETUP", detail: "Confirmed" }], restrictions: [], whatWouldChange: ["A failed confirmation"], provenance: prov(), ...o });
const dec = (n: number, o: Record<string, unknown> = {}) => ({ id: ID(n), accountId: ID(2), candidateId: ID(1), outcome: "QUALIFIED", workflowState: "PENDING", explanation: expl(), stopLossValidation: { ruleVersion: "v1", result: "VALID", reasonCode: null, detail: null }, permittedSize: { lots: 2, quantity: 100, maxLossAtStop: "1250.50", riskPerLot: "625.25", grossExposure: "10050.00", sizeMultiplier: 1, binding: "LOSS_CAP" }, evidenceRefs: [], versions: {}, validFrom: T, validUntil: FUTURE, supersedesId: null, createdAt: T, invalidated: null, simulationId: null, riskAssessmentId: null, ...o });
const detail = (o: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ decision: dec(500, o), events: [{ fromState: null, toState: "PENDING", actor: "decision-cycle", reason: null, at: T }], approval: null, watching: false, ...extra });
const cand = { id: ID(1), source: "INDEPENDENT", state: "READY_FOR_DECISION", stateReason: null, supersededBy: null, underlying: "ACME", exchange: "NSE", setup: "BREAKOUT_LONG", side: "BUY", entryKind: "at", entryLow: 100, entryHigh: 100, stopLoss: 98, targets: [104, 108], strike: null, optionType: null, expiry: null, rankScore: 0.7, dataSource: "FIXTURE", createdAt: T, expiresAt: T, lastValidatedAt: null, researchAttempts: 1 };
const PREVIEW = { decisionId: ID(500), mode: "PAPER", simulated: true, approved: true, invalidated: false, expired: false, executionEnabled: true, instrument: "ACME", exchange: "NSE", side: "BUY", quantity: "100", lots: 4, orderType: "MARKET", maxLossAtStop: "1000.00", slippageBps: 5, maxPriceAgeSeconds: 60, fillFraction: 1, priceSource: { name: "file-last-price", dataSource: "FIXTURE" }, requestState: null };
const PAPER = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/paper.sample.json"), "utf8")) as Record<string, unknown>;
const schema = (k: string) => RELAY_RESPONSE_SCHEMAS[k]!;

interface Post { url: string; body: Record<string, unknown> }
type Reply = { status: number; json: unknown };
interface Serve { detail?: unknown; status?: Record<string, number>; orders?: unknown[]; positions?: unknown[]; post?: Reply[]; preview?: unknown }
function serve(o: Serve = {}) {
  const posts: Post[] = [], urls: string[] = []; let i = 0;
  const json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    urls.push(url);
    if (init.method === "POST") {
      posts.push({ url, body: JSON.parse(init.body ?? "{}") as Record<string, unknown> });
      const r = (o.post ?? [{ status: 200, json: { decisionId: ID(500), status: "APPROVED" } }])[Math.min(i++, (o.post?.length ?? 1) - 1)]!;
      return json(r.status, r.json);
    }
    const p = new URL(url, "http://x").pathname.replace("/api/session", "");
    for (const [k, s] of Object.entries(o.status ?? {})) if (p.includes(k)) return json(s, { error: s === 404 ? "NOT_FOUND" : s === 403 ? "FORBIDDEN" : "INTERNAL", message: s === 500 ? "The decision service did not answer." : "x" });
    if (/^\/decisions\/[0-9a-f-]{36}\/execution-preview$/.test(p)) return json(200, schema("decisions.executionPreview").parse(o.preview ?? PREVIEW));
    if (/^\/decisions\/[0-9a-f-]{36}\/comparables$/.test(p)) return json(200, schema("decisions.comparables").parse({ decisionId: ID(500), comparables: { state: "AVAILABLE", version: "v1", verdict: "SUPPORTIVE", patterns: ["pattern:a"], summary: "One prior breakout", note: "refs only" } }));
    if (/^\/decisions\/[0-9a-f-]{36}$/.test(p)) return json(200, schema("decisions.get").parse(o.detail ?? detail()));
    if (/^\/opportunities\/candidates\/[0-9a-f-]{36}$/.test(p)) return json(200, schema("opportunities.candidate").parse({ candidate: cand, lifecycle: [], evidence: [], research: { status: null, packageId: null, packageVersion: null, assessment: null } }));
    if (p === "/execution/orders") return json(200, schema("orders.list").parse({ orders: o.orders ?? PAPER["orders"] }));
    if (p === "/execution/positions") return json(200, schema("positions.list").parse({ positions: o.positions ?? [PAPER["positionClosed"]] }));
    return json(404, { error: "NOT_FOUND", message: "x" });
  }));
  return { posts, urls };
}
const mount = (ui: ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{ui}</QueryClientProvider>);
const page = (role: "TRADER" | "ADMIN" = "TRADER") => mount(<DecisionDetail id={ID(500)} role={role} />);
const btn = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
/** The body with the idempotency key replaced by a marker, after checking it has the minted form. */
const norm = (p: Post) => { const b = { ...p.body }; if ("idempotencyKey" in b) { expect(String(b["idempotencyKey"])).toMatch(/^ui-[A-Za-z0-9-]{8,}$/); b["idempotencyKey"] = "<key>"; } return { url: p.url, body: b, raw: JSON.stringify(b) }; };

beforeAll(() => { HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); }; HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); }; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Decision detail (terminal): render and states", () => {
  it("shows the stored explanation, the verdict apart from the workflow state, the trade, size, stop-loss validation, timeline and the paper-only notes", async () => {
    serve(); page();
    expect(await screen.findByText("Breakout qualified")).toBeTruthy();
    expect(screen.getByText("QUALIFIED")).toBeTruthy(); expect(screen.getAllByText("PENDING").length).toBeGreaterThan(0);
    expect(screen.getByText("Trend agrees")).toBeTruthy(); expect(screen.getByText("No volume data")).toBeTruthy(); expect(screen.getByText("Loss cap applies")).toBeTruthy();
    expect(await screen.findByText("ACME")).toBeTruthy(); // the trade, from its candidate
    expect(screen.getByRole("group", { name: "Size and risk as recorded" }).textContent).toMatch(/2 lot\(s\)/);
    expect(screen.getByRole("table", { name: "Decision timeline" })).toBeTruthy();
    expect(screen.getByTestId("paper-note").textContent).toMatch(/never places a broker order/);
    expect(screen.getAllByText("Paper trading").length).toBeGreaterThan(0); // the mode pill
    expect(screen.getAllByText(/Contains test data/).length).toBeGreaterThan(0); // FIXTURE provenance labelled
    expect(screen.queryByTestId("execution-panel")).toBeNull(); // not approved: no order panel
  });
  it("not found (404), not available (403) and a failed read (500, with Try again) are distinct states and render no data", async () => {
    serve({ status: { "/decisions/": 404 } }); page(); expect(await screen.findByText("Decision not found")).toBeTruthy(); expect(screen.getByText(/does not exist, or it is not yours/)).toBeTruthy(); expect(screen.queryByText("Why this outcome")).toBeNull(); cleanup(); vi.unstubAllGlobals();
    serve({ status: { "/decisions/": 403 } }); page(); expect(await screen.findByText("This decision is not available to you.")).toBeTruthy(); expect(screen.queryByText("Why this outcome")).toBeNull(); cleanup(); vi.unstubAllGlobals();
    serve({ status: { "/decisions/": 500 } }); page(); expect(await screen.findByText(/did not answer/)).toBeTruthy(); expect(btn("Try again")).toBeTruthy();
  });
  it("links go only where the role may go: a trader gets Decision history, the candidate and (when provenance links it) the research", async () => {
    serve(); page("TRADER"); await screen.findByText("Breakout qualified");
    expect(screen.getByRole("link", { name: "← Decision history" }).getAttribute("href")).toBe("/decisions");
    expect(screen.getByRole("link", { name: "Candidate detail" }).getAttribute("href")).toBe(`/opportunities/${ID(1)}`);
    expect(screen.getByRole("link", { name: "Research workspace" }).getAttribute("href")).toBe(`/research/${ID(1)}`);
    cleanup(); vi.unstubAllGlobals();
    serve({ detail: detail({ explanation: expl({ provenance: prov({ candidateId: ID(2) }) }) }) }); page("TRADER"); await screen.findByText("Breakout qualified");
    expect(screen.queryByRole("link", { name: "Research workspace" })).toBeNull(); // a provenance naming another candidate is not a link
    cleanup(); vi.unstubAllGlobals();
    serve(); page("ADMIN"); await screen.findByText("Breakout qualified"); // the server blocks an ADMIN before this renders; even so no private list is linked
    expect(screen.queryByRole("link", { name: /Decision history|Approval Center/ })).toBeNull();
  });
  it("the tabs show paper activity from the API's decision filter, comparables only when asked, and provenance", async () => {
    const { urls } = serve(); page(); await screen.findByText("Breakout qualified");
    fireEvent.click(screen.getByRole("tab", { name: "Paper activity" }));
    expect(within(await screen.findByRole("table", { name: "Linked paper orders" })).getAllByRole("row")).toHaveLength(4);
    expect(urls).toContain(`/api/session/execution/orders?decisionId=${ID(500)}&limit=200`); expect(urls.some((u) => u.startsWith(`/api/session/execution/positions?decisionId=${ID(500)}`))).toBe(true);
    expect(screen.getByRole("table", { name: "Paper outcome of this decision" })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Comparables" })); expect(urls.some((u) => u.includes("comparables"))).toBe(false);
    fireEvent.click(btn("Load comparables")); expect(await screen.findByText("One prior breakout")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Provenance" })); expect(screen.getByText(ID(9))).toBeTruthy();
  });
});

describe("Decision detail (terminal): FE-07, the progress states what the records say", () => {
  const step = async (n: number) => (await screen.findByTestId(`step-${n}`)).textContent ?? "";
  it("a closed linked position shows its realised result; nothing says 'outcome link not verified'", async () => {
    serve({ detail: detail({ workflowState: "APPROVED" }, { approval: { action: "APPROVE", at: T } }) }); page();
    await waitFor(async () => expect(await step(5)).toMatch(/^closed \(simulated\): realised .*6,746\.40.*stop hit$/i));
    expect(await step(4)).toMatch(/entry order filled \(simulated\)/);
    expect(document.body.textContent).not.toMatch(/outcome link not verified/);
  });
  it("an open position is current; no position yet is stated; a failed read is stated, never guessed", async () => {
    serve({ detail: detail({ workflowState: "APPROVED" }), positions: [PAPER["positionOpenVariant"]] }); page();
    await waitFor(async () => expect(await step(5)).toMatch(/1 open \(simulated\); the outcome is not final/)); cleanup(); vi.unstubAllGlobals();
    serve({ detail: detail({ workflowState: "APPROVED" }), orders: [], positions: [] }); page();
    await waitFor(async () => expect(await step(5)).toBe("no paper position was opened from this decision")); expect(await step(4)).toBe("none yet: request it in the rail"); cleanup(); vi.unstubAllGlobals();
    serve({ status: { "/execution/positions": 500 } }); page();
    await waitFor(async () => expect(await step(5)).toMatch(/^linked positions could not be read/));
  });
});

/* ── writes: approve / reject / cancel (DecideActions, reused from the approvals area) ─────────────────────── */
type Subject = { id: string; workflowState: string; outcome: string; validUntil: string; invalidated?: unknown };
async function decide(verb: "Approve for paper" | "Reject" | "Cancel approval", confirm: string, reason?: string) {
  fireEvent.click(await screen.findByRole("button", { name: verb }));
  if (reason !== undefined) fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: reason } });
  fireEvent.click(btn(confirm));
  await screen.findByTestId("action-done");
}
async function bodies(ui: ReactElement, run: () => Promise<void>, post: Reply[]) { const s = serve({ post }); mount(ui); await run(); const out = s.posts.map(norm); cleanup(); vi.unstubAllGlobals(); return out; }

describe("Decision detail (terminal): approve, reject and cancel send exactly the classic request", () => {
  const P: Subject = { id: ID(500), workflowState: "PENDING", outcome: "QUALIFIED", validUntil: FUTURE }, A: Subject = { ...P, workflowState: "APPROVED" };
  it("approve: confirmation required, a keyed body only, the same as classic", async () => {
    const s = serve(); page(); fireEvent.click(await screen.findByRole("button", { name: "Approve for paper" })); expect(s.posts).toHaveLength(0);
    expect(screen.getByText(/does not place any order/)).toBeTruthy(); fireEvent.click(btn("Confirm approval"));
    expect((await screen.findByTestId("action-done")).textContent).toBe("Approved. No paper order has been requested yet.");
    expect(s.posts).toHaveLength(1); const t = norm(s.posts[0]!); expect(t.url).toBe(`/api/session/decisions/${ID(500)}/approve`); expect(t.body).toEqual({ idempotencyKey: "<key>" });
    cleanup(); vi.unstubAllGlobals();
    const classic = await bodies(<ClassicActions d={P} />, () => decide("Approve for paper", "Confirm approval"), [{ status: 200, json: { decisionId: ID(500), status: "APPROVED" } }]);
    expect(classic.map((c) => [c.url, c.raw])).toEqual([[t.url, t.raw]]);
  });
  it("reject: a 5 to 300 character reason, trimmed; the same body as classic", async () => {
    const term = await bodies(<DecideActions d={P} />, async () => { fireEvent.click(await screen.findByRole("button", { name: "Reject" })); fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: "abc" } }); expect(btn("Confirm rejection").disabled).toBe(true); fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: "  stop too wide for my loss cap  " } }); fireEvent.click(btn("Confirm rejection")); await screen.findByTestId("action-done"); }, [{ status: 200, json: { decisionId: ID(500), status: "REJECTED" } }]);
    expect(term).toHaveLength(1); expect(term[0]!.url).toBe(`/api/session/decisions/${ID(500)}/reject`); expect(term[0]!.body).toEqual({ idempotencyKey: "<key>", reason: "stop too wide for my loss cap" });
    const classic = await bodies(<ClassicActions d={P} />, () => decide("Reject", "Confirm rejection", "  stop too wide for my loss cap  "), [{ status: 200, json: { decisionId: ID(500), status: "REJECTED" } }]);
    expect(classic.map((c) => [c.url, c.raw])).toEqual(term.map((c) => [c.url, c.raw]));
  });
  it("cancel (withdraw an approval): a reason and no key, as classic", async () => {
    const reply = [{ status: 200, json: { decisionId: ID(500), result: "INVALIDATED" } }];
    const term = await bodies(<DecideActions d={A} />, () => decide("Cancel approval", "Confirm withdrawal", "market gapped overnight"), reply);
    expect(term[0]!.url).toBe(`/api/session/decisions/${ID(500)}/cancel`); expect(term[0]!.body).toEqual({ reason: "market gapped overnight" });
    const classic = await bodies(<ClassicActions d={A} />, () => decide("Cancel approval", "Confirm withdrawal", "market gapped overnight"), reply);
    expect(classic.map((c) => [c.url, c.raw])).toEqual(term.map((c) => [c.url, c.raw]));
  });
  it("a refusal (expired) is the server's conflict, nothing claims success, and the retry reuses the same key", async () => {
    const s = serve({ post: [{ status: 409, json: { error: "CONFLICT", message: "decision is EXPIRED", reasons: [], state: "EXPIRED" } }, { status: 409, json: { error: "CONFLICT", message: "decision is EXPIRED", reasons: [], state: "EXPIRED" } }] }); page();
    fireEvent.click(await screen.findByRole("button", { name: "Approve for paper" })); fireEvent.click(btn("Confirm approval"));
    await waitFor(() => expect(screen.getAllByRole("alert").length).toBeGreaterThan(0)); expect(screen.queryByTestId("action-done")).toBeNull();
    await waitFor(() => expect(btn("Confirm approval").disabled).toBe(false)); fireEvent.click(btn("Confirm approval"));
    await waitFor(() => expect(s.posts).toHaveLength(2)); expect(s.posts[1]!.body["idempotencyKey"]).toBe(s.posts[0]!.body["idempotencyKey"]);
  });
});

/* ── writes: the paper order (DecisionExecution vs the classic ExecutionPanel) ─────────────────────── */
const FILLED = { status: 200, json: { decisionId: ID(500), mode: "PAPER", simulated: true, status: "FILLED", requestId: ID(500), orderId: ID(500), duplicate: false, filledQuantity: "100" } };
const OPEN = (reason: string) => ({ status: 200, json: { decisionId: ID(500), mode: "PAPER", simulated: true, status: "ORDER_OPEN", requestId: ID(500), orderId: ID(500), duplicate: false, filledQuantity: "0", reason } });
const D = { id: ID(500), workflowState: "APPROVED" };
async function order(kind: "Market" | "Limit" | "Stop", fill: Record<string, string> = {}) {
  await screen.findByTestId("execution-preview"); fireEvent.click(btn("Request paper order"));
  fireEvent.click(screen.getByRole("radio", { name: new RegExp(`^${kind}:`) }));
  for (const [l, v] of Object.entries(fill)) fireEvent.change(screen.getByLabelText(l), { target: { value: v } });
  fireEvent.click(btn("Confirm paper order")); await screen.findByTestId("execution-done");
}

describe("Decision detail (terminal): the paper order sends exactly the classic request", () => {
  it("appears only for an approved, valid decision, inside the page, labelled paper", async () => {
    serve({ detail: detail({ workflowState: "APPROVED" }) }); page(); expect(await screen.findByTestId("execution-panel")).toBeTruthy(); expect(screen.getByText(/never sent to a broker/)).toBeTruthy(); cleanup(); vi.unstubAllGlobals();
    serve({ detail: detail({ workflowState: "APPROVED", invalidated: { reasonCode: "NEWER_DECISION", at: T } }) }); page(); await screen.findByText("Breakout qualified"); expect(screen.queryByTestId("execution-panel")).toBeNull();
  });
  for (const [name, kind, fill, reply] of [
    ["market: the key only", "Market", {}, FILLED],
    ["limit: the key and limitPrice (trimmed)", "Limit", { "Limit price": " 99.5 " }, OPEN("price has not reached the limit")],
    ["stop: the key, stopPrice and limitPrice (trimmed)", "Stop", { "Trigger price": " 101.50 ", "Limit after the trigger": " 102 " }, OPEN("price has not reached the stop trigger")],
  ] as const) {
    it(`${name}; byte-identical to classic and worded the same`, async () => {
      const term = await bodies(<DecisionExecution d={D} />, async () => { await order(kind, fill); }, [reply]);
      const classic = await bodies(<ClassicExecution d={D} />, async () => { await order(kind, fill); }, [reply]);
      expect(term).toHaveLength(1); expect(term[0]!.url).toBe(`/api/session/decisions/${ID(500)}/execute`);
      expect(classic.map((c) => [c.url, c.raw])).toEqual(term.map((c) => [c.url, c.raw]));
      expect(Object.keys(term[0]!.body)).toEqual(kind === "Market" ? ["idempotencyKey"] : kind === "Limit" ? ["idempotencyKey", "limitPrice"] : ["idempotencyKey", "limitPrice", "stopPrice"]); // the hook's own field order
    });
  }
  it("the classic validation: a stop needs a trigger and a limit, a buy limit at or above the trigger; a disabled confirm sends nothing", async () => {
    const s = serve({ post: [OPEN("price has not reached the stop trigger")] }); mount(<DecisionExecution d={D} />);
    await screen.findByTestId("execution-preview"); fireEvent.click(btn("Request paper order")); fireEvent.click(screen.getByRole("radio", { name: /^Stop:/ }));
    expect(btn("Confirm paper order").disabled).toBe(true); expect(screen.getByTestId("stop-limit-needed").textContent).toBe("A stop entry needs a limit price.");
    for (const bad of ["abc", "-5", "0", "1e3", "101.123456789"]) { fireEvent.change(screen.getByLabelText("Trigger price"), { target: { value: bad } }); expect(btn("Confirm paper order").disabled, bad).toBe(true); }
    fireEvent.change(screen.getByLabelText("Trigger price"), { target: { value: "101.50" } }); expect(btn("Confirm paper order").disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Limit after the trigger"), { target: { value: "101" } }); expect(btn("Confirm paper order").disabled).toBe(true); expect(screen.getByText("For a buy, the limit must be at or above the trigger.")).toBeTruthy();
    fireEvent.click(btn("Confirm paper order")); expect(s.posts).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Limit after the trigger"), { target: { value: "102" } }); expect(btn("Confirm paper order").disabled).toBe(false);
    fireEvent.click(btn("Confirm paper order")); expect((await screen.findByTestId("execution-done")).textContent).toMatch(/waiting \(simulated\): the price has not reached your trigger/);
    expect(s.posts[0]!.body).toEqual({ idempotencyKey: s.posts[0]!.body["idempotencyKey"], stopPrice: "101.50", limitPrice: "102" });
  });
  it("for a SELL the limit must be at or below the trigger", async () => {
    serve({ preview: { ...PREVIEW, side: "SELL" } }); mount(<DecisionExecution d={D} />);
    await screen.findByTestId("execution-preview"); fireEvent.click(btn("Request paper order")); fireEvent.click(screen.getByRole("radio", { name: /^Stop:/ }));
    fireEvent.change(screen.getByLabelText("Trigger price"), { target: { value: "99" } }); fireEvent.change(screen.getByLabelText("Limit after the trigger"), { target: { value: "99.5" } });
    expect(btn("Confirm paper order").disabled).toBe(true); expect(screen.getByText("For a sell, the limit must be at or below the trigger.")).toBeTruthy();
  });
  it("a refusal keeps the dialog open with the reason and the classic hint; the retry reuses the same key", async () => {
    const s = serve({ post: [{ status: 422, json: { error: "RISK_BLOCKED", message: "paper execution was refused", reasons: ["stop_entry_within_plan"] } }, { status: 422, json: { error: "RISK_BLOCKED", message: "paper execution was refused", reasons: [] } }] }); mount(<DecisionExecution d={D} />);
    await screen.findByTestId("execution-preview"); fireEvent.click(btn("Request paper order")); fireEvent.click(screen.getByRole("radio", { name: /^Stop:/ }));
    fireEvent.change(screen.getByLabelText("Trigger price"), { target: { value: "150" } }); fireEvent.change(screen.getByLabelText("Limit after the trigger"), { target: { value: "151" } }); fireEvent.click(btn("Confirm paper order"));
    expect((await screen.findAllByRole("alert"))[0]!.textContent).toMatch(/Refused by a safety check.*outside the approved plan, or the limit is missing/); expect(screen.queryByTestId("execution-done")).toBeNull();
    await waitFor(() => expect(btn("Confirm paper order").disabled).toBe(false)); fireEvent.click(btn("Confirm paper order"));
    await waitFor(() => expect(s.posts).toHaveLength(2)); expect(s.posts[1]!.body["idempotencyKey"]).toBe(s.posts[0]!.body["idempotencyKey"]);
  });
  it("a double click sends one request", async () => {
    let release: (r: Response) => void = () => undefined;
    const f = vi.fn(async (_u: string, init: { method?: string } = {}) => (init.method === "POST" ? new Promise<Response>((r) => { release = r; }) : new Response(JSON.stringify(schema("decisions.executionPreview").parse(PREVIEW)), { status: 200 }))); vi.stubGlobal("fetch", f);
    mount(<DecisionExecution d={D} />); await screen.findByTestId("execution-preview"); fireEvent.click(btn("Request paper order")); const b = btn("Confirm paper order"); fireEvent.click(b); fireEvent.click(b);
    await waitFor(() => expect(f.mock.calls.filter((c) => c[1]?.method === "POST")).toHaveLength(1)); release(new Response(JSON.stringify(FILLED.json), { status: 200 })); expect((await screen.findByTestId("execution-done")).textContent).toMatch(/Filled \(simulated\)/);
  });
});
