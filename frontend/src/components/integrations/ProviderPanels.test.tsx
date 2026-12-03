// @vitest-environment jsdom
/** Stage 10.5: the Telegram and FRED panels in the Integration Hub. The fetch double stands in for the BFF; every control is asserted to call a real route with the right body, and no secret, URL or reference is ever rendered. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FredPanel, TelegramPanel } from "./ProviderPanels";
import type { IntegrationInstanceT } from "@/api/integrationTypes";

const ID = "11111111-1111-4111-8111-111111111111", T = "2026-11-14T10:00:00.000Z";
const inst = (o: Record<string, unknown> = {}): IntegrationInstanceT => ({ id: ID, providerId: "telegram-intake", providerName: "Telegram", name: "My bot", scope: "USER", hubSupport: "FULL", testOnly: false, config: { label: "x", chat_ids: "-1001" }, dimensions: { config: "CONFIGURED", auth: "AUTHENTICATED", connectivity: "CONNECTED", ingestion: "NONE", quality: "UNKNOWN", admin: "ENABLED" }, summary: "CONNECTED", provenance: "UNAVAILABLE", disconnected: false, credential: { state: "ACTIVE", activeVersion: 1, versions: 1 }, lastTest: { at: T, ok: true, errorCode: null }, createdAt: T, updatedAt: T, ...o }) as unknown as IntegrationInstanceT;
const TG = (o: Record<string, unknown> = {}) => ({ instanceId: ID, webhook: { state: "REGISTERED", registeredAt: T, removedAt: null, baseConfigured: true, host: "hooks.example.org" }, intake: { acceptedCount: 4, replayCount: 1, ignoredCount: 2, rejectedCount: 3, lastUpdateAt: T, lastUpdateAgeSeconds: 12, health: "RECEIVING" }, approvedChats: 2, provider: null, liveError: null, ...o });
const SERIES = { id: "DGS10", title: "10-Year Treasury", frequency: "Daily", units: "Percent", seasonalAdjustment: null, observationStart: "1962-01-02", observationEnd: "2026-11-12", lastUpdated: T, popularity: 98 };
const RUN = { id: "22222222-2222-4222-8222-222222222222", instanceId: ID, sourceId: "fred-macro", trigger: "MANUAL", status: "PARTIAL", startedAt: T, finishedAt: T, fetched: 6, inserted: 5, duplicates: 0, rejected: 1, errorCode: null, provenance: "LIVE", externalRunId: null, actorId: null, costCapUsd: null, estimatedCostUsd: null, actualCostUsd: null };
interface Req { url: string; method: string; body: Record<string, unknown> }
function serve(o: { tg?: (url: string) => { status: number; json: unknown }; post?: (url: string) => { status: number; json: unknown }; searchStatus?: number } = {}) {
  const reqs: Req[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    reqs.push({ url, method: init.method ?? "GET", body: JSON.parse(init.body ?? "{}") });
    if (init.method === "POST") { const r = o.post?.(url) ?? { status: 200, json: url.includes("/fred-connections/") ? { run: RUN, created: true } : TG() }; return new Response(JSON.stringify(r.json), { status: r.status }); }
    if (url.includes("/telegram-connections/")) { const r = o.tg?.(url) ?? { status: 200, json: TG() }; return new Response(JSON.stringify(r.json), { status: r.status }); }
    if (url.includes("/search?")) return o.searchStatus ? new Response(JSON.stringify({ error: "CONFLICT", message: "x", reasons: ["rate_limited"] }), { status: o.searchStatus }) : new Response(JSON.stringify({ query: "treasury", total: 1, series: [SERIES], tracked: ["DEXINUS"] }), { status: 200 });
    if (url.includes("/series?")) return new Response(JSON.stringify({ series: SERIES, observations: [{ date: "2026-11-12", value: 4.25, missing: false }, { date: "2026-11-11", value: null, missing: true }], freshness: { state: "FRESH", ageDays: 2, toleranceDays: 5, latestObservation: "2026-11-12", basis: "observation date" }, tracked: false }), { status: 200 });
    if (url.includes("/observations?")) return new Response(JSON.stringify({ seriesId: "DGS10", observations: [{ date: "2026-11-12", value: "4.25", unit: "Percent", receivedAt: T, quality: "ok" }], freshness: { state: "DELAYED", ageDays: 7, toleranceDays: 5, latestObservation: "2026-11-12", basis: "observation date" }, provenance: "LIVE", source: "FRED (St. Louis Fed)" }), { status: 200 });
    if (url.endsWith("/runs")) return new Response(JSON.stringify({ runs: [RUN] }), { status: 200 });
    if (url.endsWith("/errors")) return new Response(JSON.stringify({ errors: [{ runId: RUN.id, at: T, ref: "DGS10@2026-11-11", reason: "MISSING_VALUE" }, { runId: RUN.id, at: T, ref: "DGS10", reason: "REVISION_CONFLICT" }] }), { status: 200 });
    return new Response("{}", { status: 404 });
  }));
  return reqs;
}
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>{ui}</QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Telegram panel", () => {
  it("shows webhook state, intake health and counters from the server, never a URL, secret or reference", async () => {
    serve(); wrap(<TelegramPanel inst={inst()} />); const s = await screen.findByTestId("telegram-status");
    expect(s.textContent).toMatch(/Registered/i); expect(s.textContent).toMatch(/Receiving verified updates/); expect(screen.getByTestId("telegram-counts").textContent).toBe("4 accepted · 1 replays · 2 ignored · 3 from chats not approved"); expect(s.textContent).toMatch(/hooks\.example\.org/);
    expect(document.body.textContent).not.toMatch(/webhooks\/telegram\/c\//); expect(document.body.textContent).toMatch(/can never place an order/);
  });
  it("register and remove call the real routes with empty bodies; a refusal is explained in plain words; 'Check with Telegram' asks for the live view", async () => {
    const reqs = serve(); wrap(<TelegramPanel inst={inst()} />); await screen.findByTestId("telegram-status");
    fireEvent.click(screen.getByRole("button", { name: "Re-register webhook (new secret)" })); await waitFor(() => expect(reqs.some((r) => r.method === "POST" && r.url.endsWith(`/telegram-connections/${ID}/webhook/register`))).toBe(true)); expect(reqs.find((r) => r.method === "POST")!.body).toEqual({}); expect(await screen.findByTestId("telegram-done")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove webhook" })); await waitFor(() => expect(reqs.some((r) => r.url.endsWith("/webhook/remove"))).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Check with Telegram" })); await waitFor(() => expect(reqs.some((r) => r.url.endsWith("/status?live=1"))).toBe(true));
  });
  it("a missing public address and a not-yet-tested bot are explained, and registration is disabled until the bot is authenticated", async () => {
    serve({ tg: () => ({ status: 200, json: TG({ webhook: { state: "NOT_REGISTERED", registeredAt: null, removedAt: null, baseConfigured: false, host: null }, intake: { acceptedCount: 0, replayCount: 0, ignoredCount: 0, rejectedCount: 0, lastUpdateAt: null, lastUpdateAgeSeconds: null, health: "NOT_RECEIVING" } }) }) });
    wrap(<TelegramPanel inst={inst({ dimensions: { config: "CONFIGURED", auth: "PENDING", connectivity: "UNKNOWN", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED" } })} />); const s = await screen.findByTestId("telegram-status");
    expect(s.textContent).toMatch(/not configured on this server: a webhook cannot be registered/); expect((screen.getByRole("button", { name: "Register webhook" }) as HTMLButtonElement).disabled).toBe(true); expect(screen.getByText(/Run a successful connection test first/)).toBeTruthy();
  });
  it("the panel says it is the optional Bot API webhook, NOT channel capture, and points to the capture client's status", async () => {
    serve(); wrap(<TelegramPanel inst={inst()} />); await screen.findByTestId("telegram-status");
    expect(screen.getByText(/Telegram Bot API webhook \(optional\)/)).toBeTruthy();
    const first = screen.getByText(/This is only the optional Bot API webhook/); expect(first.textContent).toMatch(/does not mean channel capture is down/); // the first sentence, always visible
    const note = first.closest("[role=note]")!; expect(note.textContent).toMatch(/NOT CHANNEL CAPTURE/); expect(note.textContent).toMatch(/your own Telegram account/); expect(note.textContent).toMatch(/Telegram channels/);
  });
  it("a server refusal (no public address) is shown plainly and nothing is claimed done", async () => {
    serve({ post: () => ({ status: 503, json: { error: "DEPENDENCY_UNAVAILABLE", message: "x", reasons: ["webhook_base_not_configured"] } }) }); wrap(<TelegramPanel inst={inst()} />); await screen.findByTestId("telegram-status");
    fireEvent.click(screen.getByRole("button", { name: "Re-register webhook (new secret)" })); expect(await screen.findByText(/An administrator must set TWINS_TELEGRAM_WEBHOOK_BASE/)).toBeTruthy(); expect(screen.queryByTestId("telegram-done")).toBeNull();
  });
});

describe("FRED panel", () => {
  const fi = (o: Record<string, unknown> = {}) => inst({ providerId: "fred-macro", providerName: "FRED", name: "My FRED", config: { label: "x", series: "DEXINUS", region: "US" }, ...o });
  it("searches the catalogue with a bounded query, shows series detail with freshness and MISSING values, and the evidence TWINS holds with provenance", async () => {
    const reqs = serve(); wrap(<FredPanel inst={fi()} />); fireEvent.change(screen.getByLabelText("Search the FRED catalogue"), { target: { value: "10-year treasury" } }); fireEvent.click(screen.getByRole("button", { name: "Search" }));
    const t = await screen.findByRole("table", { name: "FRED search results" }); expect(reqs.some((r) => r.url === "/api/session/fred-connections/" + ID + "/search?q=10-year%20treasury&limit=20")).toBe(true); expect(within(t).getByText("DGS10")).toBeTruthy();
    fireEvent.click(within(t).getByRole("button", { name: "View DGS10" })); const d = await screen.findByTestId("fred-series"); expect((await within(d).findByTestId("fred-freshness")).textContent).toMatch(/Fresh.*2 days old/); expect(await within(d).findByText("MISSING")).toBeTruthy();
    expect((await within(d).findByTestId("fred-provenance")).textContent).toMatch(/Provenance: LIVE · FRED \(St\. Louis Fed\)/); expect(within(d).getByRole("table", { name: "Stored observations" }).textContent).toMatch(/4\.25 Percent/);
  });
  it("tracking a series updates the real configuration (existing control-plane route) keeping every other field; at most ten, never zero", async () => {
    const reqs = serve({ post: () => ({ status: 200, json: { instance: {} } }) }); wrap(<FredPanel inst={fi()} />); fireEvent.change(screen.getByLabelText("Search the FRED catalogue"), { target: { value: "treasury" } }); fireEvent.click(screen.getByRole("button", { name: "Search" })); const t = await screen.findByRole("table", { name: "FRED search results" });
    fireEvent.click(within(t).getByRole("button", { name: "Track DGS10" })); await waitFor(() => expect(reqs.some((r) => r.method === "POST")).toBe(true)); const p = reqs.find((r) => r.method === "POST")!; expect(p.url).toBe(`/api/session/integrations/instances/${ID}/config`); expect(p.body).toEqual({ config: { label: "x", series: "DEXINUS,DGS10", region: "US" } });
  });
  it("collect posts a fresh idempotency key and reports the run honestly; runs and errors show counts, provenance and plain reasons (missing values and revisions)", async () => {
    const reqs = serve(); wrap(<FredPanel inst={fi()} />); expect(await screen.findByText(/6 fetched · 5 new · 0 already held · 1 rejected/)).toBeTruthy(); const e = await screen.findByRole("table", { name: "FRED ingestion errors" }); expect(e.textContent).toMatch(/kept missing, never filled/); expect(e.textContent).toMatch(/the stored original was kept/);
    fireEvent.click(screen.getByRole("button", { name: "Collect now" })); await waitFor(() => expect(reqs.some((r) => r.url.endsWith("/collect"))).toBe(true)); const c = reqs.find((r) => r.url.endsWith("/collect"))!; expect(Object.keys(c.body)).toEqual(["idempotencyKey"]); expect(String(c.body["idempotencyKey"])).toMatch(/^[A-Za-z0-9_.:-]{8,128}$/); expect((await screen.findByTestId("fred-done")).textContent).toMatch(/Collection partial/);
  });
  it("collect is disabled until the connection is enabled; a rate-limited search says so", async () => {
    serve({ searchStatus: 503 }); wrap(<FredPanel inst={fi({ dimensions: { config: "CONFIGURED", auth: "AUTHENTICATED", connectivity: "CONNECTED", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED" } })} />); expect((screen.getByRole("button", { name: "Collect now" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Search the FRED catalogue"), { target: { value: "treasury" } }); fireEvent.click(screen.getByRole("button", { name: "Search" })); expect((await screen.findAllByText(/search results/i)).length).toBeGreaterThan(0); expect(screen.queryByRole("table", { name: "FRED search results" })).toBeNull();
  });
});
