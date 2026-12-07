# Phase 3.1: closing the gaps of the Phase 3 post-deployment audit (21 November 2026)

Owner instruction: "Fix the gaps" (after the read-only "TWINS — Phase 3 Post-Deployment Verification Audit", same day). Decision record: ADR-029. Migration: `0082_evidence_immutability`.
Standing rules kept: nothing committed or pushed; live trading OFF; crawling OFF; no website or provider contacted; Moneycontrol disabled; no `up` (deployment) without the owner's approval.

## 1. Gap by gap

| # | Audit finding | What changed | Status |
|---|---|---|---|
| R1 | An UNVERIFIED item could add CAUTION through volume (`NEWS_TRUNCATED`, more than 500 relevant items, market-wide unverified items included) or a lowered future-date tolerance, and unverified volume could push official items out of the assessed set | News agent (`packages/agents/src/agents/newsSentiment.ts`): an item below the reliability floor (`minReliability` 0.5; UNVERIFIED = 0.3) never cautions by its dating or by volume (`LOW_RELIABILITY_NEWS_FUTURE_DATED`, `LOW_RELIABILITY_NEWS_TRUNCATED`, both INFO); truncation keeps reliable items first, then the most recent; `NEWS_TRUNCATED` cautions only if a reliable item was dropped. Exporter: never exports an item dated after the export time | **fixed** (unit tests) |
| R2 | `news_evidence` and the entity tables were writable by the runtime roles | Migration 0082: content of `news_evidence` immutable for everyone the triggers bind (owner included); the event link set once, never moved or unlinked, except by the foreign key's ON DELETE SET NULL; `entities`, `entity_aliases`, `entity_relationships` append-only; runtime roles SELECT, INSERT (+ UPDATE of `news_event_id` only); `app-role.sql` keeps it so on every `up`. Watched by `verify-db` (8 new checks) and the worker's security monitor (CRITICAL `security.integrity_failed` if a guard is missing or not ALWAYS) | **fixed, NOT deployed** (needs your approval) |
| R3 | No real external data verified (PIB refuses the crawler; SEBI needs a permission e-mail) | nothing TWINS can do | **owner action** |
| R4 | Exporter not scheduled; News agent not pointed; a `file:` source is read once at start | Launcher `ledger-export [status | run | on | agent | off]` (switch file, reason ≥ 10 characters, OFF by default): `on` runs the exporter every 15 minutes as the API role (`--every-minutes 15`); `agent` also points the News agent at the file through a new re-reading source `reload:` (no file yet = UNAVAILABLE, never "no news") | **built, OFF** — turning `agent` on is owner decision D18 (the agent becomes required) |
| R5 | API feed-path annotation failures swallowed | Recorded as the run error `ANNOTATION_FAILED` (fixed code, shown in the Hub's run errors with its own text) | **fixed** |
| R6 | Annotation not atomic; ambiguous clusters retried on every backfill | `annotateNewsEvidence` is ONE transaction (savepoint when nested): a failure leaves no mention and no event. The backfill retries only rows never annotated (no event, no mention); ambiguous rows only with `--include-ambiguous` | **fixed** |
| R7 | Per-domain lock per process only | PostgreSQL session advisory lock per domain on one dedicated connection, polled (`pg_try_advisory_lock`; a blocking lock would hit the runtime role's 30 s statement timeout), released explicitly and by the server if the connection dies; waiting longer than the job timeout fails `DOMAIN_BUSY` and the job is retried (no back-off, no hold) | **fixed** |
| R8 | A hold lifted by one administrator with an optional note | A written review is required (at least 10 characters) in the API, the proxy (BFF) schema and the Hub dialog (Resume disabled until written). A SECOND administrator to lift a hold is not built | **partly fixed**; second administrator = owner decision |
| R9 | Exporter role check skipped for an injected connection and untested | The check runs for any connection it is given (only `APP_ENV=development` skips it, as every ops script); refuses the worker's system role, a superuser and a connection without a pool to check | **fixed** (integration tests) |
| low | `publishJson` did not flush the folder after the rename | folder fsync after the rename (best effort) | **fixed** |
| low | Launcher text "sources can be set up and previewed" (stale since 2.1) | corrected | **fixed** |
| low | Publisher NAME from the page; verification class per ITEM in the Hub; AFFECTS links from later articles in a cluster; Market Context and Calendar / Macro reading collected evidence; sector / macro entities in the agents' input | not built (feature work beyond the gap closure) | **open**, documented |
| docs | 9 statements wrong or overstated (Phase 3 plan lines 22, 24, 34, 44; source register lines 24, 40; COMPLETION_MATRIX Phase 3 browser column; ADR-028; `ledgerNews.ts` comment) | corrected in place, marked "Phase 3.1 audit correction"; ADR-028 points to ADR-029 | **fixed** |

## 2. Tests added (the audit's "missing tests")

| Missing test (audit numbering) | Now |
|---|---|
| 1 more than 500 unverified items | unit: 600 unverified → NEUTRAL, INFO only; 700 newer unverified + 1 official → the official item is kept and is the only caution; 501 official → `NEWS_TRUNCATED` still cautions |
| 2 future-dated output with a lower tolerance | unit: tolerance 0, a provider that ignores the query window: unverified → INFO, official → CAUTION |
| 3 API feed-path annotation | integration (`newsSourceManager`): a failing annotator → evidence stored, run SUCCEEDED, error `ANNOTATION_FAILED`, no error text leaked |
| 4 partial failure / retry | integration: the event cannot be written → no mention, no event; the backfill then annotates it (2 mentions, no duplicate) |
| 5 ambiguous backfill | integration: ambiguous row kept unclustered with its mentions; plain backfill skips it; `includeAmbiguous` retries it once, idempotently |
| 6 domain locks across processes | unit (lock-server double) + integration (real advisory lock held by another connection → DOMAIN_BUSY; released → runs; nothing left locked). NOT through `processWebCrawlJob` (open) |
| 7 exporter role check | integration: API role publishes; system role, superuser, no pool → 82, previous file untouched; loop mode: two timestamped exports, stops at once on 82 |
| 8 worker start-up seed | **open** (the seed call sits inline in the worker's start-up) |
| 9 entities-reference CLI | integration: seed idempotent, annotate (with and without `--include-ambiguous`), usage errors |
| 10 `securityMonitor.ts` | unit: integrity ok; a missing / disabled evidence guard → failure named, CRITICAL alert raised |
| 11 Playwright | evidence-class line (decided by domain, not name; never folded) and the resume dialog's required review; declared-date entry **open** |
| 12 opportunity worker wiring | unit: the worker passes the Opportunity Engine OHLC and last price only |
| 13 database immutability | integration: privileges per runtime role; content changes, deletes, truncates refused for runtime roles and the owner; event link never moved or unlinked; FK cascade allowed |
| 14 acceptance #2 (RBI / repo rate) | integration: linked to "Reserve Bank of India" and "RBI monetary policy", event typed `interest_rate_decision` (dated outside other tests' window); Phase 3 plan row 2 is now met |

## 3. Verification

Section 5 (all suites, on a fresh database for integration) and section 4 (rehearsal on a restored copy of the live data).

## 4. Rehearsal of 0082 on a fresh backup of the live data

Backup `twins-local-20261121T151410Z.dump` (taken with the launcher's `backup`, read-only toward live), restored into a THROWAWAY container (`twins-pg-w82-rehearsal`, never `twins-pg-local`), migrated with the repository's migrator as the owner, role scripts applied in the launcher's order, then everything run a second time:
- migrate exit 0; second run identical (idempotent);
- delta (besides the explicit owner ACL entries every dump / restore drops and the role scripts write back, as in the 0081 rehearsal): +1 migration row; +1 function (`twins_news_evidence_guard`); +8 triggers, all ENABLE ALWAYS; table-level UPDATE removed for `twins_app` / `twins_system` on the four tables; `UPDATE (news_event_id)` granted on `news_evidence` to both; +12 audit rows (`ddl.create_trigger` 8, `ddl.alter_table` 4);
- `verify-db` on the copy: **57 PASS, 0 FAIL** (47 before + the new evidence-guard checks; the owner evidence probe SKIPs: live holds no evidence row yet);
- audit chains verified on the copy: `audit_events` 716 rows, ok; `twins_security_integrity()` 73 / 73 ok; no security alert open (0082 touches no governed object).

## 5. Final numbers (21 November 2026)

| Check | Result |
|---|---|
| Typecheck (`tsc -b`, frontend `tsc --noEmit`) | 0 errors |
| Unit (`vitest run`) | 5 238 passed (10 new in `tests/unit/webintel/phase31.test.ts`; four migration-count assertions moved to 83) |
| Integration, FRESH database (`vitest.integration.config.ts`) | 1 857 passed, 0 failed, 57 skipped (170 files; 10 new in `phase31GapClosure.test.ts`, 1 new in `newsSourceManager.test.ts`); `verify-migrations`: 83 recorded. (A run on a reused test database failed two Phase 3 tests: that file's GDP headline joins an event left by an earlier run inside the 72-hour clustering window, so it holds only on a clean database, as its own header says.) |
| Frontend unit | 742 passed |
| Playwright (full, spare ports, installed Chrome) | 1 148 passed, 0 failed (34 min; +1 evidence-class test, resume test now requires the review) |
| Lint (changed files) | 0 errors (warnings only: existing non-null assertions in tests) |
| Secret scan | 2 047 tracked files, no findings |
| Rehearsal of 0082 on `twins-local-20261121T151410Z.dump` | section 4: verify-db 57 / 57, chains ok, integrity 73 / 73, idempotent |

## 6. Deployment (21 November 2026, 15:53 UTC; owner: "Yes, deploy 0082")

| Step | Result |
|---|---|
| `pending-migrations` | 82 of 83 applied; pending: `0082_evidence_immutability` only; none applied differently from the repository |
| `backup` (rollback point) | `twins-local-20261121T155306Z.dump`, 1 600 797 bytes, SHA-256 checked OK |
| `build-frontend` | built 15:53:32 UTC from the working tree (uncommitted changes included) |
| `up` (15:53:39 → 15:53:48) | exit 0; 83 of 83 migrations; API, frontend, worker on 127.0.0.1 only; health ok, paper, `liveTradingEnabled: false`; scheduler not running (by design); ledger export not running (off) |
| Live delta | identical to the rehearsed structural delta (+1 migration row with the rehearsed hash, +1 function, +8 triggers ALWAYS, runtime UPDATE on the four tables removed, `UPDATE (news_event_id)` granted to `twins_app` / `twins_system`); `audit_events` 704 → 716 (`ddl.create_trigger` 8, `ddl.alter_table` 4); other row changes are the restart's own activity (+1 learning job run, +2 heartbeats) |
| `verify-db` | **57 PASS, 0 FAIL** (the owner evidence-trigger probe SKIPs: no evidence row exists yet) |
| Audit chain (recomputed read-only) | 716 rows, 0 payload or hash mismatches, 0 broken links, 0 gaps; head 716 `3473f4c7…` = `audit_chain_heads` = the worker's external anchor log line |
| Security | `twins_security_integrity()` 73 / 73; no security alert open; worker monitor ticked at 15:53:51 (no `security.integrity_failed`) |
| Worker | reference seeded again (idempotent: inserts only, the new append-only guards allow them); no error-level log line in the API or worker log |
| Unchanged | crawling OFF; `ledger-export` off (the News agent reads no collected evidence; still UNAVAILABLE, advisory under D18); no source approved; Moneycontrol disabled; live trading OFF; nothing committed |

Rollback (owner approval needed): restore `twins-local-20261121T155306Z.dump` through the launcher's restore path, or drop the eight triggers and `twins_news_evidence_guard()` as the owner (recorded by the DDL watch) and re-run the role scripts with the Phase 3 code.
