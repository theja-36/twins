import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { ADMIN, STUB, TRADER, expect, setTheme, settled, signIn, test } from "./fixtures";

/**
 * Phase 8 step 10 (GR-05): the administrator's approval before distribution, walked in the browser against the SYNTHETIC stub backend (labelled FIXTURE). The stub mirrors who may review, the
 * final review and the reason rule; the feed-owner gate, the safety state, the database door, row-level security and the distribution cycle are proven against real PostgreSQL in
 * tests/integration/distribution/adminApprovalGate.test.ts. Nothing here orders anything.
 */
/** A relay write from the page itself carries what the browser's own fetch carries: the origin and the CSRF token. Without it the relay refuses every write (403), whatever the role. */
const csrf = async (page: Page) => ({ origin: new URL(page.url()).origin, "x-csrf-token": (await page.context().cookies()).find((c) => c.name === "twins_csrf" || c.name === "__Host-twins_csrf")?.value ?? "" });
async function openQueue(page: Page) {
  await page.goto("/opportunities"); const fold = page.getByTestId("review-fold"); await expect(fold).toBeVisible();
  if ((await fold.getAttribute("open")) === null) await fold.locator("summary").first().click();
  await expect(page.getByTestId("admin-review")).toBeVisible();
  return fold;
}
test.describe("Phase 8: the administrator's approval before distribution", () => {
  test.beforeEach(async ({ page }) => { await page.request.post(`${STUB}/__reset`); });
  test("an administrator approves one candidate and rejects another with a reason; both leave the queue and appear under recent reviews", async ({ page }) => {
    await signIn(page, ADMIN); const fold = await openQueue(page);
    await expect(fold.locator("summary").first()).toContainText("waiting");
    const rows = page.getByTestId("review-row"), before = await rows.count(); expect(before).toBeGreaterThan(1);
    const name = async (i: number) => ((await rows.nth(i).getByRole("link").first().textContent()) ?? "").trim();
    const firstName = await name(0), secondName = await name(1);
    const first = rows.filter({ hasText: firstName }).first(), second = rows.filter({ hasText: secondName }).first(); // follow each row by its name: the list refreshes after every review
    await expect(first).toContainText("FIXTURE");
    await first.getByRole("button", { name: "Approve for distribution" }).click();
    await expect(page.getByTestId("review-done")).toContainText(`${firstName}: approved`);
    await expect(rows).toHaveCount(before - 1); // the reviewed candidate leaves the queue; the confirmation stays

    await second.getByRole("button", { name: "Reject…" }).click();
    await second.getByRole("button", { name: "Reject for every trader" }).click();
    await expect(second.getByRole("alert")).toContainText("at least 5 characters"); // nothing sent without a reason
    await second.getByLabel("Why should it reach no trader?").fill("duplicates an open idea");
    await second.getByRole("button", { name: "Reject for every trader" }).click();
    await expect(page.getByTestId("review-done")).toContainText(`${secondName}: rejected`);
    await expect(rows).toHaveCount(before - 2);

    await page.reload(); await openQueue(page);
    await expect(page.getByTestId("review-row")).toHaveCount(before - 2);
    const recent = page.getByTestId("admin-review").locator("details", { hasText: "Recent reviews" });
    await recent.locator("summary").click();
    const list = page.getByRole("list", { name: "Recent reviews" });
    await expect(list).toContainText("Approved"); await expect(list).toContainText("Rejected"); await expect(list).toContainText("duplicates an open idea");
  });
  test("a second review of the same candidate is refused and explained (a review is final)", async ({ page }) => {
    await signIn(page, ADMIN); await openQueue(page);
    const id = (await page.getByTestId("review-row").first().getByRole("link").first().getAttribute("href"))?.split("/").pop() ?? "";
    const once = await page.request.post(`/api/session/admin/opportunities/${id}/review`, { headers: await csrf(page), data: { decision: "APPROVED" } }); expect(once.status()).toBe(200); // reviewed elsewhere (another tab, another administrator)
    await page.getByTestId("review-row").first().getByRole("button", { name: "Approve for distribution" }).click(); // this panel still shows it: the server answers
    await expect(page.getByTestId("review-refused")).toContainText("already has a review. A review is final.");
  });
  test("a trader sees no queue and cannot review: the relay refuses both", async ({ page }) => {
    await signIn(page, TRADER);
    const q = await page.request.get("/api/session/admin/opportunities/review-queue?limit=50"); expect([403, 404]).toContain(q.status());
    await page.goto("/opportunities");
    const r = await page.request.post("/api/session/admin/opportunities/00000000-0000-4000-8000-000000000004/review", { headers: await csrf(page), data: { decision: "APPROVED" } }); // a valid CSRF token: refused for the ROLE
    expect([403, 404]).toContain(r.status()); expect((await r.json()) as { error?: string }).toMatchObject({ error: expect.stringMatching(/FORBIDDEN|NOT_FOUND/) });
    await expect(page.getByTestId("review-fold")).toHaveCount(0);
  });
  for (const theme of ["light", "dark"] as const) for (const width of [1280, 390]) {
    test(`${theme} ${width}px: the open approval queue passes axe with no sideways scroll`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 }); await setTheme(page, theme); await signIn(page, ADMIN); await openQueue(page);
      await page.getByTestId("review-row").first().getByRole("button", { name: "Reject…" }).click(); // the reason field is part of the checked state
      const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw).toBeLessThanOrEqual(o.iw);
      await settled(page); // default motion: axe measures the settled colours, not a fade in progress
      const r = await new AxeBuilder({ page }).include("[data-testid='review-fold']").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
    });
  }
});
