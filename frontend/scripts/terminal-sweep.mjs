#!/usr/bin/env node
/**
 * Terminal interface route sweep (final rebuild verification). Signs in to the PREVIEW stack (stub backend 4070 + next dev 3170, see scripts/preview-dev.mjs) as the
 * stub ADMIN and the stub TRADER, switches the browser to the terminal interface, and visits every registered route at 1440, 768 and 375 px. Per route it records:
 * the page heading, whether the terminal frame rendered, inline style attributes (the CSP drops them), horizontal overflow, load-error and permission states,
 * page errors and console errors, and (1440 px only) axe WCAG 2.2 AA violations plus a screenshot. Local preview only: it never touches a real backend.
 * Usage: PW_CHANNEL=chrome node scripts/terminal-sweep.mjs <outDir>
 */
import { chromium } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const WEB = "http://127.0.0.1:3170", STUB = "http://127.0.0.1:4070", OUT = process.argv[2] ?? "terminal-sweep";
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const VIEWPORTS = [{ name: "desktop", width: 1440, height: 900 }, { name: "tablet", width: 768, height: 1024 }, { name: "mobile", width: 375, height: 812 }];
const PATHS = [...readFileSync(new URL("../src/nav/registry.ts", import.meta.url), "utf8").matchAll(/^\s*\{ id: \d+, title: "[^"]*", path: "([^"]+)"/gm)].map((m) => m[1]);
mkdirSync(join(OUT, "shots"), { recursive: true });

async function signIn(page, who) {
  const c = await (await fetch(`${STUB}/__creds?email=${encodeURIComponent(who.email)}`)).json();
  if (c.role === "TRADER") {
    await page.goto(`${WEB}/login?as=trader`); await page.getByLabel("Admin ID").fill(c.adminId); await page.getByLabel("Trader ID", { exact: true }).fill(c.traderId); await page.getByLabel("Access Code").fill(c.accessCode);
  } else { await page.goto(`${WEB}/login?as=admin`); await page.getByLabel("Email").fill(who.email); await page.getByLabel("Password").fill(who.password); }
  await page.getByRole("button", { name: "Sign in" }).click(); await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });
}

const results = [];
const browser = await chromium.launch(process.env["PW_CHANNEL"] ? { channel: process.env["PW_CHANNEL"] } : {});
for (const who of [{ role: "ADMIN", email: "admin@example.test", password: "admin-pass-123" }, { role: "TRADER", email: "trader@example.test", password: "trader-pass-123" }]) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addCookies([{ name: "twins_ui", value: "terminal", url: WEB }]);
  const page = await ctx.newPage();
  let consoleErrors = [], pageErrors = [];
  page.on("console", (m) => { if (m.type() === "error" && !/Content Security Policy|Download the React DevTools/.test(m.text())) consoleErrors.push(m.text().slice(0, 200)); });
  page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));
  await signIn(page, who);
  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const p of PATHS) {
      consoleErrors = []; pageErrors = [];
      const r = { role: who.role, viewport: vp.name, path: p };
      try {
        const resp = await page.goto(`${WEB}${p}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
        r.status = resp?.status() ?? null;
        await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
        await page.waitForTimeout(400);
        Object.assign(r, await page.evaluate(() => {
          const t = document.body.innerText;
          return {
            finalPath: location.pathname, terminal: !!document.querySelector(".tw-ds .ds-app"), h1: document.querySelector("main h1")?.textContent?.trim() ?? null,
            inlineStyles: document.querySelectorAll(".tw-ds [style]").length, overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            loadErrors: (t.match(/This could not be loaded/g) ?? []).length, permission: /Not available to your role|not available to your role/.test(t),
            classicEmbedded: document.querySelectorAll(".tw-ds main .panel, .tw-ds main .page-head").length,
          };
        }));
        if (vp.name === "desktop") {
          const axe = await new AxeBuilder({ page }).withTags(TAGS).analyze();
          r.axe = axe.violations.map((v) => `${v.id}(${v.nodes.length})`);
          await page.screenshot({ path: join(OUT, "shots", `${who.role.toLowerCase()}${p.replace(/\//g, "_") || "_root"}.png`) });
        } else if (vp.name === "mobile") {
          await page.screenshot({ path: join(OUT, "shots", `${who.role.toLowerCase()}${p.replace(/\//g, "_") || "_root"}-mobile.png`) });
        }
      } catch (e) { r.failure = String(e).slice(0, 200); }
      r.consoleErrors = consoleErrors; r.pageErrors = pageErrors;
      results.push(r); process.stdout.write(`${who.role} ${vp.name} ${p} ${r.failure ? "FAIL" : "ok"}\n`);
    }
  }
  await ctx.close();
}
await browser.close();
writeFileSync(join(OUT, "results.json"), JSON.stringify(results, null, 2));
