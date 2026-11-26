# Third-party notices (frontend)

## Lucide icons (`lucide-react` 1.33.0)

- Package: `lucide-react` 1.33.0 (npm, released 19 Aug 2026), pinned exactly, no dependencies. Source: https://github.com/lucide-icons/lucide
- Licence: ISC (parts derived from Feather, MIT). Icons are bundled at build time; nothing is fetched at run time.
- Added 22 November 2026 (design system v5, phase 2); evaluation in `docs/frontend/LIBRARY_EVALUATION.md`.

## Illustrations (`frontend/public/art`)

- 29 original illustrations generated for TWINS with Higgsfield AI (model GPT Image 2.6, SVG output) on the owner's subscription, 22 November 2026; catalogue, prompts and job ids in `docs/frontend/ART_LIBRARY.md`.

## Geist and Geist Mono (`geist` 1.9.2)

- Package: `geist` 1.9.2 (npm), pinned exactly, no dependencies. Source: https://github.com/vercel/geist-font
- Licence: SIL Open Font License 1.1 (Copyright 2023 Vercel, in collaboration with basement.studio). The fonts are bundled at build time through `next/font/local` and served from this origin; no request leaves the browser for a font.
- Added 21 November 2026 for design system v5 (owner directive: "Use Geist as the primary font").

## TradingView Lightweight Charts™ 5.2.1

- Package: `lightweight-charts` 5.2.1 (npm), pinned exactly; its one dependency `fancy-canvas` 2.1.0 is MIT. Source: https://github.com/tradingview/lightweight-charts
- Licence: Apache License 2.0. The licence requires the attribution notice from the project's NOTICE file and a link to https://www.tradingview.com/ on the page that shows the chart.
- Attribution notice (from the project's NOTICE file):

  TradingView Lightweight Charts™
  Copyright (с) 2025 TradingView, Inc. https://www.tradingview.com/

- Where it is shown: the Quant Lab backtest run chart (`frontend/src/components/quant/RunChart.tsx`) and, since design system v5, the result bars on the trader's Personal overview and on Outcomes & performance (`frontend/src/ui/charts.tsx`). Each prints the attribution notice and a link to https://www.tradingview.com/ directly under the chart. The library's own `attributionLogo` is switched off (22 November 2026): it injects an inline `<style>` element that the Content-Security-Policy refuses (found by `e2e/security.spec.ts` once a chart appeared on Home).
- Checks made before adding it (19 November 2026): licence read from the repository and the package; version chosen over three months old (5.3.0 was nine days old and was not used); no install, preinstall or postinstall script; installed with `--ignore-scripts`; the production bundle contains no `fetch`, `XMLHttpRequest` or `eval`; `npm audit --omit=dev` reported 0 vulnerabilities.
