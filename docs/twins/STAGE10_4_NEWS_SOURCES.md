# Stage 10.4 — News & Research Source Management (Apify + RSS/Atom)

Status labels in this document follow the Stage 10 rule: each verification level is reported separately and nothing is claimed above the evidence.

## What exists

| Area | Where | What it does |
|---|---|---|
| Source catalogue | `apps/api/src/news/sourceCatalogue.ts` | Static, reviewed facts per source: access method, licence status (`APPROVED_TERMS` / `UNKNOWN` / `LICENCE_REQUIRED` / `NOT_PERMITTED`), permitted use, restrictions, auth, coverage, rate limit, frequency, allowed hosts, whether approval is required, whether it is paid. **No source is pre-approved.** |
| Feed provider | `integrations/adapters/newsFeed.ts` (`news-feed`) | RSS 2.0 / Atom collector; no credential; test fetches the feed under the same controlled egress as collection. |
| Apify provider | `integrations/adapters/apify.ts` (`apify`) | Token-authenticated client for Apify API v2 (user, actor metadata, run, run status, abort, dataset items with bounded pagination) + connection test. |
| Pipeline | `news/pipeline.ts`, `feedParser.ts`, `feedFetch.ts` | Parse → validate → normalise → dedupe → capture publication time (never invented) → evidence ledger. |
| Orchestration | `news/sourceService.ts` | Licence/actor approvals, frozen actor input, hard caps, budgets, idempotent runs, honest run outcomes, evidence writes through the existing `ingestNewsItems`. |
| Routes | `apps/api/src/newsSourcesApi.ts` | 4 reads, 5 trader writes, 2 admin routes (list pending, decide). |
| Persistence | migration `0051_news_source_management.sql`, `stores/newsSourceStore.ts` | `news_collection_runs`, `news_collection_items`, `news_ingest_errors`, `news_source_approvals` (FORCE RLS, guard triggers). |
| UI | `components/integrations/SourceManager.tsx` (inside the Integration Hub), `components/admin/AdminNewsApprovalsScreen.tsx` (`/admin/news-approvals`) | Catalogue with search/category filter, detail, connect, per-connection approvals/collect/runs/errors/cost, admin decisions. |

Credentials, configuration, connection test, enable/disable, disconnect and the audit history of a connection are **the existing Stage 10.1/10.2 control-plane endpoints**: the Source Manager does not duplicate them.

## Rules enforced in code

* **Licence honesty.** `UNKNOWN` is not approved. A feed connection cannot be **enabled** (control-plane `enableGuard`) nor **collected** (re-checked at collection time) until an active ADMIN has approved its licence; revoking the approval stops collection immediately. Reuters (`LICENCE_REQUIRED`) and Google News (no verified access method) are listed but not connectable. GDELT stays on its existing exporter and is not driven from the hub.
* **Apify.** Only actors an ADMIN approved run, with the **frozen input** that was approved (the owner cannot change it afterwards: DB guard), an output mapping that must name a publication-time field, and hard caps (`maxItems`, `timeout`, `maxTotalChargeUsd`). A run is recorded *before* any external call under an idempotency key; a repeated request returns the same run. The run call is attempted **exactly once** (reads retry a bounded number of times, a paid start never does). Per-user monthly budget and daily run limit are enforced against provider-reported spend plus the hard cap of the run about to start; a platform per-run cap (`TWINS_APIFY_MAX_RUN_USD`, default 5) and a platform monthly ceiling per user (`TWINS_APIFY_MAX_MONTHLY_USD`, default 100) clamp them. No user-supplied code is ever executed; input URLs must be public https.
* **Cost honesty.** `actualCostUsd` is only what Apify reported (`usageTotalUsd`); `costCapUsd` is the cap TWINS sent; `estimatedCostUsd` is always null (nothing is estimated).
* **Evidence honesty.** Publication time and ingestion time are stored separately (`news_evidence.source_timestamp` vs `received_at`). An item with a missing, unparsable, offset-less or future publication time is rejected with a reason and does not become evidence. A fetch that fails, or a feed whose every item is rejected, finishes the run as `FAILED` and never as "no news". Raw source content (headline, excerpt, URL) is stored as OBSERVED evidence; nothing in this stage derives sentiment or classification (none is configured), so no AI-derived field exists to confuse with it. Duplicates are detected within a batch and against the ledger with the ledger's own identity (normalised URL hash).
* **Provenance.** A run is `LIVE` only if items were actually accepted; otherwise `UNAVAILABLE`. Nothing here is `FIXTURE`/`SIMULATED` outside tests.
* **Egress / SSRF.** Feed URLs: https only, no credentials, no non-443 port, no private/literal addresses, per-source host allow-list, public DNS resolution, redirects refused, size and time bounded; feed XML with `DOCTYPE`/`ENTITY` is refused. Apify uses one fixed host. URLs are never echoed into errors.
* **Secrets.** The Apify token is sealed by the existing envelope cipher, sent only as an `Authorization` header, and appears in no response, audit row, event or run row (asserted).
* **Isolation / RBAC.** Trader routes use `integrations:read|configure`; an ADMIN gets 404 on them. Only an active ADMIN can decide an approval (route check **and** database trigger); the admin sees a short opaque requester reference, never the requester's data. Every run, error, item link and approval is RLS-scoped to its owner.
* **News never trades.** Nothing in this stage touches orders, risk or decisions; PAPER only.

## Verification levels (this stage)

| Level | Result |
|---|---|
| Unit / contract (offline fakes) | Passed. New: `tests/unit/integrations/newsSources.test.ts` (15). Whole root unit suite: 4412 / 4412 (283 files). Frontend suite: 408 / 408 (43 files), including `news.relay.test.ts` (5) and `SourceManager.test.tsx` (7). |
| Real PostgreSQL + real RLS + real evidence ledger, offline provider fakes | Passed: `tests/integration/auth/newsSourceManager.test.ts` 15 / 15; regression of `integrationControlPlane` (15) and `providerStatus` (12) 27 / 27, on a disposable database migrated through 0051. |
| Browser (real standalone build, stub backend) | Passed: `e2e/sources.spec.ts` (5 incl. phone viewport + axe) with `integrations.spec.ts` and `providers.spec.ts`: 15 / 15. The full Playwright suite was intentionally not re-run (reserved for Stage 10.10). |
| **Real Apify connectivity / real actor run / real cost** | **NOT verified: no Apify token on this machine.** `GET /users/me` (used by the test) was not on the documentation pages fetched for this stage; it is covered by an offline contract test only. |
| **Real publisher feed ingestion** | **NOT verified:** no feed URL was approved or fetched. |

## Limitations (honest)

* (Resolved in Stage 10.5) The platform-wide Apify budget now exists: see `STAGE10_5_TELEGRAM_FRED.md` (migration 0052).
* There is no scheduler yet: collection is triggered from the Source Manager (`trigger = MANUAL`); `SCHEDULE` is reserved.
* Entity/instrument mapping and event classification happen in the existing Phase-7 consumers of `news_evidence`; this stage supplies them evidence and per-connection keyword filters only.
* `news_evidence` is the existing global ledger (public news); per-user provenance is the run/item link tables.
* Apify actor input schemas are not fetched or interpreted: the approved input is opaque JSON reviewed by an administrator. Actor pricing is not read; only the provider-reported run cost is recorded.
