// @vitest-environment jsdom
/**
 * Phase 9 step 32 (TG-10): the Message labels screen. The fetch double returns what the relay returns: the REAL route output (e2e/fixtures/messageLabels.sample.json, captured by
 * tests/integration/telegram/messageLabels.test.ts) parsed by the STRICT relay schemas; the writes are checked against the strict body schemas.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CreateSampleBody, CreateSampleRelay, LabelEvaluationRelay, LabelNextRelay, MessageLabelsRelay, RecordLabelBody, RecordLabelRelay } from "@/bff/schemas.messageLabels";
import { MessageLabelsScreen } from "./MessageLabelsScreen";
import { TG10_PILOT } from "@/api/messageLabelTypes";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
const S = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/messageLabels.sample.json"), "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const SID = S["list"].samples[0].id as string;
const P = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/messageLabels.pilot.sample.json"), "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
function serve(o: { next?: unknown; createStatus?: number; list?: unknown; evaluation?: unknown; createError?: unknown } = {}) {
  const posts: Array<{ url: string; body: unknown }> = [], gets: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const u = new URL(input, "http://x"), p = u.pathname.replace("/api/session", ""), json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)); posts.push({ url: p, body });
      if (p === "/admin/message-labels/samples") { CreateSampleBody.parse(body); return o.createStatus === 409 ? json(409, o.createError ?? { error: "CONFLICT", message: "no stored message with text in that window", reasons: ["no_messages"] }) : json(201, CreateSampleRelay.parse(S["created"])); }
      RecordLabelBody.parse(body); return json(201, RecordLabelRelay.parse({ status: "RECORDED", sampleId: SID, messageId: body.messageId }));
    }
    gets.push(p + u.search);
    if (p === "/admin/message-labels") return json(200, MessageLabelsRelay.parse(o.list ?? S["list"]));
    if (p.endsWith("/next")) return json(200, LabelNextRelay.parse(o.next ?? S["nextB"]));
    if (p.endsWith("/evaluation")) return json(200, LabelEvaluationRelay.parse(o.evaluation ?? S["evaluation"]));
    return json(404, { error: "NOT_FOUND", message: "x" });
  }));
  return { posts, gets };
}
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MessageLabelsScreen /></QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Message labels (TG-10)", () => {
  it("lists the samples, labels BLIND (the message only, never the rules' type) and records the chosen label", async () => {
    const { posts } = serve(); mount();
    const t = await screen.findByRole("table", { name: "Label samples" }); expect(within(t).getByText(S["list"].samples[0].seed)).toBeTruthy();
    fireEvent.click(within(t).getByRole("button", { name: `Label sample ${S["list"].samples[0].seed}` }));
    const panel = await screen.findByTestId("labels-next"), text = await within(panel).findByTestId("labels-text");
    expect(text.textContent).toBe(S["nextB"].next.text); expect(panel.textContent).not.toMatch(/COMMENTARY|UNCLASSIFIED|rules said/); // blind: only plain-language choices, no rule result
    const group = within(panel).getByRole("group", { name: "What is this message?" }); expect(within(group).getAllByRole("button")).toHaveLength(8);
    fireEvent.change(within(panel).getByLabelText("Note (optional)"), { target: { value: "looks like chatter" } });
    fireEvent.click(within(group).getByRole("button", { name: "Commentary, no call" }));
    await vi.waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ url: `/admin/message-labels/samples/${SID}/labels`, body: { messageId: S["nextB"].next.messageId, label: "COMMENTARY", note: "looks like chatter" } });
  });
  it("draws a sample with the owner's size, window and seed; an empty window says so", async () => {
    const a = serve(); mount(); await screen.findByRole("table", { name: "Label samples" });
    fireEvent.change(screen.getByLabelText("Messages"), { target: { value: "150" } }); fireEvent.change(screen.getByLabelText("From the last (days)"), { target: { value: "14" } }); fireEvent.change(screen.getByLabelText("Seed"), { target: { value: "owner-pick" } });
    fireEvent.click(screen.getByRole("button", { name: "Draw sample" })); await vi.waitFor(() => expect(a.posts).toHaveLength(1)); expect(a.posts[0]).toEqual({ url: "/admin/message-labels/samples", body: { size: 150, days: 14, seed: "owner-pick" } });
    cleanup(); vi.unstubAllGlobals(); serve({ createStatus: 409 }); mount(); await screen.findByRole("table", { name: "Label samples" });
    fireEvent.click(screen.getByRole("button", { name: "Draw sample" })); expect((await screen.findByTestId("labels-draw-error")).textContent).toBe("No stored message with text in that window: nothing to sample.");
  });
  it("the evaluation: agreement with its interval, abstention, labellers, per type; a small sample is not read as evidence", async () => {
    serve(); mount(); const t = await screen.findByRole("table", { name: "Label samples" });
    fireEvent.click(within(t).getByRole("button", { name: `Evaluate sample ${S["list"].samples[0].seed}` }));
    const ev = await screen.findByTestId("labels-evaluation"), e = S["evaluation"].evaluation;
    expect((await within(ev).findByTestId("labels-agreement")).textContent).toMatch(new RegExp(`^${e.agreement.correct} of ${e.agreement.n} \\(`)); expect(ev.textContent).toMatch(/95% interval/);
    expect(within(ev).getByTestId("labels-sample-note").textContent).toMatch(/is fewer than 100: these figures are shown, not read as evidence/);
    expect(within(ev).getByRole("table", { name: "Per type" })).toBeTruthy(); expect(ev.textContent).toMatch(/kappa/);
  });
  it("every message labelled: the panel says so", async () => {
    serve({ next: { ...S["next"], next: null } }); mount(); const t = await screen.findByRole("table", { name: "Label samples" });
    fireEvent.click(within(t).getByRole("button", { name: `Label sample ${S["list"].samples[0].seed}` })); expect((await screen.findByTestId("labels-done")).textContent).toMatch(/every message of this sample/);
  });
});

describe("the TG-10 pilot (step 35)", () => {
  const pilotList = P["list"], pilotSample = pilotList.samples[0];
  it("Prepare the TG-10 pilot posts exactly the owner's pilot: all messages stored by the pin, PILOT, expect the count, agreement set 50", async () => {
    const { posts } = serve(); mount(); await screen.findByRole("table", { name: "Label samples" });
    expect(screen.getByTestId("labels-pilot").textContent).toMatch(/exactly 97, or nothing is drawn/);
    fireEvent.click(screen.getByRole("button", { name: "Prepare the TG-10 pilot" })); await vi.waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ url: "/admin/message-labels/samples", body: { size: 97, seed: "tg10-pilot-20261128", days: 30, kind: "PILOT", asOf: "2026-11-28T08:54:00.000Z", expect: 97, agreementSet: 50 } });
    expect(TG10_PILOT.expect).toBe(97);
  });
  it("a changed window refuses the draw and says so; once drawn, the pilot is not offered again (test-only variant: the captured pilot with the owner's seed)", async () => {
    serve({ createStatus: 409, createError: { error: "CONFLICT", message: "the window does not hold exactly the expected messages: nothing was drawn", reasons: ["population_changed", "expected: 97", "found: 96"] } }); mount(); await screen.findByRole("table", { name: "Label samples" });
    fireEvent.click(screen.getByRole("button", { name: "Prepare the TG-10 pilot" })); expect((await screen.findByTestId("labels-draw-error")).textContent).toBe("Not drawn: the window no longer holds exactly the pilot's messages (expected: 97, found: 96).");
    cleanup(); vi.unstubAllGlobals(); serve({ list: { ...pilotList, samples: [{ ...pilotSample, seed: TG10_PILOT.seed }] } }); mount();
    expect((await screen.findByTestId("labels-pilot-drawn")).textContent).toMatch(/The pilot is drawn/); expect(screen.queryByRole("button", { name: "Prepare the TG-10 pilot" })).toBeNull();
    expect(screen.getByTestId("labels-pilot-badge").textContent).toBe("PILOT · PRELIMINARY");
  });
  it("the second labeller reads only the agreement set; the evaluation is marked preliminary and never offered as evidence", async () => {
    const { gets } = serve({ list: pilotList, evaluation: P["evaluation"], next: { sample: { id: pilotSample.id, size: 12, labelledByMe: 5, kind: "PILOT", agreementSet: 5 }, labels: S["nextB"].labels, next: null } }); mount();
    const t = await screen.findByRole("table", { name: "Label samples" });
    fireEvent.click(within(t).getByRole("button", { name: `Label the agreement set of sample ${pilotSample.seed}` }));
    expect((await screen.findByTestId("labels-done")).textContent).toBe("You have labelled every message of the agreement set (the first 5).");
    expect(gets).toContain(`/admin/message-labels/samples/${pilotSample.id}/next?set=agreement`);
    fireEvent.click(within(t).getByRole("button", { name: `Evaluate sample ${pilotSample.seed}` }));
    expect((await screen.findByTestId("labels-preliminary")).textContent).toMatch(/never read as accuracy evidence/); expect(screen.queryByTestId("labels-sample-note")).toBeNull();
  });
});
