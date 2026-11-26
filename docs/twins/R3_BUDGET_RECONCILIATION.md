# R3 AI and Apify budget reconciliation (R3-E)

**Implementation:**
- migration **0063** (`budget_reconciliations`, `ai_budget_reservations.reconciled_usd`, the doors, the guard amendment);
- `packages/database/src/stores/opsStore.ts`;
- `apps/api/src/opsApi.ts`: `POST /admin/operations/reservations/reconcile`;
- the Operations Centre "Uncertain reservations" and "Recovery & reconciliation" sections.

**Tests:**
- `tests/integration/ops/r3OpsDatabase.test.ts` (real roles, real session tokens);
- `tests/integration/ops/r3OpsApi.test.ts` (real API);
- `frontend/src/components/ops/ops.test.tsx` and `frontend/e2e/operations.spec.ts`.

## 1. The existing contracts (reviewed first, kept)

| Contract | Where | Kept |
|---|---|---|
| Worst-case reservation before any paid call | `twins_ai_reserve`, `twins_news_reserve_budget` | yes, unchanged |
| AI: ACTUAL (provider-reported), ESTIMATED (tokens × verified price) and UNCERTAIN recorded separately; an uncertain attempt counted at its worst case | `twins_ai_settle`, `aiService.ts` | yes, unchanged |
| "A settled or released reservation is final" | `twins_ai_guard`, `twins_news_budget_guard` | yes, with ONE narrow, audited exception (§3) |
| Apify: a start whose outcome is unknown is never re-sent and stays RESERVED (`NEWS_BUDGET_UNCERTAIN`) | `news/sourceService.ts` | yes, unchanged |

**No new reservation state was invented.**
- States stay RESERVED / SETTLED / RELEASED.
- The reconciled amount is a separate column, `reconciled_usd`: its own class (RECONCILED), never shown as ACTUAL or ESTIMATED.
- `twins_ai_committed` adds it, so every ceiling the reserve door checks stays exact.

## 2. What is "uncertain" (one definition, used by the worklist, the summary and the alerts)

| Category | Definition |
|---|---|
| `AI_UNCERTAIN_COST` | a SETTLED AI reservation still carrying `uncertain_usd` > 0: a timed-out / network / server-error attempt that may have been billed, or a response with no reported cost and no verified price |
| `AI_UNSETTLED` | an AI reservation still RESERVED 15 min after it was made (every AI call times out long before: the process died between reserving and settling) |
| `NEWS_START_UNCERTAIN` | an Apify reservation still RESERVED after 60 min with **no provider run id** recorded (the start call's outcome is unknown) |
| `NEWS_RUN_UNSETTLED` | the same **with** a provider run id (a run certainly started; its cost was never finalised) |

## 3. The decisions and their evidence rules (enforced in the database door, re-checked nowhere weaker)

`twins_budget_reconcile` is SECURITY DEFINER:
- owner `twins_budget_door`;
- `search_path = pg_catalog, pg_temp`;
- no PUBLIC EXECUTE;
- refuses (`DENIED`) unless an **active ADMIN** is bound to the transaction by the database (`twins_bound_user_id`).

| Decision | Allowed for | Evidence required | Effect |
|---|---|---|---|
| `SETTLE_ACTUAL` | every category | `PROVIDER_USAGE_REPORT`, `PROVIDER_INVOICE` or `PROVIDER_RUN_USAGE`, plus a reference, plus an amount **0 ≤ amount ≤ at stake** (AI uncertain cost: the uncertain amount; AI unsettled: the reservation; Apify: the reserved cap) | AI uncertain cost: `uncertain_usd` → 0, `reconciled_usd` = amount. AI unsettled: SETTLED with `reconciled_usd` = amount. Apify: SETTLED with `actual_usd` = the provider-reported amount. |
| `RELEASE_NOT_STARTED` | AI unsettled; Apify start-uncertain **only when no provider run id was ever recorded** | AI: `PROVIDER_CONFIRMED_NOT_BILLED`. Apify: `PROVIDER_CONFIRMED_NOT_STARTED`. | RELEASED. A recorded run id proves a run started, so this is refused (`PROVIDER_RUN_EXISTS`). |
| `CONFIRM_NOT_BILLED` | AI uncertain cost only | `PROVIDER_CONFIRMED_NOT_BILLED` | `uncertain_usd` → 0, `reconciled_usd` = 0 |
| `ESCALATE` | every category, any number of times | none required | **changes nothing**; the reservation stays counted at its worst case |

**Rules on every request:**
- **Idempotent:** the same key and the same request answer `DUPLICATE`; a key reused for a different request is refused.
- **One state-changing decision per reservation:** a partial unique index; a concurrent second decision gets `NOT_RECONCILABLE`.
- **Locking:** the door takes the same global advisory lock as the reserve / settle doors, so a reconciliation and a reservation never interleave.
- **Inputs:** the reason is 10–500 characters; the evidence reference is 4–120 characters of `[A-Za-z0-9_.:/#-]`; amounts are non-negative.

**Ledger first, then the change.**
- The door writes the append-only `budget_reconciliations` row first. It carries the evidence kind and reference, the reason, the bounded amount, the before / after figures, the admin id and the owner pseudonym, and it refuses UPDATE, DELETE and TRUNCATE.
- `twins_ai_guard` now accepts exactly one change to a settled AI reservation:
  - `uncertain_usd` from > 0 to 0;
  - with `reconciled_usd` going from NULL to at most the old uncertain amount;
  - state, actual, estimate and settlement time unchanged;
  - only while an active administrator is bound;
  - only when the matching ledger row by that administrator already exists.
- **Tested:** the door role itself, bound as an administrator, cannot make the change without the ledger row (42501), and "settled is final" still refuses any other change (23514).
- Cross-user updates pass row-level security only through a new UPDATE policy for `twins_budget_door` whose WITH CHECK requires an active administrator. The guards still decide the transition.

**No direct database edit, no arbitrary cost:**
- the runtime role has no privilege on the ledger (`none_for_runtime`) or the reservation tables;
- the only path is the door;
- an amount above what the reservation could have cost is refused (`AMOUNT_ABOVE_RESERVATION`).

## 4. Privacy

**The worklist** (`twins_budget_uncertain_list`, admin-only) returns:
- identifiers, amounts, states and ages;
- AI: provider, model, and each attempt's outcome / code / duration;
- Apify: source, actor, whether a provider run id exists, the cap;
- the owner as a **12-hex pseudonym** (`sha256(user_id)`, first 12 hex characters).

It never returns a user id, e-mail, prompt, input, output or message. This is tested by searching the response for every seeded user's id and e-mail.

**The audit row** (`audit_events`, same transaction, written by the API's runtime role) carries codes only: decision, result, evidence kind, and whether an amount was given. **The free-text reason is never in the audit trail**; it stays in the ledger, which only administrators can read through the door. Refusals are audited too.

## 5. The administrator UI

Section "Uncertain reservations" → **Reconcile…** opens a dialog that offers only the decisions valid for the category. A started Apify run is never offered "release as not started".

**Required before "Record decision" is enabled:**
- the evidence kind valid for the decision;
- the evidence reference;
- for a settlement, the amount, bounded by what is at stake;
- a reason of 10+ characters;
- the typed confirmation `RECONCILE`.

**Retries and results:**
- An idempotency key is generated per attempt (128 random bits), so a retried request is recorded once.
- Every refusal from the door is explained in plain words.
- Success says the decision is in the ledger and the audit trail.

**Where to see the result:** the ledger is shown under "Recovery & reconciliation", the audit events under "Audit".

**At the BFF:**
- the write body is strict (unknown keys refused);
- the route is in the write allow-list;
- the response schema accepts only `{ result: RECORDED | DUPLICATE }`;
- refusals are relayed as the platform error body with the door's one code.

## 6. Not done (and why)

- **The reconciliation does not modify `ai_task_runs` or `news_collection_runs`.** Those rows keep what the call reported. The budget door has read-only access to them, so a provider run's own record is never rewritten after the fact.
- **No automatic reconciliation from provider APIs.** That would need paid or authenticated provider usage calls, which R3 does not make.
