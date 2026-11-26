// @vitest-environment jsdom
/** D5: the trader's own capital and risk-policy forms. SYNTHETIC values; the fetch double plays the server, including its refusals. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CapitalSetBody, PolicySetBody } from "@/bff/schemas.capital";
import { CapitalForm, RiskPolicyForm, capitalProblem, policyBody, policyProblem, refusalSentence } from "./CapitalRiskForms";

const ACC = "00000000-0000-4000-8000-000000000900", CEIL = { maxRiskPct: 1, maxRiskAmount: null, maxExposurePct: 100, maxGroupRiskPct: 3 };
const POLICY = { id: "p1", accountId: ACC, version: 3, riskPercent: "0.5", maxRiskPerTrade: null, maxDailyLoss: "10000", maxConcurrentPositions: 3, maxLots: 10, minRewardToRisk: "1.5", allowedUnderlyings: ["NIFTY"], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, effectiveFrom: "2031-01-06T05:00:00.000Z" };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function serve(answer: { status: number; body: unknown }) {
  const calls: Array<{ url: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => { calls.push({ url, body: init?.body ? JSON.parse(init.body) : null }); return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } }); }));
  return calls;
}
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>{ui}</QueryClientProvider>);
const type = (label: string | RegExp, v: string) => fireEvent.change(screen.getByLabelText(label), { target: { value: v } });

describe("shape checks before anything is sent", () => {
  it("capital: positive total, available not above total, an optional percentage up to 100", () => {
    expect(capitalProblem({ totalCapital: "1000000", availableCapital: "900000", maxPositionNotionalPct: "" })).toBeNull();
    expect(capitalProblem({ totalCapital: "1,000,000", availableCapital: "1", maxPositionNotionalPct: "" })).toMatch(/without commas/);
    expect(capitalProblem({ totalCapital: "100", availableCapital: "200", maxPositionNotionalPct: "" })).toMatch(/cannot be more/);
    expect(capitalProblem({ totalCapital: "100", availableCapital: "50", maxPositionNotionalPct: "120" })).toMatch(/at most 100/);
  });
  it("policy: required numbers, whole counts, optional limits, symbols once each", () => {
    const ok = { riskPercent: "0.5", maxRiskPerTrade: "", maxDailyLoss: "10000", maxConcurrentPositions: "3", maxLots: "10", minRewardToRisk: "1.5", allowedUnderlyings: "nifty, BANKNIFTY", maxDrawdownPct: "", maxPortfolioExposurePct: "", maxCorrelatedRiskPct: "" };
    expect(policyProblem(ok)).toBeNull();
    expect(policyProblem({ ...ok, maxLots: "2.5" })).toMatch(/whole number/);
    expect(policyProblem({ ...ok, riskPercent: "0" })).toMatch(/above zero/);
    expect(policyProblem({ ...ok, maxDrawdownPct: "150" })).toMatch(/above 100/);
    expect(policyProblem({ ...ok, allowedUnderlyings: "NIFTY, NIFTY" })).toMatch(/each once/);
    const body = policyBody(ACC, ok);
    expect(body).toMatchObject({ allowedUnderlyings: ["NIFTY", "BANKNIFTY"], maxRiskPerTrade: null, maxConcurrentPositions: 3 });
    expect(PolicySetBody.safeParse(body).success).toBe(true); // what the form sends is exactly what the relay accepts
  });
  it("the server's reasons become sentences; an unknown one is shown as it came", () => {
    expect(refusalSentence("riskPercent:ABOVE_PLATFORM_CEILING:1")).toBe("Risk per trade (% of capital): above the platform's limit of 1.");
    expect(refusalSentence("maxLots:LOOSENS_LIMIT:10")).toMatch(/would loosen your current limit \(10\).*operator/);
    expect(refusalSentence("allowedUnderlyings:LOOSENS_LIMIT:NIFTY,BANKNIFTY")).toMatch(/\(NIFTY,BANKNIFTY\)/);
    expect(refusalSentence("something:NEW")).toBe("something:NEW");
  });
});

describe("the forms send the trader's values and report the server's answer", () => {
  it("capital: posts the typed values for this account and reports the new version", async () => {
    const calls = serve({ status: 200, body: { accountId: ACC, version: 2 } });
    wrap(<CapitalForm accountId={ACC} current={null} />);
    type("Total capital", "1000000"); type("Available capital", "900000"); fireEvent.click(screen.getByRole("button", { name: "Save capital" }));
    await screen.findByText("Saved as version 2.");
    expect(calls).toEqual([{ url: "/api/session/capital/profile", body: { accountId: ACC, totalCapital: "1000000", availableCapital: "900000", maxPositionNotionalPct: null } }]);
    expect(CapitalSetBody.safeParse(calls[0]!.body).success).toBe(true);
  });
  it("a shape problem is reported and nothing is sent", () => {
    const calls = serve({ status: 200, body: {} });
    wrap(<CapitalForm accountId={ACC} current={null} />); type("Total capital", "abc"); fireEvent.click(screen.getByRole("button", { name: "Save capital" }));
    expect(screen.getByRole("alert").textContent).toMatch(/total capital/); expect(calls).toHaveLength(0);
  });
  it("policy: the form starts from the policy in force, shows the platform's limits, and a refused loosening is explained field by field", async () => {
    serve({ status: 422, body: { error: "VALIDATION", message: "the change was refused", reasons: ["maxLots:LOOSENS_LIMIT:10", "riskPercent:ABOVE_PLATFORM_CEILING:1"] } });
    wrap(<RiskPolicyForm accountId={ACC} current={POLICY} ceilings={CEIL} />);
    expect((screen.getByLabelText("Most lots per trade") as HTMLInputElement).value).toBe("10");
    expect(screen.getByTestId("policy-ceilings").textContent).toMatch(/at most 1% of capital/);
    expect(screen.getByText(/You can tighten any limit below/)).toBeTruthy();
    type("Most lots per trade", "20"); fireEvent.click(screen.getByRole("button", { name: "Save risk policy" }));
    const r = await screen.findByTestId("setting-refused");
    await waitFor(() => expect(r.textContent).toMatch(/Not saved\..*would loosen your current limit \(10\).*above the platform's limit of 1/));
  });
  it("policy: a concurrent change asks for a reload instead of guessing", async () => {
    serve({ status: 409, body: { error: "CONFLICT", message: "changed", reasons: [] } });
    wrap(<RiskPolicyForm accountId={ACC} current={POLICY} ceilings={CEIL} />); fireEvent.click(screen.getByRole("button", { name: "Save risk policy" }));
    expect((await screen.findByTestId("setting-refused")).textContent).toMatch(/changed elsewhere.*Reload/);
  });
  it("a first policy says the platform's limits apply and that later changes can only tighten", () => {
    serve({ status: 200, body: {} }); wrap(<RiskPolicyForm accountId={ACC} current={null} ceilings={{ ...CEIL, maxRiskAmount: 5000 }} />);
    expect(screen.getByText(/Your first risk policy.*only tighten/)).toBeTruthy(); expect(screen.getByTestId("policy-ceilings").textContent).toMatch(/at most 5000/);
  });
});
