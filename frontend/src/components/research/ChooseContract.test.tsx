// @vitest-environment jsdom
/** D22 "you pick it": the panel lists only what the server offers, sends the person's own premium levels, and reports the server's answer. SYNTHETIC values. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChooseContractBody, ContractChoicesRelay } from "@/bff/schemas.contract";
import { ChooseContract, choiceProblemText } from "./ChooseContract";

const CID = "00000000-0000-4000-8000-0000000000aa", NEW = "00000000-0000-4000-8000-0000000000bb";
const CHOICES = { candidateId: CID, underlying: "NIFTY", setupSide: "BUY", optionType: "CE", available: true, reason: null, quotesAsOf: "2031-01-06T05:00:00.000Z", note: "n",
  contracts: [{ exchange: "NSE", underlying: "NIFTY", expiry: "2031-01-08", strike: 24500, optionType: "CE", premium: 120, bid: 119.5, ask: 120.5, asOf: "2031-01-06T05:00:00.000Z" }] };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function serve(post: { status: number; body: unknown }) {
  const sent: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === "POST") { sent.push(JSON.parse(init.body ?? "null")); return new Response(JSON.stringify(post.body), { status: post.status, headers: { "content-type": "application/json" } }); }
    expect(url).toBe(`/api/session/opportunities/candidates/${CID}/contracts`); return new Response(JSON.stringify(CHOICES), { status: 200, headers: { "content-type": "application/json" } });
  }));
  return sent;
}
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><ChooseContract candidateId={CID} /></QueryClientProvider>);
const openIt = async () => { const d = screen.getByTestId("choose-contract") as HTMLDetailsElement; d.open = true; fireEvent(d, new Event("toggle")); await screen.findByRole("radio"); };

describe("choosing a contract", () => {
  it("the offered list is exactly the server's; the sample matches the strict relay schema", async () => {
    expect(ContractChoicesRelay.safeParse(CHOICES).success).toBe(true);
    serve({ status: 200, body: {} }); wrap(); await openIt();
    expect(screen.getAllByRole("radio")).toHaveLength(1); expect(screen.getByText(/NIFTY 24500 CE, expiry 2031-01-08/)).toBeTruthy();
    expect(screen.getByText(/bullish setup takes a call/)).toBeTruthy();
  });
  it("sends the chosen contract and the person's premium levels, then links to the new candidate", async () => {
    const sent = serve({ status: 200, body: { candidateId: NEW, parentCandidateId: CID, contract: { expiry: "2031-01-08", strike: 24500, optionType: "CE" }, levels: { entry: 120, stopLoss: 96, targets: [150, 170], basis: "premium" }, note: "n" } });
    wrap(); await openIt();
    fireEvent.click(screen.getByRole("radio")); fireEvent.change(screen.getByLabelText("Entry premium"), { target: { value: "120" } }); fireEvent.change(screen.getByLabelText("Stop-loss premium"), { target: { value: "96" } }); fireEvent.change(screen.getByLabelText("Target premiums"), { target: { value: "150, 170" } });
    fireEvent.click(screen.getByRole("button", { name: "Create a candidate on this contract" }));
    await screen.findByTestId("contract-chosen");
    expect(sent).toEqual([{ expiry: "2031-01-08", strike: 24500, optionType: "CE", entry: 120, stopLoss: 96, targets: [150, 170] }]); expect(ChooseContractBody.safeParse(sent[0]).success).toBe(true);
    expect((screen.getByRole("link", { name: "Open its research" }) as HTMLAnchorElement).getAttribute("href")).toBe(`/research/${NEW}`);
  });
  it("nothing is sent without a contract and valid numbers; the server's refusal is explained in words", async () => {
    const sent = serve({ status: 422, body: { error: "VALIDATION", message: "refused", reasons: ["stop_loss_wrong_side_for_long", "contract_not_quoted"] } });
    wrap(); await openIt();
    fireEvent.click(screen.getByRole("button", { name: "Create a candidate on this contract" })); expect(screen.getByRole("alert").textContent).toMatch(/Choose a contract/); expect(sent).toHaveLength(0);
    fireEvent.click(screen.getByRole("radio")); fireEvent.change(screen.getByLabelText("Entry premium"), { target: { value: "120" } }); fireEvent.change(screen.getByLabelText("Stop-loss premium"), { target: { value: "130" } }); fireEvent.change(screen.getByLabelText("Target premiums"), { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Create a candidate on this contract" }));
    await waitFor(() => expect(screen.getByText(/Not created/)).toBeTruthy());
    expect(screen.getByText(/mandatory stop-loss rule/)).toBeTruthy(); expect(screen.getByText(/not in the latest option-data press/)).toBeTruthy();
  });
  it("an unknown code is shown as it came, never hidden", () => { expect(choiceProblemText("something_new")).toBe("something new"); });
});
