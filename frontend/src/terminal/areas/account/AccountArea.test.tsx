// @vitest-environment jsdom
/**
 * Terminal · Account & Risk area. The fetch double plays the BFF (captured real outputs where a fixture exists: tradingMode, autoRules, telegramLink, paper; strict relay schemas parse
 * them, as in production). Every write's URL and body is asserted against the classic tests (CapitalRiskForms, TradingModeCard, AutoExecutionCard, TelegramLinkCard, AlertList, AccountPanel).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicUser } from "@twins/api-contracts";
import { CAPITAL_RELAY_SCHEMAS, CapitalSetBody, PolicySetBody } from "@/bff/schemas.capital";
import { TradingModeRelay } from "@/bff/schemas.tradingMode";
import { AutoExecutionRelay } from "@/bff/schemas.autoRules";
import { TelegramLinkRelay } from "@/bff/schemas.telegramLink";
import { RELAY_RESPONSE_SCHEMAS } from "@/bff/schemas";
import { AccountArea, PATHS } from "./AccountArea";

const replace = vi.fn(), push = vi.fn();
vi.mock("next/navigation", () => ({ usePathname: () => "/capital-risk", useSearchParams: () => new URLSearchParams("account=33333333-3333-4333-8333-333333333333"), useRouter: () => ({ replace, push, refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const fx = (n: string) => JSON.parse(readFileSync(join(process.cwd(), `e2e/fixtures/${n}.sample.json`), "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const TM = fx("tradingMode"), AR = fx("autoRules"), TG = fx("telegramLink"), PAPER = fx("paper");
const ACC = "33333333-3333-4333-8333-333333333333";
const TRADER: PublicUser = { id: "22222222-2222-4222-8222-222222222222", email: "trader@example.test", displayName: "Synthetic trader", role: "TRADER", isActive: true };
const CEIL = { maxRiskPct: 1, maxRiskAmount: null, maxExposurePct: 100, maxGroupRiskPct: 3 };
const HALT = { id: "c1", userId: TRADER.id, scope: "USER", scopeKey: null, kind: "DAILY_LOSS_HALT", reason: "daily loss limit reached", setAt: "2026-12-01T05:00:00.000Z", expiresAt: null };
interface Opts { accounts?: unknown[]; controls?: unknown[]; inbox?: unknown[]; pending?: unknown[]; fail?: string; post?: (path: string, body: unknown) => [number, unknown] }
function serve(o: Opts = {}) {
  const posts: Array<{ url: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: { method?: string; body?: string }) => {
    const u = new URL(input, "http://x"), p = u.pathname.replace("/api/session", ""), json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    if (init?.method === "POST") { const body = JSON.parse(init.body ?? "null"); posts.push({ url: input, body }); const [s, b] = o.post ? o.post(p, body) : [200, {}]; return json(s, b); }
    if (o.fail && p === o.fail) return json(500, { error: "INTERNAL", message: "internal error", reasons: [] });
    switch (p) {
      case "/accounts": return json(200, RELAY_RESPONSE_SCHEMAS["accounts.list"]!.parse({ accounts: o.accounts ?? [{ id: ACC, name: "Paper account", tradingMode: "paper", baseCurrency: "INR", isActive: true }] }));
      case "/capital/profile": return json(200, CAPITAL_RELAY_SCHEMAS["capital.profile"].parse({ accountId: ACC, isolation: "PER_USER_ACCOUNT", effective: null, versions: [] }));
      case "/risk/policy": return json(200, CAPITAL_RELAY_SCHEMAS["risk.policy"].parse({ accountId: ACC, policy: null, ceilings: CEIL }));
      case "/risk/controls": return json(200, CAPITAL_RELAY_SCHEMAS["risk.controls"].parse({ controls: o.controls ?? [] }));
      case "/risk/stress": return json(200, CAPITAL_RELAY_SCHEMAS["risk.stress"].parse({ accountId: ACC, mode: "PAPER", asOf: "2026-12-01T05:00:00.000Z", version: "portfolio-stress-v1", method: "scenario-stress-v1", state: "NO_OPEN_POSITIONS", reason: null, capital: null, maxLossPct: null, report: null, stressed: [], excluded: [], assumptions: ["Synthetic assumption."] }));
      case "/portfolio": return json(200, RELAY_RESPONSE_SCHEMAS["portfolio.get"]!.parse(PAPER["portfolioReal"]));
      case "/trading-mode": return json(200, TradingModeRelay.parse(TM["initial"]));
      case "/auto-execution": return json(200, AutoExecutionRelay.parse(AR["execNone"]));
      case "/telegram-link": return json(200, TelegramLinkRelay.parse(TG["notLinked"]));
      case "/integrations/instances": return json(200, { instances: [] });
      case "/alerts/read-marker": return json(200, { scope: "TRADER_ALERTS", seenThrough: null });
      case "/inbox": return json(200, { items: o.inbox ?? [] });
      case "/approvals": return json(200, { pending: o.pending ?? [] });
      case "/execution/orders": return json(200, RELAY_RESPONSE_SCHEMAS["orders.list"]!.parse({ orders: [], nextCursor: null }));
      case "/execution/positions": return json(200, RELAY_RESPONSE_SCHEMAS["positions.list"]!.parse({ positions: [], nextCursor: null }));
      case "/api/auth/me": return json(200, { user: TRADER, profile: { signIn: "ACCESS_CODE", emailVerified: true, traderId: "TR-SYNTH01", traderAdminId: "AD-SYNTH01", adminId: null, superAdmin: false } });
    }
    return json(404, { error: "NOT_FOUND", message: "x" });
  }));
  return posts;
}
const wrap = (path: string, user = TRADER) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><AccountArea user={user} path={path} /></QueryClientProvider>);
const type = (label: string | RegExp, v: string) => fireEvent.change(screen.getByLabelText(label), { target: { value: v } });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); replace.mockReset(); push.mockReset(); });

describe("Account & Risk: tabs", () => {
  it("serves the four paths, opens the tab of the path, keeps ?account= on change, and links (not copies) Integrations", async () => {
    expect(PATHS).toEqual(["/capital-risk", "/settings", "/account", "/alerts"]);
    serve(); wrap("/settings");
    expect(screen.getByRole("tab", { name: "Settings" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("tab", { name: /Integrations/ })).toBeNull(); expect(screen.getByTestId("integrations-link").getAttribute("href")).toBe("/integrations");
    expect(await screen.findByTestId("trading-mode-summary")).toBeTruthy(); // Settings: summaries only
    fireEvent.click(screen.getByRole("tab", { name: "Alerts" })); expect(replace).toHaveBeenCalledWith(`/alerts?account=${ACC}`);
    expect(screen.getByRole("tab", { name: "Alerts" }).getAttribute("aria-selected")).toBe("true");
  });
  it("Settings keeps no forms: summaries link to Capital & risk", async () => {
    serve(); wrap("/settings");
    const s = await screen.findByTestId("auto-exec-summary"); expect(within(s).queryByRole("button")).toBeNull();
    expect(within(s).getByRole("link", { name: "Change it on Capital & risk" }).getAttribute("href")).toBe("/capital-risk#cr-a");
  });
});

describe("Account & Risk: states", () => {
  it("Capital & risk states the classic defect truthfully: capital and limits CAN be changed here", async () => {
    serve(); wrap("/capital-risk");
    await screen.findByTestId("capital-change"); expect(screen.queryByText(/There is no write route/)).toBeNull();
    expect(screen.getByText(/Saved here as a new version/)).toBeTruthy();
    expect(await screen.findByText(/nothing to stress/)).toBeTruthy();
    expect(screen.getByText("No capital profile in force")).toBeTruthy(); expect(screen.getByText("No risk policy in force")).toBeTruthy(); // never zero
  });
  it("error: a failed read names what failed and offers Try again", async () => {
    serve({ fail: "/risk/controls" }); wrap("/capital-risk");
    expect(await screen.findByText("The risk controls could not be loaded")).toBeTruthy(); expect(screen.getAllByRole("button", { name: "Try again" }).length).toBeGreaterThan(0);
  });
  it("alerts empty, and the inbox is stated truthfully (it exists)", async () => {
    serve(); wrap("/alerts");
    expect(await screen.findByText("Nothing needs your attention right now")).toBeTruthy();
    expect(screen.getByTestId("alerts-about").textContent).toMatch(/approval inbox/); expect(screen.queryByText(/no notification inbox in the backend/i)).toBeNull();
    expect(screen.getByRole("link", { name: "Open the approval inbox" }).getAttribute("href")).toBe("/signals#approval-inbox");
  });
  it("FE-21: an open inbox request and a failed Telegram delivery are listed, linking to the approval inbox; a request already in the queue is not listed twice", async () => {
    const T0 = "2026-12-01T05:00:00.000Z", T1 = "2026-12-01T05:01:00.000Z", FUT = "2031-01-01T00:00:00.000Z", D1 = "44444444-4444-4444-8444-444444444441", D2 = "44444444-4444-4444-8444-444444444442";
    const inApp = { channel: "IN_APP", attempt: 1, outcome: "DELIVERED", errorCode: null, nextRetryAt: null, at: T0 };
    const inbox = [
      { id: "i1", decisionId: D1, title: "BUY SYNTH1 (PAPER)", status: "VIEWED", expiresAt: FUT, createdAt: T0, deliveries: [inApp, { channel: "TELEGRAM_BOT", attempt: 1, outcome: "SKIPPED_NOT_CONFIGURED", errorCode: "CHANNEL_NOT_CONFIGURED", nextRetryAt: null, at: T0 }, { channel: "TELEGRAM_BOT", attempt: 2, outcome: "FAILED", errorCode: "TELEGRAM_403", nextRetryAt: null, at: T1 }] },
      { id: "i2", decisionId: D2, title: "SELL SYNTH2 (PAPER)", status: "DELIVERED", expiresAt: FUT, createdAt: T0, deliveries: [inApp, { channel: "TELEGRAM_BOT", attempt: 1, outcome: "SENT", errorCode: null, nextRetryAt: null, at: T1 }] },
    ];
    serve({ inbox, pending: [{ id: D2, candidateId: "c", createdAt: T0, validUntil: FUT, expired: false }] }); wrap("/alerts");
    const tg = await screen.findByRole("button", { name: "Telegram could not deliver an approval request" });
    expect(screen.getAllByRole("button", { name: "An approval request is waiting in your inbox" })).toHaveLength(1); // i2's decision is already listed from the queue
    expect(screen.getByRole("button", { name: "A decision is awaiting your approval" })).toBeTruthy();
    fireEvent.click(tg);
    expect(screen.getByText(/BUY SYNTH1 \(PAPER\): attempt 2 \(telegram 403\)\. The request is still in your approval inbox/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Approval inbox" }).getAttribute("href")).toBe("/signals#approval-inbox");
    expect(screen.queryByText("Telegram gave up delivering an approval request")).toBeNull(); // i2 was sent: no Telegram alert
  });
});

describe("Account & Risk: writes carry exactly the classic bodies", () => {
  it("no account: Open a paper account posts {} to /accounts", async () => {
    const posts = serve({ accounts: [], post: () => [200, { accountId: ACC, created: true, tradingMode: "paper" }] }); wrap("/capital-risk");
    fireEvent.click(await screen.findByRole("button", { name: "Open a paper account" }));
    await waitFor(() => expect(posts).toEqual([{ url: "/api/session/accounts", body: {} }]));
  });
  it("capital: a shape problem sends nothing; a valid save posts the typed values for this account", async () => {
    const posts = serve({ post: () => [200, { accountId: ACC, version: 2 }] }); wrap("/capital-risk");
    await screen.findByTestId("capital-form");
    type("Total capital", "1,000,000"); fireEvent.click(screen.getByRole("button", { name: "Save capital" }));
    expect(screen.getByText(/without commas/)).toBeTruthy(); expect(posts).toHaveLength(0);
    type("Total capital", "1000000"); type("Available capital", "900000"); fireEvent.click(screen.getByRole("button", { name: "Save capital" }));
    expect(await screen.findByText("Saved as version 2.")).toBeTruthy();
    expect(posts).toEqual([{ url: "/api/session/capital/profile", body: { accountId: ACC, totalCapital: "1000000", availableCapital: "900000", maxPositionNotionalPct: null } }]);
    expect(CapitalSetBody.safeParse(posts[0]!.body).success).toBe(true);
  });
  it("risk policy: a first policy shows the platform's limits; the body is the classic policyBody; a refusal is explained field by field", async () => {
    const posts = serve({ post: () => [422, { error: "VALIDATION", message: "refused", reasons: ["riskPercent:ABOVE_PLATFORM_CEILING:1"] }] }); wrap("/capital-risk");
    const form = await screen.findByTestId("policy-form");
    expect(within(form).getByTestId("policy-ceilings").textContent).toMatch(/at most 1% of capital/); expect(form.textContent).toMatch(/Your first risk policy.*only tighten/);
    type("Risk per trade (% of capital)", "2"); type("Most loss in a day (amount)", "10000"); type("Most open positions", "3"); type("Most lots per trade", "10"); type("Least reward for each unit of risk", "1.5"); type("Allowed underlyings (optional)", "nifty, BANKNIFTY");
    fireEvent.click(screen.getByRole("button", { name: "Save risk policy" }));
    expect((await screen.findByTestId("setting-refused")).textContent).toMatch(/Not saved\..*above the platform's limit of 1/);
    expect(posts).toEqual([{ url: "/api/session/risk/policy", body: { accountId: ACC, riskPercent: "2", maxRiskPerTrade: null, maxDailyLoss: "10000", maxConcurrentPositions: 3, maxLots: 10, minRewardToRisk: "1.5", allowedUnderlyings: ["NIFTY", "BANKNIFTY"], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null } }]);
    expect(PolicySetBody.safeParse(posts[0]!.body).success).toBe(true);
  });
  it("trading mode: Live is locked and cannot be chosen; confirming sends exactly PAPER with the version seen", async () => {
    const posts = serve({ post: () => [200, TM["setPaper"]] }); wrap("/capital-risk");
    const card = await screen.findByTestId("trading-mode");
    const live = within(card).getByRole("radio", { name: /Live Trading/ }) as HTMLInputElement; expect(live.disabled).toBe(true); fireEvent.click(live); expect(live.checked).toBe(false);
    expect(within(card).getByTestId("trading-mode-gates").textContent).toMatch(/11 of 11 not met/); expect(within(card).getByTestId("trading-mode-effective").textContent).toBe("PAPER");
    fireEvent.click(within(card).getByRole("button", { name: "Confirm Paper Trading" }));
    expect((await screen.findByTestId("trading-mode-saved")).textContent).toMatch(/Paper Trading \(version 1\)/);
    expect(posts).toEqual([{ url: "/api/session/trading-mode", body: { mode: "PAPER", expectedVersion: 0 } }]);
  });
  it("automatic paper trading: turning it on needs the acknowledgement; the body is the rule with the version seen", async () => {
    const posts = serve({ post: () => [200, { rule: { version: 1, enabled: true, minStrength: 85, maxTradesPerDay: 3, createdAt: "2031-01-06T04:00:00.000Z" }, mode: "PAPER" }] }); wrap("/capital-risk");
    await screen.findByTestId("auto-exec"); fireEvent.click(screen.getByTestId("auto-exec-on"));
    const save = screen.getByRole("button", { name: "Save and turn on" }) as HTMLButtonElement; expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByTestId("auto-exec-confirm")); expect(save.disabled).toBe(false); fireEvent.click(save);
    expect((await screen.findByTestId("auto-exec-saved")).textContent).toMatch(/on at 85 and above, at most 3 a day \(version 1\)/);
    expect(posts).toEqual([{ url: "/api/session/auto-execution", body: { enabled: true, minStrength: 85, maxTradesPerDay: 3, expectedVersion: 0 } }]);
  });
  it("Telegram: getting a code posts an empty body and shows the bot link", async () => {
    const posts = serve({ post: () => [200, TG["code"]] }); wrap("/capital-risk");
    fireEvent.click(await screen.findByRole("button", { name: "Link Telegram: get a code" }));
    expect((await screen.findByTestId("tg-code-value")).textContent).toBe(TG["code"].code);
    expect(screen.getByTestId("tg-open").getAttribute("href")).toMatch(/^https:\/\/t\.me\/twins_signals_test_bot\?start=TW-/);
    expect(posts).toEqual([{ url: "/api/session/telegram-link/code", body: {} }]);
  });
  it("alerts: a halt is listed as critical with its reason; Mark all as read posts the newest time to the server marker", async () => {
    const posts = serve({ controls: [HALT], post: (_p, b) => [200, { scope: "TRADER_ALERTS", seenThrough: (b as { seenThrough: string }).seenThrough }] }); wrap("/alerts");
    fireEvent.click(await screen.findByRole("button", { name: "Daily loss halt is in force" }));
    expect(screen.getAllByText("daily loss limit reached").length).toBeGreaterThan(0); expect(screen.getByRole("link", { name: "Capital & Risk" }).getAttribute("href")).toBe("/capital-risk");
    expect(screen.getByText("1 unread")).toBeTruthy(); fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));
    await waitFor(() => expect(posts).toEqual([{ url: "/api/session/alerts/read-marker", body: { seenThrough: HALT.setAt } }])); expect(await screen.findByText("All read")).toBeTruthy();
  });
  it("account: a trader signs in with an Access Code (no password form); Sign out everywhere else posts {}", async () => {
    const posts = serve({ post: () => [200, { revoked: 2 }] }); wrap("/account");
    expect(await screen.findByTestId("account-trader-id")).toBeTruthy(); expect(screen.getByTestId("access-code-note")).toBeTruthy(); expect(screen.queryByLabelText(/Current password/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sign out everywhere else" }));
    expect((await screen.findByTestId("signed-out-others")).textContent).toBe("2 other sessions ended.");
    expect(posts).toEqual([{ url: "/api/auth/sessions/revoke-others", body: {} }]);
  });
});
