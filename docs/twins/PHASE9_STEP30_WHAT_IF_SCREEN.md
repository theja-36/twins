# Phase 9, step 30: the trader's What-if screen (OL-02, 28 November 2026)

The owner asked on 28 November 2026: "Build the trader-facing counterfactual results screen, API, relay schema and role-isolation tests. Clearly separate hypothetical results from actual performance."

Step 28 recorded counterfactuals for decisions that ended without a trade, but no trader could see them. This step adds the route, the relay schema and the screen.

Branch `feat/p5-step30-counterfactual-screen`, worktree `.claude/worktrees/p5-step30`, on top of step 29 (66b3ac4).

**Status:**
- Repository only. No migration.
- The counterfactual cycle stays OFF by default (`TWINS_COUNTERFACTUALS_ENABLED`), so on a deployed system the screen says nothing has been checked until the owner turns the cycle on.
- `:3180` and the live database are unchanged.

## 1. How hypothetical results are kept apart from actual ones

| Layer | Separation |
|---|---|
| Route | `GET /counterfactuals`: a route of its own, never under `/analytics` or `/performance`. Permission `analytics:read` (private: a trader's own data; an administrator holds no private permission and gets NOT_FOUND). Query: `limit` (1–200) only; identity fields are refused (422). |
| Response | `kind: "HYPOTHETICAL"`, `version: "counterfactual-plan-v1"`, a summary, the rows and three notes. Only whitelisted fields are relayed, never the stored JSON. A row that is not a counterfactual of this version is never shown or counted. |
| Relay schema (`schemas.counterfactuals.ts`) | Strict: `kind` must be exactly `HYPOTHETICAL` and the version exactly `counterfactual-plan-v1`, or the whole response is refused (a neutral 502). Undeclared fields are stripped. |
| Query cache | Its own key (`["hypothetical", "counterfactuals"]`), so no analytics invalidation or cache ever touches it. |
| Screen | `/what-if`, "What if: decisions not taken":<ul><li>The badge reads "HYPOTHETICAL · NOT YOUR PERFORMANCE".</li><li>A banner and a "How to read this" card explain the figures.</li><li>The screen links to the actual results on Performance, and nothing actual is shown on it.</li><li>It is hidden from the rail. Performance links to it as "What if: decisions not taken (hypothetical, on a page of its own: never part of these results)".</li></ul> |
| Data | Unchanged from step 28: `counterfactual_reviews` only (owner-scoped, append-only), never `trade_outcomes`, `outcome_attributions` or an equity figure. |

## 2. What the trader sees

**Summary:**
- How many plans were checked, how many reached an outcome, how many would not have filled, and how many could not be measured.
- The average gross R over the plans that reached an outcome.
- How many of those reached the first target, as a count ("1 of 4"). The browser does no arithmetic.
- Below 20 concluded plans (the learning policy's own minimum), it says the figures are "too few to read anything into".

**Each plan:**
- the instrument and side;
- when it was recommended, and what happened to the decision ("You declined it", "It expired", …);
- what it would have done, in plain words, with the reason when it could not be measured (for example "option premium bars are not stored, and the index is never used in their place");
- the would-be entry and exit, the gross R, and when it was checked.

**Gross R** is in units of the plan's risk from the would-be fill to its stop, before costs, slippage and sizing. The first target closes the whole plan.

## 3. Proof

**Real PostgreSQL** (`tests/integration/auth/counterfactualsApi.test.ts`, 2/2):

| Check | Result |
|---|---|
| Recording | Two traders each reject a plan. One plan reaches its target (+2R) and the other is stopped (−1R) on hand-made bars. The decision trader A took is never examined. |
| What each trader sees | Each sees only their own, in both directions. The row has exactly the whitelisted fields (instrument, levels, decision time, entry and exit). |
| Summary | Trader A: mean +2, share 1, not enough to read. Trader B: mean −1, share 0. |
| **Acceptance** | Trader A's `/analytics/outcomes` data and `/portfolio` facts are byte-identical before and after counterfactuals are recorded and read. |
| A foreign row | A row with another question and kind is never shown. |
| Administrator | NOT_FOUND, and no data function runs. |
| Refusals | No session: 401. `userId`, `user_id` or `ownerId` in the query: 422. A limit of 0, 201, `x` or 1.5: 422. An unknown parameter: 422. |

**Unit and frontend:**

| Suite | Result |
|---|---|
| `tests/unit/quant/counterfactual.test.ts` | 9/9. Hand-calculated summary cases: <ul><li>four concluded plans: mean (2 − 1 − 1 + 0.5)/4 = 0.125, share 0.25;</li><li>not entered, not measurable and no data are counted apart;</li><li>with none concluded there is no mean;</li><li>twenty concluded: (8 × 2 − 12)/20 = 0.2, and enough to read.</li></ul> |
| API contracts, `tests/unit/api`, security | 44 files, 433/433. The catalogue has private +1. The admin-restriction suite covers the new route automatically. |
| `WhatIfScreen.test.tsx` | 4/4, over the real captured route output: <ul><li>the badge, the row, the summary and the sample warning;</li><li>only `/api/session/counterfactuals?limit=200` is read;</li><li>statuses and reasons in plain words;</li><li>empty and refused states (a 404 shows "Not available to you" and no figure);</li><li>the relay refuses a response that does not say HYPOTHETICAL or names another version, and strips undeclared fields.</li></ul> |
| Frontend `src/nav`, `src/bff`, `src/components/performance` | 44 files, 323/323. Type-check and lint clean. |
| Browser (Chrome, ports 3170/4070, stub backend over the captured output) | `whatIf.spec.ts` 2/2 together with `control`, `roles` and `routeAccess`: 32/32. <ul><li>A trader reaches the screen from Performance, and the screen makes no analytics read.</li><li>It is not in the rail.</li><li>An administrator is blocked and no request reaches the route.</li></ul> |

The browser fixture `counterfactuals.sample.json` was captured from the real route (`R5_CAPTURE=1`, `counterfactualsApi.test.ts`).

## 4. Still open

None for OL-02 inside the repository. On a deployed system there is nothing to show until the owner:
1. turns on the counterfactual cycle (`TWINS_COUNTERFACTUALS_ENABLED=true`, a worker setting);
2. lets bars accumulate after decisions that were not taken.

Option plans stay NO_MARKET_DATA until option premium bars are stored.
