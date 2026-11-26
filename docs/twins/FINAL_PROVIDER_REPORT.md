# TWINS Apify and news-provider report (26 November 2026)

*Deliverable 4. Code facts from `apps/api/src/integrations/adapters/apify.ts`, `apps/api/src/news/sourceService.ts`, `packages/webintel`; live facts from read-only queries of :3180. No provider was called; no paid actor was run; no crawl was enabled.*

## 1. Apify: genuinely integrated in code, never run

| Step the directive lists | Where | Status |
|---|---|---|
| Secure credentials | hub credential vault (token typed into the hub, stored encrypted, never shown again) | **CODE_COMPLETE + TESTED**; on :3180 the Apify connection exists but is `NOT_CONFIGURED` (**no token**) |
| Actor registry | `requestActor` → `news_source_approvals` (kind `ACTOR`): exact actor id, **frozen input** (≤ 3 500 chars, depth ≤ 4), output mapping, max items, max cost, timeout; an administrator approves exactly that | TESTED (`tests/integration/auth/newsSourceManager.test.ts`, mocked Apify) |
| Actor execution | `collect` → `startActorRun`: `POST /acts/{id}/runs` with `timeout`, `memory`, `maxItems`, `maxTotalChargeUsd`, `waitForFinish=0`; **never retried** (a retry could start a second paid run) | TESTED (mock) |
| Run monitoring | status READY → … → SUCCEEDED / FAILED / TIMED-OUT / ABORTED; bounded reads with retry on 429/5xx | TESTED (mock) |
| Dataset retrieval | `defaultDatasetId` items with `limit`/`offset` and pagination headers; size-capped responses | TESTED (mock) |
| News normalisation, deduplication, extraction | output mapping → `ingestNewsItems` → `news_evidence` (dedupe hash, publisher time only when valid) → entity annotation | TESTED |
| Provenance | source URL, collector, run id, actor id per evidence row; hash-chained audit events | TESTED |
| Rate limiting | Apify's documented back-off from 500 ms; per-source minimum frequency | TESTED |
| Usage and cost monitoring | per-run budget reservation; **provider-reported** `usageTotalUsd` only (otherwise labelled ESTIMATED); uncertain runs never re-sent and kept reserved | TESTED |
| Error handling, timeouts, failed runs | classified outcomes; `news_ingest_errors`; honest run states | TESTED |
| Per-domain controls, safe disable / pause | connection enable/disable (admin dimension); source access status (0084) | TESTED |

**Status: CODE_COMPLETE + TESTED with a mocked provider; BLOCKED_BY_CREDENTIAL (no token); every actor run needs a separate owner approval (paid).** No dataset evidence exists because no actor has ever run; nothing in TWINS claims otherwise. The earlier directive chose self-hosted Crawlee; Apify is optional.

## 2. Self-hosted Crawlee (web intelligence)

**CODE_COMPLETE + TESTED; DISABLED_BY_SAFETY (crawling OFF); no real site collected.** The one website added (Moneycontrol, 21 Nov) failed its test with `PERMISSION_DENIED` (robots.txt HTTP 403) and its terms prohibit automated collection. Governance (terms evidence with SHA-256, second-administrator approval, rules bound to the site, robots fail-closed, 401/403/418/CAPTCHA stop) is deployed since 21 Nov.

## 3. Source permission register and recommendations

| Source | Permission today | Recommended authorised route |
|---|---|---|
| SEBI | permitted after the owner's permission e-mail | its official RSS (`sebirss.xml`), every 60 min, after the e-mail |
| RBI | robots refused (418); caching prohibited | **none by collection**: read releases by hand, or ask RBI for permission |
| PIB | robots refuses TWINS (403) | ask PIB to allow the user agent; otherwise no automated collection |
| Moneycontrol | prohibited without written permission | written permission, or disconnect the source |
| NSE, BSE | not reviewed (treated as not approved) | review their terms and official feeds before any use |
| Federal Reserve | available (RSS; proved on a test database, 20 items) | approve and enable one feed connection on :3180 |
| Telegram NEWS channels | owner-verified | already flowing; all items so far promotional (relevance 0 under the new score) |
| GDELT, Google News, Reuters | catalogued; GDELT = unverified aggregator; Google News never a publisher feed; Reuters needs a licence | a licensed news API if market news is needed (owner's choice and cost) |

## 4. Other providers (unchanged since the audit)

Upstox, Dhan, FRED: **CODE_COMPLETE + TESTED offline; BLOCKED_BY_CREDENTIAL**. OpenRouter: CONNECTED (owner, 20 Nov); AI routes **DISABLED_BY_SAFETY** ($10 hard stop; 0 AI runs). SMTP: BLOCKED_BY_CREDENTIAL (local outbox). Yahoo Finance: **was being called** by the equity-signal path (2 failed calls, see the live-state report); now OFF by default in the repository (`TWINS_SIGNAL_MARKET_REFRESH`), live after a worker restart.
