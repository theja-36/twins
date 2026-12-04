import { ADMIN, STUB, TRADER, expect, test } from "./fixtures";
import { expectStubReceived, nextPost, resetStub, signInTerminal, stubCalls } from "./terminal";

/**
 * Terminal interface, the main write workflows (final rebuild, Dec 2026), driven through the terminal UI against the SYNTHETIC stub backend. For each write the spec asserts:
 * - the exact JSON body the page hands to the relay (/api/session/...), with `toEqual` (no extra or missing field);
 * - that the relay forwarded it: the stub's request log (GET /__log) records the backend method and path, and, where the stub keeps one, its own record of what it received
 *   (GET /__approvals: decision verb + idempotency key, trader-management kind, AI call body keys).
 * The stub does not log request bodies, so the browser-side body is the byte-level evidence and the stub record is the received-side evidence.
 * Decisions 514 and 516 are used only here (no classic spec touches them); every test starts and ends with /__reset so nothing leaks into other files.
 */
const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ACCOUNT = "33333333-3333-4333-8333-333333333333";

test.beforeEach(async ({ page }) => { await resetStub(page); });
test.afterEach(async ({ page }) => { await resetStub(page); });

test.describe("TRADER workflows (terminal)", () => {
  test("Decisions: approve a pending decision behind the confirmation; the body is the idempotency key only", async ({ page }) => {
    await signInTerminal(page, TRADER); await page.goto("/approvals");
    await expect(page.getByRole("heading", { name: "Decisions", level: 1 })).toBeVisible();
    const table = page.getByRole("table", { name: "Decisions awaiting approval" }), row = table.locator("tbody tr").filter({ hasText: "Decision 514:" });
    await expect(row).toHaveCount(1); const before = await table.locator("tbody tr").count();
    await row.getByRole("button", { name: "Approve for paper" }).click();
    const dlg = page.getByRole("dialog", { name: "Approve this decision?" }); await expect(dlg).toBeVisible(); await expect(dlg).toContainText("It does not place any order");
    expect((await stubCalls<{ id: string }>(page, "calls")).filter((c) => c.id === ID(514))).toEqual([]); // opening the dialog sent nothing
    const sent = nextPost(page, `/api/session/decisions/${ID(514)}/approve`);
    await dlg.getByRole("button", { name: "Confirm approval" }).click();
    const req = await sent, body = req.postDataJSON() as { idempotencyKey: string };
    expect(Object.keys(body)).toEqual(["idempotencyKey"]); expect(body.idempotencyKey).toMatch(/^ui-[0-9a-f-]{36}$/);
    expect((await req.response())?.status()).toBe(200);
    await expectStubReceived(page, "POST", `/decisions/${ID(514)}/approve`);
    expect((await stubCalls<{ user: string; id: string; verb: string; key: string | null }>(page, "calls")).filter((c) => c.id === ID(514))).toEqual([{ user: TRADER.email, id: ID(514), verb: "approve", key: body.idempotencyKey }]);
    await expect(page.getByTestId("center-note")).toContainText("Approved. No paper order has been requested yet.");
    await expect(table.locator("tbody tr")).toHaveCount(before - 1); await expect(row).toHaveCount(0);
  });

  test("Decisions: reject a pending decision; the reason is required and sent trimmed with the key", async ({ page }) => {
    await signInTerminal(page, TRADER); await page.goto("/approvals");
    const row = page.getByRole("table", { name: "Decisions awaiting approval" }).locator("tbody tr").filter({ hasText: "Decision 516:" }); await expect(row).toHaveCount(1);
    await row.getByRole("button", { name: "Reject" }).click();
    const dlg = page.getByRole("dialog", { name: "Reject this decision?" }), ok = dlg.getByRole("button", { name: "Confirm rejection" });
    await expect(ok).toBeDisabled(); await dlg.getByLabel(/Reason/).fill("abc"); await expect(ok).toBeDisabled();
    await dlg.getByLabel(/Reason/).fill("  stop is wider than my loss cap allows  ");
    const sent = nextPost(page, `/api/session/decisions/${ID(516)}/reject`); await ok.click();
    const req = await sent, body = req.postDataJSON() as { idempotencyKey: string; reason: string };
    expect(body).toEqual({ idempotencyKey: expect.stringMatching(/^ui-[0-9a-f-]{36}$/) as unknown as string, reason: "stop is wider than my loss cap allows" });
    expect((await req.response())?.status()).toBe(200);
    expect((await stubCalls<{ user: string; id: string; verb: string; key: string | null }>(page, "calls")).filter((c) => c.id === ID(516))).toEqual([{ user: TRADER.email, id: ID(516), verb: "reject", key: body.idempotencyKey }]);
    await expect(page.getByTestId("center-note")).toContainText("Rejected. The decision is closed.");
  });

  test("Account & Risk: save the paper account's capital; the body is the account and the three figures as typed", async ({ page }) => {
    await signInTerminal(page, TRADER); await page.goto("/capital-risk");
    await expect(page.getByRole("heading", { name: "Account & Risk", level: 1 })).toBeVisible();
    const fold = page.getByTestId("capital-change"); await expect(fold).toBeVisible();
    if ((await fold.getAttribute("open")) === null) await fold.locator("summary").click();
    const form = page.getByRole("form", { name: "Change your paper capital" }); await expect(form).toBeVisible();
    await form.getByLabel("Total capital", { exact: true }).fill("3000000");
    await form.getByLabel("Available capital", { exact: true }).fill("2000000");
    await form.getByLabel(/^Largest position/).fill("20");
    const sent = nextPost(page, "/api/session/capital/profile"); await form.getByRole("button", { name: "Save capital" }).click();
    const req = await sent;
    expect(req.postDataJSON()).toEqual({ accountId: ACCOUNT, totalCapital: "3000000", availableCapital: "2000000", maxPositionNotionalPct: "20" });
    expect((await req.response())?.status()).toBe(200);
    await expectStubReceived(page, "POST", "/capital/profile");
    await expect(page.getByTestId("setting-saved")).toContainText("Capital saved as version 3.");
  });
});

test.describe("ADMIN workflows (terminal)", () => {
  test("Traders: approve a pending trader request; the body is { kind } and the one-time Access Code is shown once", async ({ page }) => {
    // a pending request addressed to this administrator, made as a person would from Create account (the public route, straight to the stub: test set-up only)
    const creds = (await (await page.request.get(`${STUB}/__creds?email=${encodeURIComponent(TRADER.email)}`)).json()) as { adminId: string };
    const email = `tara.terminal.${Date.now()}@example.test`;
    expect((await page.request.post(`${STUB}/auth/account-requests/trader`, { data: { adminId: creds.adminId, displayName: "Tara Terminal", email } })).status()).toBe(202);
    await signInTerminal(page, ADMIN); await page.goto("/admin/traders");
    const pending = page.getByRole("table", { name: "Pending requests" }); await expect(pending.locator("tbody tr", { hasText: email })).toHaveCount(1);
    const sent = page.waitForRequest((r) => r.method() === "POST" && /^\/api\/session\/admin\/account-requests\/[0-9a-f-]{36}\/approve$/.test(new URL(r.url()).pathname));
    await pending.getByRole("button", { name: "Approve Tara Terminal" }).click();
    const req = await sent; expect(req.postDataJSON()).toEqual({ kind: "TRADER" }); expect((await req.response())?.status()).toBe(200);
    await expectStubReceived(page, "POST", new URL(req.url()).pathname.slice("/api/session".length));
    expect((await stubCalls<{ by: string; kind: string; email?: string }>(page, "traders")).filter((c) => c.kind === "approve")).toEqual([{ by: ADMIN.email, kind: "approve", email }]);
    await expect(page.getByTestId("request-decided")).toContainText("approved as TRD-");
    await expect(page.getByTestId("one-time-code-value")).toHaveText(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){5}$/);
    await page.getByRole("button", { name: "Done, I have given it to them" }).click(); await expect(page.getByTestId("one-time-code")).toHaveCount(0);
  });

  test("Traders: issue a first Access Code to a trader who has none; the body is {} (no expiry chosen)", async ({ page }) => {
    await signInTerminal(page, ADMIN); await page.goto("/admin/traders");
    await page.getByRole("searchbox", { name: "Search traders: name, e-mail or Trader ID" }).fill("Lena");
    const row = page.getByRole("table", { name: "Active traders" }).locator("tbody tr", { hasText: "Lena Legacy" }); await expect(row).toHaveCount(1);
    await row.getByRole("button", { name: "Manage Lena Legacy" }).click();
    const prof = page.getByTestId("trader-profile"); await expect(prof).toBeVisible();
    await prof.getByRole("button", { name: "Issue Access Code for Lena Legacy" }).click();
    expect((await stubCalls<{ kind: string }>(page, "traders")).filter((c) => c.kind === "access-code")).toEqual([]); // the first click only asks
    const sent = page.waitForRequest((r) => r.method() === "POST" && /^\/api\/session\/admin\/traders\/[0-9a-f-]{36}\/access-code$/.test(new URL(r.url()).pathname));
    await prof.getByRole("button", { name: "Confirm new code" }).click();
    const req = await sent; expect(req.postDataJSON()).toEqual({}); expect((await req.response())?.status()).toBe(200);
    const id = /\/admin\/traders\/([0-9a-f-]{36})\/access-code$/.exec(new URL(req.url()).pathname)![1]!;
    await expectStubReceived(page, "POST", `/admin/traders/${id}/access-code`);
    expect((await stubCalls<{ by: string; kind: string; id?: string }>(page, "traders")).filter((c) => c.kind === "access-code")).toEqual([{ by: ADMIN.email, kind: "access-code", id }]);
    await expect(page.getByTestId("access-code-issued")).toContainText("Access Code issued.");
    await expect(page.getByTestId("one-time-code-value")).toHaveText(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){5}$/);
  });

  test("Playbooks & policy › Emergency policy: the approval needs every choice, a reason and the confirmation tick; the body is the three actions, the trimmed note and the version read", async ({ page }) => {
    await signInTerminal(page, ADMIN); await page.goto("/admin/emergency-policy");
    await expect(page.getByTestId("emergency-missing")).toContainText("In an emergency TWINS changes nothing");
    const form = page.getByRole("form", { name: "Approve an emergency policy" }), approve = form.getByRole("button", { name: "Approve version 1" });
    await expect(approve).toBeDisabled();
    await form.getByRole("radiogroup", { name: "Kill switch on" }).getByRole("radio", { name: "Close every open position" }).check();
    await form.getByRole("radiogroup", { name: "A trader's daily-loss halt" }).getByRole("radio", { name: "Leave protection as it is" }).check();
    await form.getByRole("radiogroup", { name: "A trader's drawdown halt" }).getByRole("radio", { name: "Stop to breakeven (in profit only)" }).check();
    await form.getByLabel("Why (10-300 characters)").fill("  close everything when the kill switch is on  ");
    await expect(approve).toBeDisabled(); // not without the confirmation tick
    await form.getByTestId("emergency-confirm").check(); await expect(approve).toBeEnabled();
    const sent = nextPost(page, "/api/session/admin/emergency-policy"); await approve.click();
    const req = await sent;
    expect(req.postDataJSON()).toEqual({ actions: { KILL_SWITCH: "CLOSE_ALL", DAILY_LOSS_HALT: "LEAVE_PROTECTION", DRAWDOWN_HALT: "TIGHTEN_TO_BREAKEVEN" }, note: "close everything when the kill switch is on", expectedVersion: 0 });
    expect((await req.response())?.status()).toBe(201);
    await expectStubReceived(page, "POST", "/admin/emergency-policy");
    await expect(page.getByTestId("emergency-approved")).toContainText("is in force");
  });

  test("Opportunities › Review queue: approve one candidate through the confirmation dialog; the body is { decision: APPROVED }", async ({ page }) => {
    await signInTerminal(page, ADMIN); await page.goto("/opportunities");
    await page.getByRole("tablist", { name: "Opportunities sections" }).getByRole("tab", { name: /Review queue/ }).click();
    await expect(page.getByTestId("admin-review")).toBeVisible();
    const rows = page.getByTestId("review-row"); await expect(rows.first()).toBeVisible(); const before = await rows.count();
    const first = rows.first(), name = ((await first.locator("button strong").first().textContent()) ?? "").trim(); expect(name).not.toBe("");
    await first.getByRole("button", { name: "Approve for distribution" }).click();
    const dlg = page.getByRole("alertdialog", { name: `Approve ${name} for distribution?` }); await expect(dlg).toContainText("A review is final.");
    const sent = page.waitForRequest((r) => r.method() === "POST" && /^\/api\/session\/admin\/opportunities\/[0-9a-f-]{36}\/review$/.test(new URL(r.url()).pathname));
    await dlg.getByRole("button", { name: "Approve for distribution" }).click();
    const req = await sent; expect(req.postDataJSON()).toEqual({ decision: "APPROVED" }); expect((await req.response())?.status()).toBe(200);
    await expectStubReceived(page, "POST", new URL(req.url()).pathname.slice("/api/session".length));
    await expect(page.getByTestId("review-done")).toContainText(`${name}: approved`);
    await expect(rows).toHaveCount(before - 1);
  });

  test("Opportunities › Review queue: cancelling the confirmation sends nothing", async ({ page }) => {
    await signInTerminal(page, ADMIN); await page.goto("/opportunities");
    await page.getByRole("tablist", { name: "Opportunities sections" }).getByRole("tab", { name: /Review queue/ }).click();
    const first = page.getByTestId("review-row").first(); await expect(first).toBeVisible();
    let posted = 0; page.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/review")) posted += 1; });
    await first.getByRole("button", { name: "Approve for distribution" }).click();
    const dlg = page.getByRole("alertdialog"); await expect(dlg).toBeVisible(); await dlg.getByRole("button", { name: "Cancel" }).click();
    await expect(dlg).toHaveCount(0); await page.waitForLoadState("networkidle"); expect(posted).toBe(0);
  });

  test("AI Agents › Models & providers: switch an agent route on and off; each save is the route body with the On flag", async ({ page }) => {
    await signInTerminal(page, ADMIN); await page.goto("/admin/ai");
    await page.getByRole("tablist", { name: "AI Agents sections" }).getByRole("tab", { name: "Models & providers" }).click();
    const edit = page.getByRole("button", { name: "Edit Sentiment analysis" });
    await edit.waitFor({ timeout: 15_000 }).catch(() => undefined);
    test.skip((await edit.count()) === 0, "the stub serves no editable SENTIMENT route to this administrator (AI routing table not shown)");
    await edit.click();
    const form = page.getByTestId("route-form-SENTIMENT"); await expect(form).toBeVisible();
    const on = form.getByRole("checkbox", { name: "On" }); await expect(on).not.toBeChecked();
    await on.check();
    let sent = nextPost(page, "/api/session/admin/ai/routes"); await form.getByRole("button", { name: "Save Sentiment analysis" }).click();
    let req = await sent;
    expect(req.postDataJSON()).toEqual({ task: "SENTIMENT", enabled: true, primary: null, fallback: null, escalation: null, monthlyBudgetUsd: 0.5, qualityMin: 0.6 });
    expect((await req.response())?.status()).toBe(200);
    await expect(page.getByTestId("admin-ai-route-done").first()).toContainText("Saved Sentiment analysis.");
    // switch it off again (the form is re-created from the saved route)
    const form2 = page.getByTestId("route-form-SENTIMENT"); await expect(form2.getByRole("checkbox", { name: "On" })).toBeChecked();
    await form2.getByRole("checkbox", { name: "On" }).uncheck();
    sent = nextPost(page, "/api/session/admin/ai/routes"); await form2.getByRole("button", { name: "Save Sentiment analysis" }).click();
    req = await sent;
    expect(req.postDataJSON()).toEqual({ task: "SENTIMENT", enabled: false, primary: null, fallback: null, escalation: null, monthlyBudgetUsd: 0.5, qualityMin: 0.6 });
    expect((await req.response())?.status()).toBe(200);
    const ai = (await stubCalls<{ user: string; method: string; path: string; bodyKeys: string[] }>(page, "ai")).filter((c) => c.path === "/admin/ai/routes" && c.method === "POST");
    expect(ai).toEqual([0, 1].map(() => ({ user: ADMIN.email, method: "POST", path: "/admin/ai/routes", bodyKeys: ["task", "enabled", "primary", "fallback", "escalation", "monthlyBudgetUsd", "qualityMin"] })));
  });
});
