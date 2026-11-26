// @vitest-environment jsdom
/** 26 Nov 2026: My Zerodha account panel. The fetch double stands in for the relay; every value is SYNTHETIC. No broker read happens until the person presses the button. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrokerAccountPanel } from "./BrokerAccountPanel";
import type { IntegrationInstanceT } from "@/api/integrationTypes";

const T = "2026-11-26T04:00:00.000Z", ID = "11111111-1111-4111-8111-111111111111";
const inst = (o: Record<string, unknown> = {}): IntegrationInstanceT => ({ id: ID, providerId: "kite", providerName: "Zerodha Kite Connect", name: "my zerodha", scope: "USER", hubSupport: "FULL", testOnly: false, config: {}, dimensions: { config: "CONFIGURED", auth: "AUTHENTICATED", connectivity: "CONNECTED", ingestion: "NONE", quality: "UNKNOWN", admin: "ENABLED" }, summary: "CONNECTED", provenance: "UNAVAILABLE", disconnected: false, credential: { state: "ACTIVE", activeVersion: 1, versions: 1 }, lastTest: { at: T, ok: true, errorCode: null }, createdAt: T, updatedAt: T, ...o }) as unknown as IntegrationInstanceT;
const SNAP = { provenance: "BROKER_ACCOUNT_READ", fetchedAt: T, note: "n", profile: { ok: true, value: { accountRef: "0123456789ab", userType: "individual", broker: "ZERODHA", exchanges: ["NSE", "NFO"], products: [], orderTypes: [], dematConsent: null } },
  margins: { ok: true, value: { equity: { enabled: true, net: "1111.5", available: { cash: "900" }, utilised: { debits: "5" }, missing: [] }, commodity: null } },
  holdings: { ok: true, value: { holdings: [{ tradingSymbol: "ABCDEF", exchange: "NSE", instrumentToken: 1, isin: null, product: "CNC", quantity: 3, t1Quantity: null, usedQuantity: null, authorisedQuantity: null, openingQuantity: null, collateralQuantity: null, averagePrice: "100.5", lastPrice: "101", closePrice: null, pnl: "1.5", dayChange: null, dayChangePercentage: null, authorisedDate: null, discrepancy: null }], rejected: [] } },
  positions: { ok: false, code: "SESSION_INVALID" } };
function serve(body: unknown) { const seen: string[] = []; vi.stubGlobal("fetch", vi.fn(async (url: string) => { seen.push(url); return new Response(JSON.stringify(body), { status: 200 }); })); return seen; }
const wrap = (node: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("My Zerodha account panel", () => {
  it("reads nothing until the person asks; then shows profile, funds and holdings read-only, and a refused part in words", async () => {
    const seen = serve({ account: SNAP, errorCode: null, latencyMs: 9 });
    wrap(<BrokerAccountPanel inst={inst()} />);
    expect(seen).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Read my account" }));
    const box = screen.getByTestId("broker-account");
    expect(await within(box).findByText("0123456789ab")).toBeTruthy();
    expect(seen).toEqual([`/api/session/integrations/instances/${ID}/broker-account`]);
    expect(within(box).getByRole("table", { name: "Funds and margins" }).textContent).toContain("1111.5");
    expect(within(box).getByRole("table", { name: "Holdings" }).textContent).toContain("ABCDEF");
    expect(within(box).getByTestId("broker-positions-refused").textContent).toMatch(/sign in to Kite again/);
    expect(within(box).queryByRole("button", { name: /order|buy|sell|cancel/i })).toBeNull(); // read-only: no trading control of any kind
  });
  it("an expired daily token is explained; a connection that is not signed in cannot be read", async () => {
    serve({ account: null, errorCode: "CREDENTIAL_EXPIRED", latencyMs: 3 });
    wrap(<BrokerAccountPanel inst={inst()} />);
    fireEvent.click(screen.getByRole("button", { name: "Read my account" }));
    expect((await screen.findByTestId("broker-account-error")).textContent).toMatch(/daily token has expired/);
    cleanup();
    wrap(<BrokerAccountPanel inst={inst({ dimensions: { config: "CONFIGURED", auth: "EXPIRED", connectivity: "UNKNOWN", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED" } })} />);
    expect((screen.getByRole("button", { name: "Read my account" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("broker-account-unusable")).toBeTruthy();
  });
});
