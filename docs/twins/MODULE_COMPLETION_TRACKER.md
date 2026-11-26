# TWINS module completion tracker (26 November 2026)

*Owner directive "TWINS — Full Advanced Trading Intelligence Platform Completion Mission" plus the "Complete Premium UI/UX Redesign" addition, both received 26 Nov 2026. This is the **one table per module** the directive asks for (deliverable 2). The owner's overall status table stays [COMPLETION_MATRIX.md](COMPLETION_MATRIX.md). Branch `feat/master-build`. Nothing is committed, pushed or deployed. The persistent database was not touched: every new test ran on a throwaway tmpfs database.*

## How to read it

The statuses are the ones defined in [FULL_PLATFORM_AUDIT.md](FULL_PLATFORM_AUDIT.md) §1:

| Status | Meaning |
|---|---|
| NOT_BUILT | No code exists. |
| PARTIAL | Some of the capability exists; the gap is named. |
| TESTED | Automated tests pass on real PostgreSQL, Redis or a browser, with **synthetic** data. |
| CONFIGURATION_REQUIRED | Built and tested; needs data or settings from the owner. |
| REAL_DATA_VERIFIED | Real records observed on the persistent instance. |
| VERIFIED | A real item went through the whole stage on the instance with a checked result. |
| DISABLED_BY_SAFETY | Off by project rule. |

The directive's own "Definition of Complete" (§17) needs all of these: UI, backend, database, worker behaviour, integration, failure paths, security, every test layer, an end-to-end demonstration, and documentation. Under that definition, **no module is "complete"**. The reason is always the same: TWINS has never yet run a real candidate through to a closed paper trade on the persistent instance. The candidate needs fresh market data, instrument terms and fee schedules, which are owner actions ([REMAINING_EXTERNAL_DEPENDENCIES.md](REMAINING_EXTERNAL_DEPENDENCIES.md)).

**"This mission"** in the tables means work done on 26 Nov 2026.

## 1. Modules

| # | Module (directive section) | Status | What exists (code) | Tests | Live on :3180 | Open gap | This mission |
|---|---|---|---|---|---|---|---|
| 1 | Admin Intelligence Centre (§1) | TESTED, deployed | Telegram channel registry (0083, admin only); news sources with lifecycle (0084); Apify connection, store discovery (GET only) and approval requests; Kite platform policy; source monitoring; Integration Hub; Audit Trail | unit, integration, hub browser specs | Telegram capture: **REAL_DATA_VERIFIED**, 3 channels; Apify: 1 connection, 0 runs | Apify terms reviews (G-26); admin connection-health counts (G-24, needs a migration) | — |
| 2 | Independent opportunity engine (§2) | REAL_DATA_VERIFIED, up to "no setup" | universe, data-quality gates, regime, setup detectors, ranking, reward:risk screen, candidate lifecycle with events, audit ([FINAL_OPPORTUNITY_ENGINE_REPORT.md](FINAL_OPPORTUNITY_ENGINE_REPORT.md)) | unit + integration | 1 real scan (19 Nov): a breakout found and refused (reward:risk 1.39 < 1.5) | fresh market data (G-8); approved strategy (G-7); mean-reversion and options-specific *detectors* beyond the five setups are not built | spec written ([INDEPENDENT_OPPORTUNITY_ENGINE_SPEC.md](INDEPENDENT_OPPORTUNITY_ENGINE_SPEC.md)) |
| 3 | Advanced research engine (§3) | PARTIAL | 13 research agents; chain analytics (PCR, max pain, OI walls, ATM IV, skew, expected move); **IV term structure across expiries (new)**; regime; event blackouts | unit + integration | 18+ real research runs, all stopped for true reasons | calendar, macro and index-constituent sources (G-4); TWINS's own Greeks need a risk-free rate (D9); market breadth and sector analysis need constituents | **term structure** (`packages/shared/src/options/termStructure.ts`, 5 tests) |
| 4 | Signal intelligence and validation (§4) | REAL_DATA_VERIFIED | capture → normalise → parse (v4) → resolve → evidence → duplicate check → research → risk → decision; edit/delete events; reason codes; immutable evidence (0082) | unit, Python capture, integration | 64 real Telegram messages; every claim refused for a true reason (missing expiry year, stop-loss) | contract master needs a Kite instruments dump (owner sign-in) | — |
| 5 | AI agents and decision engine (§5) | PARTIAL | 13 deterministic research agents with versions, evidence references and failure handling; 10 AI agents under a $10 budget; decision engine deterministic; no AI on the approval path ([AGENT_INVENTORY_AND_AUDIT.md](AGENT_INVENTORY_AND_AUDIT.md)) | unit + integration | research agents ran on real claims; **AI: 0 runs (routes off)** | 5 agents have no source (D18); challenger never completes (D19); AI on/off is the owner's | — |
| 6 | Trader distribution (§6) | TESTED (delivery and approval now built) | per-trader policy versions, groups, DISTRIBUTED/WITHHELD log (0071); **delivery, view, acknowledgement, approval, rejection, expiry and cancellation per trader (new, 0086)** | unit, integration (incl. the real API role), browser | 1 trader, no Access Code yet, so nothing distributed | **reassignment rules not built**; per-channel retry worker not built (no live channel to retry) | **trader inbox** ([SIGNAL_TO_TRADER_DISTRIBUTION_SPEC.md](SIGNAL_TO_TRADER_DISTRIBUTION_SPEC.md)) |
| 7 | Trader workspace (§7) | TESTED, deployed | Home, Signals (**now with the Approval inbox**), Trading, Portfolio, Performance, Settings; My Zerodha account (read-only); no source or Apify administration | browser specs (role, journey, responsive) | trader cannot sign in yet (no Access Code) | "Trading Education" is not built; personal learning analytics show fixture-backed figures until trades close | **Approval inbox** on Signals |
| 8 | Paper trading engine (§8) | TESTED | market orders with slippage, partial fills (`fillFraction`), Indian charges from fee schedules, positions, average price, realised and unrealised P&L, stop, ladder targets, trailing stop, break-even, partial booking, expiry and square-off, reconciliation check, audit ([PAPER_TRADING_COMPLETION_REPORT.md](PAPER_TRADING_COMPLETION_REPORT.md)) | unit + integration, ten-trader chain | 0 orders (fees and terms empty, data stale) | the engine has limit-order fill logic (`execute.ts`: no fill beyond the limit), but **no request path creates a limit entry**: a trader's paper request is a market order | report |
| 9 | Approval and notification (§9) | TESTED (in-app); external channels **NOT_CONFIGURED** | **new**: in-app delivery, version binding by card fingerprint, expiry, single-use hashed links, idempotency, duplicate-action refusal, rejection reason, delivery log per channel, in-app fallback; approve/reject reuse the existing approval service and its re-checks | unit 7, integration 10 (incl. the real API role), relay 7, component 5, browser 5 | not deployed | **Telegram Bot and WhatsApp Business adapters are not live**: no provider credential, no end-to-end test | **built** ([APPROVAL_AND_EXECUTION_SPEC.md](APPROVAL_AND_EXECUTION_SPEC.md)) |
| 10 | Trade monitoring and exit (§10) | TESTED | stop, targets, trailing, partial exit, final exit, time and expiry exits, reconciliation (`packages/execution/src/monitor.ts`, `packages/paper`) | integration | no position exists | alert delivery for exits goes to the in-app feed only (G-13: no external destination) | — |
| 11 | Risk and capital (§11) | CONFIGURATION_REQUIRED | per-trader capital and policy versions, sizing with charges, risk per trade, daily loss, drawdown, concentration, options exposure, liquidity, breakers, kill switch, audit (deterministic; agents cannot override) | unit + integration | 36 PENDING real risk decisions; sizing terms and fee schedules empty | correlation from real bars (G-11) | — |
| 12 | Learning and performance (§12) | TESTED | attribution, drift, calibration, proposals with human review, versioned releases with rollback events ([LEARNING_ENGINE_COMPLETION_REPORT.md](LEARNING_ENGINE_COMPLETION_REPORT.md)) | unit + integration | 1 445+ cycles, nothing to learn (no closed trades) | waits on real closed trades | report |
| 13 | Backtesting and validation (§13) | TESTED | chronological holdout and walk-forward with purge and embargo, costs, slippage, ambiguity, regime segmentation, significance across trials, drawdown, sensitivity, checksums; **survivorship criterion (new)** | unit + integration | 0 strategy playbooks (no licensed history) | licensed historical bars (G-7); datasets do not yet declare their membership basis, so survivorship is advisory unless declared | **survivorship check** |
| 14 | Multi-trader architecture (§14) | TESTED | forced row-level security, bound sessions, per-trader credentials, capital, policies, assignments, approvals, audit doors | ten-trader isolation test; **new inbox RLS test** | 2 admins, 1 trader | **G-19: `audit_events` has no row-level security** (a trader under the API role can read it; the API keeps it admin-only) | inbox isolation proven ([MULTI_TRADER_SECURITY_REPORT.md](MULTI_TRADER_SECURITY_REPORT.md)) |
| 15 | Security and reliability (§15) | TESTED; monitoring PARTIAL | vault-encrypted secrets, RBAC, RLS, audit chain, rate limits, strict validation, idempotency, durable outbox, heartbeats, verified backups with restore checks | unit + integration | backups verified at every deploy | no external alert destination (G-13); off-host backup (G-17) | — |
| 16 | Premium UI/UX redesign (addition) | PARTIAL | v7 design system (light theme, Geist, `#2563EB` accent, thin `#E5E7EB` borders) across all 42 registry screens; every screen covered by at least one browser spec and by the responsive/accessibility spec | browser specs | v7 live since 25 Nov | the screen-by-screen redesign of all 49 named screens was **not** done in this mission (§2) | inbox built in the design system |

## 2. The UI/UX redesign addition: what is and is not done

The directive asks for a ground-up redesign of 32 administrator screens and 17 trader screens, each reviewed individually, with a screen-level evidence matrix. **This mission did not do that.** It concentrated on the engine gap that blocked the product's core workflow: approval requests were never delivered to traders. Any redesign would have had to be built on top of that gap anyway.

What exists today, from earlier approved work:
- the design system layers v5 "Clarity", v6 "Reference" and v7 (`frontend/src/styles/desk.css`, `v7.css`; [design-system.md](../frontend/design-system.md));
- one shell with a role-aware rail;
- the trader/administrator split (D25).

The requested palette is already in force, with two documented differences:
- **Main text:** `#0f172a` instead of `#111827`. Both are near-black.
- **Secondary text:** a darker slate (`--tx2 #334155`, `--tx3 #526075`) instead of `#64748B`. `#64748B` on the `#F8FAFC` background is only about 4.5:1, at the edge of WCAG AA.

Changing either is the owner's call after a visual review.

Screen coverage, generated from `frontend/src/nav/registry.ts` against `frontend/e2e/*.spec.ts`:

| Screen | Path | Audience | Browser specs naming the route |
|---|---|---|---|
| Home | / | both | auth, providerPanels, r41Onboarding, responsive-a11y, roles, screens, security, traderJourney |
| Signals (+ Approval inbox) | /signals | trader | **approvalInbox (new)**, responsive-a11y, traderJourney |
| Trading | /paper | trader | control, r4IntegrationHub, responsive-a11y, roles, security, trade-management |
| Portfolio | /portfolio | trader | control, responsive-a11y, roles, security |
| Performance | /performance | trader | control, responsive-a11y, roles, security |
| Settings | /settings | trader | responsive-a11y, traderJourney |
| Approval Center (hidden) | /approvals | trader | approvals, auth, responsive-a11y, roles |
| Decision History (hidden) | /decisions | trader | responsive-a11y, roles, security, strategies |
| Integration Hub (hidden) | /integrations | both | hubExperience, integrations, r41Onboarding, responsive-a11y, traderJourney |
| Opportunities | /opportunities | admin | responsive-a11y, screens, security, traderJourney |
| Research | /research | admin | research, responsive-a11y, security, traderJourney |
| Playbooks | /strategies | admin | responsive-a11y, security, strategies, traderJourney |
| Telegram Channels | /channels | admin | r6TelegramChannels, responsive-a11y |
| Market Intelligence | /market | admin | responsive-a11y, screens, security |
| Data Providers | /providers | admin | providers, responsive-a11y |
| Quant Lab and its 7 tools | /quant/… | admin | r5QuantLab, r5Knowledge, r5Intelligence, responsive-a11y |
| Platform overview | /admin/system | admin | alerts-observability, auth, responsive-a11y, roles |
| Trader Management | /admin/traders | admin | onboarding, responsive-a11y, traderJourney |
| Distribution | /admin/distribution | admin | responsive-a11y, traderJourney |
| Users & Access | /admin/users | admin | responsive-a11y, roles |
| Alerts & Notifications | /admin/alerts | admin | alerts-observability, responsive-a11y |
| Operations Centre | /admin/operations | admin | operations, responsive-a11y |
| Workers & Queues | /admin/observability | admin | alerts-observability, responsive-a11y |
| Audit Trail | /admin/audit | admin | alerts-observability, responsive-a11y |
| Data Sources | /admin/data-sources | admin | alerts-observability, responsive-a11y |
| News Source Approvals | /admin/news-approvals | admin | responsive-a11y, sources, webIntel |
| AI control centre | /admin/ai | admin | aiGovernance, experts, responsive-a11y |
| Integration Experts | /admin/experts | admin | experts, responsive-a11y |
| Marketplace Review | /admin/marketplace | admin | marketplace, responsive-a11y |
| Platform Datasets | /admin/datasets | admin | r5Intelligence, responsive-a11y |

The specs run against the **synthetic stub backend**. They prove routes, permissions, states and layout, not real-data rendering: on :3180 no trading screen has yet shown a real candidate or position, because none exists.

Directive screens that **do not exist as their own screen**:
- Trading Education;
- Notifications (trader): the inbox is on Signals;
- Backtesting as a separate screen: it is Quant Lab;
- Broker Platform Policy: it is a tool inside the Integration Hub;
- per-topic research screens for OI, IV, Greeks and skew: their figures are inside Market Intelligence and Research.

## 3. Changed in this mission (repository only)

| Area | Files |
|---|---|
| Migration 0086 (additive: 3 tables) | `packages/database/drizzle/0086_trader_inbox.sql`, journal |
| Engine (pure) | `packages/decision/src/notify.ts`, `packages/decision/src/dispatch.ts` |
| Store | `packages/database/src/stores/inboxStore.ts` |
| Worker | `services/worker/src/index.ts` (approval requests dispatched to the inbox instead of only logged) |
| API | `apps/api/src/inboxOps.ts`, `apps/api/src/userApi.ts` (7 routes), `apps/api/src/userOps.ts`, `packages/api-contracts/src/catalogue.ts` |
| Browser relay | `frontend/src/bff/schemas.inbox.ts`, `schemas.ts`, `schemas.approval.ts`, `allowlist.ts` |
| Screen | `frontend/src/components/signals/ApprovalInbox.tsx`, `SignalsScreen.tsx`, `frontend/src/api/inboxHooks.ts`, `inboxTypes.ts` |
| Research | `packages/shared/src/options/termStructure.ts` |
| Validation | `packages/quant/src/validation.ts`, `packages/quant/src/service.ts` (survivorship criterion) |
| Tests | see [END_TO_END_ACCEPTANCE_TEST_REPORT.md](END_TO_END_ACCEPTANCE_TEST_REPORT.md) |


## 4. Phase 2 (26 Nov 2026): changes to the table above

| # | Module | Change |
|---|---|---|
| 3 | Research | IV term structure wired into Market Intelligence (route + panel); real feed data has no IV, so it shows the gap |
| 6 | Distribution | **reassignment built** (0088); retry/dead-letter built |
| 7 | Trader workspace | **Learn** (Trading Education) built; limit entry in the paper-order dialog |
| 8 | Paper trading | **limit entry request path built**; an entry never outlives its decision |
| 9 | Approval and notification | retry with back-off, limits and dead-letter built; external channels still NOT_CONFIGURED |
| 13 | Backtesting | universe provenance (0089); survivorship mandatory for multi-instrument runs |
| 14 | Multi-trader | **G-19 closed in the repository** (0087) |
| 16 | UI/UX | **v8 design system applied to every screen** through shared tokens and components; screen matrix in [SCREEN_ACCEPTANCE_MATRIX.md](SCREEN_ACCEPTANCE_MATRIX.md). Not deployed |

Nothing in this section is deployed. Full report: [PHASE2_COMPLETION_REPORT.md](PHASE2_COMPLETION_REPORT.md).
