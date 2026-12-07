// @vitest-environment jsdom
/**
 * 0116 (owner request 7 Dec 2026): the administrator connects ANY ONE of three market-data sources on Connections. Rendered with the hub's routes answered by a small in-memory double (no
 * server, no provider): the "Market data source" card offers Kite, Upstox and Dhan with one honest hint each and no prices; the Dhan card shows its facts, pastes the Client ID and the token
 * in ONE dialog through the hub's own routes (create, credentials, test, enable; the token is sent once and never shown again), and says "Paste a new token" when the token has expired or the
 * renewal keeps failing.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/state/dataState";
import type { IntegrationInstanceT } from "./integrationTypes";

const TOKEN = ["eyJdhan", "x".repeat(40), "tail"].join(".");
const calls: Array<{ path: string; method: string; body: unknown }> = [];
const state: { source: "KITE" | "UPSTOX" | "DHAN"; instances: IntegrationInstanceT[] } = { source: "KITE", instances: [] };
const HOUR = 3_600_000;
const dhanInstance = (o: { expiresInHours?: number; summary?: IntegrationInstanceT["summary"]; auth?: string; admin?: string; renewal?: NonNullable<IntegrationInstanceT["credential"]["renewal"]>; unconfirmed?: string[] } = {}): IntegrationInstanceT => {
  const at = new Date(Date.now() + (o.expiresInHours ?? 20) * HOUR).toISOString(), now = new Date().toISOString();
  return { id: "66660003-0000-4000-8000-000000000001", providerId: "dhan-data", providerName: "Dhan (market data)", name: "Dhan market data", scope: "USER", hubSupport: "FULL", testOnly: false, config: { client_id: "1000000001" },
    dimensions: { config: "CONFIGURED", auth: o.auth ?? "AUTHENTICATED", connectivity: "CONNECTED", ingestion: "NONE", quality: "UNKNOWN", admin: o.admin ?? "ENABLED" }, summary: o.summary ?? "CONNECTED", provenance: "LIVE", disconnected: false,
    credential: { state: "ACTIVE", activeVersion: 1, versions: 1, storedAt: now, fields: [{ key: "access_token", hint: "tail" }], expiry: { at, basis: "PROVIDER_REPORTED", passed: Date.parse(at) <= Date.now() }, renewal: o.renewal ?? { lastAt: null, lastFailedAt: null, lastErrorCode: null } },
    login: null, marketData: { instruments: ["NSE:NIFTY 50", "NSE:NIFTY BANK", "BSE:SENSEX"].map((id) => ({ id, verified: !(o.unconfirmed ?? []).includes(id) })) } /* all three Dhan IDs are confirmed (7 Dec 2026) */, lastTest: { at: now, ok: true, errorCode: null }, lastVerifiedAt: now, lastDataAt: null, createdAt: now, updatedAt: now };
};
const sourceView = () => ({ version: "market-data-source-v1", source: state.source, chosenAt: null, feedOwner: true, upstoxValidityDays: 365, dhanValidityHours: 24 });
vi.mock("./client", () => ({
  getSessionRoute: async (path: string) => {
    if (path === "/integrations/market-data-source") return sourceView();
    if (path === "/integrations/instances") return { instances: state.instances };
    throw new ApiError(404, "NOT_FOUND", "not found");
  },
  apiFetch: async (path: string, init: { method?: string; body?: unknown } = {}) => {
    if (path === "/api/auth/capabilities") return { setupOpen: false, emailDelivery: false, emailOutbox: false }; // the e-mail card's own read
    const p = path.replace("/api/session", ""); calls.push({ path: p, method: init.method ?? "GET", body: init.body });
    if (p === "/integrations/market-data-source") { const want = (init.body as { source: "KITE" | "UPSTOX" | "DHAN" }).source; if (want === "DHAN" && !state.instances.some((i) => i.providerId === "dhan-data")) throw new ApiError(409, "CONFLICT", "connect a working Dhan access token first", ["dhan_not_ready", "no_dhan_connection"]); state.source = want; return sourceView(); }
    if (p === "/integrations/instances") { state.instances = [dhanInstance({ auth: "NONE", admin: "DISABLED", summary: "CONFIGURED" })]; return { instance: state.instances[0], created: true }; }
    if (p.endsWith("/credentials")) return { instance: state.instances[0], version: 1, created: true };
    if (p.endsWith("/test")) return { instance: state.instances[0], result: { ok: true, errorCode: null, latencyMs: 5, authenticated: true, receivingData: null, evidence: { dataPlan: "INACTIVE", tokenExpiry: "VALID" } } };
    if (p.endsWith("/enable")) { state.instances = [dhanInstance()]; return { instance: state.instances[0] }; }
    throw new ApiError(404, "NOT_FOUND", "not found");
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/integrations", useRouter: () => ({ push: () => undefined, replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const mount = async () => {
  const { ConnectionCards } = await import("@/screens/admin/ConnectCards");
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><ConnectionCards /></QueryClientProvider>);
  const dhan = await screen.findByTestId("conn-dhan"), source = screen.getByTestId("conn-source");
  await waitFor(() => expect(within(source).getByRole("group", { name: "Market data source" })).toBeTruthy());
  return { dhan, source };
};
afterEach(() => { cleanup(); calls.length = 0; state.source = "KITE"; state.instances = []; });

describe("Connections: any one of three market-data sources", () => {
  it("the source card offers Kite, Upstox and Dhan with one hint each and no prices; Dhan is refused until a working Dhan connection exists", async () => {
    const { source, dhan } = await mount();
    const choices = within(source).getByRole("group", { name: "Market data source" });
    expect(within(choices).getAllByRole("button").map((b) => b.textContent)).toEqual(["Kite (sign in every morning)", "Upstox (one token, valid 1 year)", "Dhan (token renewed by TWINS each day; needs Dhan's Data API plan)"]);
    expect(source.textContent).not.toMatch(/₹|Rs\.?\s?\d|\d+\s?\/\s?month/i);
    await waitFor(() => expect(dhan.textContent).toContain("Not connected")); expect(dhan.textContent).toContain("No: Kite is chosen"); expect(within(dhan).getByRole("button", { name: "Paste Dhan token" })).toBeTruthy();
    fireEvent.click(within(choices).getByRole("button", { name: /^Dhan / }));
    const ask = await screen.findByRole("dialog", { name: "Use Dhan for market data?" });
    expect(ask.textContent).toContain("renews the Dhan token by itself"); expect(ask.textContent).toContain("No daily Kite sign-in reminder is sent"); expect(ask.textContent).toContain("lot sizes: those still come from the last Kite or Upstox refresh"); expect(ask.textContent).not.toContain("not read until");
    expect(within(dhan).getByTestId("conn-dhan-lots").textContent).toContain("lot sizes still come from the last Kite or Upstox refresh"); // said on the card even before a token is pasted
    fireEvent.click(within(ask).getByRole("button", { name: "Use Dhan" }));
    await waitFor(() => expect(within(ask).getByRole("alert").textContent).toContain("Dhan can be chosen only once your Dhan access token is pasted, checked and switched on."));
    expect(calls).toEqual([{ path: "/integrations/market-data-source", method: "POST", body: { source: "DHAN" } }]);
  });
  it("Paste Dhan token: Client ID and token in ONE dialog; create, store, check, switch on through the hub's routes; the token is sent once and is not on the page afterwards", async () => {
    const { dhan } = await mount();
    fireEvent.click(within(dhan).getByRole("button", { name: "Paste Dhan token" }));
    const dlg = await screen.findByRole("dialog", { name: "Paste the Dhan token" }), save = within(dlg).getByRole("button", { name: "Save and check the token" }) as HTMLButtonElement;
    expect(dlg.textContent).toContain("never asks for your Dhan password, PIN or TOTP"); expect(save.disabled).toBe(true);
    expect(within(dlg).queryByLabelText(/password|pin|totp/i)).toBeNull();
    fireEvent.change(within(dlg).getByLabelText("Dhan Client ID"), { target: { value: "10000abc" } }); fireEvent.change(within(dlg).getByLabelText("Access token"), { target: { value: TOKEN } });
    expect(save.disabled).toBe(true); expect(dlg.textContent).toContain("Digits only");
    fireEvent.change(within(dlg).getByLabelText("Dhan Client ID"), { target: { value: "1000000001" } });
    expect((within(dlg).getByLabelText("Access token") as HTMLInputElement).type).toBe("password");
    expect(save.disabled).toBe(false); fireEvent.click(save);
    const done = await screen.findByRole("dialog", { name: "The Dhan token works" });
    expect(calls.map((c) => `${c.method} ${c.path.replace(/[0-9a-f-]{36}/, ":id")}`)).toEqual(["POST /integrations/instances", "POST /integrations/instances/:id/credentials", "POST /integrations/instances/:id/test", "POST /integrations/instances/:id/enable"]);
    expect(calls[0]?.body).toEqual({ providerId: "dhan-data", name: "Dhan market data", config: { client_id: "1000000001" } }); // the token is never configuration
    expect(calls[1]?.body).toMatchObject({ secret: { access_token: TOKEN } }); expect(Object.keys((calls[1]?.body as { secret: Record<string, string> }).secret)).toEqual(["access_token"]);
    expect(calls.filter((c) => JSON.stringify(c.body ?? "").includes(TOKEN))).toHaveLength(1); expect(document.body.innerHTML).not.toContain(TOKEN);
    expect(done.textContent).toContain("TWINS renews it by itself"); expect(done.textContent).toContain("The Data API plan is not active"); expect(done.textContent).toContain("choose Dhan under Market data source");
    fireEvent.click(within(done).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(within(dhan).getByText("Connected")).toBeTruthy());
    expect(within(dhan).getByTestId("conn-dhan-expires").textContent).not.toContain("expired"); expect(dhan.textContent).toContain("Not yet: the token was pasted");
    expect(within(dhan).queryByTestId("conn-dhan-indices")).toBeNull(); // NIFTY, BANKNIFTY and SENSEX are all confirmed: no index is left unread, so the line is gone
    expect(within(dhan).getByTestId("conn-dhan-lots").textContent).toBe("With Dhan chosen, option lot sizes still come from the last Kite or Upstox refresh.");
    expect(within(dhan).getByRole("button", { name: "Paste a new token" })).toBeTruthy();
  });
  it("with Dhan chosen the cards say who feeds TWINS; a renewed token shows when it was renewed", async () => {
    state.source = "DHAN"; state.instances = [dhanInstance({ renewal: { lastAt: "2026-12-07T04:00:00.000Z", lastFailedAt: null, lastErrorCode: null } })];
    const { dhan, source } = await mount();
    await waitFor(() => expect(within(dhan).getByTestId("conn-dhan-renewed").textContent).toMatch(/7 Dec/));
    expect(within(source).getByRole("button", { name: /^Dhan / }).getAttribute("aria-pressed")).toBe("true"); expect(dhan.textContent).not.toContain("is chosen");
    await waitFor(() => expect(screen.getByTestId("conn-upstox").textContent).toContain("No: Dhan is chosen"));
    expect(screen.queryByText(/Paste a new token to be safe|has expired/)).toBeNull();
  });
  it("an index whose Dhan ID the server reports as NOT confirmed would be named on the card and in the confirmation, never silently skipped (none is today)", async () => {
    state.instances = [dhanInstance({ unconfirmed: ["BSE:SENSEX"] })];
    const { dhan, source } = await mount();
    await waitFor(() => expect(within(dhan).getByTestId("conn-dhan-indices").textContent).toBe("From Dhan, TWINS reads NIFTY 50, NIFTY BANK today. Not yet: SENSEX (the Dhan ID is not confirmed)."));
    fireEvent.click(within(source).getByRole("button", { name: /^Dhan / }));
    expect((await screen.findByRole("dialog", { name: "Use Dhan for market data?" })).textContent).toContain("SENSEX is not read until the Dhan ID is confirmed.");
  });
  it("an expired token, or a renewal that keeps failing, says 'Paste a new token'", async () => {
    state.source = "DHAN"; state.instances = [dhanInstance({ expiresInHours: -1, summary: "EXPIRED", auth: "EXPIRED", admin: "DISABLED" })];
    const expired = await mount();
    await waitFor(() => expect(expired.dhan.textContent).toContain("Token expired")); expect(expired.dhan.textContent).toContain("Paste a new token."); expect(expired.dhan.textContent).toContain("an expired token cannot be renewed");
    expect(within(expired.dhan).getByTestId("conn-dhan-expires").textContent).toContain("(expired)");
    cleanup(); state.instances = [dhanInstance({ expiresInHours: 5, renewal: { lastAt: null, lastFailedAt: new Date().toISOString(), lastErrorCode: "NETWORK" } })];
    const failing = await mount();
    await waitFor(() => expect(failing.dhan.textContent).toContain("Renewal failing")); expect(failing.dhan.textContent).toContain("Paste a new token to be safe."); expect(failing.dhan.textContent).toContain("TWINS could not renew the token");
  });
});
