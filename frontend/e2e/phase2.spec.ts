/**
 * Phase 2 (26 Nov 2026) screens, walked in the browser against the SYNTHETIC stub backend (labelled FIXTURE): the Learn screen (trading education), a LIMIT paper entry, the administrator's
 * REASSIGNMENT action and history, and the IV TERM STRUCTURE panel. The server rules behind them are proven against PostgreSQL in tests/integration/distribution/phase2Workflow.test.ts and
 * tests/unit/api/termStructureView.test.ts. Nothing here orders anything outside the simulation.
 */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { ADMIN, STUB, TRADER, expect, signIn, test } from "./fixtures";

const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const calls = async (page: Page) => (await (await page.request.get(`${STUB}/__approvals`)).json()) as { exec: Array<{ id: string; limitPrice?: string }>; reassign: Array<{ fromTraderId: string; toTraderId: string; reason: string }> };
const a11y = async (page: Page): Promise<void> => { await page.emulateMedia({ reducedMotion: "reduce" }); const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]); };

test.describe("Phase 2", () => {
  test.beforeEach(async ({ page }) => { await page.request.post(`${STUB}/__reset`); });
  test("Learn: five modules from the rail; a lesson opens and links to the screen it explains; accessible", async ({ page }) => {
    await signIn(page, TRADER); await page.getByRole("complementary", { name: "Primary" }).getByRole("link", { name: "Learn" }).click();
    await expect(page.getByRole("heading", { name: "Learn", level: 1 })).toBeVisible();
    await expect(page.getByTestId("learn-index").getByRole("button")).toHaveCount(6); // Phase 4: "All lessons" + the five modules, as status tabs with counts
    await page.getByTestId("lesson-list").getByRole("button", { name: /Market and limit entries/ }).click(); const lesson = page.locator("#lesson-limit-order");
    await expect(lesson).toContainText("between the stop and the planned entry"); await expect(page).toHaveURL(/#lesson-limit-order$/);
    await page.getByTestId("learn-index").getByRole("button", { name: /Risk and position size/ }).click(); await expect(page.getByTestId("lesson-list").getByRole("button")).toHaveCount(3);
    await page.getByTestId("lesson-list").getByRole("button", { name: /Why the size is decided/ }).click(); await page.locator("#lesson-sizing").getByRole("link", { name: "Your capital and limits" }).click(); await expect(page).toHaveURL(/\/settings$/);
    await page.goto("/learn#lesson-rr"); await expect(page.locator("#lesson-rr")).toContainText("Reward-to-risk compares"); // a link from Signals opens its lesson
    await page.goto("/learn"); await a11y(page);
  });
  test("limit entry: the dialog offers Market or Limit; a limit needs a price, is sent with the request, and rests", async ({ page }) => {
    await signIn(page, TRADER); await page.goto(`/decisions/${ID(512)}`);
    await page.getByRole("button", { name: "Approve for paper" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Confirm approval" }).click();
    await page.getByRole("button", { name: "Request paper order" }).click(); const dlg = page.getByRole("dialog", { name: "Request this paper order?" });
    await dlg.getByLabel(/Limit: fill only at this price or better/).check();
    await expect(dlg.getByRole("button", { name: "Confirm paper order" })).toBeDisabled();
    await dlg.getByLabel("Limit price").fill("abc"); await expect(dlg.getByRole("button", { name: "Confirm paper order" })).toBeDisabled();
    await dlg.getByLabel("Limit price").fill("99.5"); await dlg.getByRole("button", { name: "Confirm paper order" }).click();
    await expect(page.getByTestId("execution-done")).toBeVisible();
    expect((await calls(page)).exec.filter((c) => c.id === ID(512))).toEqual([expect.objectContaining({ limitPrice: "99.5" })]);
  });
  test("reassignment: an administrator moves a sent recommendation to another trader with a reason; the history shows it", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/admin/distribution");
    await page.getByRole("button", { name: /^Reassign the recommendation sent to/ }).first().click();
    const dlg = page.getByRole("dialog", { name: "Reassign this recommendation?" });
    await expect(dlg.getByRole("button", { name: "Reassign" })).toBeDisabled();
    const options = await dlg.getByLabel("Send it to").locator("option").allTextContents(); expect(options.length).toBeGreaterThan(1);
    await dlg.getByLabel("Send it to").selectOption({ index: 1 }); await dlg.getByLabel(/Why/).fill("covering for a colleague");
    await dlg.getByRole("button", { name: "Reassign" }).click(); await expect(dlg).toHaveCount(0);
    await expect(page.getByTestId("reassign-outcome").first()).toContainText("Moved");
    const sent = (await calls(page)).reassign; expect(sent).toHaveLength(1); expect(sent[0]!.reason).toBe("covering for a colleague"); expect(sent[0]!.fromTraderId).not.toBe(sent[0]!.toTraderId);
    await a11y(page);
  });
  test("term structure: each expiry with its coverage; missing implied volatility is said, no curve is drawn", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/market");
    const u = page.getByTestId("term-underlying"); await expect(u).toHaveCount(1);
    await expect(u.getByTestId("term-shape")).toContainText("no curve");
    await expect(u.getByTestId("term-missing")).toHaveCount(2); await expect(u.getByTestId("term-missing").first()).toContainText("no implied volatility");
    await expect(page.getByTestId("term-source")).toContainText("counted from the snapshot");
  });
});
