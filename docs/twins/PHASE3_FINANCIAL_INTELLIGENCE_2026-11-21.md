# Phase 3: real-world financial data intelligence (plan, 21 November 2026)

Owner directive "TWINS — PHASE 3: REAL-WORLD FINANCIAL DATA INTELLIGENCE". This document is the repository-backed gap analysis, the architecture, the implementation sequence and the acceptance criteria. Status of each item is kept current in section 6.

## 1. What exists (audit of the repository and the live instance, 21 Nov 2026)

| Area | What is there | Evidence |
|---|---|---|
| Collection: official feeds | Integration Hub provider `news-feed` (RSS 2.0 / Atom, allowlisted hosts, licence approval, frequency floor) for catalogued sources `rss-rbi`, `rss-sebi`, `rss-nse`, `rss-bse`, `rss-generic`; all licence status UNKNOWN (no terms review recorded) | `apps/api/src/news/sourceCatalogue.ts`, `feedFetch.ts`, `sourceService.ts` |
| Collection: websites | Integration Hub provider `web-crawler` on Crawlee (HTTP + Playwright browser), versioned extraction rules, terms approval with reviewed-text evidence (0081), second administrator (0080), website identity binding, durable jobs | `packages/webintel`, `services/worker/src/webCrawl.ts`, ADR-025/026/027 |
| Evidence ledger | `news_evidence` (platform-wide, append-only by convention, `(news_source_id, dedupe_hash)` unique; source URL, headline, excerpt, source timestamp, received time, raw payload) written only through `ingestNewsItems`; per-user runs / items / errors (RLS) | `packages/database/src/schema/news.ts`, `packages/ingestion` |
| Entities and events | Entity registry (`entities`: company, sector, market, country, macro; aliases; controlled relationships incl. `news_evidence MENTIONS entity`), deterministic mention resolution (exact alias, ambiguous = not linked), event clustering into `news_events` with a keyword event-type classifier (25 types). **Never called by any production path; 0 rows on live** | `packages/entities` |
| Agents | News / Sentiment agent reads a `twins-news-v1` FILE (`TWINS_AGENT_NEWS_PROVIDER=file:…`); the only producer is the GDELT exporter (`packages/providers/src/news.ts`), not installed on live. **The ledger is connected to no agent.** Market Context reads OHLC; Calendar / Macro read calendar and macro files; Research Synthesis aggregates agent findings; learning attributes outcomes to agent findings | `packages/agents/src/agents/*.ts`, `index.ts` |
| Opportunity engine, learning | Neither reads news evidence (no path from scraped content to a candidate or recommendation) | `packages/opportunity`, `packages/outcomes` (no news reference) |
| Live data | 0 news evidence rows, 0 approvals, one website connection (`money control`, DISABLED, terms prohibit automated collection), crawling OFF | read-only queries, 21 Nov |

## 2. Gap analysis

| Part | Requirement | Status before Phase 3 | Gap → work |
|---|---|---|---|
| A | Permitted financial-news sources, official feeds / APIs, terms, robots, rate limits, reliability, frequency | catalogue lists RBI / SEBI / NSE / BSE feeds with UNKNOWN terms; no review recorded | review the official sources' terms and robots (as a person, in a browser), record reliability class and update frequency → source register (`PHASE3_SOURCE_REGISTER_2026-11-21.md`); choose ONE permitted source to begin |
| B | Onboarding, terms evidence, independent approval, identity and rules validation, health | built in Phases 1–2.1 for websites; official feeds use licence approvals WITHOUT terms evidence | keep; show the verification class of each SOURCE in the Hub (built per source, not per item: Phase 3.1 audit correction); (feeds' evidence requirement: owner decision, section 5) |
| C | HTTP + browser, JS rendering, allowlist, per-domain limits, retry / backoff, timeout, circuit breaker, duplicates, dead letter, replay | all present except: limits are per source (two sources on one domain each get their own budget); repeated failures do not slow a source's schedule | per-domain serialisation in the worker; failure backoff (circuit breaker) on the schedule |
| D | Headline, publication time, URL, publisher, instruments / companies, sector, event categories, entities; attribution and original evidence kept | headline, time (strict), URL, source attribution, raw payload: yes. Publisher name, instruments, companies, sector, event category, entities: **no** (entity layer unused) | run the existing entity resolution and event clustering on every new evidence row; built-in reference (indices, exchanges, sectors, macro); company reference imported from an owner-supplied constituents file; publisher: the source host only (a publisher name from the page or feed was NOT built; Phase 3.1 audit correction) |
| E | Evidence to News & Sentiment, Market Context, Calendar & Macro, Research Synthesis, Opportunity Engine, Evidence Ledger, Learning; unverified content never triggers a recommendation | not connected | a ledger exporter writes the agents' existing `twins-news-v1` file from the ledger + annotations, with a verification class per item (official primary source, corroborated, unverified). Sentiment is never inferred (NEUTRAL): an item can raise caution, never support or block a trade. Synthesis and learning consume the News agent's findings through their existing paths. Market Context and Calendar / Macro keep their own inputs (macro events from official sources are listed, not fed, in this phase). The Opportunity Engine stays news-free, proven by a test |
| F | Real permitted collection, duplicates, timestamps, missing fields, bad extraction, site changes, rate limiting, worker restarts, retry / replay, audit, isolation | fixture-site tests for most; no real-source run | one controlled real collection from the chosen official source in a throwaway environment (robots honoured, a handful of items, twice: the second run must find only duplicates); the rest by the integration suites |

## 3. Architecture (no parallel system)

Collection stays in the two Integration Hub providers. Phase 3 adds, in order of the data:

1. **Annotation at ingest** (`packages/entities/src/annotate.ts`): after `ingestNewsItems` stores a NEW evidence row (web crawl in the worker, feed collection in the API), `annotateNewsEvidence` runs the existing `resolveNewsEntityMentions` and `clusterNewsIntoEvent`. Best effort: a failure is logged and never removes or delays the evidence. A backfill command annotates older rows.
2. **Reference** (`scripts/ops/entities-seed.ts`): built-in, fact-only entities (the exchanges NSE / BSE, the five index underlyings, the NSE sectoral groups, India macro: RBI policy rate, CPI, GDP, the rupee) with aliases; companies only from an owner-supplied constituents CSV (symbol, name, sector, market). Nothing is guessed: an ambiguous alias is not linked (existing rule).
3. **Ledger exporter** (`packages/agents/src/feeds/ledgerNews.ts` + `scripts/ops/ledger-news-export.ts`): read-only toward the database; writes `news.json` (`twins-news-v1`) atomically. Per item: symbols (index underlyings and companies resolved), markets, category (event type or `unclassified`), impact (from the event type), sentiment NEUTRAL with no score (TWINS infers no sentiment), and `source_reliability` from the verification class: OFFICIAL 0.9 (the URL is on a curated list of issuer / regulator / exchange domains), CORROBORATED 0.6 (its event cluster holds another source domain), UNVERIFIED 0.3. The verification class is carried in the item's source label and reliability; the item's publisher is the SOURCE HOST (e.g. `pib.gov.in`), not a publisher name read from the page (not built; Phase 3.1 audit correction). With NEUTRAL sentiment the News agent can, at most, add CAUTION for an item: no item can make a verdict SUPPORTIVE, ADVERSE or BLOCKING; since Phase 3.1 only an item at or above the agent's reliability floor (OFFICIAL or CORROBORATED) can add it, whether by its impact, its dating or the volume of items (ADR-029).
4. **Crawl engine**: per-domain serialisation (one crawl per domain at a time in a worker process) and a failure backoff on the schedule (the next due time doubles after each consecutive failure, capped at 24 h), in the existing worker.

What is NOT changed on live by deployment: no source is approved, nothing is crawled, the News agent's provider setting stays as it is (an empty feed would claim "no news"). Switching the agent to the ledger file is the owner's step once a source collects.

## 4. Implementation sequence and acceptance criteria

| # | Step | Acceptance criteria |
|---|---|---|
| 1 | Source register (Part A) | each candidate: official feed / API, terms page and what it says (paraphrased, with a hash), robots.txt verdict, rate expectation, reliability class, update frequency; one source chosen with reasons; Moneycontrol listed as prohibited |
| 2 | Reference + annotation (Part D) | a new evidence row mentioning "RBI" and "repo rate" is linked to the RBI / policy-rate entities and clustered as `interest_rate_decision` (Phase 3.1 audit correction: NOT demonstrated in Phase 3, whose test used a GDP headline; demonstrated in Phase 3.1, `phase31GapClosure.test.ts`, with a headline dated outside other tests' clustering window); an ambiguous alias is not linked; a failing annotation never loses evidence; backfill is idempotent |
| 3 | Ledger exporter (Part E) | valid `twins-news-v1` accepted by the agents' own parser; official / corroborated / unverified reliability as specified; sentiment always NEUTRAL; the News agent given only unverified items never returns SUPPORTIVE, ADVERSE or BLOCKING; no news path into the Opportunity Engine (test) |
| 4 | Crawl engine (Part C) | two sources on one domain never crawl at the same time in a worker; after N consecutive failures the next due time is frequency × 2^(N−1) capped at 24 h; a success resets it |
| 5 | Validation (Part F) | full integration (clean database), unit, frontend and Playwright suites green; security tests green; one controlled real collection from the chosen source: items with publication times, URLs and publisher, a second run all duplicates, robots honoured, request count logged |
| 6 | Deployment | no migration expected; `verify-db` passes; crawling OFF; Moneycontrol disabled; live trading OFF; nothing committed |

## 5. Owner decisions and actions (cannot be done by TWINS)

1. Approve the chosen source: an administrator adds it in the Integration Hub, requests the terms review naming the terms page, and a SECOND administrator approves it with the reviewed text (the database requires it); then the extraction rules, the connection test and "Turn on".
2. Switch crawling on (`twins-local.sh web-crawl on --reason "…"`, then `up`) for controlled collection, and later point the News agent at the ledger file (`TWINS_AGENT_NEWS_PROVIDER=file:<providers>/news.json`).
3. Supply a company reference (constituents CSV) if company-level tagging is wanted.
4. Decide whether official RSS feed licences should also carry terms evidence like websites.
5. Moneycontrol: written permission or disconnect.

## 6. Status (21 November 2026)

| # | Step | Status | Evidence |
|---|---|---|---|
| 1 | Source register | DONE | `PHASE3_SOURCE_REGISTER_2026-11-21.md`: PIB (terms permit, **site refuses TWINS's crawler: robots.txt 403**), SEBI (permitted after an e-mailed permission; robots allows), RBI (not permitted without written permission; robots refused), NSE / BSE not reviewed, Moneycontrol prohibited |
| 2 | Reference + annotation | DONE | `packages/entities/src/financialReference.ts`, `annotate.ts`; worker seeds the built-in reference at start; annotation in the worker (web) and the API (feeds); `scripts/ops/entities-reference.ts` (seed with the owner's CSV, backfill) |
| 2b | Publication times without an offset | DONE | `packages/webintel/src/dates.ts`, `rules.dates` (declared format + fixed offset in the approved rules) |
| 3 | Ledger exporter | DONE | `packages/agents/src/ledgerNews.ts`, `scripts/ops/ledger-news-export.ts`; refuses to publish when collection has stopped |
| 4 | Crawl engine | DONE | per-domain serialisation (`withDomainLocks`), failure back-off in `recordJobOnSource` |
| 4b | Hub | DONE | each website shows its evidence class (official / unverified) |
| 5 | Validation | DONE except a real collection: see section 7 | |
| 6 | Deployment | see section 8 | |

## 7. Verification (21 Nov 2026)

| Check | Result |
|---|---|
| Full integration suite, CLEAN throwaway database | **1 846 passed, 0 failed, 57 skipped**; audit chains verified (32) |
| New integration tests | `phase3Intelligence.test.ts` 5 / 5 (reference idempotent; annotation incl. corroboration across two sources, evidence text untouched; the ledger file accepted by the agents' parser with 0.9 / 0.6 / 0.3 and NEUTRAL; refusal when collection stopped; back-off 60 → 120 → 240 → 480 … capped 1 440 min, reset on success); `webIntelPipeline` now asserts annotation at ingest (3 / 3 rows) |
| Root unit suite | 5 228 passed, 0 failed (`phase3.test.ts` 12: declared dates, rules, extraction, verification, index symbols, agent effect, domain locks, constituents, alias safety, Opportunity Engine independence) |
| Frontend unit suite | 742 passed, 0 failed |
| Typecheck, lint | clean; root lint 0 errors (1 615 warnings, the usual); frontend 0 problems |
| Playwright, full (e2e stub, spare ports) | **1 147 passed, 0 failed** (32.8 min) |
| **Controlled real collection** (throwaway database, real code path, production egress, robots fail-closed) | **PIB refuses TWINS's crawler (robots.txt HTTP 403)**: test → `ROBOTS_REFUSED`; preview → `ROBOTS_DISALLOWED`; crawl → source on HOLD, 2 requests, 384 bytes, 0 pages, 0 evidence; second crawl refused until reviewed. Before the terms were approved the test sent nothing. No other permitted source is collectable without the owner's action (SEBI e-mail) |

**Data isolation.** The evidence ledger, the entity registry and the events are platform-wide reference data (public news, as before Phase 3); everything per user (connections, approvals, evidence of terms, rules, jobs, runs, observations) stays under forced row-level security (the full suite's tenancy tests are green).

## 8. Deployment (21 November 2026, 14:33 UTC; no migration)

| Step | Result |
|---|---|
| `pending-migrations` | 82 of 82, none different, none pending; `web-crawl status`: off |
| Verified backup | `twins-local-20261121T143238Z.dump`, 1 594 493 bytes, SHA-256 OK (no migration, so no rehearsal was needed) |
| `build-frontend`, then `up` | both exit 0; 14:32:49 → 14:33:29 UTC; API, worker and frontend restarted; scheduler not started |
| `verify-db` | **ALL CHECKS PASSED (47)**; security integrity 0 failing of 73; 0 open security alerts |
| Live fingerprint, before → after | **no structural change**; rows: the worker seeded the built-in reference (`entities` 0 → 26, `entity_aliases` 0 → 82, log `entities.reference_seeded`); as every `up`: heartbeats, `twins_txn_identity`. The audit trail is unchanged (head 704) |
| Logs | API and frontend 0 warnings / errors; worker: the standing note on unconfigured optional providers and the security monitor's copy of the newest security row (by design) |
| HTTP smoke | health ok (paper, live trading off); `/web/sources`, `/admin/web-terms/history`, `/news/sources` 401 without a session; `/integrations` redirects to sign-in; the live build contains the evidence-class line |
| Unchanged | crawling **off**; 0 evidence rows; Moneycontrol DISABLED with 0 approvals and 0 jobs; the News agent's provider setting unchanged (not pointed at the ledger) |

To return to the code before Phase 3, restore nothing (no schema change): run the earlier code; the seeded reference rows are harmless reference data (or restore `twins-local-20261121T143238Z.dump`). Nothing committed or pushed.

## 9. Phase 3.1 corrections (post-deployment audit, 21 November 2026)

The read-only audit found that some statements above were wrong or overstated. They are corrected in place (marked "Phase 3.1 audit correction"); the gaps themselves are closed or recorded in `PHASE3_1_GAP_CLOSURE_2026-11-21.md` and ADR-029:
- an UNVERIFIED item could add CAUTION after all, through volume (`NEWS_TRUNCATED`: more than 500 relevant items, unverified market-wide items included) or a lowered future-date tolerance: fixed in the News agent;
- the evidence ledger was immutable only in application code: migration 0082 makes it immutable in the database;
- annotation was not atomic and its failures on the API path were silent: fixed;
- the per-domain lock held only inside one worker process: now also across processes (database advisory lock);
- the publisher name and the per-item verification class in the Hub were not delivered as written (open); acceptance #2 (RBI / repo rate) was not demonstrated in Phase 3 (demonstrated in Phase 3.1).

