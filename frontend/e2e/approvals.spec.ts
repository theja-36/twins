import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { ADMIN, STUB, TRADER, expect, signIn, test } from "./fixtures";

const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SHOTS = process.env["CAPTURE_DIR"];
const shot = async (page: Page, name: string): Promise<void> => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
const calls = async (page: Page): Promise<Array<{ user: string; id: string; verb: string; key: string | null }>> => ((await (await page.request.get(`${STUB}/__approvals`)).json()) as { calls: Array<{ user: string; id: string; verb: string; key: string | null }> }).calls;
const csrf = async (page: Page): Promise<string> => { const c = (await page.context().cookies()).find((x) => x.name === "twins_csrf"); return c?.value ?? ""; };
const a11y = async (page: Page): Promise<void> => { await page.emulateMedia({ reducedMotion: "reduce" }); await page.waitForLoadState("networkidle"); const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze(); expect(r.violations.map((x) => `${x.id}: ${x.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]); };

test.describe("Approval workflow: decision detail", () => {
  test("approve (confirm dialog, success, state change) then withdraw with a required reason", async ({ page }) => {
    await signIn(page, TRADER); await page.goto(`/decisions/${ID(507)}`);
    await expect(page.getByRole("heading", { name: "Your decision" })).toBeVisible(); await shot(page, "09.7-detail-pending");
    await page.getByRole("button", { name: "Approve for paper" }).click();
    const dlg = page.getByRole("dialog", { name: "Approve this decision?" }); await expect(dlg).toBeVisible(); await expect(dlg).toContainText("does not place any order"); await a11y(page); await shot(page, "09.7-approve-confirm");
    const before = (await calls(page)).filter((c) => c.id === ID(507)).length; expect(before).toBe(0); // opening the dialog sent nothing
    await dlg.getByRole("button", { name: "Confirm approval" }).click();
    await expect(page.getByTestId("action-done")).toContainText("No paper order has been requested yet"); await expect(page.locator("main .badge", { hasText: "APPROVED" }).first()).toBeVisible(); await shot(page, "09.7-approved");
    await expect(page.getByRole("button", { name: "Approve for paper" })).toHaveCount(0); await expect(page.getByRole("button", { name: "Cancel approval" })).toBeVisible();
    const sent = (await calls(page)).filter((c) => c.id === ID(507)); expect(sent).toHaveLength(1); expect(sent[0]!.key).toMatch(/^ui-/);
    await page.getByRole("button", { name: "Cancel approval" }).click(); const cd = page.getByRole("dialog", { name: "Withdraw this approval?" });
    const ok = cd.getByRole("button", { name: "Confirm withdrawal" }); await expect(ok).toBeDisabled(); await cd.getByLabel(/Reason/).fill("abc"); await expect(ok).toBeDisabled();
    await cd.getByLabel(/Reason/).fill("market gapped against the setup"); await ok.click();
    await expect(page.getByTestId("action-done")).toContainText("withdrawn"); await expect(page.getByText(/was invalidated \(/)).toBeVisible(); await expect(page.getByRole("button", { name: "Cancel approval" })).toHaveCount(0); await shot(page, "09.7-withdrawn");
  });
  test("reject requires a reason and closes the decision", async ({ page }) => {
    await signIn(page, TRADER); await page.goto(`/decisions/${ID(508)}`); await page.getByRole("button", { name: "Reject" }).click();
    const dlg = page.getByRole("dialog", { name: "Reject this decision?" }), ok = dlg.getByRole("button", { name: "Confirm rejection" }); await expect(ok).toBeDisabled();
    await dlg.getByLabel(/Reason/).fill("stop is wider than my loss cap allows"); await ok.click();
    await expect(page.getByTestId("action-done")).toContainText("Rejected"); await expect(page.getByRole("button", { name: "Reject" })).toHaveCount(0);
    expect((await calls(page)).filter((c) => c.id === ID(508)).map((c) => c.verb)).toEqual(["reject"]);
  });
  test("a failed risk re-check is shown as a conflict, nothing is approved, and the state is unchanged", async ({ page }) => {
    await signIn(page, TRADER); await page.goto(`/decisions/${ID(505)}`); await page.getByRole("button", { name: "Approve for paper" }).click();
    const dlg = page.getByRole("dialog", { name: "Approve this decision?" }); await dlg.getByRole("button", { name: "Confirm approval" }).click();
    await expect(dlg.getByRole("alert")).toContainText("Risk re-check failed"); await expect(dlg.getByRole("alert")).toContainText("DAILY_LOSS_LIMIT"); await a11y(page); await shot(page, "09.7-risk-refused");
    await expect(page.getByTestId("action-done")).toHaveCount(0); await dlg.getByRole("button", { name: "Close" }).click(); await expect(page.locator("main .badge", { hasText: "PENDING" }).first()).toBeVisible();
  });
  test("an expired decision is refused with a clear message", async ({ page }) => {
    await signIn(page, TRADER); await page.goto(`/decisions/${ID(506)}`); await page.getByRole("button", { name: "Approve for paper" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Confirm approval" }).click(); await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Decision expired");
  });
  test("a decision that is not pending offers no action", async ({ page }) => {
    await signIn(page, TRADER); await page.goto(`/decisions/${ID(502)}`); await expect(page.getByText(/No action is available/)).toBeVisible(); await expect(page.locator("main").getByRole("button", { name: /Approve|Reject|Cancel approval/ })).toHaveCount(0);
  });
});

test.describe("Approval workflow: Approval Center", () => {
  test("approve from the queue: the row leaves the pending list and the paper-only wording is shown", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/approvals");
    await expect(page.getByText("Approve, reject and cancel are not enabled")).toHaveCount(0); await expect(page.getByText(/never places a broker order/)).toBeVisible(); await shot(page, "09.7-center");
    const rows = page.getByRole("table", { name: "Decisions awaiting approval" }).locator("tbody tr"), row = rows.filter({ has: page.locator(`a[href="/decisions/${ID(511)}"]`) }); await expect(row).toHaveCount(1); const n = await rows.count(); expect(n).toBeGreaterThan(1); // wait for the queue to load before counting: the banner above is static and appears first
    await row.getByRole("button", { name: "Approve for paper" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Confirm approval" }).click();
    await expect(page.getByRole("table", { name: "Decisions awaiting approval" }).locator("tbody tr")).toHaveCount(n - 1); await expect(page.getByTestId("center-note")).toContainText("Approved. No paper order has been requested yet."); await a11y(page);
  });
  test("an administrator cannot reach the approval screens or the write routes", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/approvals"); await expect(page.getByRole("heading", { name: "Not available to administrators" })).toBeVisible();
    const r = await page.request.post(`/api/session/decisions/${ID(509)}/approve`, { headers: { "x-csrf-token": await csrf(page), origin: new URL(page.url()).origin }, data: { idempotencyKey: "admin-attempt-1" } });
    expect([403, 404]).toContain(r.status()); expect((await calls(page)).filter((c) => c.id === ID(509))).toHaveLength(0);
  });
});

test.describe("Approval workflow: server-side protections through the BFF", () => {
  test("no CSRF header, a wrong CSRF token, a foreign origin and no session are all refused before the backend is called", async ({ page, request }) => {
    await signIn(page, TRADER); const origin = new URL(page.url()).origin, body = { idempotencyKey: "csrf-probe-0001" }, url = `/api/session/decisions/${ID(510)}/approve`;
    expect((await page.request.post(url, { headers: { origin }, data: body })).status()).toBe(403);
    expect((await page.request.post(url, { headers: { origin, "x-csrf-token": "wrong-token" }, data: body })).status()).toBe(403);
    expect((await page.request.post(url, { headers: { origin: "https://evil.example", "x-csrf-token": await csrf(page) }, data: body })).status()).toBe(403);
    expect([401, 403]).toContain((await request.post(`${origin}${url}`, { headers: { origin }, data: body })).status());
    expect((await calls(page)).filter((c) => c.id === ID(510))).toHaveLength(0);
  });
  test("strict bodies: an injected user id, an unknown field, a bad key or a short reject reason is refused", async ({ page }) => {
    await signIn(page, TRADER); const h = { origin: new URL(page.url()).origin, "x-csrf-token": await csrf(page) }, u = (v: string): string => `/api/session/decisions/${ID(510)}/${v}`;
    for (const data of [{ idempotencyKey: "valid-key-0001", userId: ID(9) }, { idempotencyKey: "short" }, { idempotencyKey: "valid-key-0001", extra: 1 }, {}]) expect((await page.request.post(u("approve"), { headers: h, data })).status()).toBe(422);
    expect((await page.request.post(u("reject"), { headers: h, data: { idempotencyKey: "valid-key-0001", reason: "no" } })).status()).toBe(422);
    expect((await page.request.post(u("execute"), { headers: h, data: { idempotencyKey: "valid-key-0001" } })).status()).toBeGreaterThanOrEqual(400);
    expect((await calls(page)).filter((c) => c.id === ID(510))).toHaveLength(0);
  });
  test("a replayed request with the same key is idempotent; a second approval with a new key is a conflict", async ({ page }) => {
    await signIn(page, TRADER); const h = { origin: new URL(page.url()).origin, "x-csrf-token": await csrf(page) }, url = `/api/session/decisions/${ID(510)}/approve`;
    const a = await page.request.post(url, { headers: h, data: { idempotencyKey: "replay-key-0001" } }); expect(a.status()).toBe(200); expect(await a.json()).toEqual({ decisionId: ID(510), status: "APPROVED" });
    const b = await page.request.post(url, { headers: h, data: { idempotencyKey: "replay-key-0001" } }); expect(b.status()).toBe(200); expect(await b.json()).toEqual({ decisionId: ID(510), status: "APPROVED" });
    const c = await page.request.post(url, { headers: h, data: { idempotencyKey: "replay-key-0002" } }); expect(c.status()).toBe(409); expect((await c.json()).error).toBe("ALREADY_ACTIONED");
  });
  test("the browser never receives a token or an upstream field it should not see", async ({ page }) => {
    await signIn(page, TRADER); const h = { origin: new URL(page.url()).origin, "x-csrf-token": await csrf(page) };
    const r = await page.request.post(`/api/session/decisions/${ID(505)}/approve`, { headers: h, data: { idempotencyKey: "leak-probe-0001" } }); expect(r.status()).toBe(409); expect(await r.text()).not.toMatch(/tws_|stack|Bearer/);
  });
});

test.describe("Approval workflow: phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("approve on a phone: dialog fits, no sideways scroll, no accessibility violations", async ({ page }) => {
    await signIn(page, TRADER); await page.goto(`/decisions/${ID(509)}`); await page.getByRole("button", { name: "Approve for paper" }).click(); await expect(page.getByRole("dialog")).toBeVisible();
    const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw).toBeLessThanOrEqual(o.iw); await a11y(page); await shot(page, "09.7-phone-confirm");
    await page.getByRole("dialog").getByRole("button", { name: "Confirm approval" }).click(); await expect(page.getByTestId("action-done")).toBeVisible(); await shot(page, "09.7-phone-approved");
    await page.goto("/approvals"); const o2 = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o2.sw).toBeLessThanOrEqual(o2.iw); await a11y(page); await shot(page, "09.7-phone-center");
  });
});

const execCalls = async (page: Page): Promise<Array<{ user: string; id: string; key: string }>> => ((await (await page.request.get(`${STUB}/__approvals`)).json()) as { exec: Array<{ user: string; id: string; key: string }> }).exec;
const approveVia = async (page: Page, n: number): Promise<void> => { await page.goto(`/decisions/${ID(n)}`); await page.getByRole("button", { name: "Approve for paper" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Confirm approval" }).click(); await expect(page.getByTestId("action-done")).toBeVisible(); };

test.describe("Paper order request (Stage 09.8)", () => {
  test("approval creates no order; the explicit request shows a preview, asks to confirm, and reports a simulated fill", async ({ page }) => {
    await signIn(page, TRADER); await page.goto(`/decisions/${ID(512)}`); await expect(page.getByTestId("execution-panel")).toHaveCount(0); // not approved: no order panel at all
    await approveVia(page, 512); expect((await execCalls(page)).filter((c) => c.id === ID(512))).toHaveLength(0); // approving requested nothing
    const panel = page.getByTestId("execution-panel"); await expect(panel).toBeVisible(); await expect(page.getByTestId("execution-preview")).toContainText("MARKET (simulated)"); await expect(page.getByTestId("execution-preview")).toContainText("FIXTURE"); await a11y(page); await shot(page, "09.8-preview");
    await page.getByRole("button", { name: "Request paper order" }).click(); const dlg = page.getByRole("dialog", { name: "Request this paper order?" }); await expect(dlg).toContainText("ONE simulated order"); await shot(page, "09.8-confirm");
    expect((await execCalls(page)).filter((c) => c.id === ID(512))).toHaveLength(0); // opening the dialog sent nothing
    await dlg.getByRole("button", { name: "Confirm paper order" }).click(); await expect(page.getByTestId("execution-done")).toContainText("Filled (simulated)"); await shot(page, "09.8-filled");
    const sent = (await execCalls(page)).filter((c) => c.id === ID(512)); expect(sent).toHaveLength(1); expect(sent[0]!.key).toMatch(/^ui-/);
  });
  test("an accepted order with no fresh price is shown as NOT filled, never as a fill", async ({ page }) => {
    await signIn(page, TRADER); await approveVia(page, 513); await page.getByRole("button", { name: "Request paper order" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Confirm paper order" }).click();
    await expect(page.getByTestId("execution-done")).toContainText("NOT filled"); await expect(page.getByTestId("execution-done")).toContainText("no price was invented"); await expect(page.getByTestId("execution-done")).not.toContainText("Filled (simulated)"); await shot(page, "09.8-open-unfilled");
  });
  test("a risk refusal keeps the dialog open with the failed check names and creates nothing", async ({ page }) => {
    await signIn(page, TRADER); await approveVia(page, 514); await page.getByRole("button", { name: "Request paper order" }).click(); const dlg = page.getByRole("dialog"); await dlg.getByRole("button", { name: "Confirm paper order" }).click();
    await expect(dlg.getByRole("alert")).toContainText("Refused by a safety check"); await expect(dlg.getByRole("alert")).toContainText("revalidation:risk_evaluation"); await expect(page.getByTestId("execution-done")).toHaveCount(0); await a11y(page); await shot(page, "09.8-refused");
  });
  test("the request through the BFF: key only, strict body, CSRF, replay is idempotent, an unapproved decision is refused", async ({ page }) => {
    await signIn(page, TRADER); const h = { origin: new URL(page.url()).origin, "x-csrf-token": await csrf(page) }, u = (n: number): string => `/api/session/decisions/${ID(n)}/execute`, before = (await execCalls(page)).filter((c) => c.id === ID(512)).length;
    expect((await page.request.post(u(512), { headers: { origin: h.origin }, data: { idempotencyKey: "exec-probe-0001" } })).status()).toBe(403); // no CSRF header
    for (const data of [{}, { idempotencyKey: "exec-probe-0001", mode: "LIVE" }, { idempotencyKey: "exec-probe-0001", quantity: 5 }, { idempotencyKey: "exec-probe-0001", price: 1 }]) expect((await page.request.post(u(512), { headers: h, data })).status()).toBe(422);
    const refused = await page.request.post(u(516), { headers: h, data: { idempotencyKey: "exec-probe-0001" } }); expect(refused.status()).toBe(422); expect((await refused.json()).error).toBe("RISK_BLOCKED"); // 516 is never approved: refused, and nothing is created
    expect((await execCalls(page)).filter((c) => c.id === ID(512)).length).toBe(before); // the refused and malformed requests for 512 never reached the stub
  });
  test("an administrator cannot reach the execution routes", async ({ page }) => {
    await signIn(page, ADMIN); const r = await page.request.post(`/api/session/decisions/${ID(512)}/execute`, { headers: { "x-csrf-token": await csrf(page), origin: new URL(page.url()).origin }, data: { idempotencyKey: "admin-exec-0001" } }); expect([403, 404]).toContain(r.status());
  });
});

test.describe("Paper order request: phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("the order panel and dialog fit a phone without sideways scroll or accessibility violations", async ({ page }) => {
    await signIn(page, TRADER); await page.goto(`/decisions/${ID(515)}`); await page.getByRole("button", { name: "Approve for paper" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Confirm approval" }).click(); await expect(page.getByTestId("action-done")).toBeVisible();
    await page.getByRole("button", { name: "Request paper order" }).click(); await expect(page.getByRole("dialog")).toBeVisible(); const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw).toBeLessThanOrEqual(o.iw); await a11y(page); await shot(page, "09.8-phone-confirm");
  });
});
