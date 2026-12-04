// @vitest-environment jsdom
/**
 * ADMIN · Intelligence (terminal). The fetch double returns what the relay returns: the captured route output (e2e/fixtures/messageLabels.sample.json, r5b.signals.sample.json,
 * r5k.knowledge.json) parsed by the STRICT relay schemas; writes are checked against the strict body schemas, so the area sends exactly what the classic screens send.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicUser } from "@twins/api-contracts";
import { TG10_PILOT } from "@/api/messageLabelTypes";
import { CreateSampleBody, CreateSampleRelay, LabelEvaluationRelay, LabelNextRelay, MessageLabelsRelay, RecordLabelBody, RecordLabelRelay } from "@/bff/schemas.messageLabels";
import { QUANT_INTEL_RELAY_SCHEMAS as Q } from "@/bff/schemas.quantIntel";
import { RELAY_RESPONSE_SCHEMAS as R } from "@/bff/schemas";
import { IntelligenceArea, PATHS } from "./Intelligence";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const load = (n: string) => JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures", n), "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const L = load("messageLabels.sample.json"), SIG = load("r5b.signals.sample.json"), K = load("r5k.knowledge.json"), TG = load("r6.telegram.json");
const SID = L["list"].samples[0].id as string, SEED = L["list"].samples[0].seed as string;
const ADMIN: PublicUser = { id: "00000000-0000-4000-8000-000000000001", email: "admin@example.test", displayName: "Admin", role: "ADMIN", isActive: true };
const TRADER: PublicUser = { ...ADMIN, role: "TRADER", displayName: "Trader" };

type Over = { status?: Record<string, number>; signalSets?: unknown; list?: unknown };
function serve(o: Over = {}) {
  const posts: Array<{ url: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const u = new URL(input, "http://x"), p = u.pathname.replace("/api/session", ""), json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    for (const [k, s] of Object.entries(o.status ?? {})) if (p === k) return json(s, { error: s === 403 ? "FORBIDDEN" : "INTERNAL", message: s === 403 ? "forbidden" : "the label service is down" });
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)); posts.push({ url: p, body });
      if (p === "/admin/message-labels/samples") { CreateSampleBody.parse(body); return json(201, CreateSampleRelay.parse(L["created"])); }
      RecordLabelBody.parse(body); return json(201, RecordLabelRelay.parse({ status: "RECORDED", sampleId: SID, messageId: body.messageId }));
    }
    if (p === "/admin/message-labels") return json(200, MessageLabelsRelay.parse(o.list ?? L["list"]));
    if (p.endsWith("/next")) return json(200, LabelNextRelay.parse(L["nextB"]));
    if (p.endsWith("/evaluation")) return json(200, LabelEvaluationRelay.parse(L["evaluation"]));
    if (p === "/quant/signal-sets") return json(200, Q["quant.signalSets"].parse(o.signalSets ?? SIG["signalSets"]));
    if (/^\/quant\/signal-sets\/[0-9a-f-]{36}$/.test(p)) return json(200, Q["quant.signalSet"].parse(SIG["signalSet"]));
    if (/^\/quant\/signal-sets\/[0-9a-f-]{36}\/reviews$/.test(p)) return json(200, Q["quant.signalReviews"].parse({ policyVersion: "signal-review-v1", awaiting: 0, resolved: 0, items: [] }));
    if (/^\/quant\/signal-sets\/[0-9a-f-]{36}\/signals$/.test(p)) return json(200, Q["quant.signals"].parse({ signals: SIG["signals"], nextAfter: null }));
    if (p === "/quant/knowledge") return json(200, Q["quant.knowledge"].parse(K["overview"]));
    const tg = (id: string, b: unknown) => json(200, R[id]!.parse(b));
    if (p === "/intelligence/channels") return tg("intelligence.channels", TG["channels"]);
    if (p === "/intelligence/pipeline") return tg("intelligence.pipeline", TG["pipeline"]);
    if (/^\/intelligence\/channels\/[0-9a-f-]{36}$/.test(p)) return tg("intelligence.channel", TG["channel"]);
    if (/^\/intelligence\/channels\/[0-9a-f-]{36}\/performance$/.test(p)) return tg("intelligence.channelPerformance", TG["performance"]);
    if (p === "/intelligence/claims") return tg("intelligence.claims", TG["claims"]);
    if (/^\/intelligence\/claims\/[0-9a-f-]{36}\/historical-matches$/.test(p)) return tg("intelligence.historicalMatches", TG["matches"]);
    return json(404, { error: "NOT_FOUND", message: "not found" });
  }));
  return posts;
}
const mount = (path: string, user = ADMIN) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><div className="tw-ds"><IntelligenceArea user={user} path={path} /></div></QueryClientProvider>);
const selected = () => screen.getByRole("tablist", { name: "Intelligence sections" }).querySelector("[aria-selected='true']")?.textContent;
afterEach(() => { cleanup(); vi.unstubAllGlobals(); replace.mockClear(); });

describe("Intelligence area: tabs and routing", () => {
  it("serves the five former paths and opens the tab named by the path", async () => {
    expect(PATHS).toEqual(["/market", "/channels", "/quant/signals", "/quant/knowledge", "/admin/message-labels"]);
    serve(); mount("/admin/message-labels");
    expect(selected()).toBe("Message labels");
    expect(await screen.findByRole("table", { name: "Label samples" })).toBeTruthy();
    cleanup(); serve(); mount("/quant/knowledge");
    expect(selected()).toBe("Historical signals"); expect(await screen.findByText("What the research agents cite now")).toBeTruthy();
  });
  it("switching tab replaces the URL with that tab's path (deep links keep working)", async () => {
    serve(); mount("/admin/message-labels"); await screen.findByRole("table", { name: "Label samples" });
    fireEvent.click(screen.getByRole("tab", { name: "Telegram channels" }));
    expect(replace).toHaveBeenCalledWith("/channels"); expect(selected()).toBe("Telegram channels");
  });
  it("tabs are filtered by the registry's canView: a TRADER holds no quant:* permission (D25), so no tab is offered and nothing is loaded", () => {
    serve(); mount("/quant/signals", TRADER);
    expect(screen.queryByRole("tablist", { name: "Intelligence sections" })).toBeNull(); expect(screen.getByText("Not available to your role")).toBeTruthy();
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });
});

describe("Intelligence area: states", () => {
  it("EMPTY: no signal history says so and invents nothing", async () => {
    serve({ signalSets: { ...SIG["signalSets"], sets: [], usage: { sets: 0, messages: 0 } } }); mount("/quant/signals");
    expect(await screen.findByText("No history yet")).toBeTruthy(); expect(screen.getByText(/no signal is invented/)).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Signal histories" })).toBeNull();
  });
  it("ERROR: a failed read shows the server's message with a retry; 403 is a permission state, never data", async () => {
    serve({ status: { "/admin/message-labels": 500 } }); mount("/admin/message-labels");
    expect(await screen.findByText("This could not be loaded")).toBeTruthy(); expect(screen.getByText(/the label service is down/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy(); expect(screen.queryByRole("table", { name: "Label samples" })).toBeNull();
    cleanup(); serve({ status: { "/admin/message-labels": 403 } }); mount("/admin/message-labels");
    expect(await screen.findByText("Not available to your role")).toBeTruthy();
  });
});

describe("Intelligence area: message labels (primary interaction)", () => {
  it("labels BLIND and records exactly the classic request body", async () => {
    const posts = serve(); mount("/admin/message-labels");
    const t = await screen.findByRole("table", { name: "Label samples" });
    fireEvent.click(within(t).getByRole("button", { name: `Label sample ${SEED}` }));
    const panel = await screen.findByTestId("labels-next"), text = await within(panel).findByTestId("labels-text");
    expect(text.textContent).toBe(L["nextB"].next.text); expect(panel.textContent).not.toMatch(/COMMENTARY|UNCLASSIFIED|rules said/);
    const group = within(panel).getByRole("group", { name: "What is this message?" }); expect(within(group).getAllByRole("button")).toHaveLength(8);
    fireEvent.change(within(panel).getByLabelText("Note (optional)"), { target: { value: "looks like chatter" } });
    fireEvent.click(within(group).getByRole("button", { name: "Commentary, no call" }));
    await vi.waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ url: `/admin/message-labels/samples/${SID}/labels`, body: { messageId: L["nextB"].next.messageId, label: "COMMENTARY", note: "looks like chatter" } });
  });
  it("drawing a sample asks for confirmation first, then posts the owner's size, window and seed", async () => {
    const posts = serve(); mount("/admin/message-labels"); await screen.findByRole("table", { name: "Label samples" });
    fireEvent.change(screen.getByLabelText("Messages"), { target: { value: "150" } }); fireEvent.change(screen.getByLabelText("From the last (days)"), { target: { value: "14" } }); fireEvent.change(screen.getByLabelText("Seed"), { target: { value: "owner-pick" } });
    fireEvent.click(screen.getByRole("button", { name: "Draw sample" }));
    const dialog = screen.getByRole("alertdialog"); expect(posts).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Draw sample" }));
    await vi.waitFor(() => expect(posts).toHaveLength(1)); expect(posts[0]).toEqual({ url: "/admin/message-labels/samples", body: { size: 150, days: 14, seed: "owner-pick" } });
  });
});

describe("Intelligence area: the dated TG-10 pilot is a one-off (FE-11)", () => {
  it("the pilot panel shows only until the pilot sample exists; then it is retired and the pilot stays in the list with its badge", async () => {
    serve(); mount("/admin/message-labels"); await screen.findByRole("table", { name: "Label samples" });
    expect(screen.getByRole("region", { name: "One-off: TG-10 pilot (preliminary)" })).toBeTruthy(); expect(screen.getByRole("button", { name: "Prepare the TG-10 pilot" })).toBeTruthy();
    cleanup();
    const list = L["list"] as { samples: Array<Record<string, unknown>> } & Record<string, unknown>, s0 = list.samples[0]!;
    serve({ list: { ...list, samples: [...list.samples, { ...s0, id: "00000000-0000-4000-8000-00000000f10a", seed: TG10_PILOT.seed, kind: "PILOT" }] } }); mount("/admin/message-labels");
    await screen.findByRole("table", { name: "Label samples" });
    expect(screen.queryByTestId("labels-pilot")).toBeNull(); expect(screen.queryByRole("button", { name: "Prepare the TG-10 pilot" })).toBeNull();
    expect(screen.getByTestId("labels-pilot-badge")).toBeTruthy();
  });
});

describe("Intelligence area: Telegram channels (read-only)", () => {
  it("opens a channel in a drawer: reliability is NOT AVAILABLE, claims are listed, and the history comparison loads only on request", async () => {
    const posts = serve(); mount("/channels");
    const t = await screen.findByRole("table", { name: "Telegram channels" }), first = TG["channels"].channels[0];
    expect(await screen.findByText("Claims received")).toBeTruthy();
    fireEvent.click(within(t).getAllByText(first.channel)[0]!);
    const drawer = await screen.findByRole("dialog"); expect(await within(drawer).findByTestId("tg-no-reliability")).toBeTruthy();
    const claims = await within(drawer).findByRole("table", { name: "Claims from this channel" }), row = within(claims).getAllByRole("row")[1]!;
    fireEvent.click(row); const claim = await within(drawer).findByTestId("tg-claim");
    const ask = within(claim).queryByRole("button", { name: "Compare with history" });
    if (ask) { fireEvent.click(ask); expect(await within(claim).findByTestId("tg-matches")).toBeTruthy(); }
    expect(posts).toHaveLength(0); // read-only
  });
});

describe("Intelligence area: market and signal intelligence render from their hooks", () => {
  it("market: every panel answers with its own state (here the feed routes are absent, so each says it could not be loaded; nothing is invented)", async () => {
    serve(); mount("/market");
    expect(selected()).toBe("Market"); expect(screen.getByText("Market regime")).toBeTruthy(); expect(screen.getByText("Option chain")).toBeTruthy();
    expect((await screen.findAllByText("This could not be loaded")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Not available").length).toBeGreaterThan(0); // channel reliability: never a number
  });
  it("signal intelligence: fixture content is labelled, and an opened history shows its reconstruction and review state", async () => {
    serve(); mount("/quant/signals");
    const t = await screen.findByRole("table", { name: "Signal histories" }); expect(within(t).getAllByText(/FIXTURE · NOT MARKET DATA/).length).toBeGreaterThan(0);
    fireEvent.click(within(t).getAllByRole("row")[1]!);
    const detail = await screen.findByTestId("set-detail"); expect(within(detail).getByText("Reconstructed")).toBeTruthy();
    fireEvent.click(within(detail).getByRole("tab", { name: /^Review/ })); expect(await screen.findByText("Nothing in this history needs a review")).toBeTruthy();
    fireEvent.click(within(detail).getByRole("tab", { name: /^Messages/ })); expect(await screen.findByRole("table", { name: "Reconstructed messages" })).toBeTruthy();
  });
});
