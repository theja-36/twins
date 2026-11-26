// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INTEGRATION_WRITE_BODIES, OwnerOptionFeedRefreshRelay } from "@/bff/schemas.integrations";
import { matchWriteRoute } from "@/bff/allowlist";
import { violations } from "@/test/axe";
import { OptionDataPanel, optionReason } from "./OptionDataPanel";

/**
 * Owner decision D15: option data is a SEPARATE button from the market feed. The server decides who may press it and what is read; the panel sends the connection id and reports, in plain words,
 * what was written and why anything was left out. It shows no price.
 */
const ID = "00000000-0000-4000-8000-000000000042", INST = { id: ID, providerId: "kite", name: "My Kite" } as never, H = "a".repeat(64);
const OK = {
  status: "WRITTEN", version: "owner-option-feed-v1", provider: "kite", asOf: "2026-11-02T05:00:00.000Z", requests: 3, referenceAsOf: "2026-11-02T04:59:58.000Z", instruments: { inScope: 9120, rejected: 0 },
  underlyings: [{ underlying: "NIFTY", status: "OK", detail: null, expiries: ["2026-11-03", "2026-11-10"], contracts: 124 }, { underlying: "BANKNIFTY", status: "NO_INDEX_QUOTE", detail: "stale", expiries: [], contracts: 0 }],
  kinds: [{ kind: "instrument-reference", status: "included", requested: 9117, included: 9117, asOf: "2026-11-02T04:59:58.000Z", missing: [] }, { kind: "quotes", status: "included", requested: 126, included: 120, asOf: "2026-11-02T04:59:40.000Z", missing: [{ reason: "stale", count: 4 }, { reason: "brand_new_code", count: 2 }] },
    { kind: "option-quotes", status: "included", requested: 124, included: 118, asOf: "2026-11-02T04:59:40.000Z", missing: [{ reason: "stale", count: 6 }] }, { kind: "option-chain", status: "omitted", requested: 2, included: 0, asOf: null, missing: [{ reason: "row_stale", count: 2 }] }],
  written: ["instrument-reference", "quotes", "option-quotes"], snapshots: { "instrument-reference": H, quotes: H, "option-quotes": H },
};
function serve(answer: { status: number; body: unknown }) {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: { method?: string; body?: string }) => { calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body) : null }); return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } }); }));
  return calls;
}
const show = () => render(<QueryClientProvider client={new QueryClient()}><OptionDataPanel inst={INST} /></QueryClientProvider>);
const press = () => fireEvent.click(screen.getByRole("button", { name: "Refresh option data", hidden: true }));
const result = () => screen.getByTestId("option-data-result").textContent ?? "";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("option data panel", () => {
  it("is closed by default, makes no request until ITS button is pressed, sends only the connection id to the option route, and never the market-feed route", async () => {
    const calls = serve({ status: 200, body: OwnerOptionFeedRefreshRelay.parse(OK) }), { container } = show();
    expect((screen.getByTestId("option-data") as HTMLDetailsElement).open).toBe(false); expect(calls).toEqual([]);
    expect(screen.queryByRole("button", { name: "Refresh my market feed", hidden: true })).toBeNull();
    press(); await waitFor(() => expect(result()).toContain("Option data updated."));
    expect(calls).toHaveLength(1); expect(calls[0]).toMatchObject({ method: "POST", body: { instanceId: ID } }); expect(calls[0]?.url).toMatch(/\/api\/session\/integrations\/option-data\/refresh$/);
    expect(await violations(container)).toEqual([]);
  });
  it("reports each document: what was written, how much, and why the rest was left out; an unknown reason code is shown, never hidden", async () => {
    serve({ status: 200, body: OK }); show(); press(); await waitFor(() => expect(result()).toContain("Option data updated."));
    const t = result();
    expect(t).toContain("3 requests to the provider");
    expect(t).toContain("Instrument list: updated, 9117 of 9117 contracts.");
    expect(t).toContain("Quotes: updated, 120 of 126 instruments; left out: 4 the quote was too old; 2 brand new code.");
    expect(t).toContain("Option quotes: updated, 118 of 124 contracts; left out: 6 the quote was too old.");
    expect(t).toContain("Option chain: not written (2 a strike in the chain had a quote that was too old). The previous file was left as it was.");
    expect(t).toContain("NIFTY: 124 option contracts read for 2026-11-03 and 2026-11-10.");
    expect(t).toContain("BANKNIFTY: no options were requested, because the index had no usable quote: its quote was too old (the market may be closed).");
    expect(t).not.toMatch(/implied|delta|premium \d/i); expect(optionReason("some_new_reason")).toBe("some new reason");
  });
  it("nothing usable: says so and claims no update; malformed rows of the instrument list are counted, not hidden", async () => {
    serve({ status: 200, body: { ...OK, status: "NOTHING_USABLE", written: [], snapshots: {}, instruments: { inScope: 9120, rejected: 3 }, kinds: OK.kinds.map((k) => ({ ...k, status: "omitted", included: 0, asOf: null })) } }); show(); press();
    await waitFor(() => expect(result()).toContain("Nothing usable was read. The previous files were left as they were."));
    expect(result()).not.toContain("Option data updated"); expect(result()).toContain("3 rows of the instrument list were refused as malformed and left out; nothing was repaired.");
  });
  it.each([["INSTRUMENTS", "TIMEOUT", "while reading the instrument list: the provider took too long to answer"], ["OPTION_QUOTES", "CREDENTIAL_EXPIRED", "while reading the option quotes: the sign-in has expired; sign in to the provider again"], ["INDEX_QUOTES", "SOMETHING_ELSE", "while reading the index quotes: the provider did not answer"]])
  ("a provider failure (%s, %s) says where the read stopped and that nothing was written", async (stage, errorCode, text) => {
    serve({ status: 200, body: OwnerOptionFeedRefreshRelay.parse({ status: "PROVIDER_ERROR", version: "owner-option-feed-v1", provider: "kite", asOf: OK.asOf, stage, errorCode, written: [] }) }); show(); press();
    await waitFor(() => expect(result()).toContain("Nothing was written.")); expect(result()).toContain(text); expect(result()).toContain("The previous files were left as they were."); expect(result()).not.toContain("updated");
  });
  it.each([
    [403, "FORBIDDEN", "no_licensed_market_feed_for_this_account", "The market feed on this platform is set up for another account."], [409, "CONFLICT", "no_feed_owner", "No market feed owner is set on this server yet."],
    [409, "CONFLICT", "no_option_data", "This connection cannot supply option data."], [409, "CONFLICT", "credential_expired", "Sign in to the provider again first."], [503, "DEPENDENCY_UNAVAILABLE", "something_new", "The option data could not be refreshed."],
  ])("a refusal (%i %s, %s) is explained in plain words and shows no result", async (status, error, reason, text) => {
    serve({ status, body: { error, message: "refused", reasons: [reason] } }); show(); press();
    await waitFor(() => expect(screen.getByRole("alert", { hidden: true }).textContent).toBe(text));
    expect(screen.queryByTestId("option-data-result")).toBeNull();
  });
  it("the relay accepts exactly a connection id on exactly this path, and its answer can carry no price, credential or extra field", () => {
    expect(matchWriteRoute("/integrations/option-data/refresh")?.entry.id).toBe("integrations.optionDataRefresh");
    const Body = INTEGRATION_WRITE_BODIES["integrations.optionDataRefresh"];
    expect(Body.safeParse({ instanceId: ID }).success).toBe(true);
    for (const bad of [{}, { instanceId: "42" }, { instanceId: ID, underlyings: ["RELIANCE"] }, { instanceId: ID, strikes: 50 }, { instanceId: ID, userId: ID }]) expect(Body.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    const relayed = OwnerOptionFeedRefreshRelay.parse({ ...OK, documents: { quotes: { "NSE:NIFTY": { last: 25000 } } }, access_token: "x" }) as Record<string, unknown>;
    expect(relayed["documents"]).toBeUndefined(); expect(relayed["access_token"]).toBeUndefined();
    expect(OwnerOptionFeedRefreshRelay.safeParse({ ...OK, snapshots: { quotes: "not-a-hash" } }).success).toBe(false);
    expect(OwnerOptionFeedRefreshRelay.safeParse({ ...OK, written: ["ohlc"] }).success).toBe(false);
  });
});
