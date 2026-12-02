import { A11Y_MATRIX, ADMIN, TRADER, expect, expectAccessible, setTheme, signIn, test } from "./fixtures";

/**
 * Phase 9 step 30 (OL-02): What if: decisions not taken. HYPOTHETICAL results on a screen of their own, from their own route, over the REAL route output
 * (e2e/fixtures/counterfactuals.sample.json, captured by tests/integration/auth/counterfactualsApi.test.ts). An administrator never reaches it.
 */
const track = (page: import("@playwright/test").Page): string[] => { const seen: string[] = []; let armed = false; page.on("framenavigated", (f) => { if (f === page.mainFrame()) armed = true; }); page.on("request", (r) => { if (!armed) return; const u = new URL(r.url()); if (u.pathname.startsWith("/api/session/")) seen.push(u.pathname.slice("/api/session".length) + u.search); }); return seen; };

test.describe("What if: decisions not taken", () => {
  test("a trader reaches it from Performance; it says HYPOTHETICAL, reads only its own route and never an analytics one", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/performance");
    const link = page.getByRole("link", { name: "What if: decisions not taken" }); await expect(link).toBeVisible();
    await page.waitForLoadState("networkidle"); const seen = track(page); await link.click(); await expect(page).toHaveURL(/\/what-if$/);
    await expect(page.getByRole("heading", { name: "What if: decisions not taken", level: 1 })).toBeVisible();
    await expect(page.getByTestId("hypothetical-badge")).toHaveText("HYPOTHETICAL · NOT YOUR PERFORMANCE");
    const t = page.getByRole("table", { name: "Plans you did not take, and what they would have done" }); await expect(t).toBeVisible();
    await expect(t).toContainText("You declined it"); await expect(t).toContainText("Would have reached its first target"); await expect(t).toContainText("+2.00 R");
    await expect(page.getByTestId("whatif-mean")).toHaveText("+2.00 R gross per plan, over 1"); await expect(page.getByTestId("whatif-sample")).toContainText("too few to read anything into");
    await page.waitForLoadState("networkidle"); expect(seen.filter((s) => !s.startsWith("/auth/") && !s.startsWith("/alerts") && !s.startsWith("/notifications"))).toEqual(["/counterfactuals?limit=200"]); // no analytics, portfolio or outcome read here
    await expect(page.getByRole("link", { name: "Outcomes & performance" })).toHaveAttribute("href", "/performance");
  });
  test("it is not in the trader's rail (reached from Performance only), and an administrator is blocked with no request to the route", async ({ page }) => {
    await signIn(page, TRADER); await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByRole("complementary", { name: "Primary" }).getByRole("link", { name: /What if/ })).toHaveCount(0);
    await page.context().clearCookies(); await signIn(page, ADMIN); const seen = track(page); await page.goto("/what-if");
    await expect(page.getByRole("heading", { name: "Not available to administrators" })).toBeVisible(); await page.waitForLoadState("networkidle");
    expect(seen.filter((s) => s.startsWith("/counterfactuals"))).toEqual([]);
  });
  for (const { theme, width } of A11Y_MATRIX) test(`${theme} ${width}px: the screen passes axe (WCAG 2.2 AA, incl. contrast) with no sideways scroll`, async ({ page }) => { // FE-11
    await page.setViewportSize({ width, height: 900 }); await setTheme(page, theme); await signIn(page, TRADER); await page.goto("/what-if");
    await expect(page.getByRole("heading", { name: "What if: decisions not taken", level: 1 })).toBeVisible(); await expectAccessible(page);
  });
});
