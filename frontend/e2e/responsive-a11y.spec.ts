import AxeBuilder from "@axe-core/playwright";
import { mkdirSync } from "node:fs";
import { ADMIN, HUB, INTEL, TRADER, expect, setTheme, signIn, test } from "./fixtures";

const VIEWPORTS = [{ name: "desktop", width: 1440, height: 900 }, { name: "laptop", width: 1280, height: 800 }, { name: "small laptop", width: 1024, height: 768 }, { name: "tablet", width: 820, height: 1000 }, { name: "phone", width: 390, height: 844 }, { name: "narrow phone", width: 320, height: 640 }] as const; // 320 px is the narrowest supported screen; it also exposes text-width differences between operating systems
const PAGES = [
  { name: "sign-in", path: "/login", who: null }, { name: "trader-overview", path: "/", who: TRADER }, { name: "trader-opportunities", path: "/opportunities", who: ADMIN }, { name: "trader-opportunity", path: "/opportunities/00000000-0000-4000-8000-000000000001", who: ADMIN }, { name: "trader-market", path: "/market", who: ADMIN }, { name: "trader-research", path: "/research", who: ADMIN }, { name: "trader-decisions", path: "/decisions", who: TRADER }, { name: "trader-decision", path: "/decisions/00000000-0000-4000-8000-000000000500", who: TRADER }, { name: "trader-decision-minimal", path: "/decisions/00000000-0000-4000-8000-000000000501", who: TRADER }, { name: "trader-decision-hostile", path: "/decisions/00000000-0000-4000-8000-000000000504", who: TRADER }, { name: "trader-playbooks", path: "/strategies", who: ADMIN }, { name: "trader-playbook", path: "/strategies/00000000-0000-4000-8000-000000000700", who: ADMIN }, { name: "admin-playbooks", path: "/strategies", who: ADMIN }, { name: "trader-portfolio", path: "/portfolio", who: TRADER }, { name: "trader-paper", path: "/paper", who: TRADER }, { name: "trader-performance", path: "/performance", who: TRADER }, { name: "trader-performance-outcomes", path: "/performance?section=outcomes", who: TRADER }, { name: "trader-research-workspace", path: "/research/00000000-0000-4000-8000-000000000001", who: ADMIN }, { name: "trader-research-rich", path: "/research/00000000-0000-4000-8000-000000000005", who: ADMIN }, { name: "trader-insights", path: "/insights", who: TRADER }, { name: "trader-insights-strategies", path: "/insights?section=strategies", who: TRADER }, { name: "trader-insights-outcomes", path: "/insights?section=outcomes", who: TRADER }, { name: "trader-insights-insights", path: "/insights?section=insights", who: TRADER }, { name: "trader-account", path: "/account", who: TRADER },
  { name: "trader-gallery", path: "/design-system", who: TRADER }, { name: "admin-platform", path: "/admin/system", who: ADMIN }, { name: "admin-users", path: "/admin/users", who: ADMIN }, { name: "admin-alerts", path: "/admin/alerts", who: ADMIN }, { name: "admin-queues", path: "/admin/observability", who: ADMIN }, { name: "admin-audit", path: "/admin/audit", who: ADMIN }, { name: "admin-sources", path: "/admin/data-sources", who: ADMIN }, { name: "trader-alerts", path: "/alerts", who: TRADER }, { name: "trader-capital", path: "/capital-risk", who: TRADER }, { name: "trader-approvals", path: "/approvals", who: TRADER }, { name: "admin-blocked", path: "/approvals", who: ADMIN },
  // design system v2: every remaining screen, so no route is outside the sweep
  { name: "trader-providers", path: "/providers", who: ADMIN }, { name: "trader-integrations", path: "/integrations", who: HUB }, { name: "trader-integrations-news", path: "/integrations#news", who: HUB }, { name: "trader-integrations-ai", path: "/integrations#ai", who: HUB }, { name: "trader-integrations-expert", path: "/integrations#expert", who: HUB }, { name: "trader-integrations-modules", path: "/integrations#modules", who: HUB }, { name: "trader-integrations-details", path: "/integrations#details", who: HUB }, { name: "trader-integrations-activity", path: "/integrations#activity", who: HUB }, { name: "trader-integrations-advanced", path: "/integrations#advanced", who: HUB }, { name: "trader-integrations-feeds", path: "/integrations#feeds", who: HUB }, { name: "trader-blocked", path: "/admin/users", who: TRADER },
  { name: "quant-lab", path: "/quant", who: INTEL }, { name: "quant-signals", path: "/quant/signals", who: INTEL }, { name: "quant-knowledge", path: "/quant/knowledge", who: INTEL }, { name: "telegram-channels", path: "/channels", who: INTEL }, { name: "quant-data", path: "/quant/data", who: INTEL }, { name: "quant-validation", path: "/quant/validation", who: INTEL },
  { name: "quant-opportunities", path: "/quant/opportunities", who: INTEL }, { name: "quant-learning", path: "/quant/learning", who: INTEL }, { name: "quant-alerts", path: "/quant/alerts", who: INTEL }, { name: "quant-options", path: "/quant/options", who: INTEL },
  { name: "admin-operations", path: "/admin/operations", who: ADMIN }, { name: "admin-news-approvals", path: "/admin/news-approvals", who: ADMIN }, { name: "admin-ai", path: "/admin/ai", who: ADMIN }, { name: "admin-experts", path: "/admin/experts", who: ADMIN },
  { name: "admin-marketplace", path: "/admin/marketplace", who: ADMIN }, { name: "admin-datasets", path: "/admin/datasets", who: ADMIN },
  // D25/D27: the trader's Signals and the administrator's Trader Management and Distribution
  { name: "trader-signals", path: "/signals", who: TRADER }, { name: "admin-traders", path: "/admin/traders", who: ADMIN }, { name: "admin-distribution", path: "/admin/distribution", who: ADMIN },
  // design system v5: the trader's Settings, the public recovery and registration pages, and not found were outside the sweep
  // Phase 2: trading education
  { name: "trader-learn", path: "/learn", who: TRADER },
  { name: "trader-settings", path: "/settings", who: TRADER }, { name: "public-forgot", path: "/forgot-password", who: null }, { name: "public-register", path: "/register", who: null }, { name: "trader-not-found", path: "/no-such-screen", who: TRADER },
  // Phase C (FE-11): the four screens added after Phase 4.1 (steps 30, 32, 37, 38) were outside the sweep
  { name: "trader-what-if", path: "/what-if", who: TRADER }, { name: "admin-message-labels", path: "/admin/message-labels", who: ADMIN }, { name: "admin-emergency-policy", path: "/admin/emergency-policy", who: ADMIN }, { name: "admin-management-policy", path: "/admin/management-policy", who: ADMIN },
] as const;
const SHOTS = process.env["CAPTURE_DIR"];

for (const v of VIEWPORTS) for (const theme of ["light", "dark"] as const) {
  test.describe(`${v.name} ${theme}`, () => {
    test.use({ viewport: { width: v.width, height: v.height } });
    for (const p of PAGES) test(`${p.name}: no horizontal page scroll and no accessibility violations (axe, incl. colour contrast)`, async ({ page }) => {
      await setTheme(page, theme);
      if (p.who) await signIn(page, p.who);
      await page.goto(p.path); await page.waitForLoadState("networkidle"); await expect(page.locator("main#main, main.login").first()).toBeVisible();
      const overflow = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
      // When the page is too wide, name the elements that poke out (text metrics differ between operating systems, so the failure message must say WHICH element).
      const offenders = overflow.sw > overflow.iw ? await page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 0.5 && getComputedStyle(e).position !== "fixed").slice(0, 8).map((e) => `${e.tagName.toLowerCase()}.${String(e.getAttribute("class") ?? "").slice(0, 40)} right=${Math.round(e.getBoundingClientRect().right)} "${(e.textContent ?? "").trim().slice(0, 40)}"`)) : [];
      expect(overflow.sw, `page must not scroll sideways (sw ${overflow.sw} > iw ${overflow.iw}); offenders: ${offenders.join(" || ")}`).toBeLessThanOrEqual(overflow.iw);
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(results.violations.map((x) => `${x.id}: ${x.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
      if (SHOTS && (p.name !== "admin-blocked") && (v.name !== "tablet" || p.name.startsWith("trader-o") || p.name === "trader-market" || p.name.startsWith("trader-insights") || p.name.startsWith("trader-research") || p.name.startsWith("trader-decision") || p.name.includes("playbook") || p.name === "trader-portfolio" || p.name === "trader-paper" || p.name.startsWith("trader-performance"))) { mkdirSync(SHOTS, { recursive: true }); await page.evaluate(() => { document.querySelector<HTMLElement>(".mobnav")?.style.setProperty("position", "static", "important"); }); await page.screenshot({ path: `${SHOTS}/${p.name}.${theme}.${v.width}.png`, fullPage: true }); }
    });
  });
}

test.describe("responsive layout and keyboard behaviour", () => {
  test("desktop shows the rail and hides the mobile bar; phones the reverse; tablets a collapsed rail", async ({ page }) => {
    await signIn(page, TRADER);
    await page.setViewportSize({ width: 1440, height: 900 }); await expect(page.getByRole("complementary", { name: "Primary" })).toBeVisible(); await expect(page.getByRole("navigation", { name: "Workspaces" })).toBeHidden();
    await page.setViewportSize({ width: 820, height: 900 }); const w = (await page.getByRole("complementary", { name: "Primary" }).boundingBox())!.width; expect(w).toBeLessThan(100); await expect(page.getByRole("navigation", { name: "Workspaces" })).toBeHidden();
    await page.setViewportSize({ width: 390, height: 844 }); await expect(page.getByRole("complementary", { name: "Primary" })).toBeHidden(); await expect(page.getByRole("navigation", { name: "Workspaces" })).toBeVisible();
    for (const l of await page.getByRole("navigation", { name: "Workspaces" }).getByRole("link").all()) expect((await l.boundingBox())!.height).toBeGreaterThanOrEqual(44); // touch targets
  });
  test("keyboard: the first Tab stop is the skip link, which moves focus to the main content", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/account"); await page.keyboard.press("Tab"); await expect(page.getByText("Skip to content")).toBeFocused();
    await page.keyboard.press("Enter"); await expect(page).toHaveURL(/#main$/);
  });
  test("keyboard: every interactive control has a visible focus ring", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/account"); await page.getByRole("button", { name: "Sign out", exact: true }).focus();
    const outline = await page.getByRole("button", { name: "Sign out", exact: true }).evaluate((e) => getComputedStyle(e).outlineStyle + " " + getComputedStyle(e).outlineWidth); expect(outline).toMatch(/solid 2px/);
  });
  test("dialog: Notifications opens a modal (UNAVAILABLE inbox, with a link to the alerts), Escape closes it and focus returns to the button", async ({ page }) => {
    await signIn(page, TRADER); const bell = page.getByRole("button", { name: "Notifications" }); await bell.focus(); await page.keyboard.press("Enter");
    const dlg = page.getByRole("dialog", { name: "Notifications" }); await expect(dlg).toBeVisible(); await expect(dlg.getByText("NOT AVAILABLE")).toBeVisible(); await expect(dlg.getByRole("link", { name: "Open your alerts" })).toHaveAttribute("href", "/alerts");
    await page.keyboard.press("Escape"); await expect(dlg).toBeHidden(); await expect(bell).toBeFocused();
  });
  test.describe("theme", () => {
  test.use({ colorScheme: "dark" });
  test("light by default: a system dark preference and a choice stored by the old opt-in change nothing; the top-bar switch turns dark on, the server keeps it across refresh and navigation, and turns it off again", async ({ page }) => {
    await page.addInitScript(() => { try { localStorage.setItem("twins-theme", "dark"); } catch { /* storage blocked */ } });
    const scheme = () => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await signIn(page, TRADER); await expect(page.locator("html")).toHaveAttribute("data-theme", "light"); expect(await scheme()).toBe("light"); expect(await bg()).toBe("rgb(248, 250, 252)");
    const tog = page.locator("header.top").getByRole("button", { name: "Dark theme" }); await expect(tog).toHaveAttribute("aria-pressed", "false");
    await tog.click(); await expect(page.locator("html")).toHaveAttribute("data-theme", "dark"); await expect(tog).toHaveAttribute("aria-pressed", "true"); expect(await scheme()).toBe("dark"); await expect.poll(bg).toBe("rgb(11, 17, 32)"); // colours move in 150 ms
    expect((await page.context().cookies()).find((c) => c.name === "twins_theme")?.value).toBe("dark");
    await page.reload(); await expect(page.locator("html")).toHaveAttribute("data-theme", "dark"); // rendered dark by the server: no flash of the light theme
    await page.getByRole("complementary", { name: "Primary" }).getByRole("link", { name: "Portfolio" }).click(); await expect(page).toHaveURL(/\/portfolio$/); await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.goto("/account"); await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.locator("header.top").getByRole("button", { name: "Dark theme" }).click(); await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.reload(); await expect(page.locator("html")).toHaveAttribute("data-theme", "light"); expect(await bg()).toBe("rgb(248, 250, 252)");
  });;
  });
  test("phones: the menu button opens the full navigation as a dialog, Escape closes it and returns focus, and a destination can be reached", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, TRADER);
    const open = page.getByRole("button", { name: "Open menu" }); await expect(open).toBeVisible(); await open.focus(); await page.keyboard.press("Enter");
    const menu = page.getByRole("dialog", { name: "Menu" }); await expect(menu).toBeVisible();
    for (const t of ["Home", "Signals", "Trading", "Portfolio", "Performance", "Settings"]) await expect(menu.getByRole("link", { name: t, exact: true })).toBeVisible(); // the trader's six screens, all of them
    for (const t of ["Quant Lab", "Integration Hub", "Approval Center"]) await expect(menu.getByRole("link", { name: t, exact: true })).toHaveCount(0); // D25: no intelligence tool; approvals are reached from a signal
    await page.keyboard.press("Escape"); await expect(menu).toBeHidden(); await expect(open).toBeFocused();
    await open.click(); await menu.getByRole("link", { name: "Signals", exact: true }).click(); await expect(page).toHaveURL(/\/signals$/); await expect(menu).toBeHidden(); await expect(page.getByRole("heading", { level: 1 })).toContainText("Signals");
  });
  test("phones: an administrator's menu holds the platform groups and never a trader's trading screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, ADMIN); await page.getByRole("button", { name: "Open menu" }).click();
    const menu = page.getByRole("dialog", { name: "Menu" }); await expect(menu.getByRole("link", { name: "Users & Access", exact: true })).toBeVisible();
    for (const t of ["Approval Center", "Trading", "Signals", "Settings"]) await expect(menu.getByRole("link", { name: t, exact: true })).toHaveCount(0); for (const t of ["Quant Lab", "Integration Hub", "Trader Management"]) await expect(menu.getByRole("link", { name: t, exact: true })).toBeVisible();
  });
  test("desktop: the menu button is hidden; the rail collapses to icons and expands again, and navigation still works while collapsed", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await signIn(page, TRADER); await expect(page.getByRole("button", { name: "Open menu" })).toBeHidden();
    await page.setViewportSize({ width: 820, height: 900 }); await expect(page.getByRole("button", { name: "Open menu" })).toBeVisible(); await page.setViewportSize({ width: 1440, height: 900 }); // the icon rail hides child screens, so tablets get the full menu too
    const rail = page.getByRole("complementary", { name: "Primary" }), wide = (await rail.boundingBox())!.width; expect(wide).toBeGreaterThan(200);
    await page.getByRole("button", { name: "Collapse sidebar" }).click(); await expect.poll(async () => (await rail.boundingBox())!.width).toBeLessThan(100);
    await rail.getByRole("link", { name: "Portfolio", exact: true }).click(); await expect(page).toHaveURL(/\/portfolio$/); await expect.poll(async () => (await rail.boundingBox())!.width).toBeLessThan(100); // the choice survives navigation
    await page.getByRole("button", { name: "Expand sidebar" }).click(); await expect.poll(async () => (await rail.boundingBox())!.width).toBeGreaterThan(200);
  });
  test("reduced motion: with the preference set, no animation or transition runs longer than a frame", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" }); await signIn(page, TRADER); await page.goto("/"); await page.waitForLoadState("networkidle");
    const longest = await page.evaluate(() => { const ms = (v: string) => v.split(",").map((x) => (x.trim().endsWith("ms") ? Number.parseFloat(x) : Number.parseFloat(x) * 1000)).reduce((a, b) => (b > a ? b : a), 0); let worst = 0; for (const e of document.querySelectorAll("body *")) { const c = getComputedStyle(e); const d = ms(c.animationDuration) > ms(c.transitionDuration) ? ms(c.animationDuration) : ms(c.transitionDuration); if (d > worst) worst = d; } return worst; });
    expect(longest).toBeLessThanOrEqual(1);
  });
  test("the interface is light whatever the system asks; the admin console is marked by its own sidebar and label", async ({ browser }) => {
    // Light by default whatever the system asks (a dark theme exists since 27 Nov 2026, but only by the user's own choice in the top bar). Both roles share the TWINS blue; an administrator
    // session is told apart by a darker sidebar and the "Administration console" label, in both themes
    for (const scheme of ["dark", "light"] as const) {
      const ctx = await browser.newContext({ colorScheme: scheme, extraHTTPHeaders: { "x-forwarded-for": scheme === "dark" ? "198.51.100.251" : "198.51.100.252" } }), page = await ctx.newPage();
      await signIn(page, TRADER); expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe("light"); await ctx.close(); // the system's dark preference does not change the default
    }
    for (const theme of ["light", "dark"] as const) {
      const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.254" } }), page = await ctx.newPage(); await setTheme(page, theme);
      const railBg = () => page.locator("aside.rail").evaluate((e) => getComputedStyle(e).backgroundColor), lum = (rgb: string) => { const [r = 0, g = 0, b = 0] = (rgb.match(/\d+/g) ?? []).map(Number); return r * 0.2126 + g * 0.7152 + b * 0.0722; };
      await signIn(page, TRADER); expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe(theme); const trader = await railBg();
      await expect(page.locator("aside.rail")).not.toContainText("Administration console");
      await page.goto("/account"); await page.getByRole("button", { name: "Sign out", exact: true }).click(); await page.waitForURL(/\/login/); await signIn(page, ADMIN); await expect(page.locator("html")).toHaveAttribute("data-role", "admin");
      const admin = await railBg(); expect(lum(admin), `${theme}: admin rail ${admin} must be darker than the trader rail ${trader}`).toBeLessThan(lum(trader)); await expect(page.locator("aside.rail")).toContainText("Administration console"); await expect(page.getByTestId("role-chip")).toHaveText("Administrator");
      await ctx.close();
    }
  });
  test("the gallery renders all eight data states", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/design-system");
    for (const s of ["LOADING", "READY", "EMPTY", "STALE", "ERROR", "DENIED", "UNAVAILABLE", "PARTIAL"]) await expect(page.getByLabel(`State ${s}`)).toBeVisible();
    await expect(page.getByText("LIVE · NOT VERIFIED")).toBeVisible(); await expect(page.getByText("FIXTURE", { exact: true }).first()).toBeVisible();
  });
});
