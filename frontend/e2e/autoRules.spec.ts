import { A11Y_MATRIX, ADMIN, STUB, TRADER, expect, expectAccessible, setTheme, signIn, test } from "./fixtures";

/** Phase 10 step 42 (0100): the two automatic rules, over the REAL captured routes (e2e/fixtures/autoRules.sample.json). The administrator turns automatic release on at 85 on Opportunities;
 * a trader turns automatic PAPER trading on in Capital & Risk and sees it in Settings; a trader never sees the administrator's rule. */
test.describe("Automatic release and automatic paper trading (step 42)", () => {
  test.beforeEach(async ({ request }) => { await request.post(`${STUB}/__reset`); });
  test.afterEach(async ({ request }) => { await request.post(`${STUB}/__reset`); }); // the rules turned on here must not leak into later files (roles.spec.ts counts the save buttons)
  test("an administrator turns automatic release on at strength 85 and above", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/opportunities");
    const fold = page.getByTestId("auto-release-fold"); await expect(fold).toContainText("Automatic release: off");
    await fold.locator("> summary").click();
    await expect(page.getByLabel("Minimum strength (1-100)")).toHaveValue("85");
    await page.getByTestId("auto-release-on").check();
    const save = page.getByRole("button", { name: "Save as version 1" }); await expect(save).toBeDisabled();
    await page.getByLabel("Why (10-300 characters)").fill("release at 85 and above"); await page.getByTestId("auto-release-confirm").check();
    await save.click();
    await expect(page.getByTestId("auto-release-saved")).toContainText("on at 85 and above");
    await expect(fold.locator("> summary")).toContainText("on, strength 85 and above");
  });
  test("a trader turns automatic paper trading on in Capital & Risk, sees it in Settings, and never sees the administrator's rule", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/capital-risk");
    const card = page.getByTestId("auto-exec"); await expect(card).toContainText("Off: you approve each signal"); await expect(card).toContainText("PAPER");
    await page.getByTestId("auto-exec-on").check();
    const save = page.getByRole("button", { name: "Save and turn on" }); await expect(save).toBeDisabled();
    await page.getByTestId("auto-exec-confirm").check(); await save.click();
    await expect(page.getByTestId("auto-exec-saved")).toContainText("on at 85 and above, at most 3 a day");
    await expect(card).toContainText("On, strength 85 and above");
    await page.goto("/settings"); await expect(page.getByTestId("auto-exec-summary")).toContainText("On, strength 85 and above"); await expect(page.getByTestId("set-auto-exec").getByRole("link", { name: "Change", exact: true })).toHaveAttribute("href", "/capital-risk#cr-a");
    const s = await page.evaluate(async () => (await fetch("/api/session/admin/auto-release")).status); expect([403, 404]).toContain(s);
    await page.goto("/opportunities"); await expect(page.getByTestId("auto-release-fold")).toHaveCount(0);
  });
  for (const { theme, width } of A11Y_MATRIX) test(`${theme} ${width}px: the open release rule and the trader's auto-execution card pass axe`, async ({ page }) => { // FE-11 (audit: autoRules had no axe)
    await page.setViewportSize({ width, height: 900 }); await setTheme(page, theme);
    await signIn(page, ADMIN); await page.goto("/opportunities"); const fold = page.getByTestId("auto-release-fold"); await fold.locator("> summary").click(); await page.getByTestId("auto-release-on").check();
    await expectAccessible(page, "[data-testid='auto-release-fold']");
    await page.context().clearCookies(); await setTheme(page, theme); await signIn(page, TRADER); await page.goto("/capital-risk"); await page.getByTestId("auto-exec-on").check();
    await expectAccessible(page, "[data-testid='auto-exec']");
  });
});
