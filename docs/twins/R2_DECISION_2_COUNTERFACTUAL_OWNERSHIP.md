# R2 closure — D-R2-2: `counterfactual_reviews` ownership

**Status: IMPLEMENTED** (migration **0061**).

**Owner decision:** counterfactual reviews linked to private decisions are user-owned records.

## 1. Architecture before

`counterfactual_reviews` was created in 0033 with these columns: `id`, `candidate_id` → `opportunity_candidates`, `decision_id` → `user_decisions(id)`, `question`, `result`, `created_at`.
- At least one subject is required.
- It is append-only: `counterfactual_reviews_no_update_delete` and `_no_truncate`.
- It had no owner column and no row-level security, yet the runtime role held SELECT and INSERT.
- It has **no writer and no reader in the code**, so every database holds zero rows unless someone inserted them by hand.

The first writer would have exposed one trader's decision analysis to every other trader (finding T-08).

## 2. Ownership rule

The rule, from the **authoritative parent**:

| Review names | Owner | Visibility |
|---|---|---|
| a decision (with or without its candidate) | `user_decisions.user_id` of that decision | the owner only |
| a candidate only | none (`user_id` NULL): a platform row, because candidates are shared platform intelligence | everyone; written only with no bound user (system or owner) |

## 3. Implementation (migration 0061)

**Columns and constraints:**

| Object | Purpose |
|---|---|
| `user_id uuid` | the owner |
| `CHECK ((decision_id IS NULL) = (user_id IS NULL))` | a decision always carries an owner; a candidate-only review never does |
| `FOREIGN KEY (decision_id, user_id) REFERENCES user_decisions (id, user_id)` | **a review can name only a decision of its own owner**; it can never be pointed at another user's decision |

**Guard and policy:**

| Object | Purpose |
|---|---|
| `twins_counterfactual_review_guard()` + `counterfactual_reviews_guard` (BEFORE INSERT, ENABLE ALWAYS) | when a candidate and a decision are both named, the decision must be **of that candidate**. It runs as the inserting role under RLS, so a decision the caller can't see is refused like a mismatch. |
| ENABLE + **FORCE** RLS; policy `counterfactual_reviews_shared_or_owner` | owner reads and writes own rows; platform rows are readable by all; a NULL row is writable only with no bound user |
| Append-only triggers (unchanged) | no update or delete by anyone, the owner included, so the parent decision or owner can never be changed |

**Backfill:**
- Only rows with a decision are backfilled, taking `user_id` from that decision's owner.
- The append-only trigger is disabled for that one UPDATE and restored to its **exact** previous mode in the same transaction (verified: `O` before and after).
- If any review names a decision whose owner can't be read, the migration **refuses** with a message, and nothing is applied or guessed. That can happen with a dangling reference, or with a migrating role subject to RLS.

**Locking:** ACCESS EXCLUSIVE on a normally empty table, for milliseconds.

**Recovery:** one transaction.

**Role permissions:**

| Role | Privilege |
|---|---|
| runtime (`twins_app`) and system | SELECT, INSERT (unchanged, under RLS); no UPDATE or DELETE |
| platform, auth | none |

**Files:**
- `packages/database/drizzle/0061_counterfactual_review_ownership.sql`
- the journal
- tests: `r2TenancySweep.test.ts` (the policy is reviewed; it's a shared-NULL table; the id-only `counterfactual_reviews_decision_fk` is justified by the composite key beside it)

## 4. Tests and actual results

`tests/integration/database/r2OwnershipDecisions.test.ts` ran on real PostgreSQL, under the real runtime role bound by session tokens, with traders A and B seeded through the real pipeline.

| Case | Result |
|---|---|
| Catalogue: column, CHECK, composite FK, guard ALWAYS, FORCE RLS, single policy, append-only triggers, runtime SI only, platform / auth none | pass |
| A reviews A's own decision, with and without its candidate | accepted |
| A inserts a row claiming B, with B's candidate | **23514**: the guard runs first and can't see B's decision |
| A inserts a row claiming B, decision only | **42501**: RLS WITH CHECK |
| A as the owner of B's decision | **23503**: the composite key |
| A's decision with another candidate | **23514**: the guard |
| A decision with no owner | **42501** under RLS; **23514** (the CHECK) for the table owner |
| The table owner gives A's decision to B | **23503** |
| A platform row while bound | **42501** |
| Reads: each trader sees own reviews plus platform rows, never the other's; unbound: no owned row | pass |
| Update / delete as the runtime role | **42501**; the owner is blocked by the append-only trigger |
| System role, unbound | may write a platform row; an owned row is refused |
| Upgrade (scratch database at 0060 with legacy rows) | a decision review gets that decision's owner; a candidate-only review stays NULL; the trigger mode is restored |
| Upgrade with a dangling decision reference | 0061 **refuses** with the exact message; nothing applied |

## 5. Limitations

- There is no writer or reader yet. When one is added it must insert with the bound user's id (RLS enforces this) and should use the composite key.
- Candidate-only reviews are platform rows by this rule. If the owner later wants per-user candidate reviews, the rule needs a new column, because the parent (a candidate) is shared.
- The guard's refusal of an invisible decision (23514) is indistinguishable from a mismatch, by design.
