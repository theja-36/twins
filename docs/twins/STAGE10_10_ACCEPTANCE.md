# Stage 10.10 — Full Product Validation & Release Readiness (2026-11-14)

Branch `feat/master-build`, HEAD `ef028ec` (committed history ends at migration 0049). Stage 10 (migrations 0050-0057 and all Stage 10 code) is **uncommitted** working-tree work and has never been deployed. Nothing was committed, pushed or deployed in this stage. Live trading is disabled (`/health`: `tradingMode: paper`, `liveTradingEnabled: false`).

Not production-ready. See Remaining blockers.

## Evidence levels used

| Label | Meaning |
|---|---|
| REAL STACK | real Next.js standalone build -> real BFF -> real API (`twins_app` least-privilege role, F5 token binding) -> real PostgreSQL (disposable demo DB, `tools/local-demo.sh`, synthetic FIXTURE data) + real marketplace runner (`twins_system` role) + real Docker |
| STUB | Playwright against `e2e/stubBackend.mjs` (UI and relay behaviour only) |
| FAKE PROVIDER | offline doubles of Kite, Dhan, Apify, Telegram, FRED, OpenAI, Anthropic, OpenRouter (labelled as such in the tests) |
| REAL PROVIDER | none in this stage (no credentials on this machine; no paid calls authorised) |

## Results

| Check | Result |
|---|---|
| Full Playwright suite (STUB), first run | 498 tests: 497 passed, 1 failed (D-02, a stale test expectation) |
| Affected specs after fixes (STUB) | roles, marketplace, AI governance, experts, integrations: 30/30 passed (roles alone 10/10). The whole suite was not re-run after the fixes. |
| Real-stack walkthrough (REAL STACK, desktop + 390 px phone) | 52 steps: 51 passed, then the remaining step (position management) passed on rerun with a corrected selector (walkthrough defect, not product). 0 server errors after fixes; screenshots in the session scratchpad (`walk/shots`) |
| Every parameterless GET route of the contract catalogue (REAL STACK, correct role per route) | 50/50 answered 200 after D-01 |
| Root unit / contract | 4462/4462 |
| Frontend unit | 447/447 |
| Integration, brand-new DB through 58 migrations (real PostgreSQL, real Docker) | 1466 passed, 15 skipped, 1 failed: offhostBackup (BLOCKED, `pg_dump` not installed on the host) |
| Opt-in real SIGKILL crash suites (worker, execution, outcome, research) | 12/12 passed (needs the test Redis on port 16379, as the worker child's guard requires) |
| Skipped and not applicable | rehearsal-environment guard (3 tests): only for approved rehearsal databases |
| CI secret scan | 2047 tracked files, no findings (Stage 10 files are untracked, so they are not covered) |
| CI migration verification | 58 recorded, invariants present (CI DB and demo DB) |
| Upgrade path 0056 -> 0057 | passed (`migrationUpgrade0057.test.ts`) |

## Defect register

| ID | Sev | Stage | Defect | Root cause | Fix | Regression test | Status |
|---|---|---|---|---|---|---|---|
| D-01 | HIGH | 10.5-10.9 | With the runtime role created after migrating (the documented demo, a fresh deployment), `/ai/usage`, `/admin/ai/usage`, `/admin/experts` and `/admin/marketplace` answered 500; AI budgets, the Telegram webhook doors and admin aggregates were unusable (`permission denied for function`) | Stage 10 doors were granted to `twins_app` only by conditional grants inside migrations; `app-role.sql` never granted them | `app-role.sql` grants the 12 application doors explicitly; runner doors stay system-role only | `definerExecute.test.ts` (new case; failed before the fix); REAL STACK re-check 200 | RESOLVED |
| D-02 | LOW (test) | 10.4-10.8 | `e2e/roles.spec.ts` admin-navigation expectation missed the four admin screens added in Stage 10 | test not updated with the nav registry | expectation updated to the designed list (matches `registry.test.ts`) | roles.spec 10/10 | RESOLVED |
| D-03 | MEDIUM | 10.8 | The marketplace runner exited with code 1 and **no message** when `REDIS_URL` was missing | the shared config loader requires `REDIS_URL`; the start-up error was swallowed | the start-up error is logged; the requirement is documented in the script header | manual: missing `REDIS_URL` now prints "runner failed to start: REDIS_URL is required."; the runner started and ran jobs as `twins_system` | RESOLVED |
| D-04 | MEDIUM | 10.6/10.7 | After any expert diagnosis, the trader's AI run history (`/api/session/ai/runs`) failed with 502 | relay schema capped `evidenceRefs` at 5; expert runs carry one reference per tool call (API bound 40) | relay bound aligned to the API (40) | `ai.relay.test.ts` (6 refs relayed, 41 refused); REAL STACK 0 server errors | RESOLVED |
| D-05 | MEDIUM | 10.8 | After an install/uninstall finished in the runner, "My modules" stayed stale until reload | the list was refreshed only when the job was queued | the module list is refreshed when the view's last running job finishes | `Marketplace.test.tsx` D-05 case (fails without the fix); REAL STACK uninstall step passes | RESOLVED |
| E-01 | env | 02 backup | off-host backup test cannot run | `pg_dump` not installed on the host (only inside containers) | none (installing packages not authorised) | — | BLOCKED |
| L-01 | limitation | 10.8/10.9 | Rootless container isolation not verified | Docker Desktop engine is not rootless | `TWINS_MARKETPLACE_REQUIRE_ROOTLESS=1` refuses such hosts | — | OPEN |

## Provider matrix (no real external call was made in this stage)

| Provider | Adapter | Credentials here | Auth | Connection | Real data | Freshness / provenance | Browser workflow | External verification | State |
|---|---|---|---|---|---|---|---|---|---|
| Kite | yes (hub adapter 10.3; exporter) | none | NOT VERIFIED | NOT VERIFIED | historical: two bounded ticker runs on the VPS 2026-11-05 (exporter path, not the hub adapter) | FAKE PROVIDER tests (FRESH/STALE/CONFLICT, provenance required) | STUB only | 2026-11-05 (exporter) | CREDENTIAL_BLOCKED |
| Dhan | yes (10.3) | none | NOT VERIFIED | NOT VERIFIED | none | FAKE PROVIDER tests | STUB only | never | CREDENTIAL_BLOCKED |
| Upstox | no (expert lists it as NOT_IMPLEMENTED) | — | — | — | — | — | refusal shown | never | NOT IMPLEMENTED |
| Apify | yes (10.4) | none | NOT VERIFIED | NOT VERIFIED | none | budget and uncertain-start tests (FAKE) | STUB only | never | CREDENTIAL_BLOCKED |
| News/RSS | yes (10.4) | n/a | n/a | NOT VERIFIED (no feed approved or fetched) | none | parser and egress tests | STUB only | never | NOT CONFIGURED |
| GDELT | exporter (pre-10) | n/a | n/a | historical | one real article-list response 2026-11-05; timelines answered 429 | parser tests | n/a | 2026-11-05 | PARTIALLY VERIFIED (historical) |
| Telegram | yes (bot intake + 10.5 webhook) | none | NOT VERIFIED | NOT VERIFIED | none in this stage | replay/secret tests (FAKE) | STUB only | not in this stage | CREDENTIAL_BLOCKED |
| FRED | yes (10.5) | none | NOT VERIFIED | reachability only (HTTP 400 without a key, 2026-11-06) | none | missing-value tests (FAKE) | STUB only | 2026-11-06 (reachability) | CREDENTIAL_BLOCKED |
| OpenAI / Anthropic / OpenRouter | yes (10.6) | none | NOT VERIFIED | NOT VERIFIED | no model invocation, no catalogue fetch, no billing | FAKE PROVIDER tests; REAL STACK shows the honest refusal "not routed to a model" | REAL STACK (refusal path) | never | CREDENTIAL_BLOCKED |
| External notifications (alert relay) | yes (webhook/Telegram relay) | none | NOT VERIFIED | NOT VERIFIED | none | unit tests | n/a | not in this stage | NOT CONFIGURED |

## Stage acceptance matrix (00-10.9)

"Deployed" refers to this repository's evidence only: staging was not inspected in this stage. Stage 10 is uncommitted and therefore NOT deployed.

| Stage | Implemented | Unit | Integration | Browser | External provider | Security | Deployed |
|---|---|---|---|---|---|---|---|
| 00-01 Foundation, auth, safety core | VERIFIED | VERIFIED | VERIFIED | VERIFIED (REAL STACK sign-in, roles, CSRF in STUB) | NOT APPLICABLE | VERIFIED (auth, CSRF/origin, live guard) | PARTIALLY VERIFIED (committed; staging not checked) |
| 02 Database ownership, RLS, F5 binding, backup | VERIFIED | VERIFIED | VERIFIED (non-bypass roles) | VERIFIED (REAL STACK cross-user) | NOT APPLICABLE | VERIFIED | backup restore BLOCKED (E-01); otherwise PARTIALLY VERIFIED |
| 03 Telegram intake and claims | VERIFIED | VERIFIED | VERIFIED (incl. SIGKILL crash suite) | PARTIALLY VERIFIED (screens only) | BLOCKED (no bot token) | VERIFIED (webhook secret, replay) | PARTIALLY VERIFIED |
| 04 Source intelligence | VERIFIED | VERIFIED | VERIFIED | PARTIALLY VERIFIED | NOT APPLICABLE | VERIFIED | PARTIALLY VERIFIED |
| 05 Research / agent engine | VERIFIED | VERIFIED | VERIFIED (incl. crash suite) | PARTIALLY VERIFIED (screens) | PARTIALLY VERIFIED (historical Kite/GDELT only) | VERIFIED | PARTIALLY VERIFIED |
| 06 Risk engine | VERIFIED | VERIFIED | VERIFIED | VERIFIED (REAL STACK: restricted trader refused with explanation) | NOT APPLICABLE | VERIFIED | PARTIALLY VERIFIED |
| 07 Decisions, approval, paper execution, trade management | VERIFIED | VERIFIED | VERIFIED (incl. crash suite) | VERIFIED (REAL STACK: approve, simulated fill, stop tightened, looser stop refused, exit) | NOT APPLICABLE (paper) | VERIFIED | PARTIALLY VERIFIED |
| 08 Outcomes and learning | VERIFIED | VERIFIED | VERIFIED (incl. crash suite) | VERIFIED (REAL STACK screens, FIXTURE labels) | NOT APPLICABLE | VERIFIED | PARTIALLY VERIFIED |
| 09 Frontend (09.x) | VERIFIED | VERIFIED | NOT APPLICABLE | VERIFIED (STUB full suite + REAL STACK desktop and phone) | NOT APPLICABLE | VERIFIED (relay schemas, CSRF, a11y in STUB) | PARTIALLY VERIFIED |
| 10.0-10.2 Integration control plane, provider status | VERIFIED | VERIFIED | VERIFIED | VERIFIED (REAL STACK + STUB) | BLOCKED (credentials) | VERIFIED | NOT VERIFIED (uncommitted) |
| 10.3 Kite / Dhan adapters | VERIFIED | VERIFIED (FAKE) | NOT APPLICABLE | NOT VERIFIED | BLOCKED | PARTIALLY VERIFIED (provenance fix 10.9) | NOT VERIFIED |
| 10.4 News / Apify | VERIFIED | VERIFIED (FAKE) | VERIFIED (FAKE) | PARTIALLY VERIFIED (STUB; REAL STACK screen) | BLOCKED | VERIFIED (SSRF, budgets) | NOT VERIFIED |
| 10.5 Telegram webhook / FRED | VERIFIED | VERIFIED (FAKE) | VERIFIED (FAKE) | PARTIALLY VERIFIED (STUB) | BLOCKED | VERIFIED | NOT VERIFIED |
| 10.6 AI governance | VERIFIED | VERIFIED (FAKE) | VERIFIED (FAKE) | PARTIALLY VERIFIED (REAL STACK after D-01/D-04; STUB) | BLOCKED (no real model call) | VERIFIED (budgets, routing) | NOT VERIFIED |
| 10.7 Integration experts | VERIFIED | VERIFIED | VERIFIED (FAKE model) | PARTIALLY VERIFIED (REAL STACK preview + refusal; STUB diagnosis) | BLOCKED | VERIFIED (read-only tools, redaction) | NOT VERIFIED |
| 10.8 Marketplace | VERIFIED | VERIFIED | VERIFIED (real Docker) | VERIFIED (REAL STACK: admin approval, install, sandboxed run, uninstall through the real runner) | NOT APPLICABLE (no third-party install authorised) | VERIFIED except rootless (L-01) | NOT VERIFIED |
| 10.9 Reliability / security closure | VERIFIED | VERIFIED | VERIFIED (non-bypass roles, crash recovery, upgrade path) | PARTIALLY VERIFIED | NOT APPLICABLE | VERIFIED | NOT VERIFIED |

## Remaining blockers before any controlled release

1. Commit and review Stage 10 (all of it is uncommitted), then deploy to staging deliberately (migrations 0050-0057, then `app-role.sql` and `system-role.sql`), and re-run this acceptance there.
2. Real provider verification with owner-supplied credentials (Kite, Dhan, Apify, Telegram, FRED, one AI provider), and explicit authorisation for paid calls.
3. Backup and restore verification on a host with `pg_dump` (E-01).
4. Rootless or VM-isolated container engine for the marketplace runner, if module isolation is to be relied on beyond the Docker Desktop VM boundary (L-01).
5. Re-run the full Playwright suite once after all fixes are committed. In this stage, after the fixes, only the affected specs were re-run.
