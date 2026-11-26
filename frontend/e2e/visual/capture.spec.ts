import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ADMIN, HUB, INTEL, TRADER, signIn, test } from "../fixtures";

/**
 * One 1440 x 900 screenshot (full page) of every page the responsive sweep lists (e2e/responsive-a11y.spec.ts is the single page inventory), plus a 390 px phone view of the main pages.
 * Synthetic stub data only. Output: $VIS_OUT/<name>.png. Fails only if a page cannot be opened; comparing is a separate step (compare.mjs).
 */
const WHO = { TRADER, ADMIN, INTEL, HUB } as const;
const src = readFileSync(join(__dirname, "..", "responsive-a11y.spec.ts"), "utf8");
const PAGES = [...src.matchAll(/\{ name: "([^"]+)", path: "([^"]+)", who: (TRADER|ADMIN|INTEL|HUB|null) \}/g)].map((m) => ({ name: m[1]!, path: m[2]!, who: m[3] === "null" ? null : WHO[m[3] as keyof typeof WHO] }));
const OUT = process.env["VIS_OUT"] ?? "test-results/visual";
const PHONE = new Set(["sign-in", "trader-overview", "trader-signals", "admin-traders", "admin-platform", "trader-portfolio", "trader-paper"]);
mkdirSync(OUT, { recursive: true });

for (const p of PAGES) {
  test(`capture ${p.name}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" }); // no animation mid-frame: the picture shows the settled page
    if (p.who) await signIn(page, p.who);
    await page.goto(p.path); await page.waitForLoadState("networkidle").catch(() => undefined); await page.waitForTimeout(400);
    await page.screenshot({ path: join(OUT, `${p.name}.png`), fullPage: true });
    if (PHONE.has(p.name)) { await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300); await page.screenshot({ path: join(OUT, `${p.name}.phone.png`), fullPage: false }); }
  });
}
