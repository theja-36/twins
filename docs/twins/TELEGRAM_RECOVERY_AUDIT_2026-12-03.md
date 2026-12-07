# TWINS Telegram: existing-implementation recovery and compliance audit (3 Dec 2026)

Read-only audit. Nothing was changed, deployed, restarted or pushed. No session file, API hash, token or login code was read out or displayed. Runtime facts come from the live VPS database (release `c58331926bd0`), whose Telegram data is byte-identical to the Mac instance frozen at 14:41:58 UTC (cut-over C3, 228/228 facts). Not legal advice.

## 0. Answer in one paragraph

The TDLib user-account capture **exists, was authenticated and was really working on the Mac until today's freeze**: 3 owner-approved channels, 109 live messages (last 12:59 UTC today) plus 31 imported history messages, edits and deletions observed, NEWS messages reaching `news_evidence` (89 rows) and the SIGNAL channel reaching the deterministic options-claim parser (19 claims). It is **not running anywhere now**: the Mac capture was stopped at the cut-over and the VPS has never logged in (approval C10 pending). The admin screen showing "Webhook: Not registered … Messages accepted: 0" is the **Bot API webhook panel only**; it never reads TDLib capture, which has its own status banner. **No Telegram content has ever been sent to an AI provider**: all 15 AI routes are disabled, 0 AI runs, $0 usage. Telegram's Content Licensing and AI Scraping terms (incorporated by API Terms §1.5) prohibit use of Telegram data for AI "development, enhancement, benchmarking or deployment"; inference is not addressed, so AI must stay off for Telegram-sourced content until the owner obtains a compliant basis. Existing AI routes could reach Telegram NEWS evidence if enabled; a hard gate is the first remediation.

## 1. Existing implementation inventory (exact paths)

| # | Component | Where | Notes |
|---|---|---|---|
| 1 | TDLib capture client | `services/telegram-capture/` (`main.py`; `twins_capture/tdlib.py` allowlisted requests; `session.py` auth + update loop; `mapping.py` `classify_update`/`map_message`) | Python + TDLib 1.8.68 (`infrastructure/staging/Dockerfile.capture`, `docs/implementation/phase1/TDLIB_PINNED_BUILD.md`). Reads only `updateNewMessage`, `updateMessageEdited` (+`getMessage`), permanent `updateDeleteMessages`, and only for approved chats |
| 2 | Authentication / session | `main.py login` (`TerminalIO`, `Session._login_step`: phone → code → 2FA, one attempt each); `twins_capture/config.py` (`TWINS_TELEGRAM_API_ID/_API_HASH/_SESSION_DB_KEY`); `state.py` | TDLib database encrypted with `database_encryption_key` (64-hex key); `run` never logs in. Mac: Keychain `tg-api-id`, `tg-api-hash`, `tg-session-key`, `capture-ingest-token`; volumes `twins_local_tg_session`, `twins_local_tg_state` (`tools/local-persistent/twins-local.sh` ~369-484) |
| 3 | Capture runtime | `twins_capture/service.py` (supervisor, holds 900 s on fatal), `ingest.py` (`HttpPoster` → `POST /internal/ingest/telegram-user`; egress self-test), `control.py` (`/internal/capture/tasks`, `/internal/capture/results`, 30 s); API `apps/api/src/internalIngest.ts`, `internalIngestValidation.ts`, `internalCapture.ts` (wired in `apps/api/src/index.ts` ~666-679); egress proxy `infrastructure/local/telegram_egress_proxy.py` | Bearer token, rate caps (60/min, 600 live/h, 2,000 history/day), approved-chat gate, durable outbox |
| 4 | Channel registry / selection | migration `0083_telegram_channels.sql` (`telegram_channels`, `telegram_capture_state`); store `packages/database/src/stores/telegramChannelStore.ts` (max 50); API `apps/api/src/telegramChannelsApi.ts` (admins only); UI `frontend/src/components/integrations/TelegramChannels.tsx` (Hub → Advanced → Telegram), BFF `frontend/src/bff/schemas.telegramChannels.ts` | Owner types `-100…`, `@username` or a t.me link; capture verifies membership. Purpose SIGNAL or NEWS fixed for life; rows never deleted. **No channel listing from Telegram** (by design). **Migration 0084 is not Telegram-specific** (news fetch facts) |
| 5 | Signal / news routing | `packages/ingestion/src/telegramRegistryPolicy.ts` (`purposeOf`); worker `services/worker/src/index.ts` `processTelegramJob` (~607; NEWS branch ~770); `packages/ingestion/src/telegramNews.ts`; `packages/entities/src/annotate.ts`; signal parser `packages/signals/src/extract.ts` (`telegram-regex-v4`) | All deterministic |
| 6 | History import | `twins_capture/history.py` (owner CLI, ≤50 msgs / 7 days, confirm-then-import); `control.py` `Controller.backfill` (registry, ≤500 msgs / 30 days) | |
| 7 | Edits / forwards | `adapters/telegram/src/revisionId.ts`; migration `0004`; worker revision states; `services/worker/src/telegramEvents.ts` (deletions); `mapping._forward`, `_reply_to`; follow-ups `services/worker/src/telegramFollowUps.ts`, `0097_follow_up_links.sql` | Forward origin kept (channel ids only, never a person) |
| 8 | Evidence / audit | `0007_telegram_user_capture_provenance.sql` (`telegram_message_events`, hashes only), `0010` (hash chains incl. `telegram_messages`, `options_claims`), `0012`/`0013` outbox + dead letter, `0082_evidence_immutability.sql` (`news_evidence`) | Append-only, hash-chained |
| 9 | Hub API / UI | TDLib: `TelegramChannels.tsx` "CAPTURE CLIENT" banner (from `GET /integrations/telegram/channels` → `capture`), `SourceMonitoring.tsx` (`GET /integrations/monitoring`), `GET /admin/operations/capture` (`apps/api/src/opsApi.ts`). Bot API: `TelegramPanel` in `frontend/src/components/integrations/ProviderPanels.tsx` | See section 5 |
| 10 | Bot API | Platform webhook `POST /webhooks/telegram` (`apps/api/src/index.ts` ~683-790, `TELEGRAM_WEBHOOK_SECRET`, no `setWebhook` tooling); per-connection webhook `POST /webhooks/telegram/c/:ref` (`apps/api/src/providerPanelsApi.ts`, `apps/api/src/telegram/connectionService.ts`, `0053_telegram_connections.sql`); trader signals bot `apps/api/src/traderBot.ts` (polling; `0101`, `0102`, `0105`/`0106`); approval bot `services/approval-bot/` | Webhooks need `TWINS_TELEGRAM_WEBHOOK_BASE` (set nowhere) and a Caddy route (deliberately absent) |

Related documents: `docs/implementation/phase1/TELEGRAM_INGESTION_ARCHITECTURE.md`, `docs/twins/DATA_PLATFORM_2026-11-21.md` (ADR-030), `docs/twins/PHASE10_STEPS42_43_AUTOMATION_AND_TELEGRAM.md`, `docs/twins/FINAL_TELEGRAM_COMPLETION_REPORT.md`, `docs/product/TELEGRAM_INTELLIGENCE_ARCHITECTURE.md`.

## 2. Runtime status (evidence; IMPLEMENTED → CONFIGURED → AUTHENTICATED → RUNNING → VERIFIED)

| Question | Status | Evidence |
|---|---|---|
| TDLib library installed | **VERIFIED** (Mac and VPS) | Mac image `twins-local-capture:tdlib-1.8.68`; VPS image `twins-capture:c58331926bd0` contains `/opt/tdlib/libtdjson.so` (+ `.sha256`) |
| API credentials configured | **CONFIGURED** (Mac and VPS) | Mac Keychain items present; VPS secrets `tg_api_id` 8 B, `tg_api_hash` 32 B, `tg_session_key` 64 B, `capture_ingest_token` 48 B (sizes only) |
| User account authenticated | **Mac: AUTHENTICATED** (until freeze) · **VPS: NOT AUTHENTICATED** | `telegram_capture_state`: `READY`, client `capture-2`, last seen 2026-12-03 14:41:23 UTC; VPS has no `twins_tg_*` volume and never ran `login` |
| Encrypted session valid | **Mac: valid at freeze** · VPS: none | Mac volume `twins_local_tg_session` (TDLib `db.sqlite` + `td.binlog`, 3.8 MB, encrypted); kept intact (`stop`, not `logout`) |
| Channel list retrieved from Telegram | **NOT IMPLEMENTED (by design)** | no `getChats` in the allowlist; channels are entered by the owner and verified |
| Followed channels selected | **CONFIGURED + VERIFIED** | 3 ACTIVE channels, all verified: 2 NEWS, 1 SIGNAL; `source_class` UNVERIFIED (no tiering) |
| Live updates received | **VERIFIED (real), NOT RUNNING now** | 109 `api_live` messages 22 Nov → 2026-12-03 12:59:26 UTC; stopped at C3 (14:41:47 UTC) |
| Historical messages imported | **VERIFIED (partly)** | 31 `api_history` messages (16-20 Nov); registry backfill of the SIGNAL channel **FAILED** on 27 Nov (`BACKFILL_FAILED`, code `ERROR`) |
| Signal routing | **VERIFIED** | 19 `options_claims` (`telegram-regex-v3` 16, `v4` 3), 2 signals, 6 claim candidacies |
| News routing | **VERIFIED** | 89 `news_evidence` rows from `telegram:-1001156134454` (47) and `telegram:-1001488098286` (42), last 12:59:35 UTC today |
| Evidence ledger receiving | **VERIFIED** | 140 hash-chained `telegram_messages`; 178 `telegram_message_events`; outbox 166/166 COMPLETED |
| Edits / deletions / duplicates | **Edits, deletions VERIFIED; dedup IMPLEMENTED + TESTED** | 6 edits observed and processed; 38 permanent deletions observed (26 outbox jobs); idempotency keys in outbox/events (no separate real-data duplicate evidence) |
| Protected-content channels | **Refused by design** | `session.resolve_chats` requires no protected content; state file shows `protected_content: false` (per-channel flags not stored) |
| Groups (non-broadcast chats) | **NOT SUPPORTED** | `session.py:244-245` raises `not_a_broadcast_channel` |
| Bot API webhooks | **IMPLEMENTED, NOT CONFIGURED** | 0 `telegram_connections`, 0 `telegram_webhook_updates`; no public webhook base, no Caddy route |
| Trader signals bot | **IMPLEMENTED, NOT CONNECTED** | no `telegram-signals` connection; 0 links |

## 3. Telegram is currently NOT being captured

Since 14:41:47 UTC on 3 Dec no channel is captured (Mac stopped for the cut-over; VPS login pending, approval C10). Messages posted meanwhile are missing until recovered with the existing registry backfill (≤500 messages / 30 days per request), which also re-tests the failed SIGNAL-channel backfill.

## 4. AI exposure (compliance gate status)

- **Now: no Telegram content reaches any AI.** `ai_task_routes`: 0 of 15 enabled; `ai_task_runs` 0; `ai_usage_records` 0 ($0). Research agents (on) are deterministic: no LLM calls in `packages/agents`, `services/worker`, `packages/ingestion`, `packages/signals`, `packages/entities`.
- **Paths that would reach Telegram content if an AI route were enabled** (all via the OpenRouter gateway, `apps/api/src/ai/aiService.ts`):
  1. `POST /admin/ai/agents/run` tasks `news-classification`, `news-summary`, `sentiment` read 1-5 `news_evidence` rows (`apps/api/src/ai/agents.ts` ~81-85), which include `telegram:<chatId>` NEWS evidence.
  2. `POST /ai/run` with `news_evidence` evidence refs (`apps/api/src/aiApi.ts` ~31).
  3. `telegram-extraction` / `signal-classification` take text pasted by an administrator (which may be Telegram content).
  4. Routes `TELEGRAM_EXTRACTION`, `SIGNAL_CLASSIFICATION`, `NEWS_CLASSIFICATION`, `NEWS_SUMMARY`, `SENTIMENT` already have OpenRouter models assigned (disabled).
- The only gate today is the route switch plus budget/approval; **there is no Telegram-specific refusal**.

## 5. Integration Hub status discrepancy

- The block "Webhook / Public address / Intake health / Messages" is `TelegramPanel` (`frontend/src/components/integrations/ProviderPanels.tsx` ~21-55), mounted only for provider `telegram-intake` (`IntegrationHubScreen.tsx:89`), fed by `GET /telegram-connections/:id/status` (`TelegramConnectionService.status()`). Every line is **Bot API per-connection webhook only**: `webhook_state` (none registered), `TWINS_TELEGRAM_WEBHOOK_BASE` (unset), `intake.health` (NOT_RECEIVING when not registered), counters updated only by `/webhooks/telegram/c/:ref`.
- **It does not report TDLib capture**, but it is easy to read as "Telegram is not working": on this platform the Bot API webhook is not the ingestion path, so these four lines will always read "not registered / not configured / not receiving / 0", even while TDLib capture is healthy.
- **A real mislabel exists elsewhere:** `apps/api/src/providerRegistry.ts:77,154-157` names `telegram-intake` "Telegram signal intake (Bot API webhook)" and labels freshness from `max(received_at)` of **all** `telegram_messages` (mostly TDLib rows) as source `telegram-webhook`. `apps/api/src/integrations/readiness.ts:104-113` is correct (TDLib is the path used).
- TDLib status is shown correctly in Hub → Advanced → Telegram ("CAPTURE CLIENT" banner), in source monitoring and in Operations → capture.

## 6. Tests

Existing: Python capture `services/telegram-capture/tests/` (core 42, service 35, history 23, control 18, setup/login 14, live guard 3; offline fakes + e2e harness); egress proxy test; TypeScript unit tests under `tests/unit/{api,telegram,ingestion,worker,infrastructure,adapters/telegram,agents,database,telegramCandidates}`; integration `tests/integration/telegram/*` (capture end-to-end, data platform routing, follow-ups, labels, trader bot) plus `signals/telegramCapture`, `runtime/revisions`, `outbox/durableIntake`, `dataquality/news_telegram`, `ops/captureCoverage`; frontend `TelegramChannels.test.tsx`, `ProviderPanels.test.tsx`, e2e `telegramChannels.spec.ts`, `r6TelegramChannels.spec.ts`, `telegramLink.spec.ts`.

Missing: (1) AI gate refusing Telegram-sourced evidence (does not exist yet); (2) Hub/`/providers` keeping Bot API and TDLib status apart; (3) group/megagroup capture (unsupported); (4) in-memory `Sink` loss on restart (500-entry, drop-oldest) and its recovery; (5) deletions affecting NEWS evidence; (6) edits arriving only as `updateMessageContent`; (7) VPS capture wiring beyond preflight; (8) real-Telegram end-to-end (by design, offline only).

## 7. Telegram terms: findings (fetched 3 Dec 2026; texts carry no version or date)

| Source | What it says (short quotes) |
|---|---|
| API Terms §1.5 (core.telegram.org/api/terms) | use is "further subject to" the Content Licensing and AI Scraping terms; repeats the ban on "development, enhancement or deployment of artificial intelligence" |
| Content Licensing and AI Scraping (telegram.org/tos/content-licensing) | prohibits "scraping, indexing, harvesting, aggregation or use of data" for "development, enhancement, benchmarking or deployment" of AI/ML; client exception only "to the extent strictly required to operate the relevant service"; consent exception needs "all relevant users" to give "explicit, informed, affirmative and continued consent", per chat, non-transferable; copyright conditions of rightful owners apply |
| Bot Developer Terms §4.3 (telegram.org/tos/bot-developers) | no processing "beyond what is essential"; bans data collection for "machine learning models and AI products"; allows data "submitted directly and voluntarily" with explicit, revocable consent; encryption at rest, deletion duties |
| API Terms §1.4, §2.1, §4 | no actions "without the user's knowledge and consent"; own api_id required; breaches → access may be discontinued |
| obtaining_api_id | unofficial clients "automatically put under observation"; flooding/spam → banned |
| Protected content | "intended audience" only; forwarding/saving restricted |

Assessment (interpretation, conservative):

| Category | Position |
|---|---|
| Telegram user-account (TDLib) data | Ordinary use by the member is allowed; storage and deterministic processing defensible if minimal. **AI: unresolved, leaning prohibited** ("deployment"). Keep AI OFF |
| Bot-submitted data | Allowed with a privacy policy, explicit revocable consent, minimisation, deletion; AI only if the consent names the AI processors — but third-party content inside still needs the content-licensing basis |
| Content the user voluntarily submits (forwards/pastes) | Lowest-risk route for AI, yet still carries third-party authors' content: same AI caveat; protected content cannot be forwarded |
| Third-party paid/private channel content | Bound by each channel's own licence/rules; no redistribution; no AI without the channel owner's written permission |
| Human review | Allowed (ordinary use) |
| Deterministic non-AI processing (regex, rules, word lists) | Outside the AI clause; keep minimal storage, retention limits, no aggregation/dataset building |
| AI processing (third-party LLM APIs) | Highest risk; **default OFF for all Telegram-sourced content** until a documented compliant basis (e.g. legal advice, channel-owner permission); never training/fine-tuning |
| AI processing (self-hosted models) | Same clause applies (technology-neutral); lower exposure but not permitted by the text either |

Current implementation already respects: own api_id, member-only chats, approved chats only, protected-content channels refused, no ghost/read-state manipulation in the allowlist, rate caps, no AI use.

## 8. Remaining gaps (exact)

1. **No Telegram-specific AI refusal** (section 4).
2. **Capture not running** since 14:41:47 UTC; VPS login (C10) pending; gap to recover by backfill.
3. **SIGNAL-channel backfill failed** (27 Nov, `ERROR`), cause not recorded.
4. **Groups not supported** (owner requirement mentions groups).
5. **Misleading status**: Bot API panel reads as overall Telegram health; `/providers` attributes TDLib freshness to the webhook.
6. **Live queue not durable** (in-memory 500, drop-oldest) and the staging gap-check timer is not in the VPS bundle.
7. **Per-channel protected-content flag not stored** (enforced at verification, not recorded).
8. Missing tests listed in section 6.

## 9. Minimal remediation plan (reuses existing code; nothing new built in parallel)

| Step | Change | Size | Needs |
|---|---|---|---|
| R1 | **DONE in code (3 Dec, owner yes; not deployed):** `apps/api/src/ai/telegramGate.ts` used by `aiService.ts`: every AI run (public and internal) is recorded BLOCKED `TELEGRAM_AI_PROHIBITED` before route, budget or model when the task is `TELEGRAM_EXTRACTION`/`SIGNAL_CLASSIFICATION` or any evidence is `news_evidence` from a `telegram:*` source (fails closed); those routes cannot be enabled (`setRoute` 422 `telegram_ai_prohibited`; `applyRecommended` skips them). Lifting it is a code change on the owner's recorded decision. Tests: `tests/unit/ai/telegramGate.test.ts` (3) and `tests/integration/auth/aiGovernance.test.ts` (gate tests; routing tests moved to `NEWS_CLASSIFICATION`, privacy test to the admin assistant) | small | deploy approval |
| R2 | **DONE in code (3 Dec, owner yes; not deployed):** `TelegramPanel` titled "Telegram Bot API webhook (optional)" with a NOT CHANNEL CAPTURE note pointing to the capture client; provider status split: `telegram-intake` counts only `bot_webhook` rows, new provider `telegram-user-capture` (TDLib, `api_live`/`api_history`, REAL_DATA_VERIFIED, catalogue OFFICIAL_API with licensing note). Tests: `providerRegistry.test.ts`, `ProviderPanels.test.tsx`, catalogue count 10 → 11 | small | deploy approval |
| R3 | Resume capture on the VPS: runbook step 11 / C10 (interactive login, `CAPTURE=on`), then registry backfill of each channel for the gap since 14:41 UTC | operational | owner login + approval |
| R4 | Investigate the failed SIGNAL backfill with the existing `BACKFILL_ERROR_EXPLANATIONS` after R3 | small | after R3 |
| R5 | Record `has_protected_content` per channel at verification (column + store) | small | migration (additive) |
| R6 | Port the staging gap-check timer to the VPS bundle; optional durable sink | medium | later |
| R7 | Groups: extend `resolve_chats` to member supergroups (non-channel) with the same gates; privacy review because group messages are individuals' personal data | medium | **owner decision** |

## 10. Owner decisions required

- **T1 — AI on Telegram-sourced content:** keep OFF (recommended) and implement gate R1; or obtain legal advice / channel-owner permission first.
- **T2 — Groups:** keep channels-only, or approve R7 (with a privacy review).
- **T3 — Resume capture (C10):** approve the VPS login and `CAPTURE=on`, then gap backfill (R3).
- **T4 — Bot API webhook:** keep unused (recommended; avoids a public webhook route) and relabel (R2); or configure it (needs `TWINS_TELEGRAM_WEBHOOK_BASE` and a Caddy route).
- **T5 — Implement R1 + R2** (code, tests; deploy needs a separate approval).

R1 + R2 verification (3 Dec): unit 5977/5977, frontend 947/947, integration 2121 passed / 0 failed / 58 skipped (throwaway PostgreSQL 16 CI database, removed), catalogue/provider/AI integration files re-run after the last change 90/90, typecheck clean, lint 0 errors.

Financial risk policy impact: **NO CHANGE**. Live trading: **LOCKED**. Paper auto-execution: **UNCHANGED**.

## 11. Owner decisions after the audit (3 Dec 2026)

- T1: AI stays off for Telegram-sourced content (R1 deployed in `c6106d744606`).
- T2: "whatever the admin selects": groups (Telegram supergroups) the administrator adds to the registry are captured like channels; basic groups and protected content stay refused; no sender identity is stored (`session.py`, `control.py`; tests in `services/telegram-capture/tests`).
- T4: Bot API webhook stays unused (R2 relabelling deployed).
- Imported history keeps feeding the live decision stage ("Leave as is").
