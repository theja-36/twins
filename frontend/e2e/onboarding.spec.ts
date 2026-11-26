/**
 * D34-D38 and D43-D46 onboarding and recovery, walked as each person would, through the REAL frontend and BFF against the stub (which mirrors the backend rules; the same journeys run against the
 * real backend and PostgreSQL in e2e-real/onboarding.real.spec.ts, and the rules themselves in tests/integration/auth/). The stub keeps each "e-mail" for the test at /__mail.
 */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { ADMIN, STUB, expect, setTheme, signIn, test } from "./fixtures";

const RECOVER = { email: "recover@example.test", password: "recover-pass-1234567" }; // an ADMINISTRATOR (D47: only administrators have a password)
const ACCT = { email: "acct@example.test", password: "" }; // a trader with their own sessions (signs in with Admin ID + Trader ID + Access Code)

const PW = "a long passphrase of my own";
const a11y = async (page: Page): Promise<void> => {
  await page.emulateMedia({ reducedMotion: "reduce" }); await page.waitForLoadState("networkidle"); await page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== "running"));
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
};
const mail = async (page: Page, to: string) => ((await (await page.request.get(`${STUB}/__mail?to=${encodeURIComponent(to)}`)).json()) as { messages: Array<{ kind: string; code?: string; token?: string; adminId?: string }> }).messages;
test.beforeEach(async ({ request }) => { await request.post(`${STUB}/__reset`); });

test.describe("first-run setup (one time)", () => {
  test("offered only while the platform has no administrator; the operator's code creates the platform owner; then closed", async ({ page }) => {
    const { code } = (await (await page.request.post(`${STUB}/__setup/open`)).json()) as { code: string };
    await page.goto("/login"); await expect(page.getByTestId("setup-open")).toContainText("no administrator yet");
    await page.getByRole("link", { name: "Set up TWINS" }).click(); await expect(page.getByRole("heading", { name: "Set up TWINS" })).toBeVisible(); await expect(page.getByLabel("Setup code")).toBeVisible();
    const owner = `owner.${Date.now()}@example.test`;
    await page.getByLabel("Setup code").fill("AAAA-BBBB-CCCC-DDDD"); await page.getByLabel("Your name").fill("Platform Owner"); await page.getByLabel(/^Email/).fill(owner);
    await page.getByLabel("New password", { exact: true }).fill(PW); await page.getByLabel("Confirm new password").fill(PW); await page.getByRole("button", { name: "Create the administrator" }).click();
    await expect(page.getByTestId("setup-error")).toContainText("not valid");
    await page.getByLabel("Setup code").fill(code.toLowerCase()); await page.getByRole("button", { name: "Create the administrator" }).click();
    await expect(page.getByTestId("setup-done")).toContainText(owner);
    await signIn(page, { email: owner, password: PW }); await page.goto("/admin/traders"); await expect(page.getByRole("heading", { name: "Administrators" })).toBeVisible();
    await page.goto("/setup"); await expect(page).not.toHaveURL(/\/setup/); // closed for good: the page sends everyone on
  });
});

test.describe("administrator accounts (D45, platform owner)", () => {
  test("the owner authorizes an e-mail; that person creates the account (name, e-mail, new password, confirm), confirms the e-mail code, and is an administrator at once with an Admin ID, who cannot manage administrators", async ({ page, browser }) => {
    await signIn(page, ADMIN); await page.goto("/admin/traders");
    const admins = page.getByRole("region", { name: "Administrators" }); await expect(admins.getByRole("table", { name: "Administrators" })).toContainText("Platform owner"); await expect(admins.getByRole("table", { name: "Administrators" })).toContainText(/ADM-/);
    const email = `second.${Date.now()}@example.test`, form = admins.getByRole("form", { name: "Authorize an administrator" });
    await form.getByLabel("Email").fill(email); await admins.getByRole("button", { name: "Authorize this e-mail" }).click();
    await expect(admins.getByTestId("admin-authorized")).toContainText(email); await expect(admins.getByRole("table", { name: "Administrator authorizations" })).toContainText(email);
    const ctx = await browser.newContext(), p2 = await ctx.newPage(); await p2.goto("/register#as=admin");
    await expect(p2).toHaveURL(/\/register$/); await expect(p2.getByRole("button", { name: "Administrator" })).toHaveAttribute("aria-pressed", "true");
    await expect(p2.getByLabel("Admin ID")).toHaveCount(0); await expect(p2.getByLabel("Trader ID")).toHaveCount(0); // no field chooses a role or names another account
    await p2.getByLabel("Name").fill("Second Admin"); await p2.getByLabel("Email").fill(email); await p2.getByLabel("New password", { exact: true }).fill("too short"); await p2.getByLabel("Confirm new password").fill("too short");
    await p2.getByRole("button", { name: "Continue" }).click(); await expect(p2.getByTestId("register-error")).toContainText("at least 12 characters");
    await p2.getByLabel("New password", { exact: true }).fill(PW); await p2.getByLabel("Confirm new password").fill(PW);
    await p2.getByRole("button", { name: "Continue" }).click(); await expect(p2.getByRole("heading", { name: "Check your e-mail" })).toBeVisible(); await a11y(p2);
    await p2.getByLabel("Verification code").fill((await mail(page, email)).at(-1)!.code!); await p2.getByRole("button", { name: "Confirm my e-mail" }).click();
    await expect(p2.getByTestId("register-done")).toContainText("administrator account is active"); const adminId = (await p2.getByTestId("new-admin-id").textContent())!.trim(); expect(adminId).toMatch(/^ADM-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect((await mail(page, email)).some((m) => m.kind === "admin-active" && m.adminId === adminId)).toBe(true);
    await signIn(p2, { email, password: PW }); await p2.goto("/admin/traders"); await expect(p2.getByRole("heading", { name: "Trader Management", level: 1 })).toBeVisible();
    await expect(p2.getByTestId("my-admin-id")).toHaveText(adminId); await expect(p2.getByRole("heading", { name: "Administrators" })).toHaveCount(0); // not the platform owner
    await expect(p2.getByRole("table", { name: "Active traders" })).toHaveCount(0); // D42: no other administrator's trader is listed
    expect((await p2.request.get("/api/session/admin/administrators")).status()).toBe(403); await ctx.close();
  });
  test("without an authorization, an administrator request waits for the owner (it cannot sign in); the owner approves it and it becomes an administrator", async ({ page, browser }) => {
    const email = `asked.${Date.now()}@example.test`, ctx = await browser.newContext(), p2 = await ctx.newPage();
    await p2.goto("/register"); await p2.getByRole("button", { name: "Administrator" }).click();
    await p2.getByLabel("Name").fill("Asking Admin"); await p2.getByLabel("Email").fill(email); await p2.getByLabel("New password", { exact: true }).fill(PW); await p2.getByLabel("Confirm new password").fill(PW);
    await p2.getByRole("button", { name: "Continue" }).click(); await expect(p2.getByRole("heading", { name: "Check your e-mail" })).toBeVisible(); // the code was sent
    await p2.getByLabel("Verification code").fill((await mail(page, email)).at(-1)!.code!); await p2.getByRole("button", { name: "Confirm my e-mail" }).click();
    await expect(p2.getByTestId("register-done")).toContainText("waits for the platform owner");
    await p2.goto("/login?as=admin"); await p2.getByLabel("Email").fill(email); await p2.getByLabel("Password").fill(PW); await p2.getByRole("button", { name: "Sign in" }).click(); await expect(p2.getByTestId("login-error")).toBeVisible();
    await signIn(page, ADMIN); await page.goto("/admin/traders"); const admins = page.getByRole("region", { name: "Administrators" });
    const reqs = admins.getByRole("table", { name: "Administrator requests" }); await expect(reqs).toContainText(email);
    await reqs.getByRole("button", { name: "Approve Asking Admin" }).click(); await expect(admins.getByTestId("request-decided")).toContainText(/approved as ADM-/);
    await signIn(p2, { email, password: PW }); await expect(p2.getByTestId("role-chip")).toHaveText(/Admin/); await ctx.close();
  });
  test("D48: starting again after closing the page replaces the unverified request (a new code, the old one refused); the pages say where the e-mail went and that a confirmed request cannot sign in until the owner approves it", async ({ page, browser }) => {
    const email = `again.${Date.now()}@example.test`, ctx = await browser.newContext(), p2 = await ctx.newPage();
    const ask = async (): Promise<void> => {
      await p2.goto("/register"); await p2.getByRole("button", { name: "Administrator" }).click();
      await p2.getByLabel("Name").fill("Again Admin"); await p2.getByLabel("Email").fill(email); await p2.getByLabel("New password", { exact: true }).fill(PW); await p2.getByLabel("Confirm new password").fill(PW);
      await p2.getByRole("button", { name: "Continue" }).click(); await expect(p2.getByRole("heading", { name: "Check your e-mail" })).toBeVisible();
    };
    await ask(); // this server keeps its e-mail in a local outbox: the page never claims the code reached the inbox
    await expect(p2.getByTestId("code-outbox")).toContainText("stayed in its local outbox"); await expect(p2.getByText(/we sent a 6-digit code/i)).toHaveCount(0); await a11y(p2);
    const oldCode = (await mail(page, email)).at(-1)!.code!;
    await ask(); // the page was closed and the person starts again with the same address: a new code, not the "already has a request" notice
    const msgs = await mail(page, email); expect(msgs.map((m) => m.kind)).toEqual(["code", "code"]); const newCode = msgs.at(-1)!.code!;
    if (oldCode !== newCode) { await p2.getByLabel("Verification code").fill(oldCode); await p2.getByRole("button", { name: "Confirm my e-mail" }).click(); await expect(p2.getByTestId("register-error")).toContainText("not correct"); }
    await p2.getByLabel("Verification code").fill(newCode); await p2.getByRole("button", { name: "Confirm my e-mail" }).click();
    await expect(p2.getByRole("heading", { name: "E-mail confirmed: waiting for approval" })).toBeVisible();
    await expect(p2.getByTestId("awaiting-owner")).toContainText("not active yet"); await expect(p2.getByTestId("register-done")).toContainText("ask the platform owner whether your request was approved"); await a11y(p2);
    await p2.goto("/login?as=admin"); await expect(p2.getByTestId("admin-approval-hint")).toContainText("once the platform owner has approved");
    await p2.getByLabel("Email").fill(email); await p2.getByLabel("Password").fill(PW); await p2.getByRole("button", { name: "Sign in" }).click();
    await expect(p2.getByTestId("login-error")).toContainText("only after the platform owner approves it");
    // with a real mail service the wording is "we sent", and still the same whatever happened to the address
    await page.request.post(`${STUB}/__mail/channel?c=SMTP`); await p2.goto("/register"); await p2.getByRole("button", { name: "Administrator" }).click();
    await expect(p2.getByText("the confirmation code stays in its local outbox")).toHaveCount(0);
    await p2.getByLabel("Name").fill("Third"); await p2.getByLabel("Email").fill(`smtp.${email}`); await p2.getByLabel("New password", { exact: true }).fill(PW); await p2.getByLabel("Confirm new password").fill(PW);
    await p2.getByRole("button", { name: "Continue" }).click(); await expect(p2.getByText("If this address can ask for an account, we sent a 6-digit code")).toBeVisible(); await expect(p2.getByTestId("code-outbox")).toHaveCount(0);
    await ctx.close();
  });
});

test.describe("password recovery (administrators; D47: a trader has no password)", () => {
  test("the same answer for any address, a trader's included; the e-mailed link sets a new password once and signs every session out; the old password stops working", async ({ page, browser }) => {
    const other = await browser.newContext(), op = await other.newPage(); await signIn(op, RECOVER); // a session that the reset must end
    await page.goto("/login?as=admin"); await page.getByRole("link", { name: "Forgot password?" }).click(); await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible(); // wait for the new page: the sign-in page has an Email field too
    await page.getByLabel("Email").fill("nobody@example.test"); await page.getByRole("button", { name: "Send the reset link" }).click(); const said = await page.getByTestId("forgot-sent").textContent();
    await page.goto("/forgot-password"); await page.getByLabel("Email").fill("trader@example.test"); await page.getByRole("button", { name: "Send the reset link" }).click();
    await expect(page.getByTestId("forgot-sent")).toHaveText(said!); expect(await mail(page, "trader@example.test"), "no reset link for a trader").toEqual([]);
    await page.goto("/forgot-password"); await page.getByLabel("Email").fill(RECOVER.email); await page.getByRole("button", { name: "Send the reset link" }).click();
    await expect(page.getByTestId("forgot-sent")).toHaveText(said!); await a11y(page);
    const token = (await mail(page, RECOVER.email)).find((m) => m.kind === "reset")!.token!;
    await page.goto(`/reset-password#token=${token}`); await expect(page).toHaveURL(/\/reset-password$/);
    await page.getByLabel("New password", { exact: true }).fill("a brand new passphrase 77"); await page.getByLabel("Confirm new password").fill("does not match at all 77"); await page.getByRole("button", { name: "Save the new password" }).click();
    await expect(page.getByTestId("reset-error")).toContainText("type it the same way twice");
    await page.getByLabel("Confirm new password").fill("a brand new passphrase 77"); await page.getByRole("button", { name: "Save the new password" }).click();
    await expect(page).toHaveURL(/\/login\?reset=1$/); await expect(page.getByText("Sign in with your new password.")).toBeVisible();
    expect((await op.request.get("/api/auth/me")).status(), "the other session ended").toBe(401); await other.close();
    await page.getByLabel("Email").fill(RECOVER.email); await page.getByLabel("Password").fill(RECOVER.password); await page.getByRole("button", { name: "Sign in" }).click(); await expect(page.getByTestId("login-error")).toBeVisible();
    await signIn(page, { email: RECOVER.email, password: "a brand new passphrase 77" }); await expect(page.getByTestId("role-chip")).toHaveText("Administrator");
    await page.goto(`/reset-password#token=${token}`); await page.getByLabel("New password", { exact: true }).fill("yet another passphrase 88"); await page.getByLabel("Confirm new password").fill("yet another passphrase 88"); await page.getByRole("button", { name: "Save the new password" }).click();
    await expect(page.getByTestId("reset-error")).toContainText("not valid any more");
  });
});

test.describe("account panel", () => {
  test("shows the Trader ID, the administrator's Admin ID and verified e-mail, explains the Access Code (no password), and signs out every other session while keeping this one", async ({ page, browser }) => {
    const other = await browser.newContext(), op = await other.newPage(); await signIn(op, ACCT); // its own user: ending "every other session" must not end other specs' sessions
    await signIn(page, ACCT); await page.goto("/account"); await expect(page.getByTestId("account-trader-id")).toHaveText(/^TRD-/); await expect(page.getByTestId("account-trader-admin-id")).toHaveText(/^ADM-/);
    await expect(page.getByTestId("access-code-note")).toBeVisible(); await expect(page.getByRole("form", { name: "Change password" })).toHaveCount(0); // D47: every trader signs in with an Access Code
    await page.getByRole("button", { name: "Sign out everywhere else" }).click(); await expect(page.getByTestId("signed-out-others")).toContainText(/\d+ other sessions? ended/);
    expect((await op.request.get("/api/auth/me")).status()).toBe(401); expect((await page.request.get("/api/auth/me")).status()).toBe(200); await other.close();
  });
});

for (const theme of ["light", "dark"] as const) test(`the sign-in, registration and recovery pages are accessible (${theme})`, async ({ page }) => {
  await setTheme(page, theme);
  for (const p of ["/login", "/login?as=admin", "/register", "/forgot-password", "/reset-password#token=twr_" + "A".repeat(43)]) { await page.goto(p); await expect(page.locator("h1")).toBeVisible(); await a11y(page); }
  await page.goto("/register"); await page.getByRole("button", { name: "Administrator" }).click(); await expect(page.getByLabel("Confirm new password")).toBeVisible(); await a11y(page);
  await page.request.post(`${STUB}/__setup/open`); await page.goto("/setup"); await expect(page.getByRole("heading", { name: "Set up TWINS" })).toBeVisible(); await a11y(page);
});
test("phone width: the sign-in sheet is one column with no horizontal scroll, and the statement column is hidden", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const p of ["/login", "/register"]) { await page.goto(p); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true); await expect(page.getByRole("complementary", { name: "About TWINS" })).toBeHidden(); }
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto("/login"); await expect(page.getByRole("complementary", { name: "About TWINS" })).toBeVisible();
});
