# Phase 9, step 39: the TWINS_PLAN of each case (PL-02, 28 November 2026)

Row PL-02 said: "Independent candidates carry TWINS's own entry, stop and targets; for a channel signal TWINS validates and sizes the source's levels rather than writing a separate TWINS plan."

The acceptance (REQUIREMENTS_TRACEABILITY.md):
- TWINS_PLAN is created per case version, references the SOURCE_PLAN and never mutates it.
- Every field is supported by evidence or explicitly absent.
- Each level is typed: review checkpoint, partial-exit level or hard exit objective.
- Partial-exit permissions are explicit and lot-feasible (D-027, D-033).

Branch `feat/p5-step37-emergency-policy`, on top of step 38 (4f2dee7).

**Status:** repository only. No migration. `:3180` is unchanged.

## 1. What changed

`twins-plan-v1` (`packages/execution/src/twinsPlan.ts`) is pure. It is built from:
- the stored candidate (the case version);
- its decision;
- the open position's own rules (or the rules a new paper position would carry);
- the owner's two policies.

| Field | Content |
|---|---|
| sourcePlan | The candidate's entry, stop and targets, copied as recorded. The candidate row is never changed. |
| entry | The trigger and the PERMITTED range: exactly the candidate's, inside the decision's validity window. A price outside it blocks the entry and never authorises chasing (D-032). |
| initialStop | The candidate's stop, with the mandatory stop-loss rule's recorded result. |
| levels | Each target is typed: <ul><li>**PARTIAL_EXIT:** its ladder rung exits whole lots.</li><li>**REVIEW_CHECKPOINT:** a continuation review runs there under a management policy (step 38).</li><li>**HARD_EXIT_OBJECTIVE:** the last target, where everything that remains exits.</li></ul> A stated level TWINS takes no action at has no type and says so. |
| partialExits | The ladder's rungs in WHOLE lots of the permitted size. If they are not lot-feasible, the plan says why (for example, "ONE_LOT_CANNOT_BE_SPLIT"). |
| stopAdjustment | Only ever tighter and validated: the fixed breakeven and trail, plus what the management policy adds. |
| continuation | The management policy, in one of three states: <ul><li>**BOUND:** the open position's own version.</li><li>**WOULD_BIND:** the version a new execution binds now.</li><li>**ABSENT:** the fixed rules only.</li></ul> |
| invalidation | The thesis level and what a breach does, or ABSENT. |
| timeExit | The intraday square-off, the maximum hold and the expiry exit. |
| fallback | The emergency-position policy (step 37), or ABSENT (an emergency then changes nothing). |
| basis, absent | Which stored records support the plan, and which fields are absent and why. |

`GET /decisions/:id` carries `twinsPlan`. The decision page has a **TWINS plan** section:
- the source's levels beside the typed levels;
- the partial exits;
- the continuation;
- the thesis rule;
- the time exit;
- the emergency fallback;
- what is absent.

## 2. Proof

| Suite | Result |
|---|---|
| `tests/unit/trading/twinsPlan.test.ts` | 4/4, hand-worked: <ul><li>5 lots on ladder 0.5 split 2 / 0 / 3 across three targets; 1 lot is not split; one target takes everything.</li><li>Level types with and without a management policy.</li><li>The source plan is a copy: changing the plan never changes the source.</li><li>Every absent field is listed.</li></ul> |
| `tests/integration/auth/twinsPlan.test.ts` (real PostgreSQL, through the session route) | 1/1. <ul><li>The source plan exactly as the candidate recorded it, with the candidate row unchanged afterwards.</li><li>104 is a partial exit of floor(lots × 0.5) (a review checkpoint too under a policy); 108 takes no action; 112 is the final objective with the rest.</li><li>WOULD_BIND before execution, then BOUND to the position's own version.</li><li>The emergency fallback.</li><li>Another trader's decision is NOT_FOUND.</li></ul> |
| `strategies.test.tsx` (decision page) | 22/22, on the REAL captured route output (`e2e/fixtures/twinsPlan.sample.json`) through the strict relay schema. An older service shows no section. |
| Contract pins | The decision-detail keys include `twinsPlan` (wire shapes, the contract harness, the user API test). |
