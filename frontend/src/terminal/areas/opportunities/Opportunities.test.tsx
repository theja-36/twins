// @vitest-environment jsdom
/** ADMIN · Opportunities (terminal). The fetch double answers each relay path; writes are captured and compared with what the classic screens send. SYNTHETIC values. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReviewBody, ReviewQueueRelay } from "@/bff/schemas.adminReview";
import { AdminIdeaBody } from "@/bff/schemas.adminIdea";
import { ApproveAutoReleaseBody } from "@/bff/schemas.autoRules";
import { OpportunitiesArea, PATHS } from "./OpportunitiesArea";

const C1 = "00000000-0000-4000-8000-0000000000a1", C2 = "00000000-0000-4000-8000-0000000000a2", NEW = "00000000-0000-4000-8000-0000000000cc";
const cand = (id: string, o: Record<string, unknown> = {}) => ({ id, source: "INDEPENDENT", state: "READY_FOR_DECISION", stateReason: null, supersededBy: null, underlying: "AAA", exchange: "NSE", setup: "BREAKOUT_LONG", side: "BUY", entryKind: "at",
  entryLow: 107.75, entryHigh: 107.75, stopLoss: 106.8, targets: [109.25, 109.65], strike: null, optionType: null, expiry: null, rankScore: 0.71, dataSource: "FIXTURE", createdAt: "2031-01-06T05:00:00.000Z", expiresAt: "2031-01-06T09:00:00.000Z", lastValidatedAt: null, researchAttempts: 0, ...o });
const LIST = { state: "OK", candidates: [cand(C1), cand(C2, { underlying: "BBB", side: "SELL", source: "TELEGRAM", dataSource: "LIVE", state: "IN_RESEARCH" })], note: "" };
const SCANS = { state: "OK", scans: [{ id: "00000000-0000-4000-8000-000000000050", kind: "TECHNICAL_UNIVERSE", slot: "manual-2031-01-06T05:00Z", status: "COMPLETED", dataSource: "LIVE", detectorVersion: "v1", universeSize: 2, candidates: 1, errorKind: null, skipped: [{ underlying: "CCC", reason: "NO_SETUP" }], parameters: {}, startedAt: "2031-01-06T05:00:14.000Z", completedAt: "2031-01-06T05:00:15.000Z" }] };
const DETAIL = { candidate: cand(C1), lifecycle: [{ from: "NEW", to: "READY_FOR_DECISION", reason: "research supportive", at: "2031-01-06T05:10:00.000Z" }],
  evidence: [{ kind: "evidence_balance", supporting: [{ code: "HTF_ALIGNED", note: "higher timeframe aligned" }], contradicting: [{ code: "CORRELATED_OPPOSITE_SIDE", note: "a peer is short" }], neutral: [], missing: ["VOLUME_UNKNOWN"] }, { kind: "spread", medianPct: 0.4 }],
  research: { status: "COMPLETED", packageId: null, packageVersion: 2, assessment: "SUPPORTIVE" } };
const QUEUE = { mode: "required", pending: [{ candidateId: C1, source: "INDEPENDENT", state: "READY_FOR_DECISION", underlying: "AAA", exchange: "NSE", side: "BUY", setup: "BREAKOUT_LONG", entryLow: 107.75, entryHigh: 107.75, stopLoss: 106.8, targets: [109.25, 109.65], rankScore: 0.71, dataSource: "FIXTURE", createdAt: "2031-01-06T05:00:00.000Z", expiresAt: "2031-01-06T09:00:00.000Z" }],
  reviewed: [], note: "No candidate reaches any trader until you approve it. A rejection withholds it from every trader. A review is final." };
const AUTO_OFF = { version: "auto-release-v1", strengthModel: "confidence-strength-v1", status: "OFF", current: null, history: [], recent: [], notes: ["A signal at or above the minimum strength reaches traders without your manual review."] };

type Answer = { status: number; body: unknown };
const ok = (body: unknown): Answer => ({ status: 200, body });
function serve(over: Partial<Record<"list" | "scans" | "detail" | "queue" | "auto" | "post", Answer>> = {}) {
  const sent: Array<{ url: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const u = String(url);
    let r: Answer;
    if (init?.method === "POST") { sent.push({ url: u, body: JSON.parse(init.body ?? "null") }); r = over.post ?? ok({}); }
    else if (u.includes("/opportunities/candidates/")) r = over.detail ?? ok(DETAIL);
    else if (u.includes("/opportunities/candidates")) r = over.list ?? ok(LIST);
    else if (u.includes("/opportunities/scans")) r = over.scans ?? ok(SCANS);
    else if (u.includes("/review-queue")) r = over.queue ?? ok(QUEUE);
    else if (u.includes("/admin/auto-release")) r = over.auto ?? ok(AUTO_OFF);
    else if (u.includes("/research/candidates/")) r = ok({ candidateId: C1, status: null, researchAttempts: null, package: null, note: "No package yet." });
    else r = { status: 404, body: { error: "NOT_FOUND", message: "x", reasons: [] } };
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  }));
  return sent;
}
const ADMIN = { id: "00000000-0000-4000-8000-0000000000ad", email: "admin@example.invalid", role: "ADMIN", displayName: "Admin" } as never;
const mount = (path = "/opportunities") => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><OpportunitiesArea user={ADMIN} path={path} /></QueryClientProvider>);
const tab = (name: RegExp) => fireEvent.click(screen.getByRole("tab", { name }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Opportunities area: candidates", () => {
  it("serves /opportunities and lists both origins with side, levels, state and test-data labels; the classic server-side filter parameters are sent", async () => {
    expect(PATHS).toEqual(["/opportunities"]);
    serve(); mount();
    const table = await screen.findByRole("table", { name: "Candidates" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toMatch(/Buy.*AAA.*Independently discovered.*Test data \(fixture\).*entry at 107\.75.*stop 106\.8/);
    expect(rows[1]!.textContent).toMatch(/Sell.*BBB.*Telegram-originated.*Live · not verified.*in research/);
    expect(screen.getByRole("tab", { name: /Candidates/ }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Ready for a decision" }));
    await waitFor(() => expect((fetch as unknown as { mock: { calls: Array<[string]> } }).mock.calls.some(([u]) => u.includes("state=READY_FOR_DECISION") && u.includes("limit=25") && u.includes("offset=0"))).toBe(true));
  });
  it("the text filter narrows loaded rows only and says so when nothing matches", async () => {
    serve(); mount();
    await screen.findByRole("table", { name: "Candidates" });
    fireEvent.change(screen.getByLabelText("Find in this page"), { target: { value: "zzz" } });
    expect(screen.getByText(/No loaded row matches “zzz”/)).toBeTruthy();
  });
  it("empty state: no candidates yet", async () => {
    serve({ list: ok({ state: "EMPTY", candidates: [], note: "" }) }); mount();
    expect(await screen.findByText("No candidates have been found yet")).toBeTruthy();
  });
  it("error state: the server's failure is shown with a retry; the market-feed licence refusal is explained in words", async () => {
    serve({ list: { status: 503, body: { error: "DEPENDENCY_UNAVAILABLE", message: "the API is down", reasons: [] } } }); mount();
    expect((await screen.findByRole("alert")).textContent).toMatch(/could not be loaded.*the API is down/);
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    cleanup(); vi.unstubAllGlobals();
    serve({ list: { status: 403, body: { error: "FORBIDDEN", message: "x", reasons: ["no_licensed_market_feed_for_this_account"] } } }); mount();
    expect(await screen.findByText(/licensed to another account/)).toBeTruthy();
  });
  it("opening a candidate shows its evidence, trade levels, research verdict and lifecycle reasons in a drawer; read-only", async () => {
    serve(); mount();
    const table = await screen.findByRole("table", { name: "Candidates" });
    fireEvent.click(within(table).getAllByRole("row")[1]!);
    const drawer = await screen.findByRole("dialog");
    await within(drawer).findByTestId("opportunity-detail");
    expect(within(drawer).getByTestId("ev-supporting").textContent).toMatch(/HTF_ALIGNED/);
    expect(within(drawer).getByTestId("ev-contradicting").textContent).toMatch(/CORRELATED_OPPOSITE_SIDE/);
    expect(within(drawer).getByTestId("ev-missing").textContent).toMatch(/VOLUME_UNKNOWN/);
    expect(drawer.textContent).toMatch(/SUPPORTIVE/); expect(drawer.textContent).toMatch(/research supportive/); expect(drawer.textContent).toMatch(/Proposal only/);
    expect(drawer.textContent).toMatch(/Decisions are private to traders/);
    expect(within(drawer).queryByRole("button", { name: /approve|order/i })).toBeNull();
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("a classic detail path /opportunities/<id> opens the area with that candidate's drawer", async () => {
    serve(); mount(`/opportunities/${C1}`);
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });
});

describe("Opportunities area: writes (same bodies as the classic screens)", () => {
  it("review queue: approving asks for confirmation first, then sends exactly { decision: APPROVED } for that candidate", async () => {
    expect(ReviewQueueRelay.safeParse(QUEUE).success).toBe(true);
    const sent = serve({ post: ok({ state: "APPLIED", reviewId: "00000000-0000-4000-8000-0000000000f1", candidateId: C1, decision: "APPROVED", note: "Approved. The distribution step offers it to each trader whose own policy allows it." }) });
    mount(); tab(/Review queue/);
    fireEvent.click(await screen.findByRole("button", { name: "Approve for distribution" }));
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toMatch(/A review is final.*does not size, order or approve anything for a trader/);
    expect(sent).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve for distribution" }));
    expect((await screen.findByTestId("review-done")).textContent).toMatch(/^AAA: approved\. Approved\./);
    expect(sent).toEqual([{ url: `/api/session/admin/opportunities/${C1}/review`, body: { decision: "APPROVED" } }]);
    expect(ReviewBody.safeParse(sent[0]!.body).success).toBe(true);
  });
  it("review queue: a rejection needs a reason (nothing sent without one), then sends the reason", async () => {
    const sent = serve({ post: { status: 409, body: { error: "CONFLICT", message: "refused", reasons: ["ALREADY_REVIEWED"] } } });
    mount(); tab(/Review queue/);
    fireEvent.click(await screen.findByRole("button", { name: "Reject…" }));
    fireEvent.click(screen.getByRole("button", { name: "Reject for every trader" }));
    expect(screen.getByRole("alert").textContent).toMatch(/at least 5 characters/); expect(sent).toEqual([]);
    fireEvent.change(screen.getByLabelText("Why should it reach no trader?"), { target: { value: "  duplicates an open idea  " } });
    fireEvent.click(screen.getByRole("button", { name: "Reject for every trader" }));
    expect((await screen.findByTestId("review-refused")).textContent).toMatch(/AAA: not recorded\. This candidate already has a review\. A review is final/);
    expect(sent).toEqual([{ url: `/api/session/admin/opportunities/${C1}/review`, body: { decision: "REJECTED", reason: "duplicates an open idea" } }]);
  });
  it("auto-release: the save needs a reason and the confirmation, and sends exactly the classic body with the version seen", async () => {
    const sent = serve({ post: { status: 201, body: { rule: { version: 1, enabled: true, minStrength: 85, approvedAt: "2031-01-06T04:00:00.000Z", approvedByMe: true, note: "owner asked for 85 and above" }, version: "auto-release-v1" } } });
    mount(); tab(/Auto-release rule/);
    expect((await screen.findByTestId("auto-release-current")).textContent).toMatch(/No rule yet/);
    fireEvent.click(screen.getByTestId("auto-release-on"));
    const save = screen.getByRole("button", { name: "Save as version 1" }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText("Why (10-300 characters)"), { target: { value: "owner asked for 85 and above" } });
    expect(save.disabled).toBe(true);
    expect(screen.getByTestId("auto-release-confirm").parentElement!.textContent).toBe("I approve that signals at strength 85 and above reach traders without my review.");
    fireEvent.click(screen.getByTestId("auto-release-confirm")); expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect((await screen.findByTestId("auto-release-saved")).textContent).toMatch(/version 1, on at 85 and above/);
    expect(sent).toEqual([{ url: "/api/session/admin/auto-release", body: { enabled: true, minStrength: 85, note: "owner asked for 85 and above", expectedVersion: 0 } }]);
    expect(ApproveAutoReleaseBody.safeParse(sent[0]!.body).success).toBe(true);
  });
  it("admin idea: sends exactly the classic body; scan now sends an empty body", async () => {
    const sent = serve({ post: ok({ state: "CREATED", candidateId: NEW, origin: "ADMIN_IDEA", validationStatus: "UNVERIFIED", missingInformation: [], structureChecked: true, structureReason: null, note: "A NEW candidate." }) });
    mount(); tab(/Admin ideas/);
    const type = (l: string, v: string) => fireEvent.change(screen.getByLabelText(l), { target: { value: v } });
    type("Instrument", "nifty"); type("Entry price", "24500"); type("Stop-loss", "24400"); type("Invalidation level", "24400"); type("What would prove it wrong", "a close below 24400");
    type("Targets", "24650, 24800"); type("Thesis", "Holds the breakout above the morning range with the trend up");
    fireEvent.click(screen.getByRole("button", { name: "Submit the idea" }));
    await screen.findByTestId("idea-created");
    expect(sent).toEqual([{ url: "/api/session/admin/opportunities/ideas", body: { underlying: "NIFTY", side: "BUY", entryKind: "at", entryLow: 24500, entryHigh: 24500, stopLoss: 24400, targets: [24650, 24800], invalidationPrice: 24400, invalidationCondition: "a close below 24400", thesis: "Holds the breakout above the morning range with the trend up", timeframe: "INTRADAY", ttlMinutes: 240 } }]);
    expect(AdminIdeaBody.safeParse(sent[0]!.body).success).toBe(true);
    tab(/Scan now/);
    expect((await screen.findByTestId("scan-latest")).textContent).toMatch(/requested by hand.*Completed: 1 candidate from 2 instruments/);
    expect(screen.getByLabelText("Skip reasons").textContent).toMatch(/CCC: no setup found/);
    fireEvent.click(screen.getByRole("button", { name: "Scan now" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({ url: "/api/session/opportunities/scans", body: {} });
  });
});
