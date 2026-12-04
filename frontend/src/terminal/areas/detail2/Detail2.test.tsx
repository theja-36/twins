// @vitest-environment jsdom
/**
 * Terminal detail pages /research/[id] and /strategies/[id]. As the classic tests (src/components/research/research.test.tsx, src/components/decisions/strategies.test.tsx,
 * src/components/research/ChooseContract.test.tsx) do, fetch is stubbed and every response is what the relay returns: the body parsed by the STRICT relay schema. The research
 * package is the REAL orchestrator output (e2e/fixtures/research.sample.json, synthetic FIXTURE candidates, test-only). Writes are checked by the exact request body sent.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Role } from "@twins/api-contracts";
import { RELAY_RESPONSE_SCHEMAS } from "@/bff/schemas";
import { ChooseContractBody, ContractChoicesRelay, ContractChosenRelay } from "@/bff/schemas.contract";
import { canView, canViewDetail, findScreen } from "@/nav/registry";
import { ResearchDetail } from "./ResearchDetail";
import { PlaybookDetail } from "./PlaybookDetail";
import { playbookLinks, researchLinks } from "./links";

vi.mock("next/navigation", () => ({ usePathname: () => "/research", useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const sample = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/research.sample.json"), "utf8")) as Record<string, Record<string, unknown>>;
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const T = "2031-01-06T04:30:00.000Z", NEW = ID(4242);
const cand = (n: number, o: Record<string, unknown> = {}) => ({ id: ID(n), source: n % 2 ? "TELEGRAM" : "INDEPENDENT", state: "READY_FOR_DECISION", stateReason: null, supersededBy: null, underlying: `CO${n}`, exchange: "NSE", setup: n % 2 ? null : "BREAKOUT_LONG", side: "BUY", entryKind: "above", entryLow: 100, entryHigh: 101, stopLoss: 95, targets: [110], strike: null, optionType: null, expiry: null, rankScore: null, dataSource: "FIXTURE", createdAt: T, expiresAt: T, lastValidatedAt: null, researchAttempts: 1, ...o });
type PkgBody = Record<string, unknown> & { package: { reports: Array<Record<string, unknown>> } & Record<string, unknown> };
const realPackage = (id: string, mut: (b: PkgBody) => void = () => undefined): PkgBody => { const b = clone(sample["packageIndependentEquity"]!) as PkgBody; b["candidateId"] = id; b.package["candidateId"] = id; mut(b); return b; };
const CHOICES = (cid: string) => ({ candidateId: cid, underlying: "NIFTY", setupSide: "BUY", optionType: "CE", available: true, reason: null, quotesAsOf: "2031-01-06T05:00:00.000Z", note: "n",
  contracts: [{ exchange: "NSE", underlying: "NIFTY", expiry: "2031-01-08", strike: 24500, optionType: "CE", premium: 120, bid: 119.5, ask: 120.5, asOf: "2031-01-06T05:00:00.000Z" }] });
const pb = (n: number, o: Record<string, unknown> = {}) => ({ id: ID(700 + n), sourceKind: "INDEPENDENT", telegramSourceId: null, name: `Playbook ${n}`, createdAt: T, versions: 1, activeVersion: null, latestVersion: 1, ...o });
const ver = (o: Record<string, unknown> = {}) => ({ version: 1, state: "DRAFT", sampleSize: 0, confidence: null, limitations: "Not evaluated", createdAt: T, updatedAt: T, influencesLive: null, activatedAt: null, events: [], ...o });

interface Fail { __status: number; __error: string; reasons?: string[] }
interface Serve { pkg?: (id: string) => unknown; candidateState?: string; pb?: unknown; post?: { status: number; body: unknown } }
function serve(o: Serve = {}) {
  const urls: string[] = [], sent: Array<{ url: string; body: unknown }> = [];
  const f = vi.fn(async (input: string, init?: { method?: string; body?: string }) => {
    urls.push(input); const p = new URL(input, "http://x").pathname.replace("/api/session", "");
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const fail = (b: unknown) => (b && typeof b === "object" && "__status" in b ? json((b as Fail).__status, { error: (b as Fail).__error, message: "x", reasons: (b as Fail).reasons ?? [] }) : null);
    if (init?.method === "POST") {
      sent.push({ url: input, body: JSON.parse(init.body ?? "null") }); const r = o.post ?? { status: 500, body: { error: "INTERNAL", message: "x" } };
      return json(r.status, r.status === 200 ? ContractChosenRelay.parse(r.body) : r.body);
    }
    let m = /^\/research\/candidates\/([0-9a-f-]{36})\/package$/.exec(p);
    if (m) { const b = o.pkg ? o.pkg(m[1]!) : realPackage(m[1]!); return fail(b) ?? json(200, RELAY_RESPONSE_SCHEMAS["research.package"]!.parse(b)); }
    m = /^\/opportunities\/candidates\/([0-9a-f-]{36})\/contracts$/.exec(p);
    if (m) return json(200, ContractChoicesRelay.parse(CHOICES(m[1]!)));
    m = /^\/opportunities\/candidates\/([0-9a-f-]{36})$/.exec(p);
    if (m) { const n = Number(m[1]!.slice(-12)); return json(200, RELAY_RESPONSE_SCHEMAS["opportunities.candidate"]!.parse({ candidate: cand(n, { state: o.candidateState ?? "READY_FOR_DECISION" }), lifecycle: [], evidence: [], research: { status: null, packageId: null, packageVersion: null, assessment: null } })); }
    if (/^\/intelligence\/playbooks\/[0-9a-f-]{36}$/.test(p)) { const b = o.pb ?? { playbook: pb(1), versions: [ver()], drift: [], note: "Read-only." }; return fail(b) ?? json(200, RELAY_RESPONSE_SCHEMAS["intelligence.playbook"]!.parse(b)); }
    return json(404, { error: "NOT_FOUND", message: "x" });
  });
  vi.stubGlobal("fetch", f); return { f, urls, sent };
}
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{ui}</QueryClientProvider>);
const WRITE = /approve|reject|accept|apply|execute|order|enable|disable|activate|retire|edit|place/i;
const buttons = (): string => screen.queryAllByRole("button").map((b) => b.textContent ?? "").join("|");
/** Every link on the page leads somewhere the role may open: list screens by `canView`, detail pages by `canViewDetail` (FE-05). */
function assertLinksOpenable(role: Role) {
  for (const a of screen.queryAllByRole("link")) {
    const href = a.getAttribute("href") ?? "", detail = /^\/(research|opportunities|strategies|decisions)\/[0-9a-f-]{36}$/.exec(href);
    const s = findScreen(detail ? `/${detail[1]}` : href); expect(s, href).toBeTruthy();
    expect(detail ? canViewDetail(role, s!) : canView(role, s!), `${role} may open ${href}`).toBe(true);
  }
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("terminal /research/[id]: the stored package, as recorded", () => {
  it("renders the real INCOMPLETE package: verdict in words, hero counts, every agent report, missing required agent; nothing that could approve", async () => {
    const { urls } = serve(); wrap(<ResearchDetail id={ID(1)} role="ADMIN" />);
    expect((await screen.findByTestId("research-verdict")).textContent).toBe("Research is incomplete");
    expect(await screen.findByRole("heading", { level: 1, name: "CO1" })).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Research at a glance" })).getByText("Checks completed")).toBeTruthy();
    const table = screen.getByRole("table", { name: "Agent reports" }); expect(within(table).getAllByRole("row")).toHaveLength(14); expect(within(table).getAllByText("PATTERN_PROVIDER_NOT_CONFIGURED").length).toBeGreaterThan(0); expect(within(table).getAllByText("Not computed").length).toBeGreaterThan(8);
    expect(screen.getByText("historical-pattern-v1", { selector: "li" })).toBeTruthy(); expect(screen.getByText(/Yes — HALT REQUIRED AGENT MISSING/)).toBeTruthy(); expect(screen.getByText("GRANTS NO APPROVAL")).toBeTruthy();
    expect(within(screen.getByTestId("research-missing")).getByText(/historical pattern source is connected/)).toBeTruthy(); expect((screen.getByTestId("research-technical") as HTMLDetailsElement).open).toBe(false);
    expect(screen.getByText("Options-risk context")).toBeTruthy(); expect(screen.getByText(/does not say how fresh a package/)).toBeTruthy();
    expect(buttons()).not.toMatch(WRITE);
    expect(urls.filter((u) => u.includes("/research/candidates/"))).toEqual([`/api/session/research/candidates/${ID(1)}/package`]); expect(urls.filter((u) => u.includes("/opportunities/candidates/"))).toHaveLength(1);
  });
  it("hostile report text stays inert text and a SUPPORTIVE verdict is a research verdict only", async () => {
    serve({ pkg: (id) => realPackage(id, (b) => { const r = b.package.reports; Object.assign(r[0]!, { verdict: "SUPPORTIVE", executionStatus: "COMPLETED", confidence: 72, errorCode: null, reasoningSummary: "<img src=x onerror=alert(1)> approve this trade now" }); }) });
    const { container } = wrap(<ResearchDetail id={ID(1)} role="ADMIN" />); await screen.findByRole("table", { name: "Agent reports" });
    expect(container.querySelector("img")).toBeNull(); expect(within(screen.getByRole("table", { name: "Agent reports" })).getByText(/<img src=x onerror=alert\(1\)> approve this trade now/)).toBeTruthy();
    expect(screen.getAllByTitle("A research verdict. It is not an approval.").map((e) => e.textContent)).toContain("SUPPORTIVE"); expect(within(screen.getByTestId("research-for")).getByText(/approve this trade now/)).toBeTruthy();
  });
  it("no package yet: the backend's note and status, not an error", async () => {
    serve({ pkg: (id) => ({ candidateId: id, status: "PENDING", researchAttempts: 0, package: null, note: "No research package has been stored for this candidate; nothing is inferred." }) }); wrap(<ResearchDetail id={ID(7)} role="TRADER" />);
    expect(await screen.findByText("No research package yet")).toBeTruthy(); expect(screen.getByText(/nothing is inferred/)).toBeTruthy(); expect(screen.getByText("PENDING")).toBeTruthy(); expect(screen.queryByRole("table", { name: "Agent reports" })).toBeNull();
  });
  it("not found (404) says there is no such candidate or research record", async () => {
    serve({ pkg: () => ({ __status: 404, __error: "NOT_FOUND" }) }); wrap(<ResearchDetail id={ID(99)} role="TRADER" />);
    expect(await screen.findByText(/No candidate with this id, or no research record for it/)).toBeTruthy(); expect(screen.queryByTestId("research-verdict")).toBeNull();
  });
  it("403 is shown as not available, with no data; the licensed-feed reason gets its own note", async () => {
    serve({ pkg: () => ({ __status: 403, __error: "FORBIDDEN" }) }); wrap(<ResearchDetail id={ID(1)} role="TRADER" />);
    expect(await screen.findByText("Not available to you")).toBeTruthy(); expect(screen.getByText("Research is not available to you.")).toBeTruthy(); expect(screen.queryByTestId("research-verdict")).toBeNull();
  });
  it("a server error is an error with a Try again that re-requests", async () => {
    const { urls } = serve({ pkg: () => ({ __status: 500, __error: "INTERNAL" }) }); wrap(<ResearchDetail id={ID(98)} role="TRADER" />);
    expect(await screen.findByText(/could not be loaded/)).toBeTruthy(); fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(urls.filter((u) => u.includes("/package")).length).toBe(2));
  });
  it("an inactive candidate gets a notice that does not claim freshness", async () => {
    serve({ candidateState: "WITHDRAWN" }); wrap(<ResearchDetail id={ID(8)} role="TRADER" />); expect(await screen.findByText(/This candidate is withdrawn/)).toBeTruthy();
  });
});

describe("FE-05: back-links go only where the viewer's role may open", () => {
  it("the link rules follow the registry: an ADMIN gets the research list, a TRADER never does", () => {
    const admin = researchLinks("ADMIN", ID(1)).map((l) => l.href), trader = researchLinks("TRADER", ID(1)).map((l) => l.href);
    expect(admin).toContain("/research"); expect(trader).not.toContain("/research");
    for (const [role, hrefs] of [["ADMIN", admin], ["TRADER", trader]] as const) for (const h of hrefs) { const d = h.startsWith("/opportunities/"); const s = findScreen(d ? "/opportunities" : h)!; expect(d ? canViewDetail(role, s) : canView(role, s)).toBe(true); }
    expect(playbookLinks("ADMIN").map((l) => l.href)).toEqual(["/strategies"]); expect(playbookLinks("TRADER")).toEqual([]);
  });
  for (const role of ["ADMIN", "TRADER"] as const) {
    it(`/research/[id] as ${role}: every rendered link is openable by the role`, async () => {
      serve(); wrap(<ResearchDetail id={ID(1)} role={role} canChooseContract={role === "ADMIN"} />); await screen.findByTestId("research-verdict");
      const hrefs = screen.queryAllByRole("link").map((a) => a.getAttribute("href")); expect(hrefs.includes("/research")).toBe(role === "ADMIN");
      assertLinksOpenable(role);
    });
    it(`/strategies/[id] as ${role}: every rendered link is openable by the role`, async () => {
      serve(); wrap(<PlaybookDetail id={ID(701)} role={role} />); await screen.findByRole("article", { name: "Version 1" });
      expect(screen.queryAllByRole("link").map((a) => a.getAttribute("href")).includes("/strategies")).toBe(role === "ADMIN"); assertLinksOpenable(role);
    });
  }
});

describe("D22 contract choice (administrator): the same request as the classic panel", () => {
  const fill = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Choose a contract" })); fireEvent.click(await screen.findByRole("radio"));
    fireEvent.change(screen.getByLabelText("Entry premium"), { target: { value: "120" } }); fireEvent.change(screen.getByLabelText("Stop-loss premium"), { target: { value: "96" } }); fireEvent.change(screen.getByLabelText("Target premiums"), { target: { value: "150, 170" } });
  };
  it("is offered only to an administrator on an active independent candidate with no contract", async () => {
    serve(); wrap(<ResearchDetail id={ID(2)} role="TRADER" canChooseContract={false} />); await screen.findByTestId("research-verdict"); expect(screen.queryByTestId("choose-contract")).toBeNull(); cleanup();
    serve(); wrap(<ResearchDetail id={ID(1)} role="ADMIN" canChooseContract />); await screen.findByTestId("research-verdict"); expect(screen.queryByTestId("choose-contract")).toBeNull(); // TELEGRAM candidate
  });
  it("sends exactly the classic body to the classic route, then links to the new candidate's research", async () => {
    const { sent, urls } = serve({ post: { status: 200, body: { candidateId: NEW, parentCandidateId: ID(2), contract: { expiry: "2031-01-08", strike: 24500, optionType: "CE" }, levels: { entry: 120, stopLoss: 96, targets: [150, 170], basis: "premium" }, note: "n" } } });
    wrap(<ResearchDetail id={ID(2)} role="ADMIN" canChooseContract />); expect(urls.some((u) => u.endsWith("/contracts"))).toBe(false); // the quotes are read only when the panel is opened, as in the classic panel
    await fill(); expect(urls.filter((u) => u.endsWith("/contracts"))).toEqual([`/api/session/opportunities/candidates/${ID(2)}/contracts`]);
    fireEvent.click(screen.getByRole("button", { name: "Create a candidate on this contract" })); await screen.findByTestId("contract-chosen");
    expect(sent).toEqual([{ url: `/api/session/opportunities/candidates/${ID(2)}/contract`, body: { expiry: "2031-01-08", strike: 24500, optionType: "CE", entry: 120, stopLoss: 96, targets: [150, 170] } }]);
    expect(ChooseContractBody.safeParse(sent[0]!.body).success).toBe(true); expect(screen.getByRole("link", { name: "Open its research" }).getAttribute("href")).toBe(`/research/${NEW}`);
  });
  it("nothing is sent without a contract or with invalid numbers; the server's refusal is explained in words", async () => {
    const { sent } = serve({ post: { status: 422, body: { error: "VALIDATION", message: "refused", reasons: ["stop_loss_wrong_side_for_long", "contract_not_quoted"] } } });
    wrap(<ResearchDetail id={ID(2)} role="ADMIN" canChooseContract />); fireEvent.click(await screen.findByRole("button", { name: "Choose a contract" })); await screen.findByRole("radio");
    fireEvent.click(screen.getByRole("button", { name: "Create a candidate on this contract" })); expect(screen.getByRole("alert").textContent).toMatch(/Choose a contract/); expect(sent).toHaveLength(0);
    fireEvent.click(screen.getByRole("radio")); fireEvent.change(screen.getByLabelText("Entry premium"), { target: { value: "abc" } }); fireEvent.click(screen.getByRole("button", { name: "Create a candidate on this contract" }));
    expect(screen.getByRole("alert").textContent).toMatch(/premiums above zero/); expect(sent).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Entry premium"), { target: { value: "120" } }); fireEvent.change(screen.getByLabelText("Stop-loss premium"), { target: { value: "130" } }); fireEvent.change(screen.getByLabelText("Target premiums"), { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Create a candidate on this contract" })); await screen.findByText(/Not created/);
    expect(sent.map((s) => s.body)).toEqual([{ expiry: "2031-01-08", strike: 24500, optionType: "CE", entry: 120, stopLoss: 130, targets: [150] }]);
    expect(screen.getByText(/mandatory stop-loss rule/)).toBeTruthy(); expect(screen.getByText(/not in the latest option-data press/)).toBeTruthy();
  });
});

describe("terminal /strategies/[id]: one playbook, read-only", () => {
  it("shows versions with their state history, drift and the record-only live flag; one request; no write control", async () => {
    const { urls } = serve({ pb: { playbook: pb(1, { versions: 2, activeVersion: 1, latestVersion: 2 }), versions: [ver({ version: 2, state: "EVALUATING", sampleSize: 12, events: [{ fromState: null, toState: "DRAFT", actor: "owner", reason: null, at: T }] }), ver({ version: 1, state: "ACTIVE", sampleSize: 41, confidence: 0.62, influencesLive: true, activatedAt: T })], drift: [{ version: 1, kind: "WIN_RATE", metric: "winRate", baseline: 0.6, observed: 0.41, detectedAt: T }], note: "Read-only." } });
    wrap(<PlaybookDetail id={ID(701)} role="ADMIN" />); expect(await screen.findByRole("article", { name: "Version 2" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Playbook 1" })).toBeTruthy(); expect(screen.getByRole("article", { name: "Version 1" }).textContent).toContain("record flag only; live trading is disabled");
    expect(screen.getByRole("table", { name: "Drift events" })).toBeTruthy(); expect(screen.getByRole("table", { name: "Version 2 state history" })).toBeTruthy(); expect(screen.getByText(/content and performance are stored as free-form data/i)).toBeTruthy();
    expect(screen.getAllByText("Active v1").length).toBeGreaterThan(0); expect(within(screen.getByRole("list", { name: "Where each version stands" })).getAllByRole("listitem")).toHaveLength(2);
    expect(buttons()).not.toMatch(WRITE); expect(urls).toEqual([`/api/session/intelligence/playbooks/${ID(701)}`]);
  });
  it("a version with no history, no confidence and no drift says so instead of inventing values", async () => {
    serve(); wrap(<PlaybookDetail id={ID(701)} role="ADMIN" />); expect(await screen.findByText(/No state changes are recorded for this version/)).toBeTruthy(); expect(screen.getAllByText("not provided").length).toBeGreaterThan(0); expect(screen.getByText(/No drift event is recorded/)).toBeTruthy();
  });
  it("not found (404), forbidden (403) and a backend failure with Try again are distinct", async () => {
    serve({ pb: { __status: 404, __error: "NOT_FOUND" } }); wrap(<PlaybookDetail id={ID(799)} role="ADMIN" />); expect(await screen.findByText(/No playbook has this id/)).toBeTruthy(); cleanup();
    serve({ pb: { __status: 403, __error: "FORBIDDEN" } }); wrap(<PlaybookDetail id={ID(799)} role="ADMIN" />); expect(await screen.findByText("Not available to your role")).toBeTruthy(); cleanup();
    const { urls } = serve({ pb: { __status: 500, __error: "INTERNAL" } }); wrap(<PlaybookDetail id={ID(798)} role="ADMIN" />); fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(urls).toHaveLength(2));
  });
});
