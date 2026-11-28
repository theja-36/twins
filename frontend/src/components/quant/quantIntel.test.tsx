// @vitest-environment jsdom
/**
 * R5 (continued): the quantitative-intelligence screens against REAL service output (e2e/fixtures/r5b.*.json, captured from the real quant service on PostgreSQL; content is SYNTHETIC and labelled
 * FIXTURE). The browser reads through the relay, so the fetch double returns what the relay would: each response parsed by its strict relay schema. These tests are about what a person is TOLD:
 * fixture content is labelled as not market data, what could not be scored says why, blocked things say blocked, and nothing is decided without the person.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QUANT_RELAY_SCHEMAS } from "@/bff/schemas.quant";
import { QUANT_INTEL_RELAY_SCHEMAS as S } from "@/bff/schemas.quantIntel";
import { TelegramIntelligenceScreen } from "./TelegramIntelligenceScreen";
import { DataCentreScreen } from "./DataCentreScreen";
import { OpportunityValidationScreen, StrategyValidationScreen } from "./ValidationScreens";
import { DegradationAlertsScreen, LearningScreen } from "./LearningScreens";
import { OptionsCoverageScreen } from "./OptionsCoverageScreen";
import { AdminPlatformDataScreen } from "@/components/admin/AdminPlatformDataScreen";
import { QUANT_SECTIONS } from "./QuantNav";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
const load = (n: string): Record<string, unknown> => JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures", n), "utf8")) as Record<string, unknown>;
const SIG = load("r5b.signals.sample.json"), LRN = load("r5b.learning.sample.json"), DAT = load("r5b.data.sample.json");
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
type Over = Partial<Record<string, unknown>>;
/** Serves the captured fixtures through the relay schemas. `over` replaces one route's body (a function receives a clone of the real one); POSTs are recorded and answered from `posts`. */
function serve(over: Over = {}, posts: Record<string, unknown> = {}) {
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  const routes: Array<[RegExp, string, () => unknown, { parse(v: unknown): unknown } | null]> = [
    [/^\/quant\/signal-sets$/, "signalSets", () => SIG["signalSets"], S["quant.signalSets"]], [/^\/quant\/signal-sets\/[0-9a-f-]{36}$/, "signalSet", () => SIG["signalSet"], S["quant.signalSet"]],
    [/^\/quant\/signal-sets\/[0-9a-f-]{36}\/reviews$/, "reviews", () => ({ policyVersion: "signal-review-v1", awaiting: 0, resolved: 0, items: [] }), S["quant.signalReviews"]],
    [/^\/quant\/signal-sets\/[0-9a-f-]{36}\/signals$/, "signals", () => ({ signals: SIG["signals"], nextAfter: null }), S["quant.signals"]], [/^\/quant\/runs\/[0-9a-f-]{36}\/outcomes$/, "outcomes", () => ({ outcomes: SIG["outcomes"] }), S["quant.runOutcomes"]],
    [/^\/quant\/runs\/[0-9a-f-]{36}\/sensitivity$/, "sensitivity", () => SIG["sensitivity"], S["quant.runSensitivity"]], [/^\/quant\/runs\/[0-9a-f-]{36}$/, "run", () => SIG["run"], QUANT_RELAY_SCHEMAS["quant.run"]],
    [/^\/quant\/datasets$/, "datasets", () => ({ datasets: DAT["datasets"] }), QUANT_RELAY_SCHEMAS["quant.datasets"]], [/^\/quant\/data-centre$/, "dataCentre", () => DAT["dataCentre"], S["quant.dataCentre"]], [/^\/quant\/options\/coverage$/, "optionCoverage", () => DAT["optionCoverage"], S["quant.optionCoverage"]],
    [/^\/quant\/opportunity-links$/, "opportunityLinks", () => LRN["opportunityLinks"], S["quant.opportunityLinks"]], [/^\/quant\/learning$/, "learning", () => LRN["learning"], S["quant.learning"]], [/^\/quant\/learning\/strategies\/[0-9a-f-]{36}$/, "strategyLearning", () => LRN["strategyLearning"], S["quant.strategyLearning"]],
    [/^\/quant\/strategies$/, "strategies", () => ({ strategies: [(LRN["strategy"] as { strategy: unknown }).strategy] }), QUANT_RELAY_SCHEMAS["quant.strategies"]], [/^\/quant\/strategies\/[0-9a-f-]{36}$/, "strategy", () => LRN["strategy"], QUANT_RELAY_SCHEMAS["quant.strategy"]],
    [/^\/admin\/quant\/platform$/, "platform", () => DAT["platform"], S["admin.quant.platform"]],
  ];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: { method?: string; body?: string }) => {
    const u = new URL(input, "http://x"), path = u.pathname.replace("/api/session", ""), method = init?.method ?? "GET"; calls.push({ method, path: path + u.search, body: init?.body ? JSON.parse(init.body) : null });
    if (method === "POST") { const k = Object.keys(posts).find((x) => path.endsWith(x)); const b = k ? posts[k] : null; if (b && typeof b === "object" && "status" in b && "error" in b) return new Response(JSON.stringify(b), { status: (b as { status: number }).status }); return new Response(JSON.stringify(b ?? {}), { status: 200 }); }
    const r = routes.find(([re]) => re.test(path)); if (!r) return new Response(JSON.stringify({ error: "NOT_FOUND", message: "not found" }), { status: 404 });
    const o = over[r[1]], base = clone(r[2]()), body = typeof o === "function" ? (o as (b: unknown) => unknown)(base) : o !== undefined ? o : base;
    return new Response(JSON.stringify(r[3] ? r[3].parse(body) : body), { status: 200, headers: { "content-type": "application/json" } });
  }));
  return calls;
}
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const fileOf = (name: string, content: string): File => { const f = new File([content], name, { type: "application/json" }); Object.defineProperty(f, "text", { value: async () => content }); return f; };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Telegram intelligence", () => {
  it("lists the user's histories with their content labelled, and says plainly when there is none", async () => {
    serve(); wrap(<TelegramIntelligenceScreen />);
    const table = await screen.findByRole("table", { name: "Signal histories" });
    expect(within(table).getByText(/FIXTURE · NOT MARKET DATA/)).toBeTruthy(); expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(screen.getByRole("navigation", { name: "Quant sections" })).toBeTruthy(); expect(within(screen.getByRole("navigation", { name: "Quant sections" })).getAllByRole("link")).toHaveLength(QUANT_SECTIONS.length);
    expect(screen.getByText(/never used as results/)).toBeTruthy();
    cleanup(); serve({ signalSets: (b: { sets: unknown[] }) => ({ ...b, sets: [], usage: { sets: 0, messages: 0 } }) }); wrap(<TelegramIntelligenceScreen />);
    expect(await screen.findByText(/no signal is invented/)).toBeTruthy();
  });
  it("an opened history shows the reconstruction (originals first), the preserved source text and each replay; a replay shows what could NOT be scored and why", async () => {
    const calls = serve(); wrap(<TelegramIntelligenceScreen />);
    fireEvent.click(await screen.findByRole("button", { name: /^Open Fixture channel/ }));
    const msgs = await screen.findByRole("table", { name: "Reconstructed messages" });
    expect(calls.some((c) => /\/signals\?limit=200&relation=ORIGINAL$/.test(c.path))).toBe(true);
    expect(within(msgs).getAllByText(/BUY SYNTH · entry at/).length).toBeGreaterThan(3); expect(within(msgs).getAllByText(/^BUY SYNTH @/).length).toBeGreaterThan(3); // the reconstruction beside the untouched source text
    expect(within(msgs).getByText(/missing: entry, stop_loss, targets/)).toBeTruthy(); // nothing filled in
    fireEvent.click(screen.getByRole("button", { name: /^Needs review/ })); await waitFor(() => expect(calls.some((c) => /state=NEEDS_REVIEW/.test(c.path))).toBe(true));
    const replays = await screen.findByRole("table", { name: "Replays" }); fireEvent.click(within(replays).getAllByRole("button", { name: /^Open replay/ })[0] as HTMLElement);
    const result = await screen.findByTestId("replay-result");
    expect(await within(result).findByText(/It demonstrates the calculation; it is not the channel's performance/)).toBeTruthy();
    expect(within(result).getByTestId("replay-summary").textContent).toMatch(/Could be scored\d+ of 19/); expect(within(result).getByTestId("replay-summary").textContent).toMatch(/low reconstruction confidence 1/); expect(within(result).getByTestId("replay-summary").textContent).toMatch(/never decides an outcome/);
    const outcomes = await within(result).findByRole("table", { name: "Signal outcomes" }); expect(within(outcomes).getAllByText("no trade").length).toBeGreaterThan(0); expect(outcomes.querySelector('[data-code="UNVERIFIABLE"]')).toBeTruthy();
    expect(result.querySelector('[data-code="INSUFFICIENT_EVIDENCE"]')).toBeTruthy(); expect(within(result).getByTestId("replay-sensitivity").textContent).toMatch(/no single gate/);
    // step 23 (SV-07): the source's plan beside TWINS's own paper management, from the stored real comparison (here no outcome changed)
    const pc = within(result).getByTestId("policy-comparison"); expect(pc.textContent).toMatch(/on the same 18 signal\(s\)/);
    const t = within(pc).getByRole("table", { name: "Policy comparison" }); expect(within(t).getByText("The source's own plan")).toBeTruthy(); expect(within(t).getByText("TWINS's paper management")).toBeTruthy();
    expect(pc.textContent).toMatch(/1 signal\(s\) that either policy could not score are left out of both/); expect(pc.textContent).toMatch(/No outcome changed/); expect(pc.textContent).toMatch(/no policy is declared better/);
  });
  it("step 23: a changed outcome is named; a replay recorded before the comparison existed says it has none", async () => {
    const withMove = (b: { run: { summary: Record<string, unknown> } }) => { const pc = b.run.summary["policyComparison"] as Record<string, unknown>; return { ...b, run: { ...b.run, summary: { ...b.run.summary, policyComparison: { ...pc, transitions: { "TARGET_2_HIT->TARGET_1_HIT": 3, "STOPLOSS_HIT->STOPLOSS_HIT": 7 } } } } }; };
    serve({ run: withMove }); wrap(<TelegramIntelligenceScreen />); fireEvent.click(await screen.findByRole("button", { name: /^Open Fixture channel/ }));
    fireEvent.click(within(await screen.findByRole("table", { name: "Replays" })).getAllByRole("button", { name: /^Open replay/ })[0] as HTMLElement);
    expect((await screen.findByTestId("policy-comparison")).textContent).toMatch(/Outcomes that changed: target 2 hit → target 1 hit 3\./);
    cleanup(); serve({ run: (b: { run: { summary: Record<string, unknown> } }) => { const rest = { ...b.run.summary }; delete rest["policyComparison"]; return { ...b, run: { ...b.run, summary: rest } }; } }); wrap(<TelegramIntelligenceScreen />);
    fireEvent.click(await screen.findByRole("button", { name: /^Open Fixture channel/ })); fireEvent.click(within(await screen.findByRole("table", { name: "Replays" })).getAllByRole("button", { name: /^Open replay/ })[0] as HTMLElement);
    expect((await screen.findByTestId("policy-comparison-none")).textContent).toMatch(/runs made before it existed have none/);
  });
  it("step 38 (OL-06): with an approved management policy the adaptive side is a third row with its rule; with none, it says it was not run", async () => {
    const withAdaptive = (adaptive: unknown, rule: string | null) => (b: { run: { summary: Record<string, unknown> } }) => { const pc = b.run.summary["policyComparison"] as Record<string, unknown>; return { ...b, run: { ...b.run, summary: { ...b.run.summary, policyComparison: { ...pc, adaptive, adaptivePolicyVersion: rule ? 3 : null, rules: { ...(pc["rules"] as object), adaptive: rule } } } } }; };
    const open = async () => { fireEvent.click(await screen.findByRole("button", { name: /^Open Fixture channel/ })); fireEvent.click(within(await screen.findByRole("table", { name: "Replays" })).getAllByRole("button", { name: /^Open replay/ })[0] as HTMLElement); return screen.findByTestId("policy-comparison"); };
    const twins = ((SIG["run"] as { run: { summary: Record<string, unknown> } }).run.summary["policyComparison"] as { twins: Record<string, unknown> }).twins;
    serve({ run: withAdaptive({ ...twins, policy: "TWINS_ADAPTIVE", netPnl: "1234.5000" }, "management-policy-v1 version 3: on a passed review LOCK_R 0.5R, on a failed one EXIT_REMAINING") }); wrap(<TelegramIntelligenceScreen />);
    const pc = await open(), t = within(pc).getByRole("table", { name: "Policy comparison" }); expect(within(t).getByText("TWINS's adaptive management")).toBeTruthy(); expect(within(t).getAllByRole("row")).toHaveLength(4);
    expect(pc.textContent).toMatch(/\(fixed and adaptive\)/); expect(within(pc).getByTestId("policy-comparison-adaptive").textContent).toBe("Adaptive: management-policy-v1 version 3: on a passed review LOCK_R 0.5R, on a failed one EXIT_REMAINING. ");
    cleanup(); serve({ run: withAdaptive(null, null) }); wrap(<TelegramIntelligenceScreen />);
    const pc2 = await open(); expect(within(within(pc2).getByRole("table", { name: "Policy comparison" })).getAllByRole("row")).toHaveLength(3); expect(within(pc2).getByTestId("policy-comparison-adaptive").textContent).toBe("Adaptive: no management policy is approved, so it was not run. ");
  });
  it("import: nothing is sent until the user has stated their right to use the history and chosen a file; the request carries exactly the form and the file", async () => {
    const calls = serve({ signalSets: (b: { sets: unknown[] }) => ({ ...b, sets: [] }) }, { "/quant/signal-sets": { set: (SIG["signalSets"] as { sets: unknown[] }).sets[0], created: true } }); wrap(<TelegramIntelligenceScreen />);
    const submit = await screen.findByRole("button", { name: "Import and reconstruct" }); expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Name for this history"), { target: { value: "My channel" } }); fireEvent.change(screen.getByLabelText("Channel or source it came from"), { target: { value: "My channel" } });
    fireEvent.change(screen.getByLabelText(/Your right to use this history/), { target: { value: "mine" } });
    fireEvent.change(screen.getByLabelText("History file (JSON)"), { target: { files: [fileOf("result.json", JSON.stringify({ messages: [{ id: 1, type: "message", date_unixtime: "1767585000", text: "BUY X @ 1 SL 0.5 TGT 2" }] }))] } });
    await screen.findByTestId("ti-file-ready"); expect((submit as HTMLButtonElement).disabled).toBe(true); // "mine" is not a statement of rights
    fireEvent.change(screen.getByLabelText(/Your right to use this history/), { target: { value: "My own channel; I may analyse its history." } }); expect((submit as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(submit); expect((await screen.findByTestId("ti-done")).textContent).toMatch(/Imported/);
    const sent = calls.find((c) => c.method === "POST")?.body as { set: Record<string, unknown> };
    expect(Object.keys(sent.set).sort()).toEqual(["content", "defaultMarket", "name", "permissionNote", "provenance", "sourceKind", "sourceLabel"]); expect(sent.set).toMatchObject({ sourceKind: "TELEGRAM_EXPORT", provenance: "REAL", defaultMarket: "NSE" });
    cleanup(); serve(); wrap(<TelegramIntelligenceScreen />); fireEvent.change(await screen.findByLabelText("History file (JSON)"), { target: { files: [fileOf("x.json", "{not json")] } }); expect((await screen.findByRole("alert")).textContent).toMatch(/not valid JSON/);
  });
  it("replay: lot size, tick size and charges come only from the data centre; without them the replay cannot be queued", async () => {
    const calls = serve({ dataCentre: (b: { instruments: unknown[]; fees: unknown[] }) => ({ ...b, instruments: [], fees: [] }) }); wrap(<TelegramIntelligenceScreen />);
    fireEvent.click(await screen.findByRole("button", { name: /^Open Fixture channel/ }));
    const form = await screen.findByTestId("replay-form"); fireEvent.change(within(form).getByLabelText("Name for this replay"), { target: { value: "r" } });
    const ds = (DAT["datasets"] as Array<{ id: string }>)[0] as { id: string }; fireEvent.change(within(form).getByLabelText("Dataset"), { target: { value: ds.id } });
    fireEvent.click((await within(form).findAllByRole("checkbox"))[0] as HTMLElement);
    expect((await within(form).findByTestId("rp-missing-terms")).textContent).toMatch(/never assumed/); expect((within(form).getByRole("button", { name: "Queue replay" }) as HTMLButtonElement).disabled).toBe(true); expect(calls.some((c) => c.method === "POST")).toBe(false);
  });
});

describe("Historical data centre", () => {
  it("shows each dataset's provenance, missing bars, instrument-master finding and licence; provider import says it is switched off", async () => {
    serve(); wrap(<DataCentreScreen />);
    const t = await screen.findByRole("table", { name: "Datasets" }); const master = within(t).getAllByTestId("master-status").map((x) => x.textContent);
    expect(master.some((x) => /in master \(lot 25, tick 0\.05\)/.test(x ?? ""))).toBe(true); expect(master.some((x) => /not in master/.test(x ?? ""))).toBe(true);
    expect(within(t).getAllByText(/FIXTURE · NOT MARKET DATA/).length).toBeGreaterThan(0);
    fireEvent.click(await screen.findByRole("button", { name: "Provider" })); // the import doors are tabs (Phase 4.1)
    const p = await screen.findByTestId("provider-import"); expect(p.querySelector('[data-code="DISABLED"]')).toBeTruthy(); expect(within(p).getByText(/no request leaves this platform for market data/)).toBeTruthy(); expect(within(p).getByText(/No historical-candle adapter exists for Dhan/)).toBeTruthy();
    expect(await screen.findByRole("table", { name: "Instrument terms" })).toBeTruthy(); expect(await screen.findByRole("table", { name: "Fee schedules" })).toBeTruthy();
  });
  it("a provider request reports the state it got and never pretends to have imported; a CSV needs its provenance and licence before it can be sent", async () => {
    const calls = serve({}, { "/quant/datasets/provider": { status: "DISABLED", reason: "provider import is not enabled on this deployment", dataset: null }, "/quant/datasets/csv": { status: 422, error: "VALIDATION", message: "x", reasons: ["time_without_offset"] } }); wrap(<DataCentreScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Provider" })); const p = await screen.findByTestId("provider-import");
    for (const [l, v] of [["Dataset key", "kite-test"], ["Version", "v1"], ["Instrument (EXCHANGE:SYMBOL)", "NSE:TEST"], ["The provider's own instrument id", "NSE:TEST"], ["From (YYYY-MM-DD)", "2026-01-05"], ["To (YYYY-MM-DD)", "2026-01-06"]] as const) fireEvent.change(within(p).getByLabelText(l), { target: { value: v } });
    fireEvent.click(within(p).getByRole("button", { name: "Request import" }));
    expect((await within(p).findByTestId("pi-state")).textContent).toMatch(/No request was sent to any provider/); expect(within(p).queryByTestId("pi-done")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "CSV file" })); const csvBtn = screen.getByRole("button", { name: "Check and import" }); expect((csvBtn as HTMLButtonElement).disabled).toBe(true);
    for (const [l, v] of [[/^Dataset key \(lower-case/, "csv-test"], [/^Version \(a version/, "v1"], [/provider\)$/, "broker-export"], [/^Licence note/, "my own export"]] as const) fireEvent.change(screen.getByLabelText(l), { target: { value: v } });
    const f = new File(["timestamp,open,high,low,close\n2026-01-05 09:15,1,2,1,1.5\n"], "bars.csv", { type: "text/csv" }); Object.defineProperty(f, "text", { value: async () => "timestamp,open,high,low,close\n2026-01-05 09:15,1,2,1,1.5\n" });
    fireEvent.change(screen.getByLabelText("CSV file"), { target: { files: [f] } }); await screen.findByTestId("dc-csv-ready"); fireEvent.click(csvBtn);
    expect((await screen.findAllByRole("alert")).some((a) => /no UTC offset/.test(a.textContent ?? ""))).toBe(true); // the refusal is explained in words
    const sent = calls.find((c) => c.path === "/quant/datasets/csv")?.body as { file: Record<string, unknown> }; expect(sent.file).toMatchObject({ datasetKey: "csv-test", provenance: "REAL", intervalSeconds: 300, timezone: "IST" }); expect("userId" in sent.file).toBe(false);
  });
});

describe("Strategy validation and opportunity validation", () => {
  it("states the gates in force, what a pass does not mean, the verdict criterion by criterion and its sensitivity", async () => {
    serve(); wrap(<StrategyValidationScreen />);
    expect((await screen.findByTestId("policy-version")).textContent).toMatch(/quant-validation-v1.*the default gates/); expect(screen.getByText(/It can still lose money/)).toBeTruthy(); expect(screen.getByText(/not guarantees of profit/)).toBeTruthy();
    expect(within(await screen.findByRole("table", { name: "Validation gates" })).getByText("least out-of-sample trades")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /^Open Breakout/ }));
    const d = await screen.findByTestId("validation-detail"); expect(await within(d).findByRole("table", { name: "Validation criteria" })).toBeTruthy(); expect((await within(d).findByTestId("sensitivity-summary")).textContent).toMatch(/diagnostic/);
    expect(within(await within(d).findByRole("table", { name: "Strategy versions" })).getAllByRole("row").length).toBeGreaterThan(2);
  });
  it("rollback asks for a version and a reason, says what it does to the strategy's standing, and reports the state it landed in", async () => {
    const calls = serve({}, { "/rollback": { newVersion: 9, state: "VALIDATED", carriedReportId: (LRN["strategy"] as { reports: Array<{ id: string }> }).reports[0]?.id } }); wrap(<StrategyValidationScreen />);
    fireEvent.click(await screen.findByRole("button", { name: /^Open Breakout/ })); const d = await screen.findByTestId("validation-detail");
    const btn = await within(d).findByRole("button", { name: "Roll back" }); expect((btn as HTMLButtonElement).disabled).toBe(true); expect(within(d).getByText(/never approved\. Approval for paper is always your separate decision/)).toBeTruthy();
    fireEvent.change(within(d).getByLabelText("Roll back to the definition of"), { target: { value: "1" } }); fireEvent.change(within(d).getByLabelText(/^Reason/), { target: { value: "restore the validated definition" } }); fireEvent.click(btn);
    expect((await within(d).findByTestId("rollback-done")).textContent).toMatch(/Version 9 now restores that definition\. The strategy is validated: its passing validation applies to the identical definition\. Approval for paper is a separate decision/);
    expect(calls.find((c) => c.method === "POST")).toMatchObject({ path: expect.stringMatching(/\/rollback$/), body: { toVersion: 1, reason: "restore the validated definition" } });
  });
  it("opportunity validation: the gate's mode in words, each finding with its strategy version and report, and what eligible does not grant", async () => {
    serve(); wrap(<OpportunityValidationScreen />);
    expect((await screen.findByTestId("gate-mode")).textContent).toMatch(/ENFORCE.*can qualify for your approval only when a validated or approved strategy version/); expect(screen.getByText(/your approval all still apply, and each can still refuse it/)).toBeTruthy();
    const t = await screen.findByRole("table", { name: "Opportunity validation" }); expect(t.querySelector('[data-code="ELIGIBLE"]')).toBeTruthy(); expect(t.querySelectorAll("[data-code]").length).toBeGreaterThan(5); expect(t.querySelector('[title^="Research-only:"]')).toBeTruthy(); // the meaning is the status code's tooltip, not a repeated column
    cleanup(); serve({ opportunityLinks: (b: { links: unknown[]; gate: Record<string, unknown> }) => ({ ...b, links: [], gate: { ...b.gate, mode: "OFF" } }) }); wrap(<OpportunityValidationScreen />);
    expect((await screen.findByTestId("gate-mode")).textContent).toMatch(/switched off on this deployment/); expect(await screen.findByText(/No opportunity has been examined/)).toBeTruthy();
  });
});

describe("Learning, performance and degradation alerts", () => {
  it("judges a sample, not single trades: the assessment, the tests that fired with their numbers, the baseline, and causes only where a fact supports one", async () => {
    serve(); wrap(<LearningScreen />);
    expect(await screen.findByText(/Individual wins and losses change nothing\. A conclusion needs at least 20 attributed paper trades/)).toBeTruthy();
    const t = await screen.findByRole("table", { name: "Strategy learning" }); expect(t.querySelector('[data-code="ALERT"]')).toBeTruthy();
    fireEvent.click(within(t).getByRole("button", { name: /^Open Breakout/ })); const d = await screen.findByTestId("learning-detail");
    expect(within(await within(d).findByRole("table", { name: "Degradation tests that fired" })).getByText("The average result per unit of risk is below zero")).toBeTruthy(); expect((await within(d).findByTestId("baseline")).textContent).toMatch(/Validated out of sample/);
    expect(within(await within(d).findByRole("table", { name: "Performance by regime" })).getByText(/not available \(the validation dataset does not cover these dates\)/)).toBeTruthy(); // never guessed
    expect(within(await within(d).findByRole("table", { name: "Trade analysis" })).getAllByText(/exited beyond the stop/).length).toBeGreaterThan(5); // a cause WITH its recorded fact: these fixture trades closed below their stop
    expect(within(await within(d).findByRole("table", { name: "Version comparison" })).getAllByText("no attributed trade").length).toBeGreaterThan(0);
  });
  it("steps 21 and 29 (OL-07): splits the paper result into the plan, the entry fills, the exit fills and the costs, from the real report; without such trades it shows nothing", async () => {
    serve(); wrap(<LearningScreen />);
    fireEvent.click(await screen.findByRole("button", { name: /^Open Breakout/ })); const fx = await screen.findByTestId("outcome-effects");
    // the captured service figures, as computed: -1.263969 = -0.589375 - 0.025 - 0.590048 - 0.059547 (the step 21 plan figure -1.18 was the plan AND the exit fills together)
    expect(fx.textContent).toMatch(/over 20 trade\(s\), in units of the planned risk: net -1\.26 R = the plan -0\.59 R \+ the entry fills -0\.03 R \+ the exit fills -0\.59 R − costs 0\.06 R/);
    expect(screen.getByTestId("outcome-exit-effect").textContent).toMatch(/^measured on every trade, against the stop or target each exit was meant for/);
    expect(fx.textContent).not.toMatch(/Selection/); // no validated plan figure to compare against: nothing is claimed
    cleanup(); serve({ strategyLearning: (b: { report: { effects: Record<string, unknown> } }) => ({ ...b, report: { ...b.report, effects: { ...b.report.effects, exitMeasured: 12 } } }) }); wrap(<LearningScreen />);
    fireEvent.click(await screen.findByRole("button", { name: /^Open Breakout/ })); expect((await screen.findByTestId("outcome-exit-effect")).textContent).toMatch(/^measured on 12 of 20 trades .* for the others the exit stays inside the plan's figure/);
    cleanup(); serve({ strategyLearning: (b: { report: { effects: Record<string, unknown> } }) => ({ ...b, report: { ...b.report, effects: { ...b.report.effects, meanPlanR: -1.179422, meanExitR: null, exitMeasured: 0 } } }) }); wrap(<LearningScreen />);
    fireEvent.click(await screen.findByRole("button", { name: /^Open Breakout/ })); const old = await screen.findByTestId("outcome-effects"); // trades from before the exit levels were recorded: the step 21 sentence, and why
    expect(old.textContent).toMatch(/the plan -1\.18 R \+ the entry fills -0\.03 R − costs 0\.06 R/); expect(old.textContent).not.toMatch(/the exit fills/);
    expect(screen.getByTestId("outcome-exit-effect").textContent).toMatch(/^not measurable: these exits were raised before the level each exit was meant for was recorded/);
    cleanup(); serve({ strategyLearning: (b: { report: Record<string, unknown> }) => ({ ...b, report: { ...b.report, effects: { trades: 0, meanNetR: null, meanPlanR: null, meanEntryR: null, meanExitR: null, exitMeasured: 0, meanCostsR: null, selectionVsValidatedR: null } } }) }); wrap(<LearningScreen />);
    fireEvent.click(await screen.findByRole("button", { name: /^Open Breakout/ })); await screen.findByTestId("learning-detail"); expect(screen.queryByTestId("outcome-effects")).toBeNull();
  });
  it("a loss with no recorded fact behind it is shown as uncertain, never explained away", async () => {
    serve({ strategyLearning: (b: { report: { trades: Array<Record<string, unknown>> } }) => ({ ...b, report: { ...b.report, trades: b.report.trades.map((t) => (t["result"] === "LOSS" ? { ...t, causes: ["UNCERTAIN"], exitQuality: { status: "AT_STOP", gapOfRisk: 0 } } : t)) } }) }); wrap(<LearningScreen />);
    fireEvent.click(await screen.findByRole("button", { name: /^Open Breakout/ }));
    expect(within(await screen.findByRole("table", { name: "Trade analysis" })).getAllByText("uncertain: no recorded fact explains it").length).toBeGreaterThan(5);
  });
  it("below the minimum sample it says so and concludes nothing; with no attributed outcome it says what is needed", async () => {
    serve({ strategyLearning: (b: { report: Record<string, unknown> }) => ({ ...b, report: { ...b.report, status: "INSUFFICIENT_DATA", signals: [], proposals: [], severity: "INFO", notes: ["7 verifiable outcome(s): at least 20 are needed before any conclusion is drawn. Individual wins and losses change nothing."] } }) }); wrap(<LearningScreen />);
    fireEvent.click(await screen.findByRole("button", { name: /^Open Breakout/ })); expect((await screen.findByTestId("learning-insufficient")).textContent).toMatch(/at least 20 are needed/); expect(screen.queryByRole("table", { name: "Degradation tests that fired" })).toBeNull();
    cleanup(); serve({ learning: (b: Record<string, unknown>) => ({ ...b, strategies: [], findings: [] }) }); wrap(<LearningScreen />); expect(await screen.findByText(/Nothing is estimated in the meantime/)).toBeTruthy();
  });
  it("a proposal waits for the person: no decision without a reason; accepting a suspension says exactly what changed; a decided proposal shows who decided and why", async () => {
    const pending = (b: { findings: Array<Record<string, unknown>> }) => ({ ...b, findings: b.findings.map((f) => ({ ...f, review: null })) }), fid = ((LRN["learning"] as { findings: Array<{ id: string; kind: string }> }).findings.find((f) => f.kind === "SUSPENSION_PROPOSAL") as { id: string }).id;
    let decided = false; // the list is read again after the decision, and then carries the recorded review (as the real backend's does)
    const calls = serve({ learning: (b: { findings: Array<Record<string, unknown>> }) => (decided ? b : pending(b)) }, { "/review": { finding: (LRN["learning"] as { findings: unknown[] }).findings.find((f) => (f as { id: string }).id === fid), applied: { to: "SUSPENDED" }, notApplied: null } }); wrap(<DegradationAlertsScreen />);
    const p = await screen.findByTestId("proposal"); expect(p.getAttribute("data-kind")).toBe("SUSPENSION_PROPOSAL"); expect(screen.getByRole("heading", { name: /Proposals waiting for your decision \(1\)/ })).toBeTruthy();
    const accept = within(p).getByRole("button", { name: "Accept: suspend the strategy" }), dismiss = within(p).getByRole("button", { name: "Dismiss" }); expect([(accept as HTMLButtonElement).disabled, (dismiss as HTMLButtonElement).disabled]).toEqual([true, true]);
    fireEvent.change(within(p).getByLabelText(/^Your reason/), { target: { value: "seventeen losses in twenty" } }); decided = true; fireEvent.click(accept);
    expect((await within(p).findByTestId("review-recorded")).textContent).toMatch(/ACCEPTED/); // the refreshed list now shows the recorded decision...
    expect(within(p).getByTestId("review-done").textContent).toMatch(/The strategy is now suspended: it can no longer make an opportunity eligible/); // ...and what the decision did is STILL on the page beside it
    expect(within(p).queryByRole("button", { name: "Accept: suspend the strategy" })).toBeNull(); expect(screen.getByRole("heading", { name: /Proposals waiting for your decision \(0\)/ })).toBeTruthy();
    expect(calls.find((c) => c.method === "POST")).toMatchObject({ path: `/quant/learning/findings/${fid}/review`, body: { decision: "ACCEPTED", reason: "seventeen losses in twenty" } });
    cleanup(); serve(); wrap(<DegradationAlertsScreen />); expect((await screen.findByTestId("review-recorded")).textContent).toMatch(/seventeen losses in twenty: suspend and investigate/); expect(screen.getByRole("heading", { name: /Proposals waiting for your decision \(0\)/ })).toBeTruthy();
    expect(await screen.findByRole("table", { name: "Degradation findings" })).toBeTruthy();
    cleanup(); serve({ learning: (b: Record<string, unknown>) => ({ ...b, findings: [] }) }); wrap(<DegradationAlertsScreen />); expect(await screen.findByText(/One appears only when a strategy with at least twenty attributed paper trades fails a degradation test/)).toBeTruthy();
  });
});

describe("Options data coverage and platform data", () => {
  it("says real-data validation is BLOCKED and why, shows coverage in counts, and never implies an options result", async () => {
    serve(); wrap(<OptionsCoverageScreen />);
    const b = await screen.findByTestId("options-blocked"); expect(b.textContent).toMatch(/BLOCKED.*no licensed historical options dataset has been supplied.*No options result is shown or implied/); expect(b.querySelector('[data-code="BLOCKED"]')).toBeTruthy();
    const s = screen.getByTestId("options-summary").textContent ?? ""; expect(s).toMatch(/Historical observations3 rows on 1 contract/); expect(s).toMatch(/1 row\(s\) reported by the provider · 1 row\(s\) derived by a named model · 1 row\(s\) with none/); expect(s).toMatch(/an options backtest has no price series to run on/);
    expect(within(await screen.findByRole("table", { name: "Option datasets" })).getByText(/FIXTURE · NOT MARKET DATA/)).toBeTruthy(); expect(screen.getByText(/a current chain and is refused/)).toBeTruthy();
    cleanup(); serve({ optionCoverage: (x: Record<string, unknown>) => ({ ...x, contracts: 0, underlyings: [], datasets: [], snapshots: { rows: 0, instruments: 0, first: null, last: null, withQuote: 0, withOpenInterest: 0, withImpliedVolatility: 0, greeksProviderReported: 0, greeksModelDerived: 0 } }) }); wrap(<OptionsCoverageScreen />);
    expect(await screen.findByTestId("no-contracts")).toBeTruthy(); expect(screen.getByTestId("no-option-datasets").textContent).toMatch(/a present-day option chain says nothing about the past and is refused/);
  });
  it("administrators: the licence warning, the platform tables, and an upload that names its kind", async () => {
    const calls = serve({}, { "/admin/quant/platform": { kind: "INSTRUMENTS", status: "CREATED", id: null, count: 2 } }); wrap(<AdminPlatformDataScreen />);
    expect(await screen.findByText(/Add only data this platform is licensed to share/)).toBeTruthy(); expect(within(await screen.findByRole("table", { name: "Platform datasets" })).getAllByRole("row").length).toBeGreaterThan(1); fireEvent.click(screen.getByRole("button", { name: /^Instrument terms/ })); expect(await screen.findByRole("table", { name: "Platform instrument terms" })).toBeTruthy(); // one catalogue, a tab per kind (Phase 4.1)
    const add = screen.getByRole("button", { name: "Add as platform data" }); expect((add as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("What the file holds"), { target: { value: "INSTRUMENTS" } }); fireEvent.change(screen.getByLabelText("File (JSON)"), { target: { files: [fileOf("terms.json", JSON.stringify({ format: "twins-quant-instruments-v1", instruments: [] }))] } });
    await screen.findByTestId("pd-ready"); fireEvent.click(add); expect((await screen.findByTestId("pd-done")).textContent).toMatch(/Added: 2 row/);
    expect(calls.find((c) => c.method === "POST")).toMatchObject({ path: "/admin/quant/platform", body: { kind: "INSTRUMENTS", payload: { format: "twins-quant-instruments-v1" } } });
  });
});

describe("Telegram intelligence: the review queue (WS-6)", () => {
  const ITEM = { seq: 21, sourceRef: "fu-1", messageAt: "2026-01-05T04:10:30.000Z", relation: "EXIT", kind: "FOLLOW_UP", rawText: "Exit now", candidates: ["s0", "s1"], ambiguous: [], review: null };
  const queue = (items: unknown[]) => ({ policyVersion: "signal-review-v1", awaiting: items.filter((i) => (i as { review: unknown }).review === null).length, resolved: items.filter((i) => (i as { review: unknown }).review !== null).length, items });
  const REVIEW = { id: "00000000-0000-4000-8000-0000000000aa", setId: "00000000-0000-4000-8000-0000000000ab", sourceRef: "fu-1", resolution: "LINK_TO_SIGNAL", linkToRef: "s1", reason: "The exit refers to the second signal.", policyVersion: "signal-review-v1", createdAt: "2026-01-06T05:00:00.000Z" };
  const open = async (over: Over, posts: Record<string, unknown> = {}) => { const calls = serve(over, posts); wrap(<TelegramIntelligenceScreen />); fireEvent.click(await screen.findByRole("button", { name: /^Open Fixture channel/ })); return { calls, box: await screen.findByTestId("review-queue") }; };

  it("says so when nothing needs a review", async () => {
    const { box } = await open({});
    expect(await within(box).findByText("Nothing in this history needs a review.")).toBeTruthy(); expect(within(box).getByRole("heading", { name: /Messages waiting for your review \(0\)/ })).toBeTruthy();
  });
  it("shows the preserved text and the signals it could belong to; nothing is sent without a reason; a link sends exactly the reference, the target and the reason", async () => {
    const { calls, box } = await open({ reviews: queue([ITEM]) }, { "/reviews": { review: REVIEW } });
    const li = await within(box).findByTestId("review-fu-1");
    expect(within(li).getByText("Exit now")).toBeTruthy(); expect(within(box).getByRole("heading", { name: /\(1\)/ })).toBeTruthy();
    expect(within(box).getByText(/Linking a message is your reading of it/)).toBeTruthy(); // stated, not folded away
    const link = within(li).getByRole("button", { name: "Link to this signal" }) as HTMLButtonElement, not = within(li).getByRole("button", { name: "Not a signal" }) as HTMLButtonElement;
    expect([link.disabled, not.disabled]).toEqual([true, true]);
    fireEvent.change(within(li).getByLabelText(/Your reason/), { target: { value: "too short" } }); expect(link.disabled).toBe(true);
    fireEvent.change(within(li).getByLabelText("Belongs to signal"), { target: { value: "s1" } });
    fireEvent.change(within(li).getByLabelText(/Your reason/), { target: { value: "  The exit refers to the second signal.  " } }); expect(link.disabled).toBe(false);
    fireEvent.click(link);
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(1));
    const sent = calls.find((c) => c.method === "POST")!;
    expect(sent.path).toMatch(/^\/quant\/signal-sets\/[0-9a-f-]{36}\/reviews$/); expect(sent.body).toEqual({ sourceRef: "fu-1", resolution: "LINK_TO_SIGNAL", linkToRef: "s1", reason: "The exit refers to the second signal." });
    expect(JSON.stringify(sent.body)).not.toContain("Exit now"); // the message itself is never sent back
  });
  it("an ambiguous original can only be marked not a signal; a refusal from the server is shown and nothing is claimed", async () => {
    const { calls, box } = await open({ reviews: queue([{ ...ITEM, sourceRef: "vague", kind: "ORIGINAL", relation: "ORIGINAL", rawText: "BUY SYNTH", candidates: [], ambiguous: ["levels"] }]) }, { "/reviews": { status: 409, error: "CONFLICT", message: "not possible in the current state", reasons: ["not_awaiting_review"] } });
    const li = await within(box).findByTestId("review-vague");
    expect(within(li).queryByRole("button", { name: "Link to this signal" })).toBeNull(); expect(within(li).getByText(/unclear: levels/)).toBeTruthy();
    fireEvent.change(within(li).getByLabelText(/Your reason/), { target: { value: "This is a remark, not a trade instruction." } });
    fireEvent.click(within(li).getByRole("button", { name: "Not a signal" }));
    await waitFor(() => expect(within(li).getByRole("alert")).toBeTruthy());
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ sourceRef: "vague", resolution: "NOT_A_SIGNAL", linkToRef: null, reason: "This is a remark, not a trade instruction." });
    expect(within(li).queryByTestId("review-state-vague")).toBeNull();
  });
  it("a reviewed message shows what was decided and why, and can be reviewed again (the earlier review is superseded, not erased)", async () => {
    const { box } = await open({ reviews: queue([{ ...ITEM, review: REVIEW }]) });
    const li = await within(box).findByTestId("review-fu-1");
    expect(within(li).getByTestId("review-state-fu-1").textContent).toMatch(/You linked this to signal\s*s1\..*The exit refers to the second signal\./);
    expect(within(li).queryByRole("button", { name: "Not a signal" })).toBeNull(); expect(within(box).getByText(/1 reviewed\. A replay uses only the reviews recorded before it was queued\./)).toBeTruthy();
    fireEvent.click(within(li).getByRole("button", { name: "Change review of message fu-1" }));
    expect(within(li).getByRole("button", { name: "Not a signal" })).toBeTruthy();
  });
});
