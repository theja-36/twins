// @vitest-environment jsdom
/**
 * Step 45 (GR-01): the reconciliation of STORED observations on the feed quality panel (Data Sources). The fetch double returns the relay's answer, parsed by the strict schema: the e2e fixture's
 * feed files plus a SYNTHETIC `reconciliation.stored` in the shape packages/dataquality produces (tests/unit/dataquality/storedReconciliation.test.ts parses the REAL output with the same schema).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminDataQualityRelay } from "@/bff/schemas.feedAnalytics";
import { FeedQualityPanel } from "./FeedQualityPanel";

const F = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/feedAnalytics.sample.json"), "utf8")) as { quality: { reconciliation: Record<string, unknown> } & Record<string, unknown> };
function serve(body: unknown) { vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }))); }
const mount = (el: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{el}</QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const head = { policy: "provider-reconciliation-v1", freshnessPolicy: "freshness-policy-v1", asOf: "2026-11-27T04:50:00.000Z", store: "market_observations", lookbackHours: 120, toleranceBps: 50, toleranceTicks: 1 };
const fresh = { kind: "PRICE_BARS_15M", state: "FRESH", ageSeconds: 1200, thresholdSeconds: 1800, session: "OPEN", lastSessionClose: "2026-11-26T10:00:00.000Z", reason: "within the threshold", rule: "15-minute price bars: 30 minutes in session", calendarConfigured: false, version: "freshness-policy-v1" };
const side = (provider: string, close: string) => ({ provider, instrument: "NSE:NIFTY BANK", provenance: { class: "UNSTATED", store: "market_observations", ref: `market_observations:${provider}` }, dataTime: "2026-11-27T04:30:00.000Z", receivedAt: null, values: { last: null, open: null, high: null, low: null, close }, freshness: fresh });
const withStored = (stored: unknown) => AdminDataQualityRelay.parse({ ...F.quality, reconciliation: { ...F.quality.reconciliation, stored } });

describe("Feed quality panel: reconciliation of stored observations", () => {
  it("one provider reads NOT AVAILABLE with the reason, never as a pass", async () => {
    serve(withStored({ ...head, state: "NOT_AVAILABLE", reason: "NOT_AVAILABLE: only one provider is connected (every stored observation of the last 5 days comes from yahoo-finance)", providers: ["yahoo-finance"], counts: { pairs: 0, match: 0, divergent: 0, notComparable: 0 }, pairs: [] }));
    mount(<FeedQualityPanel />);
    const s = await screen.findByTestId("reconciliation-stored");
    expect(s.textContent).toMatch(/^NOT AVAILABLE Stored observations \(provider-reconciliation-v1\): only one provider is connected/); expect(s.textContent).toMatch(/Providers with stored data: yahoo-finance\./);
    expect(s.textContent).not.toMatch(/MATCH/); expect(s.querySelector("ul")).toBeNull();
    expect(screen.getByTestId("reconciliation").textContent).toMatch(/needs a second provider's data/); // the feed-file statement is unchanged
  });
  it("a DIVERGENT pair names both providers, each with its price and data time, and the reason; neither is called correct", async () => {
    serve(withStored({ ...head, state: "DIVERGENT", reason: "1 of 1 provider pair(s) differ by more than the tolerance; neither provider is taken as the truth", providers: ["kite", "upstox"], counts: { pairs: 1, match: 0, divergent: 1, notComparable: 0 },
      pairs: [{ verdict: "DIVERGENT", reasons: ["close_beyond_tolerance"], instrument: "NSE:NIFTY BANK", kind: "BAR", intervalSeconds: 900, toleranceBps: 50, toleranceTicks: 1, tickSize: "0.05", maxSkewSeconds: 0, skewSeconds: 0,
        fields: [{ field: "close", a: "52000", b: "52700", differenceAbs: "700", differenceBps: "134.6153", exceedsBps: true, exceedsTicks: true, beyondTolerance: true }], a: side("kite", "52000"), b: side("upstox", "52700"), evaluatedAt: "2026-11-27T04:50:00.000Z" }] }));
    mount(<FeedQualityPanel />);
    const s = await screen.findByTestId("reconciliation-stored");
    expect(s.textContent).toMatch(/^DIVERGENT Stored observations/); expect(s.textContent).toMatch(/neither provider is taken as the truth/);
    const li = s.querySelector("li")!; expect(li.textContent).toMatch(/^DIVERGENT NSE:NIFTY BANK: kite 52000 at .+ and upstox 52700 at .+ \(close_beyond_tolerance\)$/);
  });
  it("an API without the stored-observation reader (no field, or null) shows only the feed-file statement", async () => {
    serve(withStored(null)); mount(<FeedQualityPanel />);
    await screen.findByTestId("reconciliation"); expect(screen.queryByTestId("reconciliation-stored")).toBeNull();
  });
});
