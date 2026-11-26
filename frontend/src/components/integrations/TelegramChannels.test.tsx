// @vitest-environment jsdom
/** ADR-030: Telegram channels and Source monitoring in the Integration Hub. The fetch double stands in for the BFF; every control is asserted to call its real route with the right body. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TelegramChannels, channelStatus } from "./TelegramChannels";
import { SourceMonitoring } from "./SourceMonitoring";

const T = "2026-11-21T10:00:00.000Z", C1 = "11111111-1111-4111-8111-111111111111", C2 = "22222222-2222-4222-8222-222222222222";
const zero = { messages: 0, lastMessageAt: null, edits: 0, deletions: 0, claims: 0, claimsParsed: 0, claimsRejected: 0, candidates: 0, newsEvidence: 0, newsAnnotated: 0, lastNewsAt: null };
const ch = (o: Record<string, unknown> = {}) => ({ id: C1, chatId: "-1001234567890", username: null, title: "Desk signals", purpose: "SIGNAL", state: "ACTIVE", sourceClass: "UNVERIFIED", verifiedAt: T, verifyPending: false, verification: {},
  backfill: { state: "NONE", maxMessages: null, maxDays: null, requestedAt: null, result: {} }, lastErrorCode: null, lastErrorAt: null, note: null, createdAt: T, stateChangedAt: T, stats: { ...zero, messages: 12, claimsParsed: 7, claimsRejected: 5, candidates: 3 }, ...o });
const capture = (o: Record<string, unknown> = {}) => ({ authorizationState: "READY", floodWaitUntil: null, lastErrorCode: null, clientVersion: "capture-2", channelsWatched: 2, lastSeenAt: T, updatedAt: T, status: "CONNECTED", ...o });
interface Post { url: string; body: Record<string, unknown> }
function serve(o: { channels?: unknown[]; capture?: Record<string, unknown> } = {}) {
  const posts: Post[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    if (init.method === "POST") { posts.push({ url, body: JSON.parse(init.body ?? "{}") }); return new Response(JSON.stringify({ channel: ch(), previousState: "ACTIVE" }), { status: 200 }); }
    if (url.endsWith("/integrations/telegram/channels")) return new Response(JSON.stringify({ channels: o.channels ?? [ch(), ch({ id: C2, title: "Market wire", purpose: "NEWS", stats: { ...zero, messages: 40, newsEvidence: 38, newsAnnotated: 30 } })], capture: capture(o.capture), limits: { maxChannels: 50, live: 2 } }), { status: 200 });
    if (url.includes("/integrations/telegram/channels/")) return new Response(JSON.stringify({ channel: ch(), history: [{ event: "TELEGRAM_CHANNEL_VERIFIED", by: "capture client", at: T, detail: { outcome: "OK" } }] }), { status: 200 });
    if (url.endsWith("/integrations/monitoring")) return new Response(JSON.stringify({ asOf: T, sources: { total: 5, active: 3, approved: 2, blocked: 1, needsReview: 2, byKind: { "news-feed": 2, "telegram-channel": 2 } },
      telegram: { channels: 2, active: 2, signal: 1, news: 1, pendingVerification: 0, accessDenied: 0, paused: 0, capture: { authorizationState: "READY", lastSeenAt: T, floodWaitUntil: null, lastErrorCode: null, channelsWatched: 2 }, messages24h: 9, lastMessageAt: T },
      ingestion: { lastSuccessAt: T, evidence24h: 4, evidence7d: 20, evidenceTotal: 80, annotatedShare: 0.75, failedRuns24h: 1, failedCrawls24h: 0, duplicateRate7d: null, parsing7d: { messages: 0, parsed: 0, rate: null } },
      queues: { telegramOutboxPending: 0, telegramOutboxDeadLetter: 0, crawlJobsWaiting: 1, crawlJobsDeadLetter: 0 }, workers: [{ component: "worker", state: "RUNNING", lastBeatAt: T, stale: true }], reliability: "NOT_AVAILABLE", lastHealthCheckAt: T }), { status: 200 });
    return new Response("{}", { status: 404 });
  }));
  return posts;
}
const wrap = (el: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>{el}</QueryClientProvider>);
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Telegram channels", () => {
  it("signal and news channels are separate tabs with their own figures; the capture client's status is shown in full", async () => {
    serve(); wrap(<TelegramChannels />);
    expect((await screen.findByTestId("tg-capture")).textContent).toMatch(/signed in and reading/);
    const table = screen.getByRole("table", { name: "Signal channels" }); expect(table.textContent).toMatch(/Desk signals/); expect(table.textContent).toMatch(/7 \/ 5/); expect(table.textContent).not.toMatch(/Market wire/);
    fireEvent.click(screen.getByRole("tab", { name: /News channels/ }));
    const news = screen.getByRole("table", { name: "News channels" }); expect(news.textContent).toMatch(/Market wire/); expect(news.textContent).toMatch(/38 \(30\)/);
    expect(screen.getByText(/always UNVERIFIED, whatever its name/)).toBeTruthy();
  });
  it("a capture client that never contacted TWINS says so (never 'connected'), and how to connect is one click away", async () => {
    serve({ capture: { status: "NOT_CONNECTED", lastSeenAt: null, authorizationState: "NOT_CONNECTED" } }); wrap(<TelegramChannels />);
    expect((await screen.findByTestId("tg-capture")).textContent).toMatch(/never contacted TWINS/);
    expect(screen.getByText(/telegram-capture setup/)).toBeTruthy();
  });
  it("26 Nov: a stale, failed or signed-out capture client says how to reconnect (the owner's terminal step; nothing to press here); a connected one does not; the account is the platform's", async () => {
    for (const [status, text] of [["STALE", /telegram-capture start/], ["LOGGED_OUT", /telegram-capture login, then telegram-capture start/], ["ERROR", /fixes its cause/]] as const) {
      serve({ capture: capture({ status, lastErrorCode: status === "ERROR" ? "AUTH_KEY_UNREGISTERED" : null }) }); wrap(<TelegramChannels />);
      expect((await screen.findByTestId("tg-reconnect")).textContent).toMatch(text);
      expect(screen.queryByRole("button", { name: /reconnect|sign in|log ?in|restart/i })).toBeNull();
      cleanup(); vi.unstubAllGlobals();
    }
    serve(); wrap(<TelegramChannels />);
    expect((await screen.findByTestId("tg-shared")).textContent).toMatch(/Traders do not connect Telegram here/);
    expect(screen.queryByTestId("tg-reconnect")).toBeNull();
  });
  it("adding a channel posts its reference and purpose; an invalid reference cannot be sent", async () => {
    const posts = serve(); wrap(<TelegramChannels />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a signal channel" }));
    const add = within(screen.getByRole("dialog")).getByRole("button", { name: "Add" }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText(/Channel \(-100/), { target: { value: "RBI official" } }); expect(add.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Channel \(-100/), { target: { value: "@desk_signals" } }); expect(add.disabled).toBe(false);
    fireEvent.click(add);
    await waitFor(() => expect(posts.at(-1)).toEqual({ url: "/api/session/integrations/telegram/channels", body: { channel: "@desk_signals", purpose: "SIGNAL" } }));
  });
  it("inside a channel: pause, check access, history import, and remove with a required reason", async () => {
    const posts = serve(); wrap(<TelegramChannels />);
    fireEvent.click(await screen.findByRole("button", { name: "Open Desk signals" }));
    await screen.findByTestId("tg-detail");
    fireEvent.click(await screen.findByRole("button", { name: "Pause" }));
    await waitFor(() => expect(posts.at(-1)).toEqual({ url: `/api/session/integrations/telegram/channels/${C1}/state`, body: { action: "pause" } }));
    fireEvent.click(screen.getByRole("button", { name: "Check access again" }));
    await waitFor(() => expect(posts.at(-1)?.url).toBe(`/api/session/integrations/telegram/channels/${C1}/verify`));
    fireEvent.change(screen.getByLabelText(/Import at most/), { target: { value: "200" } }); fireEvent.change(screen.getByLabelText(/From the last/), { target: { value: "14" } });
    fireEvent.click(screen.getByRole("button", { name: "Import history" }));
    await waitFor(() => expect(posts.at(-1)).toEqual({ url: `/api/session/integrations/telegram/channels/${C1}/backfill`, body: { maxMessages: 200, maxDays: 14 } }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    const confirm = within(screen.getByRole("dialog", { name: /Remove/ })).getByRole("button", { name: "Remove" }) as HTMLButtonElement; expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Why \(required/), { target: { value: "registered by mistake" } }); fireEvent.click(confirm);
    await waitFor(() => expect(posts.at(-1)).toEqual({ url: `/api/session/integrations/telegram/channels/${C1}/state`, body: { action: "remove", note: "registered by mistake" } }));
  });
  it("status text comes from the server's state only", () => {
    expect(channelStatus(ch({ state: "ACCESS_DENIED", lastErrorCode: "VERIFY_NOT_A_MEMBER" }) as never).text).toBe("No access: verify not a member");
    expect(channelStatus(ch({ state: "PENDING_VERIFICATION" }) as never).text).toMatch(/Waiting for the capture client/);
  });
});

describe("Source monitoring", () => {
  it("shows the server's real figures; an unmeasurable figure says so; reliability is not available; a stale worker is flagged", async () => {
    serve(); wrap(<SourceMonitoring />);
    const mon = await screen.findByTestId("mon");
    expect(mon.textContent).toMatch(/Registered5/); expect(mon.textContent).toMatch(/not measurable yet/); expect(mon.textContent).toMatch(/75\.0%/);
    expect(screen.getByTestId("mon-reliability").textContent).toMatch(/not available/);
    expect(screen.getByRole("table", { name: "Workers" }).textContent).toMatch(/stale/);
  });
});
