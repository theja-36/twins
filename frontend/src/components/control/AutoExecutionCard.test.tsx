// @vitest-environment jsdom
/** Phase 10 step 42 (0100): the trader's own automatic paper trading card. Off by default; turning it on needs the explicit acknowledgement; a write carries exactly the rule and the version shown; PAPER is always shown. SYNTHETIC values. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AutoExecutionRelay, SetAutoExecutionBody, SetAutoExecutionRelay } from "@/bff/schemas.autoRules";
import { AutoExecutionCard, AutoExecutionSummary } from "./AutoExecutionCard";

const NONE = { version: "auto-execution-v1", mode: "PAPER", current: null, usedToday: 0, notes: ["Paper only: no real money is ever traded."] };
const RULE = { version: 2, enabled: true, minStrength: 85, maxTradesPerDay: 3, createdAt: "2031-01-06T04:00:00.000Z" };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
/** `after`: what the read returns once a rule was saved (the new version: the form starts afresh, the confirmation must stay). */
function serve(get: { status: number; body: unknown }, post?: { status: number; body: unknown }, after?: { status: number; body: unknown }) {
  const sent: Array<{ url: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const r = init?.method === "POST" ? (sent.push({ url, body: JSON.parse(init.body ?? "null") }), post!) : sent.length && after ? after : get;
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  }));
  return sent;
}
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><AutoExecutionCard /></QueryClientProvider>);

describe("the trader's automatic paper trading", () => {
  it("off by default; turning it on needs the acknowledgement and sends exactly the rule with the version seen (0)", async () => {
    expect(AutoExecutionRelay.safeParse(NONE).success).toBe(true);
    const answer = { rule: { ...RULE, version: 1 }, mode: "PAPER" }; expect(SetAutoExecutionRelay.safeParse(answer).success).toBe(true);
    const sent = serve({ status: 200, body: NONE }, { status: 200, body: answer }, { status: 200, body: { ...NONE, current: answer.rule } }); wrap();
    const card = await screen.findByTestId("auto-exec");
    expect(card.textContent).toMatch(/Off: you approve each signal/); expect(card.textContent).toMatch(/PAPER/); expect(card.textContent).toMatch(/Used today0/);
    fireEvent.click(screen.getByTestId("auto-exec-on"));
    const save = screen.getByRole("button", { name: "Save and turn on" }) as HTMLButtonElement; expect(save.disabled).toBe(true); // the acknowledgement is missing
    fireEvent.click(screen.getByTestId("auto-exec-confirm")); expect(save.disabled).toBe(false); fireEvent.click(save);
    expect((await screen.findByTestId("auto-exec-saved")).textContent).toMatch(/on at 85 and above, at most 3 a day \(version 1\)/);
    expect(sent).toEqual([{ url: "/api/session/auto-execution", body: { enabled: true, minStrength: 85, maxTradesPerDay: 3, expectedVersion: 0 } }]);
    await waitFor(() => expect(card.textContent).toMatch(/On, strength 85 and above/)); // the read refreshed to version 1 and the form started afresh...
    expect(screen.getByTestId("auto-exec-saved").textContent).toMatch(/version 1/); // ...and the confirmation is still shown
    expect(SetAutoExecutionBody.safeParse(sent[0]!.body).success).toBe(true);
  });
  it("on: shows the rule in force and today's use; turning it off needs no acknowledgement and carries the version shown; a daily limit above 20 cannot be sent", async () => {
    const on = { ...NONE, current: RULE, usedToday: 2 }; expect(AutoExecutionRelay.safeParse(on).success).toBe(true);
    const sent = serve({ status: 200, body: on }, { status: 200, body: { rule: { ...RULE, version: 3, enabled: false }, mode: "PAPER" } }); wrap();
    const card = await screen.findByTestId("auto-exec");
    expect(card.textContent).toMatch(/On, strength 85 and above/); expect(card.textContent).toMatch(/3 a day/); expect(card.textContent).toMatch(/Used today2/);
    fireEvent.change(screen.getByLabelText("Most automatic trades in a day (1-20)"), { target: { value: "21" } });
    fireEvent.click(screen.getByTestId("auto-exec-confirm"));
    expect((screen.getByRole("button", { name: "Save and turn on" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Most automatic trades in a day (1-20)"), { target: { value: "3" } });
    fireEvent.click(screen.getByTestId("auto-exec-on")); // off
    fireEvent.click(screen.getByRole("button", { name: "Save (off)" }));
    expect((await screen.findByTestId("auto-exec-saved")).textContent).toMatch(/off \(version 3\)/);
    expect(sent.map((x) => x.body)).toEqual([{ enabled: false, minStrength: 85, maxTradesPerDay: 3, expectedVersion: 2 }]);
  });
  it("Settings shows the rule in force and where to change it, with no form", async () => {
    serve({ status: 200, body: { ...NONE, current: RULE, usedToday: 1 } });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AutoExecutionSummary /></QueryClientProvider>);
    const s = await screen.findByTestId("auto-exec-summary"); expect(s.textContent).toMatch(/On, strength 85 and above/); expect(s.textContent).toMatch(/Used today1/);
    expect(screen.getByRole("link", { name: "Change it on Capital & Risk" }).getAttribute("href")).toBe("/capital-risk#cr-a"); expect(screen.queryByRole("button")).toBeNull();
  });
  it("a refused read is said in words", async () => {
    serve({ status: 500, body: { error: "INTERNAL", message: "x" } }); wrap();
    expect((await screen.findByText("Your automatic trading rule could not be loaded.")).textContent).toBeTruthy();
  });
});
