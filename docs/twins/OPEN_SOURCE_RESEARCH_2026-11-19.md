# Open-source research and adoption (owner directive, Phase 17), 19 November 2026

Only what was actually checked is recorded here. "Checked" means: the repository page and licence were read, and for an adopted package its published metadata and its built bundle were inspected. Nothing was cloned or run outside the frontend's own dependency install; no repository code was copied into TWINS.

## Decisions

| Project | Licence (as read) | What it offers | TWINS already has | Decision | Why |
|---|---|---|---|---|---|
| [tradingview/lightweight-charts](https://github.com/tradingview/lightweight-charts) | Apache-2.0; requires crediting TradingView (NOTICE text and a link) | Fast HTML5 financial charts: candles, histograms, series markers | No chart library at all; backtest results were tables only | **ADOPT** (5.2.1) | Small, focused, permissive licence; one MIT dependency; no install scripts; no network calls or `eval` in the production bundle; 0 production vulnerabilities (`npm audit --omit=dev`). Used for the backtest run chart (candles, volume, entry/exit markers). 5.3.0 was nine days old and was not used. Attribution kept on the chart and in `docs/frontend/THIRD_PARTY_NOTICES.md`. |
| [motiondivision/motion](https://github.com/motiondivision/motion) | MIT | Animation library for React | Design-system CSS transitions with `prefers-reduced-motion` handling (`frontend/src/styles/desk.css`) | **REJECT** for now | The existing CSS motion covers card hover, fold and page transitions without a runtime dependency; adding a second animation system would grow the bundle for little gain. Revisit for animated number transitions if wanted. |
| [TanStack/table](https://github.com/TanStack/table) | MIT | Headless datagrid primitives | `frontend/src/ui/table.tsx` (`DataTable`): captions, internal scroll, phone cards, tested across 6 widths | **REFERENCE** | The existing table is tested and accessible; replacing it would churn every screen. Its virtualisation approach is the reference if very long tables appear. |
| [nautechsystems/nautilus_trader](https://github.com/nautechsystems/nautilus_trader) | LGPL-3.0 (with a CLA) | Rust/Python event-driven engine; same strategy code in backtest and live | Paper engine, order lifecycle, reconciliation tables, a locked live adapter (D24) | **REFERENCE** (architecture only) | LGPL and a different language; its "one code path for backtest and live" principle matches TWINS's paper-first design and is the reference for the deferred live stage. No code used. |
| [kernc/backtesting.py](https://github.com/kernc/backtesting.py) | AGPL-3.0 | Python backtesting | TWINS backtest engine with costs, walk-forward, sensitivity and validation reports (`packages/quant`) | **REJECT** (licence) | AGPL would impose obligations the owner has not approved; TWINS already has the capability. |
| [polakowo/vectorbt](https://github.com/polakowo/vectorbt) | Apache-2.0 with Commons Clause | Vectorised Python backtesting, parameter sweeps, walk-forward | Parameter sensitivity and walk-forward folds in `packages/quant` | **REFERENCE** | Commons Clause restricts commercial use; Python. Its large-grid sweep idea is noted as a future improvement to the sensitivity report. |

| `trading-signals` (npm) | MIT (registry metadata: 8.4.0, modified 11 Nov 2026) | Streaming technical indicators in TypeScript | — | **REFERENCE** | The indicators TWINS needed (SMA, EMA, Bollinger, RSI, MACD, ATR, VWAP) are a few dozen lines each; they were written in-house in `packages/quant/src/chartIndicators.ts` with hand-checked tests and a no-look-ahead test, so no dependency was added for them. Revisit if many more indicators are wanted. |
| `technicalindicators` (npm) | MIT (registry metadata: 3.1.0, last modified Jul 2023) | Classic indicator library | — | **REJECT** | Unmaintained for over two years. |
| OpenRouter OAuth PKCE ([documentation](https://openrouter.ai/docs)) | provider documentation, not code | The officially supported way for a person to issue an API key to an app | API-key connections only | **INTEGRATE** (protocol, no code reused) | Implemented as the hub's first PKCE sign-in (D31). |

## Second pass (final directive, 19 November night): one candidate or more per area

Checked = the package's registry metadata (version, licence, runtime dependencies, size) or the repository page was read for this pass. Nothing was installed.

| Area | Candidate | Licence (as read) | What was found | Decision | Why |
|---|---|---|---|---|---|
| Trading engines | [QuantConnect/Lean](https://github.com/QuantConnect/Lean) | Apache-2.0 | C# and Python, .NET 10; event-driven backtest and live engine, very active | **REFERENCE** | Different stack; TWINS's engine already shares one code path between backtest replay and paper. Its research/optimise/live separation matches TWINS's paper-first stages. |
| Dashboards / analytics charts | `recharts` 3.11.0 | MIT | 11 runtime dependencies (Redux Toolkit, immer, reselect, victory-vendor, ...) | **REJECT** | Lightweight Charts (already adopted, one dependency) draws every time series TWINS has; a second chart stack would add a state library for no new capability. |
| Dashboards / analytics charts | `echarts` 6.1.0 | Apache-2.0 | 2 dependencies, about 60 MB unpacked | **REJECT** | Size; no chart type TWINS needs that Lightweight Charts and the existing tables and meters lack. |
| AI agents | `@langchain/langgraph` 1.7.5 | MIT | depends on `@langchain/core`, a checkpoint store and an SDK | **REJECT** | TWINS's agents are deterministic, contract-checked and replayable (agent registry, evidence references, no AI approval). A graph runtime for LLM agents would add non-deterministic orchestration that the risk rules forbid letting near a decision. |
| Data ingestion (RSS) | `rss-parser` (npm) | MIT | not re-checked this pass | **REJECT** | TWINS's own feed parser refuses DOCTYPE/ENTITY (XXE), bounds sizes, parses times strictly and allow-lists hosts per source; a general parser would weaken those guarantees. |
| WhatsApp | Baileys, whatsapp-web.js | — | unofficial WhatsApp Web clients | **REJECT** | Against WhatsApp's terms; numbers get banned (see `WHATSAPP_INVESTIGATION_2026-11-19.md`). The official Cloud API was integrated instead (protocol only, no code). |
| UI components | Radix UI primitives | MIT | not re-checked this pass | **REFERENCE** | The design system's own primitives already pass the accessibility scan at six widths in both themes; Radix stays the reference for any future menu or dialog. |
| Animations | Motion | MIT | (first pass) | **REJECT** (unchanged) | CSS transitions with reduced-motion support cover the product. |
| Indicators | `trading-signals` | MIT | (first pass) | **REFERENCE** (unchanged) | In-house indicators with textbook tests. |

Adopted in total: one package (`lightweight-charts` 5.2.1, Apache-2.0, attribution kept). Integrated as protocols without code: OpenRouter OAuth PKCE, WhatsApp Cloud API (Graph API connection test and signed webhooks), NSE and BSE official RSS feeds.

## Gaps found and what was done

- **Charting (directive Part 9):** missing; now a candlestick chart of each completed backtest run with its trades (`GET /quant/runs/:id/chart`, `frontend/src/components/quant/RunChart.tsx`). Indicators (server-side), support/resistance levels, timeframes and drawing tools (trend lines and levels, session-only) are now built; live/streaming charts are **not** built. Lightweight Charts has no built-in drawing tools, so lines are its own line series and price lines placed from the reader's clicks.
- **Larger parameter sweeps and Monte Carlo:** not built (reference: vectorbt). The existing sensitivity report and walk-forward folds remain.
- **Animated numbers and page transitions:** not built beyond the existing CSS transitions (decision above).

## Security checks for the one adopted package

Installed with `npm install --save-exact --ignore-scripts lightweight-charts@5.2.1`; the lock file was rebuilt from the committed one plus exactly two entries (`lightweight-charts`, `fancy-canvas`) after the local npm had dropped unrelated platform fields. Bundle scanned for `fetch`, `XMLHttpRequest` and `eval`: none. Browser test: `e2e/r5QuantLab.spec.ts` asserts the chart renders, names its data provenance (FIXTURE in the stub) and keeps the attribution link; the accessibility scan runs on it at six widths in both themes.
