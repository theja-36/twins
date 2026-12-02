import type { Page } from "@playwright/test";
import { A11Y_MATRIX, STUB, TRADER, expect, expectAccessible, setTheme, signIn, test } from "./fixtures";

/**
 * Step 45 (stop entries), walked in the browser against the stub (Phase C, FE-12). The stub answers a stop entry as the engine does (it rests: no fill before the trigger) and lists it in the
 * orders table; the two refusals come back as the real route relays them (RISK_BLOCKED with the failed check names only; tests/unit/api/executeStopEntry.test.ts). The TEST-ONLY trigger
 * values 1000 ("already reached") and 1 ("outside the plan") select those refusals in e2e/stubBackend.mjs. Paper only: nothing here reaches a broker.
 */
const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DEC = ID(512);
const execCalls = async (page: Page) => ((await (await page.request.get(`${STUB}/__approvals`)).json()) as { exec: Array<{ id: string; stopPrice?: string; limitPrice?: string }> }).exec.filter((c) => c.id === DEC);

/** Approves the qualified decision and opens the paper-order dialog with "Stop" chosen. */
async function openStopDialog(page: Page) {
  await page.goto(`/decisions/${DEC}`);
  await page.getByRole("button", { name: "Approve for paper" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Confirm approval" }).click();
  await page.getByRole("button", { name: "Request paper order" }).click();
  const dlg = page.getByRole("dialog", { name: "Request this paper order?" }); await expect(dlg).toBeVisible();
  await dlg.getByLabel(/Stop: enter only once the price trades through a trigger/).check();
  return dlg;
}

test.describe("Step 45: a stop entry", () => {
  test.beforeEach(async ({ request }) => { await request.post(`${STUB}/__reset`); });
  test.afterEach(async ({ request }) => { await request.post(`${STUB}/__reset`); }); // the resting order and the approval must not leak into later files

  test("the dialog needs a trigger, checks a buy limit against it, sends both, and the order rests; Paper trading lists it with its trigger and limit, and it can be cancelled", async ({ page }) => {
    await signIn(page, TRADER); const dlg = await openStopDialog(page), confirm = dlg.getByRole("button", { name: "Confirm paper order" });
    await expect(dlg.getByText(/never at the trigger itself/)).toBeVisible(); // the gap warning is part of the form
    await expect(confirm).toBeDisabled();
    await dlg.getByLabel("Trigger price").fill("abc"); await expect(confirm).toBeDisabled();
    await dlg.getByLabel("Trigger price").fill("101.5"); await expect(confirm).toBeEnabled(); // the limit is optional
    await dlg.getByLabel("Limit after the trigger (optional)").fill("100"); // a buy limit below its trigger can never fill
    await expect(dlg.getByRole("alert")).toHaveText("For a buy, the limit must be at or above the trigger."); await expect(confirm).toBeDisabled();
    await dlg.getByLabel("Limit after the trigger (optional)").fill("102.25"); await expect(dlg.getByRole("alert")).toHaveCount(0); await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(page.getByTestId("execution-done")).toContainText("Order accepted and waiting (simulated): the price has not reached your trigger."); await expect(dlg).toBeHidden();
    expect(await execCalls(page)).toEqual([expect.objectContaining({ stopPrice: "101.5", limitPrice: "102.25" })]);

    await page.goto("/paper"); const ot = page.getByRole("table", { name: "Simulated orders" });
    const row = ot.locator("tr", { has: page.getByRole("button", { name: "Cancel order: open ACME entry" }) }); await expect(row).toHaveCount(1);
    await expect(row).toContainText("STOP LIMIT"); await expect(row).toContainText(/trigger\s*101\.50/); await expect(row).toContainText(/limit\s*102\.25/); await expect(row).toContainText("no fill yet"); await expect(row).not.toContainText("then market");
    await row.getByRole("button", { name: "Cancel order: open ACME entry" }).click();
    const cx = page.getByRole("dialog", { name: "Cancel this entry order?" }); await cx.getByLabel("Reason (required)").fill("the setup no longer holds"); await cx.getByRole("button", { name: "Confirm cancel" }).click();
    await expect(page.getByTestId("cancel-done")).toHaveText("Order cancelled.");
    await expect(ot.getByRole("button", { name: "Cancel order: open ACME entry" })).toHaveCount(0);
  });

  test("a stop entry without a limit is sent without one and reads 'then market' in the orders table", async ({ page }) => {
    await signIn(page, TRADER); const dlg = await openStopDialog(page);
    await dlg.getByLabel("Trigger price").fill("101.5"); await dlg.getByRole("button", { name: "Confirm paper order" }).click();
    await expect(page.getByTestId("execution-done")).toContainText("the price has not reached your trigger");
    const calls = await execCalls(page); expect(calls).toHaveLength(1); expect(calls[0]).toMatchObject({ stopPrice: "101.5" }); expect(calls[0]!.limitPrice).toBeUndefined();
    await page.goto("/paper"); const row = page.getByRole("table", { name: "Simulated orders" }).locator("tr", { has: page.getByRole("button", { name: "Cancel order: open ACME entry" }) });
    await expect(row).toContainText("then market"); await expect(row).toContainText(/trigger\s*101\.50/); await expect(row).not.toContainText("STOP LIMIT");
  });

  test("the two stop refusals keep the dialog open, say why in plain words, and create nothing", async ({ page }) => {
    await signIn(page, TRADER); const dlg = await openStopDialog(page), confirm = dlg.getByRole("button", { name: "Confirm paper order" });
    await dlg.getByLabel("Trigger price").fill("1000"); await confirm.click();
    const refusal = dlg.getByRole("alert"); await expect(refusal).toContainText("Refused by a safety check"); await expect(refusal).toContainText("already at or through your trigger"); await expect(dlg).toBeVisible();
    await dlg.getByLabel("Trigger price").fill("1"); await confirm.click();
    await expect(refusal).toContainText("outside the approved plan");
    await expect(page.getByTestId("execution-done")).toHaveCount(0);
    expect((await execCalls(page)).map((c) => c.stopPrice)).toEqual(["1000", "1"]);
    await page.goto("/paper"); await expect(page.getByRole("table", { name: "Simulated orders" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel order: open ACME entry" })).toHaveCount(0); // nothing was created
  });

  for (const { theme, width } of A11Y_MATRIX) test(`${theme} ${width}px: the stop-entry dialog (trigger, limit, side warning) passes axe`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 }); await setTheme(page, theme); await signIn(page, TRADER);
    const dlg = await openStopDialog(page); await dlg.getByLabel("Trigger price").fill("101.5"); await dlg.getByLabel("Limit after the trigger (optional)").fill("100");
    await expect(dlg.getByRole("alert")).toBeVisible();
    await expectAccessible(page, "dialog[open]");
  });
});
