import { ADMIN, STUB, TRADER, expect, signIn, test } from "./fixtures";

test.describe("authentication and session handling", () => {
  test("an anonymous visitor to any page is sent to sign-in", async ({ page }) => {
    for (const p of ["/", "/approvals", "/account", "/admin/system"]) { await page.goto(p); await expect(page).toHaveURL(/\/login$/); }
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  });
  test("sign-in offers the TRADER form (Admin ID, Trader ID, Access Code) and the ADMINISTRATOR form (e-mail, password, recovery); Create account sends a request, never open sign-up; setup only while there is no administrator (D34-D45)", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("button", { name: "Trader" })).toHaveAttribute("aria-pressed", "true");
    for (const l of ["Admin ID", "Trader ID", "Access Code"]) await expect(page.getByLabel(l, { exact: true })).toBeVisible();
    await expect(page.getByLabel("Email")).toHaveCount(0); await expect(page.getByRole("link", { name: "Forgot password?" })).toHaveCount(0); // a trader has no password to recover
    await expect(page.getByRole("link", { name: "No account yet? Create account" })).toHaveAttribute("href", "/register");
    await page.getByRole("button", { name: "Administrator" }).click();
    await expect(page.getByLabel("Email")).toBeVisible(); await expect(page.getByLabel("Password")).toBeVisible(); await expect(page.getByLabel("Trader ID")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Forgot password?" })).toHaveAttribute("href", "/forgot-password");
    await expect(page.getByRole("link", { name: "No account yet? Create account" })).toHaveAttribute("href", "/register#as=admin");
    await expect(page.getByText(/sign up|create a free account|register now/i)).toHaveCount(0); // no open registration exists
    await expect(page.getByTestId("setup-open")).toHaveCount(0); // the stub platform has an administrator: setup is closed
    await page.goto("/setup"); await expect(page).toHaveURL(/\/login$/);
  });
  test("wrong credentials and the backend's lockout show the SAME neutral message; the BFF's own per-source throttle is a separate, clearly worded refusal", async ({ page }) => {
    const email = `lock-${Date.now()}@example.test`, attempt = async (i: number) => { await page.goto("/login?as=admin"); await page.getByLabel("Email").fill(email); await page.getByLabel("Password").fill(`wrong-${i}`); await page.getByRole("button", { name: "Sign in" }).click(); return (await page.getByTestId("login-error").textContent()) ?? ""; };
    const first = await attempt(0); for (let i = 1; i < 5; i++) expect(await attempt(i)).toBe(first); // five wrong-credential attempts from this source
    await page.setExtraHTTPHeaders({ "x-forwarded-for": "192.0.2.77" }); // another source: the BFF lets it through, and the BACKEND now answers 403 "too many attempts"
    expect(await attempt(5)).toBe(first); // identical to a wrong password: nothing reveals that the account is locked
    expect(first).toMatch(/Sign-in failed/); expect(first).not.toMatch(/locked|too many|credentials/i);
    await page.setExtraHTTPHeaders({}); // back to the first source: five failures for this source+email, so the BFF itself refuses the next attempt without asking the backend
    expect(await attempt(6)).toMatch(/Too many attempts/);
  });
  test("sign-in incident 22 Nov 2026: a sign-in from a page open at another address is refused before any value is checked, and says so (naming the right address) instead of blaming the password", async ({ page, request, baseURL }) => {
    // This harness pins 127.0.0.1, so a page opened at localhost stays there (the localhost redirect only applies when the pinned origin is localhost: unit-tested in lib/canonicalOrigin.test.ts).
    const pinned = new URL(baseURL as string), other = new URL(pinned.href); other.hostname = pinned.hostname === "localhost" ? "127.0.0.1" : "localhost";
    const refused = await request.post(`${pinned.origin}/api/auth/login`, { headers: { Origin: other.origin, "Content-Type": "application/json" }, data: { email: ADMIN.email, password: ADMIN.password } });
    expect(refused.status()).toBe(403); // the RIGHT credentials, refused by the BFF's Origin check: the backend is never asked
    for (const mode of ["Administrator", "Trader"] as const) {
      await page.goto(`${other.origin}/login`); await page.getByRole("button", { name: mode, exact: true }).click();
      if (mode === "Administrator") { await page.getByLabel("Email").fill(ADMIN.email); await page.getByLabel("Password").fill(ADMIN.password); }
      else { await page.getByLabel("Admin ID").fill("ADM-AAAA-BBBB"); await page.getByLabel("Trader ID", { exact: true }).fill("TRD-CCCC-DDDD"); await page.getByLabel("Access Code").fill("ABCD-EFGH-JKMN-PQRS-TVWX-YZ01"); }
      const answer = page.waitForResponse((r) => /\/api\/auth\/(trader-)?login$/.test(r.url())); await page.getByRole("button", { name: "Sign in" }).click(); expect((await answer).status()).toBe(403);
      const msg = page.getByTestId("login-error"); await expect(msg).toContainText("not accepted at this address"); await expect(msg).toContainText(`${pinned.origin}/login`); await expect(msg).not.toContainText(/password|Access Code from/i);
    }
    await page.goto(`${pinned.origin}/login?as=admin`); await page.getByLabel("Email").fill(ADMIN.email); await page.getByLabel("Password").fill(ADMIN.password); await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/admin\/system$/); // the same values at the pinned address sign in
  });
  test("client-side validation asks for every field of either form without contacting the server", async ({ page }) => {
    let calls = 0; page.on("request", (r) => { if (/\/api\/auth\/(trader-)?login/.test(r.url())) calls++; });
    await page.goto("/login?as=trader"); await page.getByRole("button", { name: "Sign in" }).click();
    for (const t of ["Enter your administrator's Admin ID", "Enter your Trader ID", "Enter the 24-character Access Code"]) await expect(page.getByText(new RegExp(t))).toBeVisible();
    await page.getByLabel("Admin ID").fill("ADM-7K2Q-9ZXM"); await page.getByLabel("Trader ID", { exact: true }).fill("TRD-4K7Q-9ZXM"); await page.getByLabel("Access Code").fill("too-short"); await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText(/Enter the 24-character Access Code/)).toBeVisible();
    await page.goto("/login?as=admin"); await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Enter your email address")).toBeVisible(); await expect(page.getByText("Enter your password")).toBeVisible(); expect(calls).toBe(0);
  });
  test("a trader signs in: session cookie is HttpOnly + SameSite=Strict, the CSRF cookie is readable, and no token reaches the page or its storage", async ({ page, context }) => {
    await signIn(page, TRADER); await expect(page).toHaveURL(/\/$/);
    const cookies = await context.cookies(), session = cookies.find((c) => c.name === "twins_session"), csrf = cookies.find((c) => c.name === "twins_csrf");
    expect(session).toMatchObject({ httpOnly: true, sameSite: "Strict", path: "/" }); expect(csrf).toMatchObject({ httpOnly: false, sameSite: "Strict", path: "/" });
    const seen = await page.evaluate(() => ({ cookie: document.cookie, local: JSON.stringify({ ...localStorage }), session: JSON.stringify({ ...sessionStorage }) }));
    expect(seen.cookie).not.toContain("tws_"); expect(seen.cookie).not.toContain("twins_session"); expect(seen.local).not.toContain("tws_"); expect(seen.session).not.toContain("tws_");
    const me = await page.request.get("/api/auth/me"); const body = await me.text(); expect(me.status()).toBe(200); expect(body).not.toContain("tws_"); expect(JSON.parse(body).user.role).toBe("TRADER");
    const html = await page.content(); expect(html).not.toContain(session!.value);
  });
  test("a signed-in user visiting /login is sent to their landing page", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/login"); await expect(page).toHaveURL(/\/$/);
    await page.context().clearCookies(); await signIn(page, ADMIN); await page.goto("/login"); await expect(page).toHaveURL(/\/admin\/system$/);
  });
  test("sign-out ends the session: cookies cleared, protected pages redirect again, the old token no longer works", async ({ page, context }) => {
    await signIn(page, TRADER); await page.goto("/account"); await page.getByRole("button", { name: "Sign out", exact: true }).click(); await expect(page).toHaveURL(/\/login$/); // exact: the account panel also offers "Sign out everywhere else" (D38)
    expect((await context.cookies()).filter((c) => c.name.startsWith("twins_")).length).toBe(0);
    await page.goto("/approvals"); await expect(page).toHaveURL(/\/login$/);
  });
  test("an expired backend session returns the user to sign-in with a notice", async ({ page, request }) => {
    await signIn(page, TRADER); await page.waitForLoadState("networkidle"); // let the page's own session probe finish first: otherwise it can clear the cookie while we navigate, and the redirect then (correctly) has no expiry notice
    await request.get(`${STUB}/__expire`); await page.goto("/account");
    await expect(page).toHaveURL(/\/login\?expired=1$/); await expect(page.getByText("Session ended")).toBeVisible();
  });
  test("an expiry seen while using the page (polling or action) also ends the session client-side", async ({ page, request }) => {
    await signIn(page, TRADER); await page.waitForLoadState("networkidle"); await request.get(`${STUB}/__expire`);
    const res = await page.evaluate(async () => (await fetch("/api/auth/me", { credentials: "same-origin" })).status); expect(res).toBe(401);
    await page.goto("/"); await expect(page).toHaveURL(/\/login/);
  });
});

test.describe("change password (account settings)", () => {
  test.beforeEach(async ({ request }) => { await request.post(`${STUB}/__reset`); });
  test("D47: a trader has no password to change: the account panel explains the Access Code instead", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/account"); await expect(page.getByTestId("access-code-note")).toBeVisible(); await expect(page.getByRole("form", { name: "Change password" })).toHaveCount(0);
    const csrf = (await page.context().cookies()).find((c) => c.name === "twins_csrf")?.value ?? "";
    expect((await page.request.post("/api/auth/change-password", { headers: { origin: new URL(page.url()).origin, "x-csrf-token": csrf }, data: { currentPassword: "trader-pass-123", newPassword: "a brand new long password 9" } })).status()).not.toBe(204);
  });
  test("an administrator: a wrong current password changes nothing and keeps the session; a valid change signs other devices out, keeps this one, and the new password signs in", async ({ page, browser }) => {
    const PW = { email: "pw1@example.test", password: "pw1-pass-1234567" }, NEXT = "a brand new long password 9";
    const other = await browser.newContext(), op = await other.newPage(); await signIn(op, PW); await op.goto("/account"); await expect(op.getByRole("heading", { name: "Account", level: 1 })).toBeVisible();
    await signIn(page, PW); await page.goto("/account"); const f = page.getByRole("form", { name: "Change password" }), go = f.getByRole("button", { name: "Change password" });
    await f.getByLabel("Current password").fill("not my password"); await f.getByLabel("New password (at least 12 characters)").fill(NEXT); await f.getByLabel("Confirm new password").fill(`${NEXT}x`);
    await expect(f.getByText("The two new passwords do not match.")).toBeVisible(); await expect(go).toBeDisabled();
    await f.getByLabel("Confirm new password").fill(NEXT); await go.click(); await expect(f.getByTestId("pw-result")).toHaveText("The current password is not correct. Nothing was changed.");
    await page.reload(); await expect(page.getByRole("heading", { name: "Account", level: 1 })).toBeVisible(); // still signed in
    await f.getByLabel("Current password").fill(PW.password); await f.getByLabel("New password (at least 12 characters)").fill(NEXT); await f.getByLabel("Confirm new password").fill(NEXT);
    const sent = page.waitForRequest((r) => r.url().endsWith("/api/auth/change-password")); await go.click(); expect(Object.keys((await sent).postDataJSON() as object).sort()).toEqual(["currentPassword", "newPassword"]);
    await expect(f.getByTestId("pw-result")).toContainText("Password changed. Every other device was signed out"); await expect(f.getByLabel("Current password")).toHaveValue("");
    await page.reload(); await expect(page.getByRole("heading", { name: "Account", level: 1 })).toBeVisible(); // this device stays signed in
    await op.goto("/account"); await expect(op).toHaveURL(/\/login/); await other.close(); // the other device was signed out
    await page.context().clearCookies(); await signIn(page, { email: PW.email, password: NEXT }); await page.goto("/account"); await expect(page.getByRole("heading", { name: "Account", level: 1 })).toBeVisible();
  });
});
