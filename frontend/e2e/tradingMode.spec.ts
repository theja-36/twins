import { A11Y_MATRIX, STUB, TRADER, expect, expectAccessible, setTheme, signIn, test } from "./fixtures";

/** 0107: the trader's Paper / Live trading mode, over the REAL route outputs (e2e/fixtures/tradingMode.sample.json). Paper is active; Live is locked and cannot be selected; a LIVE request
 * sent straight to the relay is refused (403 LIVE_MODE_LOCKED) and the screen still shows Paper; Settings shows the summary. */
test.describe("Trading mode: Paper active, Live locked (0107)", () => {
  test.beforeEach(async ({ request }) => { await request.post(`${STUB}/__reset`); });
  test.afterEach(async ({ request }) => { await request.post(`${STUB}/__reset`); });
  test("a trader sees Paper Trading active and Live Trading locked with its gates, confirms Paper, and a direct LIVE request is refused", async ({ page, request }) => {
    await signIn(page, TRADER); await page.goto("/capital-risk");
    const card = page.getByTestId("trading-mode");
    await expect(card).toContainText("Paper Trading — active");
    await expect(card).toContainText("Live Trading — locked: not authorised");
    await expect(page.getByRole("radio", { name: /Live Trading/ })).toBeDisabled();
    await expect(page.getByRole("radio", { name: /Paper Trading/ })).toBeChecked();
    await expect(page.getByTestId("trading-mode-gates")).toContainText("11 of 11 not met");
    await expect(page.getByTestId("trading-mode-effective")).toHaveText("PAPER");
    await expect(page.getByTestId("trading-mode-consistent")).toContainText("CONSISTENT: both paper");
    await page.getByRole("button", { name: "Confirm Paper Trading" }).click();
    await expect(page.getByTestId("trading-mode-saved")).toContainText("Paper Trading (version 1)");
    const csrf = (await page.context().cookies()).find((c) => c.name === "twins_csrf" || c.name === "__Host-twins_csrf")?.value ?? "";
    const r = await page.request.post("/api/session/trading-mode", { headers: { "x-csrf-token": csrf, origin: new URL(page.url()).origin }, data: { mode: "LIVE", expectedVersion: 1 } });
    const refused = { status: r.status(), body: await r.json() };
    expect(refused.status).toBe(403); expect(refused.body.error).toBe("LIVE_MODE_LOCKED");
    expect((await (await request.get(`${STUB}/__trading-mode-refusals`)).json()).refusals).toBe(1);
    await page.reload(); await expect(page.getByTestId("trading-mode-effective")).toHaveText("PAPER"); await expect(card).not.toContainText("Live Trading — active");
    await page.goto("/settings"); await expect(page.getByTestId("trading-mode-summary")).toContainText("Live Trading — locked: not authorised");
    await expect(page.getByTestId("set-trading-mode").getByRole("link", { name: "Details", exact: true })).toHaveAttribute("href", "/capital-risk#cr-m");
  });
  for (const { theme, width } of A11Y_MATRIX) test(`${theme} ${width}px: the trading mode card passes axe`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 }); await setTheme(page, theme);
    await signIn(page, TRADER); await page.goto("/capital-risk"); await expect(page.getByTestId("trading-mode")).toBeVisible();
    await expectAccessible(page, "[data-testid='trading-mode']");
  });
});
