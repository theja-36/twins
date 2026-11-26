import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { ADMIN, TRADER, expect, signIn, test } from "./fixtures";

/**
 * Phase 3 (26 Nov 2026): the screen-level layouts. Each test checks that a redesigned screen leads with what the user acts on, that its new structure is keyboard-operable and
 * accessible, and that it still shows only what the (stub) backend sent. SYNTHETIC data: the stub backend on the spare port, never a real provider.
 */
const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const a11y = async (page: Page, scope?: string): Promise<void> => {
  await page.emulateMedia({ reducedMotion: "reduce" }); await page.waitForLoadState("networkidle"); // as the other specs: axe never runs mid-transition
  let b = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]); if (scope) b = b.include(scope);
  const r = await b.analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
};
const noSideScroll = async (page: Page): Promise<void> => { const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw).toBeLessThanOrEqual(o.iw); };

test.describe("Phase 3 screen layouts", () => {
  test("decision detail leads with the trade (identity, levels ladder, key figures) and keeps its records in keyboard-operable tabs", async ({ page }) => {
    await signIn(page, TRADER); await page.goto(`/decisions/${ID(512)}`);
    const hero = page.getByTestId("decision-hero"); await expect(hero).toBeVisible();
    await expect(hero.getByTestId("trade-identity")).toContainText("Buy"); await expect(hero.getByTestId("trade-levels")).toBeVisible();
    await expect(hero.getByTestId("trade-levels")).toContainText("Stop"); await expect(hero.getByTestId("trade-levels")).toContainText("Target 1");
    const box = await hero.boundingBox(), rail = await page.locator("aside.wrail").boundingBox(); expect(box && rail).toBeTruthy(); // desktop: main and the decision rail side by side
    if (box && rail) expect(rail.x).toBeGreaterThan(box.x);
    const tabs = page.getByRole("tablist", { name: "Decision records" }); const first = tabs.getByRole("tab").first();
    await expect(first).toHaveAttribute("aria-selected", "true"); await first.focus(); await page.keyboard.press("ArrowRight");
    await expect(tabs.getByRole("tab").nth(1)).toHaveAttribute("aria-selected", "true"); await expect(tabs.getByRole("tab").nth(1)).toBeFocused();
    await page.keyboard.press("End"); await expect(tabs.getByRole("tab").last()).toHaveAttribute("aria-selected", "true"); await expect(page.getByRole("tabpanel")).toContainText(/Provenance|none linked/);
    await page.keyboard.press("Home"); await expect(first).toHaveAttribute("aria-selected", "true"); await expect(page.getByRole("table", { name: "Decision timeline" })).toBeVisible();
    await a11y(page, "main");
  });

  test("decision detail on a phone: the decision rail comes before the records and nothing scrolls sideways", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, TRADER); await page.goto(`/decisions/${ID(512)}`);
    await expect(page.getByTestId("decision-hero")).toBeVisible(); const rail = await page.locator("aside.wrail").boundingBox(), hero = await page.getByTestId("decision-hero").boundingBox();
    expect(rail && hero).toBeTruthy(); if (rail && hero) expect(rail.y).toBeLessThan(hero.y); await noSideScroll(page);
  });

  test("opportunity detail and research workspace both open with the trade plan on one price ladder", async ({ page }) => {
    await signIn(page, TRADER); await page.goto(`/opportunities/${ID(1)}`);
    const h = page.getByTestId("opportunity-hero"); await expect(h.getByTestId("trade-identity")).toContainText("TELCO1"); await expect(h.getByTestId("trade-levels")).toContainText("Entry from");
    await expect(h.getByTestId("trade-levels")).toContainText("101.5"); await expect(h.getByTestId("trade-levels")).toContainText("120");
    await page.goto(`/research/${ID(5)}`); const r = page.getByTestId("research-hero"); await expect(r.getByTestId("trade-identity")).toContainText("TELCO5");
    await expect(r.getByRole("group", { name: "Research at a glance" })).toBeVisible(); await expect(r.getByTestId("rh-done")).toContainText(/\d+ of \d+/);
    await expect(page.getByRole("complementary", { name: "Research scope" })).toContainText("Evidence, not a decision");
    await expect(page.locator("main").getByRole("button", { name: /approve|reject|execute|order/i })).toHaveCount(0); await a11y(page, "main");
  });

  test("signals: one scannable row per signal, with the policy and the lessons in the side rail", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/signals");
    const list = page.getByRole("list", { name: "Signals" }); await expect(list.locator(":scope > li").first()).toBeVisible();
    await expect(page.getByRole("group", { name: /./ }).first()).toBeVisible(); await expect(page.getByTestId("sig-policy")).toBeVisible();
    await expect(page.getByRole("complementary").getByRole("link", { name: /reward/i }).first()).toHaveAttribute("href", /\/learn#lesson-/); await a11y(page, "main");
  });

  test("market intelligence: the option chain shows calls and puts by strike, its analytics, the source and age, and switches expiry", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/market");
    const chain = page.locator("section[aria-labelledby=mk-chain]"); await expect(chain).toBeVisible();
    await expect(chain.getByTestId("chain-source")).toContainText("snapshot"); await expect(chain.getByRole("group", { name: "Chain analytics" })).toBeVisible();
    await expect(chain.getByTestId("chain-row")).toHaveCount(5); await expect(chain.locator("tr.atm")).toHaveCount(1);
    const sel = chain.getByLabel("Underlying and expiry"); const opts = await sel.locator("option").allTextContents(); expect(opts.length).toBeGreaterThanOrEqual(2);
    const second = await sel.locator("option").nth(1).getAttribute("value"); if (second) { await sel.selectOption(second); await expect(chain.getByTestId("chain-row").first()).toBeVisible(); }
    await a11y(page, "section[aria-labelledby=mk-chain]");
  });

  test("platform overview opens with what needs the administrator, each item linked to where it is resolved", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/admin/system");
    const q = page.getByTestId("admin-attention"); await expect(q).toBeVisible();
    for (const [k, href] of [["req", "/admin/traders"], ["appr", "/admin/news-approvals"], ["al", "/admin/operations"], ["dl", "/admin/data-sources"]] as const) await expect(q.getByTestId(`attn-${k}`).getByRole("link")).toHaveAttribute("href", href);
    await a11y(page, "[data-testid=admin-attention]");
  });

  test("performance: sections are link tabs with aria-current, and the rail says what the results are", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/performance");
    const nav = page.getByRole("navigation", { name: "Performance sections" }); await expect(nav.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
    await nav.getByRole("link", { name: "Strategies" }).click(); await expect(page).toHaveURL(/section=strategies/); await expect(nav.getByRole("link", { name: "Strategies" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("perf-about")).toContainText("Paper only"); await a11y(page, "main");
  });

  test("capital & risk opens with the risk status strip; the approval queue and the opportunities list lead with their own figures", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/capital-risk");
    const strip = page.getByRole("group", { name: "Risk at a glance" }); await expect(strip).toBeVisible(); await expect(strip.getByTestId("risk-status")).toContainText(/NO HALT|HALTED/);
    await page.goto("/approvals"); await expect(page.getByRole("group", { name: "Approval queue" })).toBeVisible(); await expect(page.getByTestId("ac-count")).toContainText(/\d/);
    await expect(page.getByRole("table", { name: "Decisions awaiting approval" })).toBeVisible(); await a11y(page, "main");
    await page.context().clearCookies(); await signIn(page, ADMIN); await page.goto("/opportunities");
    await expect(page.getByRole("group", { name: "Candidates on this page" })).toBeVisible(); const qv = page.getByRole("group", { name: "Quick views" });
    await qv.getByRole("button", { name: "In research" }).click(); await expect(page).toHaveURL(/state=IN_RESEARCH/); await expect(qv.getByRole("button", { name: "In research" })).toHaveAttribute("aria-pressed", "true");
    await a11y(page, "main");
  });
});
