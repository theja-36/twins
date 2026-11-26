// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScanNowBody, ScanNowRelay, WRITE_BODY_SCHEMAS, WRITE_RESPONSE_SCHEMAS } from "@/bff/schemas.approval";
import { matchWriteRoute } from "@/bff/allowlist";
import { violations } from "@/test/axe";
import { ScanNowPanel } from "./ScanNowPanel";

/** "Scan now": the button sends an empty request; the server decides who may press it and what is scanned. The panel reports the answer and reads back the latest scan exactly as recorded. */
const QUEUED = { status: "QUEUED", slot: "manual-2026-11-02T05:00Z", requestedAt: "2026-11-02T05:00:12.000Z", note: "One scan" };
const SCAN = { id: "00000000-0000-4000-8000-000000000050", kind: "TECHNICAL_UNIVERSE", slot: "manual-2026-11-02T05:00Z", status: "COMPLETED", dataSource: "LIVE", detectorVersion: "v1", universeSize: 2, candidates: 1, errorKind: null, skipped: [{ underlying: "BANKNIFTY", reason: "NO_SETUP" }, { underlying: "NIFTY", reason: "A_NEW_REASON", detail: "x" }], parameters: {}, startedAt: "2026-11-02T05:00:14.000Z", completedAt: "2026-11-02T05:00:15.000Z" } as never;
function serve(answer: { status: number; body: unknown }) {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: { method?: string; body?: string }) => { calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body) : null }); return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } }); }));
  return calls;
}
const show = (lastScan?: unknown) => render(<QueryClientProvider client={new QueryClient()}><ScanNowPanel lastScan={lastScan as never} /></QueryClientProvider>);
const refusal = (status: number, reason: string) => ({ status, body: { error: "X", message: "refused", reasons: [reason] } });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("scan now panel", () => {
  it("makes no request until the button is pressed, then sends an EMPTY body to the scan route and says the scan was requested", async () => {
    const calls = serve({ status: 200, body: ScanNowRelay.parse(QUEUED) }), { container } = show();
    expect(calls).toEqual([]); expect(screen.getByText("No scan has run yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Scan now" }));
    await waitFor(() => expect(screen.getByTestId("scan-now-result").textContent).toContain("Scan requested."));
    expect(calls).toHaveLength(1); expect(calls[0]).toMatchObject({ method: "POST", body: {} }); expect(calls[0]?.url).toMatch(/\/api\/session\/opportunities\/scans$/);
    expect(await violations(container)).toEqual([]);
  });
  it("a second request in the same minute is reported as already requested, not as a new scan", async () => {
    serve({ status: 200, body: { ...QUEUED, status: "ALREADY_REQUESTED" } }); show();
    fireEvent.click(screen.getByRole("button", { name: "Scan now" }));
    await waitFor(() => expect(screen.getByTestId("scan-now-result").textContent).toContain("A scan was already requested this minute."));
  });
  it.each([
    [403, "no_licensed_market_feed_for_this_account", "licensed to another account"], [409, "no_feed_owner", "No market feed owner is set on this server"],
    [503, "scanner_not_running", "The scanner is not running, so nothing was requested."], [503, "scan_queue_unavailable", "The scanner could not be reached. Nothing was requested."], [500, "something_new", "The scan could not be requested."],
  ])("a refusal (%i %s) is said in plain words and never shown as a success", async (status, reason, text) => {
    serve(refusal(status, reason)); show();
    fireEvent.click(screen.getByRole("button", { name: "Scan now" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain(text));
    expect(screen.queryByTestId("scan-now-result")).toBeNull();
  });
  it("reads back the latest scan as recorded: by hand or scheduled, its count, and why each instrument was passed over (an unknown reason is shown as written)", async () => {
    serve({ status: 200, body: QUEUED }); const { container } = show(SCAN);
    const t = screen.getByTestId("scan-latest").textContent ?? "";
    expect(t).toContain("requested by hand"); expect(t).toContain("Completed: 1 candidate from 2 instruments.");
    expect(t).toContain("BANKNIFTY: no setup found"); expect(t).toContain("NIFTY: a new reason"); expect(screen.queryByTestId("scan-evidence")).toBeNull(); // this scan recorded no evidence, so none is shown
    expect(await violations(container)).toEqual([]);
    cleanup(); show({ ...(SCAN as object), slot: "2026-11-02T05:00Z", status: "FAILED", errorKind: "NO_USABLE_DATA", candidates: 0, skipped: "not a list" });
    const f = screen.getByTestId("scan-latest").textContent ?? "";
    expect(f).toContain("scheduled"); expect(f).toContain("Failed. No usable price bars. Refresh your market feed, then scan again."); expect(f).not.toContain("passed over");
  });
});

describe("scan evidence on the panel", () => {
  it("shows the recorded figures for a screened-out setup under its reason, and says nothing is recalculated", async () => {
    serve({ status: 200, body: QUEUED });
    const skipped = [{ underlying: "NIFTY", reason: "REWARD_RISK_BELOW_MIN", detail: "BREAKOUT_LONG:BARRIER_TOO_CLOSE:1.39", evidence: { setup: { setup: "BREAKOUT_LONG", side: "BUY", entry: 25369.35, stop: 25292.21, targets: [25446.49, 25523.62, 25600.76], riskPerUnit: 77.14, volumeConfirmed: null }, rewardRisk: { minRewardRisk: 1.5, structuralRewardRisk: 1.39, targetRewardRisk: 2, barrier: { level: 25476.95, distanceR: 1.39, swingAt: "2026-11-17T08:30:00.000Z" } } } }];
    const { container } = show({ ...(SCAN as object), candidates: 0, skipped });
    const t = screen.getByTestId("scan-latest").textContent ?? "";
    expect(t).toContain("NIFTY: setup found, reward too small for the risk"); expect(t).toContain("Entry 25,369.35, stop-loss 25,292.21"); expect(t).toContain("That leaves 1.39 times the risk; the minimum is 1.5.");
    expect(t).toContain("Nothing here is recalculated, and none of it is a recommendation."); expect(screen.getAllByTestId("scan-evidence")).toHaveLength(1);
    expect(await violations(container)).toEqual([]);
  });
});

describe("scan now relay", () => {
  it("the body schema accepts only an empty object: a user, a universe or a slot is refused", () => {
    expect(ScanNowBody.safeParse({}).success).toBe(true);
    for (const bad of [{ universe: ["RELIANCE"] }, { slot: "manual-2026-11-02T05:00Z" }, { userId: "x" }, { accountId: "x" }]) expect(ScanNowBody.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    expect(WRITE_BODY_SCHEMAS["opportunities.scanNow"]).toBe(ScanNowBody); expect(WRITE_RESPONSE_SCHEMAS["opportunities.scanNow"]).toBe(ScanNowRelay);
  });
  it("the response schema accepts the two outcomes and a manual slot only", () => {
    expect(ScanNowRelay.safeParse(QUEUED).success).toBe(true); expect(ScanNowRelay.safeParse({ ...QUEUED, status: "ALREADY_REQUESTED" }).success).toBe(true);
    for (const bad of [{ ...QUEUED, status: "NO_SCANNER" }, { ...QUEUED, slot: "2026-11-02T05:00Z" }, { ...QUEUED, requestedAt: "today" }, { status: "QUEUED" }]) expect(ScanNowRelay.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
  it("the browser can reach the route by POST on its exact path, and no other path under it", () => {
    expect(matchWriteRoute("/opportunities/scans")?.entry.id).toBe("opportunities.scanNow");
    for (const p of ["/opportunities/scans/", "/opportunities/scans/now", "/opportunities/candidates", "/opportunities"]) expect(matchWriteRoute(p), p).toBeNull();
  });
});
