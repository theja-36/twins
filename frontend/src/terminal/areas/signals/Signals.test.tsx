// @vitest-environment jsdom
/**
 * TRADER · Opportunities (terminal). The fetch double stands in for the BFF relay (signal and inbox fixtures pass the STRICT relay schemas the BFF applies); every value is SYNTHETIC.
 * Write assertions equal the classic tests: decisions (src/components/decisions/DecisionActions.test.tsx) send a keyed body or a trimmed reason; the inbox
 * (src/components/signals/ApprovalInbox.test.tsx) sends only the card's fingerprint, a reason to reject, and marks a new item viewed once.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicUser } from "@twins/api-contracts";
import { TraderSignalsRelay } from "@/bff/schemas.traders";
import { InboxListRelay } from "@/bff/schemas.inbox";
import { TelegramLinkRelay } from "@/bff/schemas.telegramLink";
import { PATHS, SignalsArea } from "./SignalsArea";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/signals", useSearchParams: () => new URLSearchParams() }));

const TRADER: PublicUser = { id: "00000000-0000-4000-8000-0000000000aa", email: "t@example.test", displayName: "Test Trader", role: "TRADER", isActive: true };
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FUTURE = new Date(Date.now() + 3 * 3600_000).toISOString(), PAST = new Date(Date.now() - 3600_000).toISOString(), T = "2026-11-27T09:00:00.000Z", FP = "c".repeat(64);
const sig = (n: number, o: Record<string, unknown> = {}) => ({ candidateId: ID(n), distributedAt: `2026-11-27T09:0${n}:00.000Z`, source: "TELEGRAM", underlying: `TELCO${n}`, exchange: "NSE", side: "BUY", setup: "BREAKOUT",
  strike: null, optionType: null, expiry: null, entryLow: 100, entryHigh: 102, stopLoss: 95, targets: [110, 120], state: "DISTRIBUTED", expiresAt: FUTURE, dataSource: "LIVE",
  decision: { id: ID(500 + n), workflowState: "PENDING", outcome: "QUALIFIED", validUntil: FUTURE }, ...o });
const CARD = { contractVersion: "approval-card-v1", decisionId: ID(501), candidateId: ID(1), title: "BUY TELCO1 (PAPER)", lines: ["entry 100, stop 95"], permittedSize: { lots: 1, quantity: 75, maxLossAtStop: "7500.00", grossExposure: "1830000.00" }, stopLoss: 95, targets: [110, 120], validUntil: FUTURE, actions: ["APPROVE", "REJECT"], mode: "PAPER", notice: "Simulated.", evidenceRefs: [] };
const item = (o: Record<string, unknown> = {}) => ({ id: ID(700), kind: "APPROVAL_REQUEST", decisionId: ID(501), title: "BUY TELCO1 (PAPER)", card: CARD, fingerprint: FP, engineVersion: "trader-notify-v1", status: "VIEWED", outcome: null, expiresAt: FUTURE, createdAt: T, viewedAt: T, acknowledgedAt: null, closedAt: null,
  deliveries: [{ channel: "IN_APP", attempt: 1, outcome: "DELIVERED", errorCode: null, nextRetryAt: null, at: T }, { channel: "TELEGRAM_BOT", attempt: 1, outcome: "SKIPPED_NOT_CONFIGURED", errorCode: "CHANNEL_NOT_CONFIGURED", nextRetryAt: null, at: T }], ...o });

interface Call { url: string; method: string; body: Record<string, string> | undefined }
const TG_OFF = { version: "trader-telegram-v1", bot: { enabled: false, username: null }, link: null, notes: [] };
const TG_ON = { ...TG_OFF, bot: { enabled: true, username: "twins_test_bot" } };
const TG_LINKED = { ...TG_ON, link: { username: "test_trader", linkedAt: T } };
function serve(o: { signals?: unknown[]; signalsStatus?: number; inbox?: unknown[]; tg?: unknown; post?: (url: string) => { status: number; json: unknown } } = {}) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET", body = init.body ? JSON.parse(String(init.body)) as Record<string, string> : undefined; calls.push({ url, method, body });
    const json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s });
    if (method === "POST") {
      if (url.endsWith("/viewed") || url.endsWith("/acknowledged")) return json(200, { id: ID(700), result: "UPDATED" });
      const r = o.post?.(url) ?? { status: 200, json: url.includes("/inbox/") ? { notificationId: ID(700), decisionId: ID(501), status: "APPROVED" } : { decisionId: ID(501), status: "APPROVED" } }; return json(r.status, r.json);
    }
    if (url.startsWith("/api/session/signals")) return o.signalsStatus ? json(o.signalsStatus, { error: "INTERNAL", message: "The signal service did not answer." }) : json(200, TraderSignalsRelay.parse({ signals: o.signals ?? [], note: "synthetic" }));
    if (url === "/api/session/trader/policy") return json(200, { policy: { userId: TRADER.id, version: 1, signalsEnabled: true, sources: ["TELEGRAM"], underlyings: null } });
    if (url.startsWith("/api/session/inbox")) return json(200, InboxListRelay.parse({ items: o.inbox ?? [] }));
    if (url === "/api/session/telegram-link" && o.tg) return json(200, TelegramLinkRelay.parse(o.tg));
    if (url.startsWith("/api/session/research/candidates/")) return json(200, { candidateId: ID(1), status: null, researchAttempts: null, package: null, note: "none" });
    return json(404, { error: "NOT_FOUND", message: "not found" });
  }));
  return calls;
}
const posts = (c: Call[]) => c.filter((x) => x.method === "POST");
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><SignalsArea user={TRADER} path="/signals" /></QueryClientProvider>);
const table = () => screen.findByRole("table", { name: "Signals sent to you" });
const openRow = async (name: string) => { fireEvent.click((await screen.findByText(name)).closest("tr") as HTMLElement); return screen.getByTestId("signal-review"); };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Opportunities area: list and states", () => {
  it("serves /signals; lists the signals sent to the trader with status counts, origin, levels and validity; paper is labelled; fixture data is flagged", async () => {
    expect(PATHS).toEqual(["/signals"]);
    serve({ signals: [sig(1), sig(2, { decision: null }), sig(3, { dataSource: "FIXTURE", decision: { id: ID(503), workflowState: "REJECTED", outcome: "QUALIFIED", validUntil: FUTURE } })] }); mount();
    const t = await table(); expect(within(t).getAllByRole("row")).toHaveLength(4);
    expect(screen.getByRole("tab", { name: /All signals/ }).textContent).toContain("3"); expect(screen.getByRole("tab", { name: /Pending/ }).textContent).toContain("1");
    expect(within(t).getByText("Pending approval")).toBeTruthy(); expect(within(t).getByText("Being evaluated")).toBeTruthy(); expect(within(t).getByText("Rejected")).toBeTruthy();
    expect(screen.getByText("Paper trading only")).toBeTruthy(); expect(screen.getByText("Contains test data")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Review decisions (1)" }).getAttribute("href")).toBe("/approvals");
    expect((await screen.findByTestId("sig-policy")).textContent).toContain("You receive Telegram · every instrument");
  });
  it("filters by status tab and by search; a view with no match says so", async () => {
    serve({ signals: [sig(1), sig(2, { decision: null })] }); mount(); await table();
    fireEvent.click(screen.getByRole("tab", { name: /Pending/ }));
    expect(within(await table()).getAllByRole("row")).toHaveLength(2);
    fireEvent.click(screen.getByRole("tab", { name: /Rejected/ }));
    expect(screen.getByText(/No signal in this view/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /All signals/ }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search signals" }), { target: { value: "telco2" } });
    expect(within(await table()).getAllByRole("row")).toHaveLength(2);
  });
  it("no signal yet: an empty state pointing to Settings; a failed read: the error with a retry", async () => {
    serve({ signals: [] }); mount();
    expect(await screen.findByText("No signals yet")).toBeTruthy(); expect(screen.getByRole("link", { name: "Check my settings" }).getAttribute("href")).toBe("/settings");
    cleanup(); serve({ signalsStatus: 500 }); mount();
    expect((await screen.findAllByRole("alert")).some((a) => /did not answer/.test(a.textContent ?? ""))).toBe(true);
    expect(screen.getAllByRole("button", { name: "Try again" }).length).toBeGreaterThan(0);
  });
});

describe("Opportunities area: detail and decision", () => {
  it("a row opens the detail: levels as sent, the decision's state, research and the links to the full decision and research", async () => {
    serve({ signals: [sig(1)] }); mount();
    const review = await openRow("TELCO1");
    expect(within(review).getByRole("table", { name: "Levels as sent" }).textContent).toMatch(/100 to 102.*95.*110.*120/);
    expect(within(review).getByTestId("signal-status").textContent).toBe("Waiting for your approval");
    expect(await within(review).findByText(/decision record could not be read/)).toBeTruthy(); // detail read refused by the double: said, never invented
    expect(await within(review).findByText("No research package is stored for this signal yet.")).toBeTruthy();
    const drawer = screen.getByRole("dialog");
    expect(within(drawer).getByRole("link", { name: "Review and decide" }).getAttribute("href")).toBe(`/decisions/${ID(501)}`);
    expect(within(drawer).getByRole("link", { name: "Research" }).getAttribute("href")).toBe(`/research/${ID(1)}`);
    expect(within(review).getByRole("link", { name: "reward and risk" }).getAttribute("href")).toBe("/learn#lesson-rr");
  });
  it("approve from the detail: explicit confirmation, a keyed body only, success without claiming an order", async () => {
    const calls = serve({ signals: [sig(1)] }); mount();
    const review = await openRow("TELCO1");
    fireEvent.click(within(review).getByRole("button", { name: "Approve for paper" })); expect(posts(calls).filter((p) => p.url.includes("/decisions/"))).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Confirm approval" }));
    expect((await screen.findByTestId("action-done")).textContent).toMatch(/No paper order has been requested/);
    const p = posts(calls).filter((x) => x.url.includes("/decisions/")); expect(p).toHaveLength(1);
    expect(p[0]!.url).toBe(`/api/session/decisions/${ID(501)}/approve`); expect(Object.keys(p[0]!.body!)).toEqual(["idempotencyKey"]); expect(p[0]!.body!["idempotencyKey"]).toMatch(/^ui-[A-Za-z0-9-]{8,}$/);
  });
  it("reject from the detail needs a reason; it is sent trimmed", async () => {
    const calls = serve({ signals: [sig(1)], post: () => ({ status: 200, json: { decisionId: ID(501), status: "REJECTED" } }) }); mount();
    const review = await openRow("TELCO1");
    fireEvent.click(within(review).getByRole("button", { name: "Reject" }));
    const ok = screen.getByRole("button", { name: "Confirm rejection" }) as HTMLButtonElement; expect(ok.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "  not my setup today  " } }); fireEvent.click(ok);
    expect((await screen.findByTestId("action-done")).textContent).toMatch(/Rejected/);
    expect(posts(calls)[0]!.url).toBe(`/api/session/decisions/${ID(501)}/reject`); expect(posts(calls)[0]!.body!["reason"]).toBe("not my setup today");
  });
  it("an expired decision: the validity says it passed and the server's EXPIRED refusal is shown; nothing claims success", async () => {
    serve({ signals: [sig(1, { expiresAt: PAST, decision: { id: ID(501), workflowState: "PENDING", outcome: "QUALIFIED", validUntil: PAST } })], post: () => ({ status: 409, json: { error: "EXPIRED", message: "expired", reasons: [] } }) }); mount();
    expect(within(await table()).getByText("Validity passed")).toBeTruthy();
    const review = await openRow("TELCO1");
    fireEvent.click(within(review).getByRole("button", { name: "Approve for paper" }));
    const dlg = screen.getByRole("dialog", { name: "Approve this decision?" }); fireEvent.click(within(dlg).getByRole("button", { name: "Confirm approval" }));
    await waitFor(() => expect(within(dlg).getByRole("alert").textContent).toMatch(/Decision expired/));
    expect(screen.queryByTestId("action-done")).toBeNull();
  });
  it("a signal with no decision yet offers no approval", async () => {
    serve({ signals: [sig(2, { decision: null })] }); mount();
    const review = await openRow("TELCO2");
    expect(within(review).queryByRole("button", { name: "Approve for paper" })).toBeNull(); expect(within(review).getByText(/Not sized yet/)).toBeTruthy();
  });
});

describe("Opportunities area: approval inbox (the classic inbox requests)", () => {
  it("shows the card's size, stop, targets, loss at the stop and delivery; a new item is marked viewed once", async () => {
    const calls = serve({ inbox: [item({ status: "DELIVERED", viewedAt: null })] }); mount();
    const card = await screen.findByTestId("inbox-item");
    expect(card.textContent).toContain("1 lot(s) · 75 units"); expect(card.textContent).toContain("110, 120"); expect(card.textContent).toContain("7500.00");
    expect(within(card).getByTestId("inbox-deliveries").textContent).toMatch(/In TWINS: delivered.*Telegram: not sent by the dispatcher/);
    await waitFor(() => expect(posts(calls).filter((s) => s.url.endsWith("/viewed"))).toHaveLength(1));
    expect(calls.some((c) => c.url === "/api/session/inbox?open=true&limit=50")).toBe(true);
    expect(screen.getByRole("region", { name: "Approval inbox" })).toBeTruthy();
  });
  it("approving needs a second, explicit confirmation and sends only the fingerprint", async () => {
    const calls = serve({ inbox: [item()] }); mount();
    fireEvent.click(await screen.findByRole("button", { name: "Approve…" }));
    expect(posts(calls).some((s) => s.url.endsWith("/approve"))).toBe(false);
    expect(screen.getByTestId("inbox-confirm").textContent).toMatch(/at most 7500\.00 lost at the stop/);
    fireEvent.click(within(screen.getByTestId("inbox-confirm")).getByRole("button", { name: "Confirm approval" }));
    await waitFor(() => expect(posts(calls).filter((s) => s.url.endsWith("/approve"))).toHaveLength(1));
    const a = posts(calls).find((s) => s.url.endsWith("/approve"))!; expect(a.url).toBe(`/api/session/inbox/${ID(700)}/approve`); expect(a.body).toEqual({ fingerprint: FP });
  });
  it("rejecting needs a reason of at least 5 characters; a server refusal is shown as worded", async () => {
    const calls = serve({ inbox: [item()] }); mount();
    fireEvent.click(await screen.findByRole("button", { name: "Reject…" }));
    const btn = within(screen.getByTestId("inbox-reject")).getByRole("button", { name: "Reject" }) as HTMLButtonElement; expect(btn.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Why are you rejecting it/), { target: { value: "not my setup" } }); expect(btn.disabled).toBe(false); fireEvent.click(btn);
    await waitFor(() => expect(posts(calls).find((s) => s.url.endsWith("/reject"))?.body).toEqual({ fingerprint: FP, reason: "not my setup" }));
    cleanup(); serve({ inbox: [item()], post: () => ({ status: 409, json: { error: "VERSION_CHANGED", message: "The recommendation changed or was withdrawn after it was sent to you. Nothing was approved.", reasons: [] } }) }); mount();
    fireEvent.click(await screen.findByRole("button", { name: "Approve…" })); fireEvent.click(within(screen.getByTestId("inbox-confirm")).getByRole("button", { name: "Confirm approval" }));
    expect((await screen.findByTestId("inbox-error")).textContent).toMatch(/changed or was withdrawn.*Nothing was approved/);
  });
  it("FE-03: the Telegram line comes from the trader's own link state, never a fixed 'not connected'", async () => {
    serve({ inbox: [item()], tg: TG_OFF }); mount();
    await waitFor(() => expect(screen.getByTestId("inbox-telegram-state").textContent).toMatch(/bot is switched off/));
    expect(screen.getByTestId("inbox-delivery-note").textContent).toMatch(/always reach you here in TWINS.*WhatsApp and e-mail: not connected/);
    cleanup(); serve({ inbox: [item()], tg: TG_ON }); mount();
    await waitFor(() => expect(screen.getByTestId("inbox-telegram-state").textContent).toMatch(/bot is on, but your Telegram is not linked/));
    expect(within(screen.getByTestId("inbox-telegram-state")).getByRole("link", { name: "Capital & risk" }).getAttribute("href")).toBe("/capital-risk#cr-t");
    cleanup(); serve({ inbox: [item()], tg: TG_LINKED }); mount();
    await waitFor(() => expect(screen.getByTestId("inbox-telegram-state").textContent).toMatch(/linked as @test_trader since .*also sent once to that chat by @twins_test_bot/));
    cleanup(); serve({ inbox: [item()] }); mount(); // the link route fails: say so, claim nothing
    await waitFor(() => expect(screen.getByTestId("inbox-telegram-state").textContent).toMatch(/could not be read just now/));
    expect(document.body.textContent).not.toMatch(/Telegram and WhatsApp delivery are not connected/);
  });
  it("a closed item shows its outcome and offers no action", async () => {
    serve({ inbox: [item({ status: "ACTIONED", outcome: "APPROVED", closedAt: T })] }); mount();
    expect((await screen.findByTestId("inbox-outcome")).textContent).toContain("You approved it");
    expect(screen.queryByRole("button", { name: "Approve…" })).toBeNull();
  });
});
