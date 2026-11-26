import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { ADMIN, expect, signIn, test } from "./fixtures";

/** Stage 10.8: marketplace through the real standalone build against the stub backend (UI and relay behaviour; real isolation is proven against real Docker in tests/integration/marketplace). */
const who = (n: string) => ({ email: `${n}@example.test`, password: `${n}-pass-123` });
const a11y = async (page: Page): Promise<void> => { await page.emulateMedia({ reducedMotion: "reduce" }); await page.waitForLoadState("networkidle"); const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze(); expect(r.violations.map((v) => v.id)).toEqual([]); };
const csrf = async (page: Page) => ({ origin: new URL(page.url()).origin, "x-csrf-token": (await page.context().cookies()).find((c) => c.name === "twins_csrf")?.value ?? "" });

test.describe.serial("Open-source marketplace (Stage 10.8)", () => {
  test("the catalogue is honest: runtime state, never-granted permissions, a rejected module says why, and nothing installs before an administrator approves", async ({ page }) => {
    await signIn(page, who("mkt1")); await page.goto("/integrations#modules");
    const cat = page.getByRole("table", { name: "Marketplace catalogue" }); await expect(cat).toContainText("TWINS reference indicators"); await expect(page.getByText("RUNTIME READY")).toBeVisible(); await expect(page.getByText(/order placement/)).toBeVisible();
    await expect(page.getByText("You have no modules installed.")).toBeVisible();
    await cat.getByRole("button", { name: "Review vectorbt" }).click(); const d = page.getByRole("dialog", { name: "vectorbt" }); await expect(d).toContainText("Commons Clause restriction"); await expect(d.getByRole("button", { name: /^Install/ })).toHaveCount(0); await a11y(page); await page.keyboard.press("Escape");
    await cat.getByRole("button", { name: "Review TWINS reference indicators" }).click(); const r = page.getByRole("dialog", { name: "TWINS reference indicators" }); await expect(r.getByRole("button", { name: "Install TWINS reference indicators 1.0.0" })).toBeDisabled();
    const h = await csrf(page); for (const data of [{ moduleId: "twins-reference-sma", version: "1.0.0", idempotencyKey: "idem-0123456789ab", image: "ubuntu:latest" }, { moduleId: "pip install evil", version: "1.0.0", idempotencyKey: "idem-0123456789ab" }, { moduleId: "twins-reference-sma", version: "latest", idempotencyKey: "idem-0123456789ab" }])
      expect((await page.request.post("/api/session/marketplace/installations", { headers: h, data })).status()).toBe(422);
    expect((await page.request.post("/api/session/marketplace/installations", { headers: h, data: { moduleId: "twins-reference-sma", version: "1.0.0", idempotencyKey: "idem-0123456789ab" } })).status()).toBe(409);
  });
  test("an administrator reviews evidence and approves one exact version; a rejected module cannot be approved", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/admin/marketplace"); await expect(page.getByRole("heading", { name: "Marketplace review", level: 1 })).toBeVisible(); const ops = page.getByTestId("admin-market-ops"); await expect(ops).toContainText("Last job heartbeat"); await expect(ops).toContainText("UNKNOWN (no job has run)"); await expect(ops).toContainText("UNKNOWN (not reported)");
    const t = page.getByRole("table", { name: "Catalogue versions" }); await expect(t).toContainText("REJECTED: Licence is not open source"); await expect(t.getByRole("button", { name: "Approve vectorbt 1.2.1" })).toHaveCount(0);
    await t.getByRole("button", { name: "Approve TWINS reference indicators 1.0.0" }).click(); await expect(page.getByTestId("admin-market-done")).toBeVisible(); await expect(t.getByRole("button", { name: "Revoke TWINS reference indicators 1.0.0" })).toBeVisible(); await a11y(page);
  });
  test("install -> disabled -> enable -> run typed input in the sandbox -> uninstall (confirmed); works at phone width", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, who("mkt1")); await page.goto("/integrations#modules");
    await page.getByRole("table", { name: "Marketplace catalogue" }).getByRole("button", { name: "Review TWINS reference indicators" }).click(); const d = page.getByRole("dialog", { name: "TWINS reference indicators" });
    await d.getByRole("button", { name: "Install TWINS reference indicators 1.0.0" }).click(); await expect(d).toContainText("DISABLED until you enable it"); await page.keyboard.press("Escape");
    const mine = page.getByRole("table", { name: "My modules" }); await expect(mine).toContainText("Disabled"); await mine.getByRole("button", { name: "Manage twins-reference-sma" }).click();
    const m = page.getByTestId("module-manage"); await expect(m.getByRole("button", { name: "Run in sandbox" })).toHaveCount(0); await m.getByRole("button", { name: "Enable" }).click();
    await m.getByLabel("Period").fill("2"); await m.getByLabel(/Values/).fill("10, 12, 14"); await m.getByRole("button", { name: "Run in sandbox" }).click();
    await expect(m.getByTestId("job-output")).toHaveText("–, 11.0000, 13.0000"); await expect(m).toContainText("not market data, not advice"); await a11y(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await m.getByRole("button", { name: "Uninstall" }).click(); await page.getByRole("dialog", { name: "Uninstall module?" }).getByRole("button", { name: "Uninstall" }).click();
    await expect(page.getByText("You have no modules installed.")).toBeVisible();
  });
  test("another trader cannot see or act on someone else's installation", async ({ page }) => {
    await signIn(page, who("mkt2")); await page.goto("/integrations#modules"); await expect(page.getByText("You have no modules installed.")).toBeVisible();
    const h = await csrf(page); expect((await page.request.post("/api/session/marketplace/installations/00000000-0000-4000-8000-000000000001/jobs", { headers: h, data: { kind: "UNINSTALL", idempotencyKey: "idem-0123456789ab" } })).status()).toBe(404);
  });
});
