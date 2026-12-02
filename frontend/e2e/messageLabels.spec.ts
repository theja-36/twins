import { A11Y_MATRIX, ADMIN, TRADER, expect, expectAccessible, setTheme, signIn, test } from "./fixtures";

/**
 * Phase 9 step 32 (TG-10): Message labels, over the REAL captured routes (e2e/fixtures/messageLabels.sample.json). An administrator labels BLIND and reads the evaluation; a trader never
 * reaches the screen and the relay refuses the route.
 */
test.describe("Message labels (TG-10)", () => {
  test("an administrator labels the next message blind, then reads the evaluation", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/admin/message-labels");
    await expect(page.getByRole("heading", { name: "Message labels", level: 1 })).toBeVisible();
    await expect(page.getByTestId("labels-pilot")).toContainText("PILOT · PRELIMINARY"); await expect(page.getByTestId("labels-pilot")).toContainText("exactly 97, or nothing is drawn"); // step 35: the owner's TG-10 pilot
    await expect(page.getByRole("button", { name: "Prepare the TG-10 pilot" })).toBeVisible();
    const t = page.getByRole("table", { name: "Label samples" }); await expect(t).toBeVisible();
    await t.getByRole("button", { name: /^Label sample / }).click();
    const panel = page.getByTestId("labels-next"); await expect(panel.getByTestId("labels-text")).toContainText("FIXTURE");
    await expect(panel).not.toContainText("COMMENTARY"); await expect(panel).not.toContainText("UNCLASSIFIED"); // the rules' answer is never shown while labelling
    await panel.getByRole("group", { name: "What is this message?" }).getByRole("button", { name: "Commentary, no call" }).click();
    await expect(page.getByTestId("labels-done")).toContainText("every message of this sample");
    await t.getByRole("button", { name: /^Evaluate sample / }).click();
    await expect(page.getByTestId("labels-agreement")).toContainText(" of "); await expect(page.getByTestId("labels-evaluation")).toContainText("95% interval");
    await expect(page.getByTestId("labels-sample-note")).toContainText("not read as evidence");
  });
  test("a trader is refused the screen, and the relay refuses the route", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/admin/message-labels");
    await expect(page.getByRole("heading", { name: /^Not available to you$/ })).toBeVisible();
    const s = await page.evaluate(async () => (await fetch("/api/session/admin/message-labels")).status); expect([403, 404]).toContain(s);
  });
  for (const { theme, width } of A11Y_MATRIX) test(`${theme} ${width}px: the screen and the open labelling panel pass axe with no sideways scroll`, async ({ page }) => { // FE-11
    await page.setViewportSize({ width, height: 900 }); await setTheme(page, theme); await signIn(page, ADMIN); await page.goto("/admin/message-labels");
    await expect(page.getByRole("heading", { name: "Message labels", level: 1 })).toBeVisible(); await expectAccessible(page);
    const t = page.getByRole("table", { name: "Label samples" }), label = t.getByRole("button", { name: /^Label sample / }).first();
    if (await label.count()) { await label.click(); await expect(page.getByTestId("labels-next").or(page.getByTestId("labels-done"))).toBeVisible(); await expectAccessible(page); }
  });
});
