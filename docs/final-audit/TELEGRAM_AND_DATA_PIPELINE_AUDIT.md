# TWINS final audit: Telegram capture and data pipeline (4 Dec 2026)

Read-only audit of worktree `p5-step37` at `2cde28e` (= deployed release `222955dd5cd7` + docs).

## 0. Evidence limits

- **The VPS was unreachable from the audit host.** After failed SSH attempts (no key loaded in the agent), the VPS's CrowdSec banned this host's IP on ports 22 and 443. The coordinator stopped all SSH.
- Every production-state item below is **BLOCKED: VPS unreachable from audit host; to be verified by the main session.** This covers `telegram_capture_state`, the channel registry, message counts, outbox, imports, logs and volume modes.
- `docs/twins/TELEGRAM_RECOVERY_AUDIT_2026-12-03.md` and the deployment gate report are **not** used as evidence. Their claims are listed only as "doc claim, unverified".
- **Has a LIVE (`api_live`) message been received on the VPS since capture start (3 Dec 17:23 UTC)? UNKNOWN: BLOCKED.** No timestamp could be read. The last doc claim of a live message is 3 Dec 12:59:26 UTC, and that was on the **Mac** instance, not the VPS.

## 1. Capture (TDLib user account): design from code

| Aspect | Code evidence | Prod state |
|---|---|---|
| Service | `services/telegram-capture/main.py run`. Pinned TDLib 1.8.68. Only the standard library. Compose `capture` (uid 1000, network `capture_internal` with no route out) plus `capture-egress`, a SOCKS5 relay restricted to Telegram's CIDRs (`telegram-cidr-ipv4.txt`) with a plain relay to `twins-api:4000`. | BLOCKED |
| Start-up gates | Before any TDLib call: an egress self-test (1.1.1.1 must be unreachable, else exit 79); session and state directories must be 0700 and owned by the capture user (else exit 80); the TDLib build must be the pinned one (`service.py`, `session.py`). | BLOCKED |
| Chat types (T2, 3 Dec) | Broadcast channels **and supergroups** the admin selected are accepted. Basic groups and protected-content chats are refused. Sender identity is not kept for groups (`session.py:240-248`, `control.py:212-222`). | BLOCKED: whether any group is registered |
| Registry | `telegram_channels` (0083): `purpose` ∈ {SIGNAL, NEWS}. **There is no GROUP purpose**; a group is a chat type, visible only in `verification` (`isChannel=false`). The states are PENDING_VERIFICATION, ACTIVE, PAUSED, DISCONNECTED, ACCESS_DENIED and REMOVED. A row is never deleted, and its purpose and chat id are fixed. Backfill settings: at most 500 messages and 30 days. | BLOCKED (doc claim: watching 3) |
| Status row | `telegram_capture_state`, a single row: `authorization_state` ∈ NOT_CONNECTED / WAITING_FOR_LOGIN / READY / LOGGED_OUT / FLOOD_WAIT / ERROR, plus flood_wait_until, last_error_code, channels_watched and last_seen_at | BLOCKED (doc claim: READY, watching 3) |
| Reconnect behaviour | Transient errors: restart with backoff 1, 2, 4… up to 300 s. The backoff resets after 60 s of healthy running. Fatal errors (flood wait = 75, auth = 76, chat = 77, ingest refused = 78, egress = 79, setup = 80) write `alert.json` and a `capture.alert` log line, tell the Hub, close TDLib and **hold 15 min** before exiting. It **never logs in again by itself** (`service.py`). | BLOCKED (capture logs) |
| Log safety | `safelog.py` allows only whitelisted fields: codes, counts and ids. No text, titles, names or phone numbers. | VERIFIED (code) |
| Session protection | Volumes `twins_tg_session` → `/var/lib/twins-capture/tdlib-db` (TDLib database encrypted with `tg_session_key`) and `twins_tg_state`. A mode of 0700 is enforced at start-up. | BLOCKED (volume modes not read) |
| Delivery to the API | `POST /internal/ingest/telegram-user` with its own bearer token, internal only (`apps/api/src/internalIngest.ts`). The capture-side queue lives **in memory**, holds 500 and drops the oldest first (`ingest.py:136`). Lost messages are recovered only by a history or backfill import. | VERIFIED (code): durability gap |
| Gap detection | The staging timer `twins-capture-gap-check.*` exists in `infrastructure/staging/` but is **not** in the VPS systemd bundle | NOT IMPLEMENTED on VPS |

## 2. Message store, idempotency, edits and deletions

| Element | Code evidence | Prod counts |
|---|---|---|
| `telegram_messages.capture_method` | One of `bot_webhook`, `api_live` or `api_history`. `imported_at` must be set if and only if the method is `api_history` (0007). | BLOCKED |
| Idempotency | A message is unique per (`telegram_source_id`, `external_message_id`). Edits are stored as versions linked by `origin_message_id`. `telegram_message_events.idempotency_key` is unique, so a redelivery adds nothing. Only a text hash (SHA-256) is kept in events. | BLOCKED (duplicate check query prepared) |
| Edits | `updateMessageEdited` is resolved with `getMessage`. Each observed edit writes an event `edited_observed`. An edit made while the client was offline is seen only on import. | BLOCKED |
| Deletions | Event type `deleted_observed`. The outbox `message_type` can be `deletion`. | BLOCKED |
| Outbox | `telegram_intake_outbox`: PENDING → PROCESSING → COMPLETED, or FAILED, then DEAD_LETTER after 8 attempts. Rows are never deleted. Replays are audited in `telegram_intake_outbox_replays` (`packages/ingestion/src/intakeOutbox.ts`). | BLOCKED (status counts and dead letters) |
| History imports | `main.py history` (the service must be stopped; at most 50 messages or 7 days per run; dry-run first; the expected count must match) and the registry backfill (`backfill_state` / `backfill_result`) write `api_history`. Imported history **does** feed the live decision stage (owner: "leave as is", doc claim). | BLOCKED (doc claim from the Mac: 31 history messages) |

## 3. Routing: two separate pipelines

The worker's `processTelegramJob` (`services/worker/src/index.ts:607-860`) applies these gates to both pipelines:

- **Gate 1:** the chat must be approved, either through the env allowlist or as an ACTIVE registry channel. Otherwise the outcome is `chat_not_approved` and nothing is written.
- **Purpose** comes from the registry's `purposeOf`. The default is SIGNAL.

### 3a. NEWS pipeline (purpose = NEWS)

| Step | Code | Prod |
|---|---|---|
| Raw store | `telegram_messages` plus the capture event | BLOCKED |
| Options-only gate | **Skipped for NEWS** (`index.ts:633`) | n/a |
| Evidence | `recordTelegramNewsEvidence` → `news_evidence` with `source = telegram:<chatId>`, one row per version. It keeps forward origin and media metadata, and is never parsed as a signal. | BLOCKED |
| Entity annotation | `annotateNewsEvidence` (in `packages/entities`) → entities and events. A failure is logged as `worker.news.annotate_failed`, the evidence is kept, and a backfill retries it. | BLOCKED |
| AI | Any run whose evidence includes `telegram:*` news is refused with `TELEGRAM_AI_PROHIBITED` before the route, budget or model is consulted (`apps/api/src/ai/telegramGate.ts`, `aiService.ts:147,196`) | VERIFIED (code). Runtime: BLOCKED. |

### 3b. SIGNAL pipeline (purpose = SIGNAL)

| Step | Code | Prod |
|---|---|---|
| Options-only gate | When `optionsOnly` is set, only options claims, unsupported options and options-related ambiguous messages continue. Everything else becomes `non_options_blocked`. | BLOCKED (flag value) |
| Parse | `createSignalFromTelegramMessage` uses the regex parser, which is deterministic and involves no AI. An options message → `recordOptionsIntake` → an `options_claims` row, unverified. | BLOCKED |
| Classification | `classifyClaimOnIntake`. It is failure-isolated, and evidence is kept even when it fails. | BLOCKED |
| Candidacy and risk | `createPendingRiskDecisionForOptionsClaim` → sizing → `telegram_claim_candidacy` → `risk_decisions`. Downstream are auto-release and paper auto-execution, which owner rules keep ON and unchanged. | BLOCKED |
| Market refresh | Yahoo is off unless `TWINS_SIGNAL_MARKET_REFRESH=yahoo` | BLOCKED (env) |
| AI | The tasks `TELEGRAM_EXTRACTION` and `SIGNAL_CLASSIFICATION` are refused, and their routes cannot be enabled | VERIFIED (code) |

## 4. Source health and alerts

| Item | Code | Prod |
|---|---|---|
| Hub and `/providers` status | `providerRegistry.ts` keeps Bot API (`bot_webhook`) and TDLib (`api_live`/`api_history`) apart. A feed counts as STALE after 24 h with no message. | BLOCKED |
| Capture status to the Hub | `controller.status(...)` codes only (`control.py`) | BLOCKED |
| Alerts | `capture.alert` events plus `alert.json` in the state volume. The relay is not called directly by the capture service. | BLOCKED |

## 5. Findings

| ID | Finding | Status |
|---|---|---|
| T-1 | Whether the VPS capture has received any `api_live` message since 3 Dec 17:23 UTC is unknown | BLOCKED |
| T-2 | The capture queue lives in memory (500, drop-oldest). A restart or overflow loses messages silently, apart from a `dropped` counter. There is no gap-check timer on the VPS. | VERIFIED (code): risk, NOT IMPLEMENTED |
| T-3 | `purpose` has no GROUP value. Groups are told apart only through the `verification` JSON. Reporting "groups registered" therefore needs a JSON check. | VERIFIED (code) |
| T-4 | Imported history (`api_history`) flows into candidacy, risk and paper exactly like live messages. This is an owner decision ("leave as is"), recorded here for visibility because the flow has execution consequences. | VERIFIED (code) |
| T-5 | Telegram AI compliance gate: no Telegram content reaches any model | VERIFIED (code). Runtime: BLOCKED. |
| T-6 | The capture README still says "NOT deployed, NEVER run against Telegram" and "broadcast only". The documentation is stale against T2 and the VPS deployment. | VERIFIED (repo) |

## 6. Prepared SELECT-only checks for the main session

The scripts are in the audit scratchpad as `q3_tg.sh` and `q_logs.sh`. They were not run. Their key queries:

1. `select authorization_state, flood_wait_until, last_error_code, channels_watched, last_seen_at from telegram_capture_state;`
2. `select purpose, state, verification->>'isChannel', count(*) from telegram_channels group by 1,2,3;`
3. `select capture_method, count(*), min(received_at), max(received_at) from telegram_messages where received_at >= '2026-12-03 17:23Z' group by 1;`
4. `select event_type, capture_method, count(*) from telegram_message_events where observed_at >= '2026-12-03 17:23Z' group by 1,2;`
5. `select intake_source, status, count(*) from telegram_intake_outbox group by 1,2;`
6. Counts since start in `news_evidence where source like 'telegram:%'`, `options_claims`, `telegram_claim_candidacy` and `risk_decisions`.
7. `docker logs twins-capture | grep -o '"event": *"[^"]*"' | sort | uniq -c`, and `docker inspect` restart counts.
8. Volume modes: `stat -c '%a %U:%G'` on the `twins_tg_session` and `twins_tg_state` mountpoints.
