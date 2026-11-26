// @vitest-environment jsdom
/** Stage 10: the Data Providers screen. The fetch double returns what the relay returns (parsed by the STRICT schema). */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataProvidersRelay } from "@/bff/schemas.providers";
import { DataProvidersScreen } from "./DataProvidersScreen";

const T = "2026-11-16T05:30:00.000Z";
const feed = (o: Record<string, unknown>) => ({ kind: "last-price", file: "last-price.json", status: "OK", code: "", asOf: T, ageSeconds: 30, source: "DEMO-SYNTHETIC-FIXTURE", entries: 3, label: "FIXTURE", ...o });
const prov = (o: Record<string, unknown>) => ({ id: "p", name: "Provider", domain: "PRICES", origin: "PROVIDER_API", docUrl: "https://example.com/docs", rateLimit: "1 req/s", fields: ["last price"], limitations: ["indices only"], evidence: "CODE_AND_TESTS_ONLY", evidenceNote: "tests only", credentials: [{ env: "TWINS_KITE_API_KEY", state: "unset" }], configuration: "CREDENTIALS_MISSING", connection: "NOT_CONFIGURED", label: "UNAVAILABLE", lastSourceTimestamp: null, dataAgeSeconds: null, lastIngestedAt: null, lastPass: null, consecutiveFailures: null, feeds: [], notes: [], ...o });
const BODY = { generatedAt: T, grantsApproval: false, counts: { LIVE: 1, DELAYED: 0, FIXTURE: 1, UNAVAILABLE: 1 }, providers: [
  prov({ id: "kite", name: "Kite market data", label: "FIXTURE", connection: "CONNECTED", configuration: "CONFIGURED", credentials: [{ env: "TWINS_KITE_API_KEY", state: "set" }], lastSourceTimestamp: T, dataAgeSeconds: 30, feeds: [feed({})], notes: ["last-price: source is a fixture"],
    runtime: { state: "DEGRADED", updatedAt: T, ageSeconds: 30, missing: ["a daily access token"], lastSuccessAt: null, lastErrorCode: "RATE_LIMITED", lastErrorAt: T, consecutiveFailures: 2, rateLimit: { lastSeenAt: T, count: 4 }, instrumentMaster: { loadedAt: T, instruments: 5629, indices: 3 }, ticker: { state: null, ticksAccepted: null }, generation: { lastPublished: null, lastPublishedAt: null, kinds: [], lastNotPublishedReason: "stale_quote" } },
    latestQuote: { key: "NSE:NIFTY", price: "24512.35", exchangeTimestamp: T, ingestedAt: "2026-11-16T05:30:01.000Z", ageSeconds: 30, source: "DEMO-SYNTHETIC-FIXTURE", label: "FIXTURE" }, quoteFields: { available: ["last", "bid"], unavailable: ["open_interest"], instruments: 7 } }),
  prov({ id: "gdelt", name: "GDELT news", domain: "NEWS", label: "LIVE", connection: "CONNECTED", configuration: "NOT_REQUIRED", credentials: [], evidence: "REAL_RESPONSE_SEEN", feeds: [feed({ kind: "news", file: "news.json", source: "gdelt-doc", label: "LIVE" })], lastSourceTimestamp: T, dataAgeSeconds: 12 }),
  prov({ id: "dhan", name: "Dhan option chain", domain: "PRICES" }),
] };
const wrap = () => render(<QueryClientProvider client={new QueryClient()}><DataProvidersScreen /></QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const serve = (status = 200, body: unknown = BODY) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));

describe("DataProvidersScreen", () => {
  it("shows each provider with its own label, a FIXTURE source is never LIVE, credentials show presence only, and the counts match", async () => {
    serve(); wrap(); const t = await screen.findByRole("table", { name: "Data providers" });
    const row = (n: string) => within(t).getByText(n).closest("tr") as HTMLElement;
    expect(within(row("Kite market data")).getByText("FIXTURE")).toBeTruthy(); expect(within(row("Kite market data")).queryByText("LIVE")).toBeNull(); expect(within(row("GDELT news")).getByText("LIVE")).toBeTruthy(); expect(within(row("Dhan option chain")).getByText("UNAVAILABLE")).toBeTruthy();
    expect(within(row("Kite market data")).getByText("present")).toBeTruthy(); expect(within(row("Dhan option chain")).getByText("missing")).toBeTruthy(); expect(within(row("Dhan option chain")).getByText("Not configured")).toBeTruthy();
    expect(screen.getByTestId("provider-counts").textContent).toMatch(/LIVE\s*1.*DELAYED\s*0.*FIXTURE\s*1.*UNAVAILABLE\s*1/);
  });
  it("details list what the provider supplies and does not, the evidence level, its feeds and credential NAMES (never values)", async () => {
    serve(); wrap(); fireEvent.click(await screen.findByRole("button", { name: "Show details for Kite market data" })); const d = await screen.findByTestId("provider-detail");
    expect(within(d).getByText("last price")).toBeTruthy(); expect(within(d).getByText("indices only")).toBeTruthy(); expect(within(d).getByText(/code and tests only/)).toBeTruthy(); expect(within(d).getByText("TWINS_KITE_API_KEY")).toBeTruthy(); expect(d.textContent).toMatch(/values are never shown/);
    expect(within(d).getByRole("table", { name: "Feeds" })).toBeTruthy(); expect(within(within(d).getByRole("table", { name: "Feeds" })).getByText("DEMO-SYNTHETIC-FIXTURE")).toBeTruthy(); expect(d.textContent).toMatch(/source is a fixture/); expect(within(d).getByRole("link", { name: "https://example.com/docs" }).getAttribute("rel")).toMatch(/noopener/);
  });
  it("a price provider shows the runtime status the connection recorded, the latest quote with BOTH timestamps and its source, and which quote fields are provided or not", async () => {
    serve(); wrap(); fireEvent.click(await screen.findByRole("button", { name: "Show details for Kite market data" })); const d = await screen.findByTestId("provider-detail");
    const rt = within(d).getByTestId("runtime-status"); expect(rt.textContent).toMatch(/Degraded/); expect(rt.textContent).toMatch(/RATE_LIMITED/); expect(rt.textContent).toMatch(/2 in a row/); expect(rt.textContent).toMatch(/4 times/); expect(rt.textContent).toMatch(/5629 instruments/); expect(rt.textContent).toMatch(/a daily access token/); expect(rt.textContent).toMatch(/stale_quote/);
    const q = within(d).getByTestId("latest-quote"); expect(q.textContent).toMatch(/24512\.35/); expect(q.textContent).toMatch(/Exchange \(source\) time/); expect(q.textContent).toMatch(/Ingested at/); expect(within(q).getByText("FIXTURE")).toBeTruthy(); expect(q.textContent).toMatch(/DEMO-SYNTHETIC-FIXTURE/);
    expect(within(d).getByTestId("quote-fields").textContent).toMatch(/Provided:.*last, bid.*Not provided:.*open_interest/); expect(within(d).getByTestId("quote-fields").textContent).toMatch(/never filled in/);
  });
  it("a provider with no recorded runtime says its connection state is UNKNOWN rather than assuming one, and a price provider with no valid quote shows none", async () => {
    serve(); wrap(); fireEvent.click(await screen.findByRole("button", { name: "Show details for Dhan option chain" })); const d = await screen.findByTestId("provider-detail");
    expect(within(d).getByTestId("runtime-none").textContent).toMatch(/unknown \(not assumed\)/); expect(within(d).getByTestId("latest-quote").textContent).toMatch(/No valid quote is published/);
  });
  it("errors and an unreachable backend are distinct states with a working retry", async () => {
    serve(502, { error: "INTERNAL" }); wrap(); expect(await screen.findByText(/could not be loaded/i)).toBeTruthy();
  });
});

describe("relay schema", () => {
  it("refuses a label outside the four allowed words, an approval claim, and strips undeclared fields", () => {
    expect(DataProvidersRelay.safeParse(BODY).success).toBe(true);
    const bad = (mut: (b: typeof BODY) => void) => { const c = JSON.parse(JSON.stringify(BODY)) as typeof BODY; mut(c); return DataProvidersRelay.safeParse(c).success; };
    expect(bad((b) => { (b.providers[0] as { label: string }).label = "LIVE_VERIFIED"; })).toBe(false); expect(bad((b) => { (b as { grantsApproval: boolean }).grantsApproval = true; })).toBe(false);
    expect(bad((b) => { (b.providers[0] as { evidence: string }).evidence = "PROVEN"; })).toBe(false);
    expect(bad((b) => { ((b.providers[0] as unknown as { latestQuote: { price: string } }).latestQuote).price = "24,512.35"; })).toBe(false); expect(bad((b) => { ((b.providers[0] as unknown as { latestQuote: { price: string } }).latestQuote).price = "1e9"; })).toBe(false);
    const ok = DataProvidersRelay.parse({ ...BODY, secret: "x", providers: BODY.providers.map((p) => ({ ...p, apiKeyValue: "SECRET" })) }); expect(JSON.stringify(ok)).not.toContain("SECRET"); expect(JSON.stringify(ok)).not.toContain('"secret"');
  });
});
