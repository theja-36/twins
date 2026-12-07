# Phase 8, step 10: the administrator's approval before distribution (GR-05)

27 November 2026. Owner's Autonomous Completion Directive. Branch `feat/p5-step10-admin-gate` (worktree `.claude/worktrees/p5-step10`).

**Status:**
- Repository only. Migration 0091 has run on throwaway test databases only.
- Nothing is deployed. Nothing is committed.
- :3180 still runs the restored Phase 4 build.

## 1. What it does

Requirement GR-05: no distribution without an approval record. With the gate on, the evaluation cycle's distribution step offers a candidate to no trader until an active administrator has approved it.

| Administrator's verdict | What the distribution step does |
|---|---|
| none yet | Not distributed. **Nothing is recorded**, so a later approval still reaches every trader whose policy allows it. |
| APPROVED | Each trader's own policy decides, exactly as before step 10. The approval never overrides a policy. |
| REJECTED | Withheld from every trader (`distribution_events` reason `admin_rejected`). |
| reviews unreadable | Every candidate is held this cycle (fail closed). The halt step still runs for every account. |

An approval does not size, order or approve anything for a trader. Each trader's risk gates and their own approval still apply after it.

## 2. How it is built

**Migration 0091** (additive: one table, two functions):
- `candidate_admin_reviews`: one review per candidate, final (`UNIQUE candidate_id`).
  - Columns: decision, reason, the administrator, the candidate's state and origin at the time.
  - Append-only (update, delete and truncate are refused).
  - Row-level security, forced: an active administrator reads every row; a trader reads the review of a candidate distributed to them; there is no write policy.
- `twins_review_candidate(actor, candidate, decision, reason)`: the only writer.
  - Refuses unless the bound user is an active administrator acting as themself.
  - A rejection needs a reason of at least 5 characters.
  - Refuses, with a code, a candidate that was already reviewed (`ALREADY_REVIEWED`) or is no longer `READY_FOR_DECISION`, has expired or was superseded (`CANDIDATE_NOT_ACTIVE`).
  - Every attempt, applied or refused, writes one audit event.
- `twins_candidate_reviews(ids)`: the worker's read. Candidate id, verdict and review id only (no reason, no author).
- Both functions are granted to the runtime roles in `infrastructure/staging/app-role.sql` when they exist.

**Code:**
- `packages/planning`:
  - `adminGate` and `loadAdminApprovalMode` (pure);
  - the gate in `runEvaluationCycle`: verdicts are read once per cycle; the report gains `awaitingReview` and `adminRejected`.
- `packages/database`: `reviewStore.ts` (`reviewCandidate`, `candidateVerdicts`, `listReviewQueue`, `getCandidateReview`).
- `services/worker`: the distribution step passes `approval: { mode, verdicts }`; the cycle log carries the two new counts.
- `apps/api/src/adminReviewApi.ts`:
  - `GET /admin/opportunities/review-queue`: candidates waiting (unreviewed, unexpired, ready; **soonest to expire first**), recent reviews, the mode.
    - The waiting list is selected in SQL (`listCandidatesAwaitingReview`). The step 11 full run showed why: the first version read the 200 newest ready candidates and then dropped the reviewed ones, so with more than 200 ready candidates an unreviewed one could fall outside the window and never be offered for review while the gate held it.
  - `POST /admin/opportunities/:id/review` with `{ decision, reason }`.
  - Administrators only, and only the feed owner when one is configured (D3).
  - An approval is refused while the runtime safety state refuses new work; a rejection is always accepted (it can only withhold).
- Contract: `admin.opportunities.reviewQueue` and `admin.opportunities.review`. Relay schemas: `frontend/src/bff/schemas.adminReview.ts`.
- UI: an "Approval before distribution" fold at the top of Opportunities (administrators only). It shows the waiting candidates with origin, side, levels and fixture provenance; approve in one click; reject with a reason; recent reviews.
  - The outcome of each review ("approved", "rejected", or "not recorded" with the reason) is kept at the queue level. The browser suite showed why: once reviewed, a candidate leaves the server's list and its row unmounts on the next refresh, so a confirmation inside the row vanished at once.

## 3. Configuration and owner decisions

| Setting | Default | Status |
|---|---|---|
| `TWINS_DISTRIBUTION_ADMIN_APPROVAL` = `required` or `off` | `required` (the requirement as written; anything else refuses to start) | **OWNER TO CONFIRM (O10)** |

Also for the owner (O10):
- **An administrator may approve their own idea (ADMIN_IDEA).** There is a single administrator today, so a second approver would block every idea. Both the idea's author and the reviewer are recorded.
- **A review is final.** To stop an approved candidate after it was distributed, the existing tools apply (reassignment, the trader's own rejection, expiry).
- **Deploying it** needs migration 0091 on the live database (owner's yes), with the backup rule.

## 4. Tests

All on SYNTHETIC fixtures. The databases are throwaway (`twins-p10-pg` :55497).

| Suite | Result |
|---|---|
| Unit, gate (`tests/unit/planning/adminApprovalGate.test.ts`) | 8/8: the mode, the pure gate, required/off, a later approval, unreadable reviews fail closed, reassignment still wins |
| Integration (`tests/integration/distribution/adminApprovalGate.test.ts`, real PostgreSQL) | 6/6: the door (roles, spoofing, validation, final, audit, append-only), row-level security under a no-bypass role, the cycle wired as the worker wires it, the routes (403s, 422s, 404, the safety hold, 409 final) |
| Tenancy sweep and definer review (`r2TenancySweep`) | 25/25, with the new policy and the read door reviewed and listed |
| Contracts | 91/91 (route parity, counts, browser routes, admin write rules) |
| Frontend unit (`AdminReviewQueue.test.tsx`) and the relay | 4/4 and 294/294 |
| Browser, full suite on the step 10 tree | 1 264 / 1 268. The 4 failures were root-caused: the queue's confirmation vanished on refresh (fixed: kept at the queue level), a test write without CSRF, and a recorder race (`PHASE5_STABILISATION_REPORT.md` §3c, item 5). After the fixes: `adminReview` 7/7 three times in a row |
