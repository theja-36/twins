/**
 * D51 (migration 0085) Trader Management against the REAL backend and PostgreSQL (a throwaway verification instance; see playwright.real.config.ts). Nothing is mocked: the setup code comes from
 * the operator's command, every account and credential is made by the real database doors, and every Access Code is read from the instance's real outbox files, as its operator would.
 * Run on a FRESH verification instance (it performs the one-time setup). Proves, end to end through the browser, the BFF relay, the API and the database:
 *   create a trader (Trader ID shown, code e-mailed only) · the trader signs in · activity · new code (old one dead, sessions end) · revoke · suspend / reactivate · disable · rename ·
 *   permissions and limits · end sessions · another administrator and a trader reach none of it · each Access Code in exactly ONE administrator response (the one that issued it, D52), and in no
 *   other response, the page after Done, the instance logs or the audit trail.
 * SYNTHETIC people and addresses. Live trading stays off; nothing contacts a provider.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const ROOT = join(__dirname, "..", ".."), STATE = join(homedir(), ".twins-local", "verify"), OUTBOX = join(STATE, "outbox"), PW = "a long passphrase of my own", RUN = Date.now().toString(36);
const who = (tag: string): string => `${tag}.${RUN}@example.com`;
function pick(re: RegExp, text: string): string { const m = re.exec(text); if (!m || m[1] === undefined) throw new Error(`not found: ${re}`); return m[1]; }
/** Every message to `to` whose subject matches, oldest first, bodies decoded (RFC 5322 files with a base64 body). */
function mails(to: string, subject: RegExp): string[] {
  const files = (() => { try { return readdirSync(OUTBOX).filter((f) => f.endsWith(".eml")).sort(); } catch { return []; } })(), out: string[] = [];
  for (const f of files) { const raw = readFileSync(join(OUTBOX, f), "utf8"), [head = "", body = ""] = raw.split("\r\n\r\n"); if (head.includes(`To: <${to}>`) && subject.test(head)) out.push(Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8")); }
  return out;
}
function waitMail(to: string, subject: RegExp, count: number): string { for (let i = 0; i < 75; i++) { const m = mails(to, subject); if (m.length >= count) return m[m.length - 1] as string; execFileSync("sleep", ["0.2"]); } throw new Error(`no e-mail ${count} to ${to}`); }
const creds = (text: string) => ({ adminId: pick(/Admin ID:\s+(ADM-[0-9A-Z]{4}-[0-9A-Z]{4})/, text), traderId: pick(/Trader ID:\s+(TRD-[0-9A-Z]{4}-[0-9A-Z]{4})/, text), accessCode: pick(/Access Code:\s+([0-9A-Z]{4}(?:-[0-9A-Z]{4}){5})/, text) });
const CRED_SUBJECT = /Your TWINS trader account|new TWINS Access Code/;
/** Read-only SQL on the verification instance's database, as its owner, inside its own container (never the local instance). */
const psql = (q: string): string => execFileSync("docker", ["exec", "twins-pg-verify", "psql", "-U", "twins_owner", "-d", "twins_verify", "-Atc", q], { encoding: "utf8" }).trim();
async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.context().clearCookies(); await page.goto("/login?as=admin"); await page.getByLabel("Email").fill(email); await page.getByLabel("Password").fill(password); await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}
/** The API allows 10 trader sign-ins per Trader ID per minute (the API rate-limit policy "auth.traderlogin.trader"); this journey makes more, so it paces itself instead of being refused with 429. */
const attempts: number[] = [];
async function paced(page: Page): Promise<void> { for (;;) { const now = Date.now(), recent = attempts.filter((t) => now - t < 61_000); if (recent.length < 9) { attempts.push(now); return; } await page.waitForTimeout(61_000 - (now - (recent[0] as number))); } }
async function traderSignIn(page: Page, c: { adminId: string; traderId: string; accessCode: string }): Promise<number> {
  await paced(page); await page.context().clearCookies(); await page.goto("/login"); await page.getByLabel("Admin ID").fill(c.adminId); await page.getByLabel("Trader ID", { exact: true }).fill(c.traderId); await page.getByLabel("Access Code").fill(c.accessCode);
  const res = page.waitForResponse((r) => r.url().includes("/api/auth/trader-login")); await page.getByRole("button", { name: "Sign in" }).click(); return (await res).status();
}

test.describe.serial("D51 Trader Management on the real backend and database", () => {
  test.describe.configure({ timeout: 240_000 }); // sign-ins are paced to stay inside the real rate limit
  const owner = who("owner"), other = who("other"), tEmail = who("ravi"), seen: Array<{ url: string; method: string; body: string }> = [], codes: string[] = [];
  let adminId = "", traderId = "";
  test.beforeEach(({ page }) => { page.on("response", async (r) => { if (r.url().includes("/api/session/admin/") || r.url().includes("/api/auth/me")) { try { seen.push({ url: new URL(r.url()).pathname, method: r.request().method(), body: await r.text() }); } catch { /* a redirect has no body */ } } }); });

  test("1. setup, then the platform owner creates a trader in three steps: the Trader ID is shown, the Access Code only e-mailed", async ({ page }) => {
    await page.goto("/login"); await expect(page.getByTestId("setup-open")).toBeVisible();
    const out = execFileSync("bash", ["tools/local-persistent/twins-local.sh", "setup-code"], { cwd: ROOT, env: { ...process.env, TWINS_LOCAL_INSTANCE: "verify" }, encoding: "utf8" });
    await page.getByRole("link", { name: "Set up TWINS" }).click(); await page.getByLabel("Setup code").fill(pick(/\n\s{4}([0-9A-Z]{4}(?:-[0-9A-Z]{4}){3})\n/, out));
    await page.getByLabel("Your name").fill("Platform Owner"); await page.getByLabel(/^Email/).fill(owner); await page.getByLabel("New password", { exact: true }).fill(PW); await page.getByLabel("Confirm new password").fill(PW);
    await page.getByRole("button", { name: "Create the administrator" }).click(); await expect(page.getByTestId("setup-done")).toContainText(owner);
    await signIn(page, owner, PW); await page.goto("/admin/traders"); adminId = ((await page.getByTestId("my-admin-id").textContent()) ?? "").trim(); expect(adminId).toMatch(/^ADM-/);
    await expect(page.getByTestId("delivery-outbox")).toBeVisible(); // the instance writes e-mail to its outbox: labelled, never called delivered
    await page.getByRole("button", { name: "Create trader" }).click(); const dlg = page.getByRole("dialog", { name: "Create trader" });
    await dlg.getByLabel("Trader name").fill("Ravi Real"); await dlg.getByLabel("E-mail", { exact: true }).fill(tEmail); await dlg.getByRole("button", { name: "Continue" }).click();
    await dlg.getByLabel(/Set permissions and limits now/).check(); await dlg.getByLabel("Most lots per trade").fill("4"); await dlg.getByLabel("Capital ceiling (₹)").fill("300000"); await dlg.getByLabel("Why (kept with the policy)").fill("first desk"); await dlg.getByRole("button", { name: "Continue" }).click();
    await expect(dlg.getByTestId("create-review")).toContainText("Ravi Real"); await dlg.getByRole("button", { name: "Create trader" }).click();
    const done = page.getByRole("dialog", { name: "Trader created" }); traderId = ((await done.getByTestId("created-trader-id").textContent()) ?? "").trim();
    expect(traderId).toMatch(/^TRD-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/); await expect(done).toContainText(adminId); await expect(done).toContainText("NOT reached");
    const c = creds(waitMail(tEmail, CRED_SUBJECT, 1)); codes.push(c.accessCode); expect(c).toMatchObject({ adminId, traderId });
    await expect(done.getByTestId("one-time-code-value")).toHaveText(c.accessCode); // D52: shown once to the issuing administrator, equal to the e-mailed code
    await done.getByRole("button", { name: "Done, I have given it to them" }).click(); expect(await page.content()).not.toContain(c.accessCode);
    await done.getByRole("button", { name: "Open trader" }).click(); await expect(page.getByTestId("trader-profile")).toContainText("Trader profile: Ravi Real");
    await expect(page.getByRole("table", { name: "Active traders" }).locator("tr", { hasText: "Ravi Real" })).toContainText("4 lots");
    // the database holds the hash only, the account has no password, and the request behind it is recorded as created by the administrator
    expect(psql(`select access_code_hash ~ '^[0-9a-f]{64}$' and password_hash = '!access-code-only' and trader_code = '${traderId}' from users where email = '${tEmail}'`)).toBe("t");
    expect(psql(`select approved_via from account_requests where email = '${tEmail}'`)).toBe("ADMIN_CREATED");
  });

  test("2. the trader signs in with the three values; the administrator sees the sign-in in the activity", async ({ page, browser }) => {
    const ctx = await browser.newContext(), t = await ctx.newPage(); expect(await traderSignIn(t, { adminId, traderId, accessCode: codes[0] as string })).toBe(200); await expect(t.getByTestId("role-chip")).toHaveText("Trader");
    expect((await t.request.get("/api/session/admin/traders")).status(), "a trader cannot reach trader management").toBe(403);
    await signIn(page, owner, PW); await page.goto("/admin/traders"); await page.getByRole("button", { name: "Manage Ravi Real" }).click();
    const act = page.getByRole("group", { name: "Activity of Ravi Real" }); await expect(act).toContainText("Signed in"); await expect(act).toContainText("Account created directly"); await expect(act).toContainText("Permissions and limits set (version 1)");
    // a new code: the old one stops working and the trader's session ends
    const prof = page.getByTestId("trader-profile"); await prof.getByRole("button", { name: "New Access Code for Ravi Real" }).click(); await prof.getByRole("button", { name: "Confirm new code" }).click();
    await expect(prof.getByTestId("access-code-issued")).toContainText("local outbox"); expect((await t.request.get("/api/auth/me")).status()).toBe(401);
    const c2 = creds(waitMail(tEmail, CRED_SUBJECT, 2)); codes.push(c2.accessCode); expect(c2.accessCode).not.toBe(codes[0]);
    expect(await traderSignIn(t, { adminId, traderId, accessCode: codes[0] as string })).toBe(401); expect(await traderSignIn(t, c2)).toBe(200);
    await ctx.close();
  });

  test("3. revoke (reason required) ends the session and leaves no working code; a new code restores sign-in", async ({ page, browser }) => {
    const ctx = await browser.newContext(), t = await ctx.newPage(); expect(await traderSignIn(t, { adminId, traderId, accessCode: codes[1] as string })).toBe(200);
    await signIn(page, owner, PW); await page.goto("/admin/traders"); await page.getByRole("button", { name: "Manage Ravi Real" }).click(); const prof = page.getByTestId("trader-profile");
    await prof.getByRole("button", { name: "Revoke Access Code for Ravi Real" }).click(); const form = prof.getByRole("form", { name: "Revoke Access Code for Ravi Real" });
    await expect(form.getByRole("button", { name: "Confirm revoke" })).toBeDisabled(); await form.getByLabel("Reason (kept in the audit trail)").fill("lost phone"); await form.getByRole("button", { name: "Confirm revoke" }).click();
    await expect(prof.getByTestId("access-code-revoked")).toContainText("cannot sign in"); expect((await t.request.get("/api/auth/me")).status()).toBe(401);
    expect(await traderSignIn(t, { adminId, traderId, accessCode: codes[1] as string })).toBe(401);
    await expect(page.getByRole("table", { name: "Active traders" }).locator("tr", { hasText: "Ravi Real" })).toContainText("Access Code revoked"); await expect(page.getByTestId("no-code-notice")).toContainText("1 trader");
    expect(psql(`select access_code_hash is null and access_code_issued_at is null from users where email = '${tEmail}'`)).toBe("t");
    await prof.getByRole("button", { name: "Issue Access Code for Ravi Real" }).click(); await prof.getByRole("button", { name: "Confirm new code" }).click(); await expect(prof.getByTestId("access-code-issued")).toBeVisible();
    const c3 = creds(waitMail(tEmail, CRED_SUBJECT, 3)); codes.push(c3.accessCode); expect(await traderSignIn(t, c3)).toBe(200); await ctx.close();
  });

  test("4. suspend and reactivate keep the code; disable revokes it and suspends; re-enabling needs Reactivate and a new code", async ({ page, browser }) => {
    const ctx = await browser.newContext(), t = await ctx.newPage(), c3 = { adminId, traderId, accessCode: codes[2] as string }; expect(await traderSignIn(t, c3)).toBe(200);
    await signIn(page, owner, PW); await page.goto("/admin/traders"); await page.getByRole("button", { name: "Manage Ravi Real" }).click(); const prof = page.getByTestId("trader-profile");
    await prof.getByRole("button", { name: "Suspend" }).click(); await prof.getByRole("button", { name: "Confirm suspend" }).click(); await expect(prof.locator(".badge").first()).toHaveText(/Suspended/i);
    expect((await t.request.get("/api/auth/me")).status()).toBe(401); expect(await traderSignIn(t, c3)).toBe(401);
    await prof.getByRole("button", { name: "Reactivate" }).click(); await prof.getByRole("button", { name: "Confirm reactivate" }).click(); await expect(prof.locator(".badge").first()).toHaveText(/Active/i);
    expect(await traderSignIn(t, c3), "the same code works again after reactivation").toBe(200);
    await prof.getByRole("button", { name: "Disable account for Ravi Real" }).click(); const form = prof.getByRole("form", { name: "Disable account for Ravi Real" });
    await form.getByLabel("Reason (kept in the audit trail)").fill("left the desk"); await form.getByRole("button", { name: "Confirm disable" }).click();
    await expect(prof.getByTestId("trader-disabled")).toContainText("disabled"); await expect(prof.locator(".badge").first()).toHaveText(/Disabled/i);
    expect((await t.request.get("/api/auth/me")).status()).toBe(401);
    await prof.getByRole("button", { name: "Reactivate" }).click(); await prof.getByRole("button", { name: "Confirm reactivate" }).click();
    expect(await traderSignIn(t, c3), "reactivated, but the code was revoked by disable").toBe(401);
    await prof.getByRole("button", { name: "Issue Access Code for Ravi Real" }).click(); await prof.getByRole("button", { name: "Confirm new code" }).click(); await expect(prof.getByTestId("access-code-issued")).toBeVisible();
    const c4 = creds(waitMail(tEmail, CRED_SUBJECT, 4)); codes.push(c4.accessCode); expect(await traderSignIn(t, c4)).toBe(200); await ctx.close();
  });

  test("5. rename, permissions and limits, end sessions; every step is in the audit history", async ({ page, browser }) => {
    const ctx = await browser.newContext(), t = await ctx.newPage(); expect(await traderSignIn(t, { adminId, traderId, accessCode: codes[3] as string })).toBe(200);
    await signIn(page, owner, PW); await page.goto("/admin/traders"); await page.getByRole("button", { name: "Manage Ravi Real" }).click(); const prof = page.getByTestId("trader-profile");
    await prof.getByLabel("Name", { exact: true }).fill("Ravi K."); await prof.getByRole("button", { name: "Save name" }).click(); await expect(prof).toContainText("Trader profile: Ravi K.");
    await prof.getByRole("button", { name: "Permissions and limits" }).click(); const ed = page.getByTestId("policy-editor"); await ed.getByLabel("Most lots per trade").fill("2"); await ed.getByLabel("Why (kept with the policy)").fill("tighter after review"); await ed.getByRole("button", { name: "Save", exact: true }).click();
    await expect(ed.getByTestId("policy-saved")).toContainText("version 2"); await expect(page.getByRole("table", { name: "Active traders" }).locator("tr", { hasText: "Ravi K." })).toContainText("2 lots");
    await prof.getByRole("button", { name: `End sessions for ${tEmail}` }).click(); await expect(prof.getByRole("status").filter({ hasText: "ended" })).toBeVisible(); expect((await t.request.get("/api/auth/me")).status()).toBe(401);
    const act = prof.getByRole("group", { name: "Activity of Ravi K." });
    for (const s of ["Name changed to Ravi K.", "Permissions and limits set (version 2)", "Sessions ended", "Access Code revoked: left the desk", "Access Code revoked: lost phone", "Suspended", "Reactivated", "New Access Code issued"]) await expect(act, s).toContainText(s);
    await expect(page.getByRole("region", { name: "Recent activity" })).toContainText("Ravi K."); await ctx.close();
  });

  test("6. another administrator sees and changes none of it; nothing in any administrator response, the page, the API log or the audit trail holds an Access Code", async ({ page, browser }) => {
    // the owner authorizes a second administrator, who registers and confirms the e-mail code
    await signIn(page, owner, PW); await page.goto("/admin/traders"); const admins = page.getByRole("region", { name: "Administrators" });
    await admins.getByRole("form", { name: "Authorize an administrator" }).getByLabel("Email").fill(other); await admins.getByRole("button", { name: "Authorize this e-mail" }).click(); await expect(admins.getByTestId("admin-authorized")).toContainText(other);
    const ctx = await browser.newContext(), p2 = await ctx.newPage();
    await p2.goto("/register"); await p2.getByRole("button", { name: "Administrator" }).click(); await p2.getByLabel("Name").fill("Other Admin"); await p2.getByLabel("Email").fill(other);
    await p2.getByLabel("New password", { exact: true }).fill(PW); await p2.getByLabel("Confirm new password").fill(PW); await p2.getByRole("button", { name: "Continue" }).click();
    await p2.getByLabel("Verification code").fill(pick(/verification code is:\s+(\d{6})/, waitMail(other, /verification code/, 1))); await p2.getByRole("button", { name: "Confirm my e-mail" }).click(); await expect(p2.getByTestId("register-done")).toBeVisible();
    await signIn(p2, other, PW); await p2.goto("/admin/traders"); await expect(p2.getByRole("heading", { name: "Trader Management", level: 1 })).toBeVisible();
    await expect(p2.getByRole("table", { name: "Active traders" })).toHaveCount(0); // D42: not their trader
    const tid = psql(`select id from users where email = '${tEmail}'`), csrf = (await ctx.cookies()).find((c) => c.name === "twins_csrf")?.value ?? "", origin = new URL(p2.url()).origin;
    for (const [path, data] of [[`access-code/revoke`, { reason: "not mine" }], [`disable`, { reason: "not mine" }], [`profile`, { displayName: "Taken" }], [`access-code`, {}], [`active`, { active: false }]] as const)
      expect((await p2.request.post(`/api/session/admin/traders/${tid}/${path}`, { headers: { origin, "x-csrf-token": csrf }, data })).status(), path).toBe(404);
    expect((await p2.request.get(`/api/session/admin/traders/${tid}/activity`)).status()).toBe(404);
    expect(((await (await p2.request.get("/api/session/admin/trader-activity")).json()) as { events: unknown[] }).events).toEqual([]);
    await ctx.close();
    expect(psql(`select display_name from users where email = '${tEmail}'`)).toBe("Ravi K."); // unchanged by the refused attempts
    // no Access Code anywhere it must not be
    const html = await page.content(), log = (() => { try { return readdirSync(join(STATE, "logs")).map((f) => readFileSync(join(STATE, "logs", f), "utf8")).join("\n"); } catch { return ""; } })() + (process.env["E2E_REAL_FE_LOG"] ? readFileSync(process.env["E2E_REAL_FE_LOG"], "utf8") : ""); // the instance's API / worker logs and the served frontend's (BFF) log
    expect(codes).toHaveLength(4); expect(log.length, "the API log was read").toBeGreaterThan(0);
    const audit = psql("select coalesce(string_agg(coalesce(before_state::text, '') || coalesce(after_state::text, '') || coalesce(metadata::text, ''), ' '), '') from audit_events");
    for (const code of codes) {
      const plain = code.replace(/-/g, "");
      // D52: exactly ONE administrator response carried each code: the POST that issued it (create, or a new code). No list, detail, activity or other answer did.
      const carriers = seen.filter((x) => x.body.includes(code)); expect(carriers.map((x) => `${x.method} ${x.url.replace(/[0-9a-f-]{36}/, ":id")}`), code).toHaveLength(1);
      expect(["POST /api/session/admin/traders", "POST /api/session/admin/traders/:id/access-code"]).toContain(`${carriers[0]?.method} ${carriers[0]?.url.replace(/[0-9a-f-]{36}/, ":id")}`);
      for (const [where, text] of [["the page after Done", html], ["any other administrator response", seen.filter((x) => !carriers.includes(x)).map((x) => x.body).join("\n")], ["the instance logs", log], ["the audit trail", audit]] as const) { expect(text.includes(code), `${where}`).toBe(false); expect(text.includes(plain), `${where} (no dashes)`).toBe(false); }
    }
    expect(psql(`select count(*) from users where access_code_hash is not null and access_code_hash !~ '^[0-9a-f]{64}$'`)).toBe("0");
  });
});
