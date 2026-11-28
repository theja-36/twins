# Phase 9, step 25: an AI budget edit could be lost to a late refresh (28 November 2026)

Found by the step 23 final browser suite: 1 270 passed, 1 failed, 2 did not run.

The failure was in `e2e/aiGovernance.spec.ts`, "the owner sets TWINS's budget…". The test saved a daily budget and then typed 95 into "Warning at (%)". It expected the refusal "warning threshold must be below the critical one", but the field held 70 again and the save went through.

Branch `feat/p5-step25-save-then-refresh`, worktree `.claude/worktrees/p5-step25`, on top of step 24.

**Status:** repository only. Two frontend files. No migration, no backend change. Nothing deployed, nothing committed.

## Cause: a real defect, which the test hit under load

The budget form is keyed by the policy version, so it is rebuilt from the server's values after every save (`<PolicyForm key={o.policy.version}>`).

The AI hooks' refresh fired its refetches without waiting for them (`void qc.invalidateQueries(…)`), so:
1. "Budget saved." appeared, and the form unlocked, as soon as the POST answered.
2. The refetched new version landed a moment later, rebuilt the form, and silently discarded anything typed in between.

Normally the refetch wins that race. Under load in the browser suite it did not.

## Fix (`frontend/src/api/aiHooks.ts`)

The refresh now returns the refetches' promise. TanStack Query 5 (5.107.1, `query-core` `mutation.js`) awaits a mutation's own `onSettled` before it reports success. So:
- "saved" appears only once the screen holds the server's new state;
- the Save button stays disabled until then.

The fix applies to every AI settings change that uses the same refresh: models, routes, the budget, pause, override and agent budgets. Nothing else changes.

## Proof

| Suite | Result |
|---|---|
| `AdminAiScreen.test.tsx` | 10/10. The new case holds the refresh after a save. <ul><li>While the refresh is held: no "saved", and Save is disabled.</li><li>When released: "Budget saved." and Version 5.</li><li>The next edit (95) survives.</li></ul> **Negative control:** with the old fire-and-forget refresh, the new case fails ("saved" shown while the refresh is still held); the file was restored byte-identical and passes. |
| The step 25 final run (`s10/regress25.sh`) | Frontend type-check, lint, unit, build and the FULL browser suite. The backend is identical to step 24, whose root and integration suites are `s10/reg24`. |
