# R4.1 test results

All runs are local, against disposable infrastructure:
- PostgreSQL 16: the `twins-pg-fresh` container, database `twins_ci`, dropped and rebuilt from zero (66 migrations) for each full run;
- Redis 7: `twins-redis-int3`, plus `twins-redis-crash` for the crash tests;
- the production frontend build (Next standalone) with the stub backend.

**No real provider was contacted.** Every provider in these tests is a deterministic fake shaped to the official documentation, and every credential, token and code is synthetic. No test here is real provider evidence.

## 1. Final results

| Suite | Result | R4 | Kind |
|---|---|---|---|
| Typecheck (`tsc -b`), frontend `tsc` | clean | clean | — |
| Lint, root | 0 errors (1 300 pre-existing warnings) | same | — |
| Lint, frontend | clean | clean | — |
| Root unit (vitest) | **4 642 / 4 642** | 4 625 (+17) | offline fakes |
| Frontend unit | **499 / 499** | 477 (+22) | jsdom, fetch doubles, real relay handler |
| Integration (brand-new database, 66 migrations, crash and Docker suites) | **1 673 passed, 0 failed, 3 skipped** (`envGuard.test.ts`, as before); 137 files; 948 s | 1 657 (+16) | **real PostgreSQL, real Redis, real Docker** |
| Playwright (production build) | **548 / 548**; 19.0 min | 533 (+15) | real browser, stub backend |

The four full suites above were run one after another, with nothing else running, after the last code change.

## 2. New R4.1 tests

| File | Tests | What it proves | Kind |
|---|---|---|---|
| `tests/unit/integrations/r41Onboarding.test.ts` | 17 | Hints (last four only where marked and only for 24+ characters); daily cutoffs in IST, including Upstox's own example; the two expiry bases; Kite and Upstox manifests (public key as configuration, redirect address rules, at least one secret); the Kite exchange (one POST, documented checksum, only the access token returned); the Upstox exchange (documented form, fixed path, fixed error codes, oversized answer refused, never retried); nothing logged; Upstox index quotes not requested by default; Dhan's reported expiry | offline fakes |
| `tests/integration/integrations/r41CredentialLifecycle.test.ts` | 16 | Migration 0065 (columns, checks, unchanged policies and trigger, no door role can read the new columns). As a real runtime role bound by real session tokens: the whole Kite lifecycle from the hub; state hashing, single use, 10-minute limit and one-exchange-under-concurrency; expiry at the cutoff with a system event and no external call; recovery by signing in again; Upstox OAuth and the index-key gate; Dhan's provider-reported expiry; rotation, revocation and disconnection clearing metadata; no secret in any row, audit row or returned view; tenant isolation at service and database level; fail closed without a key ring; rate limiting; timeout | **real PostgreSQL**; providers offline fakes |
| `frontend/src/components/integrations/ConnectionSetup.test.tsx` | 17 | Setup steps; credential facts; sign-in start, paste route and refusals; both loads of the redirect callback; VALIDATING; only filled fields sent; unconfirmed instruments not offered | jsdom |
| `frontend/src/bff/r41.relay.test.ts` | 5 | Sign-in through the real relay: strict bodies, CSRF, planted credential fields stripped, a sign-in address outside the provider's own page refused (502); a hint can never exceed four characters; honest defaults for an older server | real relay handler |
| `frontend/e2e/r41Onboarding.spec.ts` | 15 | The whole onboarding in a browser; paste route, refusal, single use, disconnect and reconnect; BFF refusals before the backend; 6 widths × 2 themes × 4 stages with no page overflow and no axe violations | **real browser** |

## 3. Requested test areas

| Area | Where |
|---|---|
| Credential form validation | hub screen tests; `ConnectionSetup.test.tsx`; relay tests; e2e BFF test |
| Submission and encryption | `integrationControlPlane.test.ts`; `r41CredentialLifecycle.test.ts` |
| No plaintext storage | both, by dumping every integration table |
| No secret in logs or responses | `r41Onboarding.test.ts` (nothing logged); relay tests; e2e (every response body) |
| Tenant isolation | `r41CredentialLifecycle.test.ts`; `integrationControlPlane.test.ts`; the R2 tenancy sweep in the full run |
| Invalid credentials | hub e2e (wrong key); adapter tests |
| Expired credentials | `r41CredentialLifecycle.test.ts` (cutoff, provider-reported); lifecycle unit tests |
| Reconnect, rotation, disconnect, revocation | `r41CredentialLifecycle.test.ts`; `integrationControlPlane.test.ts`; e2e |
| Provider timeout | hung exchange cut off (real PostgreSQL); hung test (pre-existing) |
| Oversized response | Upstox token answer (unit); bounded reader (R4) |
| Rate limiting | sign-in and test windows (real PostgreSQL) |
| Failed authentication | refused exchange, refused key (unit, real PostgreSQL, e2e) |
| Status transitions | every event carries a reason and evidence; the event sequence is asserted |
| Data receipt and provenance | Kite test with a fresh exchange time → RECEIVING_DATA, LIVE, last-data time; Upstox and Dhan stay unmeasured |
| Accessibility and responsive layout | `r41Onboarding.spec.ts` (12 combinations) |
| R1–R4 regression | the four full suites |

## 4. What happened on the way (not hidden)

1. **Fourteen existing test files needed a setup or pin change; no assertion was weakened.**
   - Kite's API key moved from the credential to the configuration (two test setups).
   - R4's Upstox quote tests now state that they run "as once the keys are confirmed" (`indexKeysConfirmed: true`); the default refusal has its own tests.
   - Seven pins moved from 65 to 66 migrations, the route count from 74 to 76, the write allow-list by two.
   - The 0064 upgrade test now compares every pre-existing column (0065 adds columns) and also checks the new defaults.
2. **A pre-existing, uptime-dependent test failed in the first full integration run** (1 672 passed, 1 failed). `userBinding.test.ts` counted identity rows "older than one day", which also counts the current transaction's legitimate row once the test PostgreSQL container has been up for more than 24 hours (it had been up 30). No R4.1 code is involved: the test reads only the identity table of migration 0049. The assertion now uses the purge's own rule (a boot time that is not this server's) and still requires the planted stale row to be gone. The second full run is the clean one reported above.
3. **One root unit test timed out once** (a password-hashing test, 5-second limit) when I ran the unit suite at the same time as the integration suite. Run alone it passes: 4 642 / 4 642.
4. **The security review changed the migration after the first run.** A door role's table-wide grant would have extended to the new columns; 0065 was amended and the full suite re-run.
5. **A browser test found that the one-time code stayed in the first document's embedded data** after it was removed from the address. The callback now ends with a clean page load; the test asserts the final page does not contain the code.
6. **The first e2e attempt failed for a test-data reason** (stub users without the fields the session schema requires). No product code was involved.

## 5. Measurements

| What | Result |
|---|---|
| Migration 0063 → 0065 (0064 + 0065), populated scratch database | 47–59 ms over five runs (migrator run including connect) |
| Full integration suite | 948 s (R4: 411 s on the same machine; the run is slower, the count of tests rose by 16; the cause was not investigated) |
| Full Playwright suite | 19.0 min (R4: 12.0 min; +15 tests; same remark) |

## 6. What these tests do and do not establish

| Level | Established |
|---|---|
| Implemented | provider sign-in (Kite, Upstox), expiry, metadata, evidence on transitions, the Upstox gate, the hub panel |
| Unit tested | yes |
| Integration tested, real PostgreSQL | yes |
| Browser verified | yes, for Kite's flow against the stub; Upstox's flow shares the same screen and routes and was not driven in the browser |
| Real provider authenticated | **none** |
| Real provider data received | **none** |
| Real data persisted | **none** (rows written in tests hold synthetic values) |
| Real data consumed by the intelligence engines | **none** |
