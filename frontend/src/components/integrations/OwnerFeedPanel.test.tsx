// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OwnerFeedRefreshBody, OwnerFeedRefreshRelay } from "@/bff/schemas.integrations";
import { matchWriteRoute } from "@/bff/allowlist";
import { violations } from "@/test/axe";
import { OwnerFeedPanel } from "./OwnerFeedPanel";

/** Owner decisions D3 / D13: the refresh button. The server decides who may press it and what is read; the panel sends the connection id and reports the answer, including a refusal, in plain words. */
const ID = "00000000-0000-4000-8000-000000000042", INST = { id: ID, providerId: "kite", name: "My Kite" } as never;
const OK = { status: "WRITTEN", version: "owner-feed-v1", provider: "kite", asOf: "2026-11-02T05:00:00.000Z", written: ["ohlc", "last-price"], instruments: [{ instrument: "NSE:NIFTY", status: "OK", bars: 250, lastBarAt: "2026-11-02T04:45:00.000Z", detail: null }, { instrument: "BSE:SENSEX", status: "NO_DATA", bars: 0, lastBarAt: null, detail: null }] };
function serve(answer: { status: number; body: unknown }) {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: { method?: string; body?: string }) => { calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body) : null }); return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } }); }));
  return calls;
}
const show = () => render(<QueryClientProvider client={new QueryClient()}><OwnerFeedPanel inst={INST} /></QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("owner feed panel", () => {
  it("is closed by default, makes no request until the button is pressed, and sends only the connection id", async () => {
    const calls = serve({ status: 200, body: OwnerFeedRefreshRelay.parse(OK) }), { container } = show();
    expect((screen.getByTestId("owner-feed") as HTMLDetailsElement).open).toBe(false); expect(calls).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Refresh my market feed", hidden: true }));
    await waitFor(() => expect(screen.getByTestId("owner-feed-result").textContent).toContain("Feed updated."));
    expect(calls).toHaveLength(1); expect(calls[0]).toMatchObject({ method: "POST", body: { instanceId: ID } }); expect(calls[0]?.url).toMatch(/\/api\/session\/integrations\/market-feed\/refresh$/);
    expect(screen.getByTestId("owner-feed-result").textContent).toContain("NSE:NIFTY: updated, newest bar"); expect(screen.getByTestId("owner-feed-result").textContent).toContain("BSE:SENSEX: no bars returned");
    expect(await violations(container)).toEqual([]);
  });
  it("says so when nothing usable was read, and claims no update", async () => {
    serve({ status: 200, body: { ...OK, status: "NOTHING_USABLE", written: [], instruments: [{ instrument: "NSE:NIFTY", status: "PROVIDER_ERROR", bars: 0, lastBarAt: null, detail: null }] } }); show();
    fireEvent.click(screen.getByRole("button", { name: "Refresh my market feed", hidden: true }));
    await waitFor(() => expect(screen.getByTestId("owner-feed-result").textContent).toContain("Nothing usable was read. The previous snapshot was left as it was."));
    expect(screen.getByTestId("owner-feed-result").textContent).not.toContain("Feed updated"); expect(screen.getByTestId("owner-feed-result").textContent).toContain("the provider did not answer");
  });
  it.each([
    [403, "FORBIDDEN", "no_licensed_market_feed_for_this_account", "The market feed on this platform is set up for another account."], [409, "CONFLICT", "no_feed_owner", "No market feed owner is set on this server yet."],
    [409, "CONFLICT", "credential_expired", "Sign in to the provider again first."], [409, "CONFLICT", "not_enabled", "Turn this connection on first."], [503, "DEPENDENCY_UNAVAILABLE", "something_new", "The feed could not be refreshed."],
  ])("a refusal (%i %s, %s) is explained in plain words and shows no result", async (status, error, reason, text) => {
    serve({ status, body: { error, message: "refused", reasons: [reason] } }); show();
    fireEvent.click(screen.getByRole("button", { name: "Refresh my market feed", hidden: true }));
    await waitFor(() => expect(screen.getByRole("alert", { hidden: true }).textContent).toBe(text));
    expect(screen.queryByTestId("owner-feed-result")).toBeNull();
  });
  it("the relay accepts exactly a connection id on exactly this path", () => {
    expect(matchWriteRoute("/integrations/market-feed/refresh")?.entry.id).toBe("integrations.marketFeedRefresh");
    expect(OwnerFeedRefreshBody.safeParse({ instanceId: ID }).success).toBe(true);
    for (const bad of [{}, { instanceId: "42" }, { instanceId: ID, instruments: ["NSE:RELIANCE"] }, { instanceId: ID, userId: ID }]) expect(OwnerFeedRefreshBody.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
});
