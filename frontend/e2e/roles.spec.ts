import { ADMIN, STUB, TRADER, expect, signIn, test, WEB_ORIGIN, openDetails, openRailGroup } from "./fixtures";

const railLinks = (page: import("@playwright/test").Page) => page.getByRole("complementary", { name: "Primary" }).getByRole("link");

test.describe("TRADER and ADMIN are separated", () => {
  test("TRADER: the seven-screen Trade workspace (Phase 2: + Learn), the account selector, no administration and no intelligence tools (D25)", async ({ page }) => {
    await signIn(page, TRADER); await expect(page.getByTestId("role-chip")).toHaveText("Trader");
    const rail = page.getByRole("complementary", { name: "Primary" }); await expect(rail.getByText("Trade", { exact: true })).toBeVisible(); expect((await railLinks(page).allTextContents()).map((t) => t.trim())).toEqual(["Home", "Signals", "Trading", "Portfolio", "Performance", "Learn", "Settings"]) /* Phase 2: + Learn */;
    for (const t of ["Platform overview", "Users & Access", "Quant Lab", "Integration Hub", "Trader Management"]) await expect(railLinks(page).filter({ hasText: t })).toHaveCount(0);
    await expect(page.getByTestId("account-single")).toContainText("Paper account");
  });
  test("TRADER reaches Capital & Risk: real limits from the backend, exact decimal strings, UNAVAILABLE where the backend has no read route, and only the D5 save buttons", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/capital-risk");
    await expect(page.getByRole("heading", { name: "Capital & Risk", level: 1 })).toBeVisible();
    await expect(page.getByText("Capital in force")).toBeVisible(); await expect(page.getByText("Max daily loss")).toBeVisible(); await expect(page.getByText(/50,000/).first()).toBeVisible();
    await expect(page.getByText("NO HALT", { exact: true })).toBeVisible(); await openDetails(page); await expect(page.getByText("Current drawdown")).toBeVisible(); await expect(page.getByText("NOT AVAILABLE").first()).toBeVisible();
    await expect(page.getByText("operator:never-shown")).toHaveCount(0); await expect(page.getByRole("button", { name: /edit|update|apply|clear|halt/i })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /save/i })).toHaveText(["Save capital", "Save risk policy", "Save (off)"]); // D5: the trader's own capital and policy; and (step 42, the owner's request of 28 Nov 2026) the trader's OWN automatic paper trading rule, off until they turn it on. Nothing else on this screen saves; the Telegram link's "get a code" and "unlink" act on the trader's own link only
  });
  test("D5: the trader tightens a limit and it is saved; a looser limit is refused field by field, in words", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/capital-risk"); await openDetails(page);
    const form = page.getByTestId("policy-form");
    await expect(form.getByTestId("policy-ceilings")).toContainText("at most 1% of capital");
    await form.getByLabel("Most lots per trade").fill("10"); await form.getByRole("button", { name: "Save risk policy" }).click();
    await expect(page.getByTestId("setting-saved")).toContainText("Risk policy saved as version 3."); // kept by the screen: the form is re-created when the new version loads
    await form.getByLabel("Most lots per trade").fill("40"); await form.getByLabel("Most loss in a day (amount)").fill("90000"); await form.getByRole("button", { name: "Save risk policy" }).click();
    const refused = form.getByTestId("setting-refused");
    await expect(refused).toContainText("Not saved."); await expect(refused).toContainText("Most lots per trade: this would loosen your current limit (20)"); await expect(refused).toContainText("Most loss in a day (amount): this would loosen your current limit (50000)");
    const cap = page.getByTestId("capital-form"); await cap.getByLabel("Available capital").fill("9999999"); await cap.getByRole("button", { name: "Save capital" }).click();
    await expect(cap.getByRole("alert")).toContainText("Available capital cannot be more than total capital."); // caught before sending
  });
  test("a halt in force is shown as a halt, in words, with its reason and expiry", async ({ page }) => {
    await signIn(page, { email: "capital@example.test", password: "capital-pass-123" }); await page.goto("/capital-risk");
    await expect(page.getByText("HALT IN FORCE")).toBeVisible(); await expect(page.getByText("Daily loss halt").first()).toBeVisible(); await expect(page.getByText("daily loss limit reached")).toBeVisible();
  });
  test("ADMIN reads the platform overview and the user list; the password hash and stray fields never reach the page", async ({ page }) => {
    await signIn(page, ADMIN); await expect(page).toHaveURL(/\/admin\/system$/);
    await expect(page.getByRole("heading", { name: "Platform overview", level: 1 })).toBeVisible(); await expect(page.getByRole("heading", { name: "Safety posture" })).toBeVisible(); await expect(page.getByText("Kill switch", { exact: true })).toBeVisible(); await expect(page.getByText("/var/secret")).toHaveCount(0);
    await page.goto("/admin/users"); await expect(page.getByRole("heading", { name: "Users & Access", level: 1 })).toBeVisible(); await expect(page.getByRole("table", { name: "Platform users" })).toBeVisible();
    await expect(page.getByText("scrypt$must-never-reach-the-browser")).toHaveCount(0); await expect(page.getByRole("button", { name: /create|deactivate|promote|role/i })).toHaveCount(0);
  });
  test("TRADER opening an ADMIN page is told it is not available (no data, no redirect loop)", async ({ page }) => {
    await signIn(page, TRADER);
    for (const p of ["/admin/system", "/admin/users"]) { await page.goto(p); await expect(page.getByRole("heading", { name: "Not available to you" })).toBeVisible(); await expect(page).toHaveURL(new RegExp(`${p}$`)); }
  });
  test("ADMIN: lands on Platform overview and sees the platform in groups, never a trader's private trading screen", async ({ page }) => {
    await signIn(page, ADMIN); await expect(page).toHaveURL(/\/admin\/system$/); await expect(page.getByTestId("role-chip")).toHaveText("Administrator"); await expect(page.getByText("Administration console")).toBeVisible();
    const names: string[] = []; /* v6: the groups are an accordion, so each is opened in turn and its destinations collected */ for (const g of [null, "Intelligence", "Quant & learning", "Traders", "Integrations", "Monitoring"]) { if (g) await openRailGroup(page, g); for (const t of await railLinks(page).allTextContents()) if (!names.includes(t.trim())) names.push(t.trim()); }
    expect(names).toEqual(expect.arrayContaining(["Platform overview", "Signal Intelligence", "Opportunities", "Research", "Quant Lab", "Trader Management", "Distribution", "Users & Access", "Integration Hub", "Operations Centre", "Audit Trail"])); for (const t of ["Home", "Signals", "Trading", "Portfolio", "Settings", "Approval Center"]) expect(names, t).not.toContain(t);
    await expect(page.getByTestId("account-single")).toHaveCount(0);
  });
  test("ADMIN is never shown a private screen: the Overview redirects, every private URL says 'Not available to administrators'", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/"); await expect(page).toHaveURL(/\/admin\/system$/);
    for (const p of ["/approvals", "/paper", "/portfolio", "/capital-risk", "/insights", "/decisions", "/performance"]) { await page.goto(p); await expect(page.getByRole("heading", { name: "Not available to administrators" }), p).toBeVisible(); }
  });
  test("ADMIN reaching the private API through the relay gets the backend's 404 (the BFF is not the authority)", async ({ page }) => {
    await signIn(page, ADMIN); const r = await page.request.get("/api/session/accounts"); expect(r.status()).toBe(404); expect((await r.json()).error).toBe("NOT_FOUND");
    const t = await page.request.get("/api/session/opportunities/candidates"); expect(t.status()).toBe(200); // shared intelligence is allowed for an administrator
  });
  test("the relay is not a proxy: platform routes, writes, unknown paths and bad queries are refused; the backend never sees a cookie or key", async ({ page, request }) => {
    await request.get(`${STUB}/__reset`); await signIn(page, TRADER);
    for (const p of ["/api/session/health", "/api/session/system/config", "/api/session/intelligence/source", "/api/session/paper/state", "/api/session/accounts/.."]) expect((await page.request.get(p)).status(), p).toBe(404);
    expect((await page.request.get("/api/session/portfolio")).status()).toBe(422);
    const post = await page.request.post("/api/session/risk/controls", { headers: { origin: WEB_ORIGIN }, data: {} }); expect(post.status()).toBe(405); // a read-only route (POST /accounts is now the "open a paper account" write)
    expect((await page.request.get("/api/session/accounts")).status()).toBe(200);
    const log = (await (await request.get(`${STUB}/__log`)).json()).log as Array<{ path: string; hasCookie: boolean; hasApiKey: boolean; headers: string[] }>;
    expect(log.some((l) => l.path === "/accounts")).toBe(true); expect(log.every((l) => !l.hasCookie && !l.hasApiKey)).toBe(true);
    for (const l of log) expect(l.headers.every((h) => ["accept", "authorization", "content-type", "content-length", "host", "connection", "accept-language", "accept-encoding", "user-agent", "sec-fetch-mode", "cache-control", "pragma"].includes(h))).toBe(true);
    expect(log.some((l) => ["/health", "/system/config", "/intelligence/source", "/paper/state"].includes(l.path))).toBe(false);
  });
  test("state-changing requests fail closed: no Origin, wrong Origin and a missing CSRF token are all refused", async ({ page, request }) => {
    await signIn(page, TRADER);
    expect((await request.post("/api/auth/login", { data: { email: TRADER.email, password: TRADER.password } })).status()).toBe(403); // no Origin
    expect((await page.request.post("/api/auth/login", { headers: { origin: "https://evil.example" }, data: { email: TRADER.email, password: TRADER.password } })).status()).toBe(403);
    expect((await page.request.post("/api/auth/logout", { headers: { origin: WEB_ORIGIN }, data: {} })).status()).toBe(403); // right origin, no CSRF header
    expect((await page.request.get("/api/auth/me")).status()).toBe(200); // the session survived every refused attempt
  });
});
