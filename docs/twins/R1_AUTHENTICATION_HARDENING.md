# R1-B — Password hashing hardening

Finding (audit SEC-02, P1): scrypt ran at N = 2^15, below the OWASP Password Storage Cheat Sheet minimum for scrypt (N = 2^17, r = 8, p = 1).

## What changed (`packages/auth/src/password.ts`, `service.ts`, `sqlStore.ts`, `memoryStore.ts`; `apps/api/src/index.ts`)

| Topic | Before | After |
|---|---|---|
| Work factor | N = 2^15, r = 8, p = 1 | **N = 2^17, r = 8, p = 1** (128 MiB, ~0.17–0.38 s per hash on the test machine) |
| Salt | 16 random bytes (`crypto.randomBytes`) per password | unchanged |
| Hash format | `scrypt$N$r$p$salt$key` | unchanged, so every existing hash still verifies with its own parameters |
| Comparison | `timingSafeEqual` | unchanged; a malformed stored hash still costs one full derivation (no fast path) |
| Upgrade of old hashes | on successful login, unconditional overwrite | on successful login, **compare-and-swap** on the hash that was verified (`replacePasswordHash`), best effort, audited as `auth.password_rehashed` |
| Memory per derivation | `maxmem` 128 MiB (N = 2^17 would have thrown) | budget constant `MAX_DERIVE_BYTES`; a stored hash may never request more than one current derivation |
| Concurrency | unbounded (one 128 MiB allocation per libuv thread) | **bounded**: 2 concurrent derivations by default, queue of 64, 10 s wait; `TWINS_AUTH_HASH_CONCURRENCY` (1–16, strict) |
| Saturation | n/a | `HashingBusyError` → HTTP 503 "sign-in is busy" — not "wrong password", not counted as a failed attempt |

## Defects found while doing this (each reproduced by a test before the fix)

| ID | Defect | Fix | Test |
|---|---|---|---|
| R1-B-1 | A stored hash with parameters beyond the memory limit made `verifyPassword` **throw** (HTTP 500 on login) instead of returning false | parameters are parsed as plain integers and checked against the memory budget; any runtime refusal is a non-match | `passwordHardening.test.ts` (14 invalid-hash cases) |
| R1-B-2 | Rehash-on-login could **overwrite a password changed at the same moment** with the old password (login verified the old password, the user changed it, the rehash then wrote the old one back) | compare-and-swap rehash: one atomic `UPDATE … WHERE password_hash = <verified hash>` | unit race test; real PostgreSQL CAS test |

## Semantics that did not change

Login, lockout (5 failures / 15 min, database-backed), session creation and expiry, logout, change-password (verifies the current password, signs out every other session), admin user creation and the password policy are unchanged. No password is reset, no account is locked or invalidated by the upgrade. There is **no password-reset flow in the product** (only change-password and administrator-created accounts), so nothing was changed there.

## Operational notes

* Memory: each hashing slot can hold 128 MiB. The staging compose file limits the API container to 384 MB; with the default of 2 slots the API needs about **512 MB**, or set `TWINS_AUTH_HASH_CONCURRENCY=1`. The compose file was not edited (infrastructure change needs authorisation).
* Until a user's next login, their hash stays at the old cost; verification of old hashes is faster than of new ones (a transient, low-value timing difference).
* Unknown-user logins cost one current-strength derivation (dummy hash), as before.

## Measurements (Apple M4, Node 26, single process; see R1_SECURITY_TEST_RESULTS.md)

| Measure | N = 2^15 | N = 2^17 |
|---|---|---|
| one raw scrypt derivation (median of 9) | 93 ms | 379 ms |
| `AuthService.login`, success (median of 9, warm process) | 45 ms | 171 ms |
| `AuthService.login`, wrong password | 42 ms | 171 ms |
| one-time upgrade login (verify old + hash new) | — | 228 ms |
| 20 concurrent logins, 2 slots | — | 2.2 s total, peak RSS +128 MiB |
| 20 concurrent logins, 16 slots (old behaviour) | — | 1.6 s total, peak RSS +256 MiB |
| 8 concurrent raw derivations, no limiter | — | RSS +378 MiB |
