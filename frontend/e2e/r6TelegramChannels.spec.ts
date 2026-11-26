import AxeBuilder from "@axe-core/playwright";
import { STUB, TRADER, expect, setTheme, signIn, test } from "./fixtures";

/**
 * Telegram channels (administrator, D25/D33) through the REAL frontend and BFF (strict relay schemas) against the stub, which serves REAL service output captured in e2e/fixtures/r6.telegram.json
 * (synthetic channel content): from a channel to its claims, a claim compared with archived history known at its time, the Telegram candidates and the imported score tables. Nothing here ranks
 * a channel: reliability needs resolved real outcomes and the screen says so.
 */
const ADMIN_TG = { email: "tgchan@example.test", password: "tgchan-pass-123" };
test.describe("Telegram channels (administrator)", () => {
  test.beforeEach(async ({ request }) => { await request.post(`${STUB}/__reset`); });

  test("a channel's claims and pipeline, a claim compared with history known at its time, candidates and score tables on request; no reliability is ranked", async ({ page }) => {
    await signIn(page, ADMIN_TG); await page.goto("/channels");
    await expect(page.getByRole("heading", { name: "Telegram channels", level: 1 })).toBeVisible();
    await expect(page.locator("main")).toContainText("Claims received"); await expect(page.locator("main")).toContainText("90");
    const list = page.getByRole("table", { name: "Telegram channels" }); await expect(list).toContainText("***feb9"); await expect(list.locator("tbody tr")).toHaveCount(10);
    await page.getByRole("button", { name: "Open channel ***feb9" }).click(); const ch = page.getByTestId("tg-channel");
    await expect(ch.getByTestId("tg-no-reliability")).toContainText("never how good the calls were");
    const claims = ch.getByRole("table", { name: "Claims from this channel" }); await expect(claims).toContainText("BUY NIFTY 24500 CE · entry at 100 · stop 80 · targets 120, 140 · expiry 2024-06-20");
    const kindReq = page.waitForRequest((r) => r.url().includes("/api/session/intelligence/claims") && r.url().includes("kind=ambiguous")); await ch.getByRole("button", { name: "Ambiguous" }).click(); await kindReq;
    await expect(ch.getByText("No claim of this kind from this channel.")).toBeVisible(); await ch.getByRole("button", { name: "All" }).click();
    await claims.getByRole("button", { name: /^Open claim posted/ }).click(); const cl = page.getByTestId("tg-claim");
    await cl.getByRole("button", { name: "Compare with history" }).click(); const m = page.getByTestId("tg-matches");
    await expect(m.locator('[data-code="INSUFFICIENT_EVIDENCE"]')).toBeVisible(); await expect(m).toContainText("12 archived cases dated before this claim were considered");
    await expect(m.getByRole("table", { name: "Closest archived cases" })).toBeVisible(); await expect(m).toContainText("not a prediction");
    await page.locator("summary", { hasText: "Telegram candidates" }).click(); await page.getByRole("button", { name: "Load Telegram candidates" }).click(); await expect(page.getByRole("table", { name: "Telegram candidates" })).toBeVisible();
    await page.locator("summary", { hasText: "Imported history: score tables" }).click(); await page.getByRole("button", { name: "Load score tables" }).click(); await expect(page.getByRole("table", { name: "Imported history score tables" })).toContainText("high trust");
  });

  test("D33: a trader has no such screen and every Telegram intelligence read answers 404", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/channels"); await expect(page.getByRole("heading", { name: "Telegram channels", level: 1 })).toHaveCount(0);
    for (const u of ["/intelligence/channels", "/intelligence/claims", "/intelligence/pipeline", "/intelligence/candidates", "/intelligence/archive/channels"]) expect((await page.request.get(`/api/session${u}`)).status(), u).toBe(404);
  });

  for (const theme of ["light", "dark"] as const) test(`accessible with a channel and a claim open (${theme})`, async ({ page }) => {
    await setTheme(page, theme); await signIn(page, ADMIN_TG); await page.goto("/channels");
    await page.getByRole("button", { name: "Open channel ***feb9" }).click(); await page.getByTestId("tg-channel").getByRole("button", { name: /^Open claim posted/ }).click(); await page.getByRole("button", { name: "Compare with history" }).click(); await expect(page.getByTestId("tg-matches")).toBeVisible();
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
  });
});
