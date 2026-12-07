# Phase 9, step 24: three failures of the final regression, root-caused (28 November 2026)

Branch `feat/p5-step24-test-reliability`, worktree `.claude/worktrees/p5-step24`, on top of step 23.

**Status:** repository only. No migration, and no change to any behaviour a trader or administrator sees. Nothing deployed, nothing committed.

The step 23 final regression (fresh database, 95 migrations) gave:
- root unit: 5 556 passed, 1 failed;
- integration: 1 994 passed, 1 failed, 66 skipped (one file did not start).

Each failure is taken in turn below.

## 1. A real performance defect: the pattern rebuilds wrote one row per round trip

**Seen as:** `tests/integration/historical/patterns.test.ts` could not start: its setup hook timed out at 10 s, and its 9 tests were skipped. In earlier runs the whole file took 0.8 to 4.8 s.

**Cause:** the setup rebuilds the pattern library and its metrics. Both are global by design: an operator job over every imported signal.
- `ensureDefinitions` made two round trips per pattern definition (an insert, then a select).
- `rebuildPatternMetrics` inserted one snapshot per statement.
- With the database a full suite leaves behind (about 1 400 signals, 2 158 patterns), the two rebuilds took 4.4 s and 19.8 s, and the file took 51 s.
- The same cost would hit a real channel history, only larger.

**Fix (`packages/historical/src/patterns/run.ts`):**
- one multi-row INSERT per 500 definitions, then one read per 1 000 ids;
- one multi-row INSERT per 500 snapshots, in the same sorted order.

The audit chain is unchanged:
- Its BEFORE trigger reads the table's last row. A row inserted earlier in the same statement is visible to it (PostgreSQL semantics for BEFORE row triggers), so the chain still advances row by row in the sorted order.
- A conflicting, already registered definition is skipped exactly as before.

**After:** on the same, slightly larger database the rebuilds take 0.68 s and 2.2 s. The file takes 10.6 s and passes at the default hook timeout.

**Proof:**

| Suite | Result |
|---|---|
| patterns integration | 9/9 (with its chain verification) |
| historical and audit-chain integration | 6 files / 304 tests (`auditChain.test.ts` 256 tests, every chain verified) |
| historical unit | 19 files / 352 tests |

## 2. A test that broke between 23:40 and midnight UTC

**Seen as:** `tests/integration/auth/telegramFredConnections.test.ts`, "collection writes only real observations…": `inserted: 1`, where 0 was expected.

**Cause:**
- The fixture dates were counted back from the MOVING service clock.
- The test moves that clock 20 minutes forward before FRED "revises the latest value".
- The run reached it at about 23:40 UTC, so the clock crossed midnight. "The latest observation" was then re-dated to the next day, and the collector correctly stored it as a new observation.
- The product's de-duplication is right. The test's dates were not.

**Fix (test only):**
- The fixture dates are counted from one instant, taken when the file loads.
- The freshness assertion compares with the age at the moment of the check (`ageNow`): still exact, and at least 1.
- The service clock still follows real time, as its 15-minute "too soon" rule needs.

**Negative control:**
- With the clock moved 24 h (a day boundary for certain), the fixed test passes.
- With the old clock-based helper and the same move, it fails exactly as in the regression: `"inserted": 1`.
- The file was restored byte-identical and passes 14/14.

## 3. A unit test with a built-in one-second wait, timed at five seconds

**Seen as:** `tests/unit/alerting/hostScripts.test.ts`, the `twins-alert.sh` case: timed out at 5 s (the default). It normally takes 1.2 to 2.3 s. It ran when the load average was above 30.

**Cause:** the case launches the script seven times (bash and curl each). Its last run waits on curl's own 1 s retry delay against a failing sink, as designed.

**Fix:** an explicit 20 s timeout on that one case, with the reason in a comment. No assertion changed.

**After:** 10/10, three runs in a row.

## 4. What this does not change

- No migration.
- No sizing, policy, approval or management rule.
- No frontend file. The browser suite of the step 23 tree covers this tree's frontend unchanged.
