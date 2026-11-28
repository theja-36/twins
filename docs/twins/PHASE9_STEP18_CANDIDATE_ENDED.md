# Phase 9, step 18: a decision on a candidate that has ended (SC-01, 27 November 2026)

Found by the GR-16 re-verification (`REQUIREMENTS_REVERIFICATION_GR16.md`, row SC-01).

Branch `feat/p5-step18-source-changes`, worktree `.claude/worktrees/p5-step18`, on top of step 17.

**Status:** repository only. No migration. Nothing deployed, nothing committed.

## 1. The gap

A candidate ends when a revision supersedes it, its levels break (INVALIDATED), it is withdrawn, or it expires. What happened to a decision already made on it:

| Decision | Before step 18 |
|---|---|
| APPROVED, not opened | Invalidated by the cycle's revalidation (its `candidate_active` check). Correct. |
| PENDING | Stayed in the trader's queue until its validity window closed. The approval re-check would refuse it, so it could never be approved, but the queue showed it as waiting. |

## 2. The change

`packages/decision/src/cycle.ts`: in the cycle's housekeeping, a PENDING decision whose candidate has ended (or is missing) is cancelled through the existing door (`twins_invalidate_decision`). Its event records `invalidated: CANDIDATE_ENDED`, with the candidate's state.

Nothing else changes:
- No sizing, policy default or approval rule.
- An executed decision is never cancelled. Its open position is managed by its own stop and targets.
- The existing revalidation may mark it invalidated, which only stops a further ENTRY fill. Exits are never blocked by an invalidated decision (`packages/execution/src/monitor.ts`).

## 3. Proof

`tests/integration/trading/candidateEnded.test.ts` (real PostgreSQL), 4/4:

| Case | Result |
|---|---|
| PENDING, candidate withdrawn | CANCELLED at the next cycle, with the reason on its event |
| PENDING, candidate invalidated | CANCELLED |
| APPROVED, not opened | INVALIDATED (`REVALIDATION_FAILED`, the `candidate_active` check) |
| OPEN position | Untouched (status, quantity and stop unchanged; the decision stays APPROVED); an exit still works. A decision on a candidate that is still active is unaffected. |

**Negative control:** with the change switched off, the two PENDING cases fail ("expected 0 to be greater than or equal to 1"; "expected 'PENDING' to be 'CANCELLED'"); the file was restored and checked.

**Also passed on the step 18 tree:**
- decision unit tests 74/74;
- trading, quant, acceptance, distribution, demonstration and approval integration: 22 files / 180 tests.

## 4. Still open (SC-01 stays PARTIAL)

A cancellation or revision posted as a SEPARATE message acts only once it is linked to its claim. That needs live reply linkage in the capture client (TG-06), which is not built.
