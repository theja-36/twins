# Phase 9, step 34: a holding deadline on every position (CS-03, 28 November 2026)

Row CS-03 said: "Each candidate expires and each decision has an entry-validity window; a holding deadline exists only as the intraday square-off and time exit, not as a per-case field."

Branch `feat/p5-step33-follow-up-links` (steps 33 and 34 share the worktree `.claude/worktrees/p5-step33`), on top of step 33 (3d925f4).

**Status:**
- Repository only. No migration.
- No rule changes: the monitor's own exits are exactly as before.

## 1. What changed

Each case now carries all three deadlines.

| Deadline | Where it comes from |
|---|---|
| Research | The candidate's `expiresAt` (existing). |
| Entry validity | The decision's `validFrom` and `validUntil` (existing). |
| **Holding (new)** | `holdingDeadline` (`packages/execution/src/position.ts`, pure). From the position's OWN recorded rules, the earliest of: <ul><li>**SESSION_CLOSE:** the intraday square-off on the day it opened (`sessionCloseExitMinutes`, 15:15 IST by default), or the opening itself if it opened after that;</li><li>**MAX_HOLD:** opening time plus `maxHoldMinutes`;</li><li>**EXPIRY:** the expiry day at `expiryExitMinutes` (15:00 IST), for a derivative.</li></ul> It is null when the rules set none, and then the screen says "no time limit in its rules". |

**Wiring:**
- Every position from `GET /execution/positions` carries `holdUntil: { at, reason } | null`, computed where the position's mark is computed (`userOps`).
- The wire type and the relay schema declare it (optional in the relay, for a service from before step 34).
- The Trading screen has a "Hold until" column with the IST time and the reason: intraday square-off, maximum holding time, or contract expiry.

## 2. Proof

| Suite | Result |
|---|---|
| `tests/unit/trading/position.test.ts` | 27/27, the times worked out by hand (IST = UTC + 5:30): <ul><li>opened 09:30 IST, square-off 15:15 IST = **09:45 UTC**;</li><li>a 30-minute hold wins at **04:30 UTC**;</li><li>expiry 8 Jan at 15:00 IST = **09:30 UTC**;</li><li>opened after the square-off, or after expiry: the opening itself;</li><li>no rule: null; a bad time or date: null.</li></ul> **It agrees with the monitor:** one minute before the deadline `evaluatePosition` gives no time exit, and at the deadline it does. |
| `tests/integration/api-contracts/paperAndControlShapes.test.ts` (real PostgreSQL) | 40/40. The exact position keys include `holdUntil`. On a real position, `holdUntil` is the opening day's 15:15 IST (09:45 UTC), reason SESSION_CLOSE, checked against a hand computation rather than the function under test. |
| `control.test.tsx` | 15/15. The column shows "intraday square-off" at 15:15. A position without a deadline says "no time limit in its rules". |
