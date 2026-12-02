// @vitest-environment jsdom
/** R3 Operations Centre. The fetch double returns what the relay returns: the REAL API output parsed by the STRICT relay schemas (e2e/fixtures/ops.sample.json; test-only variants are marked there). */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { OPS_RELAY_SCHEMAS, ReconcileBody } from "@/bff/schemas.ops";
import { OperationsCentreScreen } from "./OperationsCentreScreen";

const F = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/ops.sample.json"), "utf8")) as { real: Record<string, unknown>; variants: Record<string, unknown> };
type Over = Partial<Record<string, unknown>> & { status?: Record<string, number>; post?: (body: unknown) => [number, unknown] };
const posts: unknown[] = [];
function serve(o: Over = {}) {
  const f = vi.fn(async (input: string, init?: RequestInit) => {
    const p = new URL(input, "http://x").pathname.replace("/api/session/admin/operations/", ""), json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    if (init?.method === "POST") { const body = JSON.parse(String(init.body)); posts.push(body); const [s, b] = o.post ? o.post(body) : [201, { result: "RECORDED" }]; return json(s, b); }
    for (const [k, s] of Object.entries(o.status ?? {})) if (p === k) return json(s, { error: s === 403 ? "FORBIDDEN" : s === 503 ? "DEPENDENCY_UNAVAILABLE" : "INTERNAL", message: "x" });
    const key = p === "reservations" || p === "reconciliations" ? p : p;
    const schema = (OPS_RELAY_SCHEMAS as Record<string, { parse: (x: unknown) => unknown }>)[`admin.operations.${key}`];
    if (!schema) return json(404, { error: "NOT_FOUND", message: "x" });
    return json(200, schema.parse(o[key] ?? F.real[key]));
  });
  vi.stubGlobal("fetch", f); return f;
}
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><OperationsCentreScreen /></QueryClientProvider>);
const tab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));
beforeAll(() => { HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); }; HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); }; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); posts.length = 0; });

describe("Operations Centre: states", () => {
  it("the real fixtures pass the strict relay schemas (the same parse the BFF performs)", () => {
    for (const [k, v] of Object.entries(F.real)) if (k !== "reconcile") expect(() => (OPS_RELAY_SCHEMAS as Record<string, { parse: (x: unknown) => unknown }>)[`admin.operations.${k}`]!.parse(v), k).not.toThrow();
    for (const k of ["overviewHealthy", "overviewFailed"]) expect(() => OPS_RELAY_SCHEMAS["admin.operations.overview"].parse(F.variants[k])).not.toThrow();
  });
  it("LOADING then the overview tiles with their states; overall is the worst tile", async () => {
    serve(); mount();
    expect(screen.getByRole("status")).toBeTruthy(); // the skeleton
    const tiles = await screen.findAllByRole("button", { name: /API|Database|Redis|Workers|Queues|Scheduler|Uncertain spend|Alerts|Backups/ });
    expect(tiles.length).toBeGreaterThanOrEqual(9);
    const states = [...document.querySelectorAll("[data-ops-state]")].map((e) => e.getAttribute("data-ops-state"));
    expect(states).toContain("DEGRADED");
  });
  it("HEALTHY and FAILED overviews say so; UNKNOWN is never shown as healthy", async () => {
    serve({ overview: F.variants["overviewHealthy"] }); mount();
    await screen.findByText("Uncertain spend"); expect([...document.querySelectorAll("[data-ops-state]")].every((e) => e.getAttribute("data-ops-state") === "HEALTHY")).toBe(true); cleanup();
    serve({ overview: F.variants["overviewFailed"] }); mount();
    await screen.findByText("Uncertain spend");
    const st = [...document.querySelectorAll("[data-ops-state]")].map((e) => e.getAttribute("data-ops-state")); expect(st).toContain("FAILED"); expect(st).toContain("UNKNOWN");
    expect(screen.getAllByText("Unknown").length).toBeGreaterThan(0);
  });
  it("PERMISSION DENIED (403) and UNAVAILABLE (503) are explained, never rendered as data", async () => {
    serve({ status: { overview: 403 } }); mount(); expect(await screen.findByText("Not available to you")).toBeTruthy(); expect(screen.getByText(/Only an administrator/)).toBeTruthy(); cleanup();
    serve({ status: { overview: 503 } }); mount(); expect(await screen.findByText(/could not be read right now/)).toBeTruthy();
  });
  it("STALE: a failed refresh keeps the last data under a STALE banner", async () => {
    let fail = false; const f = serve(); f.mockImplementation(async (input: string) => {
      if (fail) return new Response(JSON.stringify({ error: "INTERNAL", message: "x" }), { status: 500, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify(OPS_RELAY_SCHEMAS["admin.operations.overview"].parse(F.real["overview"])), { status: 200, headers: { "content-type": "application/json" } }); void input;
    });
    mount(); await screen.findByText("Uncertain spend"); fail = true;
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("STALE")).toBeTruthy(); expect(screen.getByText("Uncertain spend")).toBeTruthy();
  });
  it("EMPTY worklist says nothing is uncertain; no scheduler heartbeat is UNKNOWN with an explanation", async () => {
    serve({ reservations: F.variants["reservationsEmpty"], scheduler: F.variants["schedulerNoHeartbeat"] }); mount();
    tab("Uncertain reservations"); expect(await screen.findByText(/Nothing is uncertain/)).toBeTruthy();
    tab("Scheduler"); expect(await screen.findByText(/No scheduler heartbeat has been recorded, so no schedule can be evaluated/)).toBeTruthy();
    expect(document.querySelector("[data-ops-state='UNKNOWN']")).toBeTruthy();
  });
  it("DEGRADED worker shows its reasons; every section renders from real output", async () => {
    serve({ workers: F.variants["workersDegraded"] }); mount();
    tab("Queues & workers"); expect(await screen.findByText(/LOOP_STALLED:management/)).toBeTruthy();
    for (const [t, text] of [["API", /Requests by route template/], ["Database", /Connection pools/], ["Redis", /Redis clients/], ["Scheduler", /catch-up policy/], ["Providers", /authentication and ingestion are separate/], ["AI & Apify usage", /never shown as actual/], ["Alerts", /in-app; external delivery/], ["Job history", /Scheduled runs/], ["Recovery & reconciliation", /Backup evidence/], ["Audit", /Operations audit events/]] as const) {
      tab(t); expect((await screen.findAllByText(text)).length, t).toBeGreaterThan(0);
    }
  });
  it("D-1: earlier instances a later start replaced are folded away as history, said to be outside the health, and never listed as failing processes", async () => {
    serve({ workers: F.variants["workersWithPrevious"] }); mount();
    tab("Queues & workers");
    const fold = await screen.findByTestId("ops-previous-instances");
    expect(fold.textContent).toMatch(/Earlier instances: 46 \(replaced by a later start; not counted in the health\)/);
    expect(fold.textContent).toMatch(/No final heartbeat \(a crash, a kill or a reboot\)/); expect(fold.textContent).toMatch(/Stopped cleanly/);
    expect(fold.hasAttribute("open")).toBe(false);
    cleanup(); serve(); mount(); tab("Queues & workers"); await screen.findAllByText(/Processes \(own heartbeat\)/);
    expect(screen.queryByTestId("ops-previous-instances")).toBeNull(); // an API from before the fix sends no `previous`: nothing is invented
  });
  it("backup claims are shown exactly as the evidence allows", async () => {
    serve(); mount(); tab("Recovery & reconciliation");
    await screen.findByText(/Backup evidence/);
    expect(screen.getByText("VERIFIED OFFHOST")).toBeTruthy(); expect(screen.getAllByText("FAILED").length).toBeGreaterThan(0); // the real capture has a failed restore drill
  });
  it("GR-11: the end-to-end canary shows its last result, the stage it failed at and every stage; a stale pass, a run never made and no status directory are never shown as healthy", async () => {
    serve(); mount(); tab("Recovery & reconciliation");
    expect((await screen.findByTestId("canary-state")).textContent).toBe("Failed");
    expect(screen.getByTestId("canary-failure").textContent).toMatch(/Failed at paper_execution: execution refused: price_stale/);
    const table = screen.getByRole("table", { name: /Stages, in order/ }); expect(within(table).getAllByRole("row")).toHaveLength(14); // a header and the thirteen stages
    expect(within(table).getAllByText("Not reached").length).toBe(2);
    expect(screen.getByText(/isolated database/)).toBeTruthy();
    const real = F.real["canary"] as Record<string, unknown>;
    for (const [v, text, ops] of [[{ ...real, state: "STALE", opsState: "STALE", failure: null }, "Passed, but too long ago", "STALE"], [{ asOf: real["asOf"], state: "NEVER_RUN", opsState: "UNKNOWN", note: "n" }, "Never run", "UNKNOWN"], [{ asOf: real["asOf"], state: "NOT_CONFIGURED", opsState: "UNKNOWN", note: "n" }, "No status directory", "UNKNOWN"]] as const) {
      cleanup(); serve({ canary: v }); mount(); tab("Recovery & reconciliation");
      expect((await screen.findByTestId("canary-state")).textContent).toBe(text);
      expect(document.querySelector("section[aria-labelledby='ops-canary'] [data-ops-state]")?.getAttribute("data-ops-state")).toBe(ops); // the frame's own health badge
    }
  });
  it("step 22 (TG-14/TG-15): Telegram capture shows the run of ids not stored, the late message and each method's blind spots; nothing stored is never shown as healthy", async () => {
    serve(); mount(); tab("Providers");
    const frame = (await screen.findByText("Telegram capture coverage")).closest("section")!;
    expect((await within(frame).findByTestId("capture-state")).textContent).toBe("Ids not stored; captured late");
    expect(frame.querySelector("[data-ops-state]")?.getAttribute("data-ops-state")).toBe("DEGRADED");
    const runs = within(frame).getByRole("table", { name: /Runs of message ids not stored/ }); expect(within(runs).getByText("7005 and 7031")).toBeTruthy(); expect(within(runs).getByText("25")).toBeTruthy(); // the captured real run: 7006..7030
    const ch = within(frame).getByRole("table", { name: "Channels" }); expect(within(ch).getByText(/1\.0 s \/ 15\.0 min \/ 15\.0 min over 10 live message\(s\)/)).toBeTruthy();
    expect(within(frame).getByRole("table", { name: /What each capture method holds, and cannot see/ }).textContent).toMatch(/only while the capture client is connected/);
    expect(within(frame).getByTestId("capture-policy").textContent).toMatch(/20 or more message ids in a row that are not stored.*more than 300 s after its own time/);
    expect(within(frame).getByTestId("capture-notes").textContent).toMatch(/messages without text and service messages are not stored/);
    // step 27 (CL-01 / TG-10): what the channel posted, by type, from the captured real output, and the one message the rules could not type, for a person
    const types = within(frame).getByRole("table", { name: "What each channel posted, by type" }); expect(within(types).getByText(/newest 11 of the window/)).toBeTruthy(); expect(within(types).getByTestId("capture-unclassified").textContent).toBe("1");
    const look = within(frame).getByRole("table", { name: /Messages a person should look at/ }); expect(within(look).getByText("the parser found it ambiguous")).toBeTruthy(); expect(within(look).getAllByRole("row")).toHaveLength(2); // a header and the one message
    const real = F.real["capture"] as { channels: Array<Record<string, unknown>> }, c0 = real.channels[0]!;
    cleanup(); serve({ capture: { ...real, channels: [{ ...c0, sourceId: null, state: "NOTHING_STORED", spans: [], sequence: { stored: 0, lowestId: null, highestId: null, missing: 0, deletedObserved: 0, unexplained: 0, gapCount: 0, alertGaps: 0, gaps: [] }, delay: { ...(c0["delay"] as object), measured: 0, p50Seconds: null, p95Seconds: null, maxSeconds: null, overBudget: 0, queueP95Seconds: null, worst: [] }, notes: ["This ACTIVE channel has never had a message stored. That is not evidence that it posted nothing: capture may not have reached it."] }] } }); mount(); tab("Providers");
    const f2 = (await screen.findByText("Telegram capture coverage")).closest("section")!;
    expect((await within(f2).findByTestId("capture-state")).textContent).toBe("Nothing stored"); expect(f2.querySelector("[data-ops-state]")?.getAttribute("data-ops-state")).toBe("UNKNOWN"); // silence is never "healthy"
    expect(within(f2).getByText(/not evidence that it posted nothing/)).toBeTruthy(); expect(within(f2).queryByRole("table", { name: /Runs of message ids/ })).toBeNull();
    cleanup(); serve({ capture: { ...real, channels: [] } }); mount(); tab("Providers"); expect(await screen.findByText(/No channel has a message stored in the window and no channel is ACTIVE/)).toBeTruthy();
  });
  it("GR-11: the overview has a canary tile with the canary's state", async () => {
    serve(); mount();
    const tile = await screen.findByRole("button", { name: /End-to-end canary/ });
    expect(within(tile).getByText("Failed")).toBeTruthy();
  });
  it("step 45: the overview has a host-disk tile with the free space and its state; an unreadable reading is UNKNOWN, never healthy; an API from before step 45 has no such tile", async () => {
    expect((F.real["overview"] as { tiles: Record<string, unknown> }).tiles["host"]).toBeUndefined(); // captured before step 45: the schema must still accept it
    serve(); mount(); await screen.findByRole("button", { name: /End-to-end canary/ }); expect(screen.queryByRole("button", { name: /Host disk/ })).toBeNull(); cleanup();
    serve({ overview: F.variants["overviewFailed"] }); mount();
    const critical = await screen.findByRole("button", { name: /Host disk/ });
    expect(within(critical).getByTestId("host-disk").textContent).toBe("3.4 GiB free of 228.0 GiB (1.5%) · critically low"); expect(critical.querySelector("[data-ops-state]")?.getAttribute("data-ops-state")).toBe("FAILED"); cleanup();
    serve({ overview: F.variants["overviewHealthy"] }); mount();
    const ok = await screen.findByRole("button", { name: /Host disk/ });
    expect(within(ok).getByTestId("host-disk").textContent).toBe("100.0 GiB free of 228.0 GiB (43.9%)"); expect(ok.querySelector("[data-ops-state]")?.getAttribute("data-ops-state")).toBe("HEALTHY"); cleanup();
    const healthy = F.variants["overviewHealthy"] as { tiles: Record<string, unknown> };
    serve({ overview: { ...healthy, overall: "DEGRADED", tiles: { ...healthy.tiles, host: { state: "DEGRADED", level: "WARN", freeBytes: 17179869184, totalBytes: 244813135872, freePercent: 7, policyVersion: "host-disk-policy-v1" } } } }); mount();
    expect(within(await screen.findByRole("button", { name: /Host disk/ })).getByTestId("host-disk").textContent).toBe("16.0 GiB free of 228.0 GiB (7%) · low"); cleanup();
    serve({ overview: { ...healthy, overall: "UNKNOWN", tiles: { ...healthy.tiles, host: { state: "UNKNOWN", level: "UNKNOWN", freeBytes: null, totalBytes: null, freePercent: null, policyVersion: "host-disk-policy-v1" } } } }); mount();
    const unknown = await screen.findByRole("button", { name: /Host disk/ });
    expect(within(unknown).getByTestId("host-disk").textContent).toBe("Free space could not be read"); expect(unknown.querySelector("[data-ops-state]")?.getAttribute("data-ops-state")).toBe("UNKNOWN");
    // the relay refuses a host tile that is not the declared shape (a path, a wrong level)
    expect(() => OPS_RELAY_SCHEMAS["admin.operations.overview"].parse({ ...healthy, tiles: { ...healthy.tiles, host: { state: "HEALTHY", level: "FINE", freeBytes: 1, totalBytes: 2, freePercent: 50, policyVersion: "v" } } })).toThrow();
    expect((OPS_RELAY_SCHEMAS["admin.operations.overview"].parse({ ...healthy, tiles: { ...healthy.tiles, host: { ...(healthy.tiles["host"] as object), path: "/Users/someone/.twins-local" } } }) as { tiles: { host?: Record<string, unknown> } }).tiles.host?.["path"]).toBeUndefined();
  });
  it("tabs are a keyboard tablist (arrows, Home, End) with one tab stop", async () => {
    serve(); mount(); const first = screen.getByRole("tab", { name: "Overview" }); first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" }); expect(screen.getByRole("tab", { name: "API" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(screen.getByRole("tab", { name: "API" }), { key: "End" }); expect(screen.getByRole("tab", { name: "Audit" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getAllByRole("tab").filter((t) => t.getAttribute("tabindex") === "0")).toHaveLength(1);
  });
});

describe("Operations Centre: reconciliation", () => {
  const open = async (category: string) => {
    mount(); tab("Uncertain reservations");
    const table = await screen.findByRole("table", { name: /Uncertain AI and Apify reservations/ });
    const row = within(table).getAllByRole("row").find((r) => r.textContent?.includes(category.replace(/_/g, " ")))!;
    fireEvent.click(within(row).getByRole("button", { name: "Reconcile…" }));
    return screen.getByRole("dialog");
  };
  it("the record button stays disabled until amount, evidence, reason and the typed confirmation are valid; the body sent is the strict one", async () => {
    serve(); const d = await open("AI_UNCERTAIN_COST");
    fireEvent.click(within(d).getByLabelText(/Settle on the provider-reported cost/));
    const btn = within(d).getByRole("button", { name: "Record decision" }); expect((btn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(d).getByLabelText(/Provider-reported amount/), { target: { value: "0.5" } }); // above the 0.3 at stake
    fireEvent.change(within(d).getByLabelText(/Evidence reference/), { target: { value: "openai:usage:2026-11-15" } });
    fireEvent.change(within(d).getByLabelText(/Reason/), { target: { value: "usage export checked for this run" } });
    fireEvent.change(within(d).getByLabelText(/to confirm/), { target: { value: "RECONCILE" } });
    expect((btn as HTMLButtonElement).disabled).toBe(true); expect(within(d).getByText(/Enter the provider-reported amount \(0 to \$0.3000\)/)).toBeTruthy();
    fireEvent.change(within(d).getByLabelText(/Provider-reported amount/), { target: { value: "0.12" } });
    expect((btn as HTMLButtonElement).disabled).toBe(false); fireEvent.click(btn);
    expect(await within(d).findByText("Recorded.")).toBeTruthy();
    expect(posts).toHaveLength(1); const body = ReconcileBody.parse(posts[0]);
    expect(body).toMatchObject({ kind: "AI", decision: "SETTLE_ACTUAL", amountUsd: 0.12, evidenceKind: "PROVIDER_USAGE_REPORT", confirm: "RECONCILE" }); expect(body.idempotencyKey).toMatch(/^ops-/);
  });
  it("a refusal from the database door is explained in plain words; nothing is shown as recorded", async () => {
    serve({ post: () => [422, { error: "VALIDATION", message: "the reconciliation was refused", reasons: ["PROVIDER_RUN_EXISTS"] }] });
    const d = await open("NEWS_START_UNCERTAIN");
    fireEvent.click(within(d).getByLabelText(/Release: the provider confirms/));
    fireEvent.change(within(d).getByLabelText(/Evidence reference/), { target: { value: "apify:console:none" } });
    fireEvent.change(within(d).getByLabelText(/Reason/), { target: { value: "the provider console shows no run" } });
    fireEvent.change(within(d).getByLabelText(/to confirm/), { target: { value: "RECONCILE" } });
    fireEvent.click(within(d).getByRole("button", { name: "Record decision" }));
    expect(await within(d).findByRole("alert")).toBeTruthy(); expect(within(d).getByText(/can never be released as 'not started'/)).toBeTruthy(); expect(within(d).queryByText("Recorded.")).toBeNull();
  });
  it("a started Apify run offers no 'release as not started' decision at all; escalation needs no evidence or amount", async () => {
    serve(); const d = await open("NEWS_RUN_UNSETTLED");
    expect(within(d).queryByLabelText(/Release: the provider confirms/)).toBeNull();
    fireEvent.click(within(d).getByLabelText(/Escalate/));
    fireEvent.change(within(d).getByLabelText(/Evidence kind/), { target: { value: "NONE" } });
    expect(within(d).queryByLabelText(/Evidence reference/)).toBeNull(); expect(within(d).queryByLabelText(/Provider-reported amount/)).toBeNull();
    fireEvent.change(within(d).getByLabelText(/Reason/), { target: { value: "waiting for the usage export" } }); fireEvent.change(within(d).getByLabelText(/to confirm/), { target: { value: "RECONCILE" } });
    fireEvent.click(within(d).getByRole("button", { name: "Record decision" }));
    await waitFor(() => expect(posts).toHaveLength(1)); expect(ReconcileBody.parse(posts[0])).toMatchObject({ decision: "ESCALATE", evidenceKind: "NONE", evidenceRef: "none" }); expect((posts[0] as Record<string, unknown>)["amountUsd"]).toBeUndefined();
  });
  it("no owner identity is shown: only the 12-hex pseudonym", async () => {
    serve(); mount(); tab("Uncertain reservations"); await screen.findByRole("table", { name: /Uncertain AI and Apify reservations/ });
    const text = document.body.textContent ?? ""; expect(text).not.toMatch(/@[a-z0-9.-]+\.(example|invalid)/); expect(text).toMatch(/[0-9a-f]{12}/);
  });
});
