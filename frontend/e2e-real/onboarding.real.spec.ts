/**
 * D34-D46 against the REAL backend and PostgreSQL (a throwaway verification instance; see playwright.real.config.ts). Nothing here is mocked: the setup code comes from the operator's own command,
 * every account is created by the real database doors, and every e-mail code, link and credential is read from the instance's real outbox files, exactly as the operator of a local instance would.
 * SYNTHETIC people and addresses. Live trading stays off; nothing contacts a provider.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const ROOT = join(__dirname, "..", ".."), OUTBOX = join(homedir(), ".twins-local", "verify", "outbox"), PW = "a long passphrase of my own", RUN = Date.now().toString(36);
const who = (tag: string): string => `${tag}.${RUN}@example.com`;
/** The first capture group of `re` in `text`; fails the test plainly when it is absent. */
function pick(re: RegExp, text: string): string { const m = re.exec(text); if (!m || m[1] === undefined) throw new Error(`not found: ${re}`); return m[1]; }
/** The newest message to `to` in the instance's outbox, its body decoded (the files are RFC 5322 with a base64 body). */
function newest(to: string, subject: RegExp): string {
  for (let i = 0; i < 50; i++) {
    const files = (() => { try { return readdirSync(OUTBOX).filter((f) => f.endsWith(".eml")).sort(); } catch { return []; } })();
    for (const f of files.reverse()) {
      const raw = readFileSync(join(OUTBOX, f), "utf8"), [head = "", body = ""] = raw.split("\r\n\r\n");
      if (head.includes(`To: <${to}>`) && subject.test(head)) return Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8");
    }
    execFileSync("sleep", ["0.2"]);
  }
  throw new Error(`no e-mail to ${to}`);
}
const emailCode = (to: string): string => pick(/verification code is:\s+(\d{6})/, newest(to, /verification code/));
async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.context().clearCookies(); // a fresh sign-in, even when this page was signed in as someone else
  await page.goto("/login?as=admin"); await page.getByLabel("Email").fill(email); await page.getByLabel("Password").fill(password); await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}
/** The three sign-in values from the newest approval or new-code e-mail, as the trader reads them. */
function credentials(to: string): { adminId: string; traderId: string; accessCode: string } {
  const t = newest(to, /trader account is approved|new TWINS Access Code/);
  return { adminId: pick(/Admin ID:\s+(ADM-[0-9A-Z]{4}-[0-9A-Z]{4})/, t), traderId: pick(/Trader ID:\s+(TRD-[0-9A-Z]{4}-[0-9A-Z]{4})/, t), accessCode: pick(/Access Code:\s+([0-9A-Z]{4}(?:-[0-9A-Z]{4}){5})/, t) };
}
async function traderSignIn(page: Page, c: { adminId: string; traderId: string; accessCode: string }): Promise<void> {
  await page.goto("/login"); await page.getByLabel("Admin ID").fill(c.adminId); await page.getByLabel("Trader ID", { exact: true }).fill(c.traderId); await page.getByLabel("Access Code").fill(c.accessCode); await page.getByRole("button", { name: "Sign in" }).click();
}

test.describe.serial("onboarding on the real backend and database", () => {
  const owner = who("owner"), second = who("admin"), trader = who("trader");
  let adminId = "";

  test("1. first-run setup with the operator's code creates the platform owner; then it is closed", async ({ page }) => {
    await page.goto("/login"); await expect(page.getByTestId("setup-open")).toBeVisible();
    const out = execFileSync("bash", ["tools/local-persistent/twins-local.sh", "setup-code"], { cwd: ROOT, env: { ...process.env, TWINS_LOCAL_INSTANCE: "verify" }, encoding: "utf8" });
    const code = pick(/\n\s{4}([0-9A-Z]{4}(?:-[0-9A-Z]{4}){3})\n/, out);
    await page.getByRole("link", { name: "Set up TWINS" }).click(); await expect(page.getByLabel("Setup code")).toBeVisible();
    await page.getByLabel("Setup code").fill(code); await page.getByLabel("Your name").fill("Platform Owner"); await page.getByLabel(/^Email/).fill(owner);
    await page.getByLabel("New password", { exact: true }).fill(PW); await page.getByLabel("Confirm new password").fill(PW); await page.getByRole("button", { name: "Create the administrator" }).click();
    await expect(page.getByTestId("setup-done")).toContainText(owner);
    await page.goto("/setup"); await expect(page).toHaveURL(/\/login$/); await expect(page.getByTestId("setup-open")).toHaveCount(0);
    expect(() => execFileSync("bash", ["tools/local-persistent/twins-local.sh", "setup-code"], { cwd: ROOT, env: { ...process.env, TWINS_LOCAL_INSTANCE: "verify" }, encoding: "utf8", stdio: "pipe" })).toThrow(); // the operator cannot reopen it
  });

  test("2. an administrator asks (name, e-mail, 12+ password, e-mail code); the request waits; the owner approves it; the new administrator has an Admin ID and cannot manage administrators", async ({ page, browser }) => {
    const ctx = await browser.newContext(), p2 = await ctx.newPage();
    await p2.goto("/register"); await p2.getByRole("button", { name: "Administrator" }).click();
    await p2.getByLabel("Name").fill("Second Admin"); await p2.getByLabel("Email").fill(second); await p2.getByLabel("New password", { exact: true }).fill(PW); await p2.getByLabel("Confirm new password").fill(PW);
    await p2.getByRole("button", { name: "Continue" }).click(); await expect(p2.getByRole("heading", { name: "Check your e-mail" })).toBeVisible();
    await expect(p2.getByTestId("code-outbox")).toContainText("stayed in its local outbox"); // D48: the real backend reports its outbox; the page never says "we sent"
    await p2.getByLabel("Verification code").fill(emailCode(second)); await p2.getByRole("button", { name: "Confirm my e-mail" }).click();
    await expect(p2.getByTestId("register-done")).toContainText("waits for the platform owner"); await expect(p2.getByTestId("awaiting-owner")).toContainText("not active yet");
    await signIn(page, owner, PW); await page.goto("/admin/traders"); const admins = page.getByRole("region", { name: "Administrators" });
    await admins.getByRole("table", { name: "Administrator requests" }).getByRole("button", { name: "Approve Second Admin" }).click();
    await expect(admins.getByTestId("request-decided")).toContainText(/approved as ADM-/); await expect(admins.getByTestId("request-decided")).toContainText("local outbox only"); // the instance writes e-mail to its outbox: never called delivered
    adminId = pick(/Admin ID:\s+(ADM-[0-9A-Z]{4}-[0-9A-Z]{4})/, newest(second, /administrator account is active/));
    await signIn(p2, second, PW); await p2.goto("/admin/traders"); await expect(p2.getByRole("heading", { name: "Trader Management", level: 1 })).toBeVisible();
    await expect(p2.getByTestId("my-admin-id")).toHaveText(adminId);
    await expect(p2.getByRole("heading", { name: "Administrators" })).toHaveCount(0); expect((await p2.request.get("/api/session/admin/administrators")).status()).toBe(403);
    await ctx.close();
  });

  test("3. a trader asks with the Admin ID, name and e-mail; only that administrator approves; the Trader ID and Access Code arrive by e-mail; the trader signs in with all three", async ({ page, browser }) => {
    const ctx = await browser.newContext(), p2 = await ctx.newPage();
    await p2.goto("/register"); await p2.getByLabel("Admin ID").fill("ADM-0000-0000"); await p2.getByLabel("Name").fill("First Trader"); await p2.getByLabel("Email").fill(trader); await p2.getByRole("button", { name: "Send request" }).click();
    await expect(p2.getByTestId("register-error")).toContainText("not recognised");
    await p2.getByLabel("Admin ID").fill(adminId); await p2.getByRole("button", { name: "Send request" }).click(); await expect(p2.getByTestId("request-sent")).toBeVisible();
    await signIn(page, owner, PW); expect(((await (await page.request.get("/api/session/admin/account-requests")).json()) as { requests: Array<{ email: string }> }).requests.map((r) => r.email), "not in the owner's queue").not.toContain(trader);
    await signIn(page, second, PW); await page.goto("/admin/traders");
    const pending = page.getByRole("table", { name: "Pending requests" }); await expect(pending).toContainText(trader);
    await pending.getByRole("button", { name: "Approve First Trader" }).click(); await expect(page.getByTestId("request-decided")).toContainText(/approved as TRD-/);
    const c = credentials(trader); expect(c.adminId).toBe(adminId); await expect(page.getByTestId("one-time-code-value")).toHaveText(c.accessCode); await page.getByRole("button", { name: "Done, I have given it to them" }).click(); expect(await page.content()).not.toContain(c.accessCode); // D52: shown once, then gone
    await traderSignIn(p2, { ...c, accessCode: c.accessCode.replace(/^..../, "ZZZZ") }); await expect(p2.getByTestId("login-error")).toBeVisible();
    await traderSignIn(p2, c); await expect(p2.getByTestId("role-chip")).toHaveText("Trader");
    await p2.goto("/account"); await expect(p2.getByTestId("account-trader-id")).toHaveText(c.traderId); await expect(p2.getByTestId("account-trader-admin-id")).toHaveText(adminId); await expect(p2.getByTestId("email-verified")).toHaveText("Verified");
    expect((await p2.request.get("/api/session/admin/account-requests")).status(), "a trader reads no request").toBe(403);
    await page.getByRole("tab", { name: /Active traders/ }).click(); const row = page.getByRole("table", { name: "Active traders" }).locator("tr", { hasText: "First Trader" }); await expect(row).toContainText(c.traderId);
    await row.getByRole("button", { name: "Manage First Trader" }).click(); const prof = page.getByTestId("trader-profile"); // D51: every action is in the trader profile
    await prof.getByRole("button", { name: "New Access Code for First Trader" }).click(); await prof.getByRole("button", { name: "Confirm new code" }).click(); await expect(prof.getByTestId("access-code-issued")).toBeVisible();
    expect((await p2.request.get("/api/auth/me")).status(), "signed out everywhere").toBe(401);
    const fresh = credentials(trader); expect(fresh.accessCode).not.toBe(c.accessCode);
    await traderSignIn(p2, c); await expect(p2.getByTestId("login-error")).toBeVisible();
    await traderSignIn(p2, fresh); await expect(p2.getByTestId("role-chip")).toHaveText("Trader"); await ctx.close();
  });

  test("4. an administrator's forgotten password is reset from the e-mailed link, which ends every session and works once; an Access Code account gets no link", async ({ page, browser }) => {
    const other = await browser.newContext(), op = await other.newPage(); await signIn(op, second, PW);
    await page.goto("/forgot-password"); await page.getByLabel("Email").fill(second); await page.getByRole("button", { name: "Send the reset link" }).click(); await expect(page.getByTestId("forgot-sent")).toBeVisible();
    const token = pick(/#token=(twr_[A-Za-z0-9_-]{43})/, newest(second, /Reset your TWINS password/));
    await page.goto(`/reset-password#token=${token}`); await page.getByLabel("New password", { exact: true }).fill("a brand new passphrase 2031"); await page.getByLabel("Confirm new password").fill("a brand new passphrase 2031");
    await page.getByRole("button", { name: "Save the new password" }).click(); await expect(page).toHaveURL(/\/login\?reset=1$/);
    expect((await op.request.get("/api/auth/me")).status(), "the other session was ended").toBe(401); await other.close();
    await signIn(page, second, "a brand new passphrase 2031"); await expect(page.getByRole("heading", { name: "Trader Management", level: 1 }).or(page.locator("main h1"))).toBeVisible();
    await page.goto(`/reset-password#token=${token}`); await page.getByLabel("New password", { exact: true }).fill("yet another passphrase 2032"); await page.getByLabel("Confirm new password").fill("yet another passphrase 2032");
    await page.getByRole("button", { name: "Save the new password" }).click(); await expect(page.getByTestId("reset-error")).toContainText("not valid any more");
    expect(newest(second, /password was changed/)).toContain("was just changed");
    await page.context().clearCookies(); await page.goto("/forgot-password"); await page.getByLabel("Email").fill(trader); await page.getByRole("button", { name: "Send the reset link" }).click(); await expect(page.getByTestId("forgot-sent")).toBeVisible();
    expect(() => newest(trader, /Reset your TWINS password/)).toThrow(/no e-mail/); // the same answer on screen, but nothing is sent for an Access Code account
  });
});
