// @vitest-environment jsdom
/** Stage 10.4: the Source Manager inside the Integration Hub, and the administrator approval screen. The fetch double stands in for the BFF; every control is asserted to call a real route with the right body. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntegrationHubScreen } from "./IntegrationHubScreen";
import { AdminNewsApprovalsScreen } from "@/components/admin/AdminNewsApprovalsScreen";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
const ID = "11111111-1111-4111-8111-111111111111", RID = "22222222-2222-4222-8222-222222222222", AID = "33333333-3333-4333-8333-333333333333", T = "2026-11-14T10:00:00.000Z";
const src = (o: Record<string, unknown>) => ({ id: "x", name: "X", category: "FEED", provider: "P", accessMethod: "RSS", collector: "RSS_ATOM", integrationProviderId: "news-feed", docUrl: null, licence: { status: "UNKNOWN", note: "not reviewed" }, permittedUse: "Headlines only", restrictions: "No bulk copying", auth: "NONE", coverage: { regions: ["IN"], topics: ["banking"], instruments: "none" }, rateLimit: "unknown", minFrequencyMinutes: 15, defaultFrequencyMinutes: 60, provenance: "LIVE_WHEN_COLLECTED", allowedHosts: [], approvalRequired: true, paid: false, collectable: true, connections: [], ...o });
const SOURCES = [src({ id: "rss-generic", name: "RSS / Atom feed (your own)", connections: [{ id: ID, name: "my feed", summary: "DISABLED", provenance: "UNAVAILABLE" }] }), src({ id: "reuters", name: "Reuters", category: "NEWS_AGENCY", collector: "NONE", integrationProviderId: null, licence: { status: "LICENCE_REQUIRED", note: "no licence held" }, collectable: false, paid: true }),
  src({ id: "apify", name: "Apify actors (approved only)", category: "COLLECTION_SERVICE", collector: "APIFY_ACTOR", integrationProviderId: "apify", auth: "API_TOKEN", paid: true, connections: [{ id: "44444444-4444-4444-8444-444444444444", name: "my apify", summary: "CONNECTED", provenance: "UNAVAILABLE" }] })];
const USAGE = { runsToday: 1, monthActualUsd: 0.12, monthReservedUsd: 0.5, monthCommittedUsd: 0.62, platformActualUsd: 0.2, platformReservedUsd: 1, platformRunCapUsd: 5, platformMonthlyCeilingUsd: 100, note: "n" };
const RUN = { id: RID, instanceId: ID, sourceId: "rss-generic", trigger: "MANUAL", status: "PARTIAL", startedAt: T, finishedAt: T, fetched: 5, inserted: 2, duplicates: 1, rejected: 2, errorCode: null, provenance: "LIVE", externalRunId: null, actorId: null, costCapUsd: null, estimatedCostUsd: null, actualCostUsd: null };
const APPR = { id: AID, instanceId: ID, kind: "LICENCE", subject: "rss-generic", permittedInput: {}, outputMap: {}, maxItems: null, maxCostUsd: null, timeoutSecs: null, status: "APPROVED", requestedAt: T, decidedAt: T, note: null };
interface Post { url: string; body: Record<string, unknown> }
function serve(o: { post?: (url: string) => { status: number; json: unknown }; pending?: unknown[] } = {}) {
  const posts: Post[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    if (init.method === "POST") { posts.push({ url, body: JSON.parse(init.body ?? "{}") }); const r = o.post?.(url) ?? { status: 200, json: { run: RUN, created: true, approval: APPR } }; return new Response(JSON.stringify(r.json), { status: r.status }); }
    if (url.endsWith("/news/sources")) return new Response(JSON.stringify({ sources: SOURCES, usage: USAGE }), { status: 200 });
    if (url.includes("/news/connections/") && url.endsWith("/runs")) return new Response(JSON.stringify({ runs: [RUN] }), { status: 200 });
    if (url.includes("/news/connections/") && url.endsWith("/errors")) return new Response(JSON.stringify({ errors: [{ runId: RID, at: T, ref: "#2", reason: "MISSING_TIMESTAMP" }] }), { status: 200 });
    if (url.includes("/news/connections/") && url.endsWith("/approvals")) return new Response(JSON.stringify({ approvals: [APPR] }), { status: 200 });
    if (url.endsWith("/admin/news-approvals")) return new Response(JSON.stringify({ approvals: o.pending ?? [] }), { status: 200 });
    if (url.endsWith("/integrations/catalogue")) return new Response(JSON.stringify({ manifests: [], secretStore: { configured: true }, grantsApproval: false }), { status: 200 });
    if (url.endsWith("/integrations/instances")) return new Response(JSON.stringify({ instances: [] }), { status: 200 });
    return new Response("{}", { status: 404 });
  }));
  return posts;
}
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>{ui}</QueryClientProvider>);
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); };
beforeEach(() => { window.location.hash = "#news"; }); // the source manager is the hub's "News sources" tab
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ""; });

describe("source catalogue", () => {
  it("shows UNKNOWN as unapproved, a licence-required source as not collectable, filters by category and search, and shows the detail honestly", async () => {
    serve(); wrap(<IntegrationHubScreen />); const t = await screen.findByRole("table", { name: "Source catalogue" });
    expect(within(t).getAllByText("Licence UNKNOWN: not approved").length).toBeGreaterThan(0); expect(within(t).getByText("Licence required: none held")).toBeTruthy(); expect(within(t).getAllByText("Not collectable here")).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "NEWS_AGENCY" } }); expect(within(screen.getByRole("table", { name: "Source catalogue" })).queryByText("Apify actors (approved only)")).toBeNull(); fireEvent.change(screen.getByLabelText("Category"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Search sources"), { target: { value: "reuters" } }); expect(within(screen.getByRole("table", { name: "Source catalogue" })).queryByText(/RSS \/ Atom/)).toBeNull(); fireEvent.change(screen.getByLabelText("Search sources"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Details of Reuters" })); const d = await screen.findByTestId("source-detail"); expect(d.textContent).toMatch(/no licence held/); expect(within(d).queryByRole("button", { name: /Connect/ })).toBeNull(); expect(d.textContent).toMatch(/NOT COLLECTABLE/i);
    expect(screen.getByTestId("news-usage").textContent).toMatch(/provider-reported spend \$0\.1200/); expect(screen.getByTestId("news-platform-usage").textContent).toMatch(/Platform-wide this month \(all users, aggregate only\): provider-reported spend \$0\.2000 · reserved by caps of runs whose cost is not reported \$1\.0000 · ceiling \$100\.0000/);
  });
});

describe("controls call real routes", () => {
  it("connect posts the feed configuration to the integration control plane (no secret field), with the source preselected", async () => {
    const posts = serve({ post: () => ({ status: 201, json: { instance: {}, created: true } }) }); wrap(<IntegrationHubScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Details of RSS / Atom feed (your own)" })); fireEvent.click(await screen.findByRole("button", { name: "Connect RSS / Atom feed (your own)" })); const d = await screen.findByRole("dialog", { name: "Connect RSS / Atom feed (your own)" });
    fireEvent.change(within(d).getByLabelText(/Connection name/), { target: { value: "My feed" } }); fireEvent.change(within(d).getByLabelText(/Feed URL/), { target: { value: "https://example.org/feed.xml" } }); fireEvent.change(within(d).getByLabelText(/Relevance keywords/), { target: { value: "rbi, repo" } });
    fireEvent.click(within(d).getByRole("button", { name: "Create connection" })); await waitFor(() => expect(posts.some((p) => p.url.endsWith("/integrations/instances"))).toBe(true));
    expect(posts.find((p) => p.url.endsWith("/integrations/instances"))!.body).toEqual({ providerId: "news-feed", name: "My feed", config: { source: "rss-generic", feed_url: "https://example.org/feed.xml", frequency_minutes: 60, keywords: "rbi, repo" } });
  });
  it("a feed connection: licence request, collect (fresh idempotency key), runs with counts/provenance, ingestion errors with a plain reason, and revoke", async () => {
    const posts = serve(); wrap(<IntegrationHubScreen />); fireEvent.click(await screen.findByRole("button", { name: "Details of RSS / Atom feed (your own)" })); fireEvent.click(await screen.findByRole("button", { name: "Open my feed" }));
    const panel = await screen.findByTestId("source-connection"); expect(await within(panel).findByText(/5 fetched · 2 new · 1 duplicate · 2 rejected/)).toBeTruthy(); expect(within(panel).getByText(/No publication time \(never guessed\)/)).toBeTruthy(); expect(within(panel).getByText("free")).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Request licence approval" })); await waitFor(() => expect(posts.some((p) => p.url.endsWith(`/news/connections/${ID}/licence-request`))).toBe(true));
    fireEvent.click(within(panel).getByRole("button", { name: "Collect now" })); await waitFor(() => expect(posts.some((p) => p.url.endsWith("/collect"))).toBe(true)); const c = posts.find((p) => p.url.endsWith("/collect"))!; expect(c.body["idempotencyKey"]).toMatch(/^[A-Za-z0-9_.:-]{8,128}$/); expect(Object.keys(c.body)).toEqual(["idempotencyKey"]);
    fireEvent.click(await within(panel).findByRole("button", { name: /Revoke approval rss-generic/ })); await waitFor(() => expect(posts.some((p) => p.url.endsWith(`/approvals/${AID}/revoke`))).toBe(true));
  });
  it("Apify: invalid JSON never reaches the backend; a valid actor request sends the frozen input, mapping and hard caps; Collect needs an approved actor", async () => {
    const posts = serve(); wrap(<IntegrationHubScreen />); fireEvent.click(await screen.findByRole("button", { name: "Details of Apify actors (approved only)" })); fireEvent.click(await screen.findByRole("button", { name: "Open my apify" })); const panel = await screen.findByTestId("source-connection");
    expect((within(panel).getByRole("button", { name: "Collect now" }) as HTMLButtonElement).disabled).toBe(true);
    const form = within(panel).getByTestId("actor-request-form"); fireEvent.change(within(form).getByLabelText(/^Actor/), { target: { value: "someuser~news-scraper" } }); fireEvent.change(within(form).getByLabelText(/Frozen input/), { target: { value: "{not json" } }); fireEvent.click(within(form).getByRole("button", { name: "Request approval" }));
    expect(await within(form).findByText("The input must be valid JSON.")).toBeTruthy(); expect(posts).toHaveLength(0);
    fireEvent.change(within(form).getByLabelText(/Frozen input/), { target: { value: '{"startUrls":[{"url":"https://news.example.org"}]}' } }); fireEvent.click(within(form).getByRole("button", { name: "Request approval" })); await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]!.url).toBe("/api/session/news/connections/44444444-4444-4444-8444-444444444444/actor-request"); expect(posts[0]!.body).toEqual({ apifyActor: "someuser~news-scraper", input: { startUrls: [{ url: "https://news.example.org" }] }, outputMap: { title: "title", url: "url", publishedAt: "publishedAt" }, maxItems: 50, maxCostUsd: 0.5, timeoutSecs: 120 });
  });
  it("a refusal from the backend is shown in plain words and nothing is claimed done", async () => {
    serve({ post: () => ({ status: 409, json: { error: "CONFLICT", message: "x", reasons: ["licence_approval_required"] } }) }); wrap(<IntegrationHubScreen />); fireEvent.click(await screen.findByRole("button", { name: "Details of RSS / Atom feed (your own)" })); fireEvent.click(await screen.findByRole("button", { name: "Open my feed" })); const panel = await screen.findByTestId("source-connection");
    fireEvent.click(within(panel).getByRole("button", { name: "Collect now" })); expect(await within(panel).findByText(/administrator must approve this source's licence/)).toBeTruthy(); expect(within(panel).queryByTestId("news-done")).toBeNull();
  });
});

describe("administrator approvals", () => {
  const pend = { ...APPR, id: AID, kind: "ACTOR", subject: "someuser~news-scraper", status: "PENDING", decidedAt: null, permittedInput: { startUrls: [{ url: "https://news.example.org" }] }, outputMap: { title: "headline" }, maxItems: 20, maxCostUsd: 0.5, timeoutSecs: 120, requesterRef: "abcd1234" };
  it("shows the exact input and caps, shows only an opaque requester reference, and posts the decision with the note", async () => {
    const posts = serve({ pending: [pend], post: () => ({ status: 200, json: { approval: { ...APPR, status: "APPROVED" } } }) }); wrap(<AdminNewsApprovalsScreen />); const t = await screen.findByRole("table", { name: "Pending approval requests" });
    expect(t.textContent).toMatch(/cap \$0\.5000 per run · 20 items · 120s/); expect(t.textContent).toMatch(/news\.example\.org/); expect(t.textContent).toMatch(/abcd1234/);
    fireEvent.change(screen.getByLabelText("Note (recorded with the decision)"), { target: { value: "reviewed" } }); fireEvent.click(within(t).getByRole("button", { name: "Approve someuser~news-scraper" })); await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ url: `/api/session/admin/news-approvals/${AID}/decide`, body: { decision: "APPROVED", note: "reviewed" } });
  });
  it("an empty queue says so", async () => { serve({ pending: [] }); wrap(<AdminNewsApprovalsScreen />); expect(await screen.findByText("No requests are waiting.")).toBeTruthy(); });
  it("a website's terms request shows which website and terms page it is for; approving needs a note of at least 10 characters; the administrator's own request says so", async () => {
    const web = { ...APPR, id: AID, subject: "web-crawl", status: "PENDING", decidedAt: null, requesterRef: "abcd1234", requestedBySelf: true, permittedInput: { startUrl: "https://www.moneycontrol.com/", allowedDomains: ["www.moneycontrol.com"], connectionName: "money control", termsUrl: "https://www.moneycontrol.com/terms" } };
    const old = { ...web, id: RID, permittedInput: {} }; // made before 21 Nov 2026: names no website, so it can only be rejected
    const posts = serve({ pending: [web, old], post: () => ({ status: 200, json: { approval: { ...APPR, subject: "web-crawl", status: "APPROVED" } } }) }); wrap(<AdminNewsApprovalsScreen />);
    const t = await screen.findByRole("table", { name: "Pending approval requests" }), site = within(t).getByTestId("na-website");
    expect(site.textContent).toBe("money control https://www.moneycontrol.com/ · allowed: www.moneycontrol.com · terms page: https://www.moneycontrol.com/terms"); expect(within(site).getByRole("link").getAttribute("rel")).toContain("noopener");
    expect(t.textContent).toContain("Website terms"); expect(t.textContent).toContain("you"); expect(t.textContent).toMatch(/does not name the website or its terms page/);
    const [approve, approveOld] = within(t).getAllByRole("button", { name: "Approve web-crawl" }) as HTMLButtonElement[];
    expect(approve!.disabled).toBe(true); expect(approveOld!.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Note (recorded with the decision)"), { target: { value: "short" } }); expect(approve!.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Note (recorded with the decision)"), { target: { value: "terms section 4 allows headlines" } }); expect(approve!.disabled).toBe(false); expect(approveOld!.disabled).toBe(true);
    // 0081: approving opens a dialog that records what was reviewed (the terms text, its version, when it was read) with the decision
    fireEvent.click(approve!); const dlg = await screen.findByRole("dialog", { name: "Approve the website terms" }), go = within(dlg).getByRole("button", { name: "Approve" });
    expect(posts).toHaveLength(0); expect(go).toHaveProperty("disabled", true);
    const text = "TERMS OF USE. Automated collection of headlines, links and short excerpts for research is permitted when robots.txt is respected and requests are spaced out. ".repeat(2);
    fireEvent.change(within(dlg).getByLabelText("Terms text you reviewed (200 to 200 000 characters)"), { target: { value: text } });
    fireEvent.change(within(dlg).getByLabelText("Terms version or date, as the page shows it (or “not stated”)"), { target: { value: "not stated" } }); expect(go).toHaveProperty("disabled", true); // the confirmation is still needed
    fireEvent.click(within(dlg).getByRole("checkbox")); expect(go).toHaveProperty("disabled", false); fireEvent.click(go);
    await waitFor(() => expect(posts).toHaveLength(1)); expect(posts[0]?.url).toBe(`/api/session/admin/news-approvals/${AID}/decide`);
    expect(posts[0]?.body).toMatchObject({ decision: "APPROVED", note: "terms section 4 allows headlines", termsText: text, termsVersion: "not stated" }); expect(typeof (posts[0]?.body as Record<string, unknown>)["reviewedAt"]).toBe("string");
  });
});

describe("website connections in News sources", () => {
  it("a website's terms are not requested here (no terms page could be named): the panel points to Web intelligence instead", async () => {
    const WEB_SOURCES = [src({ id: "web-crawl", name: "Website (self-hosted crawler)", category: "WEBSITE", collector: "CRAWLEE", integrationProviderId: "web-crawler", connections: [{ id: ID, name: "money control", summary: "DISABLED", provenance: "UNAVAILABLE" }] })];
    serve(); const f = globalThis.fetch as unknown as (u: string, i?: unknown) => Promise<Response>;
    vi.stubGlobal("fetch", vi.fn(async (u: string, i?: unknown) => (u.endsWith("/news/sources") ? new Response(JSON.stringify({ sources: WEB_SOURCES, usage: USAGE }), { status: 200 }) : f(u, i))));
    wrap(<IntegrationHubScreen />); fireEvent.click(await screen.findByRole("button", { name: "Details of Website (self-hosted crawler)" })); fireEvent.click(await screen.findByRole("button", { name: "Open money control" }));
    const panel = await screen.findByTestId("source-connection"); expect(within(panel).queryByRole("button", { name: "Request licence approval" })).toBeNull();
    expect(within(panel).getByTestId("news-web-terms").textContent).toMatch(/reviewed in Web intelligence/); expect(within(panel).getByRole("link", { name: "Open Web intelligence" }).getAttribute("href")).toBe("#web");
  });
});
