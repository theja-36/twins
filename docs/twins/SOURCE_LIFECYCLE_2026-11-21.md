# RSS / Atom and website sources: audit, root causes and the source lifecycle (21 November 2026)

Owner directive: "TWINS — Complete RSS / Atom and Website Crawler Integration Audit & Completion". Decision record: ADR-031. Migration: `0084_news_run_fetch_facts`.
Rules kept: live trading OFF, crawling OFF by default, ledger export OFF, no source activated or approved, Moneycontrol disabled, no restriction bypassed, no secret exposed, no credential or
evidence deleted, nothing committed or pushed.

## 1. Exact cause of each status the owner saw (diagnosed from the live database read-only, then ONE request per feed exactly as TWINS's test sends it; Moneycontrol not contacted)

| Source (connection) | What the Hub showed | Exact cause | Code defect? |
|---|---|---|---|
| BSE (`rss-bse`) | Verified, activation refused | The test passed with usable entries. No licence approval was ever requested, so the enable gate answered `LICENCE_APPROVAL_REQUIRED`. Correct gate; the Hub did not say what to do next. | UI (fixed): the refusal and the next action are now shown. |
| RBI (`rss-rbi`, configured twice; one copy disconnected) | Test passed, no fresh data | `rbi.org.in/pressreleases_rss.xml` answered **200, RSS, 10 entries**, but **every publication time has no time zone** (`Fri, 21 Nov 2026 19:30:00`). TWINS never guesses a zone, so 0 entries were usable. Data did arrive; "no fresh data" was the wrong message. RBI also requires written permission, but the enable gate never checked access status, so an administrator could have approved it. | Yes (fixed): the cause is named (`TIMESTAMP_WITHOUT_ZONE`, 10 of 10), and access status now gates approval and activation. |
| NSE (`rss-nse`) | Provider could not be reached | The configured address `https://www.nseindia.com/static/rss-feed` is NSE's directory **page**, and it answers **301 to `www.nseindia.in`** (another host). TWINS refused the redirect, and the refusal was mislabelled `NETWORK`. An actual NSE feed file (`nsearchives.nseindia.com/content/RSS/…`) is reachable (200, RSS) but its times (`21-Nov-2026 19:30:00`) are non-standard and have no zone. | Yes (fixed): a redirect is reported with its target host (never followed); the remedy is the feed file's own address plus a declared time format at approval. |
| PIB (`rss-pib`) | Provider returned data TWINS could not trust | `ViewRss.aspx?reg=111&lang=31` answered **200 with an HTML web page**, not a feed. The register already records PIB as BLOCKED_BY_ROBOTS (its robots.txt refuses TWINS's crawler). | Message (fixed): "a web page, not a feed". The restriction is kept: PIB is now BLOCKED (approval and activation refused). |
| Generic RSS (`rss-generic`) | Verified, activation refused | That connection has no feed address saved (NOT_CONFIGURED). The provider card showed the furthest-along connection (BSE / Federal Reserve: verified). Turning on any feed connection needs a licence approval. | UI (fixed): each connection shows its own lifecycle. |
| SEBI (`rss-sebi`) | (test passed, no data) | A well-formed but **empty** feed (0 entries). SEBI also needs permission by e-mail. | Fixed: `FEED_EMPTY`; SEBI is BLOCKED until permission is recorded. |
| Federal Reserve (`rss-fed`) | Verified | The test saw usable entries. Nothing was collected on :3300. | n/a |
| Moneycontrol (website crawler) | Connection test failed | The latest test (21:03 UTC) was refused by TWINS's own pre-contact gate **before any request** (`WEB_FETCH_REFUSED`, terms not approved); the site was not contacted. Moneycontrol's terms prohibit automated collection; an earlier licence request was REJECTED and a newer one is still PENDING. | Fixed: a website on Moneycontrol's hosts is BLOCKED (`ACCESS_TERMS_PROHIBIT`); its terms can no longer be requested or approved; the pending request can only be rejected. |

A second, cross-cutting defect: for feeds and websites, a passing **connection test** set the connection's ingestion to RECEIVING, its quality to OK and its "last data" time, so BSE and the
Federal Reserve showed "receiving data" on :3300 while **0 collection runs and 0 evidence rows** existed. A test only proves the source can be read. Fixed: for these providers
(`dataProof: "COLLECTION"`) only a collection that stored evidence counts as data received. The wrongly set values on the two live rows are no longer used by the lifecycle (they are left in
place: nothing destructive was done to recorded state).

## 2. The source lifecycle (derived, never stored; `apps/api/src/news/sourceLifecycle.ts`)

From facts TWINS already records (dimensions, the last test and its evidence fields, the licence / terms approval, the reviewed access status, approved extraction rules, collection runs).
Each connection gets a state, a reason code and the next permitted action, with every stage on its own. Nothing becomes "stale" because time passed.

| State | Means | Hub label |
|---|---|---|
| NOT_CONFIGURED / CONFIGURED | settings incomplete / not tested yet | Connecting |
| CONNECTION_FAILED | the last test or collection failed (redirect to another host, a web page, HTTP error, rate limit, network …) | Needs attention |
| TEST_PASSED | answered, entries not measured (a test before 21 Nov) | Connected |
| WAITING_FOR_DATA | answered, but nothing usable (empty feed; times without a zone) | Waiting for data |
| VERIFIED | usable entries, approved, not turned on | Verified |
| WAITING_FOR_LICENCE_APPROVAL | verified (or a website reached) but the licence / terms / rules are not approved | Waiting for approval |
| ACTIVE | approved and turned on (and whether a collection stored data) | Active |
| PAUSED | approved, turned off after being on | Paused |
| BLOCKED | access status (robots, terms, written permission), no licence, or the publisher refused (401/403/418/451) | Blocked by provider |
| DISCONNECTED | disconnected | Not connected |

CONNECTING is the transient state while a test runs (the wizard shows "Connecting"). AUTHENTICATED does not apply: these sources have no sign-in, and the Hub says "Authentication: not required". DATA_RECEIVED is a stage: an ACTIVE connection whose collection stored evidence (reason `DATA_RECEIVED`).
Every other provider also gained **Active**: proven AND turned on, distinct from Verified.

## 3. RSS / Atom: what is checked and what changed

| Item | State after this work |
|---|---|
| RSS 2.0, RSS 1.0 (RDF), Atom 1.0 | parsed (bounded, no XML library, DOCTYPE/ENTITY refused) |
| HTTP handling | every answer classified: `FEED_OK`, `FEED_EMPTY`, `NOT_MODIFIED`, `NOT_A_FEED` (web page), `FEED_UNSAFE_CONSTRUCT`, `FEED_TOO_LARGE` (declared or read), `REDIRECTED`, `HTTP_REFUSED` (401/403/418/451), `RATE_LIMITED`, `SERVER_ERROR`, `HTTP_ERROR`, `ADDRESS_REFUSED`, `NETWORK_ERROR`, `TIMEOUT` |
| Feed URL validation, domain restrictions | https only, host allow-listed per source, public DNS, no credentials or odd ports (unchanged) |
| Redirects | never followed (security rule); now read to report the target host and whether it is the source's own website |
| ETag / Last-Modified | stored per collection (0084); sent back as If-None-Match / If-Modified-Since; 304 recorded as NOT_MODIFIED; validators do not survive a settings change |
| Duplicates | within a batch and against the ledger (unchanged; same identity as the evidence ledger) |
| Publication times and zones | RFC 822 / ISO 8601 with a zone only; a time without a zone is its own reason (`TIMESTAMP_WITHOUT_ZONE`); the requester may declare the publisher's format and fixed UTC offset in the licence request, an administrator approves it, and collection then applies it (never guessed) |
| Updated articles, edit versions | **not implemented**: an entry whose address is already in the ledger is counted as a duplicate, and a changed title under the same address is not stored as a new version (follow-up) |
| Rate limiting, retry, back-off | 429 / 503 Retry-After recorded (0084) and honoured: no collection starts before it has passed; the source's minimum interval still applies. **No scheduler collects feeds automatically**: a feed is collected when someone presses Collect now, so there is no automatic retry loop (follow-up: a scheduled feed collector, OFF by default) |
| Empty feeds, no new entries | `FEED_EMPTY` / `NOT_MODIFIED`; never an error and never data |
| Provenance and identity | evidence keeps the item's own address, publication time, ingestion time and source name; a collection keeps status, classification and counts |
| Per provider: HTTP status, classification, entries discovered / accepted / rejected and why, last successful collection, last data receipt | test: status class, classification and counts (test evidence); collection: HTTP status, classification, fetched / inserted / duplicates / rejected (+ reasons in the ingestion errors), last success and last data time (lifecycle) |

## 4. Website crawler (Crawlee / Playwright): audit

Present and tested since 0079–0082, unchanged here:
- robots.txt (fail closed) with Crawl-delay; allow-listed domains; URL normalisation;
- sitemap, listing and feed discovery with per-run caps; page, byte and time limits;
- per-domain serialisation across worker processes (advisory lock, `DOMAIN_BUSY`) and failure back-off;
- extraction with administrator-declared dates; duplicates; a CAPTCHA / 401 / 403 stops the crawl;
- holds; dead-letter and replay; monitoring (health, job history, queues).

New:
- a website on a registered publisher's host gets that publisher's access review (Moneycontrol: TERMS_PROHIBIT);
- the lifecycle shows terms → test → rules → active.

Crawling stays OFF.

## 5. Verification

| Gate | Result |
|---|---|
| Unit (root) | 5 269 passed; 1 timed out at 5 s (password hashing, CPU load from a parallel rehearsal) and passed on its own |
| Unit (frontend) | 769 / 769 |
| Capture client (Python) | 125 / 125; egress proxy 5 / 5 |
| Integration (real PostgreSQL, clean database at 85 migrations) | 1 871 passed, 57 skipped; 3 upgrade tests failed because they compared whole `news_collection_runs` rows and pinned 84 migrations; fixed (the five new columns are compared separately and asserted NULL on existing rows) and re-run: 9 / 9 |
| Browser (Playwright, full suite) | 1 152 passed, 2 failed. One was an intended change: a verified broker that is turned on now reads Active. The other was a **genuine bug**: the brief said "real data arriving" for an Active provider whose data TWINS cannot prove. Both fixed; the Hub-related specs were re-run: 85 / 85 |
| New tests | `tests/unit/integrations/feedLifecycle.test.ts` (21), `tests/integration/auth/sourceLifecycle.test.ts` (5), `frontend/src/components/integrations/SourceLifecycle.test.tsx` (6), Hub-model cases (+14), `frontend/e2e/sourceLifecycle.spec.ts` (4: every lifecycle state in the browser) |
| Type checks, lint, secret scan, migration verification | pass (0 lint errors); 85 migrations recorded |

## 6. Rehearsal of 0084

Backup `twins-local-20261121T213907Z.dump` restored into a throwaway container:
- restore, migrator and role scripts OK; a second run identical;
- `verify-db` 57 / 57 on the copy; audit chain 782 ok; integrity 73 / 73; no alert;
- delta: +5 columns, +5 checks, nothing else (no `ddl.*` audit rows: the table is not a governed object).

## 7. Deployment to :3300, 21 Nov 2026 22:48:19 UTC

| Step | Result |
|---|---|
| `pending-migrations` | 84 of 85; pending `0084_news_run_fetch_facts` |
| Backup (rollback point) | `twins-local-20261121T224713Z.dump`; `restore-check`: restored = live (84 migrations, 3 accounts, 785 audit events, 15 connections); 7 / 7 credentials open; scratch dropped |
| `build-frontend`, `up` | both exit 0; 85 of 85; API paper mode, live trading off; worker running; scheduler and ledger export not running |
| Live structure before → after | identical to the rehearsal |
| `verify-db` | 57 / 57 |
| Audit chain | PASS, 785 |
| Integrity / alerts | 73 / 73; 0 open, 0 new |
| Logs since the restart | 0 error, 0 warning lines (API, worker, frontend) |
| Smoke | `/login` 200; `/news/sources` without a session 401 (web relay and API); crawling OFF; ledger export OFF; no feed or website connection turned on; the new Hub texts are served |

Rollback (owner approval needed): restore `twins-local-20261121T224713Z.dump`, or drop the five columns, and run the previous code.

**Live lifecycles after the deploy** (computed read-only from the live records with the deployed derivation):

| Connection | State | Reason | Next action |
|---|---|---|---|
| rss-bse | Waiting for approval | verified, licence not requested | request licence approval |
| rss-fed | Waiting for approval | verified, licence not requested | request licence approval |
| rss-rbi | Blocked by provider | access denied (written permission) | obtain permission |
| rss-sebi | Blocked by provider | permission required (e-mail) | obtain permission |
| rss-pib | Blocked by provider | robots.txt refuses TWINS | obtain the publisher's allowance |
| rss-nse | Needs attention | the last test failed | correct the address (use a feed file on nsearchives.nseindia.com) |
| rss-generic | Setup not finished | no feed address | complete the settings |
| RSS Atom news feed (an RBI copy) | Disconnected | — | reconnect, or leave it |
| money control (website) | Blocked by provider | terms prohibit | none inside TWINS; its PENDING terms request can only be rejected |

The existing tests on :3300 predate the new evidence fields, so their detailed counts (entries, usable, no zone, redirect host) appear after the next Test.
