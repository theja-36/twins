import { A11Y_MATRIX, STUB, TRADER, expect, expectAccessible, setTheme, signIn, test } from "./fixtures";

/** Phase 10 step 43 (0101): the trader's Telegram link, over the REAL captured routes (e2e/fixtures/telegramLink.sample.json): a one-time code with the bot's link, then (as the bot would record it) linked, then unlinked. */
test.describe("Telegram signals (step 43)", () => {
  test.afterEach(async ({ request }) => { await request.post(`${STUB}/__reset`); });
  test("a trader gets a one-time code on Capital & Risk; once linked, Settings shows it; unlinking returns to 'not linked'", async ({ page, request }) => {
    await request.post(`${STUB}/__reset`);
    await signIn(page, TRADER); await page.goto("/capital-risk");
    const card = page.getByTestId("tg-link"); await expect(card).toContainText("Not linked");
    await page.getByRole("button", { name: "Link Telegram: get a code" }).click();
    await expect(page.getByTestId("tg-code-value")).toHaveText(/^TW-[23456789A-HJKMNP-Z]{8}$/);
    await expect(page.getByTestId("tg-open")).toHaveAttribute("href", /^https:\/\/t\.me\/twins_signals_test_bot\?start=TW-/);
    await request.post(`${STUB}/__tg-link?email=${encodeURIComponent(TRADER.email)}`); // what the bot records when the code arrives from the trader's chat
    await page.goto("/settings"); await expect(page.getByTestId("tg-summary")).toContainText("Linked to @synthetic_trader");
    await expect(page.getByTestId("set-telegram").getByRole("link", { name: "Change", exact: true })).toHaveAttribute("href", "/capital-risk#cr-t");
    await page.goto("/capital-risk"); await expect(card).toContainText("Linked to @synthetic_trader");
    await page.getByRole("button", { name: "Unlink Telegram" }).click();
    await expect(page.getByTestId("tg-unlinked")).toContainText("Unlinked"); await expect(card).toContainText("Not linked");
  });
  for (const { theme, width } of A11Y_MATRIX) test(`${theme} ${width}px: the link card with a one-time code passes axe`, async ({ page, request }) => { // FE-11 (audit: telegramLink had no axe)
    await request.post(`${STUB}/__reset`); await page.setViewportSize({ width, height: 900 }); await setTheme(page, theme); await signIn(page, TRADER); await page.goto("/capital-risk");
    await page.getByRole("button", { name: "Link Telegram: get a code" }).click(); await expect(page.getByTestId("tg-code-value")).toBeVisible();
    await expectAccessible(page, "[data-testid='tg-link']");
  });
});
