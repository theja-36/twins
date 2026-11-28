// @vitest-environment jsdom
/** Phase 6 steps 7-8: the options analytics panel (Market) and the feed quality panel (Data Sources). The fetch double returns the relay's answer: REAL view output on a synthetic feed, parsed by the strict schemas. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminDataQualityRelay, OptionsAnalyticsRelay } from "@/bff/schemas.feedAnalytics";
import { OptionsAnalyticsPanel } from "./OptionsAnalyticsPanel";
import { FeedQualityPanel } from "@/components/admin/FeedQualityPanel";

const F = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/feedAnalytics.sample.json"), "utf8")) as { analytics: unknown; quality: unknown };
function serve(body: unknown) { vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }))); }
const mount = (el: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{el}</QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Options and volatility analytics (calculated)", () => {
  it("says the numbers are calculated, shows volatility per underlying and liquidity per chain, and the reason for each value that cannot be computed", async () => {
    serve(OptionsAnalyticsRelay.parse(F.analytics)); mount(<OptionsAnalyticsPanel />);
    const p = await screen.findByTestId("options-analytics");
    expect(p.textContent).toMatch(/Calculated by TWINS from the market feed \(options-analytics-v1\); these are not provider figures/);
    const vol = within(p).getByRole("table", { name: /Historical volatility by underlying/ }); expect(within(vol).getByText("NSE:NIFTY")).toBeTruthy(); expect(within(vol).getAllByText(/^\d+\.\d\d%$/).length).toBeGreaterThan(0);
    const chains = within(p).getByRole("table", { name: /Option chains/ });
    expect(within(chains).getAllByText("needs two observations of the same contract").length).toBe(2); expect(within(chains).getAllByText("no current implied volatility from the provider").length).toBe(2);
    expect(within(chains).getAllByText("NOT AVAILABLE").length).toBe(2); expect(screen.getByTestId("greeks-reason").textContent).toMatch(/D9/);
    expect(screen.getByTestId("analytics-method").textContent).toMatch(/Risk-free rate: not configured: owner decision D9/);
  });
});

describe("Feed freshness, quality and lineage", () => {
  it("one row per feed file with its freshness, quality and failed checks; reconciliation is said to be unavailable, with the reason", async () => {
    serve(AdminDataQualityRelay.parse(F.quality)); mount(<FeedQualityPanel />);
    const p = await screen.findByTestId("feed-quality"), t = within(p).getByRole("table", { name: "Market feed files: freshness and quality" });
    expect(within(t).getAllByRole("row")).toHaveLength(7); // header + six feed files
    expect(within(t).getAllByText("STALE").length).toBe(1); expect(within(t).getAllByText("MISSING").length).toBe(2); expect(within(t).getAllByText("BAD").length).toBe(1);
    expect(within(t).getByText(/open_interest: 1 of 2/)).toBeTruthy();
    expect(screen.getByTestId("reconciliation").textContent).toMatch(/needs a second provider's data/);
    expect(screen.getByTestId("feed-lineage").textContent).toMatch(/SHA-256/);
  });
});
