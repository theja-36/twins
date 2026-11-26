import AxeBuilder from "@axe-core/playwright";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { ADMIN, STUB, expect, setTheme, signIn, test } from "./fixtures";
import { goStep, hubConfigure, hubCreate, hubEnable, hubTest, reveal } from "./hub";

/**
 * R4.1: connecting a provider ENTIRELY from the Integration Hub, through the REAL frontend and BFF (strict relay schemas, CSRF-protected writes) against the stub backend. The stub plays both the
 * TWINS API and the provider: nothing here contacts Zerodha, and every key, secret, token and code is SYNTHETIC. The provider's sign-in page is never opened; its redirect back to the hub is
 * reproduced by navigating to the address the provider would send the browser to. Six widths, both themes, axe on the connection panel.
 */
const WIDTHS = [1440, 1280, 1024, 820, 390, 320] as const;
const who = (n: string) => ({ email: `${n}@example.test`, password: `${n}-pass-123` });
const APP_SECRET = "E2Esyntheticappsecret0123WXYZ", API_KEY = "kitepublickey01", GOOD = "goodE2Erequesttoken0001", BAD = "badE2Erequesttoken00001";
const csrf = async (page: Page): Promise<string> => (await page.context().cookies()).find((x) => x.name === "twins_csrf")?.value ?? "";
const detail = (page: Page) => page.getByTestId("integration-detail");
const step = (page: Page, key: string) => page.getByTestId("setup-steps").locator(`[data-step="${key}"]`);
const PROVIDER = "Zerodha Kite Connect";
/** The wizard's Connect step asks only for what sign-in needs (the public API key); the plan is chosen later, in Settings. */
const create = (page: Page, name: string): Promise<void> => hubCreate(page, PROVIDER, name, { "API key": API_KEY });
const choosePlan = (page: Page): Promise<void> => hubConfigure(page, {}, { "Kite plan": "connect" });
async function storeSecret(page: Page): Promise<void> {
  await goStep(page, "Connect"); const f = page.getByLabel("API secret"); await expect(f).toHaveAttribute("type", "password"); await f.fill(APP_SECRET);
  await page.getByRole("button", { name: "Save securely" }).click(); await expect(page.getByTestId("integration-done")).toHaveText("Saved securely. Now sign in with Zerodha Kite Connect.");
}
async function startSignIn(page: Page): Promise<{ href: string; state: string }> {
  await page.getByRole("button", { name: /^Sign in (again )?with Zerodha Kite Connect$/ }).click();
  const href = (await page.getByTestId("signin-link").getAttribute("href")) ?? "", state = new URLSearchParams(new URL(href).searchParams.get("redirect_params") ?? "").get("state") ?? "";
  return { href, state };
}

/**
 * A stand-in for the provider's own site, on ANOTHER site than the hub (localhost when the hub is on 127.0.0.1, and the other way round). Like the real provider it shows a page of its own, and a click
 * there makes its server answer with a redirect to whatever return address the "app" was registered with. This is what makes the return a navigation ANOTHER SITE started, which is the case a browser
 * treats differently (it withholds SameSite=Strict cookies); navigating the test page straight to the hub's address does not reproduce it. Nothing here contacts Zerodha.
 */
async function fakeProvider(hubOrigin: string, alsoAllowed: readonly string[] = []): Promise<{ origin: string; close: () => Promise<void> }> {
  const host = new URL(hubOrigin).hostname === "127.0.0.1" ? "localhost" : "127.0.0.1";
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://provider.invalid");
    if (u.pathname === "/connect/login") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(`<!doctype html><title>Provider</title><a id="go" href="/connect/finish?${u.searchParams.toString().replace(/"/g, "")}">Log in</a>`); return; }
    if (u.pathname === "/connect/finish") { const to = u.searchParams.get("to") ?? "", back = [hubOrigin, ...alsoAllowed].some((o) => to.startsWith(`${o}/`)) ? to : `${hubOrigin}/`; res.writeHead(302, { location: back }); res.end(); return; }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((r) => server.listen(0, host, () => r()));
  return { origin: `http://${host}:${(server.address() as AddressInfo).port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}
/** Opens the stand-in provider's page and "logs in" there; the provider then redirects the browser to `returnTo` (an address on the hub). Returns the cookies the browser sent with each hub page load. */
async function returnFromProvider(page: Page, provider: { origin: string }, returnTo: string): Promise<Array<{ path: string; session: boolean; origin?: string }>> {
  const loads: Array<{ path: string; session: boolean; origin?: string }> = [], hub = new URL(returnTo).origin, port = new URL(returnTo).port;
  const seen = async (r: import("@playwright/test").Request): Promise<void> => { if (r.isNavigationRequest() && new URL(r.url()).port === port) loads.push({ path: new URL(r.url()).pathname, ...(new URL(r.url()).origin === hub ? {} : { origin: new URL(r.url()).origin }), session: /(^|;\s*)twins_session=/.test((await r.allHeaders())["cookie"] ?? "") }); };
  page.on("request", seen);
  await page.goto(`${provider.origin}/connect/login?to=${encodeURIComponent(returnTo)}`); await page.locator("#go").click();
  await page.waitForLoadState("networkidle"); page.off("request", seen);
  return loads;
}

test.describe("the provider's return is a navigation another site started (the Kite sign-in that came back to nothing)", () => {
  test("returned to the landing address: the first load carries no session cookie, the browser is handed on to the hub with it, and the sign-in completes; the code never stays in the address", async ({ page, baseURL }) => {
    const hub = new URL(baseURL ?? page.url()).origin, provider = await fakeProvider(hub);
    try {
      await signIn(page, who("signin4")); await create(page, "E2E Kite"); await storeSecret(page);
      await expect(page.getByTestId("redirect-required")).toBeVisible(); await expect(page.getByTestId("redirect-required")).toContainText(`${hub}/provider-return`); // stated beside the sign-in button, not behind a fold
      const { state } = await startSignIn(page);
      const loads = await returnFromProvider(page, provider, `${hub}/provider-return?action=login&type=login&status=success&request_token=${GOOD}&state=${encodeURIComponent(state)}`);
      await expect(page.getByTestId("login-callback")).toHaveText("Signed in. Today's token is stored encrypted. Run a connection test to prove it.");
      await expect(page).toHaveURL(/\/integrations$/); expect(page.url()).not.toContain(GOOD);
      expect(loads[0]).toEqual({ path: "/provider-return", session: false }); // the cross-site condition really occurred: no session cookie on the provider's redirect
      expect(loads.find((l) => l.path === "/integrations")).toEqual({ path: "/integrations", session: true }); // TWINS' own move to the hub carries it
      await expect(page.getByTestId("credential-expiry")).toContainText("VALID UNTIL");
    } finally { await provider.close(); }
  });
  test("why the landing address exists: returned straight to the hub, the same redirect looks signed out, lands on the sign-in page and the one-time code is dropped, not kept in any address", async ({ page, baseURL }) => {
    const hub = new URL(baseURL ?? page.url()).origin, provider = await fakeProvider(hub);
    try {
      await signIn(page, who("signin5")); await create(page, "E2E Kite"); await storeSecret(page);
      const { state } = await startSignIn(page);
      const loads = await returnFromProvider(page, provider, `${hub}/integrations?action=login&type=login&status=success&request_token=${GOOD}&state=${encodeURIComponent(state)}`);
      expect(loads[0]).toEqual({ path: "/integrations", session: false });
      await expect(page).toHaveURL(/\/login\/?$/); expect(page.url()).not.toContain(GOOD);
      await page.goto("/integrations"); await expect(page.getByTestId("login-callback")).toHaveCount(0); // still signed in (the cookie was only withheld, not lost), and no sign-in was completed
    } finally { await provider.close(); }
  });
  test("returned to the landing address on the machine's OTHER host name (127.0.0.1 for localhost, or the reverse): it moves once to the configured public origin, then on to the hub, and the sign-in completes", async ({ page, baseURL, browserName }) => {
    test.skip(browserName === "webkit", "the WebKit test driver itself stops on this cross-origin move (an assertion inside Playwright, before the page does anything); the case is covered in Chromium and by unit tests, and is unverified in WebKit");
    const hub = new URL(baseURL ?? page.url()).origin, other = hub.includes("127.0.0.1") ? hub.replace("127.0.0.1", "localhost") : hub.replace("localhost", "127.0.0.1"), provider = await fakeProvider(hub, [other]);
    try {
      await signIn(page, who("signin7")); await create(page, "E2E Kite"); await storeSecret(page);
      const { state } = await startSignIn(page);
      const loads = await returnFromProvider(page, provider, `${other}/provider-return?status=success&request_token=${GOOD}&state=${encodeURIComponent(state)}`);
      await expect(page.getByTestId("login-callback")).toHaveText("Signed in. Today's token is stored encrypted. Run a connection test to prove it.");
      expect(new URL(page.url()).origin).toBe(hub); await expect(page).toHaveURL(/\/integrations$/);
      expect(loads.map((l) => `${l.origin ? "public-origin:" : "arrived-at:"}${l.path}`)).toEqual(expect.arrayContaining(["arrived-at:/provider-return", "public-origin:/provider-return", "public-origin:/integrations"]));
    } finally { await provider.close(); }
  });
  test("a return with a state TWINS did not issue is refused by the server exactly as before, and a return with no code just opens the hub", async ({ page, baseURL }) => {
    const hub = new URL(baseURL ?? page.url()).origin, provider = await fakeProvider(hub);
    try {
      await signIn(page, who("signin6")); await create(page, "E2E Kite"); await storeSecret(page);
      const { state } = await startSignIn(page), forged = `${state.slice(0, state.indexOf("."))}.forgedforgedforgedforgedforged00`;
      await returnFromProvider(page, provider, `${hub}/provider-return?status=success&request_token=${GOOD}&state=${encodeURIComponent(forged)}`);
      await expect(page.getByTestId("login-callback")).toContainText(/expired or was already used|not completed|start/i); await expect(page.getByTestId("credential-expiry")).not.toContainText("VALID UNTIL");
      await returnFromProvider(page, provider, `${hub}/provider-return?status=cancelled`);
      await expect(page).toHaveURL(/\/integrations$/); await expect(page.getByTestId("login-callback")).toHaveCount(0);
    } finally { await provider.close(); }
  });
});

test.describe("Integration Hub: connect Kite with no terminal (R4.1)", () => {
  test("configure, store the app secret, sign in with the provider, return to the hub, test, enable: every step from the browser, and no secret in the page, a URL, storage or a response", async ({ page }) => {
    const urls: string[] = [], bodies: string[] = []; page.on("request", (r) => urls.push(r.url())); page.on("response", async (r) => { if (r.url().includes("/api/session/integrations/")) bodies.push(await r.text().catch(() => "")); });
    await signIn(page, who("signin1")); await create(page, "E2E Kite");
    await expect(step(page, "intro")).toHaveAttribute("data-state", "done"); await expect(page.getByTestId("setup-steps").getByRole("tab")).toHaveText([/Start/, /Connect/, /Settings/, /Test/, /Verify/, /Turn on/]); await expect(step(page, "connect")).toHaveAttribute("aria-current", "step"); await expect(page.getByTestId("connection-status")).toContainText("Connecting"); await expect(page.getByTestId("status-detail")).toContainText("Setup required");
    await expect(page.getByRole("heading", { name: "Enter your Zerodha Kite Connect app secret" })).toBeVisible(); await expect(page.getByRole("button", { name: /^Sign in (again )?with Zerodha Kite Connect$/ })).toHaveCount(0); await expect(page.getByTestId("provider-signin")).toHaveCount(0); // one thing at a time: the provider sign-in is not offered until the app secret is saved
    await reveal(page, "signin-help"); await expect(page.getByTestId("redirect-address")).toBeVisible(); await expect(page.getByTestId("redirect-address")).toHaveText(`${new URL(page.url()).origin}/provider-return`);

    await storeSecret(page);
    await expect(page.getByLabel("API secret")).toHaveValue(""); await expect(page.getByTestId("credential-facts")).toContainText("API secret · ends …WXYZ");
    await expect(step(page, "connect")).toHaveAttribute("aria-current", "step"); await goStep(page, "Test"); await expect(page.getByRole("button", { name: "Test connection" })).toBeDisabled(); await goStep(page, "Connect"); // nothing to test until the provider issues a token
    await expect(page.getByTestId("credential-expiry")).toHaveText("no expiry is documented or reported for this credential"); await expect(page.getByTestId("last-verified")).toHaveText("never proven by a test");

    const { href, state } = await startSignIn(page);
    const u = new URL(href); expect(`${u.origin}${u.pathname}`).toBe("https://kite.zerodha.com/connect/login"); // the provider's own page; the test does not open it
    expect(Object.fromEntries(u.searchParams)).toEqual({ v: "3", api_key: API_KEY, redirect_params: `state=${state}` }); expect(href).not.toContain(APP_SECRET);

    // the provider's redirect back to the hub (reproduced): one-time token + state in the address
    await page.goto(`/integrations?action=login&type=login&status=success&request_token=${GOOD}&state=${encodeURIComponent(state)}`);
    await expect(page.getByTestId("login-callback")).toHaveText("Signed in. Today's token is stored encrypted. Run a connection test to prove it.");
    await expect(page).toHaveURL(/\/integrations$/); // the one-time token and the state were removed from the address at once
    await expect(detail(page)).toBeVisible(); await expect(page.getByRole("heading", { name: /E2E Kite · Zerodha Kite Connect/ })).toBeVisible(); // the connection the state names is opened
    await expect(page.getByTestId("credential-expiry")).toContainText("VALID UNTIL"); await expect(page.getByTestId("credential-expiry")).toContainText("06:00 IST"); await expect(page.getByTestId("credential-expiry")).toContainText("the earliest it can stop working");
    await expect(step(page, "connect")).toHaveAttribute("data-state", "done"); await expect(step(page, "configure")).toHaveAttribute("aria-current", "step"); // signed in; the plan (which data this account can deliver) is still to be chosen
    await choosePlan(page); await expect(step(page, "test")).toHaveAttribute("aria-current", "step");
    await expect(page.getByTestId("status-detail")).toContainText(/Authentication Pending/i); await expect(page.getByTestId("connection-status")).toContainText("Connecting"); // a sign-in alone is not treated as proof

    await hubTest(page); await expect(page.getByTestId("integration-done")).toHaveText("Connection test passed.");
    await expect(page.getByTestId("last-verified")).toContainText("IST"); await expect(page.getByTestId("last-data")).toContainText("IST"); await expect(step(page, "verify")).toHaveAttribute("data-state", "done"); await expect(step(page, "activate")).toHaveAttribute("aria-current", "step");
    await expect(page.getByTestId("connection-status")).toContainText("Verified"); // the test itself received a fresh quote on the Connect plan: the server recorded data with this credential
    await goStep(page, "Verify"); await expect(page.getByTestId("verify-state")).toContainText("VERIFIED"); await page.getByTestId("wizard-verify").getByRole("button", { name: "Run data check" }).click(); await expect(page.getByTestId("verify-result")).toContainText("Verified: a fresh quote with an exchange timestamp arrived from your account.");
    await goStep(page, "Turn on"); await expect(page.getByTestId("wizard-uses")).toContainText("your own broker connection does not feed them"); await hubEnable(page); await expect(page.getByTestId("status-detail")).toContainText(/Receiving Data/i); await expect(page.getByTestId("connection-status")).toContainText("Active"); // 21 Nov 2026: verified AND turned on is Active (verified alone is not active)
    await expect(page.getByTestId("setup-complete")).toBeVisible(); await expect(page.getByTestId("setup-steps")).toHaveCount(0); await goStep(page, "Test"); await expect(page.getByTestId("setup-steps").locator('[data-state="done"]')).toHaveCount(6); // set up and on: every step that applies is done

    // WS-11 / D15: option data is its OWN button on the connection, closed by default, beside (not inside) the market feed; pressing it sends one request to its own route and reports what was written and what was left out
    await reveal(page, "provider-tools"); await expect(page.getByTestId("option-data")).not.toHaveAttribute("open", ""); await expect(page.getByTestId("owner-feed")).not.toHaveAttribute("open", "");
    const before = urls.length, opt = await reveal(page, "option-data"); await expect(opt.getByRole("button", { name: "Refresh my market feed" })).toHaveCount(0);
    await opt.getByRole("button", { name: "Refresh option data" }).click();
    const res = page.getByTestId("option-data-result"); await expect(res).toContainText("Option data updated."); await expect(res).toContainText("3 requests to the provider");
    await expect(res).toContainText("Option quotes: updated, 122 of 124 contracts; left out: 2 the quote was too old."); await expect(res).toContainText("Option chain: not written (2 a strike in the chain had a quote that was too old). The previous file was left as it was.");
    await expect(res).toContainText("BANKNIFTY: no options were requested, because the index had no usable quote: its quote was too old (the market may be closed).");
    const sent = urls.slice(before).filter((x) => x.includes("/api/session/integrations/") && x.includes("refresh")); expect(sent.map((x) => new URL(x).pathname)).toEqual(["/api/session/integrations/option-data/refresh"]); // one request, to the option route only: the market-feed route was not called
    expect((await new AxeBuilder({ page }).include('[data-testid="option-data"]').analyze()).violations).toEqual([]);

    const page_ = await page.content(), stored = await page.evaluate(() => JSON.stringify({ l: { ...localStorage }, s: { ...sessionStorage } }));
    for (const hay of [page_, stored, urls.join("\n"), bodies.join("\n")]) expect(hay).not.toContain(APP_SECRET);
    expect(page_).not.toContain(GOOD); expect(stored).not.toContain(GOOD);
    const withToken = urls.filter((x) => x.includes(GOOD)); expect(withToken.length).toBeGreaterThanOrEqual(1);
    for (const x of withToken) { expect(new URL(x).pathname, x).toBe("/integrations"); expect(x).not.toContain("/api/"); } // only the provider's own redirect to the hub page carried the one-time token in an address; it went to the server in a POST body
    expect(bodies.join("\n")).not.toMatch(/"access_token"\s*:\s*"[^"]{5,}"/); // no token value in any response (hints are at most four characters)
  });

  test("the paste route, a provider refusal and single use: a refused code stores nothing, a used sign-in cannot be replayed, a fresh one works from a pasted redirect address", async ({ page }) => {
    await signIn(page, who("signin2")); await create(page, "E2E Kite paste"); await storeSecret(page);
    const first = await startSignIn(page), field = page.getByLabel(/paste the redirect address, or the request token/); await expect(field).toBeHidden(); await reveal(page, "signin-paste"); // the paste route is there when the provider did not bring the person back
    await expect(field).toHaveAttribute("type", "password");
    await field.fill(BAD); await page.getByRole("button", { name: "Complete sign-in" }).click();
    await expect(page.getByTestId("integration-done")).toContainText("The provider refused the sign-in code."); await expect(page.getByTestId("credential-facts")).not.toContainText("Access token");
    await field.fill(`https://twins.example.com/integrations?request_token=${GOOD}&state=${first.state}`); await page.getByRole("button", { name: "Complete sign-in" }).click(); // the same sign-in again
    await expect(page.getByTestId("provider-signin").getByRole("alert")).toContainText("This sign-in was not started here, or it was already used."); await expect(page.getByTestId("credential-facts")).not.toContainText("Access token");
    const second = await startSignIn(page); expect(second.state).not.toBe(first.state);
    await field.fill(`https://twins.example.com/integrations?action=login&status=success&request_token=${GOOD}&state=${second.state}`); await page.getByRole("button", { name: "Complete sign-in" }).click();
    await expect(page.getByTestId("integration-done")).toHaveText("Signed in. Today's token is stored encrypted. Run a connection test to prove it."); await expect(field).toHaveValue("");
    await expect(page.getByTestId("credential-facts")).toContainText("Access token (daily)"); await choosePlan(page); await goStep(page, "Test"); await expect(page.getByRole("button", { name: "Test connection" })).toBeEnabled();
    // disconnect clears the stored-field list and the expiry; reconnect starts clean
    await (await reveal(page, "more-options")).getByRole("button", { name: "Disconnect" }).click(); await page.getByRole("dialog", { name: "Disconnect this integration?" }).getByRole("button", { name: "Confirm disconnect" }).click();
    await expect(page.getByTestId("integration-done")).toContainText("Disconnected"); await expect(page.getByTestId("credential-expiry")).toHaveText("not applicable"); await expect(page.getByTestId("provider-signin")).toHaveCount(0);
    await goStep(page, "Connect"); await page.getByRole("button", { name: "Reconnect", exact: true }).click(); await expect(page.getByTestId("integration-done")).toContainText("Reconnected"); await expect(page.getByLabel("API secret")).toBeVisible(); await expect(page.getByRole("button", { name: /^Sign in (again )?with Zerodha Kite Connect$/ })).toHaveCount(0); // reconnecting starts clean: the app secret must be saved again before any sign-in
  });

  test("through the BFF: sign-in routes need the CSRF token, accept only their exact bodies, and an administrator has none of them", async ({ page }) => {
    await signIn(page, who("signin3")); const h = { origin: new URL(page.url()).origin, "x-csrf-token": await csrf(page) }, id = "66660003-0000-4000-8000-000000000001", u = (p: string) => `/api/session/integrations/instances/${id}/${p}`;
    const calls = async () => ((await (await page.request.get(`${STUB}/__approvals`)).json()) as { hub: unknown[] }).hub.length, before = await calls(), state = `${id}.c3ludGhldGljLXN0YXRlLTAwMDE`;
    for (const p of ["login/start", "login/complete"]) expect((await page.request.post(u(p), { headers: { origin: h.origin }, data: p.endsWith("start") ? {} : { code: GOOD, state } })).status(), p).toBe(403);
    expect((await page.request.post(u("login/start"), { headers: h, data: { redirect: "https://evil.example" } })).status()).toBe(422);
    for (const data of [{ code: GOOD }, { state }, { code: GOOD, state, userId: id }, { code: "has space", state }, { code: GOOD, state: "bad state!" }, { code: "x".repeat(200), state }, { code: GOOD, state, redirect_uri: "https://evil.example" }]) expect((await page.request.post(u("login/complete"), { headers: h, data })).status(), JSON.stringify(data)).toBe(422);
    for (const p of ["login", "login/token", "login/start/x"]) expect([404, 405]).toContain((await page.request.post(u(p), { headers: h, data: {} })).status());
    expect(await calls()).toBe(before); // none of those reached the backend
    await page.context().clearCookies(); await signIn(page, ADMIN); const ha = { origin: new URL(page.url()).origin, "x-csrf-token": await csrf(page) };
    for (const [p, data] of [["login/start", {}], ["login/complete", { code: GOOD, state }]] as const) expect((await page.request.post(u(p), { headers: ha, data })).status(), `admin ${p}`).toBe(404);
  });
});

for (const width of WIDTHS) for (const theme of ["light", "dark"] as const) {
  test.describe(`Integration Hub R4.1 connection panel at ${width}px ${theme}`, () => {
    test.use({ viewport: { width, height: width < 500 ? 844 : 900 }, reducedMotion: "reduce" });
    test("no horizontal page scroll and no accessibility violations (setup steps, credential facts, sign-in started, signed in)", async ({ page }) => {
      await setTheme(page, theme); await signIn(page, who("signin3")); await create(page, `Kite ${width} ${theme}`);
      for (const stage of ["created", "secret", "started", "signedIn"] as const) {
        if (stage === "secret") await storeSecret(page);
        if (stage === "started") await startSignIn(page);
        if (stage === "signedIn") { const s = new URLSearchParams(new URL((await page.getByTestId("signin-link").getAttribute("href")) ?? "").searchParams.get("redirect_params") ?? "").get("state") ?? ""; await page.goto(`/integrations?request_token=${GOOD}&state=${encodeURIComponent(s)}`); await expect(page.getByTestId("login-callback")).toContainText("Signed in."); await expect(detail(page)).toBeVisible(); }
        await page.waitForLoadState("networkidle");
        const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
        expect(o.sw, `${stage}: page scroll width ${o.sw} > viewport ${o.iw}`).toBeLessThanOrEqual(o.iw);
        const r = await new AxeBuilder({ page }).include('section[aria-labelledby="ih-d"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect(r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`), stage).toEqual([]);
      }
    });
  });
}
