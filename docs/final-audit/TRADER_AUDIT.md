# TWINS trader audit (final audit, 4 Dec 2026)

Branch `feat/final-audit-ui`, HEAD `2cde28e`. Read-only. Status vocabulary and evidence rules are the same as `ADMIN_AUDIT.md`: PARTIALLY VERIFIED = traced in code + unit tests passed in this audit (frontend 947/947; `tests/unit/{api,api-contracts,distribution,auth,security}` 557/557), DB integration tests exist but were NOT run (no rehearsal DB), nothing exercised in production (no credentials; only `/login` 200 with Admin ID / Trader ID / Access Code fields, `/` and `/signals` 307 -> `/login`, relay 401 were observed).

Financial risk policy impact: NO CHANGE

## Production evidence (VPS, read-only, 4 Dec 2026 07:54 UTC)

`count(*)` results only (stats-based row counts are unreliable after the 3 Dec restore). No trader session was used; these are database facts, not screen tests.

| Item | Evidence | Status |
|---|---|---|
| Users | `users` = 4; role split read in session 2 (09:33 UTC): 2 TRADER, 2 ADMIN | VERIFIED |
| Decisions | `decisions` = 0 | VERIFIED |
| Signals | `signals` = 2 (last 25 Nov 23:42 UTC); 0 since the 3 Dec capture start | VERIFIED |
| Paper orders | `paper_orders` by mode: no rows returned | VERIFIED (no rows returned) |
| Broker connections | `broker_connections` = 0 | VERIFIED |
| Trader Telegram bot | `trader_telegram_messages` = 0; `TRADER_BOT=on` switch | VERIFIED (switch on, no traffic) |
| Approval bot | `approval_bot_state`, `approval_bot_events`: no rows | VERIFIED (not in use) |
| Feed scope | `FEED_OWNER` set -> OWNER_ONLY active; feed volume empty; owner-feed schedule `list_failed` 280 in 24 h | VERIFIED (scope) / BROKEN (feed) |
| Live trading | `LIVE_TRADING=false` in API env | VERIFIED |
| Mail | SMTP secret files EMPTY while capabilities report `emailDelivery:true` | UNVERIFIED (contradiction) |

Consequence: no trader has yet received a decision, order or Telegram message in production; every trader capability below is exercised in code and unit tests only.

Trader screens (canView TRADER): rail = Home, Signals, Trading (/paper), Portfolio, Performance, Learn, Settings; hidden = Approval Center, What if, Capital & Risk, Learning Insights, Decision History, Account, Integration Hub, Alerts. API shorthand: `user` = apps/api/src/userApi.ts, `trader` = traderApi.ts.

## Capability table

| # | Capability | UI | API | Store -> DB table(s) | Audit / trail | Status | Finding |
|---|---|---|---|---|---|---|---|
| 1 | Sign-in (Access Code) | app/login/LoginForm.tsx (default form) -> BFF `traderLogin` frontend/src/bff/handlers.ts:81 (same-origin, throttle per source and Trader ID) | POST /auth/trader-login authApi.ts:65 | packages/auth/src/service.ts:232 -> `twins_trader_access_check` (auth/src/sqlStore.ts:52) -> `user_sessions` | `auth.trader_login`, `_failed`, `_locked` (service.ts:236-248) | PARTIALLY VERIFIED (login page VERIFIED in prod) | Three identifiers to type; no "forgot Access Code" path except asking the admin |
| 2 | Onboarding | /register (trader request: Admin ID, name, e-mail) -> admin approves; Home "First step: open a paper account" (OverviewScreen.tsx:59) -> Settings | POST /auth/account-requests/trader authApi.ts:72; POST /accounts user:100; POST /capital/profile user:123; POST /risk/policy user:130 | `account_requests`, `users`, `accounts`, `user_capital_profiles`, `user_risk_policies` | `trader.request_*`, `trader.access_code_issued` | PARTIALLY VERIFIED | Prod 4 Dec: SMTP secrets EMPTY, so e-mail delivery itself is UNVERIFIED. Access Code is not in the SMTP e-mail by default (apps/api/src/mail/notifier.ts:43,85): it arrives only if the admin relays it. Account, capital and risk policy are three separate steps, the last two on the hidden Capital & Risk page |
| 3 | Account overview | desk/OverviewScreen.tsx:37 | /portfolio user:143, /approvals :197, /decisions :185, /execution/positions :369, /signals trader:313, /analytics/outcomes user:396 | owner tables under `withUser` | n/a | PARTIALLY VERIFIED | "Pending approvals" (PENDING decisions) and Signals "waiting" (inbox items) are different counts |
| 4 | Paper / Live presentation | control/TradingModeCard.tsx (Settings, Capital & Risk); shell pills | GET/POST /trading-mode tradingModeApi.ts:55/66 | `trader_trading_mode_selections` (0107, forced RLS) | `trading_mode.live_refused` (packages/database/src/stores/tradingModeStore.ts:39) | PARTIALLY VERIFIED (unit tests/unit/api/tradingMode.test.ts PASS) | LIVE refused unconditionally with 403 LIVE_MODE_LOCKED (tradingModeApi.ts:73-79). Shell says "no broker connected" (Shell.tsx:38, hard-coded) even after the trader connects Kite in the Hub |
| 5 | Market overview | none for traders (D25); Shell market clock | - | - | - | NOT IMPLEMENTED (by design) | Clock ignores exchange holidays (lib/marketClock.ts:6-12). Opportunity detail tells the trader regime is "an administrator's intelligence" (OpportunityDetail.tsx:91) |
| 6 | Opportunities / signals | signals/SignalsScreen.tsx:47 | GET /signals trader:313, /trader/policy :312 | traderStore.ts:69 `listTraderSignals` (withUser) -> `distribution_events` + `opportunity_candidates` + `user_decisions`; produced by worker `runEvaluationCycle` (services/worker/src/index.ts:1082) | `distribution_events` (own trail) | PARTIALLY VERIFIED; BLOCKED under OWNER_ONLY feed scope (scope VERIFIED active in prod 4 Dec; 0 decisions, 2 signals) | With `TWINS_MARKET_FEED_OWNER` set, the decision cycle runs only for the feed owner (worker index.ts:1095 `marketDataUsers`): a distributed signal never gets a decision for any other trader |
| 7 | Research insights | Signals inline summary; /research/[id] ResearchWorkspace.tsx:30 | GET /research/candidates/:id/package researchApi.ts:37 (D33 `mayRead` :36 + market-feed gate :31); /opportunities/candidates/:id opportunityApi.ts:47 | `research_packages`, `candidate_visible_to_trader` check traderStore.ts:66 | n/a | PARTIALLY VERIFIED; BLOCKED under OWNER_ONLY (active in prod 4 Dec) | Back-links "← All research" / "← All opportunities" (ResearchWorkspace.tsx:37, OpportunityDetail.tsx:26) open an admin-only blocked page |
| 8 | Signal intelligence | none (quant:* is admin-only, roles.ts:27) | - | - | - | NOT IMPLEMENTED for traders | Yet Learning Insights shows "Channels", "Independent" and "Agents" analytics to the trader (InsightsScreen.tsx:15-16), contradicting D25 (registry.ts:8) |
| 9 | Decision explanations | decisions/DecisionDetail.tsx:216 | GET /decisions/:id user:191 (explanation, events, approval, twinsPlan, strength, probabilityEvent), /comparables :290, /execution-preview :284 | `user_decisions`, `user_decision_events`, `decision_approvals` | `user_decision_events` | PARTIALLY VERIFIED | Engine inputs regime, quotes and strategy are `null` in the worker (index.ts:1095), so explanations report them missing. Progress track hard-codes "Position and outcome: todo, outcome link not verified" (DecisionDetail.tsx:36) even when orders/positions load on the same page |
| 10 | Approvals | Signals approval inbox (fingerprint-bound); Approval Center (/approvals); Decision detail actions; Telegram bot | POST /inbox/:id/{approve,reject} user:352-353; POST /decisions/:id/{approve,reject} user:230, /cancel :239 | approval service -> `twins_record_decision_approval` (0038_decision_execution_trade_management.sql:378) -> `decision_approvals`, `user_decisions`, `user_decision_events`; inbox `trader_notifications`, `trader_notification_deliveries`, `approval_link_tokens` | `user_decision_events` (door line +25) | PARTIALLY VERIFIED; REDUNDANT | Two route families and three screens for one action. `POST /inbox/links/redeem` (user:354) is relayed but no screen calls it |
| 11 | Orders | Decision detail ExecutionPanel (MARKET / LIMIT / STOP entry); Trading screen cancel | POST /decisions/:id/execute user:247; GET /execution/orders :363; POST /execution/orders/:id/cancel :280 | `execution_requests`, `paper_orders` (packages/execution) | `paper_position_events` / order status history | PARTIALLY VERIFIED (unit executeStopEntry.test.ts PASS; integration paperExecutionApi not run; prod 4 Dec: paper_orders no rows returned) | Orders cannot be placed from the Trading screen; only from a decision |
| 12 | Fills | Trading screen "Fills" dialog | GET /execution/orders/:id/fills user:368 | `paper_fills` | - | PARTIALLY VERIFIED | Simulated fills only |
| 13 | Positions | Trading screen + ManagePositionPanel | GET /execution/positions :369, /:id/events :375; POST /:id/exit :271, /:id/stop :276 | `paper_positions`, `paper_position_events` | `paper_position_events` | PARTIALLY VERIFIED (tradeManagementApi.test.ts not run) | Targets cannot be edited (stated, PaperTradingScreen.tsx:139) |
| 14 | Portfolio | control/PortfolioScreen.tsx:42 | GET /portfolio user:143 | `getAccountPortfolioFacts`, `portfolio_snapshots`, marks | - | PARTIALLY VERIFIED | Paper notional only; no live balance (stated) |
| 15 | Performance | performance/PerformanceScreen.tsx:22 | /analytics/* user:381-396 | `analytics_snapshots`, `trade_outcomes`, `performance_snapshots` | - | PARTIALLY VERIFIED; REDUNDANT | Subset of Learning Insights; static "much of it on synthetic fixture data" (:30) regardless of data |
| 16 | Trade history | Decision History (/decisions, "Activity" tab), closed positions on Trading, Outcomes section | /decisions :185, /execution/positions?status=CLOSED, /analytics/outcomes :396 | as above | - | PARTIALLY VERIFIED | No single per-trade ledger (entry, exit, P&L, decision); outcomes "not linked to a decision here" (PerformanceScreen.tsx:33) |
| 17 | Outcome analysis | Learning Insights (/insights), What if (/what-if) | /analytics/{...,insights} user:381-403; /counterfactuals :411 | `learning_insights`, `counterfactual_reviews` | - | PARTIALLY VERIFIED; UNVERIFIED data | What-if rows exist only if the worker counterfactual cycle is on (environment) |
| 18 | Notifications | Signals inbox; Telegram bot; /alerts (AlertsScreen.tsx:25); shell bell | GET /inbox user:333; /alerts/read-marker :306/307; bot apps/api/src/traderBot.ts:185-205 | `trader_notifications`, `trader_notification_deliveries`, `trader_telegram_messages`, `user_alert_read_markers` | delivery rows | PARTIALLY VERIFIED; BROKEN copy (prod 4 Dec: `trader_telegram_messages` 0) | Bell dialog: "no per-user notification inbox in the backend yet" (Shell.tsx:207); Alerts: "sends no notifications outside the application" (AlertsScreen.tsx:61); inbox: "Telegram ... not connected yet" (ApprovalInbox.tsx:86) - all contradicted by the inbox (0086) and the Telegram bot (0101). Alerts are derived in the browser and omit inbox items |
| 19 | Settings | settings/SettingsScreen.tsx:22 (summary) -> control/CapitalRiskScreen.tsx:35 (edits) | capital user:106/123, risk :112/130, controls :153, stress :171, auto-execution :204/209, Telegram link :218/223/229, trading mode | `user_capital_profiles`, `user_risk_policies`, `risk_control_events`, `trader_auto_execution_rules`, `trader_telegram_link_codes/links` | versioned rows | PARTIALLY VERIFIED; BROKEN copy | Capital & Risk "Not available" says "Changing capital or limits: There is no write route" (CapitalRiskScreen.tsx:104) above working forms (:145-151). All edits live on a page that is not in the rail |
| 20 | Session management | AccountPanel.tsx:49; session probe every 60 s (frontend/src/api/hooks.ts:12) | /auth/logout authApi.ts:53, /auth/sessions/revoke-others :105 (BFF handlers.ts:180/142) | `user_sessions` | `auth.sessions_revoked` (service.ts:280), `auth.logout` | PARTIALLY VERIFIED | No list of active sessions/devices; admin can end a trader's sessions (authApi.ts:142) |
| 21 | Permissions | registry `canView` (display); API `who()` = session -> `ownerScope` -> `authorize(principal, perm, userId)` (user:76-81) | role table packages/api-contracts/src/roles.ts:26-29 (parity with backend: tests/unit/api-contracts/rolesParity.test.ts PASS) | - | - | VERIFIED (unit, this audit) for the role/permission table; PARTIALLY VERIFIED end-to-end | Traders get 404 on shared lists (D33, telegramIntelApi.ts:50) and 403 on admin routes |
| 22 | Account isolation | see next section | | | | PARTIALLY VERIFIED | Strong design; integration proofs exist but not executed here |

## Account isolation: how trader A is kept out of trader B's data

| Layer | Mechanism | Evidence |
|---|---|---|
| Browser | HttpOnly session cookie; CSRF double-submit on writes; no storage of data; React Query cache cleared when the user changes | frontend/src/api/client.ts:1-5; bff/security.ts; components/Providers.tsx:17-21 |
| BFF | Only catalogue routes relayed; path ids must be UUIDs; query keys and values allow-listed; cursors must match the list's exact form; writes only for `WRITE_ROUTE_IDS` with strict bodies. The BFF is explicitly NOT the security boundary | bff/allowlist.ts:13-41, :44-52; bff/handlers.ts:1-7 (unit allowlist.test.ts, security.test.ts PASS) |
| API identity | Identity only from the verified session; any `userId`, `ownerId`, `actorId`... field in query or body is refused (422) | userApi.ts:19-23 `refuseSpoof`, :76-81 `who` |
| API authorisation | `authorize(principal, perm, ownerScope(principal))`; a role without a private permission (an admin) gets 404; shared lists 404 for traders; candidate-scoped shared reads only if the candidate was DISTRIBUTED to the trader or named by their own decision | userApi.ts:14; telegramIntelApi.ts:44-56; researchApi.ts:36; opportunityApi.ts:48; traderStore.ts:66-68 |
| DB binding | Every owner-scoped store call runs in `withUser`, which binds the transaction with `twins_bind_session(<raw session token>)` and refuses if the bound user differs from the requested id; the runtime role cannot name a user | packages/database/src/withUser.ts:45-58 |
| DB policies | FORCE ROW LEVEL SECURITY on every owner table (accounts, user_decisions, decision_approvals, execution_requests, paper_orders/fills/positions/position_events, trade_outcomes, user_capital_profiles, user_risk_policies, distribution_events, trader_notifications(+deliveries), trader_trading_mode_selections, trader_auto_execution_rules, trader_telegram_* and ~65 more), canonical predicate `user_id = (SELECT twins_bound_user_id())` for USING and WITH CHECK; runtime role has no DELETE/TRUNCATE | packages/database/drizzle/0033, 0038, 0041, 0071, 0086, 0100, 0101, 0107 (`ALTER TABLE ... FORCE ROW LEVEL SECURITY`); canonical form asserted in tests/integration/database/r2TenancySweep.test.ts:19,192 |
| DB doors | State changes through SECURITY DEFINER doors that act only for the bound user (e.g. `twins_record_decision_approval` selects `WHERE id = p_decision AND user_id = uid`) | 0038:378-403; r2TenancySweep.test.ts:413 "[DEFINER]" |
| Audit trail | `audit_events` RLS (enabled, not forced): a trader reads only rows they acted in | 0105_security_review_fixes.sql:112-119; tests/integration/database/auditTenancy.test.ts:59 |
| Telegram bot | Binds only the trader whose active link matches (chat, Telegram user) | withUser.ts:12-14, `twins_bind_telegram_link` (0105) |

Tests that prove it (all exist; NONE executed in this audit because no rehearsal database was available):

| Test | What it asserts |
|---|---|
| tests/integration/database/tenTraderIsolation.test.ts:87-227 | Real runtime role (NOSUPERUSER, NOBYPASSRLS), 10 traders, 90 ordered pairs: reads see only own rows in 12 chain tables; cross-trader UPDATE/DELETE change nothing; INSERT under another id refused; admin reads no trader trading rows; unbound reads nothing; suspended/revoked/expired tokens do not bind; Access Code rotation scoped; audit rows not readable across traders |
| tests/integration/database/r2TenancySweep.test.ts:180-462 | Structural (every forced table has the canonical policy or a reviewed exception, no DELETE privilege, FK ownership) and behavioural A-vs-B reads/writes/ownership change, joins and aggregates, system role, definer functions |
| tests/integration/database/auditTenancy.test.ts:44-109 | G-19 audit trail tenancy |
| tests/integration/auth/userRoutes.test.ts:55,74,131 | HTTP: other user's decision NOT_FOUND; A cannot approve/reject/cancel B's decision; analytics per owner |
| tests/integration/distribution/sharedAccess.test.ts:19,33 | Trader reads only candidates distributed to them; no lists |
| tests/integration/integrations/brokerAccountIsolation.test.ts:65-99 | Broker account read is per person |
| tests/integration/database/r2LegacyIsolation.test.ts:78-111 | Traders refused the operator book; session tokens refused on platform routes |
| Unit (RUN, PASS): tests/unit/security/d33SharedAccess.test.ts, hostileApi.test.ts, tests/unit/api/userApi.test.ts, frontend bff/allowlist.test.ts, security.test.ts | Route-level guards with fakes |

Isolation gaps and caveats:
1. Not executed here: every DB-level isolation claim rests on integration tests not run in this audit -> PARTIALLY VERIFIED, not VERIFIED.
2. `users` has no RLS; the runtime role can read id, email, display name, role and active flag of every user (infrastructure/staging/app-role.sql:147). No trader route exposes this, but any future unbound query could.
3. Unbound API transactions read every `audit_events` row (0105:113, `twins_bound_user_id() IS NULL`). Trader routes do not run unbound reads of it; admin trader lists do (apps/api/src/traderOps.ts:29-36).
4. Isolation for traders is total by design, including from the market data: under OWNER_ONLY feed scope a trader is refused research and gets no decisions (see #6/#7).
No trader-reachable route returning another trader's data was found.

## Confusing, duplicate, missing or unnecessary trader screens

| Type | Item | Evidence |
|---|---|---|
| Duplicate | Performance = 4 of the 11 Learning Insights sections | PerformanceScreen.tsx:12-16 |
| Duplicate | Approve in Signals inbox, Approval Center and Decision detail (two backend route families) | user:230, user:352 |
| Duplicate | Settings (summary) vs Capital & Risk (edits) vs Home capital tiles vs Portfolio | SettingsScreen.tsx:43-67 |
| Confusing | Four notification surfaces that contradict each other (bell "unavailable", Alerts "no external delivery", inbox "Telegram not connected", working Telegram link card) | Shell.tsx:207; AlertsScreen.tsx:61; ApprovalInbox.tsx:86; TelegramLinkCard.tsx |
| Confusing | "No write route" note above working capital/risk forms | CapitalRiskScreen.tsx:104 vs :145 |
| Confusing | Two pending counts (Home vs Signals) | OverviewScreen.tsx:65 vs ApprovalInbox |
| Confusing | Back-links to admin-only lists from opportunity/research detail | OpportunityDetail.tsx:26; ResearchWorkspace.tsx:37 |
| Confusing | Names: Learn / Learning Insights; Signals tab vs "Signals today"; "Activity" tab opens "Decision History" | HomeTabs.tsx; registry.ts |
| Confusing | Learning Insights shows channel/agent analytics despite D25 | InsightsScreen.tsx:15-16 |
| Missing | Active session/device list | AccountPanel.tsx |
| Missing | Single trade ledger linking decision -> order -> fill -> position -> outcome | PerformanceScreen.tsx:33 |
| Missing | Server-side notification centre in the web UI (inbox items exist but only on Signals) | Shell.tsx:207 |
| Missing | Market overview for traders (by design) | registry.ts:8 |
| Hidden but essential | Capital & Risk, Approval Center, Alerts, Integration Hub (broker), Decision History are not in the rail | registry.ts (`hidden: true`) |
| Unnecessary / merge | Performance (merge with Insights), Settings (merge with Capital & Risk), Approval Center (merge into Signals) | - |

## Terminal interface (4 Dec 2026)

Where each trader workflow lives in the rebuilt terminal interface (branch `feat/final-audit-ui`, NOT DEPLOYED; per browser with the cookie `twins_ui=terminal`; the classic interface stays the default and unchanged). Counts are the number of rows in each area's `frontend/src/terminal/areas/<area>/NOTES.md` capability table whose status contains the mark (a row can carry two marks, so counts are indicative). Every write uses the classic hook and the classic request body; approve, reject, cancel, paper orders (market, limit, stop), position management and capital/risk saves were proven byte-identical to classic in the area tests. PAPER is labelled in the header and in every dialog; no control sends LIVE.

| # | Workflow (capability table above) | Where it lives now (area › tab; route) | Terminal capability status (NOTES.md) | What is PARTIAL or not carried |
|---|---|---|---|---|
| 1–2 | Sign-in with Access Code, onboarding | Outside the terminal: `/login` (unchanged; Trader / Administrator switch, FE-24) and `/register` | n/a | TRD-01 (three identifiers, no "forgot Access Code") unchanged |
| 3 | Account overview | **Overview** (`/`) | trader NOTES.md: 18 EQUIVALENT, 1 PARTIAL, 1 FIXED, 1 KEPT; Command Centre and Trader Overview reached classic equivalence (commit e237351) | PARTIAL: trade levels shown as values, not the classic scale drawing. FIXED: workflow stages link only to pages a trader may open (FE-05) |
| 4 | Paper / Live presentation | Top-bar PAPER pill (relay schema allows only `effective: "PAPER"`, FE-06); Account & Risk › Capital & risk (trading-mode card: LIVE radio disabled) | account NOTES.md (see #19) | — |
| 5, 8 | Market overview, signal intelligence | Not offered to traders (by design, D25; `quant:*` is admin-only) | — | NOT IMPLEMENTED (by design) |
| 6, 10 | Signals and approvals from the inbox | **Signals** (`/signals`; status filter, sortable table, detail drawer, Approval inbox panel) | signals NOTES.md: 11 EQUIVALENT, 2 PARTIAL | PARTIAL: a sortable table + drawer replaces the one-record pager; the trade-levels graphic is a "Levels as sent" table. The Telegram line now reads the trader's own link state (FE-03 FIXED) |
| 9–10 | Approval queue, decision history, decision explanation | **Decisions** (`/approvals` Waiting for you, `/decisions` History); detail `/decisions/[id]` is a terminal page (`areas/detail/`) | approvals NOTES.md: 14 EQUIVALENT, 1 PARTIAL, 1 NOT CARRIED; detail NOTES.md (decision page, per the progress log): 16 EQUIVALENT, 2 PARTIAL, 2 FIXED | PARTIAL: candidate link moved into the row drawer; trade levels as text; no per-row Approval Center link in the drawer table. NOT CARRIED: classic HomeTabs strip. FIXED: progress steps read the decision's own orders and positions (FE-07). Two approval paths with two counts remain (FE-14 PARTIAL) |
| 11–14 | Orders, fills, positions, portfolio | **Trading** (`/paper` Orders & fills, `/portfolio` Portfolio); order entry stays on the decision page | trading NOTES.md: 12 EQUIVALENT, 1 PARTIAL, 1 NOT CARRIED | PARTIAL: allocation meters as "X of Y" text. NOT CARRIED: classic page decoration ids. Orders still only from a decision (TRD-04, by design); targets not editable (TRD-05, by design) |
| 15–17 | Performance, trade history, outcome analysis | **Performance** (`/performance` Results, `/what-if` What if, `/learn` Learn; Insights tab on `/insights`) | performance NOTES.md: 7 EQUIVALENT, 2 PARTIAL, 1 FIXED | PARTIAL: Results and Insights section bodies are the classic components embedded (FE-17). FIXED: lesson links only to pages a trader may open; fixture wording only for figures marked "Contains test data" (FE-10). A single decision→order→fill→position→outcome ledger is still missing (TRD-06 IN PROGRESS) |
| 18 | Notifications | Top-bar inbox entry with open and not-yet-seen counts (FE-04); **Account & Risk › Alerts** (`/alerts`) lists open inbox requests and failed Telegram deliveries (FE-21) | account NOTES.md | PARTIAL (FE-21): alerts are still derived in the browser from the first 50 open requests; there is no server-side alert feed |
| 19 | Settings, capital and risk | **Account & Risk** (`/capital-risk` Capital & risk, `/settings` Settings, `/account` Account, `/alerts` Alerts; Integrations as a link) | account NOTES.md: 12 EQUIVALENT, 2 PARTIAL, 2 FIXED, 1 KEPT | PARTIAL: exposure/utilisation as "X of Y" text (no meters); the classic AccountPanel is embedded for the non-trader password case. FIXED: the false "no write route" note (FE-02) and the false "no notification inbox" note. Settings and Capital & risk remain two tabs (FE-17 PARTIAL) |
| 20 | Session management | Account & Risk › Account | account NOTES.md | No sessions/devices list (TRD-08 OPEN; no API route) |
| 21–22 | Permissions and isolation | Every area and tab filtered with `canView`; an ADMIN gets a permission state and no request in trader-private areas; server checks unchanged | `screens.test.ts`; area tests | Switching interface grants nothing |
| — | Research | Trader **Research** area (`/quant…`) is filtered out: traders hold no `quant:*` permission | — | By design |

Every one of the 15 routes a TRADER may view opens a terminal area or tab, and the trader-viewable detail pages (`/decisions/[id]`, `/opportunities/[id]`, `/research/[id]`) render terminal pages whose back-links point only at pages a trader may open (FE-05). The route sweep visited every route as TRADER at 1440, 768 and 375 px with 0 failures (`TEST_AND_QUALITY_REPORT.md`). In production today the trader screens would still show empty states: 0 decisions and OWNER_ONLY feed scope (ADM-07).

Financial risk policy impact: NO CHANGE
