// DEMO real-browser step (development only): drives the demo frontend (:3100) with real Chromium against the real API and PostgreSQL. Usage: node tests/dev/demo-journey.mjs <step> <decisionId>
import { createRequire } from "node:module";
const require = createRequire(new URL("../../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");
const [step, id] = process.argv.slice(2), OUT = step === "hub" ? "docs/frontend/stage10-2" : step === "providers" ? "docs/frontend/stage10" : step === "manage" ? "docs/frontend/stage09-9" : "docs/frontend/stage09-8", BASE = "http://127.0.0.1:3100";
const browser = await chromium.launch(), ctx = await browser.newContext({ viewport: process.env.DEMO_MOBILE ? { width: 390, height: 844 } : { width: 1440, height: 900 } }), page = await ctx.newPage();
const shot = (n) => page.screenshot({ path: `${OUT}/${process.env.DEMO_MOBILE ? "m" : ""}${n}.png`, fullPage: true });
await page.goto(`${BASE}/login`); await page.getByLabel("Email").fill("asha@twins.local"); await page.getByLabel("Password").fill("Demo-only-passw0rd-not-secret"); await page.getByRole("button", { name: "Sign in" }).click(); await page.waitForURL((u) => !u.pathname.startsWith("/login"));
if (step === "request") {
  await page.goto(`${BASE}/decisions/${id}`); await page.getByTestId("execution-preview").waitFor(); await shot("1-approved-with-preview");
  await page.getByRole("button", { name: "Request paper order" }).click(); await page.getByRole("dialog").waitFor(); await shot("2-confirm-request");
  await page.getByRole("button", { name: "Confirm paper order" }).click();
  await Promise.race([page.getByTestId("execution-done").waitFor(), page.getByRole("alert").first().waitFor()]);
  console.log("RESULT:", (await page.getByTestId("execution-done").textContent().catch(() => null)) ?? (await page.getByRole("alert").first().textContent()));
  await page.waitForTimeout(800); await shot("3-after-request");
  await page.getByRole("button", { name: "Load linked paper activity" }).click(); await page.waitForTimeout(1500); await shot("4-linked-activity");
}
if (step === "hub") {
  const KEY = "valid-key-REALSTACKSECRET-0123456789"; const urls = []; page.on("request", (r) => urls.push(r.url()));
  await page.goto(`${BASE}/integrations`); await page.getByRole("table", { name: "Integration catalogue" }).waitFor(); await shot("real-1-hub");
  await page.getByRole("button", { name: "Connect Test provider (simulated)" }).click(); const d = page.getByRole("dialog"); await d.getByLabel(/Connection name/).fill(`Real stack ${Date.now() % 100000}`); await d.getByLabel(/Connection label/).fill("real stack"); await d.getByRole("button", { name: "Create connection" }).click(); await page.getByTestId("integration-detail").waitFor();
  const det = page.getByTestId("integration-detail"); console.log("CREATED:", (await det.locator("dl").first().textContent())?.replace(/\s+/g, " ").slice(0, 160));
  await page.getByLabel(/API key/).fill("wrong-key-0123456789"); await page.getByRole("button", { name: "Store credential" }).click(); await page.getByTestId("integration-done").waitFor();
  await page.getByRole("button", { name: "Test connection" }).click(); await page.getByTestId("integration-done").filter({ hasText: "failed" }).waitFor(); console.log("BAD KEY TEST:", await page.getByTestId("integration-done").textContent()); await shot("real-2-test-failed");
  await page.getByLabel(/API key/).fill(KEY); await page.getByRole("button", { name: "Store new version" }).click(); await page.getByTestId("integration-done").filter({ hasText: "stored" }).waitFor();
  await page.getByRole("button", { name: "Test connection" }).click(); await page.getByTestId("integration-done").filter({ hasText: "passed" }).waitFor(); console.log("GOOD KEY TEST:", await page.getByTestId("integration-done").textContent());
  await page.getByRole("button", { name: "Enable" }).click(); await det.locator(".badge", { hasText: "SIMULATED" }).waitFor(); await page.waitForTimeout(500); await shot("real-3-enabled"); console.log("ENABLED:", (await det.locator("dl").first().textContent())?.replace(/\s+/g, " ").slice(0, 220));
  const body = await page.locator("body").innerHTML(); console.log("SECRET IN PAGE:", body.includes("REALSTACKSECRET"), "IN URLS:", urls.join(" ").includes("REALSTACKSECRET"));
  console.log("STORAGE:", await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }).includes("REALSTACKSECRET")));
}
if (step === "providers") {
  await page.goto(`${BASE}/providers`); await page.getByRole("table", { name: "Data providers" }).waitFor(); await page.waitForTimeout(500); await shot("r1-providers");
  const rows = await page.getByRole("table", { name: "Data providers" }).locator("tbody tr").allTextContents(); for (const r of rows) console.log("ROW:", r.replace(/\s+/g, " ").slice(0, 200));
  console.log("COUNTS:", await page.getByTestId("provider-counts").textContent());
  await page.getByRole("button", { name: /Show details for Zerodha Kite Connect: quotes/ }).click(); await page.getByTestId("provider-detail").waitFor(); await shot("r2-kite-detail");
  console.log("KITE DETAIL:", (await page.getByTestId("provider-detail").textContent())?.replace(/\s+/g, " ").slice(0, 700));
}
if (step === "manage") {
  // Stage 09.9, real stack: approve and request in the UI, then manage the position: tighten stop, partial exit, invalid quantity, full exit.
  await page.goto(`${BASE}/decisions/${id}`); await page.getByRole("heading", { name: "Your decision" }).waitFor();
  const approveBtn = page.getByRole("button", { name: "Approve for paper" }); if (await approveBtn.count()) { await approveBtn.click(); await page.getByRole("dialog").getByRole("button", { name: "Confirm approval" }).click(); await page.getByTestId("action-done").waitFor(); }
  await page.getByTestId("execution-preview").waitFor(); const req = page.getByRole("button", { name: "Request paper order" }); if ((await page.getByTestId("execution-preview").textContent()).includes("no order requested yet")) { await req.click(); await page.getByRole("dialog").getByRole("button", { name: "Confirm paper order" }).click(); await page.getByTestId("execution-done").waitFor(); }
  console.log("ORDER:", await page.getByTestId("execution-done").textContent().catch(() => "(already requested)"));
  await page.goto(`${BASE}/paper`); const mg = page.getByRole("button", { name: `Manage ${process.argv[4]} position` }); await mg.waitFor(); await mg.click(); await page.getByTestId("manage-panel").waitFor(); await shot("1-manage-open");
  await page.getByRole("button", { name: "Tighten stop" }).click(); const sd = page.getByRole("dialog"); await sd.getByLabel("New stop-loss").fill("90"); await sd.getByRole("button", { name: "Confirm new stop" }).click(); await sd.getByRole("alert").waitFor(); console.log("LOOSER:", await sd.getByRole("alert").textContent()); await shot("2-stop-refused");
  await sd.getByLabel("New stop-loss").fill("99"); await sd.getByRole("button", { name: "Confirm new stop" }).click(); await page.getByTestId("manage-done").waitFor(); console.log("STOP:", await page.getByTestId("manage-done").textContent()); await shot("3-stop-moved");
  await page.getByRole("button", { name: "Exit part" }).click(); const pd = page.getByRole("dialog"); await pd.getByLabel("Quantity to exit").fill("30"); await pd.getByRole("button", { name: "Confirm exit" }).click(); await pd.getByRole("alert").waitFor(); console.log("BAD QTY:", await pd.getByRole("alert").textContent()); await shot("4-invalid-quantity");
  await pd.getByLabel("Quantity to exit").fill("1250"); await pd.getByRole("button", { name: "Confirm exit" }).click(); await page.getByTestId("manage-done").filter({ hasText: "Exit filled" }).waitFor(); console.log("PARTIAL:", await page.getByTestId("manage-done").textContent()); await page.waitForTimeout(600); await shot("5-partial-exit");
  await page.getByRole("button", { name: "Exit all" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Confirm exit" }).click(); await page.getByTestId("manage-done").filter({ hasText: "closed" }).waitFor(); console.log("FULL:", await page.getByTestId("manage-done").textContent()); await page.waitForTimeout(600); await shot("6-closed");
}
if (step === "pages") {
  for (const [p, n] of [["/paper", "5-paper-trading"], ["/portfolio", "6-portfolio"], ["/performance", "7-outcomes"], ["/capital-risk", "8-capital-risk"]]) { await page.goto(`${BASE}${p}`); await page.waitForTimeout(2500); await shot(n); }
}
await browser.close();
