// @vitest-environment jsdom
/** B-11: the stress test panel on Capital & Risk. The fetch double returns what the relay returns: a body parsed by the STRICT relay schema (`RiskStressRelay`). */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RiskStressRelay } from "@/bff/schemas.capital";
import { StressSection } from "./StressSection";

const A = "00000000-0000-4000-8000-000000000901", T = "2031-01-06T05:00:00.000Z";
const base = { accountId: A, mode: "PAPER", asOf: T, version: "portfolio-stress-v1", method: "scenario-stress-v1", assumptions: ["Each position moves with the market (beta 1): no beta source is configured."] };
const R = (id: string, label: string, pnl: number, breach: boolean) => ({ id, label, pnl, pnlPctOfCapital: Math.round((pnl / 500000) * 10000) / 100, worstPosition: pnl < 0 ? { symbol: "RELIANCE", pnl } : null, breachesLimit: breach });
const OK = { ...base, state: "OK", reason: null, capital: 500000, maxLossPct: 2,
  report: { version: "scenario-stress-v1", capital: 500000, maxLossPct: 2, results: [R("MARKET_DOWN_3", "Market -3%", -3561, false), R("GAP_DOWN_10", "Gap down -10%", -11870, true)], worst: R("GAP_DOWN_10", "Gap down -10%", -11870, true), anyBreach: true, limitations: ["Scenarios are fixed what-ifs, not probabilities or forecasts."], grantsApproval: false },
  stressed: [{ instrument: "RELIANCE", exchange: "NSE", side: "BUY", quantity: 30, price: 3000, priceAsOf: T, priceSource: "memory-fixture", stop: 2850 }],
  excluded: [{ instrument: "NIFTY 24500 CE", exchange: "NFO", reason: "OPTION_NEEDS_RATE" }] };
function serve(body: unknown) { vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(RiskStressRelay.parse(body)), { status: 200, headers: { "content-type": "application/json" } }))); }
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><StressSection accountId={A} /></QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Capital & Risk: stress test (B-11)", () => {
  it("shows each scenario's result against the daily loss limit, the breach, what was stressed, what was left out and why, and how it is calculated", async () => {
    serve(OK); mount();
    const panel = await screen.findByTestId("stress-test");
    expect(panel.textContent).toMatch(/daily loss limit of 2% of your available capital/); expect(panel.textContent).toMatch(/At least one scenario breaches it/);
    const table = within(panel).getByRole("table", { name: "Stress scenarios for your open paper positions" });
    expect(within(table).getByText("Gap down -10%")).toBeTruthy(); expect(within(table).getAllByText("BREACHED")).toHaveLength(1); expect(within(table).getAllByText("WITHIN")).toHaveLength(1);
    expect(within(screen.getByTestId("stress-excluded")).getByText(/its Greeks need a risk-free rate/)).toBeTruthy();
    const method = screen.getByTestId("stress-method"); expect(method.textContent).toMatch(/beta 1/); expect(method.textContent).toMatch(/not a forecast: it places, closes and approves nothing/);
  });
  it("no open position, and an unavailable stress, are said in words; nothing is shown as a zero result", async () => {
    serve({ ...base, state: "NO_OPEN_POSITIONS", reason: null, capital: 500000, maxLossPct: 2, report: null, stressed: [], excluded: [] }); mount();
    expect((await screen.findByTestId("stress-test")).textContent).toMatch(/no open paper position, so there is nothing to stress/);
    cleanup(); vi.unstubAllGlobals();
    serve({ ...base, state: "UNAVAILABLE", reason: "No capital profile with available capital: set it on Capital & Risk.", capital: null, maxLossPct: null, report: null, stressed: [], excluded: [] }); mount();
    const p = await screen.findByTestId("stress-test"); expect(p.textContent).toMatch(/Stress test not available/); expect(p.textContent).toMatch(/No capital profile/); expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("Capital & Risk: event scenarios measured from past events (RA-07, step 31)", () => {
  const EV = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/eventStress.sample.json"), "utf8")) as { measured: unknown; refused: unknown }; // the REAL route on TEST inputs
  it("without the inputs: no event figure at all, and each missing input in words", async () => {
    serve({ ...OK, events: { version: "event-scenario-v1", state: "NOT_AVAILABLE", instrument: "NSE:NIFTY", missing: ["NO_EVENT_CALENDAR", "NO_PRICE_HISTORY"], calendar: null, dataset: null, measurement: null, stress: null } }); mount();
    const ev = await screen.findByTestId("stress-events");
    expect(screen.getByTestId("stress-events-missing").textContent).toBe("No event scenario is shown, because no economic calendar history is configured on this system; and no platform dataset holds daily bars of NSE:NIFTY. A shock is only ever a measured move, never an assumed one.");
    expect(within(ev).queryByRole("table")).toBeNull();
  });
  it("synthetic bars are refused for a shock, and say so", async () => {
    serve({ ...OK, events: EV.refused }); mount();
    expect((await screen.findByTestId("stress-events-missing")).textContent).toMatch(/the only daily NSE:NIFTY bars are FIXTURE data, and a shock is never measured on synthetic bars/);
  });
  it("measured: the event scenarios are their own table, with where each shock was measured", async () => {
    serve({ ...OK, events: EV.measured }); mount();
    const ev = await screen.findByTestId("stress-events");
    expect(screen.getByTestId("stress-events-source").textContent).toMatch(/10 past events from file:test-calendar, daily bars from nifty-daily \(REAL, 21 days\)/);
    const t = within(ev).getByRole("table", { name: "Event stress scenarios for your open paper positions" });
    expect(within(t).getByText("RBI policy: worst measured fall (10 events)")).toBeTruthy(); expect(within(t).getAllByText("WITHIN")).toHaveLength(1);
    const g = within(ev).getByRole("table", { name: "Kinds of event and their measured moves" }); expect(g.textContent).toMatch(/RBI policy/); expect(g.textContent).toMatch(/10 of 10/); expect(g.textContent).toMatch(/−2%/); /* formatDecimal prints a true minus sign */ expect(within(g).getByText("MEASURED")).toBeTruthy();
    expect(screen.getByTestId("stress-method").textContent).toMatch(/not a bound on the next event/); // the event limitations travel with the figures
  });
  it("an older service without the section shows the standard stress only", async () => {
    serve(OK); mount(); await screen.findByTestId("stress-test"); expect(screen.queryByTestId("stress-events")).toBeNull();
  });
});
