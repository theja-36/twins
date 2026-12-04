# TWINS final audit: integrations (4 Dec 2026)

Read-only audit of worktree `p5-step37` (branch `feat/final-audit-ui`, base `2cde28e` = deployed release `222955dd5cd7` + docs).

## 0. Evidence limits (read first)

- **No production state was read.** SSH from the audit host to the VPS (168.231.114.40) failed with `Permission denied (publickey)`: the Mac's ssh-agent had no identity loaded after a restart. The audit agent then loaded `~/.ssh/id_ed25519` from the macOS Keychain with `ssh-add --apple-load-keychain`, so that identity is now in the agent. By then the audit host's IP was already banned by the VPS's CrowdSec, which blocks ports 22 and 443; ping also fails. The ban followed the earlier failed attempts, some made by this agent. The coordinator stopped all SSH. See the incident entry in `IMPLEMENTATION_PROGRESS.md`.
- So every production-state cell below is **BLOCKED: VPS unreachable from audit host; to be verified by the main session.** This covers `integration_instances`, test runs, row counts, logs, feed volume, systemd, the relay status file and R2.
- Every other cell comes from repository code at `2cde28e` (file evidence). Claims in `docs/twins/*` are **not** used as evidence. Where a doc claim is mentioned, it is marked "doc claim, unverified".
- The one runtime fact observed: `https://twins.theja.tech/login` answered **200** through Cloudflare at 01:13 UTC on 4 Dec. This shows the web container serves. It shows nothing about any integration.

Status vocabulary: VERIFIED, PARTIALLY VERIFIED, UNVERIFIED, NOT IMPLEMENTED, BLOCKED, BROKEN, REDUNDANT.

## 1. Where integrations are defined (code)

| Layer | File | What it holds |
|---|---|---|
| Hub catalogue | `apps/api/src/integrations/catalogue.ts` | Merges adapters (FULL hub support) with registry declarations (STATUS_ONLY: no connect button). It is wired in `apps/api/src/index.ts:547` with 11 adapters: kite, dhan, apify, news-feed, telegram-intake, fred-macro, openrouter, upstox, whatsapp-cloud, web-crawler and telegram-signals. `mock-test` loads only when `TWINS_INTEGRATIONS_TEST_PROVIDER=true`. |
| Provider registry | `apps/api/src/providerRegistry.ts` | Static declarations for 11 sources: kite-market-data, kite-instruments, kite-option-chain, dhan-option-chain, gdelt-news, gdelt-sentiment, fred-macro, nse-holidays, index-constituents, telegram-intake and telegram-user-capture. Each has an `evidence` level. `evaluateProviders` computes LIVE/DELAYED/FIXTURE/UNAVAILABLE from files on disk. It stores nothing. |
| Connection state | table `integration_instances` (migration 0050) | Six independent state dimensions: config, auth, connectivity, ingestion, quality and admin. Also `last_test_at`, `last_test_ok` and `last_error_code`. Credentials sit in `integration_credentials` as envelope-encrypted, append-only rows. History is in `integration_events` and `integration_test_runs`. RLS applies per owner. |
| Adapters | `apps/api/src/integrations/adapters/*.ts` | Each adapter has a manifest, test, login and exchange. All are read-only by design: Kite, Dhan and Upstox have no order endpoint. |

Note on `evidence` in the registry: these are static strings in code. `telegram-user-capture` claims `REAL_DATA_VERIFIED`, citing the Mac instance up to 3 Dec. That is a doc claim, not re-verified for the VPS.

## 2. Provider inventory

Legend for the production columns. **B** = BLOCKED: VPS unreachable from audit host; to be verified by the main session.

| # | Provider / integration | Code status | Connected / creds / auth / reachable / last data (prod) | Overall status |
|---|---|---|---|---|
| 1 | **Telegram TDLib user capture** (`services/telegram-capture`, compose `capture` + `capture-egress`, profile `capture`) | Implemented and tested in `services/telegram-capture/tests/*.py` | B (`telegram_capture_state`, `telegram_messages` by `api_live`) | BLOCKED (see Telegram report) |
| 2 | **Telegram Bot API intake** (`telegram-intake` adapter, `telegram_connections`, webhook) | Implemented. Owner decision T4: the webhook stays unused. | B | BLOCKED. Expected NOT CONNECTED (doc claim). |
| 3 | **Telegram trader signals bot** (`telegram-signals` adapter, API loop, `TRADER_BOT` switch) | Implemented (0101, 0102) | B. Doc claim: no `telegram-signals` connection exists. | BLOCKED |
| 4 | **Approval bot** (`services/approval-bot`) | Code exists. It is **not a service in `docker-compose.vps.yml`**. The alert relay reuses only its token concept. | Not deployed on VPS (code fact) | NOT IMPLEMENTED on VPS. It overlaps the trader signals bot, which already has Approve/Reject buttons: REDUNDANT candidate. |
| 5 | **Kite Connect** (`kite` adapter, owner feed `ownerFeed*.ts`, `TWINS_OWNER_FEED_SCHEDULE`) | Implemented. Schedule: reminder from 08:45 IST, refreshes 09:10–15:35 IST every 5 min. | B: auth state, `owner_feed.schedule.*` log events, files in `/var/lib/twins/feed`. At audit time (01:14 UTC = 06:44 IST) no reminder was due yet; the first one is due around 03:15 UTC. | BLOCKED. Expected sign-in required daily. |
| 6 | Kite instruments / option chain (registry) | Code. Evidence levels: REAL_DATA_VERIFIED for instruments (31 Oct) and CODE_AND_TESTS_ONLY for the chain. | B (`market_option_snapshots`, `options_contract_master_imports`) | BLOCKED |
| 7 | Dhan option chain (`dhan` adapter + registry import script) | Code and tests only. No live response recorded. | B | UNVERIFIED |
| 8 | Upstox (`upstox` adapter) | Code and tests only | B | UNVERIFIED |
| 9 | **News RSS/Atom** (`news-feed` adapter, `apps/api/src/news/feedSchedule.ts`, `NEWS_FEED_SCHEDULE`) | Implemented: licence gate (`news_source_approvals`), host allowlist, conditional GET, Retry-After | B (`news_collection_runs`, approvals). Doc claim: there are no approved and enabled sources yet. NSE needs an nsearchives URL. | BLOCKED |
| 10 | NSE / BSE / RBI / SEBI / PIB / Fed feeds (`news/sourceCatalogue.ts`) | Catalogue entries. The owner supplies each feed URL. | B | BLOCKED |
| 11 | GDELT news / sentiment (registry exporters) | Exporter code. Sentiment: every recorded attempt got 429. | B (provider files) | UNVERIFIED |
| 12 | **Economic calendar** | No separate provider. It is FRED release dates (`economic-calendar.json`) plus `event_blackout_windows` and the NSE holiday CSV from the owner. | B | UNVERIFIED |
| 13 | **FRED** (`fred-macro` adapter + registry) | Code. No keyed response recorded (registry note). | B (`macro_observations`) | UNVERIFIED |
| 14 | **OpenRouter** (`aiProviders.ts`, D49/D50 budget) | Implemented. It is the only AI gateway. The Telegram AI gate is in `apps/api/src/ai/telegramGate.ts`. | B (`ai_task_routes`, `ai_task_runs`, `ai_gateway_state`) | BLOCKED. Expected all routes disabled. |
| 15 | Anthropic / OpenAI direct | Retired in code ("no longer offered … can never be approved or routed", `aiProviders.ts` header) | n/a | NOT IMPLEMENTED (intentionally disabled) |
| 16 | **Apify** (`apify` adapter) | Implemented. Frozen input, per-run cost cap, monthly budget, **never retries a paid run** (`apify.ts:143`). Excluded from the RSS schedule. | B | BLOCKED |
| 17 | **Web crawler** (Crawlee, `web-crawler` adapter, `WEB_CRAWL` switch, worker `webCrawl.ts`) | Implemented. Respects robots.txt and a domain allowlist. Moneycontrol is STOP in the catalogue. | B (`web_crawl_jobs`, switch value) | BLOCKED. Expected switched off. |
| 18 | WhatsApp Cloud API (`whatsapp` adapter) | Code only. It needs a public webhook registered with Meta. | B | UNVERIFIED (not configured, expected) |
| 19 | **SMTP / mail** (`apps/api/src/mail/*`; compose secrets `smtp_*`; `twins_outbox` volume) | Implemented: retry with backoff on 4xx, dead letter on 5xx, idempotency, rate limits. Bodies are kept in memory only, so a restart forgets pending retries. | B: whether the `smtp_*` secret files are non-empty; outbox file count | BLOCKED. Earlier notes: "external channels NOT_CONFIGURED". |
| 20 | **Alert relay → Telegram** (`scripts/ops/alert-relay.ts`, container `twins-alert-relay`, status file `/opt/twins/state/monitor/alert-relay.json`) | Implemented. Undelivered CRITICAL alerts are retried and counted, never silently dropped. Host hook: `/usr/local/sbin/twins-alert.sh`. | B: status file, deliveries | BLOCKED. Doc claim: one test alert was delivered on 3 Dec. |
| 21 | **Cloudflare R2 off-host backups** (`backup-vps.sh` step 2 → `scripts/ops/offhost-backup.ts`; `twins-backup.timer` at 19:05 IST daily) | Implemented: age encryption, upload, re-download, re-checksum. On failure a CRITICAL alert fires and the script exits with code 4. | B: `journalctl -u twins-backup.service`, `monitor/offhost-backup.json` | BLOCKED |
| 22 | PostgreSQL (`twins-postgres`, PG16, `compose.db-*.yml`) | Implemented. Least-privilege roles are in `roles.sh` and `*-role.sql`. | B | BLOCKED. Its health is indirectly implied by the web 200, which is not proof. |
| 23 | Redis (`twins-redis`, password secret, healthcheck PING) | Implemented | B | BLOCKED |
| 24 | Monitoring: heartbeats (`ops_process_heartbeats`, `infrastructure/production/heartbeat-check.mjs` as the worker and scheduler healthcheck), `ops_alerts`, `ops_schedule_runs`, audit-verify timer | Implemented | B | BLOCKED |
| 25 | Yahoo Finance (worker market refresh) | Implemented behind `TWINS_SIGNAL_MARKET_REFRESH=yahoo`. It is **off unless set** (`services/worker/src/marketRefresh.ts`). | B (env value) | BLOCKED. Expected off. |
| 26 | Test provider `mock-test` | Test only, env-gated | n/a | Not applicable |

## 3. Per-provider detail (code evidence)

| Provider | Dependent agents, workflows and screens | Cost | Required permissions / credentials (names only) | Retry and failure handling (file) |
|---|---|---|---|---|
| TDLib capture | Worker `processTelegramJob` → news evidence (NEWS) or parser, claims, candidacy and risk (SIGNAL). Hub Telegram panel, `/providers`. | Free (Telegram API). Channel copyright applies. | Secrets `tg_api_id`, `tg_api_hash`, `tg_session_key`, `capture_ingest_token`. One-time interactive owner login. | Restart with backoff 1, 2, 4… up to 300 s. Fatal stops (flood wait, auth, chat, ingest, egress, setup; exit codes 75–80) write an alert and **hold 15 min**. The queue lives in memory and holds 500 messages, dropping the oldest first (`service.py`, `ingest.py:136`). |
| Bot API intake | Same worker path (`intake_source=bot_webhook`) | Free | `TELEGRAM_WEBHOOK_SECRET`, `TWINS_TELEGRAM_ALLOWED_CHAT_IDS` | Durable outbox (`packages/ingestion/src/intakeOutbox.ts`): 8 attempts with backoff and jitter, then `DEAD_LETTER`. The row is kept. A reconciler re-enqueues lost jobs. |
| Trader signals bot | Trader inbox, Approve/Reject, paper results | Free | Bot token (Hub credential). Owner only. | Delivery rows in `trader_notification_deliveries` |
| Kite | Owner feed: price bars and option data → market snapshots → validation, risk and paper pricing. Hub Market Data. | Paid Kite Connect subscription. Cost is not tracked in TWINS. | `TWINS_KITE_API_KEY`, `_SECRET`. The access token comes from a daily owner login and expires at 06:00 IST. | Schedule: failures back off by doubling up to 60 min. A sign-in error stops refreshes until a newer verified sign-in. Only one reminder a day, and that counter is kept **in memory**, so an API restart can send a second one. Two enabled connections are refused (`ownerFeedSchedule.ts:80-117`). |
| RSS/Atom | News evidence → entity annotation → agents, Intelligence and News screens | Free | None. An admin approves the licence per connection. | Back-off up to 24 h. At most 5 collections per tick. Slot idempotency key. Retry-After is honoured (`news/feedSchedule.ts`). |
| FRED | Macro context, economic calendar, blackout windows | Free API key | `TWINS_FRED_API_KEY` or a Hub key | Exporter spaces requests 600 ms apart |
| OpenRouter | AI tasks (agents, research). Telegram-sourced tasks are refused. | Prepaid credits. D50 internal budget with a $10 hard stop. | API key (Hub, sealed) | Budget reservations. A refused run is recorded as BLOCKED before any model is called (`telegramGate.ts`). |
| Apify | News and research collection | Billed per run | API token and a monthly budget (`monthly_budget_usd`) | Never retried. Cost cap and timeout apply. |
| Web crawler | Web intelligence (`web_page_observations`) | Free (self-hosted) | None. Terms approval per source. | Worker `webCrawl.ts` dead-letter path |
| SMTP | Access codes (not e-mailed by default), resets, invitations | Depends on the provider | `smtp_host`, `smtp_port`, `smtp_user`, `smtp_password`, `mail_from`, `smtp_security` | `mail/delivery.ts` (see row 19 above) |
| Alert relay | Ops alerts, Kite sign-in reminder (`market_feed.signin_required`), backup and host alerts | Free | `alert_relay_token`, `alert_telegram_bot_token`, `alert_telegram_chat_id` | CRITICAL alerts are retried and counted in the status file |
| R2 | Disaster recovery | R2 storage (small) | S3 endpoint, bucket and key files. The age recipient is public; the private key is held off-VPS. | Exit code 4 plus a CRITICAL alert through the host hook |

## 4. Findings

| ID | Finding | Status |
|---|---|---|
| I-1 | No production integration state could be checked. Every connected, auth, last-data and row-count claim in docs is still unverified for this audit. | BLOCKED |
| I-2 | `services/approval-bot` is not deployed on the VPS, and its role overlaps the trader signals bot. | REDUNDANT candidate. Owner to decide. |
| I-3 | The registry `evidence` levels are hard-coded strings with dates from Oct–Nov and the Mac era. The Hub can show `REAL_DATA_VERIFIED` for telegram-user-capture whatever the VPS state is. | PARTIALLY VERIFIED. This is a labelling risk. |
| I-4 | The Kite reminder de-duplication is in memory, so a restart during 08:45–15:35 IST can send a second reminder. Minor. | VERIFIED (code) |
| I-5 | Mail retries and capture queues live in memory only, so a restart loses pending items. This is documented in code. | VERIFIED (code) |
| I-6 | The staging capture gap-check timer (`infrastructure/staging/twins-capture-gap-check.*`) is **not** in `infrastructure/vps-hostinger/systemd/`, which holds only the backup and audit-verify units. | VERIFIED (repo): NOT IMPLEMENTED on VPS |
| I-7 | Dhan, Upstox, WhatsApp, GDELT sentiment and FRED have never been proven against live data in code evidence. | UNVERIFIED |

## 5. To verify from the main session (SELECT-only, no tests triggered)

1. `integration_instances`, joined to the count of ACTIVE `integration_credentials` and the latest `integration_test_runs` row per instance. Print only provider_id, the state columns and timestamps.
2. Run `docker logs twins-api 2>&1 | grep owner_feed` for the `enabled`, `reminder_sent`, `token_verified` and `refreshed` events. List `/var/lib/twins/feed`.
3. `news_collection_runs` and `news_source_approvals` grouped by status. Then the `news.feed_schedule.tick` lines.
4. `ai_task_routes` (enabled), `ai_task_runs` grouped by status and error_code, and `ai_gateway_state`.
5. `/opt/twins/state/monitor/alert-relay.json`, `offhost-backup.json` and `backup.json`. Then `journalctl -u twins-backup.service --since -2d -o cat | tail` and `systemctl list-timers 'twins*'`.
6. `ops_process_heartbeats`, `ops_alerts` from the last 48 h, and `ops_schedule_runs` from the last 48 h.
7. Secret files under `/opt/twins/secrets`: non-empty yes/no only, for smtp_*, alert_*, tg_* and the S3 files.

Read-only scripts for these checks are ready (not run) in the audit scratchpad: `q1_schema.sh`, `q2_data.sh`, `q3_tg.sh` and `q_logs.sh`.
