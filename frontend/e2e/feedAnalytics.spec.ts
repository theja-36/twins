import AxeBuilder from "@axe-core/playwright";
import { ADMIN, TRADER, expect, setTheme, settled, signIn, test } from "./fixtures";

/**
 * Phase 6 steps 7-8: the calculated options analytics (Market Intelligence, section 8) and the feed freshness, quality and lineage report (Data Sources, section 5). Stub data: the REAL view code's output on a
 * SYNTHETIC feed directory (e2e/fixtures/feedAnalytics.sample.json). The same output shapes from the real API are parsed by the relay schemas in tests/unit/api/feedAnalytics.test.ts.
 */
test.describe("Phase 6: options analytics and feed quality", () => {
  test("an administrator sees calculated volatility and liquidity on Market, with the reasons for what cannot be computed", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/market");
    const p = page.getByTestId("options-analytics"); await expect(p).toBeVisible();
    await expect(p.getByText(/these are not provider figures/)).toBeVisible();
    await expect(p.getByRole("table", { name: /Historical volatility by underlying/ }).getByRole("row")).toHaveCount(3); // header + NIFTY + BANKNIFTY
    await expect(p.getByRole("table", { name: /Option chains/ }).getByText("needs two observations of the same contract").first()).toBeVisible();
    await expect(page.getByTestId("greeks-reason")).toContainText("D9");
  });
  test("an administrator sees each feed file's freshness, quality and lineage on Data Sources; reconciliation is unavailable", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/admin/data-sources");
    const q = page.getByTestId("feed-quality"); await expect(q).toBeVisible();
    await expect(q.getByRole("table", { name: "Market feed files: freshness and quality" }).getByRole("row")).toHaveCount(7);
    await expect(page.getByTestId("reconciliation")).toContainText("needs a second provider's data");
    await page.getByTestId("feed-lineage").locator("summary").click(); await expect(page.getByTestId("feed-lineage")).toContainText("SHA-256");
  });
  test("a trader reaches neither: both screens are refused and both relay routes answer 404 or 403", async ({ page }) => {
    await signIn(page, TRADER);
    for (const path of ["/market", "/admin/data-sources"]) { await page.goto(path); await expect(page.getByRole("heading", { name: "Not available to you" })).toBeVisible(); }
    expect((await page.request.get("/api/session/quant/options-analytics")).status()).toBe(404);
    expect([403, 404]).toContain((await page.request.get("/api/session/admin/data-quality")).status());
  });
  for (const theme of ["light", "dark"] as const) for (const width of [1280, 390]) {
    test(`${theme} ${width}px: both panels with their folds open pass axe with no sideways scroll`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 }); await setTheme(page, theme); await signIn(page, ADMIN);
      for (const [path, id, fold] of [["/market", "options-analytics", "analytics-method"], ["/admin/data-sources", "feed-quality", "feed-lineage"]] as const) {
        await page.goto(path); await expect(page.getByTestId(id)).toBeVisible(); await page.getByTestId(fold).locator("summary").click();
        const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw, path).toBeLessThanOrEqual(o.iw);
        await settled(page); // default motion: axe measures the settled colours, not a fade in progress
        const r = await new AxeBuilder({ page }).include(`[data-testid='${id}']`).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect(r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`), path).toEqual([]);
      }
    });
  }
});
