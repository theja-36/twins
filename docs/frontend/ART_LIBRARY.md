# TWINS artwork library

**v7 addition (25 Nov 2026):** six more pieces from the same pipeline (Higgsfield, GPT Image 2.6, native SVG, quality medium, 1 credit each: 6 credits; balance before 427.75), with the v7 art direction: the same thin line art, now in royal blue #2563EB **and indigo #6366F1** (the v7 brand gradient), pale slate secondary lines and faint #EFF4FF / #EEF2FF fills. Each file was downloaded into its own empty folder, passed through `frontend/scripts/art/sanitize-svg.py` (allow-list) and checked for titles, scripts, links and event handlers (none left). They give the administration screens their first illustrations and the sign-in sheet a calmer horizon.

Original line-art illustrations for design system v5, generated with **Higgsfield AI** through its MCP connector on 22 Nov 2026 (model **GPT Image 2.6**, native **SVG** output, quality medium, about 1 credit each; 29 images, 29 credits).
Every file was downloaded into its own scratch folder, passed through an allow-list sanitiser (drawing elements and presentation attributes only: no scripts, event handlers, links, foreign objects or metadata), cropped to its drawing, and stored in `frontend/public/art/<name>.svg`. They are served from this origin (CSP `img-src 'self'`) and are always decorative (`alt=""`, `aria-hidden`).

**Art direction (shared by every prompt):** minimal editorial line art; thin uniform 1.5px strokes (2px for empty states) in #2563EB and #CBD5E1/#94A3B8; a few very faint #EFF4FF shapes; generous empty space; fine geometric details; transparent background; no text, numbers, gradients, shadows, 3D, faces or cartoon style.

**Use:** `<Artwork name="…" />` from `src/ui/artLibrary.tsx`; page headers take `art="<name>"`; `DataRegion` picks an empty-state picture from what the region shows (`emptyArtFor`). Selective by design: operational admin screens carry no illustration.

| Name | Group | Size | Used on | Higgsfield job |
|---|---|---|---|---|
| `trading-candles` | Trading | 3.1 KB | Personal overview header; sign-in sheet | `668e17da-fb33-458f-8242-be6b46f03b55` |
| `trading-bull-bear` | Trading | 3.3 KB | Market intelligence header | `ab17f141-80ae-41fc-8a97-39ca8409ec48` |
| `market-movement` | Trading | 2.0 KB | available, not placed yet | `70265fb1-65db-453b-b51b-9c6e253276b2` |
| `regime-bullish` | Trading | 1.0 KB | available, not placed yet | `bcbaeec0-6019-4fc7-ba22-515d49b33924` |
| `regime-bearish` | Trading | 2.0 KB | available, not placed yet | `c27a4627-d835-4af9-b2bc-de0503cf5a45` |
| `market-volatility` | Trading | 1.5 KB | Options data coverage header | `4ffc45be-24cd-4a3d-8762-2f192aa81a40` |
| `market-structure` | Trading | 1.5 KB | Historical data centre header | `c26fe6c7-fdb6-46bc-880a-88f7811e9eb3` |
| `price-action` | Trading | 1.4 KB | Paper trading header | `41ffb977-e436-45a1-b911-bbb34adfcea7` |
| `trading-intelligence` | Trading | 2.6 KB | Signals header | `8b444b54-90b9-4ed4-94e7-d0cbc8d8e8ab` |
| `learning-engine` | Learning | 2.3 KB | Learning & Insights header | `d0a56f64-93b1-49a2-b450-6c18895cd651` |
| `data-to-insight` | Learning | 2.8 KB | Quant lab header | `6ef62aa2-3051-4508-b9bf-f7b2caf92432` |
| `pattern-discovery` | Learning | 7.5 KB | Opportunities header | `83cae336-d3ba-4dd7-9b5e-cb41fb04ed27` |
| `strategy-learning` | Learning | 0.9 KB | Learning and performance (Quant) header | `9ed25da5-5e81-4d60-b012-f36b16ebcdbf` |
| `model-calibration` | Learning | 1.4 KB | Strategy validation header | `1dab4247-6013-4d28-af02-4b926a72aedb` |
| `performance-improvement` | Learning | 1.3 KB | Outcomes & performance header | `78b75602-1503-4d33-a9a1-92b6034a4000` |
| `drift-monitoring` | Learning | 1.4 KB | Strategy degradation alerts header | `bd669ddc-f25f-4712-9105-cebaf2c168af` |
| `research-intelligence` | Research and intelligence | 2.1 KB | Research header | `562160b2-577f-4837-a3e4-fca5a44a982b` |
| `evidence-flow` | Research and intelligence | 1.6 KB | Telegram intelligence header | `8a69e2a4-a836-44e2-826c-110802088649` |
| `news-intelligence` | Research and intelligence | 1.8 KB | News source approvals header | `21f068a8-e788-4711-9a6e-4b51b4fb2c89` |
| `market-analysis` | Research and intelligence | 2.1 KB | available, not placed yet | `96663b16-5b53-45e6-98a2-d72253ba2549` |
| `source-monitoring` | Research and intelligence | 1.7 KB | Telegram channels header | `802bc729-865e-488b-8cd8-f082ec8ce046` |
| `knowledge-graph` | Research and intelligence | 1.7 KB | Historical signal intelligence header | `9ecad8b0-76fb-410d-b72a-dbdf39bea3fc` |
| `empty-signals` | Empty state | 0.8 KB | empty state: signals | `ae849e84-2e08-40a7-a45e-d0167a88ad9a` |
| `empty-positions` | Empty state | 0.9 KB | empty state: positions, holdings, orders, fills | `a7b525f4-b032-495e-9ba8-198b22f96372` |
| `empty-opportunities` | Empty state | 0.9 KB | empty state: opportunities, candidates, scans | `c2de7cb9-f972-4746-a76c-7c23042b4a04` |
| `empty-history` | Empty state | 1.0 KB | empty state: datasets, historical data, terms | `84911349-b009-4639-972d-01b1fbdafc42` |
| `empty-research` | Empty state | 0.8 KB | empty state: research, packages, reports, models, strategies | `b8e44b13-96fc-4d99-88e0-e20d16f7f2a3` |
| `empty-notifications` | Empty state | 0.8 KB | empty state: alerts, events, activity, requests, decisions; notifications dialog | `4168f67d-25d7-4318-b4ab-5be7badc87e0` |
| `empty-integrations` | Empty state | 1.3 KB | empty state: connections, providers, sources, channels, modules | `4854b4f1-71df-47de-bff2-31e6caa7149e` |
| `signin-horizon` | v7 | 2.3 KB | Sign-in, setup and recovery sheet (replaces `trading-candles` there) | `016e7e76-a79b-4b71-a9c0-5cfafd439a69` |
| `trader-management` | v7 | 1.9 KB | Trader Management header | `60fa3289-fa98-4340-9b6a-2d0429a97f09` |
| `system-health` | v7 | 1.7 KB | Platform overview header | `6a062f93-6d47-48e1-8865-6bde6b9a145e` |
| `audit-ledger` | v7 | 3.5 KB | Audit Trail header | `d837fdcf-6037-4a1b-81c6-eee621f5472d` |
| `integration-hub` | v7 | 2.1 KB | Integration Hub and Data Sources headers | `a16463d2-0dc4-43f7-9175-91fd3b171923` |
| `portfolio-allocation` | v7 | 1.1 KB | Portfolio header | `77341bc0-b9cd-4318-b8fa-4e16f9b6edcf` |

Total: 29 files, 53 KB. Not placed yet (kept for later screens): `market-movement`, `regime-bullish`, `regime-bearish`, `market-analysis`.

Regenerating an asset: use the same model and output format with the subject sentence of the row's prompt plus the art-direction sentence above, then run `python3 -I frontend/scripts/art/sanitize-svg.py in.svg out.svg` and `node frontend/scripts/art/crop-svg.mjs frontend/public/art out.svg` (from `frontend/`). No animated assets were made: the directive allows motion assets only where justified, and none of the placements needed one.
