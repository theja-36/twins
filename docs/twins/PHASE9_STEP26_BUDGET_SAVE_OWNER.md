# Phase 9, step 26: the budget save belongs to the tab, not to the form it rebuilds (28 November 2026)

Found by the step 25 browser suite. The step 25 fix worked for its own case: the refused 95% was shown. The same test then failed one step later:
- the third save went through (the "AI STOPPED" banner appeared);
- "Budget saved." never appeared.

Branch `feat/p5-step26-budget-save-owner`, worktree `.claude/worktrees/p5-step26`, on top of step 25.

**Status:** repository only. One frontend component and its test. Nothing deployed, nothing committed.

## Cause

Since step 25 a save reports success only after the refresh, and that refresh brings the new policy version. The budget form is keyed by that version (`<PolicyForm key={o.policy.version}>`), so the refresh re-creates it.

The save mutation was owned BY the form. TanStack Query calls the callbacks passed to `mutate()` only while their observer is mounted. So whether "saved" was shown depended on React's render timing:
- the first save's message appeared;
- the third save's did not.

Step 25 had traded one race (a lost edit) for another (a lost confirmation).

## Fix

The save mutation now belongs to `BudgetTab`, which is never re-created, and is passed to the form. The same pattern was already used for `AiSwitch` ("not re-created per version: its confirmation must survive the refresh it causes").

The other forms of the AI screen were checked:
- The agent rows and route cards save through their parent.
- The override form and the switch are not keyed by version.

## Proof, and its limit

| Suite | Result |
|---|---|
| `AdminAiScreen.test.tsx` | 11/11. The new case makes three saves in a row, each re-creating the form from a new version, and checks that each says "Budget saved.". |
| **Limit of that unit test** | **It does not reproduce the race.** In jsdom the callback always fires before React commits the rebuild, so the test passes with the step 25 component too. That negative control was run three times and passed each time. |
| The discriminating evidence: the browser test that failed (`aiGovernance.spec.ts:57`) | It must pass in the step 26 full browser suite, and in 5 further runs of that spec on its own (`s10/regress26.sh`). |
