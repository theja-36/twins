import AxeBuilder from "@axe-core/playwright";
import { ADMIN, TRADER, expect, setTheme, settled, signIn, test } from "./fixtures";

/**
 * B-11 (Phase 5 step 6): the stress test of the trader's own open paper positions on Capital & Risk. Stub data (synthetic). The real API's output is parsed by the same relay schema in
 * tests/integration/api-contracts/paperAndControlShapes.test.ts.
 */
test.describe("Capital & Risk: stress test", () => {
  test("a trader sees each scenario against their daily loss limit, the breach, the left-out option and the method; nothing on it writes", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/capital-risk");
    const panel = page.getByTestId("stress-test"); await expect(panel).toBeVisible();
    await expect(panel.getByText(/daily loss limit of 2% of your available capital/)).toBeVisible(); await expect(panel.getByText("At least one scenario breaches it.")).toBeVisible();
    const table = panel.getByRole("table", { name: "Stress scenarios for your open paper positions" });
    await expect(table.getByRole("row")).toHaveCount(6); // header + five scenarios
    await expect(table.getByRole("row", { name: /Gap down -10%/ }).getByText("BREACHED")).toBeVisible();
    await expect(page.getByTestId("stress-excluded").getByText(/NIFTY 24500 CE/)).toBeVisible();
    // RA-07 (step 31): with no calendar history and no platform daily bars there is no event figure, and the panel says which inputs are missing
    await expect(page.getByTestId("stress-events-missing")).toHaveText(/no economic calendar history is configured on this system; and no platform dataset holds daily bars of NSE:NIFTY/);
    await expect(page.getByTestId("stress-events").getByRole("table")).toHaveCount(0);
    await page.getByTestId("stress-method").locator("summary").click(); await expect(page.getByTestId("stress-method").getByText(/beta 1/)).toBeVisible();
    await expect(panel.getByRole("button", { name: /save|approve|reject|close|exit|place|order|buy|sell/i })).toHaveCount(0); // a what-if: it writes nothing
  });
  test("a trader with no open position is told there is nothing to stress", async ({ page }) => {
    await signIn(page, { email: "empty@example.test", password: "empty-pass-123" }); await page.goto("/capital-risk");
    await expect(page.getByTestId("stress-test").getByText(/nothing to stress/)).toBeVisible();
  });
  test("an administrator never reaches it: the screen is refused and the relay answers 404", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/capital-risk");
    await expect(page.getByRole("heading", { name: "Not available to administrators" })).toBeVisible();
    expect((await page.request.get("/api/session/risk/stress?accountId=00000000-0000-4000-8000-000000000901")).status()).toBe(404);
  });
  for (const theme of ["light", "dark"] as const) for (const width of [1280, 390]) {
    test(`${theme} ${width}px: the open method fold and the table pass axe with no sideways scroll`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 }); await setTheme(page, theme); await signIn(page, TRADER); await page.goto("/capital-risk");
      await expect(page.getByTestId("stress-test")).toBeVisible(); await page.getByTestId("stress-method").locator("summary").click();
      const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw).toBeLessThanOrEqual(o.iw);
      await settled(page); // default motion: axe measures the settled colours, not a fade in progress
      const r = await new AxeBuilder({ page }).include("[data-testid='stress-test']").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
    });
  }
});
