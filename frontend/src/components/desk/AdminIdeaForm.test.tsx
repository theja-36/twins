// @vitest-environment jsdom
/** Phase 7 step 9 (GR-04): the administrator's own idea. The form sends exactly the stated levels and thesis, nothing else; the server's refusal is explained in words. SYNTHETIC values. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminIdeaBody, AdminIdeaRelay } from "@/bff/schemas.adminIdea";
import { AdminIdeaForm, ideaProblemText } from "./AdminIdeaForm";
import { EvidenceBalancePanel } from "./EvidenceBalancePanel";

const NEW = "00000000-0000-4000-8000-0000000000cc";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function serve(r: { status: number; body: unknown }) {
  const sent: Array<{ url: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => { sent.push({ url, body: JSON.parse(init?.body ?? "null") }); return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } }); }));
  return sent;
}
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><AdminIdeaForm /></QueryClientProvider>);
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
function fill() {
  type("Instrument", "nifty"); type("Entry price", "24500"); type("Stop-loss", "24400"); type("Invalidation level", "24400"); type("What would prove it wrong", "a close below 24400");
  type("Targets", "24650, 24800"); type("Thesis", "Holds the breakout above the morning range with the trend up");
}

describe("an administrator's own idea", () => {
  it("sends the stated levels and thesis, upper-cased instrument, and links to the new candidate", async () => {
    const answer = { state: "CREATED", candidateId: NEW, origin: "ADMIN_IDEA", validationStatus: "UNVERIFIED", missingInformation: ["structureCheck"], structureChecked: false, structureReason: "the feed's bars are stale (12000 minutes after the last bar closed)", note: "A NEW candidate." };
    expect(AdminIdeaRelay.safeParse(answer).success).toBe(true);
    const sent = serve({ status: 200, body: answer }); wrap(); fill();
    fireEvent.click(screen.getByRole("button", { name: "Submit the idea" }));
    await screen.findByTestId("idea-created");
    expect(sent).toHaveLength(1); expect(sent[0]!.url).toBe("/api/session/admin/opportunities/ideas");
    expect(sent[0]!.body).toEqual({ underlying: "NIFTY", side: "BUY", entryKind: "at", entryLow: 24500, entryHigh: 24500, stopLoss: 24400, targets: [24650, 24800], invalidationPrice: 24400, invalidationCondition: "a close below 24400", thesis: "Holds the breakout above the morning range with the trend up", timeframe: "INTRADAY", ttlMinutes: 240 });
    expect(AdminIdeaBody.safeParse(sent[0]!.body).success).toBe(true);
    expect((screen.getByRole("link", { name: "Open it" }) as HTMLAnchorElement).getAttribute("href")).toBe(`/opportunities/${NEW}`);
    expect(screen.getByText(/The structure check could not run: the feed's bars are stale/)).toBeTruthy();
  });
  it("sends nothing with a missing thesis or bad numbers, and explains the server's refusal in words", async () => {
    const sent = serve({ status: 422, body: { error: "VALIDATION", message: "refused", reasons: ["stopLoss:NOT_PROTECTIVE", "rewardRisk:BELOW_1.5", "structure:BARRIER_TOO_CLOSE_AT_107.5"] } });
    wrap(); type("Instrument", "NIFTY");
    fireEvent.click(screen.getByRole("button", { name: "Submit the idea" }));
    expect(screen.getByRole("alert").textContent).toMatch(/Enter the entry, stop-loss/); expect(sent).toHaveLength(0);
    fill(); type("Thesis", "too short");
    fireEvent.click(screen.getByRole("button", { name: "Submit the idea" }));
    expect(screen.getByRole("alert").textContent).toMatch(/at least 20 characters/); expect(sent).toHaveLength(0);
    type("Thesis", "Holds the breakout above the morning range with the trend up");
    fireEvent.click(screen.getByRole("button", { name: "Submit the idea" }));
    const box = await screen.findByTestId("idea-refused");
    expect(box.textContent).toMatch(/below the entry for a buy/); expect(box.textContent).toMatch(/less than 1.5 times the risk/); expect(box.textContent).toMatch(/same structure check a scanner candidate must pass/);
    expect(ideaProblemText("targets:NOT_MOVING_AWAY")).toMatch(/further from the entry/);
  });
  it("the evidence panel shows supporting, contradicting and missing evidence as recorded, and nothing for a candidate without it", () => {
    const { container } = render(<EvidenceBalancePanel items={[{ kind: "setup" }]} />);
    expect(container.innerHTML).toBe(""); cleanup();
    render(<EvidenceBalancePanel items={[
      { kind: "evidence_balance", supporting: [{ code: "HTF_ALIGNED", points: 20, note: "the higher-timeframe trend agrees" }], contradicting: [{ code: "CORRELATED_OPPOSITE_SIDE", points: null, note: "BBB moves with it" }], neutral: [], missing: ["VOLUME_UNKNOWN"] },
      { kind: "levels", targets: [{ price: 102, justified: true, reason: "short of the swing" }, { price: 104, justified: false, reason: "beyond the opposing swing at 103.5" }], structuralLimit: { level: 103.5 } },
      { kind: "correlated_candidates", held: [{ underlying: "BBB", correlation: 0.93 }], activePeers: [], oppositeSide: [] },
    ]} />);
    expect(screen.getByTestId("ev-supporting").textContent).toMatch(/HTF_ALIGNED/); expect(screen.getByTestId("ev-contradicting").textContent).toMatch(/CORRELATED_OPPOSITE_SIDE/);
    expect(screen.getByTestId("ev-missing").textContent).toMatch(/VOLUME_UNKNOWN/); expect(screen.getByTestId("ev-levels").textContent).toMatch(/104: not kept \(beyond the opposing swing at 103.5\)/);
    expect(screen.getByTestId("ev-correlated").textContent).toMatch(/Held a weaker proposal on BBB \(correlation 0.93\)/);
    expect(screen.getByTestId("evidence-balance").textContent).toMatch(/not a verdict/);
  });
});
