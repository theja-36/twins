# R4 data flow into the trading-intelligence engine (R4-K)

**Conclusion.**
- No real provider data flowed in R4: every provider is CREDENTIAL_BLOCKED.
- The paths below were traced in code, and every new R4 step was tested offline and on real PostgreSQL.
- **R4 does not connect the hub's verification observations to any engine. That is deliberate.**
  - A provider observation arriving successfully is not a reason to promote it into a decision.
  - The research and risk engines keep their existing validation.
  - No strategy, sizing or risk calculation changed.

## 1. Paths traced

| # | Provider → … → consumer | Ownership | Validation and freshness | Provenance | Duplicates | Session alignment |
|---|---|---|---|---|---|---|
| 1 | **Kite feed** (`kite-ticker run`: READY BUT OFF) → `packages/kite` instruments + REST candles + WebSocket ticks → quote book → `twinsExport` strict snapshot generation (all-or-nothing) → `@twins/agents` quote/last-price/OHLC/options providers (read-only files) → research agents → decision cards → **deterministic risk and human approval** | shared market data, owner-operated process | `mapFullQuote` + `quoteProblem`; upstream timestamp required; `maxAgeMs`; a missing instrument is reported, not filled | `rest` / `websocket` source kind; options carry `iv/Greeks: null` | one generation per interval; generation id | feed window 08:55–15:40 IST on trading days minus `TWINS_KITE_HOLIDAYS` |
| 2 | **Yahoo bars** (`adapters/market/yahoo.ts`) → worker `ingestMarketBars` → `market_observations` → `dataquality` assessments (cross-source conflict 0.5 %) → historical outcomes / price quality | shared | `checkMarketBarQuality`; a conflict on the same key is flagged and audited, never overwritten | `source` column | unique (instrument, source, timeframe, observed_at) | provider bar times |
| 3 | **Dhan option chain** (owner-run `scripts/options-import-dhan.ts`) → option-quote and chain files → options-risk mapping → research | owner file | per-leg checks; provider IV and Greeks labelled as Dhan's | `source: DHAN_OPTION_SOURCE` | file generation | `as_of` from the provider |
| 4 | **FRED** (hub FRED panel collection) → `macro_observations` (existing evidence table) → macro agents | user connection; shared evidence table | missing values stay missing; freshness by observation date | official series | (series, date) | observation date, never TWINS's clock |
| 5 | **News RSS / Apify** → news pipeline → news items / evidence → news-impact and channel-news agents | user connection; administrator licence approval | publisher time required; host allow-list | PUBLISHER; AI summaries AI-DERIVED | pipeline dedupe | publisher time |
| 6 | **Telegram** → webhook → intake outbox → evidence ledger → signals | approved chats of the owner | constant-time secret, approved chat, update-id dedupe | UNTRUSTED | `update_id`, revisions | message time |
| 7 | **AI providers** → AI governance (approved model and task, reservation) → AI-derived outputs | user connection | closed output schemas | AI-DERIVED, never verified evidence | idempotency key | — |
| 8 | **R4 hub verification** (Kite / Upstox `observe`) → canonical observation → `market_data_checks` (owner-only, append-only) + connection history + audit | **user** | canonical contract: identity, exact decimals, exchange time, staleness, reconciliation | stated by the adapter; quality derived | append-only rows; each run is its own record | exchange timestamp only |

## 2. What R4 verified on each path

| Check | Result | Evidence |
|---|---|---|
| Correct user and provider ownership | Path 8: a check can use only the caller's own connections (another user's id → NOT_FOUND before any call); rows are owner-only under FORCE RLS; another user sees none | `r4MarketDataChecks.test.ts` (real PostgreSQL, real runtime role) |
| Correct instrument mapping | Canonical id ↔ provider key with the basis of each key; Kite keys verified by the 2026-10-31 dump; Upstox keys marked UNVERIFIED; a response for another instrument is INSTRUMENT_MISMATCH | `instruments.ts`, `r4Adapters.test.ts` |
| Freshness enforcement | Exchange time only; STALE kept for reporting but never VALID; UNVERIFIED when there is no exchange time | contract tests; real-PG check verdicts VALID / STALE |
| Provenance preservation | Stated by the adapter; FIXTURE / SIMULATED never reconciled; LIVE never compared with DELAYED | reconciliation tests |
| Missing-data behaviour | null, never 0; MISSING_FIELD; partial batches reported | contract tests |
| Conflict handling | CONFLICT with both observations kept, no winner | real-PG: 102.6071 bps difference recorded as CONFLICT |
| Duplicate prevention | Candle duplicates dropped (identical) or excluded (conflicting) | series tests |
| Historical evidence | Kite 2026-10-31 run labelled past; never current | readiness tests |
| Market-session alignment | Candles off the 09:15 IST grid flagged; gaps computed only inside trading days | series tests |

## 3. Why the verification does not feed the engines

A CONNECTED provider does not make all its capabilities usable (for example Upstox index keys are unverified, and Dhan has no exchange time). A VALID observation from a verification is one reading at one moment. The engines already consume market data through paths 1–2, with their own validation and the human approval gate. Feeding a second, unvetted source into them would change decision inputs, which needs a separate design and explicit approval.

**Not changed:** strategy, sizing, risk, approval, execution or the paper trading mode.
