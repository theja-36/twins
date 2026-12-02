import { A11Y_MATRIX, ADMIN, TRADER, expect, expectAccessible, setTheme, signIn, test } from "./fixtures";

/** Phase 9 step 38 (EX-06, RE-06): Management policy, over the REAL captured routes (e2e/fixtures/managementPolicy.sample.json): the fixed rules only, then an approved version; a trader is refused. */
test.describe("Management policy (EX-06)", () => {
  test("an administrator reads 'fixed rules only', then approves a complete policy", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/admin/management-policy");
    await expect(page.getByRole("heading", { name: "Management policy", level: 1 })).toBeVisible();
    await expect(page.getByTestId("mgmt-none")).toContainText("managed by the fixed rules");
    const approve = page.getByRole("button", { name: "Approve version 1" }); await expect(approve).toBeDisabled();
    await page.getByRole("radiogroup", { name: "When the review passes" }).getByRole("radio", { name: "Lock in part of the risk" }).check();
    await page.getByLabel("Share of the initial risk to lock in (0.01 to 1)").fill("0.25");
    await page.getByRole("radiogroup", { name: "When the review fails" }).getByRole("radio", { name: "Keep the fixed rules" }).check();
    await page.getByRole("radiogroup", { name: "When the thesis is invalidated" }).getByRole("radio", { name: "Alert only" }).check();
    await page.getByLabel("Minimum minutes left to the holding deadline (blank: not checked)").fill("30");
    await page.getByLabel("Why (10-300 characters)").fill("lock a quarter of the risk at each checkpoint"); await page.getByTestId("mgmt-confirm").check();
    await approve.click();
    await expect(page.getByTestId("mgmt-approved")).toContainText("is approved"); await expect(page.getByTestId("mgmt-rules")).toContainText("passed review: lock in part of the risk (0.25R)");
  });
  test("a trader is refused the screen, and the relay refuses the route", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/admin/management-policy");
    await expect(page.getByRole("heading", { name: /^Not available to you$/ })).toBeVisible();
    const s = await page.evaluate(async () => (await fetch("/api/session/admin/management-policy")).status); expect([403, 404]).toContain(s);
  });
  for (const { theme, width } of A11Y_MATRIX) test(`${theme} ${width}px: the screen passes axe (WCAG 2.2 AA, incl. contrast) with no sideways scroll`, async ({ page }) => { // FE-11
    await page.setViewportSize({ width, height: 900 }); await setTheme(page, theme); await signIn(page, ADMIN); await page.goto("/admin/management-policy");
    await expect(page.getByRole("heading", { name: "Management policy", level: 1 })).toBeVisible(); await expectAccessible(page);
  });
});
