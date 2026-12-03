// @vitest-environment jsdom
/**
 * 0107: the trader's Paper / Live trading mode card. Paper is shown active; Live is shown locked ("not authorised") with every activation gate NOT MET, and its option cannot be selected;
 * the only write the card sends is PAPER with the version shown; a backend answer claiming a live mode is refused by the relay schema (never displayed as active). SYNTHETIC values from the
 * real route output (e2e/fixtures/tradingMode.sample.json).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SetTradingModeBody, SetTradingModeRelay, TradingModeRelay } from "@/bff/schemas.tradingMode";
import sample from "../../../e2e/fixtures/tradingMode.sample.json";
import { TradingModeCard, TradingModeSummary } from "./TradingModeCard";

const INITIAL = sample.initial, AFTER = sample.afterSet;
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function serve(get: { status: number; body: unknown }, post?: { status: number; body: unknown }, after?: { status: number; body: unknown }) {
  const sent: Array<{ url: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const r = init?.method === "POST" ? (sent.push({ url, body: JSON.parse(init.body ?? "null") }), post!) : sent.length && after ? after : get;
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  }));
  return sent;
}
const wrap = (el: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{el}</QueryClientProvider>);

describe("the trader's trading mode", () => {
  it("the real route output passes the strict relay schemas", () => {
    expect(TradingModeRelay.safeParse(INITIAL).success).toBe(true);
    expect(TradingModeRelay.safeParse(AFTER).success).toBe(true);
    expect(SetTradingModeRelay.safeParse(sample.setPaper).success).toBe(true);
    expect(sample.liveRefused).toMatchObject({ status: 403, body: { error: "LIVE_MODE_LOCKED" } });
  });
  it("the relay never admits a live mode as active, an AVAILABLE live option or a LOCKED answer with no unmet gate", () => {
    expect(TradingModeRelay.safeParse({ ...INITIAL, effective: "LIVE" }).success).toBe(false);
    expect(TradingModeRelay.safeParse({ ...INITIAL, requested: "LIVE" }).success).toBe(false);
    expect(TradingModeRelay.safeParse({ ...INITIAL, live: { ...INITIAL.live, status: "AVAILABLE" } }).success).toBe(false);
    expect(TradingModeRelay.safeParse({ ...INITIAL, live: { ...INITIAL.live, unmet: [] } }).success).toBe(false);
    expect(TradingModeRelay.safeParse({ ...INITIAL, execution: { ...INITIAL.execution, brokerOrders: true } }).success).toBe(false);
    expect(SetTradingModeRelay.safeParse({ ...sample.setPaper, effective: "LIVE" }).success).toBe(false);
    expect(SetTradingModeBody.safeParse({ mode: "PAPER", expectedVersion: 0, userId: "x" }).success).toBe(false);
  });
  it("shows Paper active, Live locked and not selectable, eleven gates NOT MET, the effective mode and that selection and execution agree", async () => {
    serve({ status: 200, body: INITIAL }); wrap(<TradingModeCard />);
    const card = await screen.findByTestId("trading-mode");
    expect(card.textContent).toMatch(/Paper Trading — active/);
    expect(card.textContent).toMatch(/Live Trading — locked: not authorised/);
    expect(card.textContent).toMatch(/LOCKED/);
    expect(card.textContent).toMatch(/Live trading is not yet authorised/);
    const live = screen.getByRole("radio", { name: /Live Trading/ }) as HTMLInputElement, paper = screen.getByRole("radio", { name: /Paper Trading/ }) as HTMLInputElement;
    expect(live.disabled).toBe(true); expect(live.checked).toBe(false); expect(paper.checked).toBe(true);
    fireEvent.click(live); expect(live.checked).toBe(false); expect(paper.checked).toBe(true);
    for (const g of ["Explicit owner authorisation", "Approved broker integration with write permission", "Secure credential management", "Independent live configuration", "Account and environment verification", "Explicit trader confirmation", "Risk policy approval for live trading", "Audit logging of live orders", "Order preview and confirmation", "Kill switch and emergency disable verified", "Documented activation procedure"])
      expect(card.textContent).toContain(g);
    expect(screen.getByTestId("trading-mode-gates").textContent).toMatch(/11 of 11 not met/);
    expect(screen.getAllByText("NOT MET")).toHaveLength(11);
    expect(screen.getByTestId("trading-mode-effective").textContent).toBe("PAPER");
    expect(screen.getByTestId("trading-mode-consistent").textContent).toMatch(/CONSISTENT: both paper/);
    expect(card.textContent).not.toMatch(/Live Trading — active|LIVE active/i);
  });
  it("confirming sends exactly PAPER with the version seen, and never LIVE", async () => {
    const sent = serve({ status: 200, body: INITIAL }, { status: 200, body: sample.setPaper }, { status: 200, body: AFTER }); wrap(<TradingModeCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm Paper Trading" }));
    expect((await screen.findByTestId("trading-mode-saved")).textContent).toMatch(/Paper Trading \(version 1\)/);
    expect(sent).toEqual([{ url: "/api/session/trading-mode", body: { mode: "PAPER", expectedVersion: 0 } }]);
    await waitFor(() => expect(screen.getByTestId("trading-mode").textContent).toMatch(/Your choice is recorded \(version 1\)/));
  });
  it("a backend claiming a live mode is not shown as active: the relay refuses it, the card says it could not load, and trading stays paper", async () => {
    expect(TradingModeRelay.safeParse({ ...INITIAL, effective: "LIVE" }).success).toBe(false); // the relay answers 502 for this upstream body
    serve({ status: 502, body: { error: "INTERNAL", message: "internal error", reasons: [] } }); wrap(<TradingModeCard />);
    expect((await screen.findByText(/could not be loaded/)).textContent).toMatch(/stays paper only/);
  });
  it("Settings: the summary shows both modes and links to the gates", async () => {
    serve({ status: 200, body: INITIAL }); wrap(<TradingModeSummary />);
    const s = await screen.findByTestId("trading-mode-summary");
    expect(s.textContent).toMatch(/Paper Trading — active/); expect(s.textContent).toMatch(/Live Trading — locked: not authorised/); expect(s.textContent).toMatch(/both paper/);
    expect(screen.queryByRole("button")).toBeNull(); // Settings keeps no forms
  });
});
