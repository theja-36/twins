# TWINS completion matrix

The one consolidated status table. It replaces the stage tables in sections 3 and 8.2 of `MASTER_ROADMAP_2026-11-18.md`; decisions (D-numbers) and the progress log stay in the roadmap.

**Last updated:** 28 November 2026, 03:15 UTC: 9.17-9.18 (steps 27-28, the tip p5-step27; full regression running). Earlier: 9.16 (step 26). Earlier: 9.15 (step 25), 9.14 (step 24). Earlier: 9.13 (step 23), 9.12 (step 22). Earlier: 9.11 (step 21), 9.10 (step 20). Step 19 tip integration on a fresh database: 1 999 passed / 0 failed. Earlier the same night: 0r gains 9.7 (GR-16 done), 9.8 and 9.9 (steps 18 and 19). The step 17 chain tip passed integration 1 987/0, unit 5 518 and 851, and browser 1 272/1; the one failure was a test-measurement race, fixed (30/30 after). Earlier, 20:40 UTC: 0r gains 9.4–9.6 (steps 15–17: regime rules, one clock, option snapshots), after the owner's instructions of the evening. Earlier, 18:55 UTC: :3180 restored again after the 18:30 restart (owner's yes; backup `twins-local-20261127T183449Z.dump`, verify-db 59/59, no migration); 0r gains 9.3, the acceptance workflows (workflow 7 proven). Earlier, 16:30 UTC: 0r gains GR-05 (8.1), the canary (8.2) and F-1 (7.7), and the final Phase 5 regression. Earlier the same evening: section **0r is the living tracker** for the Phase 5–9 programme (owner's Autonomous Completion Directive). Earlier: 08:00 UTC: section 0q (Phase 4 live acceptance audit, read-only; Phase 5 steps 1–5 in the repository, NOT deployed, NOT committed). Earlier the same day: section 0p (Phases 4 and 4.1 DEPLOYED to :3180 26 Nov 22:11 UTC, web only, committed `2cb4698`, not pushed; Part 7 audit and Phase 5–9 plan).

**How to read it**

| Column | Meaning (the directive's labels) |
|---|---|
| Built | the code exists in the working tree |
| Fixtures | automated tests pass on real PostgreSQL and Redis with synthetic content |
| Real data | proved with data from a real provider or from the persistent instance's own records, with the evidence named |
| End to end | a real item has travelled the whole chain on the persistent instance |
| Stands in the way | what is needed for the next column. "Your decision" = REQUIRES USER AUTHORISATION; a missing credential, licence or document = BLOCKED BY EXTERNAL DEPENDENCY |

**Nothing is end-to-end verified.** No real candidate has been produced, so nothing after the scanner has run on real data on the instance.

**Order of work (owner, 19 November 2026, "Priority correction"):** the core product first, in this order: (1) providers and frontend-managed integrations, (2) market data, ingestion and evidence, (3) Telegram intelligence, (4) website and official news, (5) research agents, (6) independent discovery, (7) strategy and decision, (8) risk, capital, sizing and fees, (9) recommendation and approval, (10) paper trading, (11) outcomes and learning, (12) frontend workflows, (13) security, reliability and end-to-end verification, (14) acceptance of both workflows. **Live trading is DEFERRED to last** (section 5): the locked Kite adapter stays as it is; no work on it until items 1 to 14 are complete and accepted.

> **Update 26 Nov 2026, 08:52 UTC: admin and trader integration architecture correction DEPLOYED to :3180 at 08:50:04 UTC** (API and web only, on the owner's instruction; no migration; backup `twins-local-20261126T084831Z.dump`, restore-checked; verify-db 58/58; nothing committed). My Zerodha account (each trader's own, read-only), the administrator's Kite platform policy, Apify Actor discovery (GET only), a role-aware Integration Hub and Telegram reconnect guidance. Report: [ADMIN_TRADER_INTEGRATION_ARCHITECTURE.md](ADMIN_TRADER_INTEGRATION_ARCHITECTURE.md); summary in section 0l.

> **Update 26 Nov 2026, 00:40 UTC: final end-to-end completion mission**; its worker-side fixes **deployed at 00:38:47 UTC on your yes** (`up`, no migration). Nothing committed. Twelve deliverables indexed in [FULL_PLATFORM_AUDIT.md](FULL_PLATFORM_AUDIT.md); summary in section 0k.
>
> **Update 25 Nov 2026, 23:00 UTC: full-platform audit** (owner directive "Full Platform Completion, Integration & Agent Intelligence Mission"). Seven evidence documents: [FULL_PLATFORM_AUDIT.md](FULL_PLATFORM_AUDIT.md) (start here), [INTEGRATION_COMPLETION_MATRIX.md](INTEGRATION_COMPLETION_MATRIX.md), [AGENT_INVENTORY_AND_AUDIT.md](AGENT_INVENTORY_AND_AUDIT.md), [END_TO_END_PIPELINE_AUDIT.md](END_TO_END_PIPELINE_AUDIT.md), [MISSING_CAPABILITIES_ROADMAP.md](MISSING_CAPABILITIES_ROADMAP.md), [PROVIDER_SETUP_CHECKLIST.md](PROVIDER_SETUP_CHECKLIST.md), [FULL_PLATFORM_TEST_REPORT.md](FULL_PLATFORM_TEST_REPORT.md); summary in section 0j. Audit itself read-only; afterwards, on your yes: Telegram capture started (23:42 UTC), the dependency map deployed (23:45 UTC, no migration), and the Telegram egress proxy restarted with its 15 s reconnect fix (23:54 UTC). Nothing committed.
>
> **Update 25 Nov 2026, evening: "Complete remaining tasks & premium v7 upgrade".** Tracked in [REMAINING_TASKS_EXECUTION.md](REMAINING_TASKS_EXECUTION.md). **v7 and the e-mail changes were deployed to :3180 at 19:53 UTC on the owner's approval (no migration). Nothing is committed.**
> - Admin sign-in: VERIFIED, no defect; the owner signed in successfully at 06:22 and 18:19 UTC.
> - Owner e-mail correction: script ready and rehearsed; BLOCKED until the owner types the exact address.
> - PostgreSQL 16 client tools: installed and verified.
> - SMTP delivery: retries, status, templates and the Access Code policy are TESTED against a mock server; real sending is blocked on a provider and a verified domain ([EMAIL_DELIVERY.md](EMAIL_DELIVERY.md)).
> - v7 design layer: TESTED across all 69 page states and LIVE on :3180 since 19:53 UTC.

## 0. End-to-end status of the two workflows (19 November 2026, updated 21:00 IST after your decisions D18, D22, D1 and the restart)

**Neither workflow has run end to end on real data.** Both have run end to end on fixtures through the production functions (`tests/integration/demonstration/masterWorkflow.test.ts`, chains A and B, 11 tests). On 19 November the RUNNING product (API, worker, frontend, database and queues, started by the launcher on a throwaway instance with the paper pipeline on) was driven through Workflow B with fake breakout bars. Result: scan → 4 candidates → research (INCOMPLETE) → evaluation (BLOCKED) → decision NO_TRADE. The wiring works; it stopped for the reasons in the table, all of them true.

| Step | Works on the running product? | What stops the next step | Kind |
|---|---|---|---|
| A1 Telegram message → intake → evidence | intake verified with fixtures; the bot connection is real | no real channel message has arrived | external (a real message) |
| A2 Telegram candidate | yes (fixture) | the stage is OFF on `localhost:3300` | **your switch** (`pipeline on`) |
| B1 real market data | **yes, real** (your Kite presses) | price bars and option data are read only when you press, in market hours | your press |
| B2 scanner → candidate | **yes, real data up to "no setup"**; with fake bars: 4 candidates | a real setup in market hours | market |
| A3/B3 research agents | yes: run on the real feed files (offline replay) and in the running worker | **every assessment is INCOMPLETE**: five agents have no source (calendar, macro, news, index constituents, historical pattern) and the challenger waits for them | **your decision D18** (which agents are required until a source exists) or the five sources |
| B3b contract | — | a scanner candidate names an index; an index has no terms and cannot be sized or traded | **your decision D22** (contract selection) |
| A4/B4 strategy evaluation | runs | the strategy-validation gate is ENFORCE: no candidate qualifies until a strategy is validated on real history | **your decision D1**, or a validation on real history |
| A5/B5 decision | runs: NO_TRADE for true reasons | the four rows above | — |
| A6/B6 risk and sizing | runs; reads the saved capital and policy (proved on the real database and on the throwaway stack) | **no paper account, capital, policy, terms or fees on `localhost:3300`** | **your data** (see below) |
| A7/B7 approval | enforced server-side (fixture-tested; a stranger and an AI cannot approve) | a qualified decision | — |
| A8/B8 paper order, fills, exits, charges | fixture-tested end to end; reconciliation of fills by the database | the paper execution and management stages are OFF on `localhost:3300`; a fill needs a price under 60 s old | **your switch** (`pipeline on`) and D23 |
| A9/B9 outcome and learning | fixture-tested end to end | real closed paper trades | time |

**Your decisions of 19 November and what they changed**

| Decision | Built | Where | Evidence | On `localhost:3300` |
|---|---|---|---|---|
| D18 "advisory until sourced" | a research agent whose source is not configured is recorded but not required, and the challenger does not wait for it; required again once its source is set (read at start) | `advisoryUntilSourced` (`packages/agents/src/research/run.ts`), worker, launcher flag | 6 unit; replay on your real 15:02 files: the NIFTY and BANKNIFTY index candidates now get a COMPLETE assessment (CAUTION, nothing missing, challenger completed) | **live since 20:12 IST** (worker log names the five advisory agents) |
| (found with D18) Signal Integrity never received the stop-loss check | research now receives the mandatory stop-loss rule's result for the candidate's own levels, exactly as the decision engine computes it; an invalid stop is reported, not assumed | `candidateToAgentInputs` | replay: Telegram-style option candidates go from INCOMPLETE to NEUTRAL with Signal Integrity COMPLETED; unit tests updated | **live since 20:12 IST** |
| D1 "annotate for paper" | with the paper pipeline on, the strategy-validation gate records "no validated strategy" on the decision instead of blocking it | launcher `pipeline_env` | worker environment shows the gate set to annotate | **live since 20:12 IST** |
| Paper pipeline | evaluation, decisions, Telegram candidates, paper orders, trade management and learning on; paper only | launcher `pipeline on` (recorded with your approval) | worker and API environment checked; live trading false | **live since 20:12 IST** |
| D22 "you pick it" | on an active scanner candidate on an index, Research shows **Choose a contract**: only options the latest option-data press quoted, bought in the setup's direction (call for bullish, put for bearish); you type the premium entry, stop and one to three targets; the mandatory stop-loss rule applies; a NEW candidate is created and the index candidate is superseded, with an audit row | `packages/opportunity/src/contractChoice.ts`, `insertChosenContractCandidate`, `apps/api/src/contractChoiceApi.ts`, `ChooseContract.tsx` | 7 rules; real database: only quoted calls offered, invalid stop refused, new candidate with the contract and your levels, parent superseded, audit row, a second choice refused, and **the risk engine sized the new candidate (lots > 0) where the index had no terms**; 4 panel tests; browser specs 86 + 48 in Chrome | **live since 20:36 IST** (restart approved). Futures are not offered yet: the candidate, research and paper-pricing models carry options only |
| API price source | marks, manual exits and stop moves from the API read the same re-read price and option files as the worker | launcher `feed_env api` | unit-tested earlier (`apiPriceSource`); API environment checked after the restart | **live since 20:36 IST** |

**What still stands between the instance and a real end-to-end run**, in order: (1) ~~a restart to bring D22 and the API price source~~ done 20:36 IST; (2) you: Open a paper account, capital and first policy (Capital & Risk); (3) you as administrator: NIFTY and BANKNIFTY option terms and an NFO options fee schedule, from the official documents (`POSITION_SIZING.md` section 10); (4) in market hours: Kite sign-in, both refresh buttons, Scan now; on a candidate, Choose a contract; approve the decision; press Refresh option data so the paper order fills on a quote under 60 seconds old (decision D23: your feed refreshes only when you press, so fills and exits follow your presses). Workflow A additionally needs a real Telegram channel message.

**Found and fixed while running the product this evening**
1. **No trader could ever have a trading account.** Nothing in the product created one; the trader on `localhost:3300` has none, so capital, policy, sizing, approval and paper trading were all impossible for them. New: **Open a paper account** on Capital & Risk (`POST /accounts`): one paper account per trader, its PAPER permission (the database refuses any live mode) and an audit row in one transaction. Tested on the real database (isolation, idempotent repeat, refused fields) and in the browser.
2. **The challenger could never run for a scanner candidate**, because it waited for Signal Integrity, which you decided (D17b) is not required for such a candidate. It now treats an agent waived for that run as a soft dependency; a required agent still blocks it. 3 tests.
3. **The "Saved" confirmation on Capital & Risk vanished** the moment the new version loaded. The screen now keeps it.
4. **The paper pipeline had no switch.** New launcher command `pipeline [status | on --reason | off --reason]` (paper stages only; recorded with when, who and why; takes effect at the next `up`). It is OFF on `localhost:3300`; the status line now says so.

**Exactly what you must do or decide for a real end to end**
1. **On `localhost:3300`, as the trader:** Capital & Risk → Open a paper account → set capital and a first policy (live after the next approved restart; the account button is not in the running build yet).
2. **As administrator:** Platform Datasets → sizing terms and fee schedules, from the official documents listed in `POSITION_SIZING.md` section 10.
3. **Decisions:** D18 (research completeness), D22 (contract selection, Workflow B), D1 (validation gate), D23 / `pipeline on` (paper stages on the instance).
4. **In market hours:** sign in to Kite, press both refresh buttons, then Scan now; or let a Telegram channel message arrive.

## 0b. Trader-first experience (19 November 2026, owner's "Trader-first UX transformation")

| Item | State | Evidence |
|---|---|---|
| Navigation: Home + Opportunities, Research, Approval Center, Paper Trading, Portfolio, Performance, Settings; the Research workspace (14 advanced screens) folded below; ADMIN: Platform overview, Research, Admin | built (repository) | registry and shell tests; browser: `traderJourney.spec.ts` (rail order, fold, phone bar) and the updated roles, control, insights, strategies specs (section 7) |
| Home: market status (by the clock, labelled), paper capital, opportunities today, pending approvals, open positions, realised result, recent activity; one first step when there is no paper account | built | `home.test.tsx` |
| Settings: account, paper capital, risk limits, data connections, each with its next action | built | `home.test.tsx`; browser `traderJourney.spec.ts` (with accessibility scan) |
| Research: plain summary first (verdict in words, why found, contract, levels, market context, supporting, against, missing evidence with reasons); the agent table, coverage and provenance under "Technical details" | built | research tests; the repeated "evidence, not approval" banner and the duplicate "incomplete" notice removed |
| Opportunities: plain title, the reading banner removed (a PROPOSALS tag says "not a recommendation"), the scanner folded | built | desk tests; browser `screens.spec.ts` |
| Contract choice from the Research page (D22) in the browser | built | `traderJourney.spec.ts`: a wrong stop refused in words by the server, the right one creates a new candidate; no approval, no order; Telegram and contract-naming candidates offer no choice; an extra field refused by the relay |
| Home safety line ("paper trading only") | visible in the header, not folded under "About this page" | `screens.spec.ts` |
| Not done in this pass | — | Approval Center, Paper Trading, Portfolio and Performance kept as they are (already compact); "today's P&L" has no server figure (Home shows the realised result since the account opened, labelled); reward-to-risk is not computed in the browser (lint rule) and is shown on the decision |
| `localhost:3300` | **live since 22:10 IST, 19 Nov** (your approval: `build-frontend` + `up`; no migration, 71 of 71; fingerprint before and after: accounts, users, sessions, schema and migrations unchanged; only process heartbeats and the build stamp differ) | `twins-local.sh status`: API ok, paper, live trading false, scheduler off |

**Workflow B end to end with contract choice, on fixtures:** new demonstration chain (`masterWorkflow.test.ts`, 12 / 12): an index candidate → the person's chosen SENSEX 82000 CE with premium levels → research (SUPPLIED package) → sized on the option (16 lots) → QUALIFIED → refused before approval → approved → PAPER fill on the premium (not the index level) → target, tightened stop, close → outcome attributed to the chosen contract's candidate, INDEPENDENT, no channel → learning ingested it.

## 0c. Two workspaces, trader management and distribution (19 November 2026, owner directive "Complete product transformation"; decisions D25 to D28 in `PRODUCT_COMPLETION_LEDGER_2026-11-19.md`)

| Item | State | Evidence | On `localhost:3300` |
|---|---|---|---|
| Server-side role split (D25): Quant Lab, discovery by hand, AI, news, experts, marketplace and signal-source panels are the administrator's; a trader connects only their own broker; an administrator still has no trading data | built | unit (role parity, admin restrictions, hostile sweep of every route for both roles); integration (AI, news, Telegram/FRED, experts, control plane, contract choice) | **no** (needs a restart; see section 8) |
| Super-admin (D28): only the platform owner manages administrators (service and SQL doors) | built | unit; integration under the real database roles | **no** (needs migration 0071) |
| Feed co-holder (D26): the owner's administrator account may use the owner's own market feed | built | unit | **no** (needs `feed-coholders` and a restart) |
| Trader management: create, suspend, reactivate, per-trader policy (what they receive, ceilings on their own limits, paper permission), audited | built | integration on PostgreSQL (doors, append-only, row-level isolation); browser (`traderJourney.spec.ts`) | **no** (needs migration 0071) |
| Distribution (D27): one recorded decision per (candidate, trader) before sizing; withheld = never evaluated; default "all" keeps today's behaviour | built | unit rule; integration: the real evaluation cycle end to end | **no** (needs migration 0071) |
| Trader workspace: Home, Signals, Trading, Portfolio, Performance, Settings | built | frontend unit; browser | **no** |
| Administrator workspace: grouped rail; Trader Management and Distribution screens | built | frontend unit; browser | **no** |
| Backtest run chart (Lightweight Charts 5.2.1, Apache-2.0, attribution kept) | built | browser (renders, provenance, attribution, accessibility at six widths) | **no** |
| Trader groups (D29): create, members, one policy for every member | built | integration on PostgreSQL; browser | **no** (needs migration 0072) |
| Invitations (D30): one-time link, the trader's own password, accepted once | built | unit; integration; browser end to end (link to first sign-in) | **no** (needs migration 0072) |
| Chart indicators, levels and timeframes (server-side) | built | unit; browser with accessibility at six widths | **no** |
| OpenRouter sign-in (OAuth PKCE, D31) | built | unit; integration with the provider faked | **no**; never tried against openrouter.ai |
| Historical signal intelligence (D32): models learned from replayed channel histories (chronological train / validation / out-of-sample, fingerprints, channel x strategy x regime), published by the administrator to the historical-pattern research agent | built | unit; integration on PostgreSQL (74 migrations); browser with accessibility at six widths | **no** (needs migration 0073, a real channel export, a completed replay, then `TWINS_AGENT_HISTORICAL_PATTERN_PROVIDER` / `_OUTCOME_PROVIDER` set to the published files and a restart) |
| Chart drawing tools: trend lines and horizontal levels on the backtest chart (kept while the page is open) | built | browser at six widths, both themes | **no** |
| NSE and BSE official feeds in the news catalogue (host-allow-listed, admin approval) | built | unit | **no** (code not deployed); real collection needs a feed URL and your approval |
| WhatsApp: own chat exports (converted in the browser) and the Cloud API provider (connection test, signed webhooks) | built | unit; browser | **no**; Cloud API activation BLOCKED (Meta account, number, public webhook) |
| Quant Lab: run comparison, report and trade downloads | built | unit; browser | **no** |
| Portfolio: unrealised result of marked open positions (server-side) | built | unit; type check | **no** |
| Account: change your own password (other devices signed out) | built | unit; browser end to end | **no** |
| Market regime per instrument from the feed snapshot (G-16) | built | unit; contract; browser with accessibility | **no**; needs an OHLC snapshot from your feed |
| Audit Trail shows the audit-chain verifier's last result | built | unit; relay | **no**; needs the verifier writing to the status folder |
| Backup and restore drill on this host; load smoke; dependency audit | verified | integration (backup, load); `npm audit`: 0 production vulnerabilities | — |
| D33: a trader reads shared intelligence only through distribution (server-enforced; candidate detail and research only when distributed to them) | built | unit; integration on PostgreSQL; browser | **no** (code not deployed) |
| Telegram channels screen (claims, pipeline, history comparison, candidates, score tables) | built | unit; browser with accessibility | **no**; real channels need the bot's messages on your instance |
| Invitation e-mails, live-trading eligibility per trader, saved drawings | **not built** | no mail provider; live trading deferred to last; saving drawings needs per-user chart state (a table) | — |

## 0d. Secure onboarding (20 November 2026, owner directive "Secure authentication, admin registration & trader invitation system"; D34-D40, `AUTH_ONBOARDING_2026-11-20.md`). **Deployed to `localhost:3300` at 15:52 IST 20 Nov.**

| Item | Built | Tested | Integration verified (real PostgreSQL, real roles) | Browser verified | On `localhost:3300` |
|---|---|---|---|---|---|
| One-time first-run setup (operator code, SUPER_ADMIN, closed for good) | yes | yes | yes | stub and **real stack** | yes (closed there: an administrator exists) |
| Administrator invitations (SUPER_ADMIN only) | yes | yes | yes | stub and **real stack** | yes |
| Trader invitations: Trader ID + one-time code, expiry, regenerate, revoke, optional e-mail | yes | yes | yes | stub and **real stack** | yes |
| Registration with e-mail verification, single atomic redemption, 10-attempt lock | yes | yes | yes (8 concurrent completions: 1 account) | stub and **real stack** | yes |
| Password recovery; sign out everywhere else; administrator ends sessions | yes | yes | yes | stub and **real stack** | yes |
| Dashboard: active / pending / expired / revoked / suspended; permissions; capital and risk ceilings | yes | yes | capital ceiling: inside the real evaluation cycle | stub | yes |
| E-mail delivery: outbox (local) | yes | yes | yes | **real stack** (outbox) | yes (`~/.twins-local/local/outbox`) |
| E-mail delivery: SMTP provider | yes | unit (local test server) | — | — | **credential blocked** (an SMTP account) |

## 0e. Correct account registration and sign-in (20 November 2026, owner directive "Correct Account Registration & Authentication Flow"; D41-D47, `ACCOUNT_REQUESTS_2026-11-20.md`). **Deployed to `localhost:3300` at 14:08 UTC (19:38 IST) 20 Nov.**

| Item | Built | Tested | Integration verified (real PostgreSQL, real roles) | Browser verified | On `localhost:3300` |
|---|---|---|---|---|---|
| Admin IDs for every administrator (backfilled) | yes | yes | yes (upgrade of a populated 0074 database) | stub and real stack (pending final run) | yes (applied 14:08 UTC) |
| Trader request: Admin ID, Name, Email → that administrator's queue only; nothing active, no credentials | yes | yes | yes | stub and real stack | yes |
| Approve: account + unique Trader ID + Access Code, e-mailed, hash only stored, decided once (8 concurrent approvals: 1 account) | yes | yes | yes | stub and real stack | yes |
| Reject with reason: nothing created; notice e-mailed | yes | yes | yes | stub | yes |
| Trader sign-in with Admin ID + Trader ID + Access Code; another administrator's Admin ID fails; lockout per Trader ID | yes | yes | yes | stub and real stack | yes |
| New Access Code: old code dead, sessions ended, password path closed | yes | yes | yes | stub and real stack | yes |
| Ownership: an administrator manages only their own traders (owner: all) | yes | yes | yes | stub | yes |
| Administrator request: Name, Email, Password + Confirm (12+), e-mail code; owner approves, or pre-authorized e-mail is active at once; never a platform owner | yes | yes | yes | stub and real stack | yes |
| Password policy 12 for new/changed passwords; existing hashes untouched | yes | yes | yes | stub | yes |
| D47: e-mail + password for administrators only (database credential lookup and service); no trader created with a password; no reset link for a trader; pre-0075 traders sign in only after "Issue Access Code" | yes | yes | yes (incl. a pre-0075 trader with a valid stored hash) | stub | yes |
| Delivery with SMTP (local test SMTP server), the local outbox (real files), a refusing SMTP server, and e-mail off | yes | yes | yes | stub (outbox) and real stack (outbox) | yes |
| 0075 rehearsed on a fresh backup of the instance (restore, migrate, every table compared) | — | — | yes (real data copy) | — | applied 14:08 UTC |
| Honest delivery wording (SMTP / local outbox "NOT reached the inbox" / none) | yes | yes | yes | stub and real stack | yes |
| Fixed: adding a trader to a group never worked on the real backend (`userId` body refused); now `memberId` | yes | yes | yes | stub | yes |
| D48 (20 Nov incident, `ACCOUNT_REQUESTS_2026-11-20.md` section 9): an unverified request never locks an address (a new administrator request replaces it; a dead code never blocks a trader request); migration 0076 | yes | yes | yes (incl. upgrade of a populated 0075 database; full suite 1 801 / 0 / 37) | stub and real stack | yes (applied 16:44 UTC 20 Nov) |
| D48: honest public pages when e-mail only reaches the local outbox (`emailOutbox`); "E-mail confirmed: waiting for approval … not active yet"; administrator sign-in says approval comes first | yes | yes | yes | stub (outbox and SMTP) and real stack (outbox) | yes (16:44 UTC 20 Nov) |
| 0076 rehearsed on a fresh backup of the instance (`twins-local-20261120T161127Z.dump`; every table compared, door grants compared) | — | — | yes (real data copy) | — | applied 16:44 UTC |

## 0f. OpenRouter central AI infrastructure (20 November 2026, owner directive "TWINS — OPENROUTER CENTRAL AI INFRASTRUCTURE"; D49, `OPENROUTER_AI_GATEWAY_2026-11-20.md`). **Deployed to `localhost:3300` at 20:39 UTC 20 Nov (owner: "Yes, deploy 0077"; 78 of 78; verify-db passed; rollback backup `twins-local-20261120T203731Z.dump`).** The live OpenRouter connection belongs to an administrator who is not the platform owner, so the gateway reports "not connected" until that is settled (owner's decision).

| Item | Built | Tested | Integration verified (real PostgreSQL, real roles) | Browser verified | On `localhost:3300` |
|---|---|---|---|---|---|
| ONE OpenRouter connection: the platform owner's hub connection (D31 sign-in or key), a second one and other administrators refused; direct OpenAI / Anthropic retired | yes | yes | yes | stub | deployed; **no platform-owner connection yet** (the existing one is another administrator's) |
| Gateway door: any administrator's AI request reaches THE sealed key; key never shown, logged or stored in clear | yes | yes | yes (runtime role) | stub | deployed |
| Dynamic model registry from OpenRouter's public list; prices per million; free variants excluded; stale prices refused; lazy periodic refresh | yes | yes | yes | stub | deployed |
| Owner-approved models only; directive families recommended (not price-only) and applied in one action | yes | yes | yes | stub | deployed |
| Central router: classified failures, one retry on rate limit, approved fallback, STOP on key/credits/input, timeouts, idempotency, actual model and provider recorded | yes | yes | yes | — | deployed |
| Quality escalation as its own budgeted, linked run; invalid output never accepted; evidence association | yes | yes | yes | stub | deployed |
| Budget policy $10 = $9 inference + $1 fee/tax reserve; $2.25/week; $0.30/day; $0.02 / $0.05 per request; per-agent allowances; in-flight limit; 50/75/90/100 % alerts; monthly hard stop | yes | yes | yes (12 racing reservations: exactly 4 fit; resets at day/week/month boundaries) | stub | deployed |
| TWINS agents: Telegram extraction (proposal beside the deterministic parser), signal and news classification, news summary + entities, sentiment, research synthesis, challenger, options, learning, admin assistant | yes | yes | yes (no signal, decision, risk event, order or position created) | stub | deployed |
| AI gateway page: overview, models, routing, spending (analytics, minimal chart, budget form), monitoring (health, history, errors) | yes | yes | — | stub (phone + accessibility) | deployed |
| Migration 0077 rehearsed on a restored copy of the instance's data (every table compared, grants compared), twice (16:44 and 20:37 UTC backups) | — | — | yes (real data copy) | — | applied 20:39 UTC 20 Nov |
| Real OpenRouter connectivity and a real paid completion | — | — | **not verified** (no call made, no credit spent) | — | owner's first connection |

## 0g. TWINS internal AI budget management (20 November 2026, owner directive "TWINS — INTERNAL AI BUDGET MANAGEMENT"; D50, `AI_INTERNAL_BUDGET_2026-11-20.md`). **Complete and verified locally (final runs: integration 1 814 passed / 0 failed / 57 skipped; root unit 5 181 / 0; frontend 718 / 0; Playwright 1 141 / 0 + 17 / 0 on the final build); migration 0078 rehearsed twice on a restored copy of the live data. **Deployed to `localhost:3300` at 23:29 UTC 20 Nov (owner: "Deploy, keep $10"; 79 of 79; verify-db passed; rollback backup `twins-local-20261120T232802Z.dump`). Not committed.**

| Item | Built | Tested | Integration verified (real PostgreSQL, real roles) | Browser verified | On `localhost:3300` |
|---|---|---|---|---|---|
| TWINS owns the budget: $10 a month, warning 70 %, critical 90 %, hard limit 100 %, calendar month (UTC), USD; configurable by the platform owner; OpenRouter's key limit no longer required | yes | yes | yes | stub | deployed |
| Enforcement order in the database: pause, agent, month (+ month-scoped override), week, day, task, agent cap, request ceiling, in flight; only a fresh reservation calls OpenRouter | yes | yes | yes (8 racing requests for 3: exactly 3 sent) | stub | deployed |
| Pause / resume; month-scoped override; per-agent switches and caps; budget history | yes | yes | yes | stub | deployed |
| Spend tracking: cached tokens, OpenRouter generation id, agent; one billing row per attempt (unique); estimate -> actual reconciliation via GET /generation | yes | yes | yes (offline fake) | stub | deployed; **real GET /generation not exercised** |
| Balanced routing: escalation skipped from the critical level on | yes | yes | yes | — | deployed |
| AI control centre: Budget tab, cost per agent and task, check with OpenRouter | yes | yes | — | stub (phone + accessibility) | deployed |
| Month-boundary accounting: a request counts in the month it was reserved in (settled, failed, released or reconciled later), never in two months; the new month's limit ignores last month's outstanding reservations; overrides are per month | yes (existing behaviour, documented) | yes | yes (5 boundary tests) | — | deployed |
| Migration 0078 rehearsed on a restored copy of the live data (every table, grants) | — | — | yes (real data copy) | — | applied 23:29 UTC 20 Nov |

## 0h. Web Intelligence: self-hosted Crawlee (20 November 2026, owner directive "TWINS Integration Hub — Advanced Self-Hosted Crawlee Architecture"; ADR-025, `WEB_INTELLIGENCE_CRAWLEE_2026-11-20.md`). **Built and verified on test databases and local fixture sites (final runs 21 Nov, all re-run after `playwright` was added: integration 1 825 passed / 0 failed / 57 skipped on a fresh database; root unit 5 211 / 0; frontend 729 / 0; Playwright 1 145 / 0); migration 0079 DEPLOYED to `localhost:3300` on 21 Nov at 06:29 UTC (owner: "Yes, deploy 0079"; 80 of 80; rollback backup `twins-local-20261121T062732Z.dump`); crawling OFF; nothing committed.** Phase 2 website governance (migration 0080) DEPLOYED 21 Nov 11:38 UTC (81 of 81; rollback backup `twins-local-20261121T113722Z.dump`). No real website has been crawled.

| Item | Built | Tested | Integration verified (real PostgreSQL, real roles) | Browser verified | On `localhost:3300` |
|---|---|---|---|---|---|
| Website = Integration Hub connection (`web-crawler`); enable needs the website-terms approval AND approved rules | yes | yes | yes | stub | deployed 21 Nov (code and schema); one website added 21 Nov 08:16 UTC (test not passed, terms not requested); crawling off |
| Extraction rules: form + JSON, server validation, live preview, versions (immutable, DRAFT → APPROVED by an administrator, previous SUPERSEDED), baseline from the preview | yes | yes | yes | stub | deployed 21 Nov (code and schema); one website added 21 Nov 08:16 UTC (test not passed, terms not requested); crawling off |
| Crawlee engine: HTTP (CheerioCrawler) and browser (PlaywrightCrawler, installed Chrome); discovery by listing links, listing items, feed, sitemap | yes | yes (fixture site on 127.0.0.1) | yes (HTTP) | — | deployed 21 Nov (code and schema); one website added 21 Nov 08:16 UTC (test not passed, terms not requested); crawling off |
| Durable crawl jobs (outbox pattern): lease, retries with backoff + jitter, DEAD_LETTER, retry now, cancel, replay, lease recovery, scheduling, one open job per source | yes | yes | yes | stub | deployed 21 Nov (code and schema); one website added 21 Nov 08:16 UTC (test not passed, terms not requested); crawling off |
| Evidence through the existing ledger (`ingestNewsItems` → `news_evidence`), runs / links / errors in the existing 0051 tables; per-fetch provenance (URL, times, hashes, rule + extractor version, status) | yes | yes | yes | stub | deployed 21 Nov (code and schema); one website added 21 Nov 08:16 UTC (test not passed, terms not requested); crawling off |
| Incremental crawling: conditional GET, content hashes, recheck window; a page changed after it became evidence is recorded, evidence untouched | yes | yes | yes | — | deployed 21 Nov (code and schema); one website added 21 Nov 08:16 UTC (test not passed, terms not requested); crawling off |
| Structure change / extraction failure detection → HOLD (scheduling stops; approved rules never changed); resume by an administrator | yes | yes | yes | stub | deployed 21 Nov (code and schema); one website added 21 Nov 08:16 UTC (test not passed, terms not requested); crawling off |
| Egress: allowlist, https:443, pinned DNS, redirect re-checks, byte caps; robots.txt (fail closed), Crawl-delay; CAPTCHA / 401 / 403 stop; browser traffic through a policy proxy | yes | yes | yes (HTTP) | — | deployed 21 Nov (code and schema); one website added 21 Nov 08:16 UTC (test not passed, terms not requested); crawling off |
| Monitoring: health (30 days), job history, queue counts, per-crawl pages and resource usage | yes | yes | yes | stub | deployed 21 Nov (code and schema); one website added 21 Nov 08:16 UTC (test not passed, terms not requested); crawling off |
| Website terms approval in the hub (Phase 1, 21 Nov): every setup step shows its action; the request names the terms page and records which website it is for; approving needs a confirmation and a note; an approval counts only for that website (a change of website revokes it); the test says which check failed; the admin queue shows the website | yes | yes (unit 5 216, frontend 734) | yes (integration 1 827 / 0 / 57 on a fresh database) | yes (Playwright 1 146 / 0) | **deployed 21 Nov 09:50 UTC** (no migration; rollback backup `twins-local-20261121T094952Z.dump`; `verify-db` all passed; live structure unchanged). Gaps: decision columns not guarded since 0051 and a revocation overwrites the approver on the row (both need a migration); rules not bound to the website (`WEB_INTELLIGENCE_CRAWLEE_2026-11-20.md` §7) |
| Website governance (Phase 2, 21 Nov, migration 0080, ADR-026): decisions and revocations written once by the database (approver kept after a revocation, who revoked, when and why); only permitted transitions; database-written audit rows; owner-controlled second-administrator policy (default ON; only the platform owner changes it, with a reason, every version kept); extraction rules bound to the website (a change of website revokes the terms and invalidates the rules; API and worker refuse stale rules; `RULES_STALE`); admin review of rules and terms with outdated and blocked flags, decision history | yes | yes (unit 5 216, frontend 740) | yes (integration 1 836 / 2 timeouts / 57 on a fresh database, the 2 timed-out unrelated files then 14 / 14; audit chains verified) | yes (Playwright 1 147 / 0) | **deployed 21 Nov 11:38 UTC** (81 of 81; rollback backup `twins-local-20261121T113722Z.dump`; `verify-db` all passed; live delta identical to the rehearsal, `MIGRATION_0080_REHEARSAL_2026-11-21.md`); crawling off |
| Phase 2.1 (21 Nov, migration 0081, ADR-027): reviewed terms text kept with its SHA-256 (database-verified), source URL, version, review time and recorder, required by the database for every website terms approval; no website contact (test, preview, proposal, crawl) before the terms are approved with evidence, every refusal audited; privileged changes to governance objects recorded in the hash-chained trail and alerted (event triggers ALWAYS), a reviewed baseline checked by the worker every minute and by `verify-db`, external log anchors; historical approvers never guessed (`decided_by_source`) | yes | yes (unit 5 216, frontend 741) | yes (integration 1 841 / 0 / 57 on a clean database; audit chains verified) | yes (Playwright 1 144 + 1 flaky AI-budget assertion, 6 / 6 on re-run) | **deployed 21 Nov 13:17 UTC** (82 of 82; rollback backup `twins-local-20261121T131608Z.dump`; `verify-db` 47 / 47; live delta identical to the rehearsal, `MIGRATION_0081_REHEARSAL_2026-11-21.md`); crawling off. A database superuser can still disable the protections: detected (integrity check, alerts, external anchors), not prevented |
| Phase 3 (21 Nov, no migration, ADR-028): source register (PIB / SEBI / RBI reviewed; PIB refuses TWINS's crawler, SEBI needs an e-mailed permission, RBI not permitted); annotation of new evidence with the existing entity layer; declared date formats; the ledger exported to the News agent's file with OFFICIAL / CORROBORATED / UNVERIFIED reliability and no inferred sentiment (collected content cannot support or stop a trade); per-domain crawl serialisation and failure back-off; evidence class shown in the Hub | yes | yes (unit 5 228, frontend 742) | yes (integration 1 846 / 0 / 57 on a clean database) | partly: a component test of the Hub's evidence-class line (jsdom); NO Playwright test exercises a Phase 3 feature (the full Playwright run, 1 147 / 0, shows only that nothing regressed; Phase 3.1 audit correction) | **deployed 21 Nov 14:33 UTC** (code only; backup `twins-local-20261121T143238Z.dump`; `verify-db` 47 / 47; built-in reference seeded). **No real source collected**: PIB's robots.txt refuses the crawler (403); SEBI needs the owner's permission e-mail |
| Phase 3.1 gap closure (21 Nov, migration 0082, ADR-029; `PHASE3_1_GAP_CLOSURE_2026-11-21.md`): unverified items can no longer caution through volume or dating; evidence ledger immutable and entity registry append-only in the database (runtime roles and owner); atomic annotation, API failures recorded (`ANNOTATION_FAILED`), backfill skips ambiguous rows; one crawl per website across worker processes (advisory lock, `DOMAIN_BUSY`); written review required to lift a hold; exporter role check always on; exporter schedule and News-agent connection built but OFF (`ledger-export`) | yes | yes (unit 5 238, frontend 742) | yes (integration 1 857 / 0 / 57 on a fresh database) | yes (Playwright 1 148 / 0; evidence-class line and required resume review tested in the browser) | **deployed 21 Nov 15:53 UTC** (owner "Yes, deploy 0082"; 83 of 83; backup `twins-local-20261121T155306Z.dump`; live delta = rehearsed delta; `verify-db` 57 / 57; audit chain 716 ok; integrity 73 / 73, no alert); crawling and `ledger-export` OFF. Still open: real data (your SEBI e-mail or PIB allowance), second administrator for a hold, publisher name, per-item class |
| Data platform (21 Nov, migration 0083, ADR-030; `DATA_PLATFORM_2026-11-21.md`): Telegram channel registry in the Hub (SIGNAL or NEWS per channel, verify through the capture client's control channel, pause / resume / disconnect / remove, bounded history import, per-channel figures; database-enforced: never deleted, purpose and chat id fixed); NEWS channels go to the evidence ledger (t.me reference, versions for edits, UNVERIFIED, annotated), never to the signal parser; registry intake gate in API and worker; Source monitoring screen; capture launcher (`telegram-capture`), internal-network egress with a Telegram-only proxy; source register (Federal Reserve and NSE AVAILABLE; PIB, SEBI, RBI, Moneycontrol not) | yes | yes (unit 5 249, frontend 748, Python 111 + proxy 5) | yes (integration 1 869 / 0 / 57 on a fresh database; Telegram end to end 12 / 12; full-stack runtime check: real API, worker, Redis, web relay, capture client modules; only Telegram simulated) | yes (Playwright 1 151 / 0) | **deployed 21 Nov 19:37 UTC** (84 of 84; backup `twins-local-20261121T193716Z.dump`, restore-checked; live delta = rehearsed delta; `verify-db` 57 / 57; chain 724 ok; integrity 73 / 73; no alert). **Real data**: Federal Reserve RSS, 20 items, on the test database only. **Not real on :3300 yet**: no channel, no Telegram message (needs your Telegram API credentials and login), no feed connected. Crawling, ledger export, live trading OFF |
| Source lifecycle for RSS / Atom and websites (21 Nov, migration 0084, ADR-031; `SOURCE_LIFECYCLE_2026-11-21.md`): every feed answer classified (redirect read, never followed; web page; empty; time without a zone); a test is never data received; one derived lifecycle per connection (state, reason, next action, each stage); access status gates approval and activation (RBI, SEBI, PIB, Moneycontrol blocked); collections record HTTP status, classification, validators and Retry-After (conditional requests, Retry-After honoured); declared publisher time zone at approval; Hub: Connected / Verified / Active / Waiting for approval / Waiting for data / Blocked by provider / Needs attention | yes | yes (unit 5 269, frontend 769) | yes (integration 1 871 + 9 re-run / 57 skipped on a clean database) | yes (Playwright 1 152 + 2 fixed and re-run in 85 / 85 Hub specs; every lifecycle state in the browser) | **deployed 21 Nov 22:48 UTC** (85 of 85; backup `twins-local-20261121T224713Z.dump`; live delta = rehearsed; verify-db 57 / 57; chain 785 ok; integrity 73 / 73). Nothing approved or turned on. Not done: scheduled feed collection; new version of an updated article under the same address |
| Moneycontrol (Part E of Phase 2) | — | live connection test once (10:04 UTC): robots.txt refused (HTTP 403 at the site's edge), stopped before the start page | — | terms read in a browser | **STOP, not approved**: its Terms of Use prohibit automated collection without written permission (`MONEYCONTROL_TERMS_REVIEW_2026-11-21.md`); connection off, no terms request, no rules; no preview (Part F not run) |
| Migration 0079 upgrade on a populated scratch database (every existing row and grant unchanged) | — | — | yes (synthetic data) | — | **rehearsed 21 Nov on a restored copy of the live data** (`MIGRATION_0079_REHEARSAL_2026-11-21.md`: additive only, existing rows and grants identical, +7 `ddl.*` audit rows, `verify-db` 45/45 on the copy); **deployed 21 Nov 06:29 UTC**: live before → after identical to the rehearsed delta, `verify-db` all passed on live (section 7 of that record) |

**Needs you:** (1) ~~approval to deploy 0079~~ done 21 Nov 06:29 UTC; (2) ~~add `playwright@1.65.0`~~ done 21 Nov (no browser downloaded; browser mode proven through the engine's own import); (2b) ~~deploy Phase 1 of website terms approval~~ done 21 Nov 09:50 UTC; your two decisions: may one administrator approve their own website's terms and rules, and may a preview fetch a site before its terms are approved; (3) `twins-local.sh web-crawl on --reason "…"` when you want crawling to run; (4) the first real website, whose terms allow automated collection; (5) Phase 2 (0080) DONE 21 Nov 11:38 UTC; Phase 2.1 (0081) DONE 21 Nov 13:17 UTC. Yours: **Moneycontrol** — its terms prohibit automated collection: obtain written permission from the publisher or disconnect it (nothing was requested or approved); the **second-administrator policy** is ON, so another active administrator must approve your website's terms and rules, or you switch it off on News Source Approvals with a reason (recorded).

## 0i. Trader Management completion and the complete product audit (24 November 2026, owner directive "TWINS — Complete Product Audit, Premium UI/UX Redesign & Full-Stack Completion"; D51, ADR-032, migration 0085; report `COMPLETE_PRODUCT_AUDIT_AND_REDESIGN.md`). **DEPLOYED to `localhost:3180` on 25 Nov 2026 at 03:29 UTC on the owner's yes ("Yes, deploy it"): migration 0085 (86 of 86), API, worker and the v6 web app with D51–D53. Backup `twins-local-20261125T032654Z.dump`; rehearsed on a restored scratch copy first; `verify-db` 58 PASS. Nothing committed. Details: report §0.0.**

| Item | Built | Tested | Integration verified (real PostgreSQL, real roles) | Browser verified (stub) | On `localhost:3180` |
|---|---|---|---|---|---|
| Create a trader (details, permissions and limits, review; Trader ID shown, Access Code e-mailed only) | ✔ | ✔ | ✔ `traderManagementD51.test.ts` | ✔ D51 journeys | ✔ since 25 Nov |
| Revoke an Access Code without a replacement; disable (revoke, then suspend) | ✔ | ✔ | ✔ | ✔ | ✔ since 25 Nov |
| Correct a trader's name; trader activity history; recent onboarding / Access Code activity | ✔ | ✔ | ✔ | ✔ | ✔ since 25 Nov |
| Trader list: search, sign-in filter, sorting, show more; six key figures | ✔ | ✔ | n/a | ✔ | ✔ since 25 Nov |
| Sign-in page: where each value comes from; show / hide for the Access Code and the password | ✔ | ✔ | n/a | ✔ (auth, onboarding specs) | ✔ since 25 Nov |

Real-stack evidence (25 Nov): `frontend/e2e-real/trader-management.real.spec.ts` **6/6** and `onboarding.real.spec.ts` **4/4** on a throwaway verification instance. There, the launcher's real migrator applied 0085 (86 of 86), and the repository build was served against the real API. Every D51 workflow passed, including another administrator's refusals. No Access Code appeared in the page, any administrator response, the instance's logs or the audit trail. Final run totals are in `COMPLETE_PRODUCT_AUDIT_AND_REDESIGN.md` §12.

## 0j. Full-platform audit (25 November 2026, 22:20–23:10 UTC; repository only)

Read-only evidence from :3180 (SELECT-only queries, launcher status, live logs) plus this session's test runs. It **supersedes section 0's "no real channel message has arrived"** (true on 19 Nov, no longer):

| Item | State now | Evidence |
|---|---|---|
| Telegram capture (TDLib) | **REAL_DATA_VERIFIED; RUNNING again since 25 Nov 23:42 UTC** (owner: "Yes, start it"; it had been stopped since 22 Nov 21:19 UTC) | 3 channels verified 21 Nov; 53 real messages now (31 SIGNAL history; 22 live, 15 of them caught up at the restart); every new claim again stopped for true reasons (no expiry, stop-loss basis, no contract master or premium data); 0 decisions |
| Workflow A on real data | reached research and risk; **every claim stopped for a true reason** | 1 signal, 11 option claims (none approvable), 12 stop-loss validations, 24 risk decisions all PENDING (stop-loss ambiguous 9 / invalid 2 / missing 1; source intelligence unavailable), 12 research runs: signal-integrity and instrument-verification BLOCKING (no expiry in 11 option claims), challenger SKIPPED |
| Telegram NEWS | 7 evidence rows (UNVERIFIED, versioned); **no event type, relevance or entity** | `news_evidence` 7, `news_events` 7 with empty type, 0 entity links |
| Kite | real data 19 Nov; **token expired 20 Nov 00:30 UTC**; feed six days old | instance `auth_state=EXPIRED`; 13 hub checks STALE |
| Decisions, approvals, paper orders, outcomes, AI runs | **0 each** | table counts |
| Scheduler | not running, by design | launcher status |
| New in the repository | provider **dependency map** in the Integration Hub (`readiness.ts` + panel); **Kite read-only profile and funds snapshot** (holdings/positions parsers only: the package's no-order guard keeps portfolio paths out of `packages/kite`); **ten-trader isolation test** (10 traders, 90 pairs, real API role) | unit 5 302/5 302, frontend 786/786, integration 1 898/0/57 (includes ten-trader 9/9), audit chains 32/32, hub browser 18/18, typecheck and lint clean |
| Deployed | **the dependency map, 25 Nov 23:45 UTC on your yes** (no migration; backup `twins-local-20261125T234432Z.dump`, restore-checked; rollback build `frontend.before-depmap-20261125T234432Z`; `verify-db` 58 PASS; routes 401; logs clean; sessions and data unchanged). Not committed | `FULL_PLATFORM_AUDIT.md` §7 |

Owner's next steps, in order: ~~start the capture client~~ (done 23:42 UTC); Kite sign-in in market hours; instrument terms and fees; the trader's Access Code; a channel replay for source intelligence; D19, D23. Ranked gaps: `MISSING_CAPABILITIES_ROADMAP.md`.

## 0k. Final end-to-end completion mission (26 November 2026; repository only)

| Item | State | Evidence |
|---|---|---|
| Live state reconciled | capture running (READY, 3 channels), 53 messages, 54 intake jobs completed, 0 decisions / paper orders / AI runs; Kite expired | `FINAL_LIVE_STATE_REPORT.md` |
| **Found on real data: unapproved Yahoo Finance calls** | 2 failed `market_bars` jobs (21 Nov, 25 Nov) from the equity-signal path; **fixed in the repository** (`TWINS_SIGNAL_MARKET_REFRESH`, default off) | `jobs`; `tests/unit/worker/marketRefresh.test.ts`, `optionsClaimsPersistence` |
| **Found on real data: parser invented an instrument** ("Buy only above …" → `ONLY`) | **fixed**: parser `telegram-regex-v4` | `tests/unit/signals/parserV4FillerWords.test.ts` |
| Research agent `market-context-v1` | regime provider wired over the owner feed (worker restart needed) | `tests/unit/agents/ohlcRegimeProvider.test.ts` |
| News relevance | written on every new event (promotional posts score 0) | unit + integration |
| Kite | profile + funds (package), holdings + positions (hub layer, guarded); importer for an options contract master from a Kite dump | 10 + 4 + 5 tests |
| Independent discovery on real data | offline replay of the production scanner over the real 19 Nov bars: 48 candidates on 8 days, every rejection with a reason | `FINAL_OPPORTUNITY_ENGINE_REPORT.md` §3 |
| Ten traders | two administrators, Access Codes, ownership, sessions: 15 tests pass; **new gap G-19**: the audit trail is readable by any runtime-role session | `FINAL_TEN_TRADER_ISOLATION_REPORT.md` |
| Tests | see `FULL_PLATFORM_TEST_REPORT.md` §9 | — |
| **Deployed** | **DEPLOYED 26 Nov 2026 00:38:47 UTC on the owner's yes ("Yes, restart")**: `twins-local.sh up` (no migration: `pending-migrations` none; 86 of 86). Backup `twins-local-20261126T003823Z.dump` (1 872 283 B, sha256 OK, restore-check: live = restored, 7/7 credentials open, scratch dropped). API started 00:38:49, worker 00:38:52 (both after the last code change, 00:13:50); the web build is unchanged (BUILD_ID `CYrrbS3rmJZFd3k8LCMf4`); the database, Redis and Telegram capture containers were not touched. After: API health paper / live trading false; private routes 401; `verify-db` 58 PASS, all checks passed; API and worker logs 0 errors; capture reported to the new API at 00:39:06 UTC (READY, 3 channels); data unchanged (3 live sessions, 3 users, 53 messages, 54 intake jobs, 36 risk decisions, 55 jobs, 809 audit events). Live now: parser `telegram-regex-v4`, the Yahoo refresh OFF, news relevance on new events, the regime provider for `market-context-v1`, the read-only broker portfolio module (no route). Not committed. Rollback: the edits listed in `FULL_PLATFORM_TEST_REPORT.md` §9, reverted by hand, then `up`; the backup above for data (no data was changed). | `FINAL_LIVE_STATE_REPORT.md` §7 |
| Needs your yes | G-19 migration work; the decisions in `FINAL_OWNER_ACTIONS.md` | `FINAL_OWNER_ACTIONS.md` |

## 0l. Admin and trader integration architecture correction (26 November 2026; repository only)

| Item | State | Evidence |
|---|---|---|
| Kite: one app for every trader? | **no**: Kite Connect apps are single-user; each trader keeps their own app and token (owner-only RLS); the administrator sets policy only | `ADMIN_TRADER_INTEGRATION_ARCHITECTURE.md` §2.1 |
| My Zerodha account (profile reference, funds, holdings, positions; read-only, on request) | **built**; another trader or an administrator gets NOT_FOUND with zero Kite calls; an expired token is refused before any request | `tests/integration/integrations/brokerAccountIsolation.test.ts` (5) |
| Kite platform policy (administrator) | **built** (static: per-trader model, read-only, redirect address, 06:00 IST expiry, rate limit, audit links) | `IntegrationHubScreen.test.tsx` |
| Telegram | architecture unchanged (one platform session, SIGNAL/NEWS fixed); reconnect guidance added | `TelegramChannels.test.tsx`; `tests/integration/telegram/dataPlatform.test.ts` |
| Apify Actor discovery | **built**: GET-only Store search and details, TWINS site register, verdict never "approved"; feeds the existing approval request | `tests/unit/integrations/apifyDiscovery.test.ts` (13), `newsSourceManager` (+4), relay (6), component (5) |
| Role-aware hub | **built**: a trader sees only their own tools | `IntegrationHubScreen.test.tsx`, `e2e/hubExperience.spec.ts` |
| Tests | root unit 5348/5348; frontend 806/806; integration on a fresh DB 1915/0/57 and audit chains 32/32; hub e2e 90 + 433 passed; typecheck clean | `ADMIN_TRADER_INTEGRATION_ARCHITECTURE.md` §8 |
| Database | **no change** | — |
| Deployed | **DEPLOYED 26 Nov 2026 08:50:04 UTC** (`build-frontend` + `restart-api` + `restart-frontend`; worker, capture, Redis and PostgreSQL untouched). Backup `twins-local-20261126T084831Z.dump` (sha256 OK; restore-check live = restored, 7/7 credentials). Web rollback `~/.twins-local/frontend.before-admintrader-20261126T084831Z`. verify-db 58/58; new routes 401 without a session; data unchanged. Fixed before deploy: the policy view's redirect address now comes from the server (`http://127.0.0.1:8765/callback`). | `ADMIN_TRADER_INTEGRATION_ARCHITECTURE.md` §11 |
| New gaps | G-24 (admin aggregate health, migration), G-25 (per-trader Telegram, by design), G-26 (Actor terms reviews) | `MISSING_CAPABILITIES_ROADMAP.md` |

## 0m. Full advanced trading intelligence platform mission (26 November 2026; DEPLOYED 26 Nov 15:49 UTC with Phases 2 and 3, see 0o)

| Item | State | Evidence |
|---|---|---|
| Approval and notification engine | **built**: approval requests reach each trader's in-app inbox (before: only logged); version-bound by card fingerprint; viewed / acknowledged / approve / reject / expiry / cancel; single-use hashed links; delivery log per channel; Telegram and WhatsApp adapters NOT_CONFIGURED (never "sent") | `APPROVAL_AND_EXECUTION_SPEC.md`; `tests/integration/auth/traderInboxApi.test.ts` (10, incl. the real API role) |
| Migration 0086 (3 additive tables) | **APPLIED to the persistent DB 26 Nov 15:49 UTC** (see 0o) | `packages/database/drizzle/0086_trader_inbox.sql` |
| Approval inbox screen | on Signals (trader) | component (5), browser `approvalInbox.spec.ts` (5) |
| IV term structure | library function (not wired to an agent yet) | `tests/unit/shared/ivTermStructure.test.ts` (5) |
| Survivorship criterion | in every validation report; mandatory only when a universe is declared | `tests/unit/quant/r5Validation.test.ts` |
| Ten mission documents | `TWINS_MASTER_ARCHITECTURE.md`, `MODULE_COMPLETION_TRACKER.md`, three specs, four reports, `REMAINING_EXTERNAL_DEPENDENCIES.md` | `docs/twins/` |
| UI/UX redesign addition | **not done in this mission** (v7 stays; screen coverage matrix in the tracker §2) | `MODULE_COMPLETION_TRACKER.md` §2 |
| Not built | trader reassignment; external-channel retry worker; limit-entry requests; Trading Education | tracker |

## 0n. Phase 2: premium UI/UX + remaining functional gaps (26 November 2026; DEPLOYED 26 Nov 15:49 UTC with Phase 3, see 0o)

| Item | State | Evidence |
|---|---|---|
| G-19 audit trail tenancy | **built** (0087: RLS on `audit_events`, definer chain trigger, rebaseline, auth/platform roles append-only) | `auditTenancy.test.ts`, ten-trader G-19 case, r2 boundary + tenancy sweeps |
| Reassignment, retry/dead-letter | **built** (0088) | `phase2Workflow.test.ts` |
| Limit entry | **built** (no migration) | `phase2Workflow.test.ts`, `phase2.spec.ts` |
| Dataset universe + survivorship | **built** (0089) | `datasetUniverse.test.ts`, `r5Validation.test.ts` |
| Term structure UI, Learn | **built** | `termStructureView.test.ts`, `phase2.spec.ts` |
| v8 design system on every screen | **built** | responsive/a11y sweep; [SCREEN_ACCEPTANCE_MATRIX.md](SCREEN_ACCEPTANCE_MATRIX.md) |
| Deployed | **DEPLOYED 26 Nov 2026 15:49 UTC** (0086–0089 + role scripts, `up`; see 0o) | [PHASE2_COMPLETION_REPORT.md](PHASE2_COMPLETION_REPORT.md) |

## 0o. Phase 3: screen-level UI redesign + deploy of Phases 1–3 (26 November 2026; DEPLOYED 15:49 UTC)

| Item | State | Evidence |
|---|---|---|
| Screen layouts | **10 REDESIGNED, 5 PARTIAL, 32 SYSTEM-ONLY** (the 32 are not counted as redesigned) | [PHASE3_SCREEN_MATRIX.md](PHASE3_SCREEN_MATRIX.md), [PHASE3_COMPLETION_REPORT.md](PHASE3_COMPLETION_REPORT.md) |
| Option chain | read-only `GET /quant/options-chain` + Market Intelligence panel; the live chain has no implied volatility | `termStructureView.test.ts`, `phase3.spec.ts` |
| Tests (synthetic) | root unit 5 372/0, integration 1 940/0/57, frontend unit 819/0, full browser 761/0 | report §6 |
| Committed | `3ce349f` on `feat/master-build` (owner's "Commit, then deploy"); screenshot images under `docs/` not committed; NOT pushed | git |
| Deployed | **DEPLOYED 26 Nov 2026 15:49:24–15:49:32 UTC** (`build-frontend` + `up`): migrations 0086–0089 (90 of 90), role scripts, API + worker + web restarted. Backup `twins-local-20261126T154719Z.dump` (restore-checked); rehearsed on the scratch copy first (identical result); web rollback copy `frontend.before-phase3-20261126T154850Z`. `verify-db` 59/59 after teaching it the reviewed 0087 exception; audit chains PASS (`audit_events` 842); integrity 75/0; every fingerprint difference explained; accounts, sessions and all other data unchanged | [PHASE3_DEPLOY_PLAN.md](PHASE3_DEPLOY_PLAN.md) §7 |
| Real data | not yet seen on the redesigned screens (the owner's own check in the browser) | — |

## 0p. Phases 4 and 4.1: every screen rebuilt, dual theme, and the Phase 5–9 audit (26–27 November 2026; DEPLOYED to :3180 26 Nov 22:11 UTC; committed `2cb4698`, NOT pushed)

| Item | State | Evidence |
|---|---|---|
| Screens | **47 of 47 REDESIGNED** (36 Bespoke, 11 Layout, 0 Pattern); each driven by a functional browser spec that passed | [PHASE4_SCREEN_MATRIX.md](PHASE4_SCREEN_MATRIX.md) |
| Themes | light (unchanged, default) + **dark** (designed tokens, `frontend/src/styles/theme.css`); top-bar switch; per-browser cookie; 840 of 840 sweep checks (420 light, 420 dark) | [PHASE4_COMPLETION_REPORT.md](PHASE4_COMPLETION_REPORT.md) §A3, §A5 |
| Tests (synthetic, final run 27 Nov) | frontend unit 820/0, lint 0, tsc 0, build OK, **full browser 1 236/0** (35 specs) | report §A5 |
| :3180 | before the deploy: the Phase 3 build (`3ce349f`); the Phase 4 working tree changes the frontend only (no migration, no backend) | report §A1 |
| Transfer to :3180 | **DEPLOYED 26 Nov 2026 22:11 UTC** (owner's yes): web only, build `zcObz6goHaElRis0wF2m5` from `7784ba7` + working tree; backup `twins-local-20261126T221020Z.dump` (restore-checked); rollback copy `frontend.before-phase4-20261126T221043Z`; API, worker, DB, Redis untouched; scheduler off; committed afterwards as `2cb4698` (owner's "Yes, commit it"), **not pushed** | report §A9 |
| Requirements and gaps | register with the owner's nine statuses and evidence; no end-to-end workflow is VERIFIED_COMPLETE (no real closed paper trade yet) | [REQUIREMENTS_GAP_REGISTER.md](REQUIREMENTS_GAP_REGISTER.md) |
| Phase 5–9 | architecture, module status, capability gaps, dependency map, backlog, risks and approvals, acceptance criteria, order; **Phase 5 not started** | [PHASE5_9_PLAN.md](PHASE5_9_PLAN.md) |

## 0r. LIVING TRACKER: the Phase 5–9 programme (owner's Autonomous Completion Directive, 27 November 2026)

**The single tracker from 27 Nov.** Statuses, in the directive's words:
- **PASS:** implemented and its end-to-end behaviour tested in the repository on real PostgreSQL/Redis and/or the browser.
- **PARTIAL:** built, with a named gap.
- **BLOCKED — USER AUTHORISATION REQUIRED:** an owner credential, decision or approval.
- **NOT IMPLEMENTED.**

Nothing below is deployed. **:3180 runs the restored Phase 4** (API and worker from `~/.twins-local/backend-f3e3b69` at f3e3b69, web build `zcObz6go…`, 90 of 90 migrations, scheduler off).

Restored a second time at 18:35 UTC on 27 Nov, after the 18:30 restart, on the owner's typed yes:
- backup `twins-local-20261127T183449Z.dump`, restore-checked;
- `verify-db` 59/59;
- no migration.

The record is in [RESTORE_AFTER_REBOOT_2026-11-27.md](RESTORE_AFTER_REBOOT_2026-11-27.md).

**Where the work is** (all at f3e3b69, NO commits until the owner's yes is typed in the implementing session):
- **Phase 5:** the main checkout, to become `feat/p5-stabilisation`.
- **Steps 6–8:** `feat/p5-step6-paper-realism`.
- **Step 9:** `feat/p5-step9-opportunity`.
- **Step 10 (GR-05):** `feat/p5-step10-admin-gate`, worktree `p5-step10`, which holds Phase 5 + steps 6–9 + step 10 together.
- **Step 11 (GR-11, F-1):** `feat/p5-step11-canary`, worktree `p5-step11`, on top of step 10.
- **Step 12 (GR-10):** `feat/p5-step12-run-lineage`, worktree `p5-step12`, on top of step 11.
- **Step 13 (GR-11/GR-15 alerts):** `feat/p5-step13-alerts`, worktree `p5-step13`, on top of step 12.
- **Step 14 (acceptance workflows):** `feat/p5-step14-acceptance`, worktree `p5-step14`, on top of step 13 (tests and docs only).
- **Steps 15 and 16 (regime rules; one clock):** `feat/p5-step15-regime-rules` and `feat/p5-step16-test-clock`, both in worktree `p5-step15` (disjoint files), on top of step 14.
- **Step 17 (option snapshots):** `feat/p5-step17-option-snapshots`, worktree `p5-step17`, on top of step 16.
- **Steps 18 and 19 (source changes, channel replies):** `feat/p5-step18-source-changes` (worktree `p5-step18`) and `feat/p5-step19-telegram-follow-ups` (worktree `p5-step19`).
- **Step 20 (latency budgets):** `feat/p5-step20-latency-budgets`, worktree `p5-step20`.
- **Step 21 (outcome effects):** `feat/p5-step21-outcome-effects`, worktree `p5-step21`.
- **Step 22 (capture coverage):** `feat/p5-step22-capture-coverage`, worktree `p5-step22`.
- **Step 23 (policy comparison):** `feat/p5-step23-policy-comparison`, worktree `p5-step23`.
- **Step 24 (test reliability):** `feat/p5-step24-test-reliability`, worktree `p5-step24`.
- **Step 25 (save then refresh):** `feat/p5-step25-save-then-refresh`, worktree `p5-step25`.
- **Step 26 (budget save owner):** `feat/p5-step26-budget-save-owner`, worktree `p5-step26`.
- **Steps 27-28 (message types, counterfactuals):** `feat/p5-step27-live-message-types`, worktree `p5-step27`, the chain tip.
- **Commit plan:** shared notes, `commit-plan-p5-p9.md`.

**Phase 5 regression, main checkout, 27 Nov 15:19–16:27 UTC** (`PHASE5_STABILISATION_REPORT.md` §3b):
- tsc and lint 0;
- unit 5 400/5 400;
- integration 1 944 passed / 0 failed (57 opt-in suites skipped);
- frontend 824/824;
- browser **1 240/1 240**.

| # | Item | Status | Evidence | Remaining / owner action |
|---|---|---|---|---|
| 5.1 | D-1 graceful API shutdown + replaced-instance ops view | **PASS** (repository) | `tests/unit/api/shutdown.test.ts` 6/6; `replacedInstances` unit; `r3OpsApi` D-1 case; Operations browser spec | ships with A-3 (deploy) |
| 5.2 | D-3 secret-scan gate | **PASS** | Owner's option 2: synthetic values assembled at runtime, scanner UNCHANGED; 3 021 files, no findings | — |
| 5.3 | D-4 provider-free scheduler | **PASS** (repository, end to end) | `tests/integration/ops/schedulerProviderFree.test.ts`: the real scheduler process; housekeeping expires a stale decision (append-only); the provider job never fires | A-4: switching it on, on :3180 (owner's yes) |
| 5.4 | D-5 playbook gate, D-6 app icon | **PASS** | `routeAccess` (every route × role, no console error), `strategies`: on the main checkout's build | ships with A-3 |
| 5.5 | Pending legacy risk decisions and expiry | **PASS** (repository); live: reconciled read-only | 20 effective PENDING on :3180, all past their window (18 claims, 2 legacy signals with symbol `ONLY`); the approval already refuses them. New: `validUntil`/`expiryDue` on the internal reads (`decisionExpiryRead` 4/4; `expiryBreakers` + `riskApproval` 62/62) | Recording EXPIRED on live: A-4, or `risk-control expiry run` after its dry run (owner's yes) |
| 5.6 | Cycle timeouts on a growing test database | **PASS** (root cause) | Cycles evaluate every active account, about 10 ms each; optional `scope.users` (production unset). On a 600-account database the old test fails as in the suite and the scoped ones pass; the 60 s budget is removed | — |
| 5.7 | Flaky tests | **PASS** (root causes) | providerStatus: a live clock plus second-rounded ages, now frozen (proven with a 700 ms gap). Accessibility fade: reproduced at 10×, now `settled()` in default motion. Auth hostile hashes: six full scrypt derivations by design, now a stated budget | — |
| 5.8 | R-1 pinned backend | **PASS** (repository) | `build-backend` refuses uncommitted runtime code; the live restore uses a clean detached f3e3b69 checkout | — |
| 5.9 | Five latent defects found by the full suites (step 10–12 runs) | **PASS** (root causes, repository) | Autovacuum's ANALYZE deadlocked the one-transaction migrator (reproduced; `migrateWithRetry`, deadlock only, 3 attempts); a recovered intake row used the application clock against a database-clock claim (1–2 ms skew measured; now due at the earlier of both); a 200-row render test had no time margin for its own work (a stated 15 s budget, same remedy as 5.7); the position monitor and one distribution test still walked every account (now scoped to the test's own users, as in 5.6: 8.2 s → 0.87 s); a browser-test recorder counted the previous page's late request (it now counts from the next navigation; 3/3 repeats). `PHASE5_STABILISATION_REPORT.md` §3c | ships with A-3 (the migrator change also protects a live `up`) |
| 6.1 | Paper realism: gap-through stops, realised equity curve, drawdown governor, portfolio stress | **PASS** (repository) | `PHASE5_STEP6_PAPER_REALISM.md`; integration 1 944/0 | ships with A-3 |
| 6.2 | Options analytics (HV, OI buildup, IV rank, liquidity, Greeks aggregation), calculated vs provider labelled | **PARTIAL** | `PHASE6_DATA_ENGINE.md`; on the 19 Nov feed HV and liquidity are available; OI buildup and IV rank need stored snapshots; Greeks need D9 | D9 (rate and carry); snapshots need the scheduler (A-4) and fresh data (U-3) |
| 6.3 | Feed freshness, quality, lineage; reconciliation | **PASS**; reconciliation **BLOCKED — USER AUTHORISATION REQUIRED** | `/admin/data-quality`; reconciliation needs a second provider (O7) | O7 |
| 7.1 | Independent engine: families, multi-timeframe, evidence balance, justified levels | **PASS** (repository) | `PHASE7_STEP9_OPPORTUNITY_ENGINE.md` §1 | — |
| 7.2 | Duplicate and correlated exposure (GR-03) | **PASS**; the 0.8 threshold is **OWNER TO CONFIRM** | Measured correlation; 16 held on 19 Nov data; outcomes agreed 5/16 | the threshold |
| 7.3 | Three origins; administrator's idea (GR-04, migration 0090) | **PASS** (repository; 0090 on test databases only) | unit 10, integration 5 (the same risk rule), browser 7 | applying 0090 on live (owner's yes at deploy) |
| 7.4 | V-1 levels on the instrument's tick | **PASS** | `tick-alignment-v1`; 19 Nov rerun: `PRICE_OFF_TICK` 0/22 | — |
| 7.5 | V-2 first target vs the risk rule | **PARTIAL**: interim **OWNER TO CONFIRM** | Risk rule unchanged; scanner first target at 1.5R (`TWINS_OPPORTUNITY_FIRST_TARGET_R`). 19 Nov rerun: 0/22 refused; on this small sample none reached 1.5R first (2 had reached 1R) | the owner's V-2 decision |
| 7.6 | Historical validation of the engine | **PASS** (one stale sample) | `scripts/research/opportunityValidation.ts` (unit tested). 19 Nov: 22 candidates, lineage 22/22, false positives and missed moves measured | licensed history (O11) for a real sample |
| 7.7 | F-1: one bar, several identical proposals | **PASS** (fixed, repository) | Found by the canary. On the 19 Nov feed 16 of 29 proposals sat in 7 same-bar groups with identical entry and stop. `same-exposure-merge-v1` keeps the strongest and names the others. Rerun: 22 → **14** candidates, lineage 14/14 | — |
| 8.1 | Administrator's approval before distribution (GR-05, migration 0091) | **PASS** (repository; 0091 on test databases only); default **OWNER TO CONFIRM (O10)** | `PHASE8_STEP10_ADMIN_APPROVAL_GATE.md`: unit 8, integration 6 (door, row-level security, the cycle as the worker wires it, routes), tenancy sweep 25/25, contracts 91, UI 4 + relay 294 | O10: `required` (default) or `off`; may an administrator approve their own idea; 0091 on live at deploy |
| 8.2 | End-to-end canary (GR-11) | **PASS** (repository); scheduling **BLOCKED — USER AUTHORISATION REQUIRED** | `PHASE8_STEP11_CANARY.md`: 13 stages on an isolated database, scanner to recorded outcome; unit 7, integration 3, real-API shapes 15, Operations screen 16; launcher `canary` run 13/13 | a host job to run it daily (owner's yes); research agents are not exercised by it |
| 9.1 | The code version of every backtest run (GR-10 / B-16, migration 0092) | **PASS** (repository; 0092 on a test database only) | `PHASE9_STEP12_RUN_LINEAGE.md`: <ul><li>the commit recorded at claim and immutable once finished;</li><li>a rerun of the same configuration on the same code has the same checksum and is listed as matching;</li><li>no known commit → NULL, never a guess.</li></ul> Integration 3/3; quant suites 88/88 | 0092 on live at deploy |
| 9.2 | Alerts: a failed or stale canary, and stale market-data feeds (GR-11, GR-15) | **PASS** (repository); they fire only once the scheduler runs (**A-4**, owner's yes) | `PHASE9_STEP13_CANARY_AND_FEED_ALERTS.md`: three rules on the existing alert lifecycle; unit 12/12, integration 2/2 + 13/13, real-API shapes 15/15 | A-4: the provider-free scheduler on :3180 |
| 9.3 | Acceptance workflows 1–9 (the directive's production-ready condition) | **PASS** (repository, synthetic fixtures); two named limits on workflow 7, one **OWNER TO DECIDE** | `ACCEPTANCE_WORKFLOWS.md` (worktree `p5-step14`): every workflow is mapped to the test that proves it. New in step 14:<ul><li>`workflow3and4.test.ts`: decision and risk only after the administrator's approval; allocation by each trader's policy; one notification each;</li><li>`workflow7.test.ts`: an improvement proposal → a person's review → version 2's own backtest (code commit) → the system edge → a person's release.</li></ul>Acceptance, quant and distribution integration 115/115 on the step 14 tree | <ul><li>a regime filter in strategy definitions (one vocabulary for the backtest and the live path);</li><li>a deployed run of the nine (deploy yes, A-4);</li><li>a licensed historical dataset for a real PASS</li></ul> |
| 9.4 | Enforceable strategy regime rules, one canonical regime for backtest and live (owner, 27 Nov; migration 0093) | **PASS** (repository; 0093 on test databases only) | `PHASE9_STEP15_REGIME_RULES.md`: `quant-regime-rule-v1` on `quant-regime-v1`.<ul><li>The backtest skips refused entries.</li><li>The live gate reads the same label from live bars, REGIME_EXCLUDED / REGIME_UNKNOWN, fail closed.</li><li>Learning attributes trades to the regime recorded at decision and proposes a concrete rule.</li><li>Unit 15 (live = backtest label, bar for bar), workflow 7 (7), quant/decision/contract integration 199, relay 10, browser 36.</li></ul> | a rule needs current live bars of its timeframe (the owner feed) to let anything through |
| 9.5 | One clock per paper trade; deterministic test time (owner, 27 Nov) | **PASS** (repository; no migration) | `PHASE9_STEP16_DETERMINISTIC_TEST_CLOCK.md`.<ul><li>Entry rows take an injected clock; production (no clock injected) keeps the database `now()`.</li><li>The `orderTtlMinutes: 1e9` workarounds are removed.</li><li>A latent closing-reason fault is fixed: the reason came from a time tiebreak; it now comes from the exit order that closed the position.</li><li>Integration 3 with a negative control; stage07 30/30.</li></ul> | — |
| 9.6 | Option-quote snapshot history (GR-12 / B-04; migration 0094) | **PASS** (repository; 0094 on a test database only); switching it on **BLOCKED — USER AUTHORISATION REQUIRED** (deploy) | `PHASE9_STEP17_OPTION_SNAPSHOT_HISTORY.md`: a provider-free worker cycle, off by default, stores the owner feed's snapshot once per data time. OI buildup and IV rank read that history. Unit 8, integration 5, tenancy/schema/ops/contracts 199 | the feed is refreshed by hand until the scheduler is approved (A-4); IV rank needs provider IVs (Kite: none) or D9 |
| 9.7 | GR-16: the legacy requirement IDs re-verified, one by one | **DONE** (repository) | `REQUIREMENTS_REVERIFICATION_GR16.md`: all 149 IDs against the chain tip, every one of its citations checked to exist by its generator. VERIFIED 114 at the step 28 tip (October: 10), PARTIAL 27, MISSING 1 (EX-12, owner policy), BLOCKED 6, SUPERSEDED 1. Spot checks corrected CL-01 (style, not message type) | the remaining gaps are listed in `REQUIREMENTS_GAP_REGISTER.md`, "From GR-16" |
| 9.8 | A decision on a candidate that has ended (SC-01) | **PASS** (repository; no migration) | `PHASE9_STEP18_CANDIDATE_ENDED.md`: a PENDING decision is cancelled when its candidate is superseded, invalidated, withdrawn or expired. Integration 4/4 with a negative control; trading, quant and acceptance integration 180 | — |
| 9.9 | Channel replies that end a call (TG-06, SC-01) | **PASS** (repository); switching it on **BLOCKED — USER AUTHORISATION REQUIRED** | `PHASE9_STEP19_TELEGRAM_FOLLOW_UPS.md`: the capture client sends same-chat `replyTo`; the strictly validated reply withdraws its call on a cancel, an exit or a level change (OFF by default). Python 42, unit 46, integration 8/8 | a follow-up that is not a reply is not linked by guess (needs an approved rule) |
| 9.10 | Stated latency budgets for the pipeline (XC-06) | **PASS** (repository; no migration); the alert needs the scheduler (A-4) | `PHASE9_STEP20_LATENCY_BUDGETS.md`: `canary-latency-v1` budgets per canary stage (about 10× five measured real runs), the verdict on every canary result and in Operations, `ops.canary.slow` (WARNING). Unit 7, ops integration 66, contracts 99, frontend 320 | — |
| 9.11 | Where a paper result came from (OL-07) | **PASS** (repository; no migration); OL-07 stays **PARTIAL** (the exit effect is not a separate term) | `PHASE9_STEP21_OUTCOME_EFFECTS.md`: each closed paper trade's net R = the plan + the entry fills − costs, in units of the planned risk, and exact on the real paper pipeline (workflow 7, 20 trades). Selection = the chosen trades' mean plan R against the validated mean R, shown only with a baseline. Never estimated: a missing input gives no split. The learning screen shows the split. |
| 9.12 | Telegram capture coverage, delay and message-sequence gaps (TG-14, TG-15) | **PASS** (repository; no migration); the warnings need the scheduler (A-4) | `PHASE9_STEP22_CAPTURE_COVERAGE.md`: from the stored rows only (`telegram-capture-coverage-v1`). An id between two stored messages that TWINS does not hold is a gap record, explained only by an observed deletion, and never read as "no messages". Live capture delay. A coverage report per channel and capture method with what each cannot see; an ACTIVE channel with nothing stored is NOTHING_STORED. `ops.capture.gap` and `ops.capture.delayed` (WARNING). Operations → Providers shows the frame. |
| 9.13 | The source's plan against TWINS's own management, on the same cases (SV-07; OL-06 two of three policies) | **PASS** (repository; no migration) | `PHASE9_STEP23_POLICY_COMPARISON.md`: `replay-policy-v1`. `TWINS_FIXED` mirrors `position-rules-v1` (ladder 0.5 at the first target, breakeven after it, a 1R trail at bar closes; an ending follow-up before the entry withdraws the call), held equal by a parity test. `comparePolicies` uses identical cases, one cost model and one horizon, counts ambiguous paths apart, excludes what either cannot score, and declares no winner. Every SIGNAL_REPLAY run stores `summary.policyComparison`; its checksum stays the source plan's. Also a fix to step 22: the capture route lists problems first. |
| 9.14 | Three failures of the step 23 final regression, root-caused (step 24) | **PASS** (repository; no migration) | `PHASE9_STEP24_TEST_RELIABILITY.md`: <ul><li>a real performance defect, the pattern rebuilds writing one row per round trip (19.8 s to 2.2 s for 2 154 patterns), batched with the audit chain intact (304 historical and audit-chain tests);</li><li>a FRED test that broke between 23:40 and midnight UTC (negative control reproduces `inserted: 1`);</li><li>the alert-script test's 1 s built-in retry against a 5 s default.</li></ul> |
| 9.15 | An AI budget edit could be lost to a late refresh (step 25) | **PASS** (repository; frontend only) | `PHASE9_STEP25_SAVE_THEN_REFRESH.md`: the budget form, keyed by the policy version, was rebuilt by a refetch that could land after the next edit. The refresh is now awaited, so "saved" and the unlocked form appear only with the new state. A held-refresh test passes; with the old refresh it fails. |
| 9.16 | The budget save belongs to the tab, not to the form it rebuilds (step 26) | **PASS** (repository; frontend only); the browser suite is the discriminating check | `PHASE9_STEP26_BUDGET_SAVE_OWNER.md`: since step 25 a save reports success after the refresh, and that refresh re-creates the version-keyed form. A mutation owned by that form could lose its "saved" callback (TanStack calls mutate() callbacks only for a mounted observer). The save now lives in BudgetTab. The unit test cannot reproduce the race (stated); the failing browser test is rerun in the full suite and 5 more times. |
| 9.17 | Every live channel message typed (CL-01); live untyped messages listed for a person (TG-10 in part) | **PASS** (repository; no migration) | `PHASE9_STEP27_LIVE_MESSAGE_TYPES.md`: `telegram-message-type-v1` (NEW_SIGNAL, REVISION, CANCEL, EXIT_UPDATE, TARGET_UPDATE, PERFORMANCE_CLAIM, COMMENTARY, UNCLASSIFIED with a reason; never defaulted to NEW_SIGNAL). Labelled fixtures, at least 3 per class, give a diagonal confusion table. The capture route and the Operations frame show counts per type and up to 10 untyped messages per channel. TG-10 stays PARTIAL (a human-labelled accuracy sample is the owner's choice). |
| 9.18 | What the decisions not taken would have done (OL-02) | **PASS** (repository; no migration); the cycle is OFF by default | `PHASE9_STEP28_COUNTERFACTUALS.md`: `counterfactual-plan-v1` (gross R on stored bars; options NO_MARKET_DATA), recorded only in the owner-scoped, append-only `counterfactual_reviews`. On real PostgreSQL the trade outcomes, attributions and realised equity are identical before and after (the acceptance test), each trader sees only their own, and rows are recorded once. |
| 9.19 | The exit effect as its own outcome term (OL-07, step 29) | **PASS** (repository; migration **0095**, test databases only) | `PHASE9_STEP29_EXIT_EFFECT.md`: every paper exit order records the level it was meant for (`paper_orders.intended_price`, set once by a trigger): the stop in force, the target reached, or the observed price of a time, expiry or manual exit. netR = planR + entryR + exitR − costsR, exactly. Hand-calculated cases (0.9 = 1.25 − 0.1 − 0.125 − 0.125; −1.3 = −1 − 0.05 − 0.15 − 0.1). Workflow 7: all 20 paper trades split exactly, and the 15 stop trades match the hand figures (−1, −0.025, −0.52425). Trades from before 0095 keep exitR null. Two follow-up fixes were found by later runs and committed separately: the order contract names `intendedPrice` (4d77bf4), and the 0058 upgrade test knows the new column (db531bc). |
| 9.20 | What if: the trader's hypothetical results of decisions not taken (OL-02 screen, step 30) | **PASS** (repository; no migration); the cycle is OFF by default | `PHASE9_STEP30_WHAT_IF_SCREEN.md`: <ul><li>`GET /counterfactuals` (`analytics:read`, `kind: HYPOTHETICAL`, whitelisted fields).</li><li>A strict relay that refuses anything not labelled HYPOTHETICAL.</li><li>The hidden `/what-if` screen, reached from Performance.</li></ul> On real PostgreSQL: each trader sees only their own; an administrator gets NOT_FOUND with no data read; analytics outcomes and portfolio facts are byte-identical before and after. |
| 9.21 | Event scenarios measured from history (RA-07, step 31) | **PASS** for the build; RA-07 **BLOCKED — OWNER DATA REQUIRED** | `PHASE9_STEP31_EVENT_SCENARIOS.md`: `event-scenario-v1` takes the worst reaction-day move of past events of one kind (at least 10 measured days), from the configured economic calendar and a platform REAL/DELAYED daily dataset. FIXTURE or SIMULATED bars are refused. The scenarios run on the trader's positions beside the standard stress. Hand-calculated (the long position −200, the RBI DOWN −3% with gap-through 1). Live, read-only: no calendar, 0 stored bars, so no shock is shown. |
| 9.22 | The human-labelled accuracy check (TG-10, step 32) | **PASS** for the workflow; TG-10 **BLOCKED — OWNER DECISION REQUIRED (D-039)** | `PHASE9_STEP32_MESSAGE_LABELS.md`: <ul><li>A reproducible stratified sample, labelled BLIND (seven types or UNSURE, once per person and message).</li><li>The evaluation: agreement, typed accuracy, abstention, per type, confusion table, Cohen's kappa, with Wilson intervals.</li><li>Migration **0096**, append-only.</li><li>The Message labels screen under Monitoring.</li></ul> Live, read-only: 96 messages from 3 channels. Recommended: 300 messages from 30 days, the owner or a named administrator labelling, and a second labeller on the first 50. |
| 9.23 | Every channel reply linked to its claim (TG-08, step 33) | **PASS** (repository; migration **0097**); the cycle is OFF by default | `PHASE9_STEP33_FOLLOW_UP_LINKS.md`: every reply to a stored claim is linked once: relation, the levels its wording names (never adopted), and WITHDREW_CANDIDATE or NO_CHANGE. This holds whatever the candidate's state, and is crash-safe. A message that is not a reply is never linked. 11/11 on real PostgreSQL. |
| 9.24 | A holding deadline on every position (CS-03, step 34) | **PASS** (repository; no migration) | `PHASE9_STEP34_HOLDING_DEADLINE.md`: `holdingDeadline` is the earliest of the square-off, the maximum hold and the expiry exit, from the position's own rules. It agrees with the monitor's time exits. It is on every position from `/execution/positions` and on the Trading screen. |
| 9.25 | The TG-10 pilot, prepared (step 35) | **PASS** (repository; 0096 amended before any deployment); labelling waits for the deploy | `PHASE9_STEP35_TG10_PILOT.md`: the owner's pilot, pinned to the 97 messages stored by 08:54 UTC on 28 Nov. The draw is refused unless it finds exactly 97 (409, nothing drawn). It is marked PILOT (preliminary, never evidence), with an agreement set of 50 for a second labeller (`?set=agreement`). Real-database pilot case 3/3; screen 7/7; browser 6/6. |
| 9.26 | The thesis invalidation level watched (EX-06 in part); each decision's probability event (PB-01) (step 36) | **PASS** (repository; no migration) | `PHASE9_STEP36_INVALIDATION_AND_PROBABILITY_EVENT.md`: <ul><li>One ALERT and one WARNING per position when its recorded invalidation level breaks before the stop; never an exit.</li><li>`probability-event-v1` on `GET /decisions/:id` and the decision page. The probability is not estimated, and the relay refuses any value.</li></ul> Real-database 2/2 and 1/1. |
| 9.27 | The emergency-position policy (EX-12, step 37) | **PASS** (repository; migration 0098 on test databases only) | `PHASE9_STEP37_EMERGENCY_POLICY.md`: <ul><li>The owner's versioned policy, one action per emergency mode (kill switch, daily-loss halt, drawdown halt): LEAVE_PROTECTION, TIGHTEN_TO_BREAKEVEN or CLOSE_ALL.</li><li>With none, an emergency changes nothing (POLICY_MISSING, alerted).</li><li>Admin screen id 47.</li><li>Integration 6/6, unit 8/8, screen 3/3, browser 2/2.</li></ul> |
| 9.28 | The management policy, checkpoint continuation reviews and the adaptive comparison (EX-06, RE-06, OL-06, step 38) | **PASS** (repository; migration 0099 on test databases only) | `PHASE9_STEP38_MANAGEMENT_POLICY.md`: <ul><li>A position is bound to the owner's policy at execution (none: the fixed rules).</li><li>A stored review at each checkpoint, then only the permitted action.</li><li>The replay compares source, fixed and adaptive on the same cases.</li><li>Screen id 48; a Management column on Trading.</li><li>Integration 6/6, unit 7/7, replay 14/14, browser 38/38.</li></ul> |
| 9.29 | The TWINS_PLAN of each case (PL-02, step 39) | **PASS** (repository; no migration) | `PHASE9_STEP39_TWINS_PLAN.md`: `twins-plan-v1` on `GET /decisions/:id` and the decision page. The source plan is copied and never changed; levels are typed; partial exits are lot-feasible; absent fields are listed. Unit 4/4, integration 1/1, screen 22/22. |
| 9.30 | Funds already committed are not available again (SZ-02, step 40) | **PASS** (repository; no migration; a real defect fixed) | `PHASE9_STEP40_UNCOMMITTED_FUNDS.md`: sizing is bounded by the available capital less the open positions' notional, and a short equity is cash-secured. Unit 9/9, integration 1/1 (to the paisa). |
| 9.31 | A feed outage and its reconnect (MD-06, step 41) | **PASS** (test only) | `PHASE9_STEP41_FEED_OUTAGE.md`: nothing acts on stale data; a fresh price fills the order and the stop acts. Integration 1/1. |
| 9.32 | Automatic release at a minimum strength, automatic PAPER trading by the trader's own rule, and the pipeline tick (step 42) | **PASS** (repository; migration 0100 on test databases only) | `PHASE10_STEPS42_43_AUTOMATION_AND_TELEGRAM.md`: <ul><li>The administrator's versioned rule (off until saved; the owner chose 85): a signal at or above the strength, with SUPPORTIVE or NEUTRAL research and not halted, passes the review gate; a person's review always wins.</li><li>The trader's own rule: approved through the same approval service and executed through the same paper request, within a daily cap; PAPER by database constraint.</li><li>The pipeline tick processes candidates without waiting for "Scan now" (a real gap: live Telegram candidates had expired unprocessed).</li><li>A defect in 0100 (the policy used the settable `twins.user_id`) was found by the tenancy sweeps and fixed before any deploy.</li></ul> Integration 9/9; screens and browser green. |
| 9.33 | Telegram signals: a trader links their own chat, approves or rejects there, and gets paper results (step 43) | **PASS** (repository; migration 0101 on test databases only; the bot OFF until the owner sets its token and switches it on) | `PHASE10_STEPS42_43_AUTOMATION_AND_TELEGRAM.md`: <ul><li>A one-time code from the signed-in session binds a private chat and its Telegram user.</li><li>Each approval request is sent once with buttons carrying a single-use link token, redeemed through the same inbox path and approval service, then the same paper execution.</li><li>Results are reported on opening and closing.</li><li>The token is kept in the Keychain (hidden prompt) and never logged.</li><li>WhatsApp stays BLOCKED (Meta Business and a public HTTPS webhook).</li></ul> Integration 5/5, unit 4/4; screens and browser green. |
| 9.34 | The Telegram signals bot connected in the Integration Hub; layouts that squeezed text fixed; Apify guidance (step 44) | **PASS** (repository; migration 0102 on test databases only) | `PHASE10_STEPS42_43_AUTOMATION_AND_TELEGRAM.md` §6a: <ul><li>The platform owner pastes the bot token in the Hub. The API supervisor starts, swaps and stops the bot by the connection.</li><li>Owner-only, one connection. The connection test proves getMe and that no webhook blocks polling.</li><li>Squeezed-text scan of 49 screens at 5 widths: trader 0, administrator 3 readable wraps.</li></ul> Integration 2/2 (hub source) + 4/4 (bot), unit 4/4, components green. |

**Found for later phases:**
- the legacy `telegram-regex-v3` accepted `ONLY` as an NSE symbol. **Already fixed:** `telegram-regex-v4` (deployed 26 Nov) has a closed list of filler words, proven by `tests/unit/signals/parserV4FillerWords.test.ts` with that exact message. The two live rows predate v4 and are among the stale PENDING decisions of 5.5;
- the position monitor walks every active user each tick (Phase 8 scaling). Tests now scope it to their own users (5.9); production still walks every user, one transaction each.

## 0q. Phase 4 live acceptance audit and Phase 5 stabilisation, steps 1–5 (27 November 2026; repository only: NOT deployed, NOT committed)

Statuses as the owner's directive defines them: NOT STARTED / IN PROGRESS / IMPLEMENTED / TESTED / VERIFIED / BLOCKED EXTERNAL DEPENDENCY. **VERIFIED** is used only where the live :3180 itself was checked.

| Item | Status | Evidence | Remaining / user action |
|---|---|---|---|
| Phase 4 on :3180 (build, services, migrations, flags, safety) | **VERIFIED** (read-only, 27 Nov 06:34–07:16 UTC) | [PHASE4_ACCEPTANCE_AUDIT.md](PHASE4_ACCEPTANCE_AUDIT.md) §2–3: build `zcObz6goHaElRis0wF2m5`; 90/90; verify-db 59/59; live trading off; Kite read-only; 0 external or paid calls | Signed-in live pages NOT TESTED: U-1 to U-4 (owner's sign-ins) |
| 47 routes on the deployed build (light, dark, functional, role gate, console) | **TESTED** (byte copy of the deployed build, spare ports, synthetic data) | audit §4: 1 236/0; sweep 840/840; 188 role-gate visits | live signed-in: U-1/U-2 |
| D-1 Operations Centre FAILED from dead process rows | **TESTED** (repository) | [PHASE5_STABILISATION_REPORT.md](PHASE5_STABILISATION_REPORT.md) step 1 | ships with A-3 (owner's yes) |
| D-4 no ops alert can fire on :3180 | **TESTED** (repository) | report step 1b: provider-free scheduler, real run on the test DB | A-4: `scheduler on` + `up` (owner's yes); external delivery BLOCKED EXTERNAL DEPENDENCY (alert destination) |
| D-5 playbook detail gate; D-6 app icon | **TESTED** | report step 3; routeAccess browser spec | ships with A-3 |
| D-3 secret-scan gate red (6 synthetic values) | **BLOCKED: owner decision** | report §4 A-1: the change to the scanner was refused by this session's safety layer as weakening a security control | A-1 |
| R-1 backend runs from the working tree | **TESTED** (repository) | report step 4: `build-backend` pins a commit; refused with uncommitted changes | A-3 uses it (owner's yes) |
| Crash and queue recovery | **TESTED** | report step 5: 21/21 on a fresh database | — |

## 1. Data in

| Capability | Built | Fixtures | Real data | End to end | Stands in the way |
|---|---|---|---|---|---|
| Kite sign-in, token exchange, encrypted storage, connection test | yes | yes | **yes** (your sign-in, 19 Nov 10:34 IST) | n/a | the token ends 06:00 IST each day: sign in again each morning |
| Index price bars through your own feed (NIFTY, BANKNIFTY, SENSEX, 15-minute) | yes | yes | **yes** (your press, 12:11 IST) | no | — |
| Option data through your own feed (instrument list, quotes, option quotes, chain with open interest) | yes | yes | **yes** (your press, 15:02 IST; `OPTION_FEED_EVIDENCE_2026-11-19.md`) | no | quiet-session and market-closed behaviour: fixtures only |
| Implied volatility and greeks (model-derived) | yes, inert | yes | no | no | D9 (a rate) |
| Upstox, Dhan, news, FRED, AI providers | yes | yes | no | no | your credentials and each provider's terms |
| Telegram intake bot | yes | yes | connection only | no | one real channel message |
| Telegram history import, reconstruction, replay, hand review | yes | yes | no | no | an authorised channel export and a labelled sample |

## 2. Evidence and audit

| Capability | Built | Fixtures | Real data | End to end | Stands in the way |
|---|---|---|---|---|---|
| Append-only, hash-chained audit trail | yes | yes | **yes**: the chain verified on a restored copy of the instance's database (504 rows, 32 chains, 19 Nov) | n/a | — |
| Audit of the option-data refresh (before and after the read) | yes | yes | **yes** (rows written by your 15:02 press) | n/a | — |
| Audit of the price-bar refresh and of a scan request | yes | yes | no: live since 13:56 IST, not pressed since | no | one **Refresh my market feed** and one **Scan now** in market hours |
| Scan evidence (which bars were read, why each rule did not fire) | yes | yes | no on the instance; the first real scan was reproduced exactly offline (`SCAN_EVIDENCE_2026-11-19.md`) | no | the same press |
| Ingestion: outbox, duplicates, dead-letter replay, raw text kept | yes | yes | no | no | a real Telegram message |

## 3. Research

| Capability | Built | Fixtures | Real data | End to end | Stands in the way |
|---|---|---|---|---|---|
| Scanner: scan, rank, rejection reasons | yes | yes | **yes**, up to "no candidate" (scan of 12:13 IST) | no | a setup that passes the unchanged rules |
| Instrument verification, liquidity, options risk, chart agents reading the feed files | yes | yes | **partly**: read your real files correctly in an offline replay with hypothetical candidates (`RESEARCH_REPLAY_EVIDENCE_2026-11-19.md`) | no | a real candidate |
| Research agents switched on at the instance | yes | yes | running since 15:52 IST; nothing researched yet | no | a real candidate |
| The five agents with no source (calendar, macro, news, index constituents, historical pattern) | yes | yes | no | no | D18; a source for each. Historical pattern now has a producer (D32: a published knowledge model), which needs a real channel export and replay first |
| Independent challenger | yes | yes | no | no | D19: it can never complete for a scanner candidate today |
| A complete research assessment for any candidate | yes | yes | no | no | D18 and D19: every real assessment is "incomplete" until they are settled |
| Option section of the package agreeing with its options agent | yes (on the instance since 17:53 IST) | yes | **yes** in the replay | no | a real option candidate |
| Contract selection: turning "NIFTY breakout" into an option (D22, "you pick it"; futures not offered) | yes; **live on `localhost:3300` since 20:36 IST** | yes (unit, PostgreSQL, browser) | no | no | an index candidate from a real scan and a fresh option-data press |
| Candidate lifecycle and validation gate | yes | yes | no | no | a real candidate; D1 |

## 4. Decision, risk and approval

| Capability | Built | Fixtures | Real data | End to end | Stands in the way |
|---|---|---|---|---|---|
| Decision engine, cycle, expiry, supersession | yes | yes | no | no | a real researched candidate |
| Stop-loss rule, sizing with charges, portfolio limits, breakers, drawdown | yes | yes | no | no | terms, fees and a capital profile on the instance |
| Instrument terms and fee schedules from the administrator's screen (D4) | yes | yes; also rehearsed on a restored copy of the instance's database (`MIGRATION_0070_REHEARSAL_2026-11-19.md`) | forms **checked end to end on a throwaway stack** (19 Nov 18:17 IST: validation, save, "decides today", restricted marking, fee listing); live on the instance since 17:53 IST with an empty table | no | the real lot sizes, tick sizes, freeze quantities and fee rates, entered by you as administrator with their references. **BLOCKED BY EXTERNAL DEPENDENCY:** the official documents; the list of what is needed and where is in `POSITION_SIZING.md` section 10 |
| A trader's own capital profile and risk policy, set from Capital & Risk (D5) | yes; **live on `localhost:3300` since 19:35 IST** | **yes**: rules 7 unit; forms 10 unit; relay schemas; real PostgreSQL under row-level security: platform ceiling refused, first policy saved, loosening refused field by field, tightening saved, another trader 404, an extra user field refused, audit row per save in the same transaction, versions immutable, and the risk engine sized the next candidate from policy v2; browser: tighten saved, loosening refused in words, no other write on the screen, axe clean | no: no capital or policy has been saved on the instance yet | you set your own capital and first policy on Capital & Risk. **Not built:** an operator path to loosen a limit or set a first policy for someone else |
| Liquidity check inside sizing | interface only; no quote source wired | yes | no | no | D11: 95 of 248 real option quotes are wider than the 50 bp limit |
| Approve, reject, cancel; expiry; server revalidation; no AI approval | yes | yes | no | no | a real qualified decision |

## 5. Paper trading and learning

| Capability | Built | Fixtures | Real data | End to end | Stands in the way |
|---|---|---|---|---|---|
| Paper orders, fills, ladder, exits, P&L; an option priced on its own premium | yes | yes | no | no | D23: paper execution is off at the instance, and a fill needs a price under 60 seconds old while the feed refreshes only when you press |
| API prices that follow each feed refresh | yes (today) | yes | no | no | D23 |
| Outcomes, attribution, degradation, learning proposals | yes | yes | no | no | real paper outcomes in number |
| **DEFERRED (live trading comes last).** Live execution engine: preview, confirmation bound to the terms, server revalidation, idempotency, lost-answer handling, fills, cancel, modify within approval, reconciliation, orphan detection, kill-switch cancel-all, tamper-evident ledger | yes (`packages/execution/src/live/`) | **mock verified**: 31 unit tests with the in-memory mock broker; and step 7b of the demonstration on a real database (the approved decision revalidated by the server's own functions, sent to the mock, filled, a real-broker adapter refused) | n/a | n/a | deferred by you until the core product is accepted; nothing more is built now |
| **DEFERRED.** Kite order adapter (place, modify, cancel, order book, funds, margin, quote) | yes, **gated** (`packages/execution/src/live/kiteOrderAdapter.ts`, D24: "Yes, write it, gated") | **mock verified**: 23 offline tests with a fake transport and a fake read client (exact requests, answer reading, rejection versus unknown) | **no request has been sent to Kite** | n/a | **REQUIRES USER AUTHORISATION** to go further. Three locks, each sufficient: the engine refuses every real-broker adapter; the only order transport in the repository refuses every write; the read client's allow-list refuses order writes. Nothing in the product constructs the adapter. Activation would need a working transport written and wired, and your separate approval |
| Live trading switched on | **no: disabled by rule; no broker order is ever placed** | — | — | — | stays off |

## 6. Screens and operations

| Capability | Built | Fixtures | Real data | End to end | Stands in the way |
|---|---|---|---|---|---|
| 37 screens, Integration Hub, light and dark, accessibility | yes | yes (full browser suite, see section 7) | used by you for sign-in, both feed buttons and one scan | no | — |
| Plain-language reasons on the research screen | yes (today; on the instance since 17:53 IST) | yes | no | no | a real research package to show |
| Migrations 0000 to 0069 | yes | yes | applied on the instance | n/a | — |
| Migration 0070 | yes | yes | **applied on the instance 17:53 IST 19 Nov**, after a rehearsal on a restored copy; the change matched the rehearsal exactly | n/a | — |
| Migrations 0071, 0072, 0073 and the final build | yes | yes | **deployed to the instance 12:06 IST 20 Nov** on the owner's "Yes, deploy", after a fourth rehearsal on a fresh backup (`twins-local-20261120T063522Z.dump`); 74 of 74; `verify-db` all passed; before/after fingerprint matched the rehearsal exactly (`FINAL_READINESS_REPORT_2026-11-19.md` section 9a) | n/a | the owner's signed-in smoke test of both accounts |
| Backup and restore check | yes | yes | **yes** (backup of 19 Nov restored and compared) | n/a | an off-host destination |
| Marketplace sandbox (three Docker suites) | yes | **blocked on this machine**: 5 of 34 pass as shipped; 34 of 34 with the process limit raised in a temporary copy | — | — | D20 |
| Scheduled scans | yes, off | yes | no | no | D8, D13 |
| Whole workflow in one run (signal → learning, and scanner → learning) | yes | yes (10 tests, fixtures) | no | no | everything above |

## 7. Latest test runs (final: 21 November; earlier runs kept for history)

**21 November, Phase 2.1 (migration 0081 deployed 13:17 UTC), final code:** root unit 5 216 / 5 216; frontend unit 741 / 741; integration from a clean database 1 841 passed, 0 failed, 57 skipped; audit chains verified; Playwright 1 144 passed, 1 failed (AI-budget timing assertion, unrelated; 6 / 6 alone), 2 not run (same serial block); typecheck clean; lint 0 errors.

**21 November, website governance Phase 2 (migration 0080 deployed 11:38 UTC), final code:** root unit 5 216 / 5 216; frontend unit 740 / 740; integration from a fresh database 1 836 passed, 2 failed (20-second timeouts in two unrelated paper-trading files under heavy load; both files then 14 / 14), 57 skipped; audit chains verified; full Playwright 1 147 / 1 147 (34.2 min); typecheck clean; lint 0 errors.

**20 November, account requests and Access Codes (D41-D47, migration 0075 deployed 14:08 UTC), final code:** backend unit 5 141 / 5 141; frontend unit 710 / 710; integration from a fresh database (crash tests on) 1 798 passed, 0 failed, 37 skipped of 1 835; browser, one complete run 1 139 / 1 139; real backend and PostgreSQL journeys 4 / 4; 0075 rehearsed on a fresh backup of the instance (every pre-existing row identical). Lint 0 errors; type checks clean. Detail: `ACCOUNT_REQUESTS_2026-11-20.md` sections 5, 6, 6a.

**20 November, secure onboarding (D34-D40), final code:** backend unit 5 125 / 5 125; frontend unit 709 / 709; integration from zero with migration 0074 (crash tests on) 1 784 passed, 0 failed, 37 skipped of 1 821; browser, one complete run 1 135 / 1 135 (0 failed, 0 skipped); real backend and PostgreSQL browser journeys 4 / 4 on a fresh throwaway instance; `verify-db` 45 / 45; 0074 rehearsed on a restored copy of the instance's data (existing rows byte-identical). Lint 0 errors; type checks clean. Detail: `AUTH_ONBOARDING_2026-11-20.md` section 4a.

| Suite | Result |
|---|---|
| Browser, complete run on the final build | 1 128 / 1 128 (0 failed, 0 skipped, 0 timed out) |
| Root unit / frontend unit | 5 104 / 5 104 / 707 / 707; lint and type check clean |
| Integration from zero, 74 migrations, crash suites on | 1 773 passed, 0 failed, 37 skipped (34 marketplace sandbox tests: pinned image absent; 3 rehearsal-only guards) |
| Readiness | `FINAL_READINESS_REPORT_2026-11-19.md` section 10: implementation complete for the agreed internal scope (two documented exclusions); internal functionality verified on synthetic data; NOT external-integration verified, NOT live-trading eligible, NOT production ready |

### 19 November

| Suite | Result |
|---|---|
| Type check, whole repository and frontend | clean |
| Root unit tests | 4 975 of 4 975 (324 files) |
| Frontend unit tests | 671 of 671 (74 files); lint clean |
| Integration, whole suite, database with 71 migrations | 1 723 passed, 2 failed, 57 skipped; both failures environmental and pass on a database rebuilt from zero (run before today's last three changes) |
| Integration, areas touched by today's last three changes | 319 of 319 on a database rebuilt from zero (agents, opportunity, API contracts, demonstration, paper, the paper and trade-management routes); then 84 of 84 after the last change (paper, trading, demonstration, research runs) |
| Browser, whole suite on the production build (before the research-screen sentence) | 1 039 of 1 039 (Chromium, 34 minutes) |
| Browser, research and accessibility specs on a build with the research-screen sentence | 75 of 75 |
| After 18:00 IST: live execution unit tests; demonstration with step 7b; safety, security, broker, trading and platform folders | 31 / 31; 11 / 11 on a database rebuilt from zero; 535 / 535 |
| After the Kite order adapter: whole root unit suite | 5 029 / 5 029 (326 files) |
| After D18, D1 and D22 | root unit 5 050 / 5 050 (329 files); frontend unit 683 / 683, lint clean; integration 791 / 791 (opportunity, agents, auth, contracts, demonstration, planning, paper, database, Telegram, signals) on a database rebuilt from zero; browser 86 (research, roles, control, screens, security) + 48 (accessibility of research and capital pages) in Chrome |
| After the end-to-end run fixes (paper account, challenger, pipeline switch) | root unit 5 038 / 5 038; frontend unit 679 / 679, lint clean; integration (auth, contracts, planning, agents, opportunity, demonstration, paper, database) 681 / 681 on a database rebuilt from zero; browser (roles, alerts, control, screens, security, Capital & Risk accessibility) 54 + 15 in Chrome |
| After D5 (own capital and policy) | root unit 5 036 / 5 036; frontend unit 679 / 679, lint clean; integration (auth, contracts, planning, database, demonstration, paper) 507 then 50 after the last fix, on a database rebuilt from zero; browser specs for roles, alerts, Capital & Risk accessibility, screens and security 31 / 31 in the installed Chrome (the downloaded test browser was removed when disk space was freed) |
| After the trader-first redesign (19 Nov, evening) | frontend unit 690 / 690 (77 files), lint and type check clean; browser, all specs except the accessibility matrix: 266 passed, 31 failed on the first run (one real defect: the Research-workspace fold button was under the 24 px target size, failing the accessibility scan on 9 specs; the rest asserted the old navigation and layout) → fixed and the 10 affected specs re-run: 171 + 17 / 0 failed; accessibility matrix 731 / 732 (the phone menu assertion still named old screens; also found and fixed a duplicate element id between the rail and the phone menu) → new trader journey (7), phone menu and navigation-related matrix checks 501 / 501, all in the installed Chrome |
| After the two workspaces (D25-D28), distribution and the run chart (19 Nov, night) | type check clean (whole repository and frontend); root unit **5 062 / 5 062** (331 files); frontend unit **691 / 691** (77 files), lint clean; integration on a database rebuilt from zero with 72 migrations: **1 732 passed, 1 failed, 57 skipped** (the failure is `offhostBackup`: no `pg_dump` on this Mac, environmental); browser, one complete run in Chrome: **1 087 passed, 1 failed** (Portfolio error-state test depended on Home not using the stub's one-time failure first; made self-contained, then `control.spec.ts` 15 / 15); migration 0071 rehearsed on a restored copy of the instance |
| After groups, invitations, chart indicators and OpenRouter sign-in (19 Nov, late night) | type check clean; root unit **5 074 / 5 074** (334 files); frontend unit all passing, lint clean; integration on 73 migrations from zero: **1 736 passed, 1 failed, 57 skipped** (`offhostBackup`: no `pg_dump` on this Mac); browser, one complete run in Chrome: **1 090 / 1 090**; migrations 0071 + 0072 rehearsed together on a restored copy |
| Marketplace Docker suites as shipped, on this machine | 5 of 34 passed (hostile modules 3 of 12, lifecycle 2 of 9, runner recovery 0 of 13): the sandbox refuses to start, see D20 |

## 8. What only you can unblock, in order

0000. **20 Nov, administrator sign-in incident:** (b) **DONE 16:44 UTC (owner: "Yes, deploy 0076")**: migration 0076 and the D48 pages are live (77 of 77, verify-db 45/45, rollback backup `twins-local-20261120T164407Z.dump`). **Still yours:** (a) sign in as the platform owner with the address **as stored, spelled `…@gamil.com`** ("Forgot password?" writes a reset link to the outbox if needed) and approve the pending administrator request under Trader Management → Administrators; (c) decide whether the owner's address should be corrected to `gmail.com` (a one-row change with its own backup and approval). `ACCOUNT_REQUESTS_2026-11-20.md` section 9.
000. **DONE 14:08 UTC 20 Nov (owner: "Yes, deploy 0075"):** migration 0075 applied (`ACCOUNT_REQUESTS_2026-11-20.md` section 8). **Yours next:** issue your trader account's Access Code (Trader Management → Active traders → Issue Access Code) and read it with `twins-local.sh outbox`; that trader's current session lasts until 21:56 UTC idle.
00. **DONE 15:52 IST 20 Nov (owner: "Yes, deploy 0074"):** migration 0074 applied and secure onboarding running on `localhost:3300` (`AUTH_ONBOARDING_2026-11-20.md` section 7). Still yours: SMTP settings in the Keychain for real e-mail (until then the local outbox).
0. **DONE 20 Nov 12:06 IST (owner: "Yes, deploy"):** migrations 0071, 0072 and 0073 applied and the final build running on `localhost:3300`; still open from this item: `feed-coholders` and the distribution-default choice below. *(Original item:)* Approve migrations 0071, 0072 and 0073 (all three rehearsed together on a restored copy) and a restart to put the two workspaces, trader management, distribution and the run chart on `localhost:3300` (rehearsal: `MIGRATION_0071_REHEARSAL_2026-11-19.md`). Before or with it: `twins-local.sh feed-coholders <your administrator user id>`, so your administrator account can scan and choose contracts on your own feed (D26). Decide whether to keep `TWINS_DISTRIBUTION_DEFAULT=all` (today's behaviour) or set policies per trader.

1. ~~Approve migration 0070 and a restart~~ Done 19 November 17:53 IST. Restarted again at 19:35 IST with your approval (no migration): D5 is live.
2. **In market hours:** sign in to Kite, press both refresh buttons together, then Scan now. That records the first audited refresh and scan.
3. **Decisions:** ~~D22~~ (decided), ~~D18~~ (decided), D19 (the challenger for scanner candidates), D23 (paper execution on the instance), D11 (option spread limit), D21 (chain width), D9 (rate), D20 (sandbox), D8; ~~D1~~ (decided: annotate for paper).
4. **Real terms and fees**, entered as administrator on Platform datasets (now possible), and **your own capital and first risk policy** on Capital & Risk (now possible).
5. **Credentials** for any other provider; a Telegram channel export.
