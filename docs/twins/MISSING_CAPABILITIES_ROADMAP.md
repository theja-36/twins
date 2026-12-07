# TWINS missing capabilities roadmap (25 November 2026)

*Part of the full-platform audit ([FULL_PLATFORM_AUDIT.md](FULL_PLATFORM_AUDIT.md)). Only gaps found with evidence are listed; nothing is proposed for appearance. "Owner" = the owner's data, decision or credential; "Build" = code work. Ranks: **criticality** (does it block a real end-to-end run?), **user impact**, **safety impact** (could its absence cause a wrong trade?), dependencies, cost (money), complexity.*

## 1. Ranked gaps

| ID | Gap | Evidence | Criticality | User impact | Safety impact | Depends on | Cost | Complexity | Kind |
|---|---|---|---|---|---|---|---|---|---|
| G-1 | **Telegram capture was down and nobody was told** (client restarted 25 Nov 23:42 UTC on the owner's yes; the alerting gap remains) | client exited, last contact 22 Nov 21:19 UTC (`telegram-capture status`); no external alert destination | critical | high: live channel messages are missed | none (no trade) | owner: start the client; G-13 | none | low | Owner + Build (alert) |
| G-5 | **No instrument terms or fee schedules on :3180** | sizing needs them; Platform datasets empty (`POSITION_SIZING.md` §10) | critical | nothing can be sized or paper-traded | positive: TWINS refuses without them | official documents | none | low (data entry) | Owner |
| G-8 | **Market data only on a press; token daily** | feed files 19 Nov; a paper fill needs a price < 60 s old (D23) | critical | no fills, stale agents | none (refuses when stale) | owner's daily sign-in; D23 | Kite Connect plan | medium (scheduled refresh in market hours or WebSocket ticks; both exist in `packages/kite`) | Owner decision + Build |
| G-9 | **No source intelligence for any channel** | `source_intelligence_unavailable` on all 12 real risk decisions | high | every Telegram claim stays PENDING | positive (refuses) | a channel history replay and a published model (D32) | none | medium (the pipeline exists: `/quant/signals`, `/quant/knowledge`) | Owner (run the replay, publish) |
| G-2 | **News intelligence for Telegram NEWS is shallow** | 7 real items: event type empty, relevance null, 0 entity mentions; no importance score | high | news never informs research | low (news cannot increase risk by design) | entity registry coverage; ledger export (OFF) | none | medium | Build |
| G-3 | **Market regime not wired into research** | `market-context-v1` UNAVAILABLE `PROVIDER_NOT_CONFIGURED` in all 12 runs, while `apps/api/src/marketRegime.ts` already computes a regime for the screens | high | regime never considered in research | medium (regime transitions ignored) | fresh OHLC (G-8) | none | low–medium | Build |
| G-4 | **Calendar and macro sources missing** | `HOLIDAY_CALENDAR_NOT_CONFIGURED`, `MACRO_PROVIDER_NOT_CONFIGURED` in all 12 runs; exporter stubs only | medium | expiry/holiday/event risk not checked by research | medium | FRED key; an official NSE holiday list | free (FRED) | medium | Owner (key) + Build (exporters) |
| G-10 | **Challenger never completes** | `DEPENDENCY_NOT_COMPLETED` 12 of 12 | medium | research stays incomplete | low (incomplete blocks approval) | D19 | none | low (decision) | Owner decision |
| G-13 | **No external alert destination** | readiness `notifications` verification NONE; R3 NOT_CONFIGURED | medium | outages go unnoticed (G-1) | low | a relay/webhook or SMTP | provider-dependent | low | Owner (credential) |
| G-6 | **Single market-data provider (no failover / reconciliation)** | dependency map: six agents, scanner and fills depend on Kite only; Upstox built but no credential, index keys unconfirmed | medium | outage = no market data | low (fails closed) | Upstox credentials, confirmed index keys | Upstox plan | medium | Owner + Build |
| G-7 | **No real historical coverage for backtesting / walk-forward** | `strategy_playbooks` 0; quant lab and validation (chronological train/validation/out-of-sample) built and tested on fixtures | medium | no validated strategy (D1 annotate) | positive (gate annotates) | licensed historical bars (Kite historical needs the Connect plan) | plan | medium | Owner (data) |
| G-11 | **Portfolio-level correlation from real data** | limits exist (`maxCorrelatedRiskPct`, `correlatedIndexAgreement`), no correlation matrix from real bars | low now (no positions) | low | medium once trading | G-8 | none | medium | Build (later) |
| G-12 | **Broker holdings and positions read: where may it live?** | parsers added in `packages/kite/src/account.ts`; the package guard forbids portfolio paths there; profile + funds fetch built | low | low (paper trading is separate) | none | owner decision | none | low | Owner decision |
| G-14 | **Provider circuit breaker, live rate-limit and quota counters in the hub** | only paid providers (OpenRouter, Apify) track spend; no generic breaker state shown | low | medium for operators | low | — | none | medium | Build |
| G-15 | **Two feed rows store `RECEIVING` with no ledger data** | `integration_instances` (21 Nov 20:27/20:37 UTC, before 0084) | low | possible confusion | none | owner check in the hub | none | low (a one-time correction = a write to the persistent DB: needs approval) | Owner check |
| G-16 | **Agent debate record has no caller** | `packages/agents/src/debate.ts` tested, never used | low | low | none | — | none | low | Build (show it under Technical details) or retire |
| G-18 | **Telegram egress proxy cut quiet connections every 15 s** | live capture log: Connecting → Ready every ~15.6 s; reproduced; `create_connection` timeout left on the upstream socket | low (messages caught up) | low | none | — | none | low | **Fixed; live since 25 Nov 23:54:44 UTC** (egress proxy restarted on the owner's yes; no reconnect cycle since) |
| G-17 | **Off-host backup destination** | backups on the same disk (`backup` prints this warning) | medium (data safety) | none day to day | none | a destination | provider-dependent | low | Owner |

Already covered (checked, not gaps): slippage and transaction costs (sizing with charges; paper execution config), contract expiry handling (expiry breakers, `tests/integration/risk/expiryBreakers.test.ts`), evidence traceability (hash chains, lineage ids), multi-user security (forced RLS, doors; now ten-trader tested), signal performance attribution (outcome attribution, D32), strategy degradation (quant findings and proposals), reporting/export controls (ledger export OFF by rule; Quant Lab downloads).

## 2. The eight questions for the build gaps (G-2, G-3, G-4)

| Question | G-2 News intelligence | G-3 Market regime into research | G-4 Calendar and macro |
|---|---|---|---|
| 1. Equivalent exists? | ledger, entity annotation, event clustering, `newsImpact.ts`, news-sentiment-v1 | `marketRegime.ts` (API, screens); market-context-v1 (agent) | market-calendar-v1, macro-global-v1; exporter stubs |
| 2. Sufficient? | no: no event type, no importance, entity registry too small (26 entities) for channel text | no: the worker passes no regime provider | no: no file is produced |
| 3. Separate agent needed? | **no**: extend the annotation step | **no**: wire the provider | **no**: write the exporters |
| 4. Inputs | news evidence headline/excerpt, entity registry, event rules | the same OHLC snapshot the agents already read | NSE holiday list (official), FRED series |
| 5. Output | event type, importance score (with reasons), entity links, all labelled UNVERIFIED for Telegram | regime per underlying, freshness flags | `holidays.json`, `economic.json`, `macro.json` in the agents' formats |
| 6. Downstream | ledger export → news-sentiment and index-constituent agents (when the owner turns ledger export on) | market-context-v1 → challenger (soft dependency) → synthesis | market-calendar-v1, macro-global-v1 |
| 7. Test | unit rules on synthetic headlines; integration on the 0082 immutability rules (annotation writes links only) | unit on fixture bars; integration through the worker's agent engine | unit on fixture files; offline FRED fixture (no network) |
| 8. On failure | evidence stays stored; annotation failure recorded (`ANNOTATION_FAILED`); no score = no influence | UNAVAILABLE (as today), never a default regime | UNAVAILABLE (as today), advisory until sourced (D18) |

## 3. Suggested order

1. Owner, no code: start the capture client (G-1), daily Kite sign-in in market hours (G-8), terms and fees (G-5), the trader's Access Code, a channel replay and published model (G-9), D19 and D23.
2. Build, small and safe: G-3 (wire the regime provider), G-13 alert destination once a channel is chosen, G-16.
3. Build, medium: G-2 (news event types, importance, entity coverage), G-4 exporters (after the FRED key), G-14.
4. Later: G-6 failover, G-7 history, G-11 correlation, G-12 decision.

## 4. Update, 26 November 2026 (final completion mission)

| ID | Change |
|---|---|
| G-2 | **Partly closed in the repository**: deterministic news relevance (`newsRelevance.ts`) now written on every new event. The 8 real Telegram news items are promotional posts, so "no event type, no entity" was correct. Event-type keyword coverage for Indian market wording is still thin (open) |
| G-3 | **Closed for research in the repository**: `market-context-v1` gets a regime provider over the owner feed (worker restart needed). Scanner / evaluation / decision `regime` stays null: owner decision C4 |
| G-12 | **Closed in code**: holdings and positions read in `apps/api/src/integrations/brokerAccount.ts`, guarded repository-wide; showing them is owner decision C5 |
| G-18 | Fixed and live since 25 Nov 23:54:44 UTC (egress proxy) |
| **G-19 (new)** | **Audit trail readable by every runtime-role session.** `audit_events` has no row-level security; a trader bound through the API role read all 567 rows in the ten-trader test (an explicit `it.fails` known-gap test). Criticality medium (API-only boundary today); safety impact low (no trading effect) but a privacy gap between traders. Needs a migration (SELECT policy only: several writers insert as the runtime role), a rehearsal and your approval |
| **G-20 (new)** | **Options contract master from the feed refresh.** The importer exists (`npm run options:import-kite`); the option-data refresh should also write the provider snapshot from the dump it already downloads. Medium; touches the option-data document kinds (relay schemas, UI panel) |
| **G-21 (new)** | **One signal bar can yield two candidates** with different setup labels (replay: e.g. BREAKOUT and OTHER with identical levels). Low; review the detector-to-setup mapping so one market event is one candidate |
| **G-22 (new, found and fixed)** | Unapproved **Yahoo Finance calls** from the equity-signal path (2 real calls); fixed (default off); **live since 26 Nov 00:38:47 UTC** |
| **G-23 (new, found and fixed)** | **Parser invented an instrument** ("Buy only above …" → `ONLY`); fixed by parser v4; **live since 26 Nov 00:38:47 UTC** |
| **G-24 (new, 26 Nov)** | **Administrator integration health across traders** (how many traders have a Kite connection, how many tokens expired today), counts only. RLS is owner-only, so this needs a SECURITY DEFINER function returning aggregates (no row, id or account data): a migration, owner's yes. See `ADMIN_TRADER_INTEGRATION_ARCHITECTURE.md` §10. |
| **G-25 (new, 26 Nov, by design)** | **Per-trader Telegram sessions: not supported.** One platform TDLib session (the account owner's) reads the administrator's registered channels; traders receive results through distribution. Building per-trader sessions would hold traders' Telegram logins; not recommended. |
| **G-26 (new, 26 Nov, owner action)** | **Apify Actor and target-site terms reviews.** Discovery (repository) lists 45 pay-per-event Actors; the two NSE-filings Actors need nseindia.com's terms reviewed; Moneycontrol stays prohibited. No Actor is approved or run. |


## 5. Update, 26 November 2026 (full advanced trading intelligence platform mission)

| Gap | State |
|---|---|
| (new) approval requests were only logged, never delivered to a trader | **closed in the repository**: approval inbox, migration 0086 (not deployed; `APPROVAL_AND_EXECUTION_SPEC.md`) |
| G-27 trader reassignment action | open: needs a policy-door change (migration) and the owner's rule on who may reassign (`SIGNAL_TO_TRADER_DISTRIBUTION_SPEC.md` §3) |
| G-28 external approval channels (Telegram Bot per trader, WhatsApp Business) | open: adapters NOT_CONFIGURED until a provider credential and an end-to-end provider test exist |
| G-29 dataset membership basis | open: makes the new survivorship criterion mandatory for multi-instrument runs (migration) |
| G-30 limit-entry requests and Trading Education screen | open (build) |


## 6. Update, 26 November 2026 (Phase 2)

| Gap | State |
|---|---|
| G-19 audit trail without RLS | **closed in the repository** (migration 0087; not deployed) |
| G-27 trader reassignment | **closed in the repository** (migration 0088; not deployed) |
| G-28 external approval channels | open: retry and dead-letter are built; adapters stay NOT_CONFIGURED until a provider credential, an end-to-end provider test and the owner's approval exist |
| G-29 dataset membership basis | **closed in the repository** (migration 0089): the survivorship check is now mandatory for multi-instrument runs |
| G-30 limit entry and Trading Education | **closed in the repository** (limit entry: no migration; Learn screen) |
| (new) G-31 TWINS's own implied volatility | open: the Kite chain and quotes carry no IV (0 of 88 chain rows, 0 of 248 quotes on 19 Nov), so the term structure shows "no implied volatility" until D9 (a risk-free rate) lets TWINS compute it from premiums |
