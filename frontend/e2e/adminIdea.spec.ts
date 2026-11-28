import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { ADMIN, TRADER, expect, setTheme, settled, signIn, test } from "./fixtures";

/**
 * Phase 7 step 9 (GR-04): an administrator's own idea, the third candidate origin. Stub data: the stub mirrors the server's level rules and codes; the structure screen, the safety state and the database
 * guards are proven against real PostgreSQL in tests/integration/opportunity/adminIdea.test.ts.
 */
async function openForm(page: Page) {
  await page.goto("/opportunities"); const fold = page.getByTestId("idea-fold"); await expect(fold).toBeVisible();
  await fold.locator("summary").click(); await expect(page.getByTestId("admin-idea")).toBeVisible();
}
async function fill(page: Page, o: { stop?: string } = {}) {
  const f = page.getByRole("form", { name: "Submit an idea of your own" });
  await f.getByLabel("Instrument").fill("nifty"); await f.getByLabel("Entry price").fill("24500"); await f.getByLabel("Stop-loss").fill(o.stop ?? "24400"); await f.getByLabel("Invalidation level").fill("24400");
  await f.getByLabel("What would prove it wrong").fill("a close below 24400"); await f.getByLabel("Targets").fill("24650, 24800"); await f.getByLabel("Thesis").fill("Holds the breakout above the morning range with the trend up");
  return f;
}
test.describe("Phase 7: an administrator's own idea", () => {
  test("an administrator submits an idea; it becomes a NEW candidate labelled as an administrator's idea, with its missing evidence shown", async ({ page }) => {
    await signIn(page, ADMIN); await openForm(page);
    await expect(page.getByRole("button", { name: "Administrator's idea" })).toBeVisible(); // the third origin has its own quick view
    const f = await fill(page); await f.getByRole("button", { name: "Submit the idea" }).click();
    const done = page.getByTestId("idea-created"); await expect(done).toContainText("New candidate created"); await expect(done).toContainText("The structure check could not run");
    await done.getByRole("link", { name: "Open it" }).click();
    await expect(page).toHaveURL(/\/opportunities\/00000000-0000-4000-9000-/);
    await expect(page.getByText("Administrator's idea").first()).toBeVisible();
    await expect(page.getByTestId("ev-missing")).toContainText("STRUCTURE_UNCHECKED");
    await expect(page.getByTestId("evidence-balance")).toContainText("not a verdict");
  });
  test("a refused idea is explained in words, and nothing is created", async ({ page }) => {
    await signIn(page, ADMIN); await openForm(page);
    const f = await fill(page, { stop: "24600" }); await f.getByRole("button", { name: "Submit the idea" }).click();
    const box = page.getByTestId("idea-refused"); await expect(box).toContainText("Not created"); await expect(box).toContainText("below the entry for a buy");
    await expect(page.getByTestId("idea-created")).toHaveCount(0);
  });
  test("a trader cannot submit one: the relay refuses the write", async ({ page }) => {
    await signIn(page, TRADER);
    const r = await page.request.post("/api/session/admin/opportunities/ideas", { data: { underlying: "NIFTY", side: "BUY", entryKind: "at", entryLow: 100, entryHigh: 100, stopLoss: 98, targets: [104, 106], invalidationPrice: 98, invalidationCondition: "a close below 98 voids it", thesis: "a thesis that is long enough for the rule", timeframe: "INTRADAY", ttlMinutes: 60 } });
    expect([403, 404]).toContain(r.status());
  });
  for (const theme of ["light", "dark"] as const) for (const width of [1280, 390]) {
    test(`${theme} ${width}px: the open idea form passes axe with no sideways scroll`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 }); await setTheme(page, theme); await signIn(page, ADMIN); await openForm(page);
      const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw).toBeLessThanOrEqual(o.iw);
      await settled(page); // default motion: axe measures the settled colours, not a fade in progress
      const r = await new AxeBuilder({ page }).include("[data-testid='idea-fold']").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
    });
  }
});
