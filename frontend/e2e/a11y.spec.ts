import { readFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { A11Y_MATRIX, ADMIN, TRADER, WCAG_TAGS, expect, setTheme, settled, signIn, test } from "./fixtures";

/**
 * The rebuilt interface (5 Dec 2026): every screen a role may open, plus the Dashboard's section pages, in light and dark at phone and desktop width.
 * Each page must have no WCAG 2.2 AA violation (axe) and must not scroll sideways. All problems are collected so one run lists everything.
 */
const TABLE = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/routeAccess.json"), "utf8")) as { ids: Record<string, string>; routes: Record<string, { TRADER: boolean; ADMIN: boolean }> };
const EXTRA: Record<"TRADER" | "ADMIN", string[]> = {
  TRADER: [],
  ADMIN: ["status", "alerts", "services", "workers", "scheduler", "providers", "capture", "spend", "backups", "audit"].map((s) => `/admin/operations?s=${s}`).concat(["/admin/observability?show=problems", "/opportunities?s=candidates", "/opportunities?s=scan", "/opportunities?s=ideas", "/opportunities?s=auto", "/admin/ai?s=models", "/admin/ai?s=budget", "/admin/ai?s=spend"]),
};
for (const m of A11Y_MATRIX) for (const [role, who] of [["TRADER", TRADER], ["ADMIN", ADMIN]] as const) {
  test(`${m.theme} ${m.width}px ${role}: every screen is accessible and does not scroll sideways`, async ({ page }) => {
    test.setTimeout(900_000);
    await page.setViewportSize({ width: m.width, height: 900 }); await setTheme(page, m.theme); await signIn(page, who);
    const paths = Object.entries(TABLE.routes).filter(([, a]) => a[role]).map(([r]) => r.replace("[id]", TABLE.ids[r] ?? "x")).concat(EXTRA[role]);
    const problems: string[] = [];
    for (const p of paths) {
      await page.goto(p); await page.waitForLoadState("networkidle"); await settled(page).catch(() => undefined);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (wide > 1) problems.push(`${p}: scrolls sideways by ${wide}px`);
      const r = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      for (const v of r.violations) problems.push(`${p}: ${v.id} (${v.impact}) x${v.nodes.length}: ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")}`);
    }
    expect(problems, problems.join("\n")).toEqual([]);
  });
}
