import { A11Y_MATRIX, ADMIN, TRADER, expect, expectAccessible, setTheme, signIn, test } from "./fixtures";

/**
 * Phase 9 step 37 (EX-12): Emergency policy, over the REAL captured routes (e2e/fixtures/emergencyPolicy.sample.json). An administrator sees that, with no policy, an emergency changes
 * nothing, then approves a complete policy; a trader never reaches the screen and the relay refuses the route.
 */
test.describe("Emergency policy (EX-12)", () => {
  test("an administrator reads POLICY_MISSING, then approves a complete policy", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/admin/emergency-policy");
    await expect(page.getByRole("heading", { name: "Emergency policy", level: 1 })).toBeVisible();
    await expect(page.getByTestId("emergency-missing")).toContainText("In an emergency TWINS changes nothing");
    await expect(page.getByTestId("emergency-action-KILL_SWITCH")).toHaveText("nothing is changed (no policy)");
    const approve = page.getByRole("button", { name: "Approve version 1" }); await expect(approve).toBeDisabled();
    await page.getByRole("radiogroup", { name: "Kill switch on" }).getByRole("radio", { name: "Close every open position" }).check();
    await page.getByRole("radiogroup", { name: "A trader's daily-loss halt" }).getByRole("radio", { name: "Leave protection as it is" }).check();
    await page.getByRole("radiogroup", { name: "A trader's drawdown halt" }).getByRole("radio", { name: "Stop to breakeven (in profit only)" }).check();
    await page.getByLabel("Why (10-300 characters)").fill("close everything when the kill switch is on"); await page.getByTestId("emergency-confirm").check();
    await approve.click();
    await expect(page.getByTestId("emergency-approved")).toContainText("is in force");
    await expect(page.getByTestId("emergency-action-KILL_SWITCH")).toHaveText("Close every open position"); await expect(page.getByTestId("emergency-missing")).toHaveCount(0);
  });
  test("a trader is refused the screen, and the relay refuses the route", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/admin/emergency-policy");
    await expect(page.getByRole("heading", { name: /^Not available to you$/ })).toBeVisible();
    const s = await page.evaluate(async () => (await fetch("/api/session/admin/emergency-policy")).status); expect([403, 404]).toContain(s);
  });
  for (const { theme, width } of A11Y_MATRIX) test(`${theme} ${width}px: the screen passes axe (WCAG 2.2 AA, incl. contrast) with no sideways scroll`, async ({ page }) => { // FE-11
    await page.setViewportSize({ width, height: 900 }); await setTheme(page, theme); await signIn(page, ADMIN); await page.goto("/admin/emergency-policy");
    await expect(page.getByRole("heading", { name: "Emergency policy", level: 1 })).toBeVisible(); await expectAccessible(page);
  });
});
