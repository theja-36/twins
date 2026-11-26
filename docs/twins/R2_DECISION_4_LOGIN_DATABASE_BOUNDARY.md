# R2 closure — D-R2-4: the login database boundary

**Status: IMPLEMENTED** (migration **0060**, plus a dedicated authentication role).

**Owner decision:** remove direct access to all users' password hashes from the ordinary runtime role, and implement a dedicated authentication database function.

## 1. Architecture before

`packages/auth/src/sqlStore.ts` ran as the API's runtime role (`twins_app`) and touched the hash directly:
- `findUserByEmail` / `findUserById` both ran `select … password_hash … from users`;
- `setPasswordHash` was an UPDATE;
- the R1 rehash was `update … where password_hash = $expected`, whose WHERE itself needs SELECT on the column.

`app-role.sql` gave the runtime role table-level SELECT on `users`, UPDATE (`password_hash`, `display_name`, `updated_at`), and full access to `user_sessions` and `auth_login_failures`. **Any code running as the API role could read every user's hash** (finding T-05).

A database function alone cannot "restrict EXECUTE to the authentication path" while the API has one role: any code running as that role could call it. The boundary therefore needs both a function **and** a dedicated role.

## 2. Architecture after

### The doors

Migration 0060 creates three SECURITY DEFINER doors, each owned by the new door role `twins_auth_door`.
- The door role is NOLOGIN, NOSUPERUSER, NOBYPASSRLS, NOINHERIT and has no members.
- Its only privileges are SELECT (`id`, `email`, `password_hash`, `is_active`) and UPDATE (`password_hash`, `updated_at`) on `users`.
- Each door has `search_path = pg_catalog, pg_temp`, uses schema-qualified names, and is **not executable by PUBLIC**.

| Door | Input | Returns | Rules |
|---|---|---|---|
| `twins_auth_credential(email)` | one e-mail | **at most one row**: `user_id`, `password_hash`, `is_active` | exact match on the normalised form only. Non-normalised, empty, over-long, wildcard-shaped or `@`-less input returns nothing; no pattern, no list, no other column. |
| `twins_auth_set_password(user_id, hash)` | the user's own id and the new hash | boolean | **only the user bound to the transaction** (the request's own session) may change their own hash; any other id, or an unbound call, gives 42501. Only the `scrypt$N$r$p$salt$key` envelope is accepted (23514). |
| `twins_auth_rehash(user_id, expected, next)` | id, the verified hash, the new hash | boolean | compare-and-swap: changes the hash only while it still equals `expected`. It is useless without already knowing the hash; a concurrent password change wins. |

### The dedicated authentication role

`twins_auth` (`infrastructure/staging/auth-role.sql`; the API's `TWINS_AUTH_DATABASE_URL` pool) is used **only** by the AuthService store.

| Holds | Never holds |
|---|---|
| EXECUTE on the 3 credential doors, `twins_create_user`, `twins_set_user_role`, `twins_set_user_active`, `twins_clear_login_failures`, `twins_bind_session` | the hash column directly (SELECT or UPDATE: 42501) |
| SELECT on every `users` column **except** `password_hash`; no write to `users` | the legacy operator book, any row-level-secured table, `twins_bind_system_user` |
| `user_sessions` SELECT, INSERT, UPDATE (`expires_at`, `last_seen_at`, `revoked_at`); `auth_login_failures` SELECT, INSERT; `audit_events` SELECT, INSERT | — |

### The runtime role, the other roles and the start-up check

- **The runtime role `twins_app`** now holds SELECT on the non-secret `users` columns only (`column_only` in `app-role.sql`), no write to `users`, and no access to `user_sessions`, `auth_login_failures` or any auth door. Earlier grants are revoked explicitly by the script.
- **The system, platform and bot roles** hold none of it either.
- **Start-up:** outside development the API refuses to start (exit 82) if the auth pool is missing, if the runtime role can read or write `users.password_hash`, or if any role other than auth can execute a credential door (`roleBoundaries.ts`).

### Store and service

**`packages/auth/src/sqlStore.ts`:**
- `findUserByEmail` reads through `twins_auth_credential`, joined with the non-secret profile columns.
- `findUserById` returns **no hash**.
- `setPasswordHash` calls `twins_auth_set_password` inside `withUser`, which binds the request's own session.
- `replacePasswordHash` calls `twins_auth_rehash`.

**`packages/auth/src/service.ts`:**
- New types: `UserRecord` (no hash) and `CredentialRecord` (hash, returned only by the e-mail lookup).
- `changePassword` fetches the hash through the credential lookup for the session's own e-mail, and checks that it is the same user id.

**Semantics preserved:**
- scrypt N=2^17 and rehash-on-login;
- `timingSafeEqual` comparison (`password.ts`);
- the dummy-hash timing equalisation for unknown e-mails;
- identical failures for wrong password, unknown e-mail and inactive user;
- the lockout, the audit events, session revocation on password change, and the concurrency limiter.

No hash, password or token appears in a log, an audit row or an error. Door errors carry fixed messages.

## 3. Migration 0060

| Item | Detail |
|---|---|
| Preconditions | 0059 applied; the migrating role is a superuser or has CREATEROLE (as 0057) |
| Locking | catalogue changes only |
| Backfill | none |
| Recovery | one transaction |
| Grants | the role scripts grant EXECUTE (the D-01 lesson: a migration cannot grant a role created later) |
| Correction made before any shared use | the first draft's envelope pattern used `{16,256}`, above PostgreSQL's regex repetition limit of 255. It was corrected in the file **before 0060 was applied anywhere except disposable local databases**, which were then recreated. |

## 4. Tests and actual results

### `tests/integration/auth/r2LoginBoundary.test.ts`: 13 pass

The **real API** (`buildApp`) runs with its three pools under the real runtime, auth and platform roles.

| Requirement | Evidence |
|---|---|
| The doors are correct and only the auth role can execute them | catalogue test: owner, DEFINER, `search_path`, no PUBLIC; EXECUTE true only for auth (runtime, system, platform and bot false); the door role holds no table grant and exactly 6 column privileges on `users` |
| Normal API queries cannot read hashes | runtime, system, platform and bot: `select password_hash`, `select *`, `to_jsonb(u)`, `table users`, a WHERE on the hash and an ORDER BY the hash all give **42501**; so do writes and door calls. No other function those roles can execute mentions `password_hash`. |
| The auth role itself never reads the column | direct SELECT / UPDATE: 42501 |
| Sign-in succeeds | real `/auth/login` then `/auth/me`; responses never contain `scrypt$` or `password_hash` |
| Invalid passwords fail; inactive users stay blocked | wrong password, unknown e-mail and inactive user all give 401 with an **identical body**; the inactive attempt is audited (`inactive: true`) |
| N=2^17 and rehash on login | a legacy N=2^15 hash is upgraded once to current parameters through `twins_auth_rehash`; the password keeps working |
| Concurrent login and rehash stay safe | 6 concurrent logins of a legacy user: all 200, **exactly one** `auth.password_rehashed` |
| The function cannot enumerate | exactly one row of 3 columns for the exact e-mail; **0 rows** for 17 probes (NULL, empty, `%`, `_`, `*`, `%@%`, domain wildcard, upper case, leading or trailing space, `e%`, `…_`, SQL-injection shapes, a 400-character input, no `@`, an unknown address) |
| Other users' credentials are unreachable through routes | the admin user list carries no hash and is 403 for a trader; trader routes carry no hash |
| Password change | the real `/auth/change-password` works under the auth role; other sessions are revoked; the old password fails; the new one works |
| Only the bound user's own change | bound to A, `twins_auth_set_password(B)` gives 42501, unbound gives 42501, a malformed hash gives 23514; A's own valid hash is accepted |

### Updated suites (they had pinned the old grants)

| Suite | Change |
|---|---|
| `tests/integration/auth/passwordRehash.test.ts` | the compare-and-swap now runs only as the auth role through the door; both roles are refused direct column access; the runtime role can't call the door |
| `tests/integration/auth/runtimeRole.test.ts` | the user-admin doors and the failure log are the auth role's; the runtime role can't touch them |
| `tests/integration/database/userBinding.test.ts` | the bound-actor door check runs as the auth role |
| `tests/integration/database/definerExecute.test.ts` | the runtime role must not, and the auth role must, hold the four user doors |
| `tests/unit/api/authApi.test.ts` | text pins on the scripts updated to the new layout |
| `tests/unit/auth/passwordHardening.test.ts` | reads the stored value from the memory store's map, because profiles carry no hash |

## 5. Limitations

- **Anyone holding the auth role** can still look up a hash for a known e-mail; the door limits this to one exact address per call, with no listing. Login throttling (R1) and the failure lockout apply at the API. The auth pool is used only by the AuthService.
- **Deployment:** the auth role and `TWINS_AUTH_DATABASE_URL` are new and required outside development (README "R2 closure"). Development and tests without the variable fall back to the main pool.
- **`twins_create_user`** still takes a hash and writes it. It is the auth role's door only, unchanged from 0040.
