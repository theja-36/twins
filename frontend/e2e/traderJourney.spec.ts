/**
 * The two workspaces (D25), walked as each person would: the trader's six screens, Signals, Home's figures, Settings and the phone bar; the administrator's grouped rail, Trader
 * Management and Distribution (D27/D28); and an index setup turned into an option candidate by the administrator (D22). SYNTHETIC stub data (labelled FIXTURE); the server rules behind the contract choice are
 * proven in tests/unit/opportunity/contractChoice.test.ts and against PostgreSQL in tests/integration/opportunity/contractChoice.test.ts. Nothing here approves or orders anything.
 */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { ADMIN, STUB, TRADER, expect, signIn, test, openRailGroup } from "./fixtures";

const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const a11y = async (page: Page): Promise<void> => { await page.emulateMedia({ reducedMotion: "reduce" }); await page.waitForLoadState("networkidle"); const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]); };
const choices = async (page: Page): Promise<Array<{ user: string; id: string; body: Record<string, unknown> }>> => ((await (await page.request.get(`${STUB}/__approvals`)).json()) as { choice: Array<{ user: string; id: string; body: Record<string, unknown> }> }).choice;

test.describe("trader workspace (D25)", () => {
  test("the trader's rail is Home and five screens; no intelligence tool, source or admin page is offered", async ({ page }) => {
    await signIn(page, TRADER); await page.setViewportSize({ width: 1440, height: 900 }); const rail = page.getByRole("complementary", { name: "Primary" });
    expect((await rail.getByRole("link").allTextContents()).map((t) => t.trim())).toEqual(["Home", "Signals", "Trading", "Portfolio", "Performance", "Learn", "Settings"]); // Phase 2: + Learn
    for (const p of ["/quant", "/quant/signals", "/opportunities", "/research", "/strategies", "/admin/traders"]) { await page.goto(p); await expect(page.getByRole("heading", { name: "Not available to you" }), p).toBeVisible(); }
    await page.goto("/"); await a11y(page);
  });
  test("Home's key figures lead to their screens", async ({ page }) => {
    await signIn(page, TRADER); await expect(page.getByRole("heading", { name: "Personal overview", level: 1 })).toBeVisible();
    await page.locator("main a.stat", { hasText: "Signals today" }).click(); await expect(page).toHaveURL(/\/signals$/);
    await page.goBack(); await page.locator("main a.stat", { hasText: "Pending approvals" }).click(); await expect(page).toHaveURL(/\/approvals$/);
    await page.goBack(); await page.locator("main a.stat", { hasText: "Open positions" }).click(); await expect(page).toHaveURL(/\/portfolio$/);
    await page.goBack(); await page.locator("main a.stat", { hasText: "Available capital" }).click(); await expect(page).toHaveURL(/\/settings$/); // v5 label
    await page.goBack(); await page.locator("main a.stat", { hasText: "Realised P&L" }).click(); await expect(page).toHaveURL(/\/performance$/);
  });
  test("on a phone the bottom bar carries the five trader destinations", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, TRADER);
    const bar = page.getByRole("navigation", { name: "Workspaces" }); await expect(bar.getByRole("link")).toHaveText(["Home", "Signals", "Trading", "Portfolio", "Results"]);
    await bar.getByRole("link", { name: "Signals" }).click(); await expect(page).toHaveURL(/\/signals$/); await expect(page.getByRole("heading", { name: "Signals", level: 1 })).toBeVisible();
  });
  test("Signals (Phase 4 reference layout): one signal card at a time with a pager and a numbered review panel; status tabs with counts; nothing is ordered here", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/signals"); await expect(page.getByRole("heading", { name: "Signals", level: 1 })).toBeVisible();
    const tabs = page.getByRole("group", { name: "Show signals" }); await expect(tabs.getByRole("button", { name: /^All Signals/ })).toContainText("3"); await expect(tabs.getByRole("button", { name: /^Pending/ })).toContainText("1");
    const card = page.getByTestId("signal-card"), review = page.getByTestId("signal-review"), pager = page.getByRole("navigation", { name: "Signals" });
    await expect(card).toHaveCount(1); await expect(pager).toContainText("1 / 3");
    await expect(card).toContainText("TELCO1"); await expect(card.getByTestId("signal-status")).toHaveText("Waiting for your approval"); await expect(card.getByTestId("trade-levels")).toBeVisible();
    await expect(review).toContainText("Signal Overview"); await expect(review).toContainText("Entry, Target & Stop Loss"); await expect(review.getByRole("table", { name: "Levels as sent" })).toBeVisible();
    await expect(review.getByRole("link", { name: "Review and decide" })).toHaveAttribute("href", `/decisions/${ID(500)}`); await expect(review.getByRole("link", { name: "Research" })).toHaveAttribute("href", `/research/${ID(1)}`);
    await pager.getByRole("button", { name: "Next" }).click(); await expect(pager).toContainText("2 / 3"); await expect(card.getByTestId("signal-status")).toHaveText("Being evaluated for your account");
    await pager.getByRole("button", { name: "Next" }).click(); await expect(card.getByTestId("signal-status")).toHaveText("You rejected it"); await expect(pager.getByRole("button", { name: "Next" })).toBeDisabled();
    await tabs.getByRole("button", { name: /^Pending/ }).click(); await expect(pager).toContainText("1 / 1"); await expect(card).toContainText("TELCO1");
    // the card's decision buttons open the same confirmation as the decision screen (server re-checks risk; approval orders nothing); nothing on the screen orders anything
    await expect(page.locator("main").getByRole("button", { name: /order|buy|sell/i })).toHaveCount(0);
    await card.getByRole("button", { name: /^Reject/ }).click(); await expect(page.getByRole("dialog", { name: "Reject this decision?" })).toBeVisible(); await page.getByRole("dialog").getByRole("button", { name: /close|cancel/i }).first().click();
    await tabs.getByRole("button", { name: /^All Signals/ }).click(); await review.getByRole("link", { name: "Research" }).click(); await expect(page).toHaveURL(new RegExp(`/research/${ID(1)}$`)); await expect(page.getByTestId("research-verdict")).toBeVisible(); await expect(page.getByTestId("choose-contract")).toHaveCount(0);
    await page.goto("/signals"); await a11y(page);
  });
  test("an administrator cannot read a trader's signals", async ({ page }) => {
    await signIn(page, ADMIN); expect((await page.request.get("/api/session/signals")).status()).toBe(404); await page.goto("/signals"); await expect(page.getByRole("heading", { name: "Not available to administrators" })).toBeVisible();
  });
});

test.describe("admin workspace: traders and distribution (D27/D28)", () => {
  test("the administrator's rail is grouped; Trader Management sets permissions and personal limits (capital included) and suspends, each confirmed by the server", async ({ page }) => {
    await page.request.get(`${STUB}/__reset`); await signIn(page, ADMIN); await page.setViewportSize({ width: 1440, height: 900 });
    const rail = page.getByRole("complementary", { name: "Primary" }); for (const g of ["Intelligence", "Quant & learning", "Traders", "Integrations", "Monitoring"]) await expect(rail.getByText(g, { exact: true }), g).toBeVisible();
    await openRailGroup(page, "Traders"); await rail.getByRole("link", { name: "Trader Management" }).click(); await expect(page.getByRole("heading", { name: "Trader Management", level: 1 })).toBeVisible();
    await expect(page.getByText("Add a trader directly")).toHaveCount(0); // D35: no account is created with a password an administrator chose
    const table = page.getByRole("table", { name: "Active traders" }); await expect(table).toContainText("Alex Rao"); await expect(table).toContainText(/TRD-/);
    const row = table.locator("tr", { hasText: "Alex Rao" }); await row.getByRole("button", { name: "Manage Alex Rao" }).click(); const prof = page.getByTestId("trader-profile"); await expect(prof).toContainText("Trader profile: Alex Rao");
    await expect(prof.getByRole("list", { name: "Onboarding of Alex Rao" })).toContainText("Account created"); await expect(prof.getByRole("list", { name: "Onboarding of Alex Rao" })).toContainText("First sign-in");
    // D53: the paper portfolio is read-only, fetched only when asked for, and the read shows in the activity
    await prof.getByRole("button", { name: "Show paper portfolio of Alex Rao" }).click(); await expect(prof.getByRole("table", { name: "Open paper positions of Alex Rao" })).toContainText("NIFTY24DEC24500CE");
    await expect(prof.getByRole("table", { name: "Paper accounts of Alex Rao" })).toContainText("paper account"); await expect(prof.getByRole("group", { name: "Paper portfolio" }).getByRole("button")).toHaveCount(0); // nothing to change there
    await expect(prof.getByRole("group", { name: "Activity of Alex Rao" })).toContainText("Paper portfolio viewed");
    await prof.getByRole("button", { name: "Permissions and limits" }).click();
    const ed = page.getByTestId("policy-editor"); await ed.getByLabel("Telegram signals").uncheck(); await ed.getByLabel("Most risk per trade (%)").fill("0.5"); await ed.getByLabel("Capital ceiling (₹)").fill("500000"); await ed.getByRole("button", { name: "Save", exact: true }).click();
    await expect(ed.getByRole("alert")).toContainText("Add a short note"); // caught before sending
    await ed.getByLabel("Why (kept with the policy)").fill("independent setups only for now"); await ed.getByRole("button", { name: "Save", exact: true }).click();
    await expect(ed.getByTestId("policy-saved")).toContainText("version 1"); await expect(prof.getByRole("group", { name: "Activity of Alex Rao" })).toContainText("Permissions and limits set (version 1)"); /* the timeline refreshes without a reload */ await expect(row).toContainText("Independent"); await expect(row).toContainText("0.5% a trade"); await expect(row).toContainText("capital ≤ ₹5,00,000");
    await prof.getByRole("button", { name: "Suspend" }).click(); await prof.getByRole("button", { name: "Confirm suspend" }).click();
    await page.getByRole("tab", { name: /Suspended traders/ }).click(); await expect(page.getByRole("table", { name: "Suspended traders" })).toContainText("Alex Rao");
    const sent = ((await (await page.request.get(`${STUB}/__approvals`)).json()) as { traders: Array<Record<string, unknown>> }).traders;
    expect(sent.map((x) => x["kind"])).toEqual(["policy", "active"]); expect(sent[0]).toMatchObject({ body: { sources: ["INDEPENDENT"], maxRiskPct: "0.5", maxCapital: "500000", underlyings: null, paperAllowed: true, signalsEnabled: true } });
    await a11y(page);
  });
  test("D44: a trader asks with an Admin ID, name and e-mail; only that administrator sees it; approval e-mails a Trader ID and Access Code (never shown); the trader signs in with all three", async ({ page, browser }) => {
    await page.request.get(`${STUB}/__reset`); await signIn(page, ADMIN); await page.goto("/admin/traders");
    const adminId = (await page.getByTestId("my-admin-id").textContent())!.trim(); expect(adminId).toMatch(/^ADM-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    const email = `asks.${Date.now()}@example.test`, ctx = await browser.newContext(), p2 = await ctx.newPage();
    await p2.goto("/register"); await expect(p2.getByRole("heading", { name: "Create account" })).toBeVisible(); await expect(p2.getByRole("button", { name: "Trader" })).toHaveAttribute("aria-pressed", "true");
    await expect(p2.getByLabel("New password", { exact: true })).toHaveCount(0); await expect(p2.getByLabel("Trader ID")).toHaveCount(0); // no password, no Trader ID at request time
    const ask = async (id: string) => { await p2.getByLabel("Admin ID").fill(id); await p2.getByLabel("Name").fill("Asha Trader"); await p2.getByLabel("Email").fill(email); await p2.getByRole("button", { name: "Send request" }).click(); };
    await ask("ADM-0000-0000"); await expect(p2.getByTestId("register-error")).toContainText("not recognised");
    await ask(adminId.toLowerCase()); await expect(p2.getByTestId("request-sent")).toContainText("Trader ID"); await a11y(p2);
    const mail = async () => ((await (await page.request.get(`${STUB}/__mail?to=${encodeURIComponent(email)}`)).json()) as { messages: Array<{ kind: string; adminId?: string; traderId?: string; accessCode?: string }> }).messages;
    expect(await mail()).toEqual([]); // nothing to sign in with yet
    await p2.goto("/login"); await p2.getByLabel("Admin ID").fill(adminId); await p2.getByLabel("Trader ID", { exact: true }).fill("TRD-AAAA-BBBB"); await p2.getByLabel("Access Code").fill("ABCD-EFGH-JKMN-PQRS-TVWX-YZ23"); await p2.getByRole("button", { name: "Sign in" }).click();
    await expect(p2.getByTestId("login-error")).toContainText("Sign-in failed"); // a pending request has no account
    // another administrator never sees it, and cannot approve it
    const other = await browser.newContext(), o = await other.newPage(); await signIn(o, { email: "adminempty@example.test", password: "adminempty-pass-123" });
    const theirs = (await (await o.request.get("/api/session/admin/account-requests")).json()) as { requests: Array<{ email: string }> }; expect(theirs.requests.map((r) => r.email)).not.toContain(email);
    await page.reload(); const pending = page.getByRole("table", { name: "Pending requests" }); await expect(pending).toContainText(email); await expect(page.getByTestId("delivery-outbox")).toContainText("local outbox");
    const reqId = ((await (await page.request.get("/api/session/admin/account-requests")).json()) as { requests: Array<{ id: string; email: string }> }).requests.find((r) => r.email === email)!.id;
    const ocsrf = (await other.cookies()).find((c) => c.name === "twins_csrf")?.value ?? "";
    expect((await o.request.post(`/api/session/admin/account-requests/${reqId}/approve`, { headers: { origin: new URL(o.url()).origin, "x-csrf-token": ocsrf }, data: { kind: "TRADER" } })).status()).toBe(404); await other.close();
    await a11y(page);
    await pending.getByRole("button", { name: "Approve Asha Trader" }).click(); const decided = page.getByTestId("request-decided");
    await expect(decided).toContainText(/approved as TRD-/); await expect(decided).toContainText("NOT reached"); // a local outbox is never called delivered
    const creds = (await mail()).find((m) => m.kind === "credentials")!; expect(creds.adminId).toBe(adminId); expect(creds.traderId).toMatch(/^TRD-/); expect(creds.accessCode).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){5}$/);
    // D52: the approving administrator sees the code ONCE (equal to the e-mailed one) with a copy button; after Done it is gone from the page
    await expect(page.getByTestId("one-time-code-value")).toHaveText(creds.accessCode!); await expect(page.getByRole("button", { name: "Copy the Access Code for Asha Trader" })).toBeVisible();
    await page.getByRole("button", { name: "Done, I have given it to them" }).click(); await expect(page.getByTestId("one-time-code")).toHaveCount(0); expect(await page.content()).not.toContain(creds.accessCode!);
    const csrf = (await page.context().cookies()).find((c) => c.name === "twins_csrf")?.value ?? "";
    expect((await page.request.post(`/api/session/admin/account-requests/${reqId}/approve`, { headers: { origin: new URL(page.url()).origin, "x-csrf-token": csrf }, data: { kind: "TRADER" } })).status()).toBe(409); // decided once
    const signInAsTrader = async (code: string) => { await p2.goto("/login"); await p2.getByLabel("Admin ID").fill(adminId); await p2.getByLabel("Trader ID", { exact: true }).fill(creds.traderId!); await p2.getByLabel("Access Code").fill(code); await p2.getByRole("button", { name: "Sign in" }).click(); };
    await signInAsTrader(creds.accessCode!.replace(/^..../, "ZZZZ")); await expect(p2.getByTestId("login-error")).toBeVisible();
    await signInAsTrader(creds.accessCode!.toLowerCase()); await expect(p2.getByTestId("role-chip")).toHaveText("Trader");
    await p2.goto("/account"); await expect(p2.getByTestId("account-trader-id")).toHaveText(creds.traderId!); await expect(p2.getByTestId("account-trader-admin-id")).toHaveText(adminId);
    await expect(p2.getByTestId("access-code-note")).toBeVisible(); await expect(p2.getByRole("form", { name: "Change password" })).toHaveCount(0); await a11y(p2);
    // a new Access Code: the old one stops working and the trader is signed out
    await page.getByRole("tab", { name: /Active traders/ }).click(); const row = page.getByRole("table", { name: "Active traders" }).locator("tr", { hasText: "Asha Trader" }); await expect(row).toContainText("Access Code");
    await row.getByRole("button", { name: "Manage Asha Trader" }).click(); const prof = page.getByTestId("trader-profile"); await prof.getByRole("button", { name: "New Access Code for Asha Trader" }).click(); await prof.getByRole("button", { name: "Confirm new code" }).click(); await expect(prof.getByTestId("access-code-issued")).toContainText("local outbox");
    expect((await p2.request.get("/api/auth/me")).status()).toBe(401);
    const fresh = (await mail()).filter((m) => m.kind === "credentials").at(-1)!.accessCode!; expect(fresh).not.toBe(creds.accessCode);
    await expect(prof.getByTestId("one-time-code-value")).toHaveText(fresh); await prof.getByRole("button", { name: "Done, I have given it to them" }).click(); expect(await page.content()).not.toContain(fresh); // D52
    await signInAsTrader(creds.accessCode!); await expect(p2.getByTestId("login-error")).toBeVisible();
    await signInAsTrader(fresh); await expect(p2.getByTestId("role-chip")).toHaveText("Trader"); await ctx.close();
    const sent = ((await (await page.request.get(`${STUB}/__approvals`)).json()) as { traders: Array<Record<string, unknown>> }).traders; expect(sent.map((x) => x["kind"])).toEqual(["approve", "access-code"]);
  });
  test("D47: a trader from before 0075 cannot use their password; the administrator sees they have no Access Code yet and issues one; it is e-mailed and the trader signs in with the three values", async ({ page, browser }) => {
    await page.request.get(`${STUB}/__reset`); const ctx = await browser.newContext(), p2 = await ctx.newPage();
    await p2.goto("/login?as=admin"); await p2.getByLabel("Email").fill("legacy@example.test"); await p2.getByLabel("Password").fill("legacy-pass-1234567"); await p2.getByRole("button", { name: "Sign in" }).click();
    await expect(p2.getByTestId("login-error")).toContainText("Sign-in failed"); // the right old password: refused like any wrong one
    await signIn(page, ADMIN); await page.goto("/admin/traders"); await expect(page.getByTestId("no-code-notice")).toContainText("1 trader");
    const row = page.getByRole("table", { name: "Active traders" }).locator("tr", { hasText: "Lena Legacy" }); await expect(row).toContainText("No Access Code yet");
    await row.getByRole("button", { name: "Manage Lena Legacy" }).click(); const prof = page.getByTestId("trader-profile"); await prof.getByRole("button", { name: "Issue Access Code for Lena Legacy" }).click(); await prof.getByRole("button", { name: "Confirm new code" }).click(); await expect(prof.getByTestId("access-code-issued")).toBeVisible();
    const creds = ((await (await page.request.get(`${STUB}/__mail?to=legacy@example.test`)).json()) as { messages: Array<{ kind: string; adminId?: string; traderId?: string; accessCode?: string }> }).messages.find((m) => m.kind === "credentials")!;
    await p2.goto("/login"); await p2.getByLabel("Admin ID").fill(creds.adminId!); await p2.getByLabel("Trader ID", { exact: true }).fill(creds.traderId!); await p2.getByLabel("Access Code").fill(creds.accessCode!); await p2.getByRole("button", { name: "Sign in" }).click();
    await expect(p2.getByTestId("role-chip")).toHaveText("Trader"); await expect(page.getByTestId("no-code-notice")).toHaveCount(0); await a11y(page); await ctx.close();
  });
  test("D51: an administrator creates a trader (details, permissions and limits, review), sees the new Trader ID but never the Access Code; the trader signs in; revoking the code ends the session", async ({ page, browser }) => {
    await page.request.get(`${STUB}/__reset`); await signIn(page, ADMIN); await page.setViewportSize({ width: 1440, height: 900 }); await page.goto("/admin/traders");
    const adminId = (await page.getByTestId("my-admin-id").textContent())!.trim(), email = `created.${Date.now()}@example.test`;
    await page.getByRole("button", { name: "Create trader" }).click();
    const dlg = page.getByRole("dialog", { name: "Create trader" }); await expect(dlg.getByRole("list", { name: "Steps" })).toContainText("Review");
    await dlg.getByRole("button", { name: "Continue" }).click(); await expect(dlg.getByRole("alert")).toContainText("Enter the trader's name"); // caught before anything is sent
    await dlg.getByLabel("Trader name").fill("Ravi Created"); await dlg.getByLabel("E-mail", { exact: true }).fill("not-an-address"); await dlg.getByRole("button", { name: "Continue" }).click(); await expect(dlg.getByRole("alert")).toContainText("valid e-mail");
    await dlg.getByLabel("E-mail", { exact: true }).fill(email); await dlg.getByRole("button", { name: "Continue" }).click();
    await dlg.getByLabel(/Set permissions and limits now/).check(); await dlg.getByLabel("Most lots per trade").fill("3"); await dlg.getByRole("button", { name: "Continue" }).click(); await expect(dlg.getByRole("alert")).toContainText("Add a short note");
    await dlg.getByLabel("Why (kept with the policy)").fill("starting desk"); await dlg.getByRole("button", { name: "Continue" }).click();
    const review = dlg.getByTestId("create-review"); await expect(review).toContainText("Ravi Created"); await expect(review).toContainText(email); await expect(review).toContainText("Set now"); await expect(review).toContainText("local outbox");
    await a11y(page);
    await dlg.getByRole("button", { name: "Create trader" }).click();
    const done = page.getByRole("dialog", { name: "Trader created" }); const traderId = (await done.getByTestId("created-trader-id").textContent())!.trim(); expect(traderId).toMatch(/^TRD-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    await expect(done).toContainText(adminId); await expect(done).toContainText("shown above, once; also e-mailed"); await expect(done).toContainText("NOT reached"); // the local outbox is never called delivered
    const creds = ((await (await page.request.get(`${STUB}/__mail?to=${encodeURIComponent(email)}`)).json()) as { messages: Array<{ kind: string; adminId?: string; traderId?: string; accessCode?: string }> }).messages.find((m) => m.kind === "credentials")!;
    expect(creds.traderId).toBe(traderId); expect(creds.adminId).toBe(adminId); expect(creds.accessCode).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){5}$/);
    await expect(done.getByTestId("one-time-code-value")).toHaveText(creds.accessCode!); // D52: shown once, the same as the e-mailed code
    await done.getByRole("button", { name: "Done, I have given it to them" }).click(); await expect(done.getByTestId("one-time-code")).toHaveCount(0); await expect(done).toContainText("no longer shown"); expect(await page.content()).not.toContain(creds.accessCode!);
    await done.getByRole("button", { name: "Open trader" }).click(); const prof = page.getByTestId("trader-profile"); await expect(prof).toContainText("Trader profile: Ravi Created");
    const act = prof.getByRole("group", { name: "Activity of Ravi Created" }); await expect(act).toContainText("Account created directly"); await expect(act).toContainText("Access Code issued"); await expect(act).toContainText("Permissions and limits set (version 1)");
    await expect(page.getByRole("table", { name: "Active traders" }).locator("tr", { hasText: "Ravi Created" })).toContainText("3 lots");
    // the trader signs in with the three values
    const ctx = await browser.newContext(), p2 = await ctx.newPage();
    const signInAsTrader = async (code: string) => { await p2.goto("/login"); await p2.getByLabel("Admin ID").fill(adminId); await p2.getByLabel("Trader ID", { exact: true }).fill(traderId); await p2.getByLabel("Access Code").fill(code); await p2.getByRole("button", { name: "Sign in" }).click(); };
    await signInAsTrader(creds.accessCode!); await expect(p2.getByTestId("role-chip")).toHaveText("Trader");
    // revoke without a replacement: a reason is required; the session ends and the old code is refused
    await prof.getByRole("button", { name: "Revoke Access Code for Ravi Created" }).click(); const form = prof.getByRole("form", { name: "Revoke Access Code for Ravi Created" });
    await expect(form.getByRole("button", { name: "Confirm revoke" })).toBeDisabled(); await form.getByLabel("Reason (kept in the audit trail)").fill("lost phone"); await form.getByRole("button", { name: "Confirm revoke" }).click();
    await expect(prof.getByTestId("access-code-revoked")).toContainText("cannot sign in"); expect((await p2.request.get("/api/auth/me")).status()).toBe(401);
    await expect(page.getByRole("table", { name: "Active traders" }).locator("tr", { hasText: "Ravi Created" })).toContainText("Access Code revoked"); await expect(page.getByTestId("no-code-notice")).toContainText("2 traders"); await expect(prof.getByRole("group", { name: "Sign-in history" })).not.toContainText("No sign-in yet"); // the sign-in before the revocation // the seeded pre-0075 trader (Lena Legacy) and this one
    await expect(act).toContainText("Access Code revoked: lost phone");
    await signInAsTrader(creds.accessCode!); await expect(p2.getByTestId("login-error")).toBeVisible(); await ctx.close();
    await expect(page.getByRole("region", { name: "Recent activity" })).toContainText("Ravi Created");
    // the same e-mail cannot be created twice
    await page.getByRole("button", { name: "Create trader" }).click(); const again = page.getByRole("dialog", { name: "Create trader" });
    await again.getByLabel("Trader name").fill("Ravi Again"); await again.getByLabel("E-mail", { exact: true }).fill(email); await again.getByRole("button", { name: "Continue" }).click(); await again.getByRole("button", { name: "Continue" }).click(); await again.getByRole("button", { name: "Create trader" }).click();
    await expect(again.getByRole("alert")).toContainText("already exists"); await again.getByRole("button", { name: "Close" }).click();
    const sent = ((await (await page.request.get(`${STUB}/__approvals`)).json()) as { traders: Array<Record<string, unknown>> }).traders; expect(sent.map((x) => x["kind"])).toEqual(["create", "revoke"]);
    await a11y(page);
  });
  test("D51: a trader created suspended keeps their code; the name is corrected; disabling revokes the code and suspends; re-enabling needs Reactivate and a new code", async ({ page }) => {
    await page.request.get(`${STUB}/__reset`); await signIn(page, ADMIN); await page.setViewportSize({ width: 1440, height: 900 }); await page.goto("/admin/traders");
    const email = `held.${Date.now()}@example.test`; await page.getByRole("button", { name: "Create trader" }).click(); const dlg = page.getByRole("dialog", { name: "Create trader" });
    await dlg.getByLabel("Trader name").fill("Mira Held"); await dlg.getByLabel("E-mail", { exact: true }).fill(email); await dlg.getByLabel(/Suspended: created/).check(); await dlg.getByRole("button", { name: "Continue" }).click(); await dlg.getByRole("button", { name: "Continue" }).click();
    await expect(dlg.getByTestId("create-review")).toContainText("Suspended"); await dlg.getByRole("button", { name: "Create trader" }).click();
    const done = page.getByRole("dialog", { name: "Trader created" }); await expect(done).toContainText("Suspended"); await done.getByRole("button", { name: "Open trader" }).click();
    const prof = page.getByTestId("trader-profile"); await expect(prof.locator(".badge").first()).toHaveText(/Suspended/i);
    await page.getByRole("tab", { name: /Suspended traders/ }).click(); await expect(page.getByRole("table", { name: "Suspended traders" })).toContainText("Mira Held");
    await expect(prof.getByRole("button", { name: "Issue Access Code for Mira Held" })).toHaveCount(0); await expect(prof.getByRole("button", { name: "New Access Code for Mira Held" })).toBeDisabled(); // a suspended trader's code is not replaced
    await prof.getByLabel("Name", { exact: true }).fill("Mira K."); await prof.getByRole("button", { name: "Save name" }).click(); await expect(prof).toContainText("Trader profile: Mira K.");
    await expect(prof.getByRole("group", { name: "Activity of Mira K." })).toContainText("Name changed to Mira K.");
    await prof.getByRole("button", { name: "Disable account for Mira K." }).click(); const form = prof.getByRole("form", { name: "Disable account for Mira K." }); await form.getByLabel("Reason (kept in the audit trail)").fill("left the desk"); await form.getByRole("button", { name: "Confirm disable" }).click();
    await expect(prof.getByTestId("trader-disabled")).toContainText("disabled"); await expect(prof.locator(".badge").first()).toHaveText(/Disabled/i);
    await expect(page.getByRole("group", { name: "Disabled" })).toContainText("1");
    await prof.getByRole("button", { name: "Reactivate" }).click(); await prof.getByRole("button", { name: "Confirm reactivate" }).click();
    await expect(prof.locator(".badge").first()).toHaveText(/Active/i); await expect(prof.getByRole("group", { name: "Activity of Mira K." })).toContainText("Reactivated"); await expect(prof.getByRole("group", { name: "Activity of Mira K." })).toContainText("Access Code revoked: left the desk");
    await prof.getByRole("button", { name: "Issue Access Code for Mira K." }).click(); await prof.getByRole("button", { name: "Confirm new code" }).click(); await expect(prof.getByTestId("access-code-issued")).toBeVisible();
    const sent = ((await (await page.request.get(`${STUB}/__approvals`)).json()) as { traders: Array<Record<string, unknown>> }).traders; expect(sent.map((x) => x["kind"])).toEqual(["create", "profile", "disable", "active", "access-code"]);
    await a11y(page);
  });
  test("D51: search, the sign-in filter and sorting narrow the trader list; nothing matching shows a plain empty state", async ({ page }) => {
    await page.request.get(`${STUB}/__reset`); await signIn(page, ADMIN); await page.setViewportSize({ width: 1440, height: 900 }); await page.goto("/admin/traders");
    await page.getByRole("tab", { name: /Active traders/ }).click(); const table = page.getByRole("table", { name: "Active traders" }); const before = await table.locator("tbody tr").count(); expect(before).toBeGreaterThan(1);
    await page.getByRole("searchbox", { name: "Search" }).fill("alex"); await expect(table.locator("tbody tr")).toHaveCount(1); await expect(table).toContainText("Alex Rao");
    await page.getByRole("searchbox", { name: "Search" }).fill("zzz-nobody"); await expect(page.getByText("No trader matches.")).toBeVisible();
    await page.getByRole("searchbox", { name: "Search" }).fill(""); await page.getByLabel("Sign-in").selectOption("cannot"); await expect(table.locator("tbody tr", { hasText: "Lena Legacy" })).toHaveCount(1); await expect(table.locator("tbody tr", { hasText: "Alex Rao" })).toHaveCount(0);
    // the tabs follow the WAI-ARIA pattern: arrow keys move and select, one tab stop
    await page.getByRole("tab", { name: /Active traders/ }).focus(); await page.keyboard.press("ArrowRight"); await expect(page.getByRole("tab", { name: /Suspended traders/ })).toHaveAttribute("aria-selected", "true"); await expect(page.getByRole("tab", { name: /Suspended traders/ })).toBeFocused();
    await page.keyboard.press("ArrowLeft"); await expect(page.getByRole("tab", { name: /Active traders/ })).toHaveAttribute("aria-selected", "true"); await expect(page.getByRole("tab", { name: /Rejected requests/ })).toHaveAttribute("tabindex", "-1");
    await page.getByLabel("Sign-in").selectOption("all"); await table.getByRole("button", { name: "Trader", exact: true }).click(); await expect(table.getByRole("columnheader", { name: "Trader" })).toHaveAttribute("aria-sort", "ascending");
    await a11y(page);
  });
  test("D52: a code valid for 7 days shows its end date; once it expires the trader is refused like a wrong code, the list says so, and a new code works", async ({ page, browser }) => {
    await page.request.get(`${STUB}/__reset`); await signIn(page, ADMIN); await page.setViewportSize({ width: 1440, height: 900 }); await page.goto("/admin/traders");
    const adminId = (await page.getByTestId("my-admin-id").textContent())!.trim(), email = `week.${Date.now()}@example.test`;
    await page.getByRole("button", { name: "Create trader" }).click(); const dlg = page.getByRole("dialog", { name: "Create trader" });
    await dlg.getByLabel("Trader name").fill("Wen Week"); await dlg.getByLabel("E-mail", { exact: true }).fill(email); await dlg.getByLabel("Access Code works").selectOption({ label: "7 days" });
    await dlg.getByRole("button", { name: "Continue" }).click(); await dlg.getByRole("button", { name: "Continue" }).click(); await expect(dlg.getByTestId("create-review")).toContainText("7 days"); await dlg.getByRole("button", { name: "Create trader" }).click();
    const done = page.getByRole("dialog", { name: "Trader created" }); await expect(done.getByTestId("one-time-code")).toContainText("It works until"); const code = (await done.getByTestId("one-time-code-value").textContent())!.trim();
    await done.getByRole("button", { name: "Done, I have given it to them" }).click(); const traderId = (await done.getByTestId("created-trader-id").textContent())!.trim(); await done.getByRole("button", { name: "Open trader" }).click();
    const prof = page.getByTestId("trader-profile"); await expect(prof.getByRole("group", { name: "Access Code" })).toContainText("works until");
    await expect(page.getByRole("table", { name: "Active traders" }).locator("tr", { hasText: "Wen Week" })).toContainText("until");
    const ctx = await browser.newContext(), t = await ctx.newPage(), signInAsTrader = async (c: string) => { await t.goto("/login"); await t.getByLabel("Admin ID").fill(adminId); await t.getByLabel("Trader ID", { exact: true }).fill(traderId); await t.getByLabel("Access Code").fill(c); await t.getByRole("button", { name: "Sign in" }).click(); };
    await signInAsTrader(code); await expect(t.getByTestId("role-chip")).toHaveText("Trader"); await ctx.clearCookies();
    expect((await page.request.get(`${STUB}/__expireCode?to=${encodeURIComponent(email)}`)).status()).toBe(200); // time passing (stub hook)
    await signInAsTrader(code); await expect(t.getByTestId("login-error")).toContainText("Sign-in failed"); // the same answer as a wrong code
    await page.reload(); await expect(page.getByRole("table", { name: "Active traders" }).locator("tr", { hasText: "Wen Week" })).toContainText("Access Code expired"); await expect(page.getByTestId("no-code-notice")).toBeVisible();
    await page.getByRole("button", { name: "Manage Wen Week" }).click(); const p2 = page.getByTestId("trader-profile"); await expect(p2.getByRole("group", { name: "Access Code" })).toContainText("Expired");
    await p2.getByRole("button", { name: "Issue Access Code for Wen Week" }).click(); await p2.getByRole("button", { name: "Confirm new code" }).click(); const fresh = (await p2.getByTestId("one-time-code-value").textContent())!.trim();
    await expect(p2.getByTestId("one-time-code")).toContainText("until you replace or revoke it"); await p2.getByRole("button", { name: "Done, I have given it to them" }).click();
    await signInAsTrader(fresh); await expect(t.getByTestId("role-chip")).toHaveText("Trader"); await ctx.close(); await a11y(page);
  });
  test("D44: a rejected request creates nothing; the same e-mail asking twice gets the same answer and its owner is told", async ({ page, browser }) => {
    await page.request.get(`${STUB}/__reset`); await signIn(page, ADMIN); await page.goto("/admin/traders"); const adminId = (await page.getByTestId("my-admin-id").textContent())!.trim();
    const email = `nope.${Date.now()}@example.test`, ctx = await browser.newContext(), p2 = await ctx.newPage();
    for (let i = 0; i < 2; i++) { await p2.goto("/register"); await p2.getByLabel("Admin ID").fill(adminId); await p2.getByLabel("Name").fill("Nina Request"); await p2.getByLabel("Email").fill(email); await p2.getByRole("button", { name: "Send request" }).click(); await expect(p2.getByTestId("request-sent")).toBeVisible(); }
    const mail = async () => ((await (await page.request.get(`${STUB}/__mail?to=${encodeURIComponent(email)}`)).json()) as { messages: Array<{ kind: string }> }).messages;
    expect((await mail()).map((m) => m.kind)).toEqual(["duplicate"]);
    await page.reload(); const pending = page.getByRole("table", { name: "Pending requests" }); await expect(pending.locator("tbody tr", { hasText: email })).toHaveCount(1);
    await pending.getByRole("button", { name: "Reject Nina Request" }).click(); await pending.getByLabel("Reason (kept in the audit trail)").fill("not on the desk"); await pending.getByRole("button", { name: "Confirm reject" }).click();
    await expect(page.getByTestId("request-decided")).toContainText("Rejected. Nothing was created.");
    await page.getByRole("tab", { name: /Rejected requests/ }).click(); await expect(page.getByRole("table", { name: "Rejected requests" })).toContainText("not on the desk");
    expect((await mail()).map((m) => m.kind)).toEqual(["duplicate", "declined"]); expect((await mail()).some((m) => m.kind === "credentials")).toBe(false);
    await a11y(page); await ctx.close();
  });
  test("D29: a group gets members and ONE policy that reaches each member", async ({ page }) => {
    await page.request.get(`${STUB}/__reset`); await signIn(page, ADMIN); await page.goto("/admin/traders");
    await page.getByRole("textbox", { name: "New group" }).fill("Options desk"); await page.getByRole("button", { name: "Create group" }).click();
    const card = page.getByTestId("group-card").filter({ hasText: "Options desk" }); await expect(card).toContainText("0 traders");
    await card.getByLabel("Add a trader").selectOption({ label: "Alex Rao" }); await card.getByRole("button", { name: "Add" }).click(); await expect(card).toContainText("1 trader");
    await card.getByRole("button", { name: "Set policy for the group" }).click(); const ed = page.getByTestId("policy-editor"); await expect(ed).toContainText("everyone in Options desk");
    await ed.getByLabel("Most lots per trade").fill("5"); await ed.getByLabel("Why (kept with the policy)").fill("desk limit"); await ed.getByRole("button", { name: "Save", exact: true }).click();
    await expect(ed.getByTestId("policy-saved")).toContainText("Saved for 1 trader"); await expect(page.getByRole("table", { name: "Active traders" }).locator("tr", { hasText: "Alex Rao" })).toContainText("5 lots");
    await card.getByRole("button", { name: "Remove Alex Rao from Options desk" }).click(); await expect(card).toContainText("0 traders"); await a11y(page);
  });
  test("Distribution shows what reached whom and why something was withheld, in words", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/admin/distribution"); const t = page.getByRole("table", { name: "Distribution decisions" });
    await expect(t.locator("tbody tr")).toHaveCount(2); await expect(t).toContainText("Allowed by the trader's policy"); await expect(t).toContainText("The trader's own limits are looser than your ceiling");
    await page.getByRole("button", { name: "Withheld" }).click(); await a11y(page);
  });
  test("a trader cannot reach trader management through the relay", async ({ page }) => {
    await signIn(page, TRADER); expect([403, 404]).toContain((await page.request.get("/api/session/admin/traders")).status());
    const csrf = (await page.context().cookies()).find((c) => c.name === "twins_csrf")?.value ?? "", origin = new URL(page.url()).origin;
    expect([403, 404]).toContain((await page.request.post(`/api/session/admin/traders/${ID(500)}/active`, { headers: { origin, "x-csrf-token": csrf }, data: { active: false } })).status());
  });
});

test.describe("an index setup becomes an option candidate (D22)", () => {
  test("the person picks a quoted call and types premium levels; a wrong stop is refused in words by the server; the right one creates a new candidate and nothing is approved or ordered", async ({ page }) => {
    await page.request.get(`${STUB}/__reset`); await signIn(page, ADMIN); await page.goto(`/research/${ID(4)}`); await expect(page.getByRole("heading", { name: "INDCO4", level: 1 })).toBeVisible();
    const box = page.getByTestId("choose-contract"); await box.locator(":scope > summary").click();
    await expect(box).toContainText("bullish setup takes a call (CE)"); const list = box.getByRole("group", { name: "Quoted contracts" }); await expect(list.getByRole("radio")).toHaveCount(2);
    await list.getByRole("radio").first().check(); await box.getByLabel("Entry premium").fill("6.5"); await box.getByLabel("Stop-loss premium").fill("7"); await box.getByLabel("Target premiums").fill("9, 11");
    await box.getByRole("button", { name: "Create a candidate on this contract" }).click();
    await expect(box.getByRole("alert")).toContainText("Not created."); await expect(box.getByRole("alert")).toContainText("mandatory stop-loss rule"); await expect(page.getByTestId("contract-chosen")).toHaveCount(0);
    await a11y(page);
    await box.getByLabel("Stop-loss premium").fill("5.2"); await box.getByRole("button", { name: "Create a candidate on this contract" }).click();
    await expect(page.getByTestId("contract-chosen")).toContainText("New candidate created."); await expect(page.getByTestId("contract-chosen").getByRole("link", { name: "Open its research" })).toHaveAttribute("href", `/research/${ID(31)}`);
    const sent = await choices(page); expect(sent).toHaveLength(2); expect(sent[1]).toMatchObject({ user: ADMIN.email, id: ID(4), body: { expiry: "2031-01-30", strike: 100, optionType: "CE", entry: 6.5, stopLoss: 5.2, targets: [9, 11] } });
    const calls = (await (await page.request.get(`${STUB}/__approvals`)).json()) as { calls: unknown[]; exec: unknown[] }; expect(calls.calls).toEqual([]); expect(calls.exec).toEqual([]); // no approval, no order
  });
  test("a Telegram candidate and a candidate that already names a contract offer no choice", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto(`/research/${ID(1)}`); await expect(page.getByRole("heading", { name: "TELCO1", level: 1 })).toBeVisible(); await expect(page.getByTestId("choose-contract")).toHaveCount(0);
    await page.goto(`/research/${ID(2)}`); await expect(page.getByRole("heading", { level: 1 })).toBeVisible(); await expect(page.getByTestId("choose-contract")).toHaveCount(0);
  });
  test("the relay refuses an unknown field, and a trader is refused by the server (D25: discovery is the administrator's)", async ({ page, browser }) => {
    await signIn(page, ADMIN); const csrf = (await page.context().cookies()).find((c) => c.name === "twins_csrf")?.value ?? "", origin = new URL(page.url()).origin;
    const extra = await page.request.post(`/api/session/opportunities/candidates/${ID(4)}/contract`, { headers: { origin, "x-csrf-token": csrf }, data: { expiry: "2031-01-30", strike: 100, optionType: "CE", entry: 6.5, stopLoss: 5.2, targets: [9], quantity: 50 } });
    expect(extra.status()).toBe(422);
    const ctx = await browser.newContext(), p2 = await ctx.newPage(); await signIn(p2, TRADER); expect([403, 404]).toContain((await p2.request.get(`/api/session/opportunities/candidates/${ID(4)}/contracts`)).status()); await p2.goto(`/research/${ID(4)}`); await expect(p2.getByTestId("choose-contract")).toHaveCount(0); await ctx.close();
  });
});

test.describe("Settings", () => {
  test("one screen for account, paper capital, risk limits and the broker connection, each with its one next step", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/settings"); await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
    for (const [id, title] of [["set-account", "Account"], ["set-capital", "Paper capital"], ["set-risk", "Risk limits"], ["set-connections", "Broker connection"]] as const) await expect(page.getByTestId(id).getByRole("heading", { name: title })).toBeVisible();
    await expect(page.getByTestId("set-capital")).toContainText(/25,00,000|2,500,000/); await expect(page.getByTestId("set-connections").getByRole("link", { name: "Manage" })).toHaveAttribute("href", "/integrations");
    await expect(page.locator("main").getByRole("button", { name: /save|approve|order/i })).toHaveCount(0); // Settings reads; changes happen on their own screens with their own checks
    await a11y(page);
  });
});
