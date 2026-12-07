// Artwork library step 2 (docs/frontend/ART_LIBRARY.md). Crops each SVG's viewBox to the bounding box of its drawing plus padding. Usage: node crop.mjs <outdir> <file.svg>...
import { chromium } from "playwright-core";
import { readFileSync, writeFileSync } from "node:fs";
const [outdir, ...files] = process.argv.slice(2);
const b = await chromium.launch({ channel: "chrome" }); const pg = await b.newPage();
for (const f of files) {
  const src = readFileSync(f, "utf8"); await pg.setContent(`<body>${src}</body>`);
  const vb = await pg.evaluate(() => { const s = document.querySelector("svg"); const bb = s.getBBox(); const pad = Math.max(bb.width, bb.height) * 0.04; return [bb.x - pad, bb.y - pad, bb.width + 2 * pad, bb.height + 2 * pad].map((n) => Math.round(n)); });
  const out = src.replace(/viewBox="[^"]*"/, `viewBox="${vb.join(" ")}"`);
  writeFileSync(`${outdir}/${f.split("/").pop()}`, out); console.log(f.split("/").pop(), vb.join(" "));
}
await b.close();
