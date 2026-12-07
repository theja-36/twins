# TWINS data platform: Telegram signals, Telegram news and web news collection (21 November 2026)

Owner directive: "TWINS — COMPLETE DATA INTEGRATION, TELEGRAM INTELLIGENCE & WEB NEWS COLLECTION SYSTEM". Decision record: ADR-030. Migration: `0083_telegram_channels`.
Rules kept throughout: live trading OFF, paper mode ON, crawling OFF by default, ledger export OFF, the News agent never switched on automatically, Moneycontrol disabled, no restriction bypassed,
no collected news fabricated, no credential or session printed or stored in the repository, nothing committed or pushed.

**MOCK vs REAL.** Every Telegram test in this record uses a scripted fake TDLib (no real Telegram account, channel or message); everything else in those tests is real (the capture
client's modules, HTTP, the API and worker processes, Redis, PostgreSQL, the web relay). ONE real website collection was run, on the THROWAWAY test database only: the Federal Reserve's
"All Press Releases" RSS feed, 20 items stored with their publication times (section 7.3). No external connector is claimed operational on the deployed instance: none has collected real
data there.

## 1. What already existed (verified in code, not taken from older documents)

| Area | Existing component | State before this work |
|---|---|---|
| Telegram user capture | `services/telegram-capture` (Python standard library + TDLib 1.8.68, `Dockerfile.capture`): login / logout / run / history pilot, flood-wait stop, edits via `getMessage`, deletions, egress self-test | built and tested; **never run against Telegram**; channels only from `TWINS_TELEGRAM_ALLOWED_CHAT_IDS` (1-5 ids); no local launcher; signals only |
| Telegram intake | `POST /internal/ingest/telegram-user` → durable outbox → worker → `telegram_messages` (+ revisions, deletion events) → signal parser → `options_claims` → candidacy → `opportunity_candidates` | working (fixtures) |
| Telegram bot | provider `telegram-intake` (webhook, migration 0053) | needs a public HTTPS endpoint (not possible locally) |
| Channel news | `channelNews.ts` + `channel-news-export.ts` (a text-free file, capped at CAUTION) | file only; never the evidence ledger |
| Websites | Crawlee (`packages/webintel`), terms + second administrator (0080/0081), robots fail-closed, holds, back-off, evidence immutability (0082) | crawling OFF; no permitted source collectable |
| Feeds / APIs | news-feed provider (RSS/Atom, in-house parser), Apify (paid), FRED (macro), GDELT exporter (not installed) | working on fixtures |
| Entities / events / exporter | entity layer, annotation, `ledger-news-export` (UNVERIFIED 0.3, NEUTRAL only) | deployed (Phase 3 / 3.1) |
| Hub | Integration Hub with news sources, web intelligence, Telegram bot panel | no Telegram channel management, no shared monitoring |

## 2. What was built (ADR-030)

1. **Telegram channel registry** (migration 0083, `telegram_channels`): administrators register channels in the Hub by `-100…` id, `@username` or t.me link, each **SIGNAL or NEWS for life**
   (one live registration per chat; never deleted; chat id set once; removed stays removed; database-enforced). States: PENDING_VERIFICATION → ACTIVE (verified) ⇄ PAUSED,
   DISCONNECTED, ACCESS_DENIED, REMOVED. Bounded history import (1-500 messages, 1-30 days). Every action audited (hash-chained).
2. **Registry-aware intake gate** (API and worker): a chat is ingested when the environment allowlist lists it OR it is an ACTIVE registry channel; the purpose routes it. A registry read
   that fails or takes over 2 s approves nothing from the registry (fail closed).
3. **News channels → the evidence ledger** (worker): the raw message is kept as before (custody); then ONE `news_evidence` row per version: headline = first line, excerpt = the rest,
   publication time = Telegram's own (UTC), reference = the message's own t.me link (`?edit=<unix>` for an edited version, linked to the original by `versionOf`), media metadata and
   forward origin in the raw payload, annotated with entities and an event. Never the signal parser; the options-only gate (a signal rule) does not apply to news. A Telegram channel is
   always UNVERIFIED (never official by its name); two Telegram channels never corroborate each other (same host); unverified items cannot add caution (Phase 3.1).
4. **Capture client control channel** (`GET /internal/capture/tasks`, `POST /internal/capture/results`, same internal token as ingest): the client watches the allowlist + ACTIVE channels,
   verifies channels (read-only: `getChat`, `getSupergroup`, and `searchPublicChat` for an @username — a reviewed reversal of the earlier ban, pinned to that one use), runs bounded history
   imports through the existing history code, and reports its status (signed in, waiting for login, flood wait, error) so the Hub shows it. Forward origin is captured (kind and channel ids,
   never a person's name). Optional SOCKS5 proxy (`TWINS_TELEGRAM_SOCKS5`).
5. **Local operation**: `twins-local.sh telegram-capture [status | setup | build | login | start | stop | logout]` (off until the owner does all of it) and a Telegram-only egress allowlist
   proxy (`infrastructure/local/telegram_egress_proxy.py`: SOCKS5 CONNECT to Telegram's published IPv4 ranges on 443/80/5222 only, host names refused, plus a relay to the API's internal
   endpoints). The client stays on an internal Docker network, so its fail-closed egress self-test still holds.
6. **Integration Hub**: Advanced → **Telegram channels** (separate Signal and News tabs; per-channel figures from the real ledgers; check access, pause/resume, disconnect/remove with a reason,
   history import, channel history) and **Source monitoring** (sources, ingestion, Telegram, queues, workers; reliability NOT AVAILABLE). Source Manager shows each source's reviewed
   access status.
7. **Source register as product data**: every catalogue source carries a reviewed access status (section 4); new entries PIB, Federal Reserve, Moneycontrol.

Not changed: the signal parser, claims, candidacy, research, risk and approval rules; the Opportunity Engine (still reads no news); the News agent (still not connected).

## 3. Data flow

```
 Telegram (owner's account) ──TDLib──► capture client ─(SOCKS5, Telegram ranges only)─► Telegram
        │ internal network only            │ ▲ GET tasks / POST results (token)
        │                                  ▼ │
        └──────────── POST /internal/ingest/telegram-user ──► API gate (allowlist ∪ ACTIVE registry) ──► durable outbox ──► worker
                                                                                                                      │
                                                    ┌──── purpose SIGNAL ◄────────── telegram_messages (raw, versions, deletions)
                                                    │                                         │ purpose NEWS
                                                    ▼                                         ▼
                                   parser → options_claims → candidacy            news_evidence (per version, t.me ref, UNVERIFIED)
                                   → opportunity_candidates → research                       │
                                   → risk → approval (unchanged)                             ▼
 Feeds (RSS/Atom) ─► news collection runs ─────────────────────────────────────────► news_evidence ◄── websites (Crawlee, terms + robots + second admin; crawling OFF)
                                                                                             │
                                                                         annotation (entities, events, one transaction)
                                                                                             │
                                                         ledger-news-export (OFF) ─► news.json ─► News agent (NOT connected; D18)
 Opportunity Engine ◄── price data only (no news)            Integration Hub: Telegram channels · Source monitoring · Source Manager · Web intelligence
```

## 4. Source capability and permission matrix (re-verified 21 Nov 2026, as a person in a browser; nothing evaded)

| Source | Official API | RSS/Atom | Timestamps | History | Automated-collection terms | robots.txt | Written permission | Full text | Official alternative | Status |
|---|---|---|---|---|---|---|---|---|---|---|
| PIB | no | yes (titles + links) | on each release page | via the feed (recent) | copyright policy allows reproduction with attribution | **refuses TWINS's crawler (403)**; error page to a browser | not required by terms | no (headline + link) | none | **BLOCKED_BY_ROBOTS** |
| SEBI | no | yes (`sebirss.xml`) | not verified (feed empty on 21 Nov) | not verified | permission by e-mail before reproducing | allows the feed | **yes (e-mail)** | no | none | **PERMISSION_REQUIRED** |
| RBI | no | yes (several feeds) | not verified | not verified | disclaimer: caching and deep links need prior permission | **HTTP 418 even to a browser** | **yes** | no | none | **ACCESS_DENIED** |
| NSE | no public news API verified | **yes, official** (announcements, circulars, press releases) | not verified | not verified | terms not yet reviewed | allows (`Allow: /`) | to be decided at approval | no | the RSS feeds themselves | **AVAILABLE** (admin must record terms) |
| BSE | no | notices feed (not confirmed on BSE's pages) | not verified | not verified | not reviewed | none served (404 page) | unknown | no | — | **NOT_EVALUATED** |
| Federal Reserve | data download program (not evaluated) | **yes, official** (listed for subscribers on `/feeds/feeds.htm`) | **yes**: every item of the press-release feed carried a publication time (20 / 20, test collection 21 Nov) | the feed holds the latest 20 releases (2 Oct – 20 Nov 2026 on 21 Nov) | `/disclaimer.htm`: Board information is public domain, may be copied and distributed, cite the Board; site monitored | none served (404) | not required by the disclaimer | no (headline + excerpt + link) | the RSS feeds | **AVAILABLE**; real collection proven on the test database (section 7.3); on :3300 an administrator still records the approval |
| MoSPI | not evaluated | not evaluated | — | — | not evaluated | page did not answer to a browser | — | — | — | **NOT_EVALUATED** |
| Moneycontrol | no | none official (directory removed, 410) | — | — | **prohibits** automated collection without written permission | refuses TWINS (403, Akamai) | **yes** | no | none | **TERMS_PROHIBIT** (disabled) |
| GDELT | yes (DOC 2.0) | — | yes | yes | open-use terms; no review recorded | — | — | no | — | NOT_EVALUATED (exporter not installed) |
| Google News | no approved API | RSS output not a licensed API | — | — | — | — | — | — | — | TERMS_PROHIBIT (not collectable) |
| Reuters | licensed service | — | — | — | commercial licence | — | **licence** | — | — | PERMISSION_REQUIRED |
| Your own RSS feed | — | yes | per feed | per feed | per publisher | checked per feed host | per publisher | headline + excerpt | — | NOT_EVALUATED until an admin approves |
| Apify | REST API (paid) | — | per actor | per actor | per actor; platform rule "no paid calls" | — | — | — | — | APPROVED_WITH_LIMITS (still off) |
| Company IR sites / exchange filings | via NSE/BSE feeds | via NSE/BSE | — | — | per company site; not reviewed | not checked | — | — | the exchange feeds | NOT_EVALUATED |
| Telegram channels | MTProto (owner's account) | — | exact (UTC) | bounded import | channel owners may forbid saving (protected content → refused) | n/a | the account must be a member | stored text (as captured) | — | per channel: verified by the capture client |

Not evaluated in this pass (named so nobody assumes otherwise): SEC EDGAR, ECB, IMF, World Bank, data.gov.in, economic-calendar providers, other Indian and global publishers.

## 5. Open-source evaluation register

| Project | Repository | Licence | Purpose | Decision | Reason | Status |
|---|---|---|---|---|---|---|
| TDLib | github.com/tdlib/td | BSL-1.0 | Telegram MTProto client (official) | **keep (in use)** | already pinned, built and hardened in `services/telegram-capture` | in use (pinned 1.8.68) |
| Telethon | codeberg.org/Lonami/Telethon (GitHub archived 21 Feb 2026) | MIT | Python MTProto | not adopted | would duplicate the TDLib client | — |
| Pyrogram | github.com/pyrogram/pyrogram | LGPL-3.0 (not re-checked) | Python MTProto | rejected | archived 23 Dec 2024, unmaintained | — |
| Kurigram | github.com/KurimuzonAkuma/kurigram | LGPL-3.0 (not re-checked) | maintained Pyrogram fork | not adopted | duplicate of TDLib | — |
| GramJS | github.com/gram-js/gramjs (npm `telegram`) | MIT | TypeScript MTProto | not adopted | duplicate; TDLib already reviewed | — |
| Crawlee | github.com/apify/crawlee | Apache-2.0 | crawling | **keep (in use)** | already the web intelligence engine | in use |
| Playwright | github.com/microsoft/playwright | Apache-2.0 | browser rendering, e2e | **keep (in use)** | already in use | in use |
| Scrapy | github.com/scrapy/scrapy | BSD-3-Clause (not re-checked) | crawling (Python) | not adopted | Crawlee covers it; a second crawler is a parallel system | — |
| RSSHub | github.com/DIYgod/RSSHub | **AGPL-3.0** | generates feeds for sites without one | rejected | reciprocal licence for a modified service, and it scrapes sites whose terms TWINS must respect | — |
| RSS-Bridge | github.com/RSS-Bridge/rss-bridge | Unlicense | same | rejected | scraping-based; same terms concern | — |
| feedparser | github.com/kurtmckee/feedparser | BSD-2-Clause | RSS/Atom (Python) | not adopted | the in-house TypeScript parser already passes the feed tests | — |
| Mozilla Readability | github.com/mozilla/readability | Apache-2.0 | article text extraction | not adopted now | rule-based extraction with approved selectors already in use; candidate if full-text permission is ever granted | — |
| trafilatura | github.com/adbar/trafilatura | Apache-2.0 (from 1.8.0; GPL before) | text extraction (Python) | not adopted | same as Readability | — |
| newspaper4k | github.com/AndyTheFactory/newspaper4k | MIT | article parsing (Python) | not adopted | same | — |
| PyMuPDF | github.com/pymupdf/PyMuPDF | **AGPL-3.0 / commercial** | PDF text | rejected | reciprocal licence | — |
| pdf.js / pdfplumber / Tesseract | (as named) | Apache-2.0 / MIT / Apache-2.0 (not re-checked) | PDF and image text | deferred | media files are never downloaded (metadata only); needed only if document permission exists | — |
| Bull Board | github.com/felixmosh/bull-board | MIT | BullMQ dashboard | not adopted | the Hub's source monitoring and the Operations Centre show queue figures from the database | — |

Licences were checked on 21 Nov 2026 against the projects' own pages or package metadata, except those marked "not re-checked" (stated from the projects' documentation; confirm before any use). Crawlee and Playwright are verified from the installed packages' metadata. Extraction ability is not permission: none of these tools changes what a source's terms allow.

## 6. Owner steps (exact)

**Connect Telegram** (only you can do this; your Telegram account, your API credentials):
1. At my.telegram.org → API development tools, create an application; note the API ID (digits) and API hash (32 hex). Never paste them into the browser UI or a chat.
2. `bash tools/local-persistent/twins-local.sh telegram-capture setup` — type the ID and hash (hidden) into your terminal; they go to the Keychain.
3. `… telegram-capture build` — compiles TDLib from its pinned commit (downloads its source from github.com/tdlib/td and the base image's Debian packages; tens of minutes).
4. `… up` — so the API opens its internal capture endpoints (they exist only once setup ran).
5. `… telegram-capture login` — Telegram sends a code to your Telegram app; type it (and your two-step password if set) in that terminal only. No code, or it
   expired? Press Enter at the code prompt and Telegram sends a new one. Ctrl-C stops the login cleanly; run it again to continue.
6. `… telegram-capture start` — it checks what the client reports for up to 45 seconds and says "connected", or stops it and says exactly why (for example "not
   signed in"). The Hub (Integration Hub → Advanced → Telegram channels) then shows "Connected".
7. In the Hub, add each channel (signal or news). The capture client checks access; only then is it Active. Use "Import history" for a bounded backfill.
Stop: `… telegram-capture stop`; sign out and delete the session: `… telegram-capture logout`.

**Approved news sources**: NSE and Federal Reserve feeds are AVAILABLE: add a news-feed connection in the Hub with the feed URL, request licence approval, and an administrator records
the terms they read; SEBI needs your permission e-mail first; PIB needs PIB to allow TWINS's crawler; RBI and Moneycontrol need written permission. Crawling stays OFF until you run
`twins-local.sh web-crawl on --reason "…"`; the news file until `ledger-export on`.

## 7. Verification and deployment

### 7.1 Test gates (21 Nov, final code, a freshly created disposable database with all 84 migrations)

| Gate | Result |
|---|---|
| Type checks (root, frontend) | pass |
| Lint, root | 0 errors |
| Lint, frontend | **1 genuine error found and fixed**: the Source monitoring panel rounded a percentage with `Math` (the frontend performs no calculation); now display-only `toFixed`, as the quant and operations screens do. Re-run: 0 errors |
| Secret scan | 2 047 tracked files, no findings |
| Migration verification | 84 recorded; required structures present |
| Unit (root) | 5 249 / 5 249 (355 files) |
| Unit (frontend) | 748 / 748 (87 files), after the lint fix (its test now expects "75.0%") |
| Capture client (Python) | 111 / 111; egress proxy 5 / 5 (one test runs the real proxy process) |
| Integration (real PostgreSQL and Redis) | 1 869 passed, 0 failed, 57 skipped (172 files). The off-host backup test first failed for a setup reason (this Mac has no `pg_dump`; the test needs `TWINS_BACKUP_TEST_PG_CONTAINER`) and passed 1 / 1 with it |
| Browser (Playwright, built frontend, stub backend) | see 7.5 |

### 7.2 Telegram end to end (MOCK: Telegram itself only)

1. **Integration tests** (`tests/integration/telegram/`): `captureEndToEnd` 3 / 3 and `dataPlatform` 9 / 9. The capture client's real modules (configuration, controller, session,
   HTTP poster, mapping) run as a separate Python process against a scripted fake TDLib and talk real HTTP to the API's internal ingest and control endpoints. They found one genuine
   bug, fixed: a channel's news-evidence count was always 0 (the source-name prefix was cut one character too far).
2. **Full-stack runtime check** (spare ports 4171 / 3171, the disposable database): the real API process, the real worker process, BullMQ on Redis, PostgreSQL, the built frontend's
   server (web relay, allow-list, CSRF, cookies) and the capture client's modules. A test administrator signed in through the web relay. Results:
   - without a session: 401 (web relay and API); capture endpoints without or with a wrong token: 401; the capture endpoints through the web relay: 404 (not exposed); a change without the CSRF header: 403;
   - add a SIGNAL channel by id and a NEWS channel by @username: 200, 200; the same chat again: 409; a malformed id: 422;
   - verification through the control channel: OK, OK (the username resolved to its chat id); both ACTIVE;
   - live messages: 3 delivered (signal, news photo with a forwarded origin, its edit), the unregistered chat's message never left the client (0 rows); the worker process turned the
     signal into 1 parsed options claim and the news message and its edit into 2 evidence rows; a bounded history import (10 messages, 2 days) requested in the Hub: RUNNING then DONE,
     read 10, sent 10; the NEWS channel then showed 12 messages, 12 evidence rows, 12 annotated, 1 edit; the SIGNAL channel 1 message, 1 claim, 0 evidence;
   - the Hub's capture status: CONNECTED; Source monitoring answered with real figures;
   - pause, resume, disconnect, remove: 200 each; resuming a removed channel: 409;
   - 0 error-level lines in the API, worker and web logs; 0 occurrences of the generated API key, webhook secret or capture token in any log.
3. **Capture launcher, egress and connection workflow**: the egress proxy's real-process test passes; the internal Docker network blocks a public address (1.1.1.1:443) and the relay
   reaches the API from inside a container. **Not done** (needs you): building the TDLib image (it downloads TDLib's source and packages) and signing in with your Telegram account.
   Until then the capture client has never run against Telegram, and no real Telegram message has been collected.

### 7.3 Real RSS collection (the throwaway test database only)

Read first, as a person in a browser: federalreserve.gov `/disclaimer.htm` (Board information is public domain and may be copied and distributed, citing the Board; the site is
monitored), `/feeds/feeds.htm` (the RSS feeds are offered for readers and aggregators) and `/robots.txt` (none served, 404). No other website was contacted.
Run through TWINS's real Hub routes in one process (connection, test, licence request, administrator decision, enable, collect) with the real fetcher (https only, host allow-list
`www.federalreserve.gov`, public-DNS check, no redirects, size cap):

| Step | Result |
|---|---|
| Connection test | OK, 194 ms, items carry publication times |
| Enable before approval | refused: `LICENCE_APPROVAL_REQUIRED` |
| Licence request, test administrator's approval (note: test database only, what was read) | recorded; enable then allowed |
| Collection 1 | SUCCEEDED: fetched 20, stored 20, duplicates 0, rejected 0 |
| Collection 2 straight after | BLOCKED `TOO_SOON` (the source's minimum interval) |
| Evidence ledger | 20 rows, tier A, publication times 2 Oct – 20 Nov 2026, received 21 Nov 18:57 UTC; 20 grouped into events; 0 entity tags (the built-in reference holds Indian institutions only, no Federal Reserve entity) |
| Audit | created, tested, licence requested, enabled, collection started ×2, finished, blocked |

This proves the feed path end to end with real data. It does **not** make the source operational on :3300: there an administrator connects the feed, requests and records the approval.

### 7.4 Rehearsal of 0083 on a fresh copy of the live data

Backup `twins-local-20261121T190346Z.dump` (taken 19:03 UTC), restored into a throwaway container with the instance's roles: restore OK; migrator OK; role scripts OK; a second
migrator and role-script run changes nothing; `verify-db` 57 / 57 on the copy; audit chain recomputed: `audit_events` 724 rows ok (722 before + 2 `ddl.*` rows); security integrity
73 / 73; no alert. Delta: +2 tables, +31 columns, +5 indexes, +1 function, +2 triggers and their grants, the singleton capture-state row; no existing row changed. The structural delta
is identical to the first rehearsal (backup `twins-local-20261121T182801Z.dump`).

### 7.5 Browser suite and deployment

**Browser suite** (Playwright, the built frontend on spare ports against the stub backend): **1 151 passed, 0 failed** (32 min), including the three Telegram-channel and
source-monitoring tests.

**Deployment to :3300, 21 Nov 2026 19:37:55 UTC** (owner directive item 9: "Once all gates pass, take a fresh verified backup and deploy using the established TWINS procedure"):

| Step | Result |
|---|---|
| `pending-migrations` | 83 of 84 applied; pending `0083_telegram_channels`; none different from the repository |
| Backup (rollback point) | `twins-local-20261121T193716Z.dump` (1 612 317 bytes) + `.sha256` + `.keys.txt` |
| `restore-check` of that backup | checksum OK; restored = live (83 migrations, 3 accounts, 722 audit events, 7 connections, 7 credential versions, 130 row-security policies); 7 / 7 credentials open with the Keychain key ring; scratch database dropped |
| Live audit chain before | PASS, `audit_events` 722 |
| `build-frontend`, `up` | both exit 0; 84 of 84; API `{"status":"ok","appEnv":"staging","tradingMode":"paper","liveTradingEnabled":false}`; worker running; scheduler not running (by design); ledger export not running (off) |
| Live structure before → after | identical to the rehearsed delta (the table owner's own privileges on the two new objects aside) |
| `verify-db` | 57 / 57 PASS (the evidence trigger probe is skipped: no news evidence exists yet on :3300) |
| Live audit chain after | PASS, 32 chains ok, `audit_events` 724 (+2: `ddl.alter_table`, `ddl.create_trigger`); worker anchored at 724 |
| `twins_security_integrity()` | 73 / 73 |
| Alerts | 0 open, 0 new |
| Logs since the restart (API, worker, frontend) | 0 error, 0 warning lines |
| Smoke tests | `/login` 200; Hub Telegram and monitoring routes without a session: 401 (web relay and API); a change without a session: 403; `/internal/capture/*` and `/internal/ingest/telegram-user`: 404 (the capture endpoints do not exist until `telegram-capture setup` stores a token) |
| Switches | crawling OFF; ledger export OFF (the News agent reads no collected evidence and is not a required dependency); live trading OFF; paper mode ON; Telegram capture not started (image not built, credentials not set up); Moneycontrol disabled |
| Registry | `telegram_channels` 0 rows; `telegram_capture_state` NOT_CONNECTED |

Rollback (owner approval needed): restore `twins-local-20261121T193716Z.dump` through the launcher's restore path, or, as the owner, drop the two triggers, the two tables and
`twins_telegram_channel_guard()` (recorded by the DDL watch) and run the previous code. 0083 is additive: the previous code never reads the two new tables.

### 7.6 What is real on :3300 now, and what is not

- **Works and is deployed**: the channel registry and its rules (database-enforced), the Hub's Telegram channels screen (add by id or @username, purpose SIGNAL or NEWS, verify,
  pause, resume, disconnect, remove, bounded history import, per-channel figures), Source monitoring, the registry intake gate in the API and worker, the separate NEWS route into the
  evidence ledger, the capture client's control channel, and the launcher's `telegram-capture` commands.
- **Proven with real data, but only on the test database**: Federal Reserve RSS collection (20 items).
- **Not yet real on :3300**: no channel registered, no Telegram message captured (needs your Telegram login), no news source collected (needs an administrator to connect and approve a feed).

### 7.7 The owner's first Telegram login (21 Nov 2026, about 20:00 UTC): diagnosis and fix

**Symptom.** `telegram-capture setup`, `build` (TDLib 1.8.68) and `up` succeeded; `login` printed only `{"event":"capture.alert","reason":"error"}`; `start` said "started"
while the container restarted in a loop (exit 76, 13 restarts in minutes); the Hub kept showing NOT_CONNECTED.

**Root cause 1 (the reported failure).** The image runs as the non-root user `node` (uid 1000) but did not contain the folders the two named volumes are mounted on,
so Docker created both volumes root-owned with mode 0755. The client's safety check rightly refuses a session directory that is not private (0700) and owned by its
user. Reproduced exactly: `CaptureError: session directory must be a private (0700) directory owned by this user, not a link`. TDLib itself was fine (the pinned
build loads and passes the commit check); no Telegram session existed (the volume was empty), so nothing was lost.
**Why it was hidden.** That error had no reason code, so the entry point logged a bare "error", exited 76 ("authorization failure"), skipped the 15-minute hold
(so the restart policy looped) and never told the Hub.

**Root cause 2 (found once the first was fixed).** TDLib 1.8.68 refuses the old flat `addProxy` request with 400 "Proxy must be non-empty": the server, port and type
now go inside a `proxy` object. The scripted fake TDLib accepted the old shape, so the tests never saw it. Verified against the pinned library offline.

**Fixes.**
- Image (`infrastructure/staging/Dockerfile.capture`): both mount points exist, owned by `node`, mode 0700; a new volume now inherits that (verified on a scratch volume).
  The staging compose file mounts the same volumes, so it is fixed too.
- Launcher (`twins-local.sh`): before `login`, `start` and `logout`, it sets the owner and mode of the two volumes' top folders only (nothing inside is read, changed
  or deleted). `start` always recreates the container from the current image (graceful 30-second stop), then checks what the client reports for up to 45 seconds: "connected",
  or it stops the client and gives the reason and the fix. `login` explains a failed login. `status` shows the restart count and the last alert with what to do.
- Client: every error has a stable reason (`session_dir_wrong_owner`, `session_dir_not_private`, `tdlib_proxy_refused`, `login_code_not_accepted` + TDLib's identifier
  such as `PHONE_CODE_INVALID`, ...), never a bare "error". Setup faults exit 80, tell the Hub ERROR with the reason, and hold 15 minutes. A start-up setting TDLib
  refuses is a setup fault, not a retry loop. `addProxy` uses the 1.8.68 shape. Login: Ctrl-C or a closed terminal interrupts cleanly (TDLib closed first); Enter
  with no code asks Telegram for a new one; the outcome is recorded as a code in `login.json`.
- Hub (API, takes effect at the next `up`): WAITING_FOR_LOGIN, LOGGED_OUT and ERROR stay visible as reported instead of turning into STALE after 3 minutes, and the
  "not signed in" text no longer says the client is running.

**Tests.** Python 125 / 125 (14 new: each directory refusal, setup faults held and reported without touching TDLib, missing library in `run`, proxy refusal stops
once, interrupted login, resume with a new code, refused code names TDLib's error and never the code, outcome record); static safety tests 26 / 26; Telegram
integration 45 / 45; unit 5 249 / 5 249; frontend 748 / 748; type checks, lint, secret scan clean.

**Verified on this machine (nothing typed, no phone number sent).** After the fix:
- `start` repaired both volumes. The client reached Telegram's phone-number step through the egress proxy (3 connections allowed, none refused) and reported
  WAITING_FOR_LOGIN / LOGIN_REQUIRED to TWINS. The launcher stopped it with "not signed in: run telegram-capture login".
- `login` interrupted with Ctrl-C at the phone prompt: TDLib closed cleanly and the log says `login_interrupted`, with the right advice.
- A second `login` reopened the encrypted TDLib database and reached the same prompt.

The owner's API credentials were not validated (Telegram only checks them when the phone number is sent).