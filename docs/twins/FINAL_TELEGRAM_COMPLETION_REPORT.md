# TWINS Telegram completion report (26 November 2026)

*Deliverable 2. Real-data facts: read-only queries of the persistent instance at 26 Nov 00:04–00:10 UTC. Test facts: this mission's runs ([FULL_PLATFORM_TEST_REPORT.md](FULL_PLATFORM_TEST_REPORT.md) §9). "Real" = a message captured from the owner's three verified channels; "synthetic" = test text written for a test. No channel content is reproduced in this document.*

## 1. Status by capability

| Capability | Status | Evidence |
|---|---|---|
| Live channel capture (TDLib) | **REAL_DATA_VERIFIED, running** | 22 live messages; heartbeat 00:04:24 UTC; READY; 3 channels |
| Historical catch-up | **REAL_DATA_VERIFIED** | 31 history messages imported 21 Nov 22:05 UTC (SIGNAL channel, backfill DONE); 15 missed live messages caught up on the 25 Nov 23:42 restart |
| Deduplication | **TESTED; REAL behaviour consistent** | 54 outbox jobs for 53 messages, 0 duplicates stored (one job carried deletion events); tests: `outbox/durableIntake`, `ingestion/telegram` |
| Edited / deleted messages | **REAL_DATA_VERIFIED (deletions)**; edits TESTED | 3 `deleted_observed` events recorded 25 Nov 23:42 UTC; edits: revision ids, `runtime/revisions` test; no real edit captured yet |
| Signals and News kept separate | **REAL_DATA_VERIFIED** | channel purpose fixed in the registry; SIGNAL → parser; NEWS → evidence ledger only (8 rows), never the parser |
| Signal parsing | **REAL_DATA_VERIFIED, one defect fixed in the repository** | 16 option claims + 2 equity "signals" from real text; the 2 signals were the defect below |
| Instrument and expiry resolution | **REAL_DATA_VERIFIED as refusals** | expiry `day_month` (no year) 9, `missing` 7 → never resolved by guessing (exact-match rule) |
| Stop-loss validation | **REAL_DATA_VERIFIED** | 36 risk decisions: stop-loss ambiguous 12, invalid 4, missing 2; claims: basis unspecified 12, invalid 4 |
| Contract verification | **BLOCKED_BY_CREDENTIAL / CONFIGURATION_REQUIRED** | `contract.master_unconfigured` on all 16 claims: no options contract master configured for the worker (see the options readiness report) |
| Source reliability | **CODE_COMPLETE, no real input** | `source_intelligence_unavailable` on 18 risk decisions: no channel scorecard exists until a history replay is published (D32) |
| Evidence ledger | **REAL_DATA_VERIFIED** | hash-chained `telegram_messages`; audit chain verified on the test database (32/32) |
| News entity extraction / instrument linking | **REAL_DATA_VERIFIED as "nothing to link"** | 8 real NEWS items, 0 entity links: all are promotional or link posts (video links, "support our channel", an insurance advert) |
| News classification / event type | **REAL_DATA_VERIFIED as "untyped"** | deterministic keyword rules (`eventClassification.ts`) return null rather than guess; correct for these posts |
| Relevance scoring | **NEW, TESTED (repository only)** | `relevance_score` was never written; now set on every new event by `newsRelevance.ts` (documented scale; promotional/link-only = 0) |
| Event impact analysis | CODE_COMPLETE (`packages/agents/src/newsImpact.ts`, offline); no real input | needs relevant news and the ledger export (OFF) |
| Proxy connection under sustained use | **VERIFIED live** | before the fix: a reconnect every ~15.6 s; after the restart at 23:54:44 UTC: 1 reconnect (the restart) and then none for 10+ minutes |
| Restart and recovery | **VERIFIED live** | capture start 23:42 (READY within seconds, caught up 15 messages); API restart 23:45 (capture reported to the new API at 23:45:43); proxy restart 23:54 (reconnected in 1 s) |

## 2. Exactly why the real claims are rejected or blocked

All 16 real option claims, from the database (`options_claims.reasons`, `risk_decisions.decision_reason_code`):

| Reason | Claims | Meaning | Can TWINS fix it without weakening validation? |
|---|---|---|---|
| `contract.unverified`, `contract.master_unconfigured` | 16 / 16 | no options contract master is configured, so no contract can be checked | **yes, with provider data**: a full Kite instruments dump turned into a contract master (needs a Kite sign-in; see the options report) |
| `option_premium_data.unavailable` | 16 / 16 | no fresh option premium for the contract | yes, with a fresh option-data refresh in market hours |
| `level_basis.unspecified` | 16 / 16 | the message does not say whether its levels are premium or underlying | **no**: the channel must say it, or the owner sets the existing per-source default (`TWINS_SOURCE_DEFAULT_LEVEL_BASIS`, applied by live intake; a launcher setting and a worker restart) |
| `stop_loss.stop_loss_basis_unspecified` / `stop_loss_ambiguous` | 12 | the stop-loss basis is unclear | no (same) |
| `stop_loss.invalid_stop_loss` / `stop_loss_invalid` | 4 | the stop is on the wrong side or impossible | no: correctly refused |
| `expiry.year_missing` (`day_month`) | 9 | "27 NOV" with no year | **not by guessing**; possible only by an explicit owner rule "resolve against the contract master when exactly one listed contract matches" (a policy change, not made) |
| `expiry.missing` | 7 | no expiry at all | no |
| `source_intelligence_unavailable` | 18 risk decisions | the channel has no reliability record | yes: replay the channel's history and publish the model (owner action) |
| (2 equity signals) `stop_loss_missing` | 2 | the "signal" was the parser defect | fixed (below) |

Outcome: 12 INSUFFICIENT_EVIDENCE, 4 REJECT. **No validation was weakened in this mission.**

## 3. Defects found on real data and fixed (live since the owner-approved restart, 26 Nov 00:38:47 UTC)

| Defect | Evidence | Fix | Tests |
|---|---|---|---|
| The parser invented an instrument: "…Buy only above &lt;price&gt;" became the equity signal `ONLY` (twice) and an `instruments` row | `signals` 2 rows `ONLY/NSE`; `instruments` 1 row | parser **`telegram-regex-v4`** = v3 + one rule: a BUY/SELL directive whose "symbol" is a closed-list filler word (ONLY, ABOVE, NOW, …) is no signal (`reason: "no_instrument"`); v1–v3 stay shipped for reparse | `tests/unit/signals/parserV4FillerWords.test.ts` 7 (includes v3 reproducing the defect on synthetic text shaped like the real message); version pins updated in 4 tests |
| That fake signal made the worker call **Yahoo Finance** (`ONLY.NS` → HTTP 404), twice | `jobs`: 2 failed `market_bars` (21 Nov 22:05, 25 Nov 23:42 UTC) | the equity path's market refresh is OFF unless `TWINS_SIGNAL_MARKET_REFRESH=yahoo` (strict: any other value stops the worker) | `tests/unit/worker/marketRefresh.test.ts` 4; `runtime/correlation` expects `worker.market_context.refresh_disabled` |
| The egress proxy cut quiet connections every 15 s | live log | `CONNECT_TIMEOUT` for connecting only; 600 s idle afterwards | proxy 7/7 + negative control; **live since 25 Nov 23:54:44 UTC** |

## 4. Synthetic versus real

- Real: the 53 messages, 3 deletions, 16 claims, 36 risk decisions, 18 research runs, 8 news items, 2 Yahoo calls.
- Synthetic: every test text, including the parser test's message "shaped like" the real one (the real text is not copied).
- No new channel was accessed; no message was sent to any channel.

## 5. Owner actions for Telegram

1. ~~Approve a worker restart~~ done 26 Nov 00:38:47 UTC: parser v4, the Yahoo switch (off), the news relevance score and the regime provider are live.
2. Replay the signal channel's history and publish its model (source reliability).
3. Optionally set the per-source default level basis (`TWINS_SOURCE_DEFAULT_LEVEL_BASIS`, already applied by live intake) for the signal channel if you know it writes premium levels.
4. Decide whether an expiry written without a year may be resolved against the contract master when exactly one listed contract matches (a policy decision; not implemented).
