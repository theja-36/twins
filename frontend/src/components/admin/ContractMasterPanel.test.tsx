// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminPlatformBody, QUANT_INTEL_RELAY_SCHEMAS, QUANT_INTEL_WRITE_RESPONSES } from "@/bff/schemas.quantIntel";
import { violations } from "@/test/axe";
import { ContractMasterImportForm, ContractMasterStatus, contractMasterDocument, contractMasterProblem } from "./ContractMasterPanel";

/**
 * Step 45 (MD-03): the stored contract master on the administrator's Platform datasets screen. A provider's instruments file is compared with the stored master first (a dry run that
 * writes nothing) and applied only with that dry run's checksum; what a provider lists is shown beside the sizing terms and never replaces them. Every value in these tests is MADE UP
 * (a hand-made fixture in the layout of Kite's instruments dump); nothing is fetched.
 */
const SHA = "a".repeat(64), DIFF_SHA = "b".repeat(64), ID = "00000000-0000-4000-8000-0000000000c1";
const CSV = "instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange\n9000001,1,NIFTYFIXTURE24500CE,\"NIFTY\",0,2026-12-29,24500.0,0.05,65,CE,NFO-OPT,NFO\n";
const imp = (o: Record<string, unknown> = {}) => ({ id: ID, provider: "kite", authority: "PROVIDER_LISTED", dataDate: "2026-12-03", contentSha256: SHA, sourceFormat: "kite-instruments-v3", retrievedAt: "2026-12-03T03:10:00.000Z", retrievalTimeSource: "owner_supplied", importedBy: "00000000-0000-4000-8000-0000000000aa", importedAt: "2026-12-03T04:00:00.000Z",
  counts: { rowsRead: 6, rowsKept: 5, added: 1, changed: 2, unchanged: 2, missingListed: 1, missingExpired: 0 }, ...o });
const listed = (underlying: string, lot: number, exchange = "NFO") => ({ provider: "kite", exchange, underlying, contracts: 3, expiries: 2, lots: [{ lotSize: lot, expiries: 2, firstExpiry: "2026-12-29", lastExpiry: "2027-01-26" }], tickSizesRaw: ["0.05"] });
const master = () => ({ authority: "PROVIDER_LISTED", statement: "Provider-listed only.", asOfDay: "2026-12-04", imports: [imp()], providers: [{ provider: "kite", lastImport: imp(), ageDays: 1, contractsListed: 4, truncated: false, listed: [listed("BANKNIFTY", 35), listed("NIFTY", 65)],
  sizingCrossCheck: [{ provider: "kite", exchange: "NFO", underlying: "BANKNIFTY", status: "NO_SIZING_TERM", sizingLotSize: null, sizingSourceKind: null, listedLotSizes: [35], detail: "no option sizing term is in force for BANKNIFTY: sizing refuses it whatever the provider lists" },
    { provider: "kite", exchange: "NFO", underlying: "NIFTY", status: "DIFFERS", sizingLotSize: 75, sizingSourceKind: "OPERATOR_FILE", listedLotSizes: [65], detail: "the sizing term (OPERATOR_FILE, from 2026-01-01) says 75; the provider lists 65 for 2026-12-29..2027-01-26. Sizing keeps using the sizing term" }] }] });
const diff = (o: Record<string, unknown> = {}) => ({ diffVersion: "instrument-master-diff-v1", provider: "kite", authority: "PROVIDER_LISTED", statement: "Provider-listed only.", contentSha256: SHA, dataDate: "2026-12-03", diffSha256: DIFF_SHA, basis: { lastImportId: ID, lastDataDate: "2026-12-01", contractsInMaster: 5 },
  counts: { inDump: 5, added: 1, changed: 2, unchanged: 2, missingListed: 1, missingExpired: 0 }, changedFieldCounts: { segment: 0, lotSize: 2, tickSizeRaw: 0, providerToken: 0, tradingSymbol: 0 }, blockers: [], appliable: true, rowsToWrite: 3,
  added: { sample: ["NFO NIFTY 2027-01-26 24500 CE"], truncated: false }, missingListed: { sample: ["BFO SENSEX 2026-12-24 82000 CE"], truncated: false },
  changed: { rows: [{ contract: "NFO NIFTY 2026-12-29 24500 CE", previousFrom: "2026-12-01", fields: [{ field: "lotSize", from: 75, to: 65 }] }, { contract: "NFO NIFTY 2026-12-29 24500 PE", previousFrom: "2026-12-01", fields: [{ field: "lotSize", from: 75, to: 65 }] }], truncated: false }, listed: [listed("NIFTY", 65)], ...o });
const dryRun = (o: Record<string, unknown> = {}) => ({ kind: "CONTRACT_MASTER_DIFF", status: "DIFF", id: null, count: 3, carriedAs: "csv", file: { rowsRead: 6, kept: 5, skipped: { not_index_option: 1 }, rejected: {} }, diff: diff(o) });
function serve(answers: unknown[]) {
  const calls: Array<{ url: string; method: string; body: { kind?: string; payload?: Record<string, unknown> } | null }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: { method?: string; body?: string }) => { calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body) : null }); const body = answers[Math.min(calls.filter((c) => c.method === "POST").length, answers.length) - 1] ?? {}; return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }); }));
  return calls;
}
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{ui}</QueryClientProvider>);
const fileOf = (name: string, content: string): File => { const f = new File([content], name); Object.defineProperty(f, "text", { value: async () => content }); return f; };
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const posts = (calls: ReturnType<typeof serve>) => calls.filter((c) => c.method === "POST");
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("what the contract master holds (read-only)", () => {
  it("nothing imported: says the master is empty and that sizing does not depend on it", () => {
    render(<ContractMasterStatus master={undefined} />);
    expect(screen.getByTestId("cm-empty").textContent).toMatch(/the contract master is empty.*sizing reads only the terms above/);
  });
  it("says it is provider-listed, what is listed per underlying, and where that differs from the sizing term, in words", async () => {
    const { container } = render(<ContractMasterStatus master={master() as never} />);
    expect(screen.getByText(/It is not an exchange circular and it sizes nothing/)).toBeTruthy();
    expect(screen.getByTestId("cm-kite").textContent).toMatch(/Kite: last file describes 2026-12-03 \(1 day ago\), 4 unexpired contracts/);
    const rows = within(screen.getByRole("table", { name: "What Kite lists, beside the sizing terms" })).getAllByRole("row").slice(1).map((r) => r.textContent ?? "");
    expect(rows[0]).toContain("BANKNIFTY"); expect(rows[0]).toContain("35 (expiries 2026-12-29 to 2027-01-26)"); expect(rows[0]).toContain("No sizing term entered");
    expect(rows[1]).toContain("NIFTY"); expect(rows[1]).toContain("Differs from the sizing term"); expect(rows[1]).toContain("says 75; the provider lists 65"); expect(rows[1]).toContain("Sizing keeps using the sizing term");
    const files = within(screen.getByRole("table", { name: "Imported instruments files" })).getAllByRole("row").slice(1).map((r) => r.textContent ?? ""); expect(files).toHaveLength(1); expect(files[0]).toContain("2026-12-03"); expect(files[0]).toContain("Kite");
    expect(await violations(container)).toEqual([]);
  });
});

describe("updating the contract master: dry run, then apply", () => {
  it("the form says what is missing and sends nothing until it is complete", () => {
    expect(contractMasterProblem({ provider: "kite", dataDate: "", retrievedAt: "", sourceUrl: "" }, null)).toMatch(/Choose the instruments file/);
    expect(contractMasterProblem({ provider: "kite", dataDate: "", retrievedAt: "", sourceUrl: "" }, { name: "x.csv", csv: CSV })).toMatch(/day the file describes/);
    expect(contractMasterProblem({ provider: "kite", dataDate: "2026-12-03", retrievedAt: "", sourceUrl: "" }, { name: "x.csv", csv: CSV })).toMatch(/when you downloaded/);
    expect(contractMasterProblem({ provider: "dhan", dataDate: "2026-12-03", retrievedAt: "2026-12-03T08:40", sourceUrl: "" }, { name: "x.csv", csv: CSV })).toMatch(/https address/);
    expect(contractMasterProblem({ provider: "kite", dataDate: "2026-12-03", retrievedAt: "", sourceUrl: "" }, { name: "x.json", snapshot: {} })).toBeNull(); // a snapshot carries its own retrieval time
    expect(contractMasterProblem({ provider: "kite", dataDate: "2026-12-03", retrievedAt: "2026-12-03T08:40", sourceUrl: "" }, { name: "x.csv", csv: CSV })).toBeNull();
    const calls = serve([dryRun()]); wrap(<ContractMasterImportForm />);
    fireEvent.click(screen.getByRole("button", { name: /Compare with the stored master/ }));
    expect(screen.getByTestId("cm-problem").textContent).toMatch(/Choose the instruments file/); expect(posts(calls)).toHaveLength(0);
  });
  it("the document: the file's own text with when it was downloaded, or the snapshot; the checksum to apply only when given; never a user, never a URL to fetch", () => {
    const f = { provider: "kite" as const, dataDate: "2026-12-03", retrievedAt: "2026-12-03T03:10:00Z", sourceUrl: "" };
    expect(contractMasterDocument(f, { name: "x.csv", csv: CSV })).toEqual({ format: "twins-contract-master-import-v1", provider: "kite", dataDate: "2026-12-03", csv: CSV, retrievedAt: "2026-12-03T03:10:00.000Z" });
    expect(contractMasterDocument(f, { name: "x.json", snapshot: { a: 1 } }, DIFF_SHA)).toEqual({ format: "twins-contract-master-import-v1", provider: "kite", dataDate: "2026-12-03", snapshot: { a: 1 }, expectedDiffSha256: DIFF_SHA });
    const body = (payload: unknown, kind = "CONTRACT_MASTER_DIFF") => AdminPlatformBody.safeParse({ kind, payload });
    expect(body(contractMasterDocument(f, { name: "x.csv", csv: CSV })).success).toBe(true); expect(body(contractMasterDocument(f, { name: "x.csv", csv: CSV }, DIFF_SHA), "CONTRACT_MASTER").success).toBe(true);
    expect(body({ ...contractMasterDocument(f, { name: "x.csv", csv: CSV }), importedBy: "someone" }).success).toBe(false); expect(body({ ...contractMasterDocument(f, { name: "x.csv", csv: CSV }), dataDate: "3 Dec" }).success).toBe(false);
    expect(body(contractMasterDocument(f, { name: "x.json", snapshot: { a: 1 } })).success).toBe(false); // a snapshot must be the offline command's snapshot, field for field
  });
  it("dry run first (nothing stored), then the apply carries the dry run's checksum; a changed lot size is shown as old to new", async () => {
    const calls = serve([dryRun(), { kind: "CONTRACT_MASTER", status: "CREATED", id: ID, count: 3, import: imp() }]); const { container } = wrap(<ContractMasterImportForm />);
    fireEvent.change(screen.getByLabelText(/Instruments file/), { target: { files: [fileOf("instruments.TEST-FIXTURE.csv", CSV)] } });
    expect((await screen.findByTestId("cm-ready")).textContent).toMatch(/instruments\.TEST-FIXTURE\.csv.*checksum is computed by the server/);
    type("Day the file describes", "2026-12-03"); type("When you downloaded it", "2026-12-03T08:40");
    expect(screen.queryByTestId("cm-apply")).toBeNull(); // nothing can be applied before a dry run
    fireEvent.click(screen.getByRole("button", { name: /Compare with the stored master/ }));
    const shown = await screen.findByTestId("cm-diff");
    expect(shown.textContent).toMatch(/Dry run\. Nothing has been stored\./); expect(shown.textContent).toMatch(/the master as of 2026-12-01 \(5 contracts\)/);
    const counts = screen.getByTestId("cm-counts").textContent ?? "";
    expect(counts).toMatch(/1 added/); expect(counts).toMatch(/2 changed.*lot size 2/); expect(counts).toMatch(/2 unchanged \(nothing is written\)/); expect(counts).toMatch(/1 no longer in the file though unexpired \(kept, never deleted\): BFO SENSEX 2026-12-24 82000 CE/);
    const changed = within(screen.getByRole("table", { name: "Changed contracts" })).getAllByRole("row").slice(1).map((r) => r.textContent ?? ""); expect(changed).toHaveLength(2); expect(changed[0]).toContain("NFO NIFTY 2026-12-29 24500 CE"); expect(changed[0]).toContain("lot size: 75 to 65");
    expect(posts(calls)).toHaveLength(1); expect(posts(calls)[0]?.body).toMatchObject({ kind: "CONTRACT_MASTER_DIFF", payload: { format: "twins-contract-master-import-v1", provider: "kite", dataDate: "2026-12-03", csv: CSV } });
    expect(posts(calls)[0]?.body?.payload?.["expectedDiffSha256"]).toBeUndefined(); expect(posts(calls)[0]?.url).toBe("/api/session/admin/quant/platform");
    expect(await violations(container)).toEqual([]);
    expect(screen.getByTestId("cm-apply").textContent).toBe("Apply: append 3 row(s) from 2026-12-03"); fireEvent.click(screen.getByTestId("cm-apply"));
    expect((await screen.findByTestId("cm-done")).textContent).toMatch(/Stored: 3 row\(s\) appended from 2026-12-03\. Earlier rows were not changed\./);
    expect(posts(calls)).toHaveLength(2); expect(posts(calls)[1]?.body).toMatchObject({ kind: "CONTRACT_MASTER", payload: { dataDate: "2026-12-03", csv: CSV, expectedDiffSha256: DIFF_SHA } });
    await waitFor(() => expect(screen.queryByTestId("cm-apply")).toBeNull()); // the applied diff is gone: it cannot be applied twice from the screen
  });
  it("a diff with a blocker shows why and offers no apply; changing the day discards the dry run; a file already stored says so", async () => {
    const calls = serve([dryRun({ appliable: false, rowsToWrite: 0, blockers: [{ code: "DATA_DATE_NOT_LATER", detail: "the last applied kite file has data date 2026-12-03; a file must be later than it (history is never rewritten underneath)" }] }), dryRun(), { kind: "CONTRACT_MASTER_DIFF", status: "EXISTS", id: ID, count: 0, import: imp() }]);
    wrap(<ContractMasterImportForm />);
    fireEvent.change(screen.getByLabelText(/Instruments file/), { target: { files: [fileOf("instruments.TEST-FIXTURE.csv", CSV)] } }); await screen.findByTestId("cm-ready");
    type("Day the file describes", "2026-12-03"); type("When you downloaded it", "2026-12-03T08:40");
    fireEvent.click(screen.getByRole("button", { name: /Compare with the stored master/ }));
    expect((await screen.findByText(/a file must be later than it/)).closest("[role=alert]")).toBeTruthy(); expect(screen.queryByTestId("cm-apply")).toBeNull();
    type("Day the file describes", "2026-12-04"); expect(screen.queryByTestId("cm-diff")).toBeNull(); // what was compared is no longer what would be sent
    fireEvent.click(screen.getByRole("button", { name: /Compare with the stored master/ })); await screen.findByTestId("cm-apply");
    type("Day the file describes", "2026-12-05"); expect(screen.queryByTestId("cm-apply")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Compare with the stored master/ }));
    expect((await screen.findByTestId("cm-done")).textContent).toMatch(/This exact file is already stored \(its data date is 2026-12-03\)\. Nothing was changed\./); expect(posts(calls)).toHaveLength(3);
  });
});

describe("the relay schemas (what the browser can send and is shown)", () => {
  it("the platform view passes the contract master without the importer's user id; a view without one (an older API) still passes", () => {
    const S = QUANT_INTEL_RELAY_SCHEMAS["admin.quant.platform"], base = { datasets: [], instruments: [], fees: [], options: [], formats: { contractMaster: "twins-contract-master-import-v1" }, licenceRule: "x", sizingTerms: [], sizingSource: "DATABASE" };
    expect(S.safeParse(base).success).toBe(true);
    const parsed = S.parse({ ...base, contractMaster: master() });
    expect(parsed.contractMaster?.providers[0]?.sizingCrossCheck[1]).toMatchObject({ status: "DIFFERS", sizingLotSize: 75 }); expect(JSON.stringify(parsed)).not.toContain("importedBy");
    expect(S.safeParse({ ...base, contractMaster: { ...master(), authority: "OFFICIAL" } }).success).toBe(false); // it can only ever be shown as provider-listed
  });
  it("the three answers of an import are accepted; anything else is not", () => {
    const W = QUANT_INTEL_WRITE_RESPONSES["admin.quant.platformIngest"];
    expect(W.safeParse(dryRun()).success).toBe(true); expect(W.safeParse({ kind: "CONTRACT_MASTER", status: "CREATED", id: ID, count: 3, import: imp() }).success).toBe(true); expect(W.safeParse({ kind: "CONTRACT_MASTER_DIFF", status: "EXISTS", id: ID, count: 0, import: imp() }).success).toBe(true);
    expect(W.safeParse({ kind: "SIZING_TERMS", status: "CREATED", id: null, count: 1 }).success).toBe(true); // the existing kinds are unchanged
    expect(W.safeParse({ kind: "CONTRACT_MASTER", status: "DIFF", id: null, count: 3 }).success).toBe(false); expect(W.safeParse({ kind: "ANYTHING", status: "CREATED", id: null, count: 1 }).success).toBe(false);
  });
});
