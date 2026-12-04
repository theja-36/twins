// @vitest-environment jsdom
/** Integrations area (terminal). The fetch double stands in for the BFF: role-aware tabs, the tab from the path, empty/error states, and the hub's Connect flow with its exact request body. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PublicUser } from "@twins/api-contracts";
import { IntegrationsArea, PATHS } from "./Integrations";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/integrations" }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const T = "2026-12-01T10:00:00.000Z", ID = "11111111-1111-4111-8111-111111111111";
const ADMIN = { id: "a", email: "admin@example.test", displayName: "Admin", role: "ADMIN", isActive: true } as unknown as PublicUser;
const TRADER = { id: "t", email: "trader@example.test", displayName: "Trader", role: "TRADER", isActive: true } as unknown as PublicUser;
const MOCK = { id: "mock-test", name: "Test provider (simulated)", version: "1", category: "TEST", classification: "TEST_ONLY", hubSupport: "FULL", authMethod: "API_KEY", capabilities: ["API_KEY"], docUrl: null, summary: "A simulated provider.", testOnly: true, externalSteps: [], licensingNote: "Test double: no licence.", fields: [{ key: "label", label: "Connection label", type: "string", required: true, secret: false, enumValues: null, maxLength: 60, help: null }, { key: "api_key", label: "API key", type: "string", required: true, secret: true, enumValues: null, maxLength: 128, help: null }] };
const TGS = { ...MOCK, id: "telegram-signals", name: "Telegram signals bot (to traders)", category: "NOTIFICATIONS", classification: "OFFICIAL_API", testOnly: false };
const inst = (o: Record<string, unknown> = {}) => ({ id: ID, providerId: "mock-test", providerName: "Test provider (simulated)", name: "My test", scope: "USER", hubSupport: "FULL", testOnly: true, config: { label: "x" }, dimensions: { config: "CONFIGURED", auth: "NONE", connectivity: "UNKNOWN", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED" }, summary: "CONFIGURED", provenance: "UNAVAILABLE", disconnected: false, credential: { state: "NONE", activeVersion: null, versions: 0 }, lastTest: { at: null, ok: null, errorCode: null }, createdAt: T, updatedAt: T, ...o });
const EXPERTS = { agents: [{ id: "kite-expert", name: "Kite expert", category: "BROKER", availability: "AVAILABLE", enabled: false, tools: [{ tool: "integration.read" }] }, { id: "dhan", name: "Dhan expert", category: "BROKER", availability: "NOT_IMPLEMENTED", enabled: false, tools: [] }], usage: [], toolAllowList: [{ tool: "integration.read", description: "Reads the user's own connection." }], route: null };

interface Post { url: string; body: Record<string, unknown> }
type Route = { status?: number; json: unknown };
function serve(o: { manifests?: unknown[]; instances?: unknown[]; routes?: Record<string, Route>; post?: (url: string) => Route } = {}): Post[] {
  const posts: Post[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init: { method?: string; body?: string } = {}) => {
    const url = String(input), json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    if (init.method === "POST") { posts.push({ url, body: JSON.parse(init.body ?? "{}") as Record<string, unknown> }); const r = o.post?.(url) ?? { status: 201, json: { instance: inst(), created: true } }; return json(r.status ?? 200, r.json); }
    for (const [k, r] of Object.entries(o.routes ?? {})) if (url.endsWith(k)) return json(r.status ?? 200, r.json);
    if (url.endsWith("/integrations/catalogue")) return json(200, { manifests: o.manifests ?? [MOCK], secretStore: { configured: true }, grantsApproval: false });
    if (url.endsWith("/integrations/instances")) return json(200, { instances: o.instances ?? [] });
    if (url.endsWith("/integrations/readiness")) return json(200, { providers: [] });
    return json(404, { error: "NOT_FOUND", message: "not found" });
  }));
  return posts;
}
const mount = (user: PublicUser, path: string) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><div className="tw-ds"><IntegrationsArea user={user} path={path} /></div></QueryClientProvider>);
const tabNames = () => within(screen.getByRole("tablist", { name: "Integrations sections" })).getAllByRole("tab").map((t) => t.textContent);
beforeAll(() => { HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); }; HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); }; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); replace.mockReset(); window.history.replaceState(null, "", "/"); });

describe("Integrations: role-aware tabs", () => {
  it("serves every former path", () => { expect(PATHS).toEqual(["/integrations", "/providers", "/admin/data-sources", "/admin/news-approvals", "/admin/experts", "/admin/marketplace", "/admin/datasets", "/quant/options", "/quant/data"]); });
  it("an ADMIN sees every tab; a TRADER only the hub (their own connections), never an administrator tab", async () => {
    serve(); mount(ADMIN, "/integrations");
    expect(tabNames()).toEqual(["Hub", "Provider status", "Ingest freshness", "News approvals", "Experts", "Marketplace", "Shared datasets", "Options coverage", "Historical imports"]);
    cleanup(); serve(); mount(TRADER, "/integrations");
    expect(tabNames()).toEqual(["Hub"]); expect(screen.getByText(/your Zerodha account \(read-only\)/)).toBeTruthy();
  });
  it("a TRADER never sees the platform owner's Telegram signals bot; an ADMIN does", async () => {
    serve({ manifests: [MOCK, TGS] }); mount(ADMIN, "/integrations"); expect((await screen.findByTestId("integration-marketplace")).textContent).toContain("Telegram signals bot");
    cleanup(); serve({ manifests: [MOCK, TGS] }); mount(TRADER, "/integrations"); expect((await screen.findByTestId("integration-marketplace")).textContent).not.toContain("Telegram signals bot");
  });
  it("a TRADER's Advanced lists only their own tools, and an old #link to an administrator tool requests nothing", async () => {
    serve(); mount(TRADER, "/integrations"); await screen.findByTestId("integration-marketplace");
    fireEvent.click(screen.getByRole("tab", { name: "Advanced" }));
    expect(within(screen.getByTestId("advanced-tools")).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Open Integration Expert", "Open Technical details", "Open Platform feeds"]);
    cleanup(); serve(); const f = globalThis.fetch as unknown as ReturnType<typeof vi.fn>; window.history.replaceState(null, "", "/integrations#news"); mount(TRADER, "/integrations");
    expect(await screen.findByTestId("hub-admin-only")).toBeTruthy(); expect(f.mock.calls.map((c) => String(c[0])).filter((u) => /\/news\//.test(u))).toEqual([]);
  });
});

describe("Integrations: tab from path", () => {
  it("opens on the tab of the visited path and replaces the address on a tab change", async () => {
    serve({ routes: { "/admin/experts": { json: EXPERTS } } }); mount(ADMIN, "/admin/experts");
    expect(screen.getByRole("tab", { name: "Experts" }).getAttribute("aria-selected")).toBe("true");
    expect(await screen.findByRole("table", { name: "Admin expert agents" })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Provider status" })); expect(replace).toHaveBeenCalledWith("/providers");
  });
  it("a TRADER visiting an administrator path lands on the hub, not the administrator tab", () => {
    serve(); mount(TRADER, "/admin/experts"); expect(screen.getByRole("tab", { name: "Hub" }).getAttribute("aria-selected")).toBe("true"); expect(screen.queryByRole("tab", { name: "Experts" })).toBeNull();
  });
});

describe("Integrations: states", () => {
  it("empty: no provider declared, and a hub with no services", async () => {
    serve({ routes: { "/data-providers": { json: { generatedAt: T, grantsApproval: false, counts: { LIVE: 0, DELAYED: 0, FIXTURE: 0, UNAVAILABLE: 0 }, providers: [] } } } }); mount(ADMIN, "/providers");
    expect(await screen.findByText("No provider is declared")).toBeTruthy();
    cleanup(); serve({ manifests: [] }); mount(ADMIN, "/integrations"); expect(await screen.findByText("No integrations are offered")).toBeTruthy();
  });
  it("error: a failed read is explained with a retry; 403 is a permission state, never data", async () => {
    serve({ routes: { "/data-providers": { status: 500, json: { error: "INTERNAL", message: "boom" } } } }); mount(ADMIN, "/providers");
    expect(await screen.findByText("This could not be loaded")).toBeTruthy(); expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    cleanup(); serve({ routes: { "/admin/experts": { status: 403, json: { error: "FORBIDDEN", message: "no" } } } }); mount(ADMIN, "/admin/experts");
    expect(await screen.findByText("Not available to your role")).toBeTruthy();
  });
});

describe("Integrations: writes", () => {
  it("a card shows the real status, and Connect opens the wizard, which creates the connection with ONLY non-secret fields", async () => {
    const posts = serve(); mount(TRADER, "/integrations");
    const card = await screen.findByTestId("provider-card-mock-test"); expect(card.getAttribute("data-simple")).toBe("NOT_CONNECTED"); expect(within(card).getByText("Not connected")).toBeTruthy(); expect(within(card).getAllByRole("button")).toHaveLength(1);
    fireEvent.click(within(card).getByRole("button", { name: "Connect Test provider (simulated)" }));
    const d = await screen.findByTestId("hub-wizard"); fireEvent.click(within(d).getByRole("button", { name: "Get started" })); expect(posts).toHaveLength(0);
    fireEvent.change(within(d).getByLabelText(/Connection name/), { target: { value: "My test" } }); fireEvent.click(within(d).getByRole("button", { name: "Create connection" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]!.url).toBe("/api/session/integrations/instances"); expect(posts[0]!.body).toEqual({ providerId: "mock-test", name: "My test", config: { label: "My test" } }); expect(JSON.stringify(posts[0]!.body)).not.toMatch(/api_key|secret/);
  });
  it("a verified label is never static: a connection with a stored credential that no test has proven is 'Connecting', not Verified", async () => {
    serve({ instances: [inst({ credential: { state: "ACTIVE", activeVersion: 1, versions: 1 }, summary: "AUTHENTICATION_PENDING" })] }); mount(TRADER, "/integrations");
    const card = await screen.findByTestId("provider-card-mock-test"); expect(card.getAttribute("data-simple")).toBe("CONNECTING"); expect(within(card).queryByText("Verified")).toBeNull();
  });
  it("an expert is switched on with the classic body (agentId, enabled, note)", async () => {
    const posts = serve({ routes: { "/admin/experts": { json: EXPERTS } }, post: () => ({ json: {} }) }); mount(ADMIN, "/admin/experts");
    await screen.findByRole("table", { name: "Admin expert agents" });
    fireEvent.change(screen.getByLabelText("Note for the change (optional)"), { target: { value: "pilot" } }); fireEvent.click(screen.getByRole("button", { name: "Enable Kite expert" }));
    await waitFor(() => expect(posts).toHaveLength(1)); expect(posts[0]).toEqual({ url: "/api/session/admin/experts/settings", body: { agentId: "kite-expert", enabled: true, note: "pilot" } });
    expect(screen.queryByRole("button", { name: "Enable Dhan expert" })).toBeNull(); // a specialist that is not implemented offers no switch
  });
});
