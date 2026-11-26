# TWINS end-to-end pipeline audit (25 November 2026)

*Part of the full-platform audit ([FULL_PLATFORM_AUDIT.md](FULL_PLATFORM_AUDIT.md)). The chain the directive names: authorised sources → ingestion → normalisation → validation → evidence ledger → market intelligence → research → opportunity discovery → strategy evaluation → deterministic risk engine → recommendation → human approval → paper execution → outcome tracking → attribution → learning → controlled improvement. Real-data facts come from read-only queries of the persistent database on 25 Nov 22:30–22:50 UTC; test facts from this session's runs ([FULL_PLATFORM_TEST_REPORT.md](FULL_PLATFORM_TEST_REPORT.md)).*

## 1. How far real data has travelled on :3180

> **Update 25 Nov 23:42 UTC:** the capture client was restarted on the owner's yes and caught up 15 missed live messages (14 SIGNAL, 1 NEWS). They took the same path and stopped for the same kinds of reason: 1 signal, 5 option claims (3 INSUFFICIENT_EVIDENCE, 2 REJECT), 12 PENDING risk decisions, 6 research runs RESEARCH_BLOCKED, 1 news evidence row. Totals now 53 messages, 16 claims, 36 risk decisions, 18 research runs; still 0 decisions and 0 paper orders. The counts below are as of 22:45 UTC.

```
Workflow A (Telegram signal channel, owner-verified, 21 Nov)
  31 real history messages ─┬─ 19: no trade claim (stored as evidence, nothing created)
                            ├─ 11: option claims ── 9 INSUFFICIENT_EVIDENCE, 2 REJECT (none approvable)
                            └─  1: equity signal (telegram-regex-v3)
  12 subjects ── 12 stop-loss validations ── 24 risk decisions (12 subjects × 2 versions), all PENDING
             └── 12 research runs × 13 agents ── signal-integrity BLOCKING 12, instrument-verification BLOCKING 12,
                                                  challenger SKIPPED 12, the rest UNAVAILABLE (no source / stale / no expiry)
  STOP: no candidate, no decision. True reasons: stop-loss ambiguous (9) / invalid (2) / missing (1), signals stale
        (history days old), option claims without expiry (11), source intelligence unavailable (12).

Workflow A' (Telegram news channels, 22 Nov)
  7 real live messages ── 7 news evidence rows (UNVERIFIED, t.me reference, versioned) ── 7 news events
  STOP: no event type, no relevance score, 0 entity mentions; ledger export OFF, so no research agent reads them.

Workflow B (independent discovery, Kite, 19 Nov)
  Kite bars + quotes + option chain (real, owner's presses) ── 1 scan (2 instruments) ── 0 candidates ("no setup")
  STOP: market; then the Kite token expired (20 Nov 00:30 UTC) and nothing has been read since.

Everything after a candidate (decision, approval, paper order, fill, outcome, attribution, learning): 0 rows on :3180.
```

| Count on :3180 | Value | Query |
|---|---|---|
| `telegram_messages` | 38 (31 `api_history`, 7 `api_live`) | grouped by capture method |
| `telegram_intake_outbox` | 38 COMPLETED | durable intake, none stuck |
| `signals` / `options_claims` | 1 / 11 | parser `telegram-regex-v3` |
| `stop_loss_validations` / `risk_decisions` | 12 / 24 (22 on claims, 2 on the signal; 12 superseding the first version) | all PENDING |
| `agent_orchestrator_runs` / `agent_runs` | 12 / 156 | all 21 Nov 22:05 UTC |
| `news_evidence` / `news_events` | 7 / 7 | event_type empty, relevance null |
| `opportunity_scans` / `opportunity_candidates` | 1 / 0 | 19 Nov 06:43 UTC, LIVE |
| `user_decisions`, `decision_approvals`, `paper_orders`, `paper_fills`, `paper_positions`, `trade_outcomes`, `outcome_attributions`, `learning_insights`, `learning_versions` | 0 each | |
| live `orders`, `positions` | 0, 0 | live trading disabled |

## 2. Stage by stage

Legend for **Real** column: REAL = real data has passed this stage on :3180; FIXTURE = only synthetic data (tests); NONE = nothing yet.

| Stage | Code | Real | Output (schema) | Lineage | Persistence | Failure and retry | Audit | Idempotency | Monitoring | Tests |
|---|---|---|---|---|---|---|---|---|---|---|
| Authorised sources | Integration Hub, Telegram channel registry (purpose fixed, never deleted), licence and terms approvals, source access status | REAL (3 channels, Kite) | connection + dimensions | owner who verified, when | `integration_*`, `telegram_channels` | test failures classified; nothing collected before approval | hash-chained events | unique per provider/chat | hub, Source monitoring | TESTED |
| Ingestion | TDLib capture → API → outbox → `signal_queue`; feeds; crawl (OFF); Kite feed files | REAL | normalized message / news item | t.me message id, capture method, observed time | `telegram_messages` (hash chain), outbox | outbox retries (8 attempts, backoff), dead-letter with guarded replay; worker pauses on safety gate | chain + events | update id + message id dedupe; revision ids for edits | data-sources screen; heartbeats | TESTED + REAL |
| Normalisation | message → claim; feed item → evidence; publisher time zone declared | REAL | claim (instrument, side, levels, expiry), evidence row | message → claim → decision ids | `options_claims`, `signals`, `news_evidence` | an item without a valid time is not dated by TWINS | chains | dedupe hash | — | TESTED + REAL |
| Validation | stop-loss rule, signal integrity, instrument verification, decision-intelligence thesis | REAL | verdicts with codes | claim id | `stop_loss_validations`, `signal_validations`, agent tables | invalid = recorded, never repaired | chains | per claim version | — | TESTED + REAL |
| Evidence ledger | news evidence (immutable since 0082), entity registry (append-only) | REAL (7 Telegram news) | evidence + class OFFICIAL/CORROBORATED/UNVERIFIED | source URL / t.me, versions for edits | `news_evidence` | annotation best effort; `ANNOTATION_FAILED` recorded; backfill command | DB-enforced immutability | dedupe hash | — | TESTED + REAL |
| Market intelligence | Kite feed files, market-data checks, regime (screens only) | REAL (19 Nov) | snapshot files, checks | file write time, exchange timestamps | files + `market_data_checks` | stale → STALE, never "fresh" | check rows | — | feed runtime status | TESTED + REAL (stale now) |
| Research | 13 agents + synthesis + challenger | REAL | research package (versioned, hashed) | input snapshot hash per agent | agent tables | UNAVAILABLE / SKIPPED, never a pass; D18 advisory | chains | one run per candidate version | agent observability | TESTED + REAL |
| Opportunity discovery | scanner | REAL (0 candidates) | candidates with evidence and rejection reasons | scan id, bars read | `opportunity_scans/_candidates` | lease + retry per slot | scan evidence | slot key | queue status | TESTED + REAL |
| Strategy evaluation | validation gate (D1 annotate), strategy lab | FIXTURE | eligibility status | strategy version | quant tables | fail closed (no strategy → annotated) | events | — | — | TESTED |
| Deterministic risk engine | sizing with charges, limits, breakers, drawdown, stop-loss | REAL (24 PENDING) | risk decision with reason codes and snapshots | claim/signal + stop-loss ids | `risk_decisions` (chain, versions) | refuses without terms, fees, capital | chain | idempotency key per version | — | TESTED + REAL |
| Recommendation | decision engine (QUALIFIED / NO_TRADE, expiry, supersession) | FIXTURE | user decision | candidate + research + risk | `user_decisions` | expiry; supersession | events | per candidate/trader | — | TESTED |
| Human approval | approval function in the database; server revalidation | FIXTURE | approval row | decision id | `decision_approvals` (append-only) | refused if research blocked/incomplete/adverse (0027) | append-only | key per approval | Approval Center | TESTED (unit, integration, browser) |
| Paper execution | paper engine, fills on a quote under 60 s | FIXTURE | orders, fills, positions | decision → order → fill | `paper_*` | no fresh price → no fill; reconciliation check in DB | append-only fills/events | execution request key | management tick logs | TESTED |
| Outcome tracking | trade outcomes | FIXTURE | outcome | position id | `trade_outcomes` (one per position) | — | append-only | unique per position | Performance | TESTED |
| Attribution | outcome attribution (source, strategy version, channel) | FIXTURE | attribution | outcome → candidate → source | `outcome_attributions` | — | — | — | — | TESTED |
| Learning | outcome learning cycle, calibration, insights; strategy degradation | runs, nothing to learn | insights, findings, proposals | outcome ids | `learning_*`, quant tables | cycle errors logged; never blocks trading | job runs | per bucket | worker log | TESTED |
| Controlled improvement | proposals → a person decides; versions PROPOSED → ACTIVE, every state change an event (rollback = recorded fact) | NONE | version + events | proposal → version | `learning_versions`, `learning_version_events` | never changes live rules or risk limits by itself | append-only events | — | — | TESTED |

## 3. "No stage may silently manufacture missing information"

Checked on the real runs, not just in code:

| Missing input | What the pipeline did (real codes on :3180) |
|---|---|
| no expiry in an option claim | instrument-verification `EXPIRY_MISSING` (BLOCKING), liquidity and options-risk `CONTRACT_INCOMPLETE` (UNAVAILABLE): nothing guessed |
| old message replayed from history | signal-integrity `SIGNAL_STALE` |
| old bars | technical-structure and price-action `OHLC_SNAPSHOT_TOO_OLD` |
| no calendar, macro, news, constituent, pattern or regime source | `*_PROVIDER_NOT_CONFIGURED` / `PROVIDER_NOT_CONFIGURED` (UNAVAILABLE, advisory until sourced) |
| stop-loss ambiguous, invalid or missing | risk decision `stop_loss_ambiguous` / `stop_loss_invalid` / `stop_loss_missing` (PENDING, not sized) |
| no source intelligence (no channel scorecard yet) | `source_intelligence_unavailable` |
| peers did not complete | challenger `DEPENDENCY_NOT_COMPLETED` (SKIPPED) |
| quote without exchange time | hub verdict UNVERIFIED (never "fresh") |

No real output on :3180 claims more than its inputs support.

## 4. What stands between the instance and the first real end-to-end run

| # | Blocker | Owner of the step | Kind |
|---|---|---|---|
| 1 | ~~Telegram capture client stopped since 22 Nov 21:19 UTC~~ **running again since 25 Nov 23:42 UTC** | — | done |
| 2 | Kite token expired; feed six days old | owner (daily sign-in in market hours, refresh, Scan now) | credential |
| 3 | No instrument terms or fee schedules on :3180 (sizing impossible) | owner as administrator, from official documents | configuration |
| 4 | Real channel claims lack expiry or have wide/invalid stops | the channels themselves (TWINS correctly refuses) | data |
| 5 | Five research sources missing; regime provider not wired | roadmap G-3, G-4, G-2 | capability |
| 6 | Challenger never completes for these candidates | D19 | decision |
| 7 | Paper fill needs a price < 60 s old; feed refreshes only on a press | D23 | decision |
| 8 | Trader has no Access Code | owner | configuration |
