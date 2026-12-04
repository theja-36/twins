import type { Page } from "@playwright/test";
import { ADMIN, TRADER, WEB_ORIGIN, expect, signIn, test } from "./fixtures";
import { FRAME } from "./terminal";

/**
 * Terminal interface, the switch (final rebuild, Dec 2026). GET /ui-mode?to=terminal|classic&back=<path> (src/app/ui-mode/route.ts) stores the display choice in the `twins_ui` cookie and
 * returns to `back` on the configured public origin; only a same-origin path (letters, digits, "/", "_", "-") is accepted, anything else lands on "/". The terminal's "Classic interface"
 * link switches back. The cookie grants nothing: both interfaces sit behind the same session and permission checks.
 */
const uiCookie = async (page: Page) => (await page.context().cookies(WEB_ORIGIN)).find((c) => c.name === "twins_ui");

test.describe("Terminal interface switch", () => {
  test("a trader switches to the terminal and lands on the page named in `back`, then returns to the classic interface", async ({ page }) => {
    await signIn(page, TRADER);
    await page.goto("/paper"); await expect(page.locator(FRAME)).toHaveCount(0); // classic by default
    await page.goto("/ui-mode?to=terminal&back=/paper");
    await expect(page).toHaveURL(`${WEB_ORIGIN}/paper`);
    await expect(page.locator(FRAME)).toBeVisible(); await expect(page.locator("main h1").first()).toBeVisible();
    const c = await uiCookie(page); expect(c?.value).toBe("terminal"); expect(c?.path).toBe("/"); expect(c?.sameSite).toBe("Lax");
    await page.getByRole("link", { name: "Classic interface" }).click();
    await page.waitForURL(`${WEB_ORIGIN}/paper`); await page.waitForLoadState("networkidle");
    await expect(page.locator(FRAME)).toHaveCount(0); expect((await uiCookie(page))?.value).toBe("classic");
  });

  test("an administrator switches with a nested `back` path and the Classic interface link keeps the page", async ({ page }) => {
    await signIn(page, ADMIN);
    await page.goto("/ui-mode?to=terminal&back=/admin/audit");
    await expect(page).toHaveURL(`${WEB_ORIGIN}/admin/audit`); await expect(page.locator(FRAME)).toBeVisible();
    const link = page.getByRole("link", { name: "Classic interface" });
    await expect(link).toHaveAttribute("href", `/ui-mode?to=classic&back=${encodeURIComponent("/admin/audit")}`);
    await link.click(); await page.waitForURL(`${WEB_ORIGIN}/admin/audit`); await page.waitForLoadState("networkidle");
    await expect(page.locator(FRAME)).toHaveCount(0); expect((await uiCookie(page))?.value).toBe("classic");
  });

  test("an unsafe `back` is refused: the switch lands on / of this origin, never elsewhere", async ({ page }) => {
    await signIn(page, TRADER);
    for (const back of ["//evil.example", "https://evil.example", "/\\evil.example", "///evil.example", "javascript:alert(1)", "/paper?next=//evil.example", "/%2F%2Fevil.example"]) {
      const r = await page.request.get(`${WEB_ORIGIN}/ui-mode?to=terminal&back=${encodeURIComponent(back)}`, { maxRedirects: 0 });
      expect(r.status(), back).toBe(303);
      const to = new URL(r.headers()["location"] ?? "", WEB_ORIGIN);
      expect(to.origin, back).toBe(new URL(WEB_ORIGIN).origin); expect(to.pathname, back).toBe("/");
    }
    // and in the browser: the trader lands on their own Overview, in the terminal
    await page.goto(`/ui-mode?to=terminal&back=${encodeURIComponent("//evil.example")}`);
    await expect(page).toHaveURL(`${WEB_ORIGIN}/`); await expect(page.locator(FRAME)).toBeVisible();
  });

  test("an unknown `to` changes nothing but still returns to a safe `back`", async ({ page }) => {
    await signIn(page, TRADER);
    await page.goto("/ui-mode?to=terminal&back=/paper"); expect((await uiCookie(page))?.value).toBe("terminal");
    const r = await page.request.get(`${WEB_ORIGIN}/ui-mode?to=other&back=/paper`, { maxRedirects: 0 });
    expect(r.status()).toBe(303); expect(new URL(r.headers()["location"] ?? "", WEB_ORIGIN).pathname).toBe("/paper");
    expect(r.headers()["set-cookie"] ?? "").not.toContain("twins_ui");
    expect((await uiCookie(page))?.value).toBe("terminal");
  });
});
