# R1 — Security remediation summary

Source: `docs/audit-2026-11/` (SEC-01, SEC-02, SEC-04, SEC-05, SEC-07; roadmap R1.1–R1.4). Status: implemented and verified locally on 2026-11-14. **Not committed, not pushed, not deployed.** Paper trading only; `liveTradingEnabled` is false; no trading engine, risk, sizing, approval or execution code was changed; no migration was added or edited.

| Area | Finding | Root cause | Change | Detail |
|---|---|---|---|---|
| Fastify | EOL 4.29.1, 2 HIGH advisories | dependency never upgraded; no audit in root CI | Fastify 5.12.7; error handler narrowed for v5's `unknown`; audit step in CI | [R1_DEPENDENCY_COMPATIBILITY.md](R1_DEPENDENCY_COMPATIBILITY.md) |
| Password hashing | scrypt N = 2^15 | original default | N = 2^17 with a memory budget, a hashing concurrency bound, compare-and-swap upgrade on login; two defects fixed | [R1_AUTHENTICATION_HARDENING.md](R1_AUTHENTICATION_HARDENING.md) |
| Rate limiting | per-process only | in-memory windows per feature | API-wide Redis-backed limiter with per-route policies and explicit failure modes; BFF relays 429 | [R1_DISTRIBUTED_RATE_LIMITING.md](R1_DISTRIBUTED_RATE_LIMITING.md) |
| Hostile input | no shared corpus | tests were per-feature | reusable corpus + four suites; three low-severity defects fixed | [R1_SECURITY_TEST_RESULTS.md](R1_SECURITY_TEST_RESULTS.md) |

## Files changed by R1

Product: `apps/api/package.json`, `package-lock.json`, `apps/api/src/index.ts`, `apps/api/src/rateLimit/{limiter,policies,hook}.ts` (new), `apps/api/src/newsSourcesApi.ts`, `apps/api/src/providerPanelsApi.ts`, `apps/api/src/ai/tasks.ts`, `packages/auth/src/{password,service,sqlStore,memoryStore}.ts`, `frontend/src/bff/handlers.ts`.
CI: `.github/workflows/ci.yml`.
Tests (new): `tests/support/hostileCorpus.ts`, `tests/unit/auth/passwordHardening.test.ts`, `tests/unit/api/rateLimit.test.ts`, `tests/unit/security/{hostileApi,hostileUntrustedInput}.test.ts`, `tests/integration/auth/passwordRehash.test.ts`, `tests/integration/runtime/rateLimitRedis.test.ts`, `tests/integration/runtime/rateLimit/consumeChild.ts`, `tests/integration/database/securityRegression.test.ts`, `frontend/src/bff/rateLimit.relay.test.ts`.
Docs (new): the five `docs/twins/R1_*.md` files.
Not touched: `.vscode/`, `TWINS_MASTER_SPEC.md`, `TWINS_Planning_Pack/`, `docs/audit-2026-11/`, every migration, `infrastructure/`, the trading engines.

## Deployment notes (for whoever releases this; nothing was deployed)

1. API memory: allow about 512 MB, or set `TWINS_AUTH_HASH_CONCURRENCY=1` (staging compose currently limits the API to 384 MB).
2. The API opens one extra Redis connection for the limiter (same `REDIS_URL`).
3. A reverse-proxy per-IP limit is still required; the API deliberately has none.
4. Sign-in is about 130 ms slower per attempt; the first sign-in of each existing user rewrites their hash once.

## Open items outside R1 (not started)

Development-toolchain advisories (Vitest 2.x); BFF throttle still per process; tenancy of the legacy pipeline (R2); metrics (R3); rootless sandbox (R6).
