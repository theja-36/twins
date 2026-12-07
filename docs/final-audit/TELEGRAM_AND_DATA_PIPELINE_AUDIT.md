# TWINS final audit: Telegram capture and data pipeline (4 Dec 2026)

Read-only audit of worktree `p5-step37` at `2cde28e` (= deployed release `222955dd5cd7` + docs).

Financial risk policy impact: NO CHANGE

## Production evidence (4 Dec 2026 07:54 UTC)

Production state was read read-only on the VPS at 07:54 UTC on 4 Dec 2026 (SELECT-only queries as `twins_owner`, `docker logs`/`docker inspect`, `stat`). Source: audit scratchpad `vps-evidence-20261204.txt`, produced by `q3_tg.sh` and `q_logs.sh`. Chat ids were redacted at collection and are not reproduced here. "Capture start" means 3 Dec 2026 17:23 UTC. Where a query failed because a column does not exist, the item stays UNVERIFIED or BLOCKED and the reason is given.

**Session 2 (4 Dec 2026 09:33 UTC).** A second read-only session (`q_blocked.sh`, output `vps-evidence-blocked-20261204.txt`) re-counted `telegram_messages` and `telegram_channels`, read the real column lists of `telegram_messages`, `telegram_channels` and `ai_task_runs`, the worker's and capture container's env variable NAMES, `docker inspect` of both capture containers and the Redis queue counts. Results are marked "09:33".

Note on `docker logs --since 24h`: the containers were recreated at 00:55:42 UTC on 4 Dec, so 24 h log counts cover about 7 h of the current containers only.

## 0. Evidence limits

- **First pass (superseded):** during the first pass the VPS was unreachable from the audit host (CrowdSec banned the audit host's IP on ports 22 and 443 after failed SSH attempts), and every production item was BLOCKED. Those items are now answered from the 07:54 UTC evidence above, except where noted.
- `docs/twins/TELEGRAM_RECOVERY_AUDIT_2026-12-03.md` and the deployment gate report are **not** used as evidence. Their claims are listed only as "doc claim, unverified".
- **Has a LIVE (`api_live`) message been received on the VPS since capture start (3 Dec 17:23 UTC)? YES, VERIFIED.** 9 `api_live` messages, first received 4 Dec 02:26:19 UTC, last 4 Dec 06:36:44 UTC (newest message timestamp 06:36:14 UTC). All 9 are from the two NEWS channels (5 + 4). **The SIGNAL channel has received no live message since 30 Nov 05:23:18 UTC** (20 `api_live` messages all-time from it).

## 1. Capture (TDLib user account): design from code, state from production

| Aspect | Code evidence | Prod state (4 Dec 07:54 UTC) |
|---|---|---|
| Service | `services/telegram-capture/main.py run`. Pinned TDLib 1.8.68. Only the standard library. Compose `capture` (uid 1000, network `capture_internal` with no route out) plus `capture-egress`, a SOCKS5 relay restricted to Telegram's CIDRs (`telegram-cidr-ipv4.txt`) with a plain relay to `twins-api:4000`. | VERIFIED: `twins-capture` and `twins-capture-egress` running, health `healthy`, restarts 0, started 4 Dec 00:55:42 UTC, image `twins-capture:222955dd5cd7` |
| Start-up gates | Before any TDLib call: an egress self-test (1.1.1.1 must be unreachable, else exit 79); session and state directories must be 0700 and owned by the capture user (else exit 80); the TDLib build must be the pinned one (`service.py`, `session.py`). | Live 09:33: both capture containers run read-only, `cap_drop: ALL`, `no-new-privileges`, user `1000:1000`; `twins-capture` is attached only to `twins_capture_internal`, `twins-capture-egress` to `capture_internal`, `capture_api` and `capture_egress` (no other container on those networks except `twins-api` on `capture_api`). Capture env names: `TWINS_CAPTURE_CONTROL`, `TWINS_CAPTURE_INGEST_URL`, `TWINS_TDJSON`, `TWINS_TELEGRAM_SOCKS5` (no credential in env). PARTIALLY VERIFIED: capture log shows 2 `capture.started` and 2 `capture.library_verified`, no `capture.alert`; the egress self-test outcome is not logged by name |
| Chat types (T2, 3 Dec) | Broadcast channels **and supergroups** the admin selected are accepted. Basic groups and protected-content chats are refused. Sender identity is not kept for groups (`session.py:240-248`, `control.py:212-222`). | VERIFIED: all 3 registered chats have `isChannel=true`, `isMember=true`, `hasProtectedContent=false`; **no group is registered** |
| Registry | `telegram_channels` (0083): `purpose` ∈ {SIGNAL, NEWS}. **There is no GROUP purpose**; a group is a chat type, visible only in `verification` (`isChannel=false`). The states are PENDING_VERIFICATION, ACTIVE, PAUSED, DISCONNECTED, ACCESS_DENIED and REMOVED. A row is never deleted, and its purpose and chat id are fixed. Backfill settings: at most 500 messages and 30 days. | VERIFIED (07:54 and again 09:33): 3 rows, all ACTIVE: 1 SIGNAL, 2 NEWS. All 3 have `source_class` UNVERIFIED. Each maps to exactly one `telegram_sources` row |
| Status row | `telegram_capture_state`, a single row: `authorization_state` ∈ NOT_CONNECTED / WAITING_FOR_LOGIN / READY / LOGGED_OUT / FLOOD_WAIT / ERROR, plus flood_wait_until, last_error_code, channels_watched and last_seen_at | VERIFIED: `READY`, no flood wait, no last error, client `capture-2`, `channels_watched` 3, `last_seen_at` 4 Dec 07:54:02 UTC |
| Reconnect behaviour | Transient errors: restart with backoff 1, 2, 4… up to 300 s. The backoff resets after 60 s of healthy running. Fatal errors (flood wait = 75, auth = 76, chat = 77, ingest refused = 78, egress = 79, setup = 80) write `alert.json` and a `capture.alert` log line, tell the Hub, close TDLib and **hold 15 min** before exiting. It **never logs in again by itself** (`service.py`). | VERIFIED (current container): event counts are 225 `capture.skipped`, 15 `capture.delivered`, 8 `capture.connection`, 2 `capture.watch_updated`, 2 `capture.started`, 2 `capture.library_verified`, 1 `capture.control_unavailable`, 1 `capture.closed`; **0 `capture.alert`** |
| Log safety | `safelog.py` allows only whitelisted fields: codes, counts and ids. No text, titles, names or phone numbers. | VERIFIED (code). PARTIALLY VERIFIED (prod): sampled lines carry only `chat_id`, event, level, reason, kind, status and ts; `chat_id` is the only identifier |
| Session protection | Volumes `twins_tg_session` → `/var/lib/twins-capture/tdlib-db` (TDLib database encrypted with `tg_session_key`) and `twins_tg_state`. A mode of 0700 is enforced at start-up. | VERIFIED: both volume directories are mode 700, owner uid 1000. Inside `twins_tg_session` the `db.sqlite*` files are 644 and `td.binlog` 600 (the 700 directory blocks other users); `twins_tg_state/login.json` 600. Volume sizes: session 6.9M, state 8.0K. Secret files `tg_api_id`, `tg_api_hash`, `tg_session_key` and `capture_ingest_token` are present (non-empty; values not read) |
| Delivery to the API | `POST /internal/ingest/telegram-user` with its own bearer token, internal only (`apps/api/src/internalIngest.ts`). The capture-side queue lives **in memory**, holds 500 and drops the oldest first (`ingest.py:136`). Lost messages are recovered only by a history or backfill import. | VERIFIED: 15 `capture.delivered` in the capture log match 15 `capture.ingest.accepted`, 15 `outbox.enqueued` and 15 `outbox.accepted` in the API log since 00:55 UTC. Durability gap (in-memory queue) still VERIFIED (code) |
| Gap detection | The staging timer `twins-capture-gap-check.*` exists in `infrastructure/staging/` but is **not** in the VPS systemd bundle | NOT IMPLEMENTED on VPS as a timer (VERIFIED: only `twins-backup` and `twins-audit-verify` timers exist). However, the scheduler's `ops_alert_evaluation` raises an `ops.capture.gap` alert: PARTIALLY VERIFIED (see §4) |

## 2. Message store, idempotency, edits and deletions

| Element | Code evidence | Prod counts (4 Dec 07:54 UTC) |
|---|---|---|
| `telegram_messages.capture_method` | One of `bot_webhook`, `api_live` or `api_history`. `imported_at` must be set if and only if the method is `api_history` (0007). | VERIFIED: all-time `api_live` 118 (received 22 Nov 03:05:56 to 4 Dec 06:36:44 UTC) + `api_history` 152 (received 21 Nov 22:05:16 to 3 Dec 17:59:03 UTC) = **270**; `bot_webhook` 0. Since capture start: `api_history` 121, `api_live` 9. 09:33: total still **270**, newest `received_at` 4 Dec 06:36:44 UTC, i.e. no message of any channel in the 3 h after 06:36 |
| Idempotency | A message is unique per (`telegram_source_id`, `external_message_id`). Edits are stored as versions linked by `origin_message_id`. `telegram_message_events.idempotency_key` is unique, so a redelivery adds nothing. Only a text hash (SHA-256) is kept in events. | VERIFIED: 0 duplicate (source, external id) rows; events 314 rows with 314 distinct idempotency keys. 3 messages have more than one stored version (max 3 versions) |
| Edits | `updateMessageEdited` is resolved with `getMessage`. Each observed edit writes an event `edited_observed`. An edit made while the client was offline is seen only on import. | VERIFIED: `edited_observed` 7 (`api_live`) + 2 (`api_history`); since start 1 live + 2 history. Messages with `edit_date` set: 7 live, 2 history |
| Deletions | Event type `deleted_observed`. The outbox `message_type` can be `deletion`. | VERIFIED: `deleted_observed` 44 all-time (`api_live`, 25 Nov 23:42 to 4 Dec 06:57:54 UTC), 6 since start; outbox `deletion` rows 32, all COMPLETED |
| Outbox | `telegram_intake_outbox`: PENDING → PROCESSING → COMPLETED, or FAILED, then DEAD_LETTER after 8 attempts. Rows are never deleted. Replays are audited in `telegram_intake_outbox_replays` (`packages/ingestion/src/intakeOutbox.ts`). | VERIFIED: 302 rows (`user_capture`: message 261, deletion 32, edit 9), **all COMPLETED**, max attempt count 1; 0 FAILED / DEAD_LETTER / PENDING / PROCESSING; 0 replays. Since start: 136 COMPLETED |
| History imports | `main.py history` (the service must be stopped; at most 50 messages or 7 days per run; dry-run first; the expected count must match) and the registry backfill (`backfill_state` / `backfill_result`) write `api_history`. Imported history **does** feed the live decision stage (owner: "leave as is", doc claim). | VERIFIED: all 3 registry backfills `DONE`, requested 3 Dec 17:44–17:58 UTC (limits 400 or 500 messages, 30 days). Results: SIGNAL read 149 / sent 149 / skipped 0 / duplicates 51; NEWS (a) read 500 / sent 36 / skipped 464 / duplicates 24; NEWS (b) read 500 / sent 28 / skipped 472 / duplicates 17. Since start, `api_history` rows: SIGNAL 98 (newest message timestamp 13 Nov 09:04:44 UTC), NEWS 11 + 12. Jobs since start: `telegram_messages` 130 succeeded |

## 3. Routing: two separate pipelines

The worker's `processTelegramJob` (`services/worker/src/index.ts:607-860`) applies these gates to both pipelines:

- **Gate 1:** the chat must be approved, either through the env allowlist or as an ACTIVE registry channel. Otherwise the outcome is `chat_not_approved` and nothing is written.
- **Purpose** comes from the registry's `purposeOf`. The default is SIGNAL.

Worker log since 00:55 UTC 4 Dec: 15 `worker.job.started` / 15 `worker.job.completed`, 9 `worker.message.ingested` (outcome `INSERTED`), 9 `worker.news.recorded` (outcome `news_evidence_recorded`), 6 `worker.events.deletions_recorded`. No `chat_not_approved` or `non_options_blocked` outcome appears.

### 3a. NEWS pipeline (purpose = NEWS)

| Step | Code | Prod |
|---|---|---|
| Raw store | `telegram_messages` plus the capture event | VERIFIED: NEWS sources hold 47 + 51 `api_live` and 11 + 12 `api_history` rows |
| Options-only gate | **Skipped for NEWS** (`index.ts:633`) | n/a |
| Evidence | `recordTelegramNewsEvidence` → `news_evidence` with `source = telegram:<chatId>`, one row per version. It keeps forward origin and media metadata, and is never parsed as a signal. | PARTIALLY VERIFIED: 9 `worker.news.recorded` since 00:55 UTC. The count query failed (`column "source" does not exist` in `news_evidence`), so total Telegram news evidence rows are UNVERIFIED |
| Entity annotation | `annotateNewsEvidence` (in `packages/entities`) → entities and events. A failure is logged as `worker.news.annotate_failed`, the evidence is kept, and a backfill retries it. | PARTIALLY VERIFIED: `news_events` 117 rows, newest 4 Dec 02:58:49 UTC; **`news_event_instruments` 0 rows** (no event is linked to an instrument); 0 `worker.news.annotate_failed` |
| AI | Any run whose evidence includes `telegram:*` news is refused with `TELEGRAM_AI_PROHIBITED` before the route, budget or model is consulted (`apps/api/src/ai/telegramGate.ts`, `aiService.ts:147,196`) | VERIFIED (code). Runtime VERIFIED: `ai_task_runs` 0 rows, `ai_usage_records` 0 rows, all 15 AI task routes disabled, so no model has been called at all |

### 3b. SIGNAL pipeline (purpose = SIGNAL)

| Step | Code | Prod |
|---|---|---|
| Options-only gate | When `optionsOnly` is set, only options claims, unsupported options and options-related ambiguous messages continue. Everything else becomes `non_options_blocked`. | VERIFIED (09:33): `TWINS_TELEGRAM_OPTIONS_ONLY` is not among the worker's env names, so the policy reads it as unset = **false** (`adapters/telegram/src/intakePolicy.ts:8,84`): the options-only gate is OFF and no message is dropped as `non_options_blocked` (consistent with the worker log). `TWINS_TELEGRAM_ALLOWED_CHAT_IDS` is not set either, so chat approval comes from the registry only |
| Parse | `createSignalFromTelegramMessage` uses the regex parser, which is deterministic and involves no AI. An options message → `recordOptionsIntake` → an `options_claims` row, unverified. | VERIFIED: `options_claims` 54 all-time, 35 since start (newest 3 Dec 17:44:32 UTC, i.e. from the SIGNAL backfill). `signals` 2 all-time (newest 25 Nov 23:42:11 UTC), **0 since start** |
| Classification | `classifyClaimOnIntake`. It is failure-isolated, and evidence is kept even when it fails. | UNVERIFIED: no classification count was captured |
| Candidacy and risk | `createPendingRiskDecisionForOptionsClaim` → sizing → `telegram_claim_candidacy` → `risk_decisions`. Downstream are auto-release and paper auto-execution, which owner rules keep ON and unchanged. | PARTIALLY VERIFIED: `risk_decisions` 150 all-time, **87 since start** (newest 3 Dec 18:15:02 UTC). The candidacy count failed (`telegram_claim_candidacy` has no `created_at`), so candidacy is UNVERIFIED. `opportunity_candidates` since start: 0. Worker since 00:55 UTC: 445 `telegram.candidate.cycle.done`, 445 `decision.cycle.done`, 445 `auto_execution.done` |
| Market refresh | Yahoo is off unless `TWINS_SIGNAL_MARKET_REFRESH=yahoo` | VERIFIED (09:33): `TWINS_SIGNAL_MARKET_REFRESH` is not among the `twins-api` or the `twins-worker` env names, so it is off (no Yahoo call, `services/worker/src/marketRefresh.ts:6`). `provider_health` shows `yahoo-finance` `down` with the last check 25 Nov 23:42:16 UTC (2 rows), i.e. not called since |
| AI | The tasks `TELEGRAM_EXTRACTION` and `SIGNAL_CLASSIFICATION` are refused, and their routes cannot be enabled | VERIFIED (code). Prod: both routes `enabled = false`; 0 AI runs |

## 4. Source health and alerts

| Item | Code | Prod |
|---|---|---|
| Hub and `/providers` status | `providerRegistry.ts` keeps Bot API (`bot_webhook`) and TDLib (`api_live`/`api_history`) apart. A feed counts as STALE after 24 h with no message. | VERIFIED: `provider_health` `telegram-user-capture` `healthy`, 270 rows, last check 4 Dec 06:36:44 UTC. Bot API: `telegram_connections` has 0 rows; the two `telegram-intake` integration instances are AUTHENTICATED/CONNECTED but have received no `bot_webhook` message. The `telegram_webhook_updates` count failed (no `created_at` column): UNVERIFIED |
| Capture status to the Hub | `controller.status(...)` codes only (`control.py`) | PARTIALLY VERIFIED: one `capture.control_unavailable` event in the capture log; the status row itself is current (§1) |
| Alerts | `capture.alert` events plus `alert.json` in the state volume. The relay is not called directly by the capture service. | PARTIALLY VERIFIED: `ops_alerts` holds `ops.capture.gap` **OPEN** (WARNING) for one NEWS source since 3 Dec 02:28 UTC, last seen 4 Dec 07:54 UTC, 1738 occurrences, delivery state `NOT_CONFIGURED`, although that source received a live message at 06:36 UTC 4 Dec. A second gap alert (the other NEWS source) RESOLVED at 4 Dec 02:59 UTC. The alert relay is running with destination `telegram` and has delivered 0 since its start at 00:55:51 UTC; earlier, 3 `ops.schedule.missed` warnings were DELIVERED at 00:29 UTC |

## 5. Findings

| ID | Finding | Status |
|---|---|---|
| T-1 | Live capture since 3 Dec 17:23 UTC: 9 `api_live` messages (4 Dec 02:26:19 to 06:36:44 UTC), all from NEWS channels. The SIGNAL channel's last live message was 30 Nov 05:23:18 UTC, so no live signal has entered the pipeline on the VPS. At 09:33 the table still held 270 rows (newest 06:36:44 UTC). Cause (quiet channel vs missed updates) UNVERIFIED | VERIFIED (counts); cause UNVERIFIED |
| T-2 | The capture queue lives in memory (500, drop-oldest). A restart or overflow loses messages silently, apart from a `dropped` counter. There is no gap-check timer on the VPS; the only gap signal is the scheduler's `ops.capture.gap` alert | VERIFIED (code + systemd units): risk, NOT IMPLEMENTED (timer) |
| T-3 | `purpose` has no GROUP value. Groups are told apart only through the `verification` JSON. Production check: all 3 registered chats are channels; no group is registered | VERIFIED |
| T-4 | Imported history (`api_history`) flows into candidacy, risk and paper exactly like live messages. In production, the 3 Dec backfill produced 35 options claims and 87 risk decisions since capture start, while 0 live SIGNAL messages arrived. Owner decision ("leave as is"), recorded for visibility because the flow has execution consequences | VERIFIED (code + prod counts) |
| T-5 | Telegram AI compliance gate: no Telegram content reaches any model | VERIFIED (code). Runtime VERIFIED: 0 AI runs, 0 usage records, all routes disabled |
| T-6 | The capture README still says "NOT deployed, NEVER run against Telegram" and "broadcast only". The documentation is stale against T2 and the VPS deployment | VERIFIED (repo) |
| T-7 | `ops.capture.gap` alert for one NEWS source has stayed OPEN since 3 Dec 02:28 UTC (1738 occurrences) even after that source delivered a live message at 06:36 UTC 4 Dec; delivery state `NOT_CONFIGURED`, so nobody is notified of capture gaps | BROKEN (alert does not clear); not delivered: VERIFIED |
| T-8 | `news_event_instruments` has 0 rows against 117 `news_events`: Telegram/RSS news is never linked to an instrument | VERIFIED (counts); cause UNVERIFIED |
| T-9 | 225 `capture.skipped` with reason `no_text` since 00:55 UTC: media-only or text-less posts are dropped at capture, by design | VERIFIED |
| T-10 | All 3 channels remain `source_class` UNVERIFIED; registry verification did not classify the sources | VERIFIED |
| T-11 | Several production checks could not be answered because the prepared queries used columns that do not exist (`news_evidence.source`, `telegram_claim_candidacy.created_at`, `telegram_webhook_updates.created_at`). 09:33: the options-only flag (OFF) and the worker env names are now read, and the real column lists of `telegram_messages`, `telegram_channels` and `ai_task_runs` were collected; the three failed counts (Telegram news evidence, candidacy, webhook updates) have not been re-queried | PARTIALLY VERIFIED (three counts still UNVERIFIED) |

## 6. Production queries used

The scripts are in the audit scratchpad as `q3_tg.sh` and `q_logs.sh`. They were run read-only on 4 Dec 2026 at 07:54 UTC. Their key queries:

1. `select authorization_state, flood_wait_until, last_error_code, channels_watched, last_seen_at from telegram_capture_state;`
2. `select purpose, state, count(*) from telegram_channels group by 1,2;` plus the `verification` keys per row
3. `select capture_method, count(*), min(received_at), max(received_at) from telegram_messages where received_at >= '2026-12-03 17:23Z' group by 1;`
4. `select event_type, capture_method, count(*) from telegram_message_events where observed_at >= '2026-12-03 17:23Z' group by 1,2;`
5. `select intake_source, message_type, status, count(*) from telegram_intake_outbox group by 1,2,3;`
6. Counts since start in `options_claims`, `signals`, `risk_decisions`, `opportunity_candidates`, `news_events` (the `news_evidence` and `telegram_claim_candidacy` queries failed; see T-11).
7. `docker logs twins-capture | grep -o '"event": *"[^"]*"' | sort | uniq -c`, and `docker inspect` restart counts.
8. Volume modes: `stat -c '%a %U:%G'` on the `twins_tg_session` and `twins_tg_state` mountpoints.
9. Session 2 (09:33, `q_blocked.sh`): `select count(*), max(received_at) from telegram_messages;`, `select purpose, state, count(*) from telegram_channels group by 1,2;`, `information_schema.columns` for `telegram_messages`, `telegram_channels`, `ai_task_runs`; `docker inspect` env names of `twins-worker` and `twins-capture` (names only).
