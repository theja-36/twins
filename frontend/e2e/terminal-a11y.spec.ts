import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { ADMIN, TRADER, WCAG_TAGS, expect, settled, test } from "./fixtures";
import { FRAME, type Role, loaded, openableBy, signInTerminal } from "./terminal";

/**
 * Terminal interface, accessibility and layout (final rebuild, Dec 2026). Every route a role may open (the access table, detail routes included), in the terminal interface, at
 * 1440x900, 768x1024 and 375x812:
 * - no sideways page scroll;
 * - axe WCAG 2.2 AA (WCAG_TAGS, colour contrast included) reports nothing, measured on the settled page (data loaded, finite animations finished);
 * - no inline `style` attribute inside the terminal root `.tw-ds` (the terminal styles are class-based so a strict CSP can drop inline styles), except the documented embeds below.
 * Keyboard (at 1440): the first Tab reaches the skip link and following it moves focus to <main>; the page's first tab list follows ArrowRight, Home and End (WAI-ARIA tabs).
 * Failures are collected route by route and reported together, so one run lists every problem.
 */
const WHO: Record<Role, { email: string; password: string }> = { ADMIN, TRADER };
const VIEWPORTS = [{ width: 1440, height: 900 }, { width: 768, height: 1024 }, { width: 375, height: 812 }] as const;
/**
 * Documented exceptions to the no-inline-style rule: the CLASSIC analytics sections embedded unchanged by the terminal (their charts size bars and meters with inline styles):
 * - Performance > Results (src/terminal/areas/performance/ResultsTab.tsx mounts the classic insights sections in `data-testid="insights-body"`);
 * - Insights (src/terminal/areas/research/InsightsTab.tsx mounts them in `.rs-classic[data-testid="insights-section"]`).
 * Nothing else inside `.tw-ds` may carry a style attribute.
 */
const STYLE_EXEMPT = '[data-testid="insights-body"], [data-testid="insights-section"]';

async function inlineStyles(page: Page): Promise<string[]> {
  return page.evaluate((exempt) => [...document.querySelectorAll(".tw-ds [style]")].filter((el) => !el.closest(exempt))
    .map((el) => `<${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${typeof el.className === "string" && el.className ? `.${el.className.trim().split(/\s+/).join(".")}` : ""} style="${el.getAttribute("style")}">`).slice(0, 5), STYLE_EXEMPT);
}

async function keyboard(page: Page, path: string, problems: string[]): Promise<void> {
  // skip link first, then into main (called on a freshly loaded page that nothing has focused yet)
  await page.keyboard.press("Tab");
  const first = await page.evaluate(() => ({ text: document.activeElement?.textContent?.trim() ?? "", href: document.activeElement?.getAttribute("href") ?? "" }));
  if (first.text !== "Skip to content" || first.href !== "#main") { problems.push(`${path}: the first Tab reached "${first.text}" (${first.href}), not the skip link`); return; }
  await page.keyboard.press("Enter");
  try { await expect.poll(() => page.evaluate(() => document.activeElement?.id ?? ""), { timeout: 3_000 }).toBe("main"); } catch { problems.push(`${path}: the skip link did not move focus to main`); }
  // the page's first tab list (an area's sections): End, Home, ArrowRight
  const list = page.locator("main [role='tablist']").first();
  if ((await list.count()) === 0) return;
  const n = await list.getByRole("tab").count(); if (n < 2) return;
  const selected = (): Promise<number> => list.getByRole("tab").evaluateAll((els) => els.findIndex((e) => e.getAttribute("aria-selected") === "true"));
  const name = (await list.getAttribute("aria-label")) ?? "tablist";
  for (const [key, want] of [["End", n - 1], ["Home", 0], ["ArrowRight", 1]] as const) {
    const at = await selected(); if (at < 0) { problems.push(`${path}: "${name}" has no selected tab`); return; }
    await list.getByRole("tab").nth(at).focus(); await page.keyboard.press(key);
    try { await expect.poll(selected, { timeout: 5_000 }).toBe(want); } catch { problems.push(`${path}: "${name}" ${key} selected tab ${await selected()} instead of ${want}`); return; }
    try { await expect(list.getByRole("tab").nth(want)).toBeFocused({ timeout: 3_000 }); } catch { problems.push(`${path}: "${name}" ${key} did not move focus to the selected tab`); }
    await page.waitForLoadState("networkidle");
  }
}

for (const role of ["ADMIN", "TRADER"] as const) for (const vp of VIEWPORTS) {
  test(`${role} ${vp.width}x${vp.height}: every terminal route has no sideways scroll, no axe WCAG 2.2 AA violation and no stray inline style${vp.width === 1440 ? "; skip link and tab lists work by keyboard" : ""}`, async ({ page }) => {
    test.setTimeout(900_000);
    await page.setViewportSize(vp); await signInTerminal(page, WHO[role]);
    const problems: string[] = [];
    for (const path of openableBy(role)) {
      await page.goto(path);
      try { await loaded(page); } catch { problems.push(`${path}: still loading after 15 s`); }
      if (!(await page.locator(FRAME).count())) { problems.push(`${path}: not rendered in the terminal frame`); continue; }
      try { await settled(page); } catch { /* an animation still running after 5 s is reported by axe if it matters */ }
      const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
      if (o.sw > o.iw) problems.push(`${path}: page scrolls sideways (${o.sw} > ${o.iw})`);
      const r = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      for (const v of r.violations) problems.push(`${path}: axe ${v.id}: ${v.nodes.slice(0, 4).map((x) => x.target.join(" ")).join(" | ")}`);
      for (const s of await inlineStyles(page)) problems.push(`${path}: inline style ${s}`);
      if (vp.width === 1440) await keyboard(page, path, problems);
    }
    expect(problems).toEqual([]);
  });
}
