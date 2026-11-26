/**
 * 26 Nov 2026: the trader's APPROVAL INBOX on the Signals screen, walked in the browser against the SYNTHETIC stub backend (labelled FIXTURE). The server rules behind it (version binding,
 * single use, isolation, the database guards) are proven against PostgreSQL in tests/integration/auth/traderInboxApi.test.ts. Nothing here orders anything; external channels show "not connected".
 */
import AxeBuilder from "@axe-core/playwright";
import { ADMIN, STUB, TRADER, expect, signIn, test } from "./fixtures";

const inboxCalls = async (page: import("@playwright/test").Page) => ((await (await page.request.get(`${STUB}/__approvals`)).json()) as { inbox: Array<{ verb: string; reason: string | null }> }).inbox;

test.describe("approval inbox (trader)", () => {
  test.beforeEach(async ({ page }) => { await page.request.post(`${STUB}/__reset`); });
  test("the request shows its size, stop, targets and loss at the stop; delivery says in TWINS, Telegram not connected; it is marked seen", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/signals");
    const inbox = page.getByRole("region", { name: "Approval inbox" }), card = inbox.getByTestId("inbox-item");
    await expect(card).toHaveCount(1); await expect(card).toContainText("BUY NIFTY (PAPER)"); await expect(card).toContainText("1 lot(s) · 75 units"); await expect(card).toContainText("7500.00");
    await expect(card.getByTestId("inbox-deliveries")).toContainText("In TWINS: delivered"); await expect(card.getByTestId("inbox-deliveries")).toContainText("Telegram: not connected");
    await expect(card.getByTestId("inbox-status")).toHaveText("Seen");
    await page.emulateMedia({ reducedMotion: "reduce" });
    const r = await new AxeBuilder({ page }).include("[aria-label=\"Approval requests\"]").withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze(); expect(r.violations.map((v) => v.id)).toEqual([]);
  });
  test("approving needs a confirmation; after it the request is done and no button remains", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/signals");
    const card = page.getByRole("region", { name: "Approval inbox" }).getByTestId("inbox-item");
    await card.getByRole("button", { name: "Approve…" }).click();
    expect(await inboxCalls(page)).toEqual([]); // nothing is sent before the confirmation
    await expect(card.getByTestId("inbox-confirm")).toContainText("at most 7500.00 lost at the stop");
    await card.getByRole("button", { name: "Confirm approval" }).click();
    await page.getByRole("region", { name: "Approval inbox" }).getByRole("button", { name: "All requests" }).click();
    await expect(page.getByRole("region", { name: "Approval inbox" }).getByTestId("inbox-outcome")).toContainText("You approved it");
    await expect(page.getByRole("region", { name: "Approval inbox" }).getByRole("button", { name: "Approve…" })).toHaveCount(0);
    expect((await inboxCalls(page)).map((c) => c.verb)).toEqual(["approve"]);
  });
  test("rejecting needs a reason; the reason is sent with it", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/signals");
    const card = page.getByRole("region", { name: "Approval inbox" }).getByTestId("inbox-item");
    await card.getByRole("button", { name: "Reject…" }).click();
    await expect(card.getByRole("button", { name: "Reject", exact: true })).toBeDisabled();
    await card.getByLabel(/Why are you rejecting it/).fill("not my setup today");
    await card.getByRole("button", { name: "Reject", exact: true }).click();
    await expect(page.getByRole("region", { name: "Approval inbox" }).getByText("Nothing is waiting for your approval.")).toBeVisible();
    expect(await inboxCalls(page)).toEqual([expect.objectContaining({ verb: "reject", reason: "not my setup today" })]);
  });
  test("on a phone the inbox stacks without sideways scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, TRADER); await page.goto("/signals");
    await expect(page.getByRole("region", { name: "Approval inbox" }).getByTestId("inbox-item")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });
  test("an administrator has no inbox: the route answers not found", async ({ page }) => {
    await signIn(page, ADMIN);
    const r = await page.request.get("/api/session/inbox?open=true&limit=50"); expect(r.status()).toBe(404);
  });
});
