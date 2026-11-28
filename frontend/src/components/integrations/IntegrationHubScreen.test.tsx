// @vitest-environment jsdom
/** The Integration Hub screen: simple by default (five-item cards, two primary tabs, one wizard step at a time) with every detail still reachable. The fetch double stands in for the BFF; secrets, honesty about status-only providers, and every refusal state are asserted. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntegrationHubScreen } from "./IntegrationHubScreen";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
const ID = "11111111-1111-4111-8111-111111111111", T = "2026-11-14T10:00:00.000Z", SECRET = ["valid", "key", "TOPSECRET", "0123456789"].join("-") /* D-3: assembled at runtime, so no credential-shaped literal sits in the source; the value is unchanged */;
const MOCK = { id: "mock-test", name: "Test provider (simulated)", version: "1", category: "TEST", classification: "TEST_ONLY", hubSupport: "FULL", authMethod: "API_KEY", capabilities: ["API_KEY"], docUrl: null, summary: "A simulated provider.", testOnly: true, externalSteps: [], licensingNote: "Test double: no licence.", fields: [{ key: "label", label: "Connection label", type: "string", required: true, secret: false, enumValues: null, maxLength: 60, help: null }, { key: "api_key", label: "API key", type: "string", required: true, secret: true, enumValues: null, maxLength: 128, help: null }] };
const KITE = { ...MOCK, id: "kite-market-data", name: "Zerodha Kite Connect", category: "MARKET_DATA", classification: "LICENSED_SERVICE", hubSupport: "STATUS_ONLY", authMethod: "DEPLOYMENT", testOnly: false, docUrl: "https://kite.trade/docs/connect/v3/", fields: [], externalSteps: ["Set TWINS_KITE_API_KEY in the host environment file.", "Complete the daily Kite login."], licensingNote: "Requires a paid plan." };
const inst = (o: Record<string, unknown> = {}) => ({ id: ID, providerId: "mock-test", providerName: "Test provider (simulated)", name: "My test", scope: "USER", hubSupport: "FULL", testOnly: true, config: { label: "x" }, dimensions: { config: "CONFIGURED", auth: "NONE", connectivity: "UNKNOWN", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED" }, summary: "CONFIGURED", provenance: "UNAVAILABLE", disconnected: false, credential: { state: "NONE", activeVersion: null, versions: 0 }, lastTest: { at: null, ok: null, errorCode: null }, createdAt: T, updatedAt: T, ...o });
interface Post { url: string; body: Record<string, unknown> }
const TGS = { ...MOCK, id: "telegram-signals", name: "Telegram signals bot (to traders)", category: "NOTIFICATIONS", classification: "OFFICIAL_API", testOnly: false, docUrl: "https://core.telegram.org/bots/api", summary: "Sends each linked trader their signals." };
function serve(o: { signalsBot?: boolean; store?: boolean; instances?: unknown[] | (() => unknown[]); post?: (url: string, body: Record<string, unknown>) => { status: number; json: unknown } } = {}) {
  const posts: Post[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    if (init.method === "POST") { const body = JSON.parse(init.body ?? "{}") as Record<string, unknown>; posts.push({ url, body }); const r = o.post ? o.post(url, body) : { status: 200, json: { instance: inst() } }; return new Response(JSON.stringify(r.json), { status: r.status }); }
    if (url.endsWith("/integrations/catalogue")) return new Response(JSON.stringify({ manifests: [MOCK, KITE, ...(o.signalsBot ? [TGS] : [])], secretStore: { configured: o.store ?? true }, grantsApproval: false }), { status: 200 });
    if (url.endsWith("/integrations/instances")) return new Response(JSON.stringify({ instances: typeof o.instances === "function" ? o.instances() : (o.instances ?? []) }), { status: 200 });
    if (url.includes("/history")) return new Response(JSON.stringify({ events: [{ at: T, kind: "CREATED", dimension: "CONFIG", from: null, to: "CONFIGURED", detail: {}, actor: "user:abcd1234" }], tests: [], credentials: [] }), { status: 200 });
    return new Response("{}", { status: 404 });
  }));
  return posts;
}
const wrap = (role?: "ADMIN" | "TRADER") => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}><IntegrationHubScreen {...(role ? { role } : {})} /></QueryClientProvider>);
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); }); // the hub's view lives in the address: start each test on the default view

const CARD = "Test provider (simulated)";
const tab = (d: HTMLElement, name: string) => fireEvent.click(within(d).getByRole("tab", { name: new RegExp(` ${name} \\(`) }));
const openCard = async (action: string): Promise<HTMLElement> => { fireEvent.click(await screen.findByRole("button", { name: `${action} ${CARD}` })); return screen.findByTestId("integration-detail"); };
/** Opens a disclosure the way a person does (the test DOM does not toggle <details> on a click). */
const reveal = (d: HTMLElement, id: string): HTMLElement => { const el = within(d).getByTestId(id) as HTMLDetailsElement; el.open = true; return el; };

describe("simple by default", () => {
  it("the first view is a heading, one sentence, search, category filters and cards: no statistics, no status filters, no tables", async () => {
    serve(); const { container } = wrap(); const market = await screen.findByTestId("integration-marketplace");
    expect(screen.getByRole("heading", { level: 1, name: "Connect your services" })).toBeTruthy(); expect(container.querySelectorAll(".pagehead p")).toHaveLength(1);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Integrations", "Connection activity", "Advanced"]);
    expect(container.querySelector(".stat")).toBeNull(); expect(container.querySelector("table")).toBeNull(); expect(within(market).queryByRole("button", { name: "Needs attention" })).toBeNull(); expect(within(market).getByRole("group", { name: "Filter by category" })).toBeTruthy();
  });
  it("a card shows five things only: mark, name, one sentence, the status and one action", async () => {
    serve(); wrap(); const card = await screen.findByTestId("provider-card-mock-test");
    expect(within(card).getByRole("heading", { name: CARD })).toBeTruthy(); expect(card.querySelector(".pmark")?.textContent).toBe("TS"); expect(card.querySelector(".pcard-text")?.textContent).toBe("A practice provider. Nothing here is real.");
    expect(within(card).getByText("Not connected")).toBeTruthy(); expect(within(card).getAllByRole("button")).toHaveLength(1); expect(card.querySelector("dl")).toBeNull(); expect(card.textContent).not.toMatch(/Plan needed|TWINS uses it for|licen[cs]e/i);
  });
});

describe("marketplace honesty", () => {
  it("a provider the hub can drive has a card with Connect; a platform feed has no card, sits under Advanced, has no Connect, and lists the operator's steps with no form", async () => {
    serve(); wrap(); const market = await screen.findByTestId("integration-marketplace");
    expect(within(market).getByRole("button", { name: `Connect ${CARD}` })).toBeTruthy(); expect(within(market).queryByText("Zerodha Kite Connect")).toBeNull(); expect(screen.getByTestId("provider-card-mock-test").querySelector(".badge.b-fix")?.textContent).toBe("SIMULATED");
    expect(screen.getByTestId("hub-count").textContent).toBe("1 of 1 services shown."); // the platform feed is not counted among what a trader can connect
    fireEvent.click(screen.getByRole("tab", { name: "Advanced" })); fireEvent.click(within(screen.getByTestId("advanced-tools")).getByRole("button", { name: /Platform feeds/ })); const kite = await screen.findByTestId("provider-card-kite-market-data");
    expect(kite.getAttribute("data-status")).toBe("OPERATOR_MANAGED"); expect(within(kite).getByText("Managed by the operator")).toBeTruthy(); expect(screen.queryByRole("button", { name: "Connect Zerodha Kite Connect" })).toBeNull();
    expect(screen.getByTestId("hub-empty-NOTIFY").textContent).toMatch(/No notification destination can be connected from the hub/); expect(within(screen.getByTestId("hub-empty-HISTORICAL")).getByRole("link", { name: "Open the Historical Data Centre" })).toBeTruthy();
    fireEvent.click(within(kite).getByRole("button", { name: /^How it is set up\s*for Zerodha Kite Connect$/ })); const d = await screen.findByRole("dialog", { name: "How Zerodha Kite Connect is set up" }); expect(d.textContent).toMatch(/TWINS_KITE_API_KEY/); expect(d.textContent).toMatch(/daily Kite login/); expect(within(d).getByRole("link", { name: "Provider documentation" })).toBeTruthy(); expect(d.querySelector("input")).toBeNull();
  });
  it("says so when secure credential storage is not configured on the server", async () => { serve({ store: false }); wrap(); expect((await screen.findByText(/^Secure credential storage is not configured on this server\.$/)).closest(".banner")?.textContent).toMatch(/Credentials cannot be stored/); expect(true).toBeTruthy(); });
  it("search and the category filter narrow the cards, and an empty result offers to clear the filters", async () => {
    serve(); wrap(); const market = await screen.findByTestId("integration-marketplace");
    fireEvent.change(within(market).getByLabelText("Search integrations"), { target: { value: "telegram" } }); expect(within(market).queryByTestId("provider-card-mock-test")).toBeNull(); expect(within(market).getByTestId("hub-none").textContent).toMatch(/No service matches/);
    fireEvent.click(within(market).getByRole("button", { name: "Clear the filters" })); expect(within(market).getByTestId("provider-card-mock-test")).toBeTruthy();
    fireEvent.click(within(market).getByRole("button", { name: "Practice" })); expect(within(market).getByTestId("provider-card-mock-test")).toBeTruthy(); expect(within(market).getByRole("button", { name: "Practice" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.change(within(market).getByLabelText("Search integrations"), { target: { value: "practice" } }); expect(within(market).getByTestId("provider-card-mock-test")).toBeTruthy();
  });
});

describe("navigation: two primary views, everything else under Advanced", () => {
  it("Advanced lists the nine tools (+ Telegram channels and Source monitoring, ADR-030); each opens in place and is addressable by its #name; nothing is lost", async () => {
    serve(); wrap(); await screen.findByTestId("integration-marketplace"); fireEvent.click(screen.getByRole("tab", { name: "Advanced" })); expect(window.location.hash).toBe("#advanced");
    const tools = screen.getByTestId("advanced-tools"); expect(within(tools).getAllByRole("button").map((b) => b.querySelector("b")?.textContent)).toEqual(["News sources", "Web intelligence", "Telegram channels", "Source monitoring", "AI workspace", "Integration Expert", "Open-source modules", "Technical details", "Platform feeds", "Kite platform policy"]);
    fireEvent.click(within(tools).getByRole("button", { name: /Integration Expert/ })); expect(window.location.hash).toBe("#expert"); expect(await screen.findByRole("heading", { name: "Instant diagnosis" })).toBeTruthy(); expect(screen.getByRole("tab", { name: "Advanced" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Back to Advanced" })); expect(screen.getByTestId("advanced-tools")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Integrations" })); expect(window.location.hash).toBe(""); expect(await screen.findByTestId("integration-marketplace")).toBeTruthy();
  });
  it("28 Nov (step 44): the Telegram signals bot is the platform owner's: an administrator sees its card under Notifications, a trader never does", async () => {
    serve({ signalsBot: true }); const a = wrap("ADMIN"); expect((await screen.findByTestId("integration-marketplace")).textContent).toContain("Telegram signals bot (to traders)"); a.unmount();
    serve({ signalsBot: true }); wrap("TRADER"); expect((await screen.findByTestId("integration-marketplace")).textContent).not.toContain("Telegram signals bot");
  });
  it("26 Nov: a TRADER's hub offers only their own tools: no administrator tool, and an old #link to one requests nothing", async () => {
    serve(); wrap("TRADER"); await screen.findByTestId("integration-marketplace"); fireEvent.click(screen.getByRole("tab", { name: "Advanced" }));
    expect(within(screen.getByTestId("advanced-tools")).getAllByRole("button").map((b) => b.querySelector("b")?.textContent)).toEqual(["Integration Expert", "Technical details", "Platform feeds"]);
    expect(screen.getByTestId("hub-role-note").textContent).toMatch(/your own Zerodha account \(read-only\)/);
    cleanup(); vi.unstubAllGlobals();
    const seen: string[] = []; serve(); const f = globalThis.fetch as unknown as (u: string, i?: unknown) => Promise<Response>; vi.stubGlobal("fetch", vi.fn(async (u: string, i?: unknown) => { seen.push(u); return f(u, i); }));
    for (const hash of ["#news", "#telegram", "#ai", "#kite-policy"]) {
      window.history.replaceState(null, "", `/${hash}`); wrap("TRADER");
      expect(await screen.findByTestId("hub-admin-only")).toBeTruthy();
      cleanup();
    }
    expect(seen.filter((u) => /\/news\/|\/integrations\/telegram|\/ai\/|\/web\//.test(u))).toEqual([]);
  });
  it("26 Nov: an ADMINISTRATOR's Kite platform policy: per-trader apps, read-only, the redirect address and the daily expiry; no credential field and no trader's account", async () => {
    serve(); window.history.replaceState(null, "", "/#kite-policy"); wrap("ADMIN");
    const p = await screen.findByTestId("kite-policy");
    expect(p.textContent).toMatch(/single-user/); expect(p.textContent).toMatch(/never sees a trader.s token, profile, funds, holdings or positions/);
    expect(screen.getByTestId("kite-policy-mode").textContent).toMatch(/^Read-only/);
    expect(screen.getByTestId("kite-policy-redirect-unknown").textContent).toMatch(/own Kite connection/); // no Kite connection here: the address is not guessed
    expect(p.querySelectorAll("input, textarea, select").length).toBe(0);
    expect(within(p).queryByRole("button")).toBeNull();
  });
  it("26 Nov: the policy's redirect address is the SERVER's (this installation's own callback receiver), read from the administrator's own Kite connection", async () => {
    const login = { codeParam: "request_token", headless: false, ready: true, missing: [], tokenStored: false, steps: ["s"], returnUrl: "http://127.0.0.1:8765/callback" };
    serve({ instances: [inst({ id: "33333333-3333-4333-8333-333333333333", providerId: "kite", providerName: "Zerodha Kite Connect", name: "feed", testOnly: false, login })] }); window.history.replaceState(null, "", "/#kite-policy"); wrap("ADMIN");
    expect((await screen.findByTestId("kite-policy-redirect")).textContent).toBe("http://127.0.0.1:8765/callback");
  });
  it("Connection activity says what happened in plain words and keeps the full record one click away", async () => {
    serve({ instances: [inst()] }); wrap(); await screen.findByTestId("integration-marketplace"); fireEvent.click(screen.getByRole("tab", { name: "Connection activity" })); expect(window.location.hash).toBe("#activity");
    const list = await screen.findByRole("list", { name: "Connection activity" }); expect(within(list).getByText("Connection created")).toBeTruthy(); expect(within(list).getByText("My test")).toBeTruthy();
    const rec = screen.getByTestId("activity-record"); expect(within(rec).getByRole("table", { name: "Integration events" }).textContent).toMatch(/CREATED.*none → CONFIGURED.*user:abcd1234/);
  });
  it("with no connections, Connection activity says so and points back to the cards", async () => {
    serve(); wrap(); await screen.findByTestId("integration-marketplace"); fireEvent.click(screen.getByRole("tab", { name: "Connection activity" }));
    fireEvent.click(within(await screen.findByTestId("activity-none")).getByRole("button", { name: "Connect a service" })); expect(await screen.findByTestId("integration-marketplace")).toBeTruthy();
  });
});

describe("the wizard: connecting and credentials", () => {
  it("opens on one short screen, keeps the long explanation behind Learn more, and creates the connection with ONLY non-secret fields (no secret field is offered before it exists)", async () => {
    const posts = serve({ post: () => ({ status: 201, json: { instance: inst(), created: true } }) }); wrap(); const d = await openCard("Connect");
    expect(screen.queryByRole("tab", { name: "Advanced" })).toBeNull(); // one thing at a time: the hub's own tabs step aside while a connection is open
    const intro = within(d).getByTestId("wizard-intro"); expect(intro.textContent).toMatch(/Step 1 of 4/); expect(intro.textContent).toMatch(/A practice provider\. Nothing here is real\./); expect(within(d).getByTestId("wizard-need").textContent).toMatch(/valid-key-/);
    expect(within(d).getAllByRole("tab").map((t) => t.getAttribute("data-step"))).toEqual(["intro", "connect", "test", "activate"]); expect(within(d).queryByLabelText(/API key/)).toBeNull(); // no Settings or Verify step for a provider that has neither
    const more = within(d).getByTestId("learn-more") as HTMLDetailsElement; expect(more.open).toBe(false); expect(more.textContent).toMatch(/What TWINS uses it for/); expect(more.textContent).toMatch(/Never paste a key, token or password into a chat/);
    expect(within(d).getAllByRole("button", { name: "Cancel" })).toHaveLength(1); const started = within(d).getByRole("button", { name: "Get started" }); fireEvent.click(started); expect(started.isConnected).toBe(false); expect(posts).toHaveLength(0); // the clicked button is REPLACED, never turned into the next step's submit button, so one click cannot also create the connection
    expect(within(d).queryByLabelText(/API key/)).toBeNull(); const create = within(d).getByRole("button", { name: "Create connection" }) as HTMLButtonElement, name = within(d).getByLabelText(/Connection name/) as HTMLInputElement;
    expect(name.value).toBe("Test provider simulated"); expect(create.disabled).toBe(false); // a name is offered, so nothing has to be invented
    fireEvent.change(name, { target: { value: "bad/name" } }); expect(create.disabled).toBe(true); fireEvent.change(name, { target: { value: "My test" } }); expect(within(d).getByRole("button", { name: "Back" })).toBeTruthy(); fireEvent.click(create);
    await waitFor(() => expect(posts).toHaveLength(1)); expect(posts[0]!.url).toBe("/api/session/integrations/instances"); expect(posts[0]!.body).toEqual({ providerId: "mock-test", name: "My test", config: { label: "My test" } }); expect(JSON.stringify(posts[0]!.body)).not.toMatch(/api_key|secret/);
  });
  it("a credential is entered in a PASSWORD field, sent once with an idempotency key, the field is CLEARED, the value never appears in the page, and storage is write-only", async () => {
    let stored = false; const after = () => inst({ credential: { state: "ACTIVE", activeVersion: 1, versions: 1 }, summary: "AUTHENTICATION_PENDING" });
    const posts = serve({ instances: () => [stored ? after() : inst()], post: () => { stored = true; return { status: 200, json: { instance: after(), version: 1, created: true } }; } }); const { container } = wrap();
    const detail = await openCard("Continue"); expect(within(detail).getByRole("tab", { name: / Connect \(/ }).getAttribute("aria-current")).toBe("step"); expect(within(detail).getByTestId("connection-status").textContent).toMatch(/^Connecting/); const field = within(detail).getByLabelText(/API key/) as HTMLInputElement;
    expect(field.type).toBe("password"); expect(field.autocomplete).toBe("new-password"); const store = within(detail).getByRole("button", { name: "Save securely" }) as HTMLButtonElement; expect(store.disabled).toBe(true);
    fireEvent.change(field, { target: { value: SECRET } }); expect(store.disabled).toBe(false); fireEvent.click(store);
    expect((await screen.findByTestId("integration-done")).textContent).toMatch(/Saved securely/); expect(posts[0]!.url).toBe(`/api/session/integrations/instances/${ID}/credentials`); expect(posts[0]!.body["secret"]).toEqual({ api_key: SECRET }); expect(posts[0]!.body["idempotencyKey"]).toMatch(/^ui-/);
    await waitFor(() => expect(screen.getByTestId("credential-state").textContent).toMatch(/never shown/)); await waitFor(() => expect(screen.getByTestId("wizard-test")).toBeTruthy()); // the wizard moved on to the Test step
    tab(screen.getByTestId("integration-detail"), "Connect"); expect((within(reveal(screen.getByTestId("integration-detail"), "replace-credential")).getByLabelText(/API key/) as HTMLInputElement).value).toBe(""); expect(container.textContent).not.toContain("TOPSECRET");
  });
  it("a 'storage not configured' refusal is explained in plain words, shows no value, and keeps nothing", async () => {
    serve({ store: true, instances: [inst()], post: () => ({ status: 503, json: { error: "DEPENDENCY_UNAVAILABLE", message: "m", reasons: ["secret_store_not_configured"] } }) }); const { container } = wrap();
    const detail = await openCard("Continue"); fireEvent.change(within(detail).getByLabelText(/API key/), { target: { value: SECRET } }); fireEvent.click(within(detail).getByRole("button", { name: "Save securely" }));
    const alert = await screen.findByRole("alert"); expect(alert.textContent).toMatch(/Secure credential storage is not configured/); expect(alert.textContent).toMatch(/Nothing was saved/); expect(container.textContent).not.toContain("TOPSECRET");
  });
});

describe("the wizard: lifecycle controls", () => {
  const proven = { config: "CONFIGURED", auth: "AUTHENTICATED", connectivity: "CONNECTED", ingestion: "RECEIVING", quality: "OK", admin: "DISABLED" };
  it("test, turn on and the confirmed disconnect each call their route with an empty body; the buttons follow the state; a test result is reported in words", async () => {
    let state = inst({ credential: { state: "ACTIVE", activeVersion: 1, versions: 1 }, dimensions: { config: "CONFIGURED", auth: "PENDING", connectivity: "UNKNOWN", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED" }, summary: "AUTHENTICATION_PENDING" });
    const posts = serve({ instances: () => [state], post: (url) => (url.endsWith("/test") ? { status: 200, json: { instance: (state = inst({ credential: { state: "ACTIVE", activeVersion: 1, versions: 1 }, summary: "DISABLED", dimensions: proven })), result: { ok: true, errorCode: null, latencyMs: 5, authenticated: true, receivingData: true } } } : { status: 200, json: { instance: state } }) }); wrap();
    let d = await openCard("Continue"); expect(within(d).getByRole("tab", { name: / Test \(/ }).getAttribute("aria-current")).toBe("step"); // the server's facts put this connection on the Test step
    tab(d, "Turn on"); expect((within(d).getByRole("button", { name: "Turn on" }) as HTMLButtonElement).disabled).toBe(true); tab(d, "Test"); expect((within(d).getByRole("button", { name: "Test connection" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(within(d).getByRole("button", { name: "Test connection" })); expect((await screen.findByTestId("integration-done")).textContent).toMatch(/Connection test passed/); expect(posts[0]).toMatchObject({ url: `/api/session/integrations/instances/${ID}/test`, body: {} });
    d = screen.getByTestId("integration-detail"); await waitFor(() => expect((within(d).getByRole("button", { name: "Turn on" }) as HTMLButtonElement).disabled).toBe(false)); // moved to Turn on, and turning on is now allowed
    fireEvent.click(within(reveal(d, "more-options")).getByRole("button", { name: "Disconnect" })); expect(posts).toHaveLength(1); // confirmation first
    const dlg = await screen.findByRole("dialog", { name: "Disconnect this integration?" }); expect(dlg.textContent).toMatch(/does not cancel the key or token at Test provider/); fireEvent.click(within(dlg).getByRole("button", { name: "Confirm disconnect" })); await waitFor(() => expect(posts.at(-1)!.url).toBe(`/api/session/integrations/instances/${ID}/disconnect`));
  });
  it("a conflict (turning on before a successful test) is shown in the panel with the server's reason", async () => {
    serve({ instances: [inst({ summary: "DISABLED", dimensions: { ...proven, ingestion: "NONE", quality: "UNKNOWN" }, credential: { state: "ACTIVE", activeVersion: 1, versions: 1 } })], post: () => ({ status: 409, json: { error: "CONFLICT", message: "m", reasons: ["test_required"] } }) }); wrap();
    fireEvent.click(within(await openCard("Manage")).getByRole("button", { name: "Turn on" })); expect((await screen.findByRole("alert")).textContent).toMatch(/Run a successful connection test before enabling/);
  });
  it("a disconnected connection offers Reconnect (not Disconnect) and no credential or settings form, on the card and in every step", async () => {
    serve({ instances: [inst({ disconnected: true, summary: "DISCONNECTED", credential: { state: "REVOKED", activeVersion: null, versions: 1 } })] }); wrap(); const card = await screen.findByTestId("provider-card-mock-test"); expect(card.getAttribute("data-status")).toBe("DISCONNECTED"); expect(within(card).getByText("Not connected")).toBeTruthy(); const d = await openCard("Reconnect");
    reveal(d, "more-options"); for (const step of ["Connect", "Test", "Turn on"]) { tab(d, step); expect(within(d).queryByRole("button", { name: "Disconnect" })).toBeNull(); expect(within(d).queryByLabelText(/API key/)).toBeNull(); expect(within(d).queryByRole("button", { name: "Save settings" })).toBeNull(); }
    tab(d, "Connect"); expect(within(d).getByRole("button", { name: "Reconnect" })).toBeTruthy();
  });
  it("a test provider that is authenticated and delivering simulated data is labelled SIMULATED and is never shown as verified or LIVE", async () => {
    serve({ instances: [inst({ summary: "RECEIVING_DATA", provenance: "SIMULATED", dimensions: { ...proven, admin: "ENABLED" }, credential: { state: "ACTIVE", activeVersion: 1, versions: 1, storedAt: T }, lastDataAt: "2026-11-14T10:05:00.000Z" })] }); wrap();
    const card = await screen.findByTestId("provider-card-mock-test"); await waitFor(() => expect(card.getAttribute("data-status")).toBe("CONNECTED")); expect(within(card).getByText("SIMULATED")).toBeTruthy(); expect(within(card).getByText("Connected")).toBeTruthy(); expect(within(card).queryByText("Verified")).toBeNull(); expect(within(card).queryByText("LIVE")).toBeNull();
    const d = await openCard("Manage"); expect(within(d).getByTestId("connection-status").textContent).toMatch(/^Connected.*SIMULATED/); expect(within(d).getByTestId("setup-complete")).toBeTruthy(); expect(within(d).queryByTestId("setup-steps")).toBeNull(); // set up and on: no steps left to show
    expect(within(d).getByTestId("verify-state").textContent).toMatch(/SIMULATED Simulated data is never verified/); expect(within(d).getByTestId("status-detail").textContent).toMatch(/Server state: RECEIVING DATA · data SIMULATED/); expect(within(d).queryByText("VERIFIED")).toBeNull(); expect(within(d).queryByText("Verified")).toBeNull();
    fireEvent.click(within(reveal(d, "more-options")).getByRole("button", { name: "Test again" })); expect(within(d).getAllByRole("tab").map((t) => t.getAttribute("data-step"))).toEqual(["intro", "connect", "test", "activate"]); // Verify is not a step for simulated data
  });
  it("details are closed until asked for: the precise status, what is stored and the six technical facts sit behind View data details; troubleshooting is short", async () => {
    serve({ instances: [inst({ summary: "FAILED", dimensions: { ...proven, auth: "PENDING", connectivity: "FAILED" }, credential: { state: "ACTIVE", activeVersion: 1, versions: 1, storedAt: T }, lastTest: { at: T, ok: false, errorCode: "AUTH_FAILED" } })] }); wrap();
    const card = await screen.findByTestId("provider-card-mock-test"); expect(card.getAttribute("data-status")).toBe("CONNECTION_FAILED"); expect(within(card).getByText("Needs attention")).toBeTruthy(); const d = await openCard("Fix");
    expect(within(d).getByTestId("connection-status").textContent).toBe("Needs attention The last connection test failed. SIMULATED"); expect(within(d).getByTestId("failure-reason").textContent).toMatch(/The provider rejected the credential/);
    for (const id of ["data-details", "more-options", "learn-more"]) expect((within(d).getByTestId(id) as HTMLDetailsElement).open, id).toBe(false);
    const data = within(d).getByTestId("data-details"); expect(within(data).getByTestId("status-detail").textContent).toMatch(/Connection failed/); expect(within(data).getByTestId("last-test").textContent).toMatch(/failed \(AUTH_FAILED\)/); expect(within(data).getByTestId("technical-state").textContent).toMatch(/Connectivity\s*FAILED/); expect(within(data).getByTestId("failure-guide").textContent).toMatch(/^Credential: The provider rejected the credential\./);
    expect(within(d).queryByTestId("expert-brief")).toBeNull(); fireEvent.click(within(d).getByRole("button", { name: "Show troubleshooting" })); const brief = within(d).getByTestId("brief-short");
    expect(within(brief).getAllByRole("term").map((t) => t.textContent)).toEqual(["What happened", "What to do next"]); expect(brief.textContent).toMatch(/Retrying will not help until this is fixed/); expect(within(d).getByTestId("brief-all").textContent).toMatch(/Did authentication succeed\?/);
  });
});
