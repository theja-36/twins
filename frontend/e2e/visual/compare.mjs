// Side-by-side contact sheet of two capture runs (playwright.visual.config.ts): node e2e/visual/compare.mjs <before dir> <after dir> <out.html>
// Lists every page captured in either run, flags a page missing from one side, and records each picture's size, so a reviewer sees the whole product before and after in one page.
import { readdirSync, statSync, writeFileSync } from "node:fs";
import { relative, dirname, join } from "node:path";
const [, , before, after, out] = process.argv;
if (!before || !after || !out) { console.error("usage: compare.mjs <before dir> <after dir> <out.html>"); process.exit(2); }
const names = [...new Set([...readdirSync(before), ...readdirSync(after)].filter((f) => f.endsWith(".png")))].sort();
const cell = (dir, f) => { try { statSync(join(dir, f)); return `<img loading="lazy" src="${relative(dirname(out), join(dir, f))}" alt="">`; } catch { return `<p class="miss">not captured</p>`; } };
const rows = names.map((f) => `<section><h2>${f.replace(/\.png$/, "")}</h2><div class="pair"><figure><figcaption>Before</figcaption>${cell(before, f)}</figure><figure><figcaption>After</figcaption>${cell(after, f)}</figure></div></section>`).join("\n");
const missing = names.filter((f) => { try { statSync(join(before, f)); statSync(join(after, f)); return false; } catch { return true; } });
writeFileSync(out, `<!doctype html><meta charset="utf-8"><title>TWINS before and after</title><style>body{font:14px system-ui;margin:24px;color:#0f172a;background:#f8fafc}h1{font-size:22px}h2{font-size:15px;margin:28px 0 8px}.pair{display:grid;grid-template-columns:1fr 1fr;gap:16px}figure{margin:0;background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:10px}figcaption{font-weight:600;margin-bottom:6px;color:#475569}img{width:100%;border-radius:6px;border:1px solid #eef2f6}.miss{color:#b91c1c}</style><h1>TWINS: ${names.length} pictures, ${missing.length} missing on one side</h1>${rows}`);
console.log(`${names.length} pictures compared; missing on one side: ${missing.length ? missing.join(", ") : "none"}; wrote ${out}`);
