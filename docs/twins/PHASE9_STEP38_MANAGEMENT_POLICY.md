# Phase 9, step 38: the management policy, the continuation review and the adaptive comparison (EX-06, RE-06, OL-06; 28 November 2026)

**What the rows said:**
- **EX-06:** "Still missing: the T1 -> fresh continuation review -> permitted stop adjustment (adaptive management is the owner's policy)."
- **RE-06:** "research does not propose management changes."
- **OL-06:** "The adaptive policy is not built."

The owner asked on 28 Nov for every gap to be completed. These owner decisions shape the build:
- D-011 (the policy's content is the owner's);
- D-027 (only management the approved policy explicitly permits, and its version is part of the mandate);
- D-032 (explicitly permitted management actions need no fresh approval);
- D-035 (the open-position contract).

So TWINS now has an owner-approved, versioned management policy. The build does not choose its content. With no version, nothing changes.

Branch `feat/p5-step37-emergency-policy` (worktree `.claude/worktrees/p5-step37`), on top of step 37 (c3e620e).

**Status:**
- Repository only. Migration **0099** was applied only to throwaway test databases.
- `:3180` is unchanged.

## 1. What changed

### The policy

`management-policy-v1` lives in `packages/execution/src/management.ts` and is pure.

| Field | Choices |
|---|---|
| When the review passes | NONE (the fixed rules only), BREAKEVEN (stop to the entry), LOCK_R with `lockR` (stop to the entry plus 0.01–1 initial risks) |
| When the review fails | HOLD_UNDER_RULES, EXIT_REMAINING (reason `REVIEW_EXIT`) |
| On a thesis invalidation (step 36's watch) | ALERT_ONLY (as before), EXIT_REMAINING (reason `THESIS_INVALIDATED`) |
| Minimum minutes left | 1–1440, or none (not checked) |

**Binding.** A paper position is bound to the version in force when the trader's execution request opened it.
- The request's `management_policy` check records the version, and the position's rules carry it.
- A later version binds new positions only.
- If the policy cannot be read, the entry is refused (nothing is assumed).
- With no version, a position is managed by the fixed rules (position-rules-v1) exactly as before.

### The continuation review (EX-06, RE-06)

At each checkpoint, a fresh review runs and is stored once. A checkpoint is a target other than the last, once its rung has exited. The review is a `CONTINUATION_REVIEW` monitoring note holding every check, the result, the action and the policy version.

| Check | PASS / FAIL | NOT_RECORDED |
|---|---|---|
| THESIS_INTACT | the price against the candidate's recorded invalidation level | no level, or an option (its level is on the underlying) |
| TIME_LEFT | minutes to the position's holding deadline (step 34) against the minimum | no minimum, or no deadline |

**How a review is decided:**
- A NOT_RECORDED check is shown and neither passes nor fails the review.
- The review passes when no check failed.
- Only the action the bound version permits follows.
- A stop only ever tightens, stays on the safe side of the price, and is validated by the mandatory stop-loss rule. A refused move is recorded, never forced.
- Nothing can widen a stop, add quantity or extend a deadline.

### The adaptive comparison (OL-06)

The signal replay has a third policy, `TWINS_ADAPTIVE`: the fixed rules plus the approved management policy, mirrored for bars. A test holds it equal to the monitor's review.

`comparePolicies` runs it on the SAME cases, bars, cost model, fills, sizing and horizon as the source plan and the fixed rules.
- It reports a third side, with its transitions from the fixed rules.
- With no approved policy, the adaptive side is `null` and the comparison says so. It is never invented.
- Each signal-replay run uses the policy approved at run time and records its version.

### Screens

- **Management policy** (Monitoring, id 48; `GET`/`POST /admin/management-policy`, ADMIN only):
  - shows "fixed rules only" or the rules new positions bind, and the history;
  - approving needs every choice, a valid share for LOCK_R, a reason and a confirmation tick;
  - a stale write is refused.
- The **Trading** screen has a **Management** column: "policy vN" or "fixed rules".
- The policy comparison on **Telegram intelligence** shows the adaptive row and its rule, or "no management policy is approved, so it was not run".

## 2. Proof

| Suite | Result |
|---|---|
| `tests/integration/trading/managementPolicy.test.ts` (real PostgreSQL, the real paper pipeline) | **6/6**, re-runnable on a used database. The cases:<ul><li>**Bound to none:** no review is stored, and the fixed rules move the stop on the next tick.</li><li>**BREAKEVEN:** the version is bound at execution. At 104 the review is stored once (THESIS_INTACT PASS, TIME_LEFT NOT_RECORDED) and the stop goes to the fill on the same tick.</li><li>**A failed review:** 285 minutes left, fewer than 400, so EXIT_REMAINING closes it with `REVIEW_EXIT`.</li><li>**A later version binds only new positions:** LOCK_R 0.5 gives 100.05 + 0.5 × 2.05 = **101.075**.</li><li>**On invalidation:** EXIT_REMAINING exits with `THESIS_INVALIDATED`.</li><li>**Unreadable policy:** the entry is refused.</li><li>**The record:** consecutive versions; DB checks (LOCK_R needs its share, and only LOCK_R has one); no update or delete; the audit row.</li><li>**Admin routes:** 403 and 401 for others, seven 422 cases, 409 for a stale write, 201 for a good one.</li></ul> |
| `tests/unit/trading/management.test.ts` | 7/7, hand-worked: LOCK_R 0.5 gives 101 (BUY) and 99 (SELL); FAIL on a breached level or on too little time; NOT_RECORDED cases; only tighter and on the safe side; the closed field set. |
| `tests/unit/quant/policyComparison.test.ts` | 14/14 (5 new). The cases:<ul><li>LOCK_R moves the stop to **102.5**, beating the trail's 100.5.</li><li>A failed review exits at the close with `REVIEW_EXIT` (40 minutes against 60).</li><li>NONE equals the fixed rules exactly.</li><li>The replay's review equals the monitor's.</li><li>`comparePolicies` gives the adaptive side on the same cases, or `null`.</li></ul> |
| Screens | `ManagementPolicyScreen.test.tsx` 2/2; `control.test.tsx` 16/16; `quantIntel.test.tsx` 22/22. |
| Browser (built app, stub backend on 4070 and web on 3170) | 38/38: `managementPolicy`, `emergencyPolicy`, `routeAccess` (light and dark, both roles), `control`, `r5Intelligence`. |
| Wider regression on a fresh database | <ul><li>Integration: 55 files, 530/530 tests (trading, acceptance, api-contracts, auth, paper, quant, migration upgrades).</li><li>Unit: 5 617 / 5 617.</li><li>Type-check: 0 errors.</li></ul> |
| Pins | <ul><li>100 migrations (0000–0099).</li><li>Catalogue: admin +2.</li><li>Relay: +1 read and +1 write.</li><li>Screen 48.</li><li>Position keys include `managementPolicyVersion`.</li></ul> |
