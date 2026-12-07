# R1 — Security test results (2026-11-14, local)

Every number below was produced by an executed run after the final R1 change. External providers are fakes in every suite; PostgreSQL, Redis and Docker are real where stated.

## Consolidated final regression

| Suite | Environment | Result |
|---|---|---|
| Typecheck (workspaces, API, frontend) | — | clean |
| Root unit / contract (mock-based) | in-process | **4,530 / 4,530** (292 files) |
| Frontend unit (mock-based) | jsdom | **449 / 449** (52 files) |
| Integration, brand-new database (58 migrations) with `TWINS_CRASH_TEST=1` and container-mode backup | real PostgreSQL 16, real Redis 7, real Docker | **1,496 passed, 0 failed, 3 skipped** (rehearsal-only guard), 375 s |
| Full Playwright | production build, stub backend | **498 / 498** (11.1 min) |
| Real-stack walkthrough | production frontend → BFF → Fastify 5 API as `twins_app` → PostgreSQL; runner as `twins_system` → Docker; Redis limiter live | 51 / 52 steps; the remaining step is the walkthrough script's own selector problem recorded in Stage 10.10, and its behaviour (tighten stop, looser stop refused, exit) passed in the dedicated script; **0 server errors** |
| `npm audit --omit=dev` | — | 0 vulnerabilities (was 2 HIGH) |

## New R1 suites

| File | What it proves | Environment | Result |
|---|---|---|---|
| `tests/unit/auth/passwordHardening.test.ts` | approved work factor, legacy verification, 14 invalid hashes never throw, upgrade on login, concurrent logins → one upgrade, concurrent password change never overwritten, bounded hashing, busy ≠ failed login | in-memory | 24 |
| `tests/integration/auth/passwordRehash.test.ts` | compare-and-swap rehash, one upgrade under 8 concurrent logins, audit event, statement runs under the least-privilege runtime role | real PostgreSQL, non-bypass role | 4 |
| `tests/unit/api/rateLimit.test.ts` | limiter contract, timeout, malformed reply, breaker, recovery, policy table, hook: per-user limits, spoofing, cross-user isolation, anonymous routes, fixed bodies | fake store | 15 |
| `tests/integration/runtime/rateLimitRedis.test.ts` | atomic counter under 300 concurrent requests; **three OS processes share one limit**; window expiry; stalled Redis (`CLIENT PAUSE`) bounded; unreachable Redis never unlimited; two API instances share a user quota | real Redis, real processes | 6 |
| `frontend/src/bff/rateLimit.relay.test.ts` | upstream 429 → neutral body; not counted as a wrong password | real BFF handlers | 2 |
| `tests/unit/security/hostileApi.test.ts` | real bootstrap on Fastify 5 (malformed JSON, pollution, 413, Content-Type tricks incl. CVE-2026-25223, pre-parse webhook auth, request ids, hostile paths) and a corpus sweep of every session route | real route modules, stub services | 15 |
| `tests/unit/security/hostileUntrustedInput.test.ts` | 38 SSRF URLs, DNS-rebinding style resolution, no redirects, malicious provider replies, XXE feeds, prompt injection in every task prompt, hostile model output, tool escalation, secret redaction, marketplace metadata | offline fakes | 11 |
| `tests/integration/database/securityRegression.test.ts` | every SECURITY DEFINER function pins `search_path` and has no PUBLIC execute; runtime role confinement (20 refused statements); search-path shadowing attack; hostile strings to doors; hostile ids and injection strings through the real services | real PostgreSQL, runtime role from `app-role.sql` | 7 |

Reusable corpus: `tests/support/hostileCorpus.ts` (SQL injection, XSS, traversal, SSRF URLs, Unicode edge cases, bad identifiers, pollution JSON, malformed JSON, type confusion, identity fields, hostile headers, prompt injection, secret shapes).

## Defects found by R1 testing (all reproduced by a failing test first)

| ID | Severity | Defect | Fix |
|---|---|---|---|
| R1-B-1 | MEDIUM | a stored hash with oversized scrypt parameters made verification throw (500 on login) | parameters bounded by the memory budget; refusal is a non-match |
| R1-B-2 | MEDIUM | rehash-on-login could overwrite a concurrent password change with the old password | compare-and-swap rehash |
| R1-D-1 | LOW | `GET /admin/news-approvals` accepted undeclared query parameters (including identity fields) | `query(req, [])` like every other route |
| R1-D-2 | LOW | `GET /telegram-connections/:id/status?live=<invalid>` answered 500 | 422 VALIDATION |
| R1-D-3 | LOW (hardening) | AI output guards accepted an object that only inherited a required field (not reachable through `JSON.parse`) | own-property check |

## Real-stack evidence for the limiter

13 sign-in attempts for one unknown account through the real API: `401 ×5` (wrong password), `403 ×5` (database lockout), then `429` with `Retry-After: 59` and the fixed body (shared Redis limit); another account signed in normally (200). Redis keys present for 8 policies; no e-mail or user id in any key; the API logged `api.rate_limited` with the policy id and `source: redis` only.

## Performance (measured; Apple M4, Node 26, loopback services, one run each)

See R1_AUTHENTICATION_HARDENING.md and R1_DISTRIBUTED_RATE_LIMITING.md for the tables. Summary: sign-in 45 ms → 171 ms; Redis limiter +0.2 ms per request; a 20-login burst with two hashing slots completes in 2.2 s with +128 MiB peak RSS.

NOT VERIFIED: CPU/memory of a deployed API or worker container, latency under production-like network conditions, behaviour with several API replicas behind a real proxy (the multi-process property is verified at the limiter level with three processes).

## Limitations

Stub-backend browser tests do not exercise the API; the real-stack walkthrough is the browser evidence for Fastify 5. No external provider was called. Staging was not contacted. Rootless container isolation remains unverified (unchanged by R1).
