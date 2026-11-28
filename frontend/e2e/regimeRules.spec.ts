import AxeBuilder from "@axe-core/playwright";
import { STUB, expect, setTheme, signIn, test } from "./fixtures";

/**
 * STEP 15 through the REAL frontend and BFF against the stub backend: strategy REGIME RULES. The stub replays the REAL output of acceptance workflow 7 captured in
 * e2e/fixtures/r15.regime.sample.json (SYNTHETIC, FIXTURE): a version with an enforced rule, opportunities refused as REGIME_EXCLUDED and REGIME_UNKNOWN with the reading the live gate
 * recorded, and an improvement proposal that carries the rule. Read-only: nothing here is written.
 */
const REGIME1 = { email: "regime1@example.test", password: "regime1-pass-123" };
const RULE = "Not entered when the regime on 5-minute bars is strong uptrend, or cannot be read.";

test.describe("strategy regime rules", () => {
  test("the rule on the version, the refused opportunities with their reading, and the proposal's suggested rule", async ({ page, request }) => {
    await request.post(`${STUB}/__reset`); await signIn(page, REGIME1);
    // opportunity validation: both new findings, each explained in words, with what the gate read at decision time
    await page.goto("/quant/opportunities"); const ov = page.getByRole("table", { name: "Opportunity validation" });
    await expect(ov.locator('[data-code="REGIME_EXCLUDED"]').first()).toBeVisible(); await expect(ov.locator('[data-code="REGIME_UNKNOWN"]').first()).toBeVisible();
    await expect(ov.locator('[title="Not taken: the strategy\'s regime rule excludes the current market regime"]').first()).toBeVisible();
    await expect(ov.getByTestId("link-regime").filter({ hasText: "regime strong uptrend on 5-minute bars: excluded by the strategy's rule" }).first()).toBeVisible();
    await expect(ov.getByTestId("link-regime").filter({ hasText: "regime not read (no live bars): the strategy's rule refuses without a reading" }).first()).toBeVisible();
    await expect(ov.getByTestId("link-regime").filter({ hasText: "regime strong uptrend on 5-minute bars (the version has no regime rule)" }).first()).toBeVisible(); // version 1's decisions recorded the reading too
    // strategy validation: version 2 carries the rule, version 1 none
    await page.goto("/quant/validation"); await page.getByRole("button", { name: /^Open Breakout/ }).click();
    const vt = page.getByTestId("validation-detail").getByRole("table", { name: "Strategy versions" });
    await expect(vt.getByTestId("version-regime-rule")).toHaveCount(1); await expect(vt.getByTestId("version-regime-rule")).toHaveText(RULE);
    // degradation alerts: the improvement proposal names the rule a new version would need
    await page.goto("/quant/alerts"); const imp = page.locator('[data-testid="proposal"][data-kind="IMPROVEMENT_PROPOSAL"]');
    await expect(imp.getByTestId("suggested-regime-rule")).toContainText(`Suggested rule for a new version. ${RULE}`);
    // the Quant Lab: the version table shows the rule, and the add-version form offers it (six excludable labels; never "not enough history")
    await page.goto("/quant"); await page.getByRole("button", { name: /^Open Breakout/ }).click(); const det = page.getByTestId("strategy-detail");
    await expect(det.getByTestId("version-regime-rule")).toHaveText(RULE);
    const fs = det.getByRole("group", { name: "Regime rule (optional, enforced)" }); await expect(fs.getByRole("checkbox")).toHaveCount(6); await expect(fs.getByRole("checkbox", { name: "strong uptrend" })).not.toBeChecked();
    await expect(fs.getByText("not enough history")).toHaveCount(0);
  });

  // measured on the SETTLED page, as every accessibility spec of this suite does (r5Intelligence, responsive-a11y, operations): the 200 ms page fade-in is not a colour the reader sees.
  // Without this, axe sometimes sampled the empty-state box mid-fade (1 of 3 runs on 27 Nov); the settled colours pass.
  test.use({ reducedMotion: "reduce" });
  for (const theme of ["light", "dark"] as const) for (const width of [1440, 390] as const) {
    test(`the screens with a rule at ${width}px ${theme}: no horizontal page scroll and no accessibility violations`, async ({ page, request }) => {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 900 }); await request.post(`${STUB}/__reset`); await setTheme(page, theme); await signIn(page, REGIME1);
      for (const path of ["/quant/opportunities", "/quant/validation", "/quant/alerts", "/quant"]) {
        await page.goto(path);
        if (path === "/quant") { await page.getByRole("button", { name: /^Open Breakout/ }).click(); await expect(page.getByTestId("sv-regime-rule")).toBeVisible(); }
        if (path === "/quant/validation") { await page.getByRole("button", { name: /^Open Breakout/ }).click(); await expect(page.getByTestId("version-regime-rule")).toBeVisible(); }
        if (path === "/quant/alerts") await expect(page.getByTestId("suggested-regime-rule")).toBeVisible();
        if (path === "/quant/opportunities") await expect(page.getByTestId("link-regime").first()).toBeVisible();
        await page.waitForLoadState("networkidle");
        const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw, `${path}: page scroll width ${o.sw} > viewport ${o.iw}`).toBeLessThanOrEqual(o.iw);
        const r = await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect(r.violations.map((v) => `${path} ${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
      }
    });
  }
});
