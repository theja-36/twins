# TWINS requirements and gap register (27 November 2026)

*Owner directive "TWINS — Advanced Platform Roadmap & Phase 4 Completion Control", Part 7, with the register of Part 8 §1–2 and the gap register of §5.*

**This is audit and planning only.**
- No Phase 5–9 code was written.
- Nothing was committed, pushed, deployed or migrated.
- The persistent instance was only READ: its status command, read-only row counts, and container and process listings.

**Branch and base.**
- Branch `feat/master-build`. HEAD is `7784ba7`, on top of `3ce349f`.
- The working tree holds Phase 4 / 4.1 uncommitted (frontend only).

## Re-verification of sections 1-7 at the step 44 tip (2 Dec 2026)

**What this is.** The statuses in sections 1-7 were written on 27 Nov 2026, before build steps 6 to 44. On 2 Dec 2026 every row of those sections with the status IMPLEMENTED_UNVERIFIED, PARTIALLY_IMPLEMENTED, NOT_IMPLEMENTED, INTEGRATION_PENDING or BACKEND_ONLY was checked again against the committed tree at `6166ed9` (branch `feat/p5-step37-emergency-policy`, steps 1-44, 103 migrations 0000-0102). The title block above describes the 27 Nov audit, not this pass.

**How it was done.**
- Documentation only. No code was changed, no test, build or server was run, and the instance was not read. Test results are those of the step records (`COMPLETION_MATRIX.md` §0r, `PHASE5_9_EXECUTION_TRACKER.md` §2).
- Uncommitted work in the tree was ignored.
- A status was raised only where the implementing source file and a test file that exercises it both exist at this tip. The row names both. Every path cited in sections 1-7 was checked to exist at `6166ed9`.
- "On :3180" is said only where a deploy record says so (`DEPLOY_P5_P9_2026-11-28.md`, `DEPLOY_P37_P41_2026-11-28.md`, `DEPLOY_P42_P43_2026-11-28.md`, `DEPLOY_P44_2026-11-29.md`). The last deploy record is of `3a7ebea` (step 44), on 29 Nov 06:13 UTC.
- Nothing is verified on real data. The last recorded fingerprint of the instance (29 Nov, `DEPLOY_P44_2026-11-29.md`) shows 0 decisions, 0 paper orders, 0 positions and 0 risk policies. So no row moved to VERIFIED_COMPLETE, and each raised row says what has not run on real data.
- IMPLEMENTED_UNVERIFIED is used where the code runs on the instance but no real item has passed through it. INTEGRATION_PENDING is used where it is built but switched off, or waits for the owner's configuration, data or credential.

**Counts.** A row that names two statuses is counted once under each (121 rows, 129 status mentions, on both dates).

| Status | 27 Nov 2026 | 2 Dec 2026 | Change |
|---|---|---|---|
| VERIFIED_COMPLETE | 18 | 18 | 0 |
| IMPLEMENTED_UNVERIFIED | 64 | 75 | +11 |
| INTEGRATION_PENDING | 4 | 13 | +9 |
| PARTIALLY_IMPLEMENTED | 25 | 11 | -14 |
| BACKEND_ONLY | 3 | 2 | -1 |
| NOT_IMPLEMENTED | 10 | 5 | -5 |
| BLOCKED_EXTERNAL_DEPENDENCY | 5 | 5 | 0 |
| UI_ONLY, MOCK_ONLY | 0 | 0 | 0 |

**Rows whose status changed (23).** The full evidence is in each row.
- DI-05: PARTIALLY_IMPLEMENTED -> INTEGRATION_PENDING. `services/worker/src/optionSnapshots.ts`, `tests/integration/ops/optionSnapshots.test.ts` (step 17, 0094; the cycle is off).
- DI-07: PARTIALLY_IMPLEMENTED / INTEGRATION_PENDING -> INTEGRATION_PENDING. `packages/agents/src/agents/calendarProviders.ts`, `tests/unit/agents/calendarMacroConfig.test.ts` (only the owner's holiday list is missing).
- DI-09: PARTIALLY_IMPLEMENTED -> INTEGRATION_PENDING. `services/scheduler/src/opsAlerts.ts`, `tests/integration/ops/canaryFeedAlerts.test.ts` (alerts open in the app; no outside destination).
- DI-10: PARTIALLY_IMPLEMENTED -> IMPLEMENTED_UNVERIFIED. `packages/shared/src/ops/freshness.ts`, `tests/integration/ops/canaryFeedAlerts.test.ts` (6 stale-feed alerts on :3180 on 28 Nov).
- DI-22: PARTIALLY_IMPLEMENTED -> INTEGRATION_PENDING. `packages/risk/src/market/windows.ts`, `tests/unit/risk/marketGates.test.ts` (sources are the owner's, D18).
- DI-25: NOT_IMPLEMENTED -> IMPLEMENTED_UNVERIFIED. `packages/shared/src/options/analytics.ts`, `tests/unit/shared/optionsAnalytics.test.ts` (step 7).
- DI-26: PARTIALLY_IMPLEMENTED -> IMPLEMENTED_UNVERIFIED (HV, provider IV); own IV INTEGRATION_PENDING (D9). `packages/shared/src/options/analytics.ts`, `tests/unit/shared/optionsAnalytics.test.ts`; `packages/shared/src/options/pricing.ts`, `tests/unit/shared/optionsPricing.test.ts`.
- DI-27: NOT_IMPLEMENTED -> IMPLEMENTED_UNVERIFIED. `packages/shared/src/options/analytics.ts`, `tests/unit/shared/optionsAnalytics.test.ts` (step 7).
- DI-28: PARTIALLY_IMPLEMENTED -> INTEGRATION_PENDING (D9). `packages/shared/src/options/pricing.ts`, `tests/unit/shared/optionsPricing.test.ts` (the model exists since 26 Nov; the 27 Nov search missed it).
- DI-29: NOT_IMPLEMENTED -> BACKEND_ONLY. `packages/shared/src/options/analytics.ts` (`aggregateGreeks`), `tests/unit/shared/optionsAnalytics.test.ts`; nothing calls it.
- OE-09: PARTIALLY_IMPLEMENTED -> IMPLEMENTED_UNVERIFIED. `packages/opportunity/src/correlation.ts`, `tests/unit/opportunity/step9Engine.test.ts` (step 9).
- OE-12: PARTIALLY_IMPLEMENTED -> IMPLEMENTED_UNVERIFIED. `apps/api/src/adminIdeaApi.ts`, `tests/integration/opportunity/adminIdea.test.ts` (step 9, 0090).
- LC-02: NOT_IMPLEMENTED -> IMPLEMENTED_UNVERIFIED. `packages/database/src/stores/reviewStore.ts`, `tests/integration/distribution/adminApprovalGate.test.ts` (step 10, 0091; step 42, 0100).
- RK-08: BACKEND_ONLY -> IMPLEMENTED_UNVERIFIED. `packages/planning/src/stress.ts`, `tests/unit/api/userApi.test.ts`, `frontend/e2e/riskStress.spec.ts` (step 6).
- PX-05: PARTIALLY_IMPLEMENTED -> IMPLEMENTED_UNVERIFIED. `packages/execution/src/position.ts`, `tests/integration/trading/stage07.test.ts` (step 6, case B-12).
- NT-02: IMPLEMENTED_UNVERIFIED (not deployed) -> INTEGRATION_PENDING (deployed; no bot connected). `apps/api/src/traderBot.ts`, `tests/integration/telegram/traderBot.test.ts`, `tests/integration/telegram/traderBotHub.test.ts` (steps 43-44, 0101-0102).
- LB-10: PARTIALLY_IMPLEMENTED -> IMPLEMENTED_UNVERIFIED. `packages/quant/src/service.ts`, `tests/integration/quant/runLineage.test.ts` (step 12, 0092).
- Capability 3: PARTIALLY_IMPLEMENTED -> INTEGRATION_PENDING. As DI-05.
- Capability 7: BACKEND_ONLY -> IMPLEMENTED_UNVERIFIED. As RK-08.
- Capability 8: NOT_IMPLEMENTED -> PARTIALLY_IMPLEMENTED. `packages/opportunity/src/correlation.ts`, `tests/unit/opportunity/step9Engine.test.ts` (candidate crowding only).
- Capability 14: PARTIALLY_IMPLEMENTED -> INTEGRATION_PENDING. `scripts/ops/offhost-backup.ts`, `tests/integration/backup/offhostBackup.test.ts` (the destination is the owner's).
- Capability 15: PARTIALLY_IMPLEMENTED -> IMPLEMENTED_UNVERIFIED. As LB-10.
- Capability 20: PARTIALLY_IMPLEMENTED -> INTEGRATION_PENDING. `scripts/ops/canary.ts`, `tests/integration/ops/canary.test.ts` (step 11; not scheduled).

**Rows left exactly as they were, because work on them is in progress elsewhere and is not committed:**
- PX-02 (stop-entry orders, GR-09).
- DI-16 and capability 9 (provider reconciliation, GR-01).
- DI-03 (instrument and contract master).
- P5-07 and capability 13 (health and alerting; host and disk monitoring).

**Rows that could not be checked from the repository** (status kept):
- P5-05 and P5-06: they need a signed-in check on :3180 by the owner. Each deploy record says the signed-in smoke test was not done.
- LC-03: whether a trader holds an Access Code on :3180.
- DI-34: a method note for every derived metric on every screen needs a screen-by-screen review.
- Capability 12: an external penetration test.

**Status unchanged, but the row's 27 Nov text is out of date.** These rows were not edited (their status is the same). The current facts are:
- RK-06: there is one drawdown definition. The planning pre-flight calls `packages/risk/src/drawdown/governor.ts`, on the account's realised equity curve (step 6; `tests/unit/execution/realisedEquityCurve.test.ts`). GR-07 is closed.
- RK-07: the reduce-only shadow now gets a volatility ratio from fresh bars (`services/worker/src/volatilityInput.ts`), but it is shadow only and never sets a size. The pre-flight has a tested high-volatility size restriction (`packages/planning/src/risk.ts`; `tests/unit/planning/risk.test.ts`), but the evaluation, decision and management cycles pass `regime: null` (`services/worker/src/index.ts`), so it does not act. Both wait on the owner (GR-17, EX-09).
- RK-04: `packages/risk/src/correlation/matrix.ts` has no caller now except its unit test. Correlation from bars exists for candidates (OE-09), not for the portfolio's risk.
- OE-02: seven setup classes in four families (`packages/opportunity/src/families.ts`), reversal setups included. There is no options-specific detector, and no approved strategy version on the instance.
- DI-13: the exchange calendar loader exists (`packages/shared/src/ops/calendar.ts`); it still needs the owner's holiday list (DI-07).
- DI-30: the chain panel states the method beside the ratio (`frontend/src/components/desk/OptionChainPanel.tsx`).
- Capability 17: an operations retention prune (30 days, in the scheduler) and a backup retention prune exist. A retention schedule for stored messages and personal data does not (GR-13, owner policy).
- Section 8: GR-03, GR-04, GR-05, GR-10, GR-11 and GR-15 still say "not deployed (27 Nov 2026)". They were deployed with `c847ee8` on 28 Nov (`DEPLOY_P5_P9_2026-11-28.md`). The GR-16 row gives the step 36 counts; at step 41 they are VERIFIED 125, PARTIAL 15, MISSING 0, BLOCKED 8, SUPERSEDED 1.

**Cross-check with `REQUIREMENTS_REVERIFICATION_GR16.md`.**
- The two documents use different ID sets. LC-01, LC-02 and EX-01 to EX-09 exist in both and mean different things; do not compare them by ID.
- GR-16's VERIFIED means built and asserted by a test on synthetic fixtures. That matches IMPLEMENTED_UNVERIFIED here, not VERIFIED_COMPLETE.
- Module 04 here says the challenger never completes for a scanner candidate (D19). GR-16 marks RE-07 and RE-16 VERIFIED on the challenger's own tests. Both are true; D19 is still open.
- GR-16 SZ-01 notes that the risk engine applies a volatility multiplier. In the live cycles its regime input is null (RK-07 above), so no size is reduced by volatility today.
- GR-16 SZ-05 marks correlated exposure VERIFIED (correlation groups in the pre-flight). RK-04 here stays PARTIALLY_IMPLEMENTED because no correlation is measured from real bars for the portfolio.
- GR-16 XC-03 and XC-04 are PARTIAL where capability 14 and DI-09 here are INTEGRATION_PENDING: the same finding (built; the owner's destination is missing) in two vocabularies.

**Still not complete, by reason.** Every row of sections 1-7 that is not VERIFIED_COMPLETE, under its main reason.

*Needs the owner's decision or data:*
- P5-05, P5-06: the owner's signed-in check of both roles on :3180.
- DI-03: official sizing terms and fee schedules. DI-01 (parsing), DI-14, OE-04, OE-10, LC-07, RK-01 and PX-03 wait on them.
- DI-05, capability 3: the yes to switch the option snapshots on. DI-24, DI-25 and DI-27 need that history.
- DI-07, DI-13: an official NSE holiday list. DI-22, module 04: calendar, macro, news and constituent sources (D18), and D19.
- DI-10: confirmation of the freshness thresholds.
- DI-26 (own IV), DI-28, DI-31: the risk-free rate and carry convention (D9).
- DI-20, RK-07: the regime field on live decisions (EX-09) and enforcing the volatility reduction (GR-17). Until then volatility does not reduce a size.
- OE-09: the 0.8 correlation threshold. LC-02: the gate default (O10). OE-12: whether manual ideas are wanted.
- LC-03: an Access Code for a trader; each trader's own risk policy (0 on the instance).
- Capability 17: a retention policy for stored data (GR-13); no purge of stored data is built without it.
- Capability 20: the yes to schedule the canary.

*Needs an external credential, plan or licence:*
- DI-02: fresh market data (a Kite plan or a daily sign-in). DI-19, DI-23, DI-32, OE-01 and OE-05 wait on it.
- DI-04: licensed historical data. DI-11, DI-33, LB-06, LB-07, LB-08, LB-10 and capabilities 5 and 15 have no real dataset, run or approved strategy without it.
- DI-09, P5-07, capability 13: an alert destination outside the app (O3).
- P5-03 (off-host part), capability 14: an off-host backup destination (O4).
- NT-02: the owner's Telegram bot token. DI-17 (inbox retry) waits on a real channel. NT-03: a WhatsApp Business account and Meta approval.
- DI-21: a licensed index-constituent source.
- Capability 12: an external penetration test.

*Not built, or built in part:*
- Not built: DI-08 (corporate actions; whether they are in scope is the owner's, GR-14). DI-16 and capability 9 (provider reconciliation) and PX-02 (stop-entry orders) were not built at this tip; work on them is in progress and was not assessed.
- No caller: DI-29 (Greeks aggregation), RK-11 (exposure governor: wire or retire).
- Built in part: DI-06 (entity extraction is shallow; the FRED key and the web crawl are the owner's), DI-34 (a method note per derived metric on every screen), OE-02 (no options-specific detector), RK-03 (no sector map), RK-04 (no portfolio correlation from real bars), capability 8 (no correlation between strategies).

*Built, but never run on real data* (IMPLEMENTED_UNVERIFIED; the tests use synthetic data):
- The whole chain, LC-01: no real item has reached a closed paper trade. LC-04, LC-05, LC-06, LC-08, PX-01, PX-04, PX-05, PX-06, NT-01, RK-02, RK-05, RK-06, RK-08, RK-09 and capabilities 6, 7, 16, 18 and 19 wait for a first real decision, order or position.
- Learning and performance, which need closed trades: LB-01, LB-02, LB-03, LB-04, LB-09, capability 10, modules 03, 09 and 11.
- Scanning and research on fresh data: OE-06, OE-07, OE-08, OE-11, DI-12 (candidates, replays), DI-30, capabilities 1 and 2 (capability 1 also lacks its event catalogue document), module 02, and module 06 (no real channel history has been replayed).
- According to `DEPLOY_P44_2026-11-29.md` §4, the first paper trade waits on two things: each trader's risk policy, and a Kite sign-in followed by a feed refresh.

## How to read it

**Statuses** are the owner's nine values (Part 8 §2). Each status is decided from code paths, tests and, where noted, the live instance; never from a screen or a route alone.

| Status | Meaning here |
|---|---|
| NOT_IMPLEMENTED | No code exists for it (searched; the search is named). |
| PARTIALLY_IMPLEMENTED | Some of it exists; the missing part is named. |
| UI_ONLY | A screen with no backend behind it. **None found.** |
| MOCK_ONLY | Works only against a stub or fixture. **None found in product code.** Fixtures are labelled FIXTURE end to end. |
| BACKEND_ONLY | Code and tests exist but nothing calls it: no route, worker or screen. |
| INTEGRATION_PENDING | Built, but waits for a configuration or data step that is the owner's or a provider's. |
| IMPLEMENTED_UNVERIFIED | Built and tested on real PostgreSQL/Redis/browser with synthetic data, but no real item has passed through it on the instance. |
| VERIFIED_COMPLETE | The Part 8 §8 gates are met to the extent the capability allows, with real evidence named. |
| BLOCKED_EXTERNAL_DEPENDENCY | Cannot be completed without a licence, credential, plan, document or approval from outside the codebase. |

**Live facts used** (read-only, 26–27 Nov):
- 90 of 90 migrations; 2 administrators and 2 traders; 17 provider connections; 9 stored credential versions.
- 3 Telegram channels and 72 messages. Capture container up for 22 h.
- 1 opportunity scan and 1 candidate.
- 0 user decisions, 0 paper orders and positions, 0 distribution events, 0 trader notifications.
- 0 quant datasets and strategies, 0 research packages.
- 846 audit events; 2 ops alerts, both resolved.
- Owner market-feed files last written 19 Nov.
- Worker running; scheduler off by design.
- API health: `tradingMode: paper`, `liveTradingEnabled: false`.

**Not re-verified in this pass.** The 130 detailed IDs of [REQUIREMENTS_TRACEABILITY.md](REQUIREMENTS_TRACEABILITY.md) carry statuses from 24–31 October. They were superseded in substance by the module reports since then, but were **not** re-checked one by one here. Re-checking them is backlog item B-00 in [PHASE5_9_PLAN.md](PHASE5_9_PLAN.md).

**The core rule for every row.** TWINS has never run a real item through to a closed paper trade. So no end-to-end workflow is VERIFIED_COMPLETE, whatever its parts' tests say.

## 1. Phase 5 — stabilisation and deployment

| ID | Requirement | Status | Evidence | Missing work | Pri | Depends on | Risk | Acceptance |
|---|---|---|---|---|---|---|---|---|
| P5-01 | Transfer approved changes to :3180 safely | VERIFIED_COMPLETE (process) | `tools/local-persistent/twins-local.sh` `build-frontend` / `restart-frontend` (web only); rollback copies `~/.twins-local/frontend.before-*` (7 kept); last use 26 Nov 15:49 UTC | Phase 4/4.1 transfer itself (owner yes) | P0 | owner approval | low (web only, no migration) | BUILD_INFO names the commit; :3180/login 200; rollback rehearsed |
| P5-02 | Back up app and database | VERIFIED_COMPLETE | `backup` (pg_dump custom format) before every deploy; `twins-local-20261126T154719Z.dump` | — | P0 | — | — | dump exists, size > 0, restore-check passes |
| P5-03 | Verify backup integrity and restore | VERIFIED_COMPLETE locally; off-host **BLOCKED_EXTERNAL_DEPENDENCY** | `restore-check` restores into a scratch DB and compares counts (used 26 Nov) | off-host destination (G-17) | P1 | owner: a destination | data loss if the disk fails | restore from the off-host copy rehearsed |
| P5-04 | Reviewed migrations only | VERIFIED_COMPLETE (process) | `pending-migrations` proof before each `up`; rehearsals `MIGRATION_00xx_REHEARSAL_*.md`; verify-db 59 checks | — | P0 | — | — | pending = 0 or rehearsed |
| P5-05 | Verify admin and trader accounts separately | IMPLEMENTED_UNVERIFIED | role, isolation and journey browser specs on the stub; ten-trader integration test | a real check by the owner on :3180 (Claude never signs in as the owner's accounts) | P0 | owner | role leak | owner signs in as each role and follows a written checklist |
| P5-06 | Verify real data, permissions, isolation, empty states | IMPLEMENTED_UNVERIFIED | empty states tested on every screen in both themes (sweep); forced RLS tested | live check on :3180 after transfer | P0 | P5-01 | — | checklist per screen against the live counts |
| P5-07 | API, worker, scheduler, Telegram capture health | PARTIALLY_IMPLEMENTED | health route; Operations Centre; heartbeats; capture up 22 h; scheduler off by design | external alert destination (G-13); scheduler run needs owner approval (Yahoo call) | P1 | G-13, D-decision | outages go unnoticed | a stopped capture raises an external alert within N minutes |
| P5-08 | Paper-only and live-disabled safeguards | VERIFIED_COMPLETE | health `liveTradingEnabled:false`; config refuses live without `tradingMode=live` (`packages/config/src/index.ts:42-44`); Kite allow-list refuses order verbs (`tests/unit/kite/allowlist.test.ts`); order adapter triple-locked (`packages/execution/src/live/kiteOrderAdapter.ts`, D24: engine gate, locked transport, read-only client); nothing constructs it | — | P0 | — | — | an order attempt is refused at each lock (tests) |
| P5-09 | Record build, rollback, evidence | VERIFIED_COMPLETE (process) | BUILD_INFO; PHASE3_DEPLOY_PLAN §7; fingerprint scripts | — | P0 | — | — | deploy record written |

## 2. Phase 6 — intelligence and data engine

| ID | Requirement | Status | Evidence | Missing work | Pri | Depends on | Risk | Acceptance |
|---|---|---|---|---|---|---|---|---|
| DI-01 | Telegram signals and news ingestion | VERIFIED_COMPLETE (capture); parsing IMPLEMENTED_UNVERIFIED | TDLib capture, `services/telegram-capture`; raw preservation and edits; durable intake outbox; parser v4; 72 real messages, every claim refused for a true reason | a claim that passes resolution needs the Kite contract master (DI-03) | P1 | DI-03 | — | a real claim reaches research with a resolved contract |
| DI-02 | Approved market-data providers | **BLOCKED_EXTERNAL_DEPENDENCY** (continuous feed); Kite owner feed IMPLEMENTED | `packages/kite` (read-only client); owner feed files (last 19 Nov); Upstox and Dhan adapters built (`R4_UPSTOX_INTEGRATION.md`, `R4_DHAN_INTEGRATION.md`) | fresh data during market hours (G-8): the Kite token is daily; continuous ticks need the Connect plan and an owner decision on scheduled refresh | P0 | owner: plan, daily sign-in or decision | none (fails closed) | quotes < 60 s old during market hours, recorded with source and time |
| DI-03 | Instrument and contract master | INTEGRATION_PENDING | `packages/ingestion/src/instruments.ts`, `packages/signals/src/options/canonicalContract.ts`; quant instruments; sizing terms form (0089 era); instrument dump file 19 Nov | official sizing terms and fee schedules on :3180: 0 rows (G-5) | P0 | owner: official documents | nothing can be sized (refuses) | each traded underlying has a dated, referenced lot/tick/freeze row |
| DI-04 | Historical market data | INTEGRATION_PENDING / **BLOCKED_EXTERNAL_DEPENDENCY** | import doors: CSV, canonical, provider (provider import off); quality checks; universe basis (0089) | licensed history (G-7); 0 datasets live | P1 | owner: licence | invalid backtests if unlicensed | a licensed dataset imported with quality OK |
| DI-05 | Options chain snapshots | INTEGRATION_PENDING | live chain from the owner feed (`GET /quant/options-chain`, Market screen); historical option observations import (`/quant/options`). Step 17: a provider-free worker cycle stores the owner feed's option-quote snapshot once per data time, append-only (`services/worker/src/optionSnapshots.ts`, `packages/shared/src/options/snapshots.ts`, migration 0094; tests `tests/integration/ops/optionSnapshots.test.ts`, `tests/unit/options/optionSnapshots.test.ts`). Migration 0094 and the code are on :3180 since 28 Nov (`DEPLOY_P5_P9_2026-11-28.md`); the cycle is OFF there | the owner's yes to switch the cycle on, and fresh feed data (DI-02); Kite chain rows carry no IV (G-31). No real snapshot series is stored | P1 | DI-02 | — | a timed snapshot series stored with source and time; history comparable |
| DI-06 | News and economic events | PARTIALLY_IMPLEMENTED | news source registry and lifecycle (0084); Telegram NEWS route; `event_blackouts`, `macro_observations` tables; macro provider stubs | FRED key (G-4); entity extraction is shallow (G-2); web crawl OFF | P2 | owner: key | events ignored in research | an event within a blackout window blocks a candidate in research |
| DI-07 | Exchange calendar and trading sessions | INTEGRATION_PENDING | session by clock (`frontend/src/lib/marketClock.ts`, `packages/planning/src/risk.ts`); the holiday-calendar file provider `twins-holiday-calendar-v1` (`packages/agents/src/agents/calendarProviders.ts`) and the calendar agent (`packages/agents/src/agents/marketCalendar.ts`), tested in `tests/unit/agents/calendarMacroConfig.test.ts` and `tests/unit/agents/marketCalendar.test.ts`; with no file the agent returns `HOLIDAY_CALENDAR_NOT_CONFIGURED` | an official NSE holiday list (G-4, D18): none is configured, so the calendar has not answered on real dates | P1 | owner: official list | trades on a holiday attempted (refused later) | holiday list loaded with its source; the agent answers |
| DI-08 | Corporate actions | NOT_IMPLEMENTED | searched `corporateAction\|splitAdjust\|bonusIssue`: only a news-classification label | full design (source, adjustment rules); "where relevant" (index options may not need it) | P3 | licensed source | split-unadjusted backtests | adjustment events applied and recorded per dataset |
| DI-09 | Source-level health monitoring | INTEGRATION_PENDING | Data Sources board (4.1); Operations Centre; `packages/providers/src/sourceHealth.ts`; capture-gap alert rule (`packages/alerting/src/captureGap.ts`). Since step 8: a freshness policy per source kind (`packages/shared/src/ops/freshness.ts`). Step 13: the `ops.data.feed_stale` rule (`services/scheduler/src/opsAlerts.ts`; `tests/integration/ops/canaryFeedAlerts.test.ts`, `tests/unit/ops/canaryFeedAlerts.test.ts`). Step 22: capture gaps and delay per channel (`PHASE9_STEP22_CAPTURE_COVERAGE.md`). On :3180 the scheduler runs since 28 Nov 16:53 UTC and opened 6 `ops.data.feed_stale` alerts in the app (`DEPLOY_P37_P41_2026-11-28.md` §5) | an external alert destination (G-13, O3): alerts are shown in the app only and are delivered nowhere | P1 | G-13 | silent outages (G-1 happened) | a source silent past its cadence raises an alert outside the app |
| DI-10 | Freshness and staleness detection | IMPLEMENTED_UNVERIFIED (one real breach alerted in the app, 28 Nov) | per-use gates: paper fill needs a price < 60 s (D23); scan data-quality gate (`packages/ingestion/src/dataQuality.ts`, `packages/opportunity/src/scan.ts`). `freshness-policy-v1`, per source kind (`packages/shared/src/ops/freshness.ts`), shown in `frontend/src/components/admin/FeedQualityPanel.tsx`; breach rule `ops.data.feed_stale` (`services/scheduler/src/opsAlerts.ts`; `tests/integration/ops/canaryFeedAlerts.test.ts`). On :3180 the rule raised 6 alerts for the feed files of 19 Nov (`DEPLOY_P37_P41_2026-11-28.md` §5) | the thresholds are the policy's own defaults, not confirmed by the owner; no fresh feed has been judged on the instance, so only the stale side has been seen; the screen was not checked signed in | P2 | owner: thresholds | — | thresholds recorded and shown; a breach is an alert |
| DI-11 | Missing-data detection | IMPLEMENTED_UNVERIFIED | dataset import counts missing and suspect bars (`packages/quant/src/dataset.ts`); WARNINGS quality blocks validation | real dataset | P2 | DI-04 | — | a real dataset's gaps reported |
| DI-12 | Duplicate detection | VERIFIED_COMPLETE (Telegram); IMPLEMENTED_UNVERIFIED (candidates, replays) | unique keys and event idempotency in intake (`packages/ingestion`); signal duplicates in replay (`packages/quant/src/replay.ts`); candidate `dedupeKey` (`packages/opportunity/src/candidate.ts`) | — | P2 | — | — | re-delivery is a no-op (tests) |
| DI-13 | Timestamp and timezone normalisation | IMPLEMENTED_UNVERIFIED | timestamptz throughout; imports refuse times without an offset; IST/UTC conversion in the WhatsApp converter | exchange-session date derivation tied to the calendar (DI-07) | P2 | DI-07 | wrong session attribution | session dates derived from the calendar |
| DI-14 | Instrument identity validation | IMPLEMENTED_UNVERIFIED | canonical contracts; the master check on every dataset import; contract resolution in signals | live master (DI-03) | P1 | DI-03 | — | an unknown contract is refused with its reason |
| DI-15 | Data lineage and provenance | VERIFIED_COMPLETE | provenance labels (REAL/DELAYED/FIXTURE/SIMULATED) end to end; immutable evidence (0082); hash-chained audit verified live at deploy (`npm run audit:verify`) | — | P1 | — | — | chain verifies; every figure names its source |
| DI-16 | Reconciliation between providers | NOT_IMPLEMENTED | searched `reconcileProvider\|crossProvider\|compareProviders\|failover`: none (G-6) | design + a second live provider | P2 | Upstox credentials | single point of failure | two providers' quotes compared; divergence flagged |
| DI-17 | Retry, dead-letter and recovery | VERIFIED_COMPLETE (intake outbox); IMPLEMENTED_UNVERIFIED (inbox retry 0088) | durable outbox on live (7 completed, 1 pending, 0 dead); inbox retry with back-off and dead-letter | real external channel to retry | P2 | NT-02 | — | — |
| DI-18 | Clear unavailable-data explanations | VERIFIED_COMPLETE | every screen states unavailable data in words (47-screen sweeps, both themes); agents return coded UNAVAILABLE | — | — | — | — | — |
| DI-19 | Multi-timeframe technical analysis | IMPLEMENTED_UNVERIFIED | resampled confluence timeframes (`packages/opportunity/src/config.ts:16`); technical-structure and price-action agents | fresh data | P1 | DI-02 | — | a scan uses ≥ 2 timeframes on real bars |
| DI-20 | Market regime: trend, range, volatility | IMPLEMENTED_UNVERIFIED | `packages/agents/src/regime/market.ts` (TRENDING_UP/DOWN, RANGE_BOUND, HIGH/LOW_VOLATILITY); `market_regimes` table; regime provider wired into research over the owner feed (G-3 closed in the repository) | scanner/decision `regime` field still null (owner decision); fresh data | P1 | DI-02 | regime ignored in decisions | regime recorded on each candidate and decision |
| DI-21 | Breadth and sector strength | NOT_IMPLEMENTED / **BLOCKED_EXTERNAL_DEPENDENCY** | constituent provider stubs only (`packages/agents/src/agents/constituentProviders.ts`) | index constituents source (licence) | P3 | licence | — | breadth from a licensed constituent list |
| DI-22 | Event-driven market context | INTEGRATION_PENDING | event blackouts in the market gates (`packages/risk/src/market/windows.ts`; `tests/unit/risk/marketGates.test.ts`); calendar agent (`packages/agents/src/agents/marketCalendar.ts`; `tests/integration/agents/calendarMacroAgents.test.ts`); step 31 event scenarios measured from history (`packages/risk/src/stress/eventScenarios.ts`; `tests/unit/risk/eventScenarios.test.ts`) | calendar and macro sources (DI-06/07, D18) are the owner's: with none configured, no real event has been considered | P2 | DI-06, DI-07 | — | — |
| DI-23 | Volatility and liquidity monitoring | IMPLEMENTED_UNVERIFIED | liquidity agent; volatility in reduce-only sizing (`packages/risk/src/sizing/reduceOnly.ts`) | live data | P2 | DI-02 | — | — |
| DI-24 | OI and OI change | IMPLEMENTED_UNVERIFIED | chain analytics (`packages/shared/src/options/chain.ts`), OI walls; field coverage | live OI history | P1 | DI-05 | — | — |
| DI-25 | OI buildup / unwinding classification | IMPLEMENTED_UNVERIFIED | step 7: `classifyOiBuildup` in `packages/shared/src/options/analytics.ts` (four readings plus "no clear signal", thresholds stated), served by `apps/api/src/feedAnalytics.ts`; tests `tests/unit/shared/optionsAnalytics.test.ts`, `tests/unit/api/feedAnalytics.test.ts`, `tests/integration/ops/optionSnapshots.test.ts`. On :3180 since 28 Nov (`DEPLOY_P5_P9_2026-11-28.md`) | on the live feed the answer is UNAVAILABLE: it needs two observations of the same contract, and the snapshot history is off (DI-05). Never classified on real data | P2 | DI-05 history | mislabelled positioning | documented method; tested on a fixture series |
| DI-26 | Implied and historical volatility | IMPLEMENTED_UNVERIFIED (HV, provider IV); own IV INTEGRATION_PENDING (D9) | ATM IV and term structure from provider IV (`packages/shared/src/options/termStructure.ts`). Step 7: historical volatility, close-to-close and Parkinson, with method and window (`historicalVolatility` in `packages/shared/src/options/analytics.ts`; `tests/unit/shared/optionsAnalytics.test.ts`), shown in `frontend/src/components/desk/OptionsAnalyticsPanel.tsx`. A read-only check on the 19 Nov feed files gave HV figures (`PHASE6_DATA_ENGINE.md` §2). TWINS's own IV solver exists (`impliedVolatility` in `packages/shared/src/options/pricing.ts`; `tests/unit/shared/optionsPricing.test.ts`) | the own IV is not run without a risk-free rate (D9); Kite chain rows carry no IV (G-31); HV on fresh bars needs DI-02 | P1 | D9, DI-02 | — | HV and IV shown with method and window |
| DI-27 | IV rank and percentile | IMPLEMENTED_UNVERIFIED | step 7: `ivRankPercentile` in `packages/shared/src/options/analytics.ts` (at least 60 observations within 365 days; the IV source is named), served by `apps/api/src/feedAnalytics.ts`; tests `tests/unit/shared/optionsAnalytics.test.ts`, `tests/integration/ops/optionSnapshots.test.ts`. On :3180 since 28 Nov (`DEPLOY_P5_P9_2026-11-28.md`) | on the live feed the answer is UNAVAILABLE: no IV history is stored (DI-05 is off) and Kite gives no IV (G-31; a model IV needs D9). Never ranked on real data | P3 | DI-26, DI-05 history | misleading rank on short history | shown only with a stated minimum history |
| DI-28 | Delta, Gamma, Theta, Vega | INTEGRATION_PENDING (D9) | provider-reported or model-derived Greeks are stored with their basis (options import). TWINS has its own model, `bsm-generalised-v1` (`valueOption` in `packages/shared/src/options/pricing.ts`; `tests/unit/shared/optionsPricing.test.ts`), stated beside the provider's figures by the options-risk agent (`packages/agents/src/agents/optionsRisk.ts`; `tests/unit/agents/optionsRisk.test.ts`). The 27 Nov search (`blackScholes\|computeGreeks`) did not match its names | no risk-free rate is configured (D9, rate and carry convention), so the model derives nothing; `GET /quant/options-analytics` reports `riskFreeRate: null` | P2 | D9 | — | Greeks with model, inputs and basis |
| DI-29 | Greeks aggregation and exposure | BACKEND_ONLY | step 7: `aggregateGreeks` in `packages/shared/src/options/analytics.ts` (net delta, gamma, theta and vega of signed positions; PARTIAL with counts), unit-tested in `tests/unit/shared/optionsAnalytics.test.ts`. No route, worker or screen calls it (searched `aggregateGreeks`: the function and its test only) | wire it to the trader's positions (a route and a screen); its inputs also wait on DI-28 (D9) | P3 | DI-28 | — | — |
| DI-30 | Put-call ratio with documented method | IMPLEMENTED_UNVERIFIED | `packages/shared/src/options/chain.ts`, options-risk agent | method note on screen | P2 | DI-05 | — | — |
| DI-31 | Volatility skew and term structure | IMPLEMENTED_UNVERIFIED | `termStructure.ts` (5 tests); skew in chain analytics; Market panel shows the IV gap | provider IV (G-31) | P2 | DI-26 | — | — |
| DI-32 | Bid-ask spread and liquidity | IMPLEMENTED_UNVERIFIED | liquidity agent; spread in replay/simulation (`packages/quant/src/simulate.ts`) | — | P2 | DI-02 | — | — |
| DI-33 | Expiry and strike-level coverage | IMPLEMENTED_UNVERIFIED | Options coverage screen (field × dataset matrix, contracts by underlying) | data | P2 | DI-04 | — | — |
| DI-34 | Every metric shows source, time, method, availability | PARTIALLY_IMPLEMENTED | source and time on every figure; availability statements everywhere | a method note per derived metric (PCR, skew, regime) is not on every screen | P2 | — | — | each derived metric links its method |

## 3. Phase 7 — independent opportunity engine

| ID | Requirement | Status | Evidence | Missing work | Pri | Depends on | Risk | Acceptance |
|---|---|---|---|---|---|---|---|---|
| OE-01 | Scan an approved universe | IMPLEMENTED_UNVERIFIED (REAL_DATA up to "no setup") | `packages/opportunity/src/scan.ts`, `cycle.ts`; owner feed: NIFTY, BANKNIFTY; 1 real scan 19 Nov | fresh data (DI-02); universe beyond two indices | P0 | DI-02 | — | scheduled scans in market hours on fresh data |
| OE-02 | Independently configured strategies | PARTIALLY_IMPLEMENTED | five setup detectors (`packages/opportunity/src/setups.ts`); strategy gate (`packages/quant/src/eligibility.ts`) | mean-reversion and options-specific detectors; an APPROVED strategy version (0 live, G-7) | P1 | DI-04 | — | ≥ 1 validated strategy gates candidates |
| OE-03 | Candidates without any Telegram claim | VERIFIED_COMPLETE (independence) | origin INDEPENDENT on candidates; the real 19 Nov scan produced a candidate with no claim | — | — | — | — | — |
| OE-04 | Validate instrument, expiry, contract | IMPLEMENTED_UNVERIFIED | `packages/opportunity/src/contractChoice.ts`; instrument verification agent | live master (DI-03) | P1 | DI-03 | — | — |
| OE-05 | Technical, options, liquidity and regime analysis | IMPLEMENTED_UNVERIFIED | 13 research agents; regime (DI-20) | fresh data | P1 | DI-02 | — | — |
| OE-06 | Entry, invalidation, stop, target scenarios | IMPLEMENTED_UNVERIFIED | candidate levels; mandatory stop-loss rule (`packages/stop-loss`); reward:risk screen | — | P1 | — | — | — |
| OE-07 | Explainable confidence and ranking | IMPLEMENTED_UNVERIFIED | `packages/opportunity/src/rank.ts`; `packages/confidence/src/score.ts` | — | P2 | — | — | — |
| OE-08 | Supporting and contradicting evidence | IMPLEMENTED_UNVERIFIED | `rank.ts`, `scan.ts`, `lifecycle.ts` record contradictions | — | P2 | — | — | — |
| OE-09 | Duplicate and correlated candidates | IMPLEMENTED_UNVERIFIED | exact duplicates by `dedupeKey`. Step 9: correlated proposals on the same side are one exposure, measured by `pearson-log-returns-v1` (`packages/opportunity/src/correlation.ts`, used by `packages/opportunity/src/scan.ts` and `cycle.ts`); the strongest is kept and names the ones it holds, the others are recorded as held (`tests/unit/opportunity/step9Engine.test.ts`). Step 11: identical proposals on one bar are merged (`same-exposure-merge-v1`; `tests/unit/opportunity/sameExposure.test.ts`). A rerun on the 19 Nov feed files held 16 proposals (`PHASE7_STEP9_OPPORTUNITY_ENGINE.md`). On :3180 since 28 Nov (`DEPLOY_P5_P9_2026-11-28.md`) | the 0.8 threshold is the owner's to confirm; no scan on fresh data has run on the instance (DI-02), so nothing has been held there | P2 | DI-02 | crowded exposure | two correlated candidates are linked and one is held |
| OE-10 | Deterministic risk and eligibility gates | IMPLEMENTED_UNVERIFIED | risk package; eligibility gate; refusals recorded | live sizing data (DI-03) | P0 | DI-03 | — | — |
| OE-11 | Lifecycle and audit history | IMPLEMENTED_UNVERIFIED | candidate events; audit chain | — | P2 | — | — | — |
| OE-12 | Separate Telegram claims, independent opportunities and **admin-created manual ideas** | IMPLEMENTED_UNVERIFIED | origins TELEGRAM / INDEPENDENT kept apart end to end. Step 9: a third origin, ADMIN_IDEA (migration 0090; `apps/api/src/adminIdeaApi.ts`, `frontend/src/components/desk/AdminIdeaForm.tsx`), refused by the same risk rule as any other candidate (`tests/integration/opportunity/adminIdea.test.ts`, `tests/unit/opportunity/adminIdea.test.ts`). On :3180 since 28 Nov, 0090 applied (`DEPLOY_P5_P9_2026-11-28.md`) | no administrator has entered a real idea on the instance | P2 | owner: confirm the need | a manual idea must never skip gates | a manual idea goes through the same research and risk |
| OE-13 | Never present the Telegram parser as the independent engine | VERIFIED_COMPLETE | separate packages, origins and screen labels; "Telegram-originated" vs "Independently discovered" chips | — | — | — | — | — |

## 4. Phase 8 — decision to paper-trade lifecycle

| ID | Requirement | Status | Evidence | Missing work | Pri | Depends on | Risk | Acceptance |
|---|---|---|---|---|---|---|---|---|
| LC-01 | The whole chain from input to learning attribution | IMPLEMENTED_UNVERIFIED | ten-trader chain integration test; every stage built ([TWINS_MASTER_ARCHITECTURE.md](TWINS_MASTER_ARCHITECTURE.md)) | **no real item has ever reached a closed paper trade** | P0 | DI-02, DI-03, owner Access Code | — | one real candidate to a closed paper trade with costs and attribution |
| LC-02 | **Admin approval** step before distribution | IMPLEMENTED_UNVERIFIED | Step 10: the administrator's final review before distribution (migration 0091; `packages/database/src/stores/reviewStore.ts`, `frontend/src/components/desk/AdminReviewQueue.tsx`); a candidate reaches decision and risk only after a recorded review (`tests/integration/distribution/adminApprovalGate.test.ts`, `tests/integration/acceptance/workflow3and4.test.ts`). Step 42: the administrator's versioned automatic-release rule (migration 0100; `apps/api/src/autoReleaseApi.ts`; `tests/integration/distribution/autoRelease.test.ts`), off until saved; a person's review always wins. On :3180: 0091 since 28 Nov (`DEPLOY_P5_P9_2026-11-28.md`) and 0100 since 28 Nov (`DEPLOY_P42_P43_2026-11-28.md`), with no automatic-release rule saved. An administrator still cannot act on a trader's own decision (D25) | the gate default `required` is the owner's to confirm (O10); no real candidate has been reviewed or distributed on the instance | P1 | owner decision | an unreviewed idea reaching traders | a candidate reaches traders only after a recorded admin approval |
| LC-03 | Trader eligibility and allocation | IMPLEMENTED_UNVERIFIED | policy versions, groups, ceilings (0071); reassignment (0088) | a trader with an Access Code on :3180 | P0 | owner | — | — |
| LC-04 | Distribution and trader notification | IMPLEMENTED_UNVERIFIED (in-app) | inbox (0086), delivery log, expiry, fingerprints | — | P0 | — | — | — |
| LC-05 | Authenticated trader approval | IMPLEMENTED_UNVERIFIED | card-fingerprint approval through the approval service with re-checks (`APPROVAL_AND_EXECUTION_SPEC.md`) | — | P0 | — | — | — |
| LC-06 | Paper entry; stop/target monitoring; partial booking; final exit | IMPLEMENTED_UNVERIFIED | `packages/paper` (manager, adaptive management, pnl), `packages/execution/src/monitor.ts` | real run | P0 | LC-01 | — | — |
| LC-07 | P&L and cost reconciliation | IMPLEMENTED_UNVERIFIED | Indian charges from fee schedules; reconciliation check | fee schedules live (DI-03) | P0 | DI-03 | — | — |
| LC-08 | Learning attribution of the outcome | IMPLEMENTED_UNVERIFIED | outcome attribution; learning cycles (1 445+, nothing to learn) | a closed trade | P1 | LC-01 | — | — |
| RK-01 | Per-trader capital limits; position sizing | IMPLEMENTED_UNVERIFIED | `packages/risk/src/sizing`; per-trader capital and policy | sizing terms (DI-03) | P0 | DI-03 | — | — |
| RK-02 | Maximum open positions | IMPLEMENTED_UNVERIFIED | `maxConcurrentPositions` (`packages/planning/src/risk.ts`, `userSettings.ts`) | — | P1 | — | — | — |
| RK-03 | Instrument and sector concentration | PARTIALLY_IMPLEMENTED | concentration limits in the portfolio engine (`packages/risk/src/portfolio`) | sector needs a sector map (DI-21) | P2 | DI-21 | — | — |
| RK-04 | Correlation exposure | PARTIALLY_IMPLEMENTED | `packages/risk/src/correlation/matrix.ts`, used by the worker (`services/worker/src/index.ts`); correlation groups in the pre-flight (`packages/planning/src/risk.ts:30`) | correlation from real bars (G-11) | P2 | DI-02 | — | — |
| RK-05 | Daily and weekly loss limits | IMPLEMENTED_UNVERIFIED | hash-chained breakers, daily 2% / weekly 5% (`packages/risk/src/breakers`) | — | P0 | — | — | — |
| RK-06 | Drawdown governor | IMPLEMENTED_UNVERIFIED | drawdown halt/reduce in the pre-flight (`packages/planning/src/risk.ts:109-129`); the separate `packages/risk/src/drawdown/governor.ts` has no caller | decide which one is authoritative; retire the other | P1 | — | two drawdown definitions | one governor, tested |
| RK-07 | Volatility-adjusted risk | PARTIALLY_IMPLEMENTED | reduce-only multiplier with a volatility ratio (`packages/risk/src/sizing/reduceOnly.ts`) is wired, but the worker passes `volatilityRatio: null` and `drawdownPct: null` ("no source yet", `services/worker/src/index.ts:493-494`), so both factors are OFF | a volatility baseline from bars and the account drawdown as inputs | P2 | DI-02 | size not reduced in volatile markets | the factor shrinks size on a high-volatility fixture |
| RK-08 | Scenario and stress testing | IMPLEMENTED_UNVERIFIED | `packages/risk/src/stress/scenarios.ts` (pure, unit-tested). Step 6: the builder `packages/planning/src/stress.ts`, the trader-only `GET /risk/stress?accountId` (`apps/api/src/userApi.ts`; `tests/unit/api/userApi.test.ts`, `tests/integration/api-contracts/paperAndControlShapes.test.ts`) and the read-only stress section of Capital & Risk (`frontend/src/components/control/StressSection.tsx`; `frontend/e2e/riskStress.spec.ts`). Step 31 adds event scenarios beside it (DI-22). The pre-trade what-if simulator (`packages/planning/src/simulator.ts`) is wired through `packages/planning/src/evaluate.ts`. On :3180 since 28 Nov (`DEPLOY_P5_P9_2026-11-28.md`: `/risk/stress` answers 401 without a session) | there are 0 positions on the instance, so no real portfolio has been stressed | P2 | — | — | a portfolio stress result shown with its assumptions |
| RK-09 | Circuit breakers; emergency kill switch | IMPLEMENTED_UNVERIFIED (kill switch visible live: Off) | breakers; kill switch in readiness and Platform overview | — | P0 | — | — | — |
| RK-10 | Immutable risk-decision records | VERIFIED_COMPLETE | hash-chained risk decisions and audit (`packages/audit-chain`); 36 real PENDING decisions recorded earlier; chain verified at deploy | — | — | — | — | — |
| RK-11 | Exposure governor | **BACKEND_ONLY** | `packages/risk/src/exposure/governor.ts` has no caller (searched) | wire or retire | P3 | — | — | — |
| PX-01 | Market and limit orders | IMPLEMENTED_UNVERIFIED | market entry; limit entry request path (Phase 2) | — | P0 | — | — | — |
| PX-02 | Stop (entry) orders | NOT_IMPLEMENTED | stop exits exist; **no stop-entry order type** in `packages/paper` (searched `STOP_MARKET\|stopOrder`) | stop-entry simulation | P3 | — | — | — |
| PX-03 | Spread, slippage, Indian costs | IMPLEMENTED_UNVERIFIED | slippage config; charges from fee schedules | fee schedules live | P0 | DI-03 | — | — |
| PX-04 | Partial fills; rejected orders; order expiry | IMPLEMENTED_UNVERIFIED | `fillFraction`; refusals recorded; an entry never outlives its decision | — | P1 | — | — | — |
| PX-05 | Price-gap handling | IMPLEMENTED_UNVERIFIED | gap-through in the simulator and stress (`packages/planning/src/simulator.ts`, `stress/scenarios.ts`). Step 6 found that a paper stop exit already fills at the observed price less slippage, so a gap through the stop is booked at the gapped price and never at the stop (`packages/execution/src/position.ts`); proven on real PostgreSQL in `tests/integration/trading/stage07.test.ts` (case B-12: from 100 the next price is 90, through the 98 stop) | there are 0 paper positions on the instance, so no real gapped exit has been booked | P2 | — | stop filled at an impossible price | a gapped stop fills at the open, recorded as such |
| PX-06 | Duplicate-order prevention; reconciliation; lifecycle history | IMPLEMENTED_UNVERIFIED | idempotency keys; reconciliation check; execution events | — | P1 | — | — | — |
| NT-01 | In-app notifications | IMPLEMENTED_UNVERIFIED | inbox, alerts, notification markers | — | P0 | — | — | — |
| NT-02 | Telegram bot delivery | INTEGRATION_PENDING (deployed 28 and 29 Nov 2026; no bot connected) | the trader bot (`apps/api/src/traderBot.ts`, migration 0101): a trader links their own private chat with a one-time code; each approval request is sent once as a TELEGRAM_BOT delivery of the inbox item (the delivery row records SENT with the message id, or FAILED with its code); Approve / Reject redeem the single-use link token through the same inbox path and approval service; paper results reported once each. Proved with a fake Telegram on a real database (`tests/integration/telegram/traderBot.test.ts`). Step 44: the platform owner connects the bot in the Integration Hub, and the API starts, swaps and stops it by that connection (migration 0102; `tests/integration/telegram/traderBotHub.test.ts`). On :3180: 0101 since 28 Nov (`DEPLOY_P42_P43_2026-11-28.md`) and 0102 since 29 Nov (`DEPLOY_P44_2026-11-29.md`); no bot is connected, so the bot is off | the owner's bot token, pasted in the Integration Hub; then each trader links a chat. No real message has been sent or received | P2 | owner credential | claiming delivery that did not happen | delivery receipt recorded per message |
| NT-03 | WhatsApp delivery | INTEGRATION_PENDING / **BLOCKED_EXTERNAL_DEPENDENCY** | `apps/api/src/integrations/adapters/whatsapp.ts`; investigation `WHATSAPP_INVESTIGATION_2026-11-19.md` | WhatsApp Business account and template approval | P3 | owner + Meta approval | — | — |

## 5. Phase 9 — learning, backtesting and performance

| ID | Requirement | Status | Evidence | Missing work | Pri | Depends on | Risk | Acceptance |
|---|---|---|---|---|---|---|---|---|
| LB-01 | Outcome tracking and strategy attribution | IMPLEMENTED_UNVERIFIED | `packages/outcomes`; attribution (`OUTCOME_ATTRIBUTION.md`) | closed trades | P1 | LC-01 | — | — |
| LB-02 | Entry and exit quality; stop and target performance | IMPLEMENTED_UNVERIFIED | MFE/MAE in R (`packages/paper/src/learning.ts`, `packages/quant/src/learning.ts`); targets hit | — | P2 | LC-01 | — | — |
| LB-03 | Realised, unrealised and cost-adjusted P&L; trader and platform performance | IMPLEMENTED_UNVERIFIED | Performance, Insights, Portfolio screens; `packages/paper/src/pnl.ts` | — | P1 | LC-01 | — | — |
| LB-04 | Learning engine: collect, analyse, attribute, drift, calibrate, propose, human review, release, monitor, roll back | IMPLEMENTED_UNVERIFIED | `LEARNING_ENGINE_COMPLETION_REPORT.md`; proposals need a person; versioned releases with rollback events | real outcomes | P1 | LC-01 | — | — |
| LB-05 | Never silently modify strategy or risk policy | VERIFIED_COMPLETE | proposals only; release needs a person's yes (tests); risk is deterministic and cannot be loosened by learning | — | — | — | — | — |
| LB-06 | Historical replay; out-of-sample; walk-forward | IMPLEMENTED_UNVERIFIED | `packages/quant/src/validation.ts`, `splits.ts` (purge, embargo) | licensed data (DI-04) | P1 | DI-04 | — | — |
| LB-07 | Point-in-time universe; survivorship controls | IMPLEMENTED_UNVERIFIED | universe basis (0089); survivorship criterion mandatory for multi-instrument runs | — | P2 | DI-04 | — | — |
| LB-08 | Costs and slippage in backtests; sensitivity; drawdown; risk-adjusted | IMPLEMENTED_UNVERIFIED | `simulate.ts`, `metrics.ts`, sensitivity in `run.ts` | — | P2 | DI-04 | — | — |
| LB-09 | Look-ahead and leakage prevention | IMPLEMENTED_UNVERIFIED | purge and embargo; signals scored only on bars after their message (replay) | — | P1 | — | — | — |
| LB-10 | Reproducible runs (dataset, configuration, code version) | IMPLEMENTED_UNVERIFIED | dataset checksum, result checksum, algorithm versions. Step 12: the git commit of the code is recorded per run at claim and cannot change once the run has finished (migration 0092, `code_commit`; `packages/quant/src/service.ts`, `packages/database/src/stores/quantStore.ts`); a rerun of the same configuration on the same code has the same checksum (`tests/integration/quant/runLineage.test.ts`, `tests/integration/acceptance/workflow7.test.ts`). On :3180 since 28 Nov (`DEPLOY_P5_P9_2026-11-28.md`) | there are 0 datasets and 0 runs on the instance (DI-04), so no real run carries a commit | P2 | — | an unreproducible result | each run records the commit; a rerun gives the same checksum |

## 6. Part 4 — the twenty advanced capabilities

| # | Capability | Status | Evidence | Missing | Pri |
|---|---|---|---|---|---|
| 1 | Event-driven processing | IMPLEMENTED_UNVERIFIED | durable intake outbox; BullMQ queues; inbox dispatch | an event catalogue document | P2 |
| 2 | Idempotency and duplicate events | VERIFIED_COMPLETE (intake) / IMPLEMENTED_UNVERIFIED (elsewhere) | idempotency keys in stores; intake no-op on re-delivery | — | — |
| 3 | Point-in-time data and snapshots | INTEGRATION_PENDING | point-in-time scan inputs; immutable evidence; universe basis; step 17: the option-quote snapshot history (DI-05: `services/worker/src/optionSnapshots.ts`, migration 0094; `tests/integration/ops/optionSnapshots.test.ts`) | the snapshot cycle is OFF on :3180 until the owner's yes, and the feed is stale (DI-02); it stores option quotes only | P1 |
| 4 | Data lineage and evidence ledger | VERIFIED_COMPLETE | 0082 immutable evidence; provenance labels; audit chain | — | — |
| 5 | Strategy registry and version control | IMPLEMENTED_UNVERIFIED | playbooks and versions; quant strategy versions with rollback | 0 live strategies | P1 |
| 6 | Explainable decision and risk records | IMPLEMENTED_UNVERIFIED | decision packages with reasons; risk decisions with check results | — | — |
| 7 | Portfolio-level scenario analysis | IMPLEMENTED_UNVERIFIED | the stress library on a route and the Capital & Risk screen (RK-08: `packages/planning/src/stress.ts`, `frontend/e2e/riskStress.spec.ts`); event scenarios (`packages/risk/src/stress/eventScenarios.ts`; `tests/unit/risk/eventScenarios.test.ts`) | 0 positions on the instance; event scenarios need the owner's calendar history and a daily dataset (RA-07) | P2 |
| 8 | Strategy correlation and crowding | PARTIALLY_IMPLEMENTED | crowding of candidates: correlated proposals are held as one exposure and same-bar duplicates are merged (OE-09: `packages/opportunity/src/correlation.ts`; `tests/unit/opportunity/step9Engine.test.ts`, `tests/unit/opportunity/sameExposure.test.ts`) | correlation between strategies (their returns) is not built (searched `strategyCorrelation\|crowding`: none); it needs a design, and backtest runs to compare | P3 |
| 9 | Provider failover and reconciliation | NOT_IMPLEMENTED | DI-16 | second provider | P2 |
| 10 | Model and strategy performance monitoring | IMPLEMENTED_UNVERIFIED | drift and degradation findings, degradation alerts screen | real outcomes | P1 |
| 11 | Tenant permissions and isolation | VERIFIED_COMPLETE (mechanism) | forced RLS, bound sessions, ten-trader test on real PostgreSQL with the API role; `audit_events` RLS (0087) | live check with two real traders (P5-05) | P0 |
| 12 | API security, rate limits, abuse protection | IMPLEMENTED_UNVERIFIED | BFF allow-list and strict schemas; CSP with nonce; sign-in and write throttles (`frontend/src/bff/throttle.ts`); R1 security reports | external penetration test | P1 |
| 13 | Observability and alerting | PARTIALLY_IMPLEMENTED | metrics, heartbeats, ops alerts, Operations Centre | external alert destination (G-13) | P1 |
| 14 | Backup, recovery, DR testing | INTEGRATION_PENDING | a verified local backup and restore check before every deploy (the four `DEPLOY_*.md` records); the off-host encrypted backup, its verify, the restore drill and the retention prune are built (`scripts/ops/offhost-backup.ts`, `packages/backup/src/pipeline.ts`; `tests/integration/backup/offhostBackup.test.ts`, `tests/unit/backup/pipeline.test.ts`) | the off-host destination (O4, G-17) and the retention values (GR-13) are the owner's; no off-host copy exists and no drill has restored from one | P1 |
| 15 | Reproducible research and experiments | IMPLEMENTED_UNVERIFIED | checksums, versions, and the code commit of every run (LB-10: migration 0092; `tests/integration/quant/runLineage.test.ts`) | 0 runs on the instance (DI-04) | P2 |
| 16 | Configuration versioning and approval history | IMPLEMENTED_UNVERIFIED | policy versions, AI policy versions, approvals with reasons | — | P2 |
| 17 | Data retention and privacy | PARTIALLY_IMPLEMENTED | sender names and ids dropped before upload; private data per trader; privacy answer approved (D-094, `Q009_PRIVACY_PROPOSAL.md`) | **no retention schedule or purge job** | P2 |
| 18 | Admin operational control centre | IMPLEMENTED_UNVERIFIED | Platform overview, Operations Centre, Workers & Queues, Audit Trail, Data Sources | — | — |
| 19 | Trader performance and risk dashboards | IMPLEMENTED_UNVERIFIED | Portfolio, Performance, Insights, Capital & Risk | closed trades | P1 |
| 20 | Automated end-to-end lifecycle verification | INTEGRATION_PENDING | ten-trader chain integration test; 1 200+ browser tests. Step 11: a 13-stage synthetic canary on an isolated database, scanner to recorded outcome, with its result in Operations (`scripts/ops/canary.ts`; `tests/integration/ops/canary.test.ts`). Step 13: alerts on a failed or stale canary. Step 20: per-stage latency budgets (`packages/shared/src/ops/latencyBudget.ts`; `tests/unit/ops/latencyBudget.test.ts`) | scheduling it (a daily job; `tools/local-persistent/com.twins.canary.plist.example`) needs the owner's yes. The canary uses synthetic data and does not exercise the research agents | P1 |

## 7. Master-specification modules (TWINS_MASTER_SPEC.md Part 3) not covered above

| Module | Status | Note |
|---|---|---|
| 02 Signal understanding and classification | IMPLEMENTED_UNVERIFIED | parser v4, classification versions; real claims refused for true reasons |
| 03 Evidence ledger and historical pattern intelligence | IMPLEMENTED_UNVERIFIED | ledger VERIFIED (DI-15); historical pattern agent needs history |
| 04 Research and validation agents (12) | PARTIALLY_IMPLEMENTED | 13 deterministic agents; 5 have no data source (D18); the challenger never completes (D19) |
| 06 Channel strategy learning engine | IMPLEMENTED_UNVERIFIED | `/quant/signals` + `/quant/knowledge`; 0 real replays or models (G-9) |
| 09 Confidence scoring | IMPLEMENTED_UNVERIFIED | `packages/confidence` |
| 11 Pre-trade what-if simulator | IMPLEMENTED_UNVERIFIED | wired through `packages/planning/src/evaluate.ts` (API and worker) |
| 13 Human approval: three execution modes | live mode DISABLED by safety | paper mode only; the live adapter is triple-locked |

## 8. Gap register (actionable internal gaps, then external)

Fields per Part 8 §5. "Internal" means code work that is safe without outside help; it still waits for the owner's authorisation of the phase that contains it.

| Gap | Module | Expected | Current | Missing work | Pri | Deps | Security / financial risk | Acceptance | Evidence after fix | Final status |
|---|---|---|---|---|---|---|---|---|---|---|
| GR-01 | Data quality | provider reconciliation | none | design and build (needs a 2nd provider to verify) | P2 | DI-02, Upstox credential | single source of truth risk | divergence alert | — | open (internal + external) |
| GR-02 | Options | HV, OI buildup, IV rank, own Greeks, exposure | provider fields only | method-documented calculators in `packages/shared/src/options` | P2 | D9 (risk-free rate) | wrong analytics if undocumented | each metric with method, window, source | — | built in the repository, step 7 (`packages/shared/src/options/analytics.ts`: HV close-to-close and Parkinson, OI buildup, IV rank and percentile with a 60-observation minimum, spread and liquidity, Greeks aggregation; every value states its method). On the live feed, OI buildup and IV rank are UNAVAILABLE until snapshots accumulate (GR-12). Model Greeks wait on **D9** (risk-free rate) |
| GR-03 | Opportunity | correlated-candidate detection | exact duplicates only | link and hold correlated candidates | P2 | RK-04 | crowded exposure | test with two correlated candidates | — | built in the repository, step 9 (pearson-log-returns-v1; correlated proposals held; 0.8 threshold OWNER TO CONFIRM); same-bar duplicates merged, step 11 F-1. Not deployed (27 Nov 2026) |
| GR-04 | Opportunity | admin manual ideas | none | origin MANUAL, same gates and audit | P2 | owner confirmation | gate bypass | a manual idea refused by the same risk rule as any other | — | built in the repository, step 9 (migration 0090, origin ADMIN_IDEA, the same risk rule); not deployed (27 Nov 2026) |
| GR-05 | Lifecycle | admin approval before distribution | automatic by policy | admin approval gate (design, migration, audit) | P1 | owner decision | unreviewed distribution | no distribution without an approval record | — | built in the repository, step 10 (migration 0091, the final-review door, the gate default `required` OWNER TO CONFIRM O10); not deployed (27 Nov 2026) |
| GR-06 | Risk | portfolio stress wired | library only | route + screen | P2 | — | — | stress shown with assumptions | — | built in the repository, step 6 (trader-only `GET /risk/stress?accountId` and the Capital & Risk stress section, read-only) |
| GR-07 | Risk | exposure and drawdown governors | `packages/risk/src/exposure/governor.ts` and `drawdown/governor.ts` have no caller | wire or retire (drawdown is enforced in the planning pre-flight) | P3 | — | two definitions of one limit | decision recorded | — | closed in step 6: ONE definition already (the planning pre-flight and the halt triggers both call `drawdown/governor.ts`); a latent curve bug was fixed. The exposure governor is unused and is not a second definition |
| GR-17 | Risk | volatility and drawdown inputs to reduce-only sizing | passed as null | compute from bars and the account | P2 | DI-02 | size not reduced when it should be | fixture test | — | partly built (steps 6 and 8): the drawdown input now acts (sizing reduced from 3% and 5% below the realised peak; entries halted from 8% or the trader's own limit). The volatility input feeds the reduce-only SHADOW from fresh bars only. Enforcing that volatility reduction is an **owner decision** (it changes sizes) |
| GR-08 | Paper | gap-through on stop exits | simulator only | paper stop fill at the gapped open | P2 | — | optimistic P&L | gapped-stop test | — | not a gap (step 6): a paper stop exit is filled at the OBSERVED price with slippage, so a gap through the stop is booked at the gapped price (stage07 asserts it) |
| GR-09 | Paper | stop-entry orders | none | simulation | P3 | — | — | — | — | open (internal) |
| GR-10 | Backtesting | code version per run | not recorded | store the commit in runs | P2 | — | irreproducible result | rerun matches | — | built in the repository, step 12 (migration 0092, code_commit per run, reruns compared by checksum); not deployed (27 Nov 2026) |
| GR-11 | Ops | scheduled end-to-end canary | none | synthetic canary on an isolated instance | P1 | — | silent breakage | canary result in Operations | — | built in the repository, step 11 (13-stage canary, result in Operations), alerts in step 13; scheduling it needs the owner's yes; not deployed (27 Nov 2026) |
| GR-12 | Data | scheduled chain and quote snapshots | none | snapshot job (scheduler or worker) | P1 | DI-02; scheduler approval | — | snapshot series stored | — | built in the repository, step 17 (worktree `p5-step17`): the provider-free worker cycle stores the owner feed's option-quote snapshot once per data time (migration 0094, append-only); OI buildup and IV rank read that history. **Off by default**; switching it on is part of the deploy decision. The feed itself is refreshed by hand until the scheduler is approved (A-4) |
| GR-13 | Privacy | retention schedule | none | schedule and purge job (never audit or evidence) | P2 | owner policy | over-retention | documented schedule, tested purge | — | open (needs owner policy) |
| GR-14 | Data | corporate actions | none | only if needed for the instruments traded | P3 | licence | — | — | — | open (needs owner scope) |
| GR-15 | Data | per-source freshness thresholds | ages only | threshold registry and alerts | P2 | G-13 | — | breach alert | — | thresholds since Phase 6 (freshness-policy-v1); breach alerts built in step 13 (ops.data.feed_stale), firing once the scheduler runs (A-4); not deployed (27 Nov 2026) |
| GR-16 | Requirements | re-verify the 130 legacy IDs | October statuses | one-by-one re-check | P2 | — | — | register updated | — | **done, 27 Nov** (`REQUIREMENTS_REVERIFICATION_GR16.md`, worktree `p5-step17`): all 149 IDs re-checked against the chain tip, every citation verified to exist. At the step 36 tip (28 Nov): VERIFIED 118 (October: 10), PARTIAL 21 (66), MISSING 1 (69), BLOCKED 8 (1), SUPERSEDED 1, UNVERIFIED 0 (3). Steps 29-34 closed OL-07, TG-08 and CS-03, built the OL-02 trader screen, and moved RA-07 (owner data) and TG-10 (owner decision D-039) to BLOCKED with the exact dependency. Steps 18–19 closed SC-01 and TG-06; step 20 XC-06; step 22 TG-14 and TG-15; step 23 SV-07 (OL-06 two of three policies); step 27 CL-01; step 28 OL-02; step 21 moved OL-07 from MISSING to PARTIAL. The gaps it names are listed below ("From GR-16") |
| EX-01 | Data | fresh market data during market hours | files 19 Nov | Kite plan or daily sign-in; or Upstox | P0 | owner | none (fails closed) | quotes < 60 s | — | BLOCKED_EXTERNAL_DEPENDENCY |
| EX-02 | Data | official sizing terms and fee schedules | 0 rows | owner supplies official documents | P0 | owner | nothing sizes | rows present | — | BLOCKED_EXTERNAL_DEPENDENCY |
| EX-03 | Data | licensed historical bars | 0 datasets | licence | P1 | owner | — | dataset imported | — | BLOCKED_EXTERNAL_DEPENDENCY |
| EX-04 | Ops | external alert destination | none | SMTP or relay credential | P1 | owner | silent outages | test alert received | — | BLOCKED_EXTERNAL_DEPENDENCY |
| EX-05 | Ops | off-host backup destination | same disk | destination | P1 | owner | data loss | off-host restore | — | BLOCKED_EXTERNAL_DEPENDENCY |
| EX-06 | Notify | Telegram bot, WhatsApp Business | NOT_CONFIGURED | credentials, Meta approval | P2–P3 | owner | — | delivery receipts | — | BLOCKED_EXTERNAL_DEPENDENCY |
| EX-07 | Data | FRED key, NSE holiday list, index constituents | none | key, official list, licence | P2 | owner | — | agents answer | — | BLOCKED_EXTERNAL_DEPENDENCY |
| EX-08 | People | a trader Access Code on :3180 | traders cannot sign in | owner issues it in Trader Management | P0 | owner | — | trader signs in | — | BLOCKED_EXTERNAL_DEPENDENCY (owner action) |
| EX-09 | Decisions | D9, D18, D19 and the scanner regime field | open | owner decisions | P1 | owner | — | recorded | — | open decision |

### From GR-16 (27 Nov 2026): the gaps the re-verification names

**Internal: can be built without the owner:**
- ~~SC-01~~ and ~~TG-06~~: closed by steps 18–19. A follow-up that is not a reply is not linked by guess; that needs an approved matching rule.
- ~~TG-08~~: closed by step 33 (every reply to a stored claim is linked once, append-only, 0097; a message that is not a reply is never linked).
- ~~TG-14~~ and ~~TG-15~~: closed by step 22 (per-channel sequence gaps, live capture delay and a coverage report per capture method, with two WARNING rules).
- ~~CL-01~~: closed by step 27 (telegram-message-type-v1; a diagonal confusion table on labelled fixtures; uncertain is UNCLASSIFIED, never NEW_SIGNAL).
- ~~CS-03~~: closed by step 34 (every position carries its holding deadline from its own rules; it agrees with the monitor).
- ~~SV-07~~: closed by step 23 (source plan against TWINS's fixed management on identical cases). ~~OL-06~~: closed by step 38 (the adaptive policy is the third side, on the same cases; null with no approved policy).
- ~~OL-02~~: closed by step 28 (counterfactual-plan-v1, recorded only in the owner-scoped counterfactual_reviews; the actual figures are proven unchanged); step 30 adds the trader's What if screen (HYPOTHETICAL route, relay and screen; isolation proven).
- ~~OL-07~~: closed by step 29 (each exit order records the level it was meant for, 0095; netR = planR + entryR + exitR − costsR exactly, hand-calculated and on the real pipeline).
- ~~PL-02~~: closed by step 39 (twins-plan-v1 on every case: the source plan copied and never changed, typed levels, lot-feasible partial exits, continuation, fallback, absent fields listed).
- ~~EX-06~~ and ~~RE-06~~: closed by step 38 (management-policy-v1, 0099: a position bound to the owner's policy at execution; a stored continuation review at each checkpoint; only the permitted action). The policy's CONTENT is the owner's (D-011): none is approved on :3180.
- ~~SZ-02~~: closed by step 40 (a real defect: funds already held by open positions were available again; sizing now uses the uncommitted funds; a short equity is cash-secured; a sold derivative stays refused).
- ~~MD-06~~: closed by step 41 (a feed outage and its reconnect through the paper path: nothing acts on stale data).
- RA-07: step 31 built event scenarios measured from history; **BLOCKED — OWNER DATA REQUIRED** (a twins-economic-calendar-v1 history and a daily NSE:NIFTY platform dataset; the live system has neither).
- TG-10: step 32 built the human-labelled accuracy workflow. The sample was DECIDED on 28 Nov: a pilot of every stored message (97), seed `tg10-pilot-20261128`. The labeller and taxonomy were DECIDED on 28 Nov (the owner labels all 97; a second administrator labels the first 50; seven types plus UNSURE; preliminary), and the pilot was PREPARED in step 35. **DEPLOYED** to :3180 on 28 Nov (10:40 UTC, 0096 live). **BLOCKED** only on the labelling itself: the owner labels all 97, a second administrator the first 50.
- ~~PB-01~~: closed by step 36 (probability-event-v1 on every decision; the probability is not estimated until outcomes are calibrated, RE-05).
- ~~XC-06~~: closed by step 20 (stated per-stage budgets on every canary run).

**Owner, or outside the repository:**
- ~~EX-12~~: built in step 37 (emergency-position-policy-v1, 0098; with no policy an emergency changes nothing). The policy's CONTENT is the owner's (D-021): none is approved on :3180.
- SZ-01: validated quality tiers that change the budget: the owner's tier rule (which evidence makes a tier, and its multiplier).
- MD-03 (O5/O6): an automatic instrument-master feed. MD-05: a licensed expired-options source.
- TG-02 (D-038): a deeper history backfill (depth and rate). TG-05: deletions made while disconnected (a Telegram platform limit).
- CL-03 and MA-01: model-assisted extraction and components (the owner's AI routes).
- RE-05 and SZ-14: calibration on real paper outcomes (time, once the system runs on real data).
- XC-08: a hosted CI run (needs a push).
- XC-07: terms and regulatory review.
- XC-09: an independent security review.
- EV-03, RA-01, RA-03, RE-02, RE-12, RE-13: D18 sources.
- MD-01 (O5) and MD-02 (O6).
- XC-03 (O4, GR-13) and XC-04 (O3).
