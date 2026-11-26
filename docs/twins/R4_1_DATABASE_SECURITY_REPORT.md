# R4.1 database security report

**Result:** one forward-only migration (0065) that adds five columns to one existing table and **narrows one existing grant**. No role, policy, trigger, function or table was created or changed, and no role gained anything. The two role scripts are byte-identical to their pre-R4.1 state.

**Finding fixed during this review.** Migration 0057 gave the NOLOGIN door role `twins_telegram_door` a table-wide SELECT on `integration_instances`. A table-wide grant extends silently to new columns, so 0065 as first written would have let that door read the new credential hint of Telegram connections. 0065 now replaces the grant with a column grant naming exactly the eighteen columns that existed before, so the door reads what it could read before and none of the new metadata.

## 1. Role architecture (inspected first, preserved)

| Role | Purpose | R4.1 change |
|---|---|---|
| `twins_app` | API runtime: per-user work inside a session-bound transaction | none |
| `twins_auth` | login and session work | none |
| `twins_platform` | shared, non-user data | none |
| `twins_system` | worker, scheduler, runners | none |
| `twins_telegram_door` (NOLOGIN) | Telegram webhook lookup | **narrowed**: table-wide SELECT on `integration_instances` → the same eighteen columns by name |
| `twins_ops_door` and the other NOLOGIN doors | narrow SECURITY DEFINER entry points | none |

`infrastructure/staging/app-role.sql` and `system-role.sql`: SHA-1 before and after R4.1 are equal (`53aef58b…`, `24316a38…`).

## 2. Migration 0065_integration_credential_metadata

| Column on `integration_instances` | Type | Holds |
|---|---|---|
| `credential_fields` | jsonb, NOT NULL, default `{}` | which secret fields the active credential has; per field the empty string or its last four characters |
| `credential_expires_at` | timestamptz, nullable | when the active credential stops working, if known |
| `credential_expiry_basis` | text, nullable | `PROVIDER_REPORTED` or `DOCUMENTED_DAILY_CUTOFF` |
| `last_verified_at` | timestamptz, nullable | last test in which the provider accepted the credential |
| `last_data_at` | timestamptz, nullable | last time data receipt was proven |

Three CHECK constraints:
- `credential_fields` is an object of at most 1 024 bytes;
- the basis is one of the two values;
- the expiry time and its basis are both set or both empty.

**Why a migration was genuinely required.** The hub must show what is stored, its expiry and its last proof without reading a credential, and a known expiry must be able to switch a connection off. Those facts need a durable, owner-scoped home. The credential table is immutable except for its status (by design), so the facts live on the connection row, which is already mutable.

**What it does not do.**
- It does not alter the 0050 guard function, any policy or any trigger.
- It gives no role a new privilege. Its one privilege change is the narrowing above.
- It rewrites no table: every new column is nullable or has a constant default.
- It invents nothing for existing rows: an existing credential gets no field list, no expiry and no proof time.

**Lock and downtime.** One brief ACCESS EXCLUSIVE lock for the catalogue change; the CHECK constraints scan the existing rows once (a few rows per user). Safe online.

**Measured.** 0063 → 0065 (0064 and 0065 together) on a populated scratch database: 48, 49 and 59 ms over three runs, migrator run including connect.

## 3. Ownership, row-level security and privileges

| Object | Protection | Changed by R4.1 |
|---|---|---|
| `integration_instances` | ENABLE + FORCE row-level security; policies `integration_instances_owner_only`, `integration_instances_telegram_door`, `integration_instances_usage_reader`; guard trigger (never deleted; owner, provider and scope fixed) | columns only |
| `integration_credentials` | FORCE row-level security; immutable except status; never deleted | no |
| `integration_events`, `integration_test_runs` | FORCE row-level security; append-only | no (more event kinds are written) |

The new columns inherit the table's protection:
- only the owner's session-bound transaction can read or write them;
- the two read-only door policies expose rows to their NOLOGIN doors exactly as before, and neither door can read a new column: `twins_usage_reader` holds a nine-column grant (0063) and `twins_telegram_door` now holds an eighteen-column grant (0065);
- the runtime and system roles reach the new columns through their existing table privileges, only inside a transaction bound to the owning user (row-level security), exactly as they reach `config`.

Verified on real PostgreSQL with roles built from the role scripts:
- runtime role: no DELETE, no TRUNCATE on the table;
- auth and platform roles: no privilege at all;
- the policy and trigger lists are exactly the pre-R4.1 lists;
- no door role (`twins_telegram_door`, `twins_usage_reader`, `twins_ops_door`, `twins_marketplace_door`, `twins_budget_door`) has a table-wide SELECT or can select any of the five new columns; the Telegram door still reads the columns its webhook lookup uses;
- the checks hold for every role, including the owner path;
- a session bound to another user reads no row of the owner's connection or credentials and updates none.

## 4. Who can read a credential

| Path | Result |
|---|---|
| Owner, through the API | never: write-only; metadata only |
| Another user | 404; no row at database level |
| Administrator | 404 on every integration route: an administrator holds no integration permission |
| Any ordinary API endpoint | no response schema carries a credential |
| Logs | nothing about credentials is logged |
| Database reader without the key ring | ciphertext only |

There is no "administrator access to a user's credential" path, and R4.1 did not add one.

## 5. Audit

| Operation | Global audit row (hash-chained) | Owner's event history |
|---|---|---|
| Store, rotate, revoke, disconnect, reconnect, enable, disable, test | yes, written before the change (pre-existing) | yes, with reason and evidence |
| Sign-in start, sign-in complete | **yes (R4.1)**: `INTEGRATION_LOGIN_START`, `INTEGRATION_LOGIN_COMPLETE`; metadata = provider id only | LOGIN_STARTED, LOGIN_ATTEMPTED, LOGIN_COMPLETED / LOGIN_FAILED |
| Expiry | no (a system observation) | AUTH_EXPIRED, actor `system:expiry` |

No audit row or event holds a credential, a one-time code or a sign-in state (only the state's hash).

## 6. Deployment requirement

Apply migration 0065 before deploying the R4.1 API. The role scripts do not need to be re-run for 0065 (no new object), though re-running them is harmless. The narrowed grant is on a role created by migration 0057, so the migration itself carries it. Nothing was applied to staging or production.
