# R2 closure — D-R2-3: backtest ownership

**Status: PARTLY IMPLEMENTED, PARTLY BLOCKED.**
- **Implemented** (migration **0062**): database-enforced ownership.
- **Blocked:** the template / benchmark / configuration / run / result separation needs a new approved design, so **backtesting is kept unavailable**, as the decision requires.

## 1. Architecture before

| Table | Columns |
|---|---|
| `backtests` (0000) | `id`, `name`, `description`, `strategy_config jsonb`, `start_date`, `end_date`, `status` (queued / running / completed / failed), `created_by uuid NULL → users ON DELETE SET NULL`, timestamps |
| `backtest_results` | `id`, `backtest_id → backtests ON DELETE CASCADE`, `metric_set`, `equity_curve`, `trades_count` |

- **No writer, reader or route exists anywhere in the code:** the only matches for "backtest" are marketplace catalogue entries and comments.
- There was no RLS, and the runtime role held SELECT, INSERT, UPDATE on both tables (finding T-08).

## 2. What the existing schema can and cannot establish

| Category the owner asked for | Representable today? | Evidence |
|---|---|---|
| Shared reference templates | **No.** There is no marker. | No `visibility`, `kind` or template column. |
| Platform-owned benchmark data | **No.** There is no marker. | Same; and `backtest_results` has no benchmark notion. |
| User-owned configurations | **Only fused with the run.** | One row holds both `strategy_config` and `status` / `completed_at`. |
| User-owned execution runs | **Only fused with the configuration.** | Same row. |
| User-owned results and reports | **Yes**, through the parent backtest. | `backtest_results.backtest_id`. |

**Historical rows:**
- A row with `created_by` set belongs to that user.
- A row with `created_by` **NULL is ambiguous.** It could be an orphan (the user was deleted), a seed, or a template, and the data can't tell which. Per the decision, it is assigned to **nobody**.

## 3. What was implemented (migration 0062)

| Object | Purpose |
|---|---|
| `UNIQUE (id, created_by)` on `backtests` | target of the result owner key |
| `backtest_results.user_id`, backfilled **only** from the parent's `created_by` | results inherit the correct owner; a result of an owner-less backtest stays owner-less |
| `FOREIGN KEY (backtest_id, user_id) REFERENCES backtests (id, created_by) ON UPDATE CASCADE` | **a result can name only a backtest of its own owner**. If a user is deleted (`created_by` → NULL), their backtest and its results all become owner-less together, rather than being re-assigned or blocking the delete. |
| ENABLE + **FORCE** RLS on both tables; owner-only policies (`created_by = bound`, `user_id = bound`) | private runs and results are visible only to their creator. Owner-less rows match no policy: invisible and unwritable for every non-bypass role. Changing ownership is refused. |
| `app-role.sql`: both tables in `none_for_runtime` | **backtesting is unavailable**: no runtime role (API, system, auth, platform) holds any privilege |

- **Shared templates read-only to traders:** there are no templates to protect yet. When they exist they must live in a separate table or carry an explicit marker, with a trader SELECT-only grant.
- **Admin operations explicitly authorised:** there is no admin path. Any future one must be a reviewed definer door or an owner CLI, not a grant to the runtime role.

**Locking:** ACCESS EXCLUSIVE for the ALTERs and the unique index, on normally empty tables.

**Files:**
- `packages/database/drizzle/0062_backtest_ownership.sql`
- the journal
- `infrastructure/staging/app-role.sql`

## 4. Tests and actual results

`tests/integration/database/r2OwnershipDecisions.test.ts`:

| Case | Result |
|---|---|
| No runtime role (API, system, platform, auth) holds any privilege on either table; API-role SELECT / INSERT give 42501 | pass |
| Both tables FORCE RLS; the composite owner FK has ON UPDATE CASCADE | pass |
| **Simulated future grant** (a test-only role with SIU, bound as A): A sees only A's backtest; B's and the owner-less one are invisible; no results visible before A adds one | pass |
| A adds a result on A's backtest | accepted |
| A's result on B's backtest | **23503** (owner key) |
| A result claiming B | **42501** |
| A result of the owner-less backtest | **42501** |
| A backtest for B; an owner-less backtest | **42501** each |
| Moving A's backtest to B | **42501** |
| Unbound: zero rows, owner-less ones included | pass |
| Upgrade (scratch database at 0061 with legacy rows) | the result of an owned backtest inherits its owner; the result of an owner-less backtest stays NULL |

## 5. What is needed to make backtesting available (the blocked part)

An approved design with, at minimum:
1. **Separate tables** for strategy *configurations*, *runs* (the status lifecycle) and *results*, each with `user_id`, composite owner keys and FORCE RLS.
2. **Shared templates and platform benchmarks** in their own tables or with an explicit `visibility` column: read-only to traders, written only through an admin door.
3. A decision on the **ambiguous historical rows** (owner-less backtests): archive them as platform data, delete them, or keep them invisible.
4. Then the runtime grants, and routes with the usual owner scoping and pagination.

Until then the tables are owner-safe, but nothing can use them.
