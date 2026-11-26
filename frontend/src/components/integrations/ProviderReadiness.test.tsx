// @vitest-environment jsdom
/** R4-J: provider readiness and market-data verification in the Integration Hub. The fetch double stands in for the BFF; every value shown must come from it. Data here is SYNTHETIC. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarketDataVerification, ProviderReadinessPanel } from "./ProviderReadiness";
import type { IntegrationInstanceT } from "@/api/integrationTypes";

const T = "2026-11-16T05:00:00.000Z", K = "11111111-1111-4111-8111-111111111111", U = "22222222-2222-4222-8222-222222222222", K2 = "33333333-3333-4333-8333-333333333333";
const you = { connections: 0, credentialMissing: false, summary: null, provenance: null, auth: null, connectivity: null, ingestion: null, lastSuccessfulTestAt: null, lastDataAt: null, dataFreshness: "NEVER", lastErrorCode: null, evidence: null, lastCheckAt: null, lastCheckVerdict: null, hubSupport: "FULL" };
const row = (o: Record<string, unknown>) => ({ id: "kite", name: "Zerodha Kite Connect", hubProviderIds: ["kite"], adapter: "IMPLEMENTED", adapterPath: "packages/kite", docs: { url: "https://kite.trade/docs/connect/v3/", checked: "2026-11-15", notes: "Quote timestamp is the exchange time." }, authentication: "Daily token", credentials: ["api_key", "access_token", "plan"], subscription: "Connect plan", connectionTest: "GET /user/profile", capabilities: [{ name: "Full quote", state: "REQUIRES_PLAN", reason: "Connect plan" }, { name: "Orders", state: "DISABLED", reason: "Read-only by design" }], rateLimits: "quote 1/s", pricing: "INR 500/month", provenance: "LIVE when fresh", health: "test", budget: "none", paidCalls: "None", verification: { level: "HISTORICAL_EVIDENCE_ONLY", note: "One run on 2026-10-31; past evidence." }, you, ...o });
const inst = (id: string, providerId: string, o: Record<string, unknown> = {}): IntegrationInstanceT => ({ id, providerId, providerName: providerId === "kite" ? "Zerodha Kite Connect" : "Upstox", name: `${providerId} ${id.slice(0, 2)}`, scope: "USER", hubSupport: "FULL", testOnly: false, config: {}, dimensions: { config: "CONFIGURED", auth: "AUTHENTICATED", connectivity: "CONNECTED", ingestion: "NONE", quality: "UNKNOWN", admin: "ENABLED" }, summary: "CONNECTED", provenance: "UNAVAILABLE", disconnected: false, credential: { state: "ACTIVE", activeVersion: 1, versions: 1 }, lastTest: { at: T, ok: true, errorCode: null }, createdAt: T, updatedAt: T, ...o }) as unknown as IntegrationInstanceT;
const ob = (provider: string, last: string, quality = "VALID") => ({ provider, providerInstrumentId: provider === "kite" ? "NSE:NIFTY 50" : "NSE_INDEX|Nifty 50", canonicalInstrumentId: "NSE:NIFTY 50", exchange: "NSE", segment: "INDEX", symbol: "NIFTY 50", type: "QUOTE", values: { last, open: null, high: null, low: null, close: null, volume: null, openInterest: null, bid: null, ask: null }, currency: "INR", interval: null, exchangeTimestamp: "2026-11-16T04:59:58.000Z", providerTimestamp: null, ingestedAt: T, provenance: "LIVE", quality, issues: [], responseRef: null });
const conflict = { id: "44444444-4444-4444-8444-444444444444", instrument: "NSE:NIFTY 50", observationType: "QUOTE", providers: ["kite", "upstox"], verdict: "CONFLICT", observations: [{ provider: "kite", instanceId: K, ok: true, latencyMs: 80, observation: ob("kite", "24350.15") }, { provider: "upstox", instanceId: U, ok: true, latencyMs: 90, observation: ob("upstox", "24500") }], issues: [{ code: "RECONCILIATION", detail: "difference_exceeds_50bps" }], toleranceBps: 50, differenceBps: "61.5193", createdAt: T };

function serve(o: { providers?: unknown[]; checks?: unknown[]; post?: (body: Record<string, unknown>) => { status: number; json: unknown } } = {}) {
  const posts: Array<Record<string, unknown>> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    if (init.method === "POST") { const b = JSON.parse(init.body ?? "{}") as Record<string, unknown>; posts.push(b); const r = o.post ? o.post(b) : { status: 200, json: { check: conflict } }; return new Response(JSON.stringify(r.json), { status: r.status }); }
    if (url.endsWith("/integrations/readiness")) return new Response(JSON.stringify({ providers: o.providers ?? [] }), { status: 200 });
    if (url.endsWith("/integrations/market-data/checks")) return new Response(JSON.stringify({ checks: o.checks ?? [] }), { status: 200 });
    return new Response("{}", { status: 404 });
  }));
  return posts;
}
const wrap = (node: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } })}>{node}</QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("provider readiness: what depends on a provider", () => {
  it("lists the agents, AI agents, pipelines and screens from the server, says 'none' in words, and shows nothing when the server sent no map", async () => {
    const dependents = { agents: ["liquidity-v1", "options-risk-v1"], aiAgents: [], pipelines: ["Opportunity scanner (opportunity_queue)"], screens: ["/opportunities", "/paper"], gate: "The daily Kite sign-in and a refresh press", ifUnavailable: "The scanner finds nothing and the market agents report UNAVAILABLE." };
    serve({ providers: [row({ dependents }), row({ id: "upstox", name: "Upstox", hubProviderIds: ["upstox"] })] });
    wrap(<ProviderReadinessPanel />);
    const box = await screen.findByTestId("dependents-kite");
    expect(within(box).getByText("liquidity-v1, options-risk-v1")).toBeTruthy();
    expect(within(box).getByText("none")).toBeTruthy(); // no AI agent
    expect(within(box).getByText("Opportunity scanner (opportunity_queue)")).toBeTruthy();
    expect(within(box).getByRole("link", { name: "/paper" }).getAttribute("href")).toBe("/paper");
    expect(within(box).getByText(/report UNAVAILABLE/)).toBeTruthy();
    expect(screen.queryByTestId("dependents-upstox")).toBeNull();
  });
});

describe("provider readiness", () => {
  it("shows what is proven and what is not: past evidence labelled as past, data flow never proven, gated and disabled capabilities with reasons", async () => {
    serve({ providers: [row({}), row({ id: "upstox", name: "Upstox", hubProviderIds: ["upstox"], verification: { level: "OFFLINE_CONTRACT_TESTS", note: "No real response yet." }, you: { ...you, connections: 1, credentialMissing: true, summary: "CONFIGURED" } })] });
    wrap(<ProviderReadinessPanel />);
    const table = await screen.findByRole("table", { name: "Provider readiness" });
    expect(within(table).getByText("Past evidence only (not current)")).toBeTruthy();
    expect(within(table).getByText("Offline contract tests only")).toBeTruthy();
    expect(within(table).getAllByText("data flow never proven")).toHaveLength(2);
    expect(within(table).getByText("credential")).toBeTruthy();
    const details = screen.getByTestId("readiness-kite");
    expect(within(details).getByText("REQUIRES PLAN")).toBeTruthy();
    expect(within(details).getByText("Read-only by design")).toBeTruthy();
    expect(within(details).getByText(/read 2026-11-15/)).toBeTruthy();
    expect(within(details).getByText("api_key, access_token, plan")).toBeTruthy(); // credential NAMES, never values
  });
  it("shows provider-reported evidence and a recent proof of data when the records have them", async () => {
    serve({ providers: [row({ you: { ...you, connections: 1, summary: "RECEIVING_DATA", auth: "AUTHENTICATED", lastSuccessfulTestAt: T, lastDataAt: T, dataFreshness: "RECENT", evidence: { plan: "connect", quoteTimestamp: "EXCHANGE" }, lastCheckAt: T, lastCheckVerdict: "AGREE" } })] });
    wrap(<ProviderReadinessPanel />);
    expect((await screen.findByText(/data proven in the last 15 minutes/)).closest("[data-freshness]")?.getAttribute("data-freshness")).toBe("RECENT");
    expect(screen.getByTestId("provider-evidence").textContent).toBe("plan: connect · quoteTimestamp: EXCHANGE");
    expect(document.querySelector('[data-verdict="AGREE"]')).toBeTruthy();
  });
});

describe("market data verification", () => {
  it("with no eligible connection it says what to do and offers no button", async () => {
    serve();
    wrap(<MarketDataVerification instances={[inst(K, "kite", { credential: { state: "NONE", activeVersion: null, versions: 0 } }), inst(U, "dhan")]} />);
    expect(await screen.findByText(/no market-data connection with a stored credential/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Run verification" })).toBeNull();
  });
  it("compares two different providers and shows a CONFLICT with both observations and no winner", async () => {
    const posts = serve();
    wrap(<MarketDataVerification instances={[inst(K, "kite"), inst(U, "upstox")]} />);
    fireEvent.change(await screen.findByLabelText("Instrument"), { target: { value: "NSE:NIFTY BANK" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /kite/ })); fireEvent.click(screen.getByRole("checkbox", { name: /upstox/ }));
    fireEvent.click(screen.getByRole("button", { name: "Run verification" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ instrument: "NSE:NIFTY BANK", instanceIds: [K, U] });
    const res = await screen.findByTestId("market-check-result");
    expect(within(res).getByText(/Neither is chosen/)).toBeTruthy();
    expect(within(res).getByText("24350.15")).toBeTruthy(); expect(within(res).getByText("24500")).toBeTruthy();
    expect(within(res).getByText(/difference 61.5193 bps \(tolerance 50 bps\)/)).toBeTruthy();
  });
  it("refuses two connections of the same provider in the browser, before any request", async () => {
    const posts = serve();
    wrap(<MarketDataVerification instances={[inst(K, "kite"), inst(K2, "kite")]} />);
    for (const cb of await screen.findAllByRole("checkbox")) fireEvent.click(cb);
    expect(screen.getByRole("alert").textContent).toMatch(/DIFFERENT providers/);
    expect((screen.getByRole("button", { name: "Run verification" }) as HTMLButtonElement).disabled).toBe(true);
    expect(posts).toHaveLength(0);
  });
  it("shows the server's refusal in plain language and a history of past checks", async () => {
    serve({ checks: [conflict], post: () => ({ status: 409, json: { error: "CONFLICT", message: "x", reasons: ["not_market_data"] } }) });
    wrap(<MarketDataVerification instances={[inst(K, "kite")]} />);
    expect(await screen.findByRole("table", { name: "Recent market data verifications" })).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: /kite/ }));
    fireEvent.click(screen.getByRole("button", { name: "Run verification" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/cannot fetch market data/);
  });
});
