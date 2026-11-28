// @vitest-environment jsdom
/**
 * Phase 9 step 30 (OL-02): the What-if screen. The fetch double returns what the relay returns: the REAL route output (e2e/fixtures/counterfactuals.sample.json, captured by
 * tests/integration/auth/counterfactualsApi.test.ts) parsed by the STRICT relay schema. Test-only variants are built from it and say so.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RELAY_RESPONSE_SCHEMAS } from "@/bff/schemas";
import { WhatIfScreen } from "./WhatIfScreen";

vi.mock("next/navigation", () => ({ usePathname: () => "/what-if", useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
const S = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/counterfactuals.sample.json"), "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const schema = RELAY_RESPONSE_SCHEMAS["counterfactuals.list"]!;
function serve(body: unknown, status = 200) {
  const urls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string) => { urls.push(input); return new Response(JSON.stringify(status === 200 ? schema.parse(body) : { error: "NOT_FOUND", message: "x" }), { status, headers: { "content-type": "application/json" } }); }));
  return urls;
}
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("What if: decisions not taken (hypothetical)", () => {
  it("says HYPOTHETICAL everywhere it matters, reads only its own route, and shows the real captured plan", async () => {
    const urls = serve(S["traderA"]); wrap(<WhatIfScreen />);
    expect(screen.getByTestId("hypothetical-badge").textContent).toBe("HYPOTHETICAL · NOT YOUR PERFORMANCE");
    const t = await screen.findByRole("table", { name: "Plans you did not take, and what they would have done" });
    const row = within(t).getAllByRole("row")[1]!;
    expect(row.textContent).toContain(S["traderA"].counterfactuals[0].plan.underlying); expect(row.textContent).toContain("You declined it"); expect(row.textContent).toContain("Would have reached its first target"); expect(row.textContent).toContain("+2.00 R");
    expect(screen.getByTestId("whatif-mean").textContent).toBe("+2.00 R gross per plan, over 1"); expect(screen.getByTestId("whatif-targets").textContent).toBe("1 of 1");
    expect(screen.getByTestId("whatif-sample").textContent).toMatch(/^1 outcome\(s\) is too few to read anything into/); // one plan is never read as evidence
    expect(screen.getByTestId("whatif-about").textContent).toMatch(/never added to it/);
    expect(urls).toEqual(["/api/session/counterfactuals?limit=200"]); // no analytics or performance route is read here
    expect(screen.getByRole("link", { name: "Outcomes & performance" }).getAttribute("href")).toBe("/performance"); // the actual results live elsewhere
  });
  it("names each status in plain words and why a plan could not be measured (test-only variants of the captured output)", async () => {
    const base = S["traderA"].counterfactuals[0], mk = (id: string, o: Record<string, unknown>) => ({ ...base, id, ...o });
    serve({ ...S["traderA"], counterfactuals: [mk("a1", {}), mk("a2", { status: "NO_MARKET_DATA", reason: "OPTION_PREMIUM_BARS_NOT_STORED", entry: null, exit: null, rGross: null, barsHeld: null }), mk("a3", { status: "NOT_ENTERED", reason: "ENTRY_WINDOW_CLOSED", entry: null, exit: null, rGross: null, barsHeld: null, decisionState: "EXPIRED" })] });
    wrap(<WhatIfScreen />);
    const t = await screen.findByRole("table", { name: "Plans you did not take, and what they would have done" }), rows = within(t).getAllByRole("row").slice(1).map((r) => r.textContent ?? "");
    expect(rows[1]).toMatch(/No market data to check it against.*option premium bars are not stored, and the index is never used in their place/); expect(rows[1]).toContain("—");
    expect(rows[2]).toMatch(/It expired.*Would not have filled before the entry window closed/);
  });
  it("empty: says why nothing is shown; refused: shows the refusal, never a figure", async () => {
    serve({ ...S["traderA"], summary: { total: 0, byStatus: {}, concluded: 0, notEntered: 0, notMeasurable: 0, meanRGross: null, targetShare: null, enoughToRead: false }, counterfactuals: [] }); wrap(<WhatIfScreen />);
    expect(await screen.findByText(/No recommendation you did not take has been checked yet/)).toBeTruthy(); expect(screen.queryByRole("table")).toBeNull();
    cleanup(); serve(null, 404); wrap(<WhatIfScreen />);
    expect(await screen.findByText("Not available to you")).toBeTruthy(); expect(screen.queryByTestId("whatif-mean")).toBeNull(); expect(screen.queryByRole("table")).toBeNull(); // a private route's 404: no figure is shown
  });
  it("the relay refuses a response that does not say HYPOTHETICAL, or names another version", () => {
    expect(schema.safeParse({ ...S["traderA"], kind: "ACTUAL" }).success).toBe(false); expect(schema.safeParse({ ...S["traderA"], kind: undefined }).success).toBe(false);
    expect(schema.safeParse({ ...S["traderA"], version: "counterfactual-plan-v2" }).success).toBe(false);
    expect(schema.safeParse(S["traderB"]).success).toBe(true);
    const extra = schema.parse({ ...S["traderA"], counterfactuals: [{ ...S["traderA"].counterfactuals[0], userId: "x", result: { secret: 1 } }] }) as { counterfactuals: Array<Record<string, unknown>> };
    expect(Object.keys(extra.counterfactuals[0]!)).not.toContain("userId"); expect(Object.keys(extra.counterfactuals[0]!)).not.toContain("result"); // undeclared fields never reach the browser
  });
});
