// @vitest-environment jsdom
/** R4.1: setup steps, credential metadata, provider sign-in and the redirect callback in the Integration Hub. The fetch double stands in for the BFF; every value shown must come from it. All data is SYNTHETIC. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseLoginCallback } from "@/api/integrationHooks";
import type { IntegrationInstanceT, IntegrationManifestT } from "@/api/integrationTypes";
import { CredentialFacts, ProviderSignIn, SetupSteps, SignInHelp, hubNavigation, setupSteps } from "./ConnectionSetup";
import { IntegrationHubScreen } from "./IntegrationHubScreen";
import { MarketDataVerification } from "./ProviderReadiness";

const T = "2026-11-16T05:00:00.000Z", K = "11111111-1111-4111-8111-111111111111", U = "22222222-2222-4222-8222-222222222222";
const STATE = `${K}.c3ludGhldGljLXN0YXRlLTAwMDE`, URL_ = `https://kite.zerodha.com/connect/login?v=3&api_key=kitepublickey01&redirect_params=${encodeURIComponent(`state=${STATE}`)}`;
const f = (key: string, label: string, secret: boolean, required = false) => ({ key, label, type: "string" as const, required, secret, enumValues: null, maxLength: 200, help: null });
const KITE: IntegrationManifestT = { id: "kite", name: "Zerodha Kite Connect", version: "1", category: "MARKET_DATA", classification: "OFFICIAL_API", hubSupport: "FULL", authMethod: "API_KEY_SECRET", capabilities: [], docUrl: null, summary: "Broker API.", testOnly: false, externalSteps: [], licensingNote: "Paid plan.",
  fields: [f("api_key", "API key", false, true), f("api_secret", "API secret", true), f("access_token", "Access token (daily)", true)], login: { codeParam: "request_token", requires: { config: ["api_key"], secret: ["api_secret"] }, produces: "access_token", headless: false, steps: ["Set the redirect URL.", "Store the API secret.", "Sign in on Zerodha's page."] }, tokenExpiry: { field: "access_token", dailyCutoffIst: "06:00" } };
const FRED: IntegrationManifestT = { ...KITE, id: "fred-macro", name: "FRED", authMethod: "API_KEY", fields: [f("api_key", "FRED API key", true, true)], login: null, tokenExpiry: null };
type Over = Partial<Omit<IntegrationInstanceT, "credential" | "dimensions" | "login">> & { credential?: Partial<IntegrationInstanceT["credential"]>; dimensions?: Partial<IntegrationInstanceT["dimensions"]>; login?: Partial<NonNullable<IntegrationInstanceT["login"]>> | null };
const inst = (o: Over = {}): IntegrationInstanceT => ({
  id: K, providerId: "kite", providerName: "Zerodha Kite Connect", name: "my kite", scope: "USER", hubSupport: "FULL", testOnly: false, config: { plan: "connect", api_key: "kitepublickey01" }, summary: "CONFIGURED", provenance: "UNAVAILABLE", disconnected: false,
  lastTest: { at: null, ok: null, errorCode: null }, lastVerifiedAt: null, lastDataAt: null, marketData: { instruments: [{ id: "NSE:NIFTY 50", verified: true }] }, createdAt: T, updatedAt: T, ...o,
  dimensions: { config: "CONFIGURED", auth: "NONE", connectivity: "UNKNOWN", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED", ...o.dimensions },
  credential: { state: "NONE", activeVersion: null, versions: 0, storedAt: null, fields: [], expiry: null, ...o.credential },
  login: o.login === null ? null : { codeParam: "request_token", headless: false, ready: false, missing: ["secret:api_secret"], tokenStored: false, steps: ["Set the redirect URL.", "Store the API secret.", "Sign in on Zerodha's page."], returnUrl: null, ...o.login },
});
const SECRET_ONLY = { credential: { state: "ACTIVE" as const, activeVersion: 1, versions: 1, storedAt: T, fields: [{ key: "api_secret", hint: "WXYZ" }] }, dimensions: { auth: "PENDING" }, login: { ready: true, missing: [] } };
const SIGNED_IN = { credential: { state: "ACTIVE" as const, activeVersion: 2, versions: 2, storedAt: T, fields: [{ key: "api_secret", hint: "WXYZ" }, { key: "access_token", hint: null }], expiry: { at: "2026-11-17T00:30:00.000Z", basis: "DOCUMENTED_DAILY_CUTOFF" as const, passed: false } }, dimensions: { auth: "PENDING" }, login: { ready: true, missing: [], tokenStored: true } };

interface Posted { url: string; body: Record<string, unknown> }
function serve(o: { instances?: IntegrationInstanceT[]; manifests?: IntegrationManifestT[]; post?: (p: Posted) => { status: number; json: unknown } | Promise<{ status: number; json: unknown }> } = {}) {
  const posts: Posted[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    if (init.method === "POST") { const p = { url, body: JSON.parse(init.body ?? "{}") as Record<string, unknown> }; posts.push(p); const r = await (o.post ? o.post(p) : { status: 200, json: {} }); return new Response(JSON.stringify(r.json), { status: r.status }); }
    if (url.endsWith("/integrations/catalogue")) return new Response(JSON.stringify({ manifests: o.manifests ?? [KITE], secretStore: { configured: true }, grantsApproval: false }), { status: 200 });
    if (url.endsWith("/integrations/instances")) return new Response(JSON.stringify({ instances: o.instances ?? [] }), { status: 200 });
    if (url.endsWith("/history")) return new Response(JSON.stringify({ events: [], tests: [], credentials: [] }), { status: 200 });
    if (url.endsWith("/integrations/readiness")) return new Response(JSON.stringify({ providers: [] }), { status: 200 });
    if (url.endsWith("/checks")) return new Response(JSON.stringify({ checks: [] }), { status: 200 });
    return new Response("{}", { status: 404 });
  }));
  return posts;
}
const wrap = (node: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } })}>{node}</QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/integrations"); });
const states = (i: IntegrationInstanceT, m: IntegrationManifestT) => Object.fromEntries(setupSteps(i, m).map((s) => [s.key, s.state]));

describe("setup steps follow the server's state, one NEXT step at a time", () => {
  it("a sign-in provider walks configure -> app secret -> sign in -> test -> enable", () => {
    expect(states(inst({ dimensions: { config: "NOT_CONFIGURED" } }), KITE)).toEqual({ configure: "current", credential: "todo", signin: "todo", test: "todo", enable: "todo" });
    expect(states(inst(), KITE)).toEqual({ configure: "done", credential: "current", signin: "todo", test: "todo", enable: "todo" });
    expect(states(inst(SECRET_ONLY), KITE)).toEqual({ configure: "done", credential: "done", signin: "current", test: "todo", enable: "todo" });
    expect(states(inst(SIGNED_IN), KITE)).toEqual({ configure: "done", credential: "done", signin: "done", test: "current", enable: "todo" });
    expect(states(inst({ ...SIGNED_IN, dimensions: { auth: "AUTHENTICATED", connectivity: "CONNECTED" } }), KITE)).toEqual({ configure: "done", credential: "done", signin: "done", test: "done", enable: "current" });
    expect(Object.values(states(inst({ ...SIGNED_IN, dimensions: { auth: "AUTHENTICATED", connectivity: "CONNECTED", admin: "ENABLED" } }), KITE))).toEqual(["done", "done", "done", "done", "done"]);
  });
  it("a pasted token needs no sign-in step; a provider without sign-in never shows one; a disconnected connection has no NEXT step", () => {
    expect(Object.keys(states(inst({ credential: { state: "ACTIVE", fields: [{ key: "access_token", hint: null }] }, login: { tokenStored: true, missing: ["secret:api_secret"] } }), KITE))).toEqual(["configure", "credential", "test", "enable"]);
    expect(Object.keys(states(inst({ providerId: "fred-macro", login: null }), FRED))).toEqual(["configure", "credential", "test", "enable"]);
    expect(new Set(Object.values(states(inst({ ...SECRET_ONLY, disconnected: true }), KITE)))).toEqual(new Set(["todo"]));
  });
  it("renders the list with exactly one current step marked for assistive technology", () => {
    wrap(<SetupSteps inst={inst(SECRET_ONLY)} m={KITE} />);
    const list = screen.getByRole("list", { name: "Setup steps" }), current = within(list).getAllByRole("listitem").filter((li) => li.getAttribute("aria-current") === "step");
    expect(current).toHaveLength(1); expect(current[0]?.getAttribute("data-step")).toBe("signin"); expect(within(current[0] as HTMLElement).getByText("NEXT")).toBeTruthy();
  });
});

describe("credential facts show metadata, never a value", () => {
  it("names the stored fields, shows at most the last four characters, the expiry with its basis, and says plainly what has never been proven", () => {
    wrap(<CredentialFacts inst={inst(SIGNED_IN)} m={KITE} />);
    const facts = screen.getByTestId("credential-facts");
    expect(within(facts).getByText(/API secret/).textContent).toBe("API secret · ends …WXYZ"); expect(within(facts).getByText(/Access token \(daily\)/).textContent).toBe("Access token (daily) · hidden");
    expect(screen.getByTestId("credential-expiry").textContent).toMatch(/VALID UNTIL .*06:00 IST.*provider's documented daily expiry; the earliest it can stop working/);
    expect(screen.getByTestId("last-verified").textContent).toBe("never proven by a test"); expect(screen.getByTestId("last-data").textContent).toBe("data receipt has never been proven");
    expect(screen.getAllByTestId("credential-hint").map((e) => e.textContent)).toEqual(["…WXYZ"]);
  });
  it("marks a passed expiry EXPIRED, shows proof times when they exist, and claims no expiry where none is documented", () => {
    wrap(<CredentialFacts inst={inst({ ...SIGNED_IN, credential: { ...SIGNED_IN.credential, expiry: { at: "2026-11-16T00:30:00.000Z", basis: "PROVIDER_REPORTED", passed: true } }, lastVerifiedAt: T, lastDataAt: T })} m={KITE} />);
    expect(screen.getByTestId("credential-expiry").textContent).toMatch(/^EXPIRED .*stated by the provider/); expect(screen.getByTestId("last-verified").textContent).toMatch(/10:30 IST/); expect(screen.getByTestId("last-data").textContent).toMatch(/10:30 IST/);
    cleanup();
    wrap(<CredentialFacts inst={inst({ providerId: "fred-macro", login: null, credential: { state: "ACTIVE", fields: [{ key: "api_key", hint: "a1b2" }] } })} m={FRED} />);
    expect(screen.getByTestId("credential-expiry").textContent).toBe("no expiry is documented or reported for this credential");
  });
});

describe("provider sign-in", () => {
  it("lists what must be saved first and offers no sign-in until it is", () => {
    const posts = serve(); wrap(<><ProviderSignIn inst={inst()} m={KITE} secretStore pending={null} onDone={() => undefined} /><SignInHelp inst={inst()} /></>);
    expect(screen.getByTestId("signin-missing").textContent).toBe("Save these first: credential “API secret”.");
    expect((screen.getByRole("button", { name: "Sign in with Zerodha Kite Connect" }) as HTMLButtonElement).disabled).toBe(true); expect(posts).toHaveLength(0);
    expect(screen.getByTestId("redirect-address").textContent).toBe(`${window.location.origin}/provider-return`);
    // the address the provider must have saved is stated beside the sign-in button itself, never folded away
    const req = screen.getByTestId("redirect-required"); expect(req.textContent).toContain(`it must be exactly ${window.location.origin}/provider-return.`); expect(req.textContent).toContain("cannot return to TWINS"); expect(req.closest("details")).toBeNull();
  });
  it("with the installation's own callback receiver, that ONE address is the one shown to save at the provider, beside the button and in the help", () => {
    serve(); const CB = "http://127.0.0.1:8765/callback";
    wrap(<><ProviderSignIn inst={inst({ login: { returnUrl: CB } })} m={KITE} secretStore pending={null} onDone={() => undefined} /><SignInHelp inst={inst({ login: { returnUrl: CB } })} /></>);
    expect(screen.getByTestId("redirect-required").textContent).toContain(`it must be exactly ${CB}.`); expect(screen.getByTestId("redirect-required").textContent).toContain("TWINS checks that this address is answering before it opens the sign-in page.");
    expect(screen.getByTestId("redirect-address").textContent).toBe(CB); expect(document.body.textContent).not.toContain("/provider-return");
  });
  it("PRE-LOGIN CHECK: when the callback receiver is not answering the server refuses the start; the reason is said in plain words and NO link to the provider's page appears", async () => {
    serve({ post: () => ({ status: 503, json: { error: "DEPENDENCY_UNAVAILABLE", message: "not started", reasons: ["callback_receiver_not_ready", "port_in_use"] } }) });
    wrap(<ProviderSignIn inst={inst({ ...SECRET_ONLY, login: { ...(SECRET_ONLY.login ?? {}), returnUrl: "http://127.0.0.1:8765/callback" } })} m={KITE} secretStore pending={null} onDone={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in with Zerodha Kite Connect" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("is not accepting connections on this computer, so the provider's sign-in page was not opened"); expect(alert.textContent).toContain("Another program is using that port.");
    expect(screen.queryByTestId("signin-link")).toBeNull();
  });
  it("start asks the server for the provider's own address and links to it; no credential is sent or shown", async () => {
    const posts = serve({ post: () => ({ status: 200, json: { url: URL_, state: STATE, expiresAt: "2026-11-16T05:10:00.000Z", codeParam: "request_token" } }) });
    wrap(<ProviderSignIn inst={inst(SECRET_ONLY)} m={KITE} secretStore pending={null} onDone={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in with Zerodha Kite Connect" }));
    const link = await screen.findByTestId("signin-link");
    expect(link.getAttribute("href")).toBe(URL_); expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(posts).toEqual([{ url: `/api/session/integrations/instances/${K}/login/start`, body: {} }]);
    expect(screen.getByRole("status").textContent).toMatch(/Valid until .*10:40 IST, for one use/);
  });
  it("a pasted redirect address supplies BOTH the one-time token and the state; the field is a password field and is cleared once sent", async () => {
    const done = vi.fn(), posts = serve({ post: (p) => ({ status: 200, json: p.url.endsWith("/complete") ? { instance: inst(SIGNED_IN), result: { ok: true, errorCode: null, version: 2 } } : {} }) });
    wrap(<ProviderSignIn inst={inst(SECRET_ONLY)} m={KITE} secretStore pending={null} onDone={done} />);
    const field = screen.getByLabelText(/paste the redirect address, or the request token/) as HTMLInputElement; expect(field.type).toBe("password");
    fireEvent.change(field, { target: { value: `https://twins.example.com/integrations?action=login&type=login&status=success&request_token=syntheticrequesttoken0001&state=${STATE}` } });
    fireEvent.click(screen.getByRole("button", { name: "Complete sign-in" }));
    await waitFor(() => expect(done).toHaveBeenCalledWith("Signed in. Today's token is stored encrypted. Run a connection test to prove it.", true));
    expect(posts).toEqual([{ url: `/api/session/integrations/instances/${K}/login/complete`, body: { code: "syntheticrequesttoken0001", state: STATE } }]);
    expect(field.value).toBe(""); expect(document.body.textContent).not.toContain("syntheticrequesttoken0001");
  });
  it("a bare token needs a sign-in started here (its state stays in memory); without one nothing is sent; a provider refusal is explained in words", async () => {
    const done = vi.fn(), posts = serve({ post: (p) => ({ status: 200, json: p.url.endsWith("/start") ? { url: URL_, state: STATE, expiresAt: "2026-11-16T05:10:00.000Z", codeParam: "request_token" } : { instance: inst(SECRET_ONLY), result: { ok: false, errorCode: "AUTH_FAILED", version: null } } }) });
    wrap(<ProviderSignIn inst={inst(SECRET_ONLY)} m={KITE} secretStore pending={null} onDone={done} />);
    const field = screen.getByLabelText(/paste the redirect address/);
    fireEvent.change(field, { target: { value: "syntheticrequesttoken0002" } });
    expect(screen.getByRole("alert").textContent).toMatch(/Start the sign-in here first/); expect((screen.getByRole("button", { name: "Complete sign-in" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(field, { target: { value: "not a code !!" } }); expect(screen.getByRole("alert").textContent).toBe("That does not contain a sign-in code.");
    fireEvent.click(screen.getByRole("button", { name: "Sign in with Zerodha Kite Connect" })); await screen.findByTestId("signin-link");
    fireEvent.change(field, { target: { value: "syntheticrequesttoken0002" } }); fireEvent.click(screen.getByRole("button", { name: "Complete sign-in" }));
    await waitFor(() => expect(done).toHaveBeenCalledWith(expect.stringMatching(/^The provider refused the sign-in code\. Check the API key, the API secret and that the redirect address matches/), false));
    expect(posts[1]).toEqual({ url: `/api/session/integrations/instances/${K}/login/complete`, body: { code: "syntheticrequesttoken0002", state: STATE } });
  });
  it("reads a callback from a query string or an address, and refuses anything that is not a code", () => {
    expect(parseLoginCallback(`?request_token=abcd1234&state=${STATE}&status=success`)).toEqual({ code: "abcd1234", state: STATE });
    expect(parseLoginCallback(`https://x.example/integrations?code=mk404x&state=${STATE}`)).toEqual({ code: "mk404x", state: STATE });
    expect(parseLoginCallback("?code=mk404x")).toEqual({ code: "mk404x", state: null }); expect(parseLoginCallback("mk404x")).toEqual({ code: "mk404x", state: null });
    expect(parseLoginCallback("?code=mk404x&state=bad state")).toEqual({ code: "mk404x", state: null });
    for (const bad of ["", "?foo=bar", "?code=<script>", "hello world", "https://x.example/"]) expect(parseLoginCallback(bad), bad).toBeNull();
  });
});

describe("the provider's redirect back to the hub", () => {
  const nav = () => { const spy = vi.fn(); hubNavigation.replace = spy; return spy; };
  it("load 1: takes the one-time token and state from the address, REMOVES them at once, completes the sign-in for the connection the state names, then replaces the page with a clean load carrying only the outcome", async () => {
    window.history.replaceState(null, "", `/integrations?action=login&type=login&status=success&request_token=syntheticrequesttoken0003&state=${STATE}`);
    const replace = nav(), posts = serve({ instances: [inst(SIGNED_IN)], post: () => ({ status: 200, json: { instance: inst(SIGNED_IN), result: { ok: true, errorCode: null, version: 2 } } }) });
    wrap(<IntegrationHubScreen />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith(`/integrations?signin=done&connection=${K}`));
    expect(window.location.search).toBe(""); expect(window.location.pathname).toBe("/integrations");
    expect(posts).toEqual([{ url: `/api/session/integrations/instances/${K}/login/complete`, body: { code: "syntheticrequesttoken0003", state: STATE } }]);
    expect(JSON.stringify(replace.mock.calls)).not.toContain("syntheticrequesttoken0003"); expect(document.body.textContent).not.toContain("syntheticrequesttoken0003");
  });
  it("load 1: a provider refusal and a server refusal both leave through the clean load with a fixed reason code; a code without the state TWINS issued is never sent", async () => {
    window.history.replaceState(null, "", `/integrations?request_token=syntheticrequesttoken0004&state=${STATE}`);
    let replace = nav(); serve({ post: () => ({ status: 200, json: { instance: inst(SECRET_ONLY), result: { ok: false, errorCode: "AUTH_FAILED", version: null } } }) });
    wrap(<IntegrationHubScreen />); await waitFor(() => expect(replace).toHaveBeenCalledWith(`/integrations?signin=failed&connection=${K}&reason=AUTH_FAILED`)); cleanup();
    window.history.replaceState(null, "", `/integrations?request_token=syntheticrequesttoken0004&state=${STATE}`);
    replace = nav(); serve({ post: () => ({ status: 409, json: { error: "CONFLICT", message: "x", reasons: ["login_state_invalid"] } }) });
    wrap(<IntegrationHubScreen />); await waitFor(() => expect(replace).toHaveBeenCalledWith(`/integrations?signin=failed&connection=${K}&reason=login_state_invalid`)); cleanup();
    window.history.replaceState(null, "", "/integrations?code=mk404x");
    replace = nav(); const posts = serve(); wrap(<IntegrationHubScreen />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/integrations?signin=failed&reason=no_state")); expect(window.location.search).toBe(""); expect(posts).toHaveLength(0);
  });
  it("load 2: the outcome is shown in words, the connection is opened, the marker leaves the address and nothing is sent", async () => {
    window.history.replaceState(null, "", `/integrations?signin=done&connection=${K}`);
    const replace = nav(), posts = serve({ instances: [inst(SIGNED_IN)] }); wrap(<IntegrationHubScreen />);
    expect((await screen.findByTestId("login-callback")).textContent).toBe("Signed in. Today's token is stored encrypted. Run a connection test to prove it.");
    expect(await screen.findByTestId("integration-detail")).toBeTruthy(); expect(window.location.search).toBe(""); expect(posts).toHaveLength(0); expect(replace).not.toHaveBeenCalled(); cleanup();
    for (const [reason, text] of [["AUTH_FAILED", /^The provider refused the sign-in code\./], ["login_state_invalid", /^This sign-in was not started here, or it was already used\./], ["no_state", /without the state TWINS issued, so it was not used/], ["<script>", /^The sign-in was not completed\./]] as const) {
      window.history.replaceState(null, "", `/integrations?signin=failed&connection=${K}&reason=${encodeURIComponent(reason)}`); serve({ instances: [inst(SECRET_ONLY)] }); wrap(<IntegrationHubScreen />);
      expect((await screen.findByTestId("login-callback")).textContent, reason).toMatch(text); expect(document.body.innerHTML).not.toContain("<script>"); cleanup();
    }
  });
  it("an ordinary visit (no code in the address) does nothing", async () => {
    const replace = nav(), posts = serve(); wrap(<IntegrationHubScreen />);
    await screen.findByTestId("integration-marketplace"); expect(screen.queryByTestId("login-callback")).toBeNull(); expect(posts).toHaveLength(0); expect(replace).not.toHaveBeenCalled();
  });
});

describe("the connection panel", () => {
  const open = async () => { fireEvent.click(await screen.findByRole("button", { name: /^(Continue|Manage|Fix) Zerodha Kite Connect$/ })); return screen.findByTestId("integration-detail"); };
  const tab = (name: string) => fireEvent.click(screen.getByRole("tab", { name: new RegExp(` ${name} \\(`) }));
  it("shows Connecting while a test is running and nothing is assumed until the provider answers", async () => {
    let release: (v: { status: number; json: unknown }) => void = () => undefined;
    serve({ instances: [inst(SIGNED_IN)], post: () => new Promise((r) => { release = r; }) });
    wrap(<IntegrationHubScreen />); await open();
    expect(screen.getByTestId("connection-status").textContent).toBe("Connecting Setup is not finished."); expect(screen.getByTestId("status-detail").textContent).toMatch(/^Setup required .*Server state: CONFIGURED/); expect(screen.getByRole("tab", { name: / Test \(/ }).getAttribute("aria-current")).toBe("step");
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await waitFor(() => expect(screen.getByTestId("connection-status").textContent).toBe("Connecting Checking with Zerodha Kite Connect…")); // while the provider has not answered, nothing better than Connecting is shown
    expect((screen.getByRole("button", { name: "Testing…" }) as HTMLButtonElement).disabled).toBe(true);
    release({ status: 200, json: { instance: inst(SIGNED_IN), result: { ok: true, errorCode: null, latencyMs: 80, authenticated: true, receivingData: null } } });
    expect((await screen.findByTestId("integration-done")).textContent).toBe("Connection test passed (your sign-in works; data was not measured).");
    expect(screen.getByTestId("connection-status").textContent).not.toMatch(/Checking/);
  });
  it("with only the app secret stored the test is not offered (sign in first), and storing a credential sends ONLY the fields that were filled in", async () => {
    const posts = serve({ instances: [inst(SECRET_ONLY)], post: () => ({ status: 200, json: { instance: inst(SECRET_ONLY), version: 2, created: true } }) });
    wrap(<IntegrationHubScreen />); await open();
    expect(screen.getByRole("tab", { name: / Connect \(/ }).getAttribute("aria-current")).toBe("step"); tab("Test"); // the sign-in is unfinished, so the wizard opens on Connect; the Test step refuses
    expect((screen.getByRole("button", { name: "Test connection" }) as HTMLButtonElement).disabled).toBe(true); tab("Connect");
    fireEvent.change(screen.getByLabelText("API secret"), { target: { value: "syntheticappsecret0001" } });
    fireEvent.change(screen.getByLabelText("Access token (daily)"), { target: { value: "x" } }); fireEvent.change(screen.getByLabelText("Access token (daily)"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Replace credential" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]?.body).toEqual({ secret: { api_secret: "syntheticappsecret0001" }, idempotencyKey: expect.any(String) });
    expect((await screen.findByTestId("integration-done")).textContent).toMatch(/^Saved securely\. Now sign in with /);
    expect(document.body.textContent).not.toContain("syntheticappsecret0001");
  });
});

describe("the Connect step asks only for what is needed", () => {
  const UPSTOX: IntegrationManifestT = { ...KITE, id: "upstox", name: "Upstox", fields: [f("client_id", "API key (client id)", false), f("redirect_uri", "Redirect URL", false), f("api_secret", "API secret", true), f("access_token", "Access token (daily)", true)], login: { codeParam: "code", requires: { config: ["client_id", "redirect_uri"], secret: ["api_secret"] }, produces: "access_token", steps: ["Create an app."] } };
  const bare = { providerId: "upstox", providerName: "Upstox", name: "my upstox", config: {}, login: { codeParam: "code" as const, ready: false, missing: ["config:client_id", "config:redirect_uri", "secret:api_secret"] } };
  const openUpstox = async () => { fireEvent.click(await screen.findByRole("button", { name: /^(Continue|Manage|Fix) Upstox$/ })); return screen.findByTestId("integration-detail"); };
  it("a setting that only the provider's sign-in page needs is not demanded first: a token can be pasted without it, and only the token is sent", async () => {
    const posts = serve({ manifests: [UPSTOX], instances: [inst(bare)], post: () => ({ status: 200, json: { instance: inst({ ...bare, ...SIGNED_IN, login: { ...bare.login, tokenStored: true } }), version: 1, created: true } }) });
    wrap(<IntegrationHubScreen />); const d = await openUpstox();
    expect(within(d).getByRole("heading", { level: 3 }).textContent).toBe("Enter your Upstox app secret"); expect(within(d).queryByRole("heading", { name: "Finish the details" })).toBeNull(); expect(within(d).queryByTestId("provider-signin")).toBeNull();
    expect(within(d).getByLabelText("API secret")).toBeTruthy(); fireEvent.change(within(d).getByLabelText("Access token (daily)"), { target: { value: "synthetic-upstox-token-0001" } });
    const save = within(d).getByRole("button", { name: "Save securely" }) as HTMLButtonElement; expect(save.disabled).toBe(false); fireEvent.click(save);
    await waitFor(() => expect(posts).toHaveLength(1)); expect(posts[0]?.url).toBe(`/api/session/integrations/instances/${K}/credentials`); expect(posts[0]?.body).toEqual({ secret: { access_token: "synthetic-upstox-token-0001" }, idempotencyKey: expect.any(String) });
    expect((await screen.findByTestId("integration-done")).textContent).toBe("Saved securely."); expect(document.body.textContent).not.toContain("synthetic-upstox-token-0001");
  });
  it("when the provider's sign-in is chosen but a setting it needs is missing, the wizard says which and opens the place to enter it", async () => {
    serve({ manifests: [UPSTOX], instances: [inst({ ...bare, ...SECRET_ONLY, login: { ...bare.login, missing: ["config:client_id", "config:redirect_uri"] } })] }); wrap(<IntegrationHubScreen />); const d = await openUpstox();
    expect(within(d).getByTestId("signin-missing").textContent).toBe("Save these first: configuration “API key (client id)”, configuration “Redirect URL”."); expect((within(d).getByRole("button", { name: "Sign in with Upstox" }) as HTMLButtonElement).disabled).toBe(true);
    const details = within(d).getByTestId("connection-details") as HTMLDetailsElement; expect(details.open).toBe(true); expect(within(details).getByLabelText("API key (client id)")).toBeTruthy(); expect(within(details).getByLabelText("Redirect URL")).toBeTruthy();
  });
  it("a required setting that is missing is asked for first, and never again once the server counts the credential as ready", async () => {
    serve({ instances: [inst({ config: { plan: "connect" } })] }); wrap(<IntegrationHubScreen />); fireEvent.click(await screen.findByRole("button", { name: /^(Continue|Manage|Fix) Zerodha Kite Connect$/ })); let d = await screen.findByTestId("integration-detail");
    expect(within(d).getByRole("heading", { level: 3 }).textContent).toBe("Finish the details"); expect(within(d).getByLabelText("API key (required)")).toBeTruthy(); expect(within(d).queryByLabelText("API secret")).toBeNull(); cleanup();
    serve({ instances: [inst({ config: { plan: "connect" }, ...SIGNED_IN })] }); wrap(<IntegrationHubScreen />); fireEvent.click(await screen.findByRole("button", { name: /^(Continue|Manage|Fix) Zerodha Kite Connect$/ })); d = await screen.findByTestId("integration-detail");
    fireEvent.click(within(d).getByRole("tab", { name: / Connect \(/ })); expect(within(d).queryByRole("heading", { name: "Finish the details" })).toBeNull(); expect(within(d).getByTestId("provider-signin")).toBeTruthy();
  });
});

describe("market data verification respects unconfirmed instrument keys", () => {
  it("a provider whose key for the instrument is not confirmed is not offered and nothing is sent", async () => {
    const posts = serve();
    const up = inst({ id: U, providerId: "upstox", providerName: "Upstox", name: "my upstox", ...SIGNED_IN, marketData: { instruments: [{ id: "NSE:NIFTY 50", verified: false }] } });
    wrap(<MarketDataVerification instances={[inst(SIGNED_IN), up]} />);
    const box = await screen.findByRole("checkbox", { name: /my upstox/ }) as HTMLInputElement;
    expect(box.disabled).toBe(true); expect(screen.getByTestId("instrument-unconfirmed").textContent).toMatch(/not offered: this provider's key for NSE:NIFTY 50 has not been confirmed/);
    expect((screen.getByRole("checkbox", { name: /my kite/ }) as HTMLInputElement).disabled).toBe(false); expect(posts).toHaveLength(0);
  });
});
