# R2 legacy pipeline remediation

## The question

The audit (E-12, E-14, ARCH-01, SEC-03, SEC-09) named 13 legacy tables that have neither a `user_id` column nor row-level security. It also named `account_portfolio_facts`. R2-B traces each one and assigns it one class:
- **A** — platform-global;
- **B** — the private book of the platform operator;
- **C** — the data of one TWINS user;
- **D** — unresolved.

The rule was: never guess an owner, and never assign historical rows to an arbitrary user.

## Result

| Table | Class | Who writes it | Who reads it | How it is reached from outside |
|---|---|---|---|---|
| `telegram_messages` | **A** | Telegram intake (`packages/ingestion/src/telegram.ts`), worker | Signal and claim extraction; channel statistics in the shared stores (`telegramCandidateStore`, `strategyReadStore`, `outcomeStore`); service-key `liveApi`; the bot (no raw text, by column grant) | Session SHARED routes read only aggregates and ids. The raw text is never relayed. |
| `signals` | **A** | `packages/signals/src/ingestSignal.ts`; status updates by the intelligence and decision-intelligence engines | Worker, risk, agents, entity context; service-key `/signals/:id/validation` | Service key only |
| `options_claims` | **A** | `packages/signals/src/options/persist.ts` (append-only, hash-chained) | Risk, agents, the shared candidate and outcome stores (counts by channel), service-key `/options-claims/:messageId`, the bot (column subset) | Session SHARED routes see aggregates only |
| `stop_loss_validations` | **A** | `packages/signals/src/stopLossEvidence.ts` (append-only) | Risk stages, agents | Not reachable from a session |
| `signal_validations` | **A** | `packages/decision-intelligence/src/persist.ts` (append-only) | Worker, risk pending, service-key `/signals/:id/validation` | Service key only |
| `analyses` | **A** (dormant) | none | none | — |
| `decisions` (the legacy `decision_outcome` table, not `user_decisions`) | **A** (dormant) | none | none | — |
| `jobs` | **A** (system bookkeeping) | `packages/ingestion/src/jobs.ts` | none outside it | — |
| `risk_decisions` | **B** | `packages/risk/src/riskDecisions.ts` (worker), then the sizing, portfolio and intelligence stages | Risk stages, agents, service-key `/risk/decisions/:id/intelligence` | Service key only |
| `risk_approvals` | **B** | Only through `twins_record_risk_approval`: the service-key risk route or the approval bot | Service-key `notificationsApi`, `liveApi`, `riskApi`; the legacy paper service | Service key and bot only |
| `paper_trades`, `paper_outcomes` | **B** | `packages/paper/src/service.ts` (the legacy paper loop, floating-point arithmetic: TE-14) | Service-key `paperApi`, `liveApi`, `notificationsApi` | Service key only |
| `claim_reviews` | **B** | The approval bot only (`approval-bot-role.sql`) | The bot | Bot only |
| `account_portfolio_facts` | **C (USER_OWNED)** — a view, not a table | — | `getAccountPortfolioFacts` (session `/portfolio`) | Session, owner only |

There are 13 more tables around the B book, with the same writers and the same reachability:
- `paper_trade_events`, `risk_approval_cards`, `claim_review_cards`, `approval_bot_events`, `approval_bot_state`;
- the legacy agent engine running on legacy risk decisions: `agent_orchestrator_runs`, `agent_orchestrator_syntheses`, `agent_runs`, `agent_findings`, `agent_evidence_references`;
- `shadow_observations`, `loss_events`, `circuit_breaker_events`.

None of these is class C. No table among the 13 is class D. The class D tables are `counterfactual_reviews`, `backtests` and `backtest_results`, which lie outside the audit's list; see below.

## Evidence for each class

### Class A: platform-global

- Every row derives from the platform's Telegram intake. Channels are approved platform-wide (`intakePolicy.isChatApproved` in `apps/api/src/index.ts`; `telegram_sources` is reference data). No user input enters these rows.
- The new multi-user pipeline already treats this data as shared. Session routes registered as "shared data" read it as aggregates: Telegram candidates and channel statistics in `telegramCandidateStore.ts` and `strategyReadStore.ts`.
- No column links a row to a TWINS user (catalogue, `R2_TABLE_OWNERSHIP_MATRIX.md`).

### Class B: the operator's private book

- **Sized against one platform capital.** `packages/risk/src/sizing/record.ts:67` reads `config.availableCapital`, which comes from `TWINS_SIZING_AVAILABLE_CAPITAL` (`packages/risk/src/sizing/config.ts:51`, staging compose line 344). It is one number for the platform, not any user's capital profile.
- **Approved by one operator.** Approvals come through the bot (`claim_reviews.approver_telegram_user_id`) or the service-key risk route (`risk_approvals.actor`).
- **The legacy paper loop trades that one book** (`packages/paper/src/service.ts`).
- **No TWINS user is linked.** No column holds a user id; `risk_decisions.created_by` is a process label (`text`).
- **The bridges from private rows into this book are vestigial:**
  - `user_decisions.risk_decision_id`: the only writer, `twins_create_user_decision`, never sets it, and the runtime role cannot write `user_decisions` directly.
  - `trade_outcomes.paper_trade_id`: `executionStore` writes only `paper_position_id`.
  - `orders.risk_decision_id`: no execution service exists (0029).
  - All three are NULL on every row (tested; see below).

### Why not class C

Assigning these rows to a TWINS user would invent ownership. No user ever owned the operator's capital, approvals or paper book. The rule forbids it, and no data supports it.

### `account_portfolio_facts` (SEC-09)

It is a view with `security_invoker = true` over `accounts`, `paper_positions` and `user_capital_profiles`. All three are FORCE RLS with the owner policy, so the view inherits their policies. In `r2TenancySweep.test.ts` test 8, trader A sees only A's accounts and never B's account id, and the view's `reloptions` contain `security_invoker=true`. **SEC-09 is closed: no change was needed.**

## The boundary: what is now enforced and tested

| Boundary | Enforcement | Test |
|---|---|---|
| The B book is reachable only through service-key modules. | The routes are registered with `checkBearerToken`. They are absent from the browser catalogue (`EXCLUDED_PLATFORM_*`), and the BFF allow-list cannot match them. | Existing `frontend/src/bff/allowlist.test.ts` and `catalogueParity.test.ts`. **New:** `tests/unit/security/legacyBoundary.test.ts` asserts that exactly `agentsApi`, `liveApi` and `notificationsApi` reference the 18 class-B tables, that each is wired to the bearer check, and that none touches `AuthService`. |
| No database store, the layer every session route reads through, touches the B book. | Code structure | **New:** `legacyBoundary.test.ts` |
| The session half of `intelligenceApi` never reads a legacy risk decision. The admin API touches only the platform paper switch. | Code structure | **New:** `legacyBoundary.test.ts` |
| No private row links into the B book. | The bridge columns are NULL; the only decision door has no such parameter; the runtime role holds no INSERT/UPDATE on `user_decisions` or `orders`, and no UPDATE on `trade_outcomes.paper_trade_id`. | **New:** `r2TenancySweep.test.ts` [LEGACY BOUNDARY], over every row written by the whole integration suite |
| The bot reads only the columns it needs; never `raw_text` or `raw_payload`. | Column grants in `approval-bot-role.sql` | Existing approval-bot suites |

## What was not changed, and the decision it needs (D-R2-1)

> **R2 closure:** the owner chose option 2 first (a dedicated role), without retiring anything. Implemented: `R2_DECISION_1_LEGACY_ISOLATION.md`. The text below describes the state before that change.

The API process uses one database role for both its session routes and its service-key routes, so that role can SELECT and INSERT the B tables. If a session route had an SQL-injection defect, the operator book would be readable through it. No such defect is known. Every store uses bound parameters, and R1's hostile corpus found none. This is still a defence-in-depth gap.

Closing it is an architectural decision for the owner. Three options:

1. **Retire the legacy pipeline.** The multi-user pipeline (opportunity → research → `user_decisions` → paper execution) supersedes it. This would stop the worker's legacy stages and the legacy paper loop, archive the B tables, and keep A as platform intelligence. It is also the cleanest resolution of UX-03 (two approval surfaces) and TE-14 (floating-point paper arithmetic).
2. **Split the database role.** Give the platform (service-key) routes their own role holding the B grants, and revoke them from the role that serves sessions. This needs two pools in the API process, selected by route class.
3. **Tenant-scope the B tables.** Add `user_id` and RLS. This requires an owner decision on the historical rows, which this stage was told not to invent. It is not recommended, because the data was never per-user.

R2 deliberately made none of these changes: each changes product behaviour or deployment topology. The boundary above is enforced and tested in the meantime.

## Class D tables found outside the audit's list

| Table | Why its ownership is unresolved | Decision required |
|---|---|---|
| `counterfactual_reviews` (**resolved, D-R2-2 / 0061**) | It has an FK to private `user_decisions` but no `user_id` and no RLS. The runtime role holds SELECT and INSERT. It has **no writer and no reader** in the code (append-only, created in 0033). | **D-R2-2:** before the first writer exists, add `user_id` and the composite FK `(decision_id, user_id)` with FORCE RLS, or drop the decision link. While it is empty and unwritten there is no exposure. |
| `backtests`, `backtest_results` (**ownership resolved, D-R2-3 / 0062; feature unavailable**) | `backtests.created_by` is a uuid FK to `users`, which suggests per-user ownership, but there is no RLS. There is no writer or reader in the code. | **D-R2-3:** decide whether backtests are per-user (then add RLS keyed on the owner) or platform research (then make `created_by` an actor label). No exposure while dormant. |

All three are classified UNRESOLVED_OWNERSHIP in the matrix. No data was changed.
