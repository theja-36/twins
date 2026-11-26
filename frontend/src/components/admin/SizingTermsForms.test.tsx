// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminPlatformBody, QUANT_INTEL_RELAY_SCHEMAS, QUANT_INTEL_WRITE_RESPONSES } from "@/bff/schemas.quantIntel";
import { violations } from "@/test/axe";
import { FeeScheduleForm, SizingTermForm, SizingTermsTable, feeDocument, feeProblem, sizingTermDocument, sizingTermProblem } from "./SizingTermsForms";

/**
 * Owner decision D4: the administrator enters instrument terms and fee schedules for sizing from the screen. The forms build the documented documents and post them through the existing
 * administrator route; a row is "verified" only when an official reference was given, and the form never offers that as a choice. Every value in these tests is made up.
 */
const row = (o: Record<string, unknown> = {}) => ({ id: "00000000-0000-4000-8000-000000000001", exchange: "NSE", underlying: "NIFTY", instrumentType: "option", segment: "NFO_OPT", lotSize: 65, tickSize: "0.05", freezeQuantity: 1800, maxLots: null, sourceKind: "OFFICIAL", sourceRef: "Made-up circular 123 of 2026-01-02", note: "Entered for the test", effectiveFrom: "2026-01-01", effectiveTo: null, createdAt: "2026-11-19T10:00:00.000Z", inForce: true, verified: true, ...o }) as never;
const TERM = { exchange: "NSE", underlying: "NIFTY", instrumentType: "option", segment: "NFO_OPT", lotSize: "65", tickSize: "0.05", freezeQuantity: "", effectiveFrom: "2026-01-01", effectiveTo: "", officialReference: "", note: "From the exchange's contract page" };
const FEE = { feeVersion: "nfo-opt-2026-11", segment: "NFO_OPT", effectiveFrom: "2026-11-01", brokerageKind: "FLAT", brokerageValue: "20", brokerageCap: "", exchangeChargePct: "0.03503", sebiPct: "0.0001", stampDutyBuyPct: "0.003", sttSellPct: "0.1", sttBuyPct: "0", gstPctOnServices: "18", otherPerOrder: "0", officialReference: "" };
function serve(answer: { status: number; body: unknown }) {
  const calls: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: { method?: string; body?: string }) => { calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body) : null }); return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } }); }));
  return calls;
}
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{ui}</QueryClientProvider>);
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const posts = (calls: ReturnType<typeof serve>) => calls.filter((c) => c.method === "POST");
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("terms used for sizing (table)", () => {
  it("says which row decides today and whether it is verified, in words; a row with no official reference says sizing stays restricted", async () => {
    const { container } = render(<SizingTermsTable source="DATABASE" rows={[row(), row({ id: "00000000-0000-4000-8000-000000000002", instrumentType: "future", segment: "NFO_FUT", sourceKind: "OPERATOR_FILE", sourceRef: null, verified: false, freezeQuantity: null }), row({ id: "00000000-0000-4000-8000-000000000003", effectiveFrom: "2025-01-01", lotSize: 75, inForce: false })]} />);
    const t = screen.getByRole("table", { name: "Terms used for sizing" }), rows = within(t).getAllByRole("row").slice(1).map((r) => r.textContent ?? "");
    expect(rows[0]).toContain("NSE:NIFTY"); expect(rows[0]).toContain("Option"); expect(rows[0]).toContain("65"); expect(rows[0]).toContain("1800"); expect(rows[0]).toContain("Decides today"); expect(rows[0]).toContain("Official reference"); expect(rows[0]).toContain("Made-up circular 123 of 2026-01-02");
    expect(rows[1]).toContain("Future"); expect(rows[1]).toContain("none entered"); expect(rows[1]).toContain("No official reference: sizing stays restricted");
    expect(rows[2]).toContain("75"); expect(rows[2]).toContain("Not in force"); expect(rows[2]).not.toContain("Decides today");
    expect(screen.queryByText(/NOT IN USE/)).toBeNull(); expect(await violations(container)).toEqual([]);
  });
  it("nothing entered: says that a candidate cannot be sized; a server that reads a file says these rows are not in use", () => {
    render(<SizingTermsTable source="FILE" rows={[]} />);
    expect(screen.getByTestId("st-empty").textContent).toContain("a candidate cannot be sized"); expect(screen.getByText(/stored but is not used for sizing until that file setting is removed/)).toBeTruthy();
  });
});

describe("the documents the forms build", () => {
  it("sizing terms: no official reference means none is sent (the server then stores the row as not verified); with one it is sent trimmed; the relay accepts both and nothing else", () => {
    expect(sizingTermProblem(TERM)).toBeNull();
    const plain = sizingTermDocument(TERM); expect(plain).toEqual({ format: "twins-sizing-terms-v1", terms: [{ exchange: "NSE", underlying: "NIFTY", instrumentType: "option", segment: "NFO_OPT", lotSize: 65, tickSize: "0.05", note: "From the exchange's contract page", effectiveFrom: "2026-01-01" }] });
    const full = sizingTermDocument({ ...TERM, freezeQuantity: "1800", effectiveTo: "2027-01-01", officialReference: "  Made-up circular 123  " }); expect(full.terms[0]).toMatchObject({ freezeQuantity: 1800, effectiveTo: "2027-01-01", officialReference: "Made-up circular 123" });
    for (const d of [plain, full]) expect(AdminPlatformBody.safeParse({ kind: "SIZING_TERMS", payload: d }).success).toBe(true);
    expect(JSON.stringify(full)).not.toMatch(/sourceKind|verified|createdBy/); // the form cannot claim a source kind
    for (const bad of [{ ...plain.terms[0], sourceKind: "OFFICIAL" }, { ...plain.terms[0], lotSize: 0 }, { ...plain.terms[0], underlying: "nifty" }, { ...plain.terms[0], officialReference: "short" }, { ...plain.terms[0], note: "x" }]) expect(AdminPlatformBody.safeParse({ kind: "SIZING_TERMS", payload: { format: "twins-sizing-terms-v1", terms: [bad] } }).success, JSON.stringify(bad)).toBe(false);
    expect(AdminPlatformBody.safeParse({ kind: "SIZING_TERMS", payload: plain, userId: "x" }).success).toBe(false); expect(AdminPlatformBody.safeParse({ kind: "INSTRUMENTS", payload: plain }).success).toBe(false);
  });
  it("sizing terms: each mistake gets one plain sentence", () => {
    const p = (o: Partial<typeof TERM>) => sizingTermProblem({ ...TERM, ...o });
    expect(p({ underlying: "" })).toMatch(/underlying's symbol/); expect(p({ segment: "nfo opt" })).toMatch(/segment in capitals/); expect(p({ lotSize: "0" })).toMatch(/lot size/); expect(p({ lotSize: "6.5" })).toMatch(/lot size/);
    expect(p({ tickSize: "0" })).toMatch(/tick size/); expect(p({ tickSize: "abc" })).toMatch(/tick size/); expect(p({ freezeQuantity: "many" })).toMatch(/freeze quantity/); expect(p({ effectiveFrom: "" })).toMatch(/date these terms start/);
    expect(p({ effectiveTo: "2025-12-31" })).toMatch(/end date must be after/); expect(p({ officialReference: "abc" })).toMatch(/official reference is too short/); expect(p({ note: "short" })).toMatch(/where these values come from/);
  });
  it("fee schedule: the three brokerage kinds, the start at midnight IST, and verified only with a reference", () => {
    expect(feeProblem(FEE)).toBeNull();
    const flat = feeDocument(FEE).schedules[0]; expect(flat).toMatchObject({ feeVersion: "nfo-opt-2026-11", segment: "NFO_OPT", sourceKind: "OPERATOR_FILE", sourceRef: null, effectiveFrom: "2026-11-01T00:00:00+05:30", effectiveTo: null, brokerage: { kind: "FLAT", perOrder: "20" }, sttSellPct: "0.1", gstPctOnServices: "18" });
    expect(feeDocument({ ...FEE, brokerageKind: "NONE" }).schedules[0]?.brokerage).toEqual({ kind: "NONE" }); expect(feeDocument({ ...FEE, brokerageKind: "PCT", brokerageValue: "0.03", brokerageCap: "20" }).schedules[0]?.brokerage).toEqual({ kind: "PCT", percent: "0.03", capPerOrder: "20" }); expect(feeDocument({ ...FEE, brokerageKind: "PCT", brokerageValue: "0.03" }).schedules[0]?.brokerage).toEqual({ kind: "PCT", percent: "0.03", capPerOrder: null });
    const official = feeDocument({ ...FEE, officialReference: " Made-up rate card 2026-11 " }).schedules[0]; expect(official).toMatchObject({ sourceKind: "OFFICIAL", sourceRef: "Made-up rate card 2026-11" });
    for (const f of [FEE, { ...FEE, brokerageKind: "NONE" }, { ...FEE, officialReference: "Made-up rate card 2026-11" }]) expect(AdminPlatformBody.safeParse({ kind: "FEES", payload: feeDocument(f) }).success).toBe(true);
    const p = (o: Partial<typeof FEE>) => feeProblem({ ...FEE, ...o });
    expect(p({ feeVersion: "has space" })).toMatch(/short name/); expect(p({ segment: "" })).toMatch(/segment/); expect(p({ effectiveFrom: "" })).toMatch(/date this schedule starts/); expect(p({ brokerageValue: "" })).toMatch(/brokerage per order/); expect(p({ brokerageKind: "PCT", brokerageValue: "x" })).toMatch(/brokerage percentage/);
    expect(p({ sttSellPct: "" })).toMatch(/Securities transaction tax on sells.*Use 0/); expect(p({ officialReference: "abc" })).toMatch(/too short/); expect(p({ brokerageKind: "NONE", brokerageValue: "" })).toBeNull();
  });
  it("the relay: a sizing-terms answer is accepted with exactly its fields; the ingest answer may name the new kind", () => {
    const S = QUANT_INTEL_RELAY_SCHEMAS as Record<string, { safeParse(v: unknown): { success: boolean; data?: unknown } }>;
    const W = QUANT_INTEL_WRITE_RESPONSES as Record<string, { safeParse(v: unknown): { success: boolean } }>;
    expect(W["admin.quant.platformIngest"]?.safeParse({ kind: "SIZING_TERMS", status: "CREATED", id: null, count: 1 }).success).toBe(true); expect(W["admin.quant.platformIngest"]?.safeParse({ kind: "ANYTHING", status: "CREATED", id: null, count: 1 }).success).toBe(false);
    const base = { datasets: [], instruments: [], fees: [], options: [], formats: {}, licenceRule: "x", sizingSource: "DATABASE" };
    const ok = S["admin.quant.platform"]?.safeParse({ ...base, sizingTerms: [{ ...(row() as object), createdBy: "11111111-1111-4111-8111-111111111111" }] }); expect(ok?.success).toBe(true); expect(JSON.stringify(ok?.data)).not.toContain("createdBy"); // who entered a row is not relayed to the browser
    expect(S["admin.quant.platform"]?.safeParse({ ...base, sizingTerms: [row({ sourceKind: "FIXTURE" })] }).success).toBe(false); expect(S["admin.quant.platform"]?.safeParse({ ...base, sizingSource: "ELSEWHERE", sizingTerms: [] }).success).toBe(false); expect(S["admin.quant.platform"]?.safeParse({ ...base }).success).toBe(false);
  });
});

describe("add sizing terms (form)", () => {
  const fill = (o: Partial<typeof TERM> = {}) => { const f = { ...TERM, ...o }; type("Underlying", f.underlying); type("Segment", f.segment); type("Lot size", f.lotSize); type("Tick size", f.tickSize); type("In force from", f.effectiveFrom); type(/Official reference/, f.officialReference); type("Where these values come from", f.note); if (f.freezeQuantity) type(/Freeze quantity/, f.freezeQuantity); };
  it("sends one document to the administrator's route and says that a row with no reference is stored as not verified", async () => {
    const calls = serve({ status: 200, body: { kind: "SIZING_TERMS", status: "CREATED", id: null, count: 1 } }), { container } = wrap(<SizingTermForm />);
    expect(calls).toEqual([]); fill({ underlying: "nifty", segment: "nfo_opt" }); // typed in lower case: the form upper-cases symbols as they are typed
    fireEvent.click(screen.getByRole("button", { name: "Add sizing terms" }));
    await waitFor(() => expect(screen.getByTestId("st-done").textContent).toContain("It names no official reference, so sizing that reads it stays restricted."));
    expect(posts(calls)).toHaveLength(1); expect(posts(calls)[0]?.url).toMatch(/\/api\/session\/admin\/quant\/platform$/);
    expect(posts(calls)[0]?.body).toEqual({ kind: "SIZING_TERMS", payload: sizingTermDocument(TERM) });
    expect((screen.getByLabelText("Underlying") as HTMLInputElement).value).toBe(""); expect(await violations(container)).toEqual([]); // cleared for the next row
  });
  it("with an official reference it says the row counts as verified; an existing row is reported as unchanged with how to correct it", async () => {
    const calls = serve({ status: 200, body: { kind: "SIZING_TERMS", status: "CREATED", id: null, count: 1 } }); wrap(<SizingTermForm />);
    fill({ officialReference: "Made-up circular 123 of 2026-01-02", freezeQuantity: "1800" }); fireEvent.click(screen.getByRole("button", { name: "Add sizing terms" }));
    await waitFor(() => expect(screen.getByTestId("st-done").textContent).toContain("It names an official reference, so it counts as verified."));
    expect((posts(calls)[0]?.body as { payload: { terms: Array<Record<string, unknown>> } }).payload.terms[0]).toMatchObject({ officialReference: "Made-up circular 123 of 2026-01-02", freezeQuantity: 1800 });
    cleanup(); vi.unstubAllGlobals(); serve({ status: 200, body: { kind: "SIZING_TERMS", status: "EXISTS", id: null, count: 0 } }); wrap(<SizingTermForm />);
    fill(); fireEvent.click(screen.getByRole("button", { name: "Add sizing terms" }));
    await waitFor(() => expect(screen.getByTestId("st-done").textContent).toContain("Nothing was changed: to correct them, add a row with a later start date."));
    expect((screen.getByLabelText("Underlying") as HTMLInputElement).value).toBe("NIFTY"); // not cleared: nothing was added
  });
  it("a mistake is said in one sentence and nothing is sent; a refusal from the server is shown and claims nothing", async () => {
    const calls = serve({ status: 200, body: {} }); wrap(<SizingTermForm />);
    fill({ lotSize: "0" }); fireEvent.click(screen.getByRole("button", { name: "Add sizing terms" }));
    expect(screen.getByTestId("st-problem").textContent).toBe("The lot size must be a whole number of 1 or more."); expect(posts(calls)).toEqual([]); expect(screen.queryByTestId("st-done")).toBeNull();
    cleanup(); vi.unstubAllGlobals(); serve({ status: 403, body: { error: "FORBIDDEN", message: "not permitted", reasons: [] } }); wrap(<SizingTermForm />);
    fill(); fireEvent.click(screen.getByRole("button", { name: "Add sizing terms" }));
    await waitFor(() => expect(screen.getAllByRole("alert").length).toBeGreaterThan(0)); expect(screen.queryByTestId("st-done")).toBeNull();
  });
});

describe("add a fee schedule (form)", () => {
  it("sends one schedule as a platform fee schedule; every rate must be entered; a percentage brokerage shows its cap field", async () => {
    const calls = serve({ status: 200, body: { kind: "FEES", status: "CREATED", id: null, count: 1 } }), { container } = wrap(<FeeScheduleForm />);
    type("Schedule name", FEE.feeVersion); type("Segment", "nfo_opt"); type("In force from", FEE.effectiveFrom); type("Brokerage per order (amount)", "20");
    fireEvent.click(screen.getByRole("button", { name: "Add fee schedule" }));
    expect(screen.getByTestId("fee-problem").textContent).toMatch(/Enter a number for: Exchange transaction charge/); expect(posts(calls)).toEqual([]);
    type(/Exchange transaction charge/, FEE.exchangeChargePct); type(/Regulator fee/, FEE.sebiPct); type(/Stamp duty on buys/, FEE.stampDutyBuyPct); type(/tax on sells/, FEE.sttSellPct); type(/tax on buys/, FEE.sttBuyPct); type(/GST on brokerage/, FEE.gstPctOnServices);
    fireEvent.click(screen.getByRole("button", { name: "Add fee schedule" }));
    await waitFor(() => expect(screen.getByTestId("fee-done").textContent).toContain("It names no official reference, so sizing that reads it stays restricted."));
    expect(posts(calls)[0]?.body).toEqual({ kind: "FEES", payload: feeDocument(FEE) }); expect(await violations(container)).toEqual([]);
    expect(screen.queryByLabelText(/Brokerage cap per order/)).toBeNull(); fireEvent.change(screen.getByLabelText("Brokerage"), { target: { value: "PCT" } }); expect(screen.getByLabelText(/Brokerage cap per order/)).toBeTruthy(); expect(screen.getByLabelText("Brokerage (% of turnover)")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Brokerage"), { target: { value: "NONE" } }); expect(screen.queryByLabelText(/Brokerage \(% of turnover\)/)).toBeNull();
  });
});
