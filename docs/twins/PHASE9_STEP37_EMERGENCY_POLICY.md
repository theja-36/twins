# Phase 9, step 37: the emergency-position policy (EX-12, 28 November 2026)

Row EX-12 said: "Only the extension point exists. What happens to open positions in an emergency is an OWNER POLICY DECISION before any build."

The owner asked on 28 Nov: "asal build kani 1 build chey" (build the one that was never built).

Owner decisions D-021 and D-035 shape it:
- The policy's content is the owner's (D-021).
- No emergency action is invented when the policy is missing (D-035).

So TWINS now has the policy as an explicitly configured, versioned record that an administrator approves. The build does not choose its content.

Branch `feat/p5-step37-emergency-policy`, worktree `.claude/worktrees/p5-step37`, on top of 23002f5.

**Status:**
- Repository only. Migration **0098** was applied only to throwaway test databases.
- `:3180` and its database are unchanged (98 migrations), and no policy is recorded there.

## 1. What changed

### The policy

`emergency-position-policy-v1` lives in `packages/execution/src/emergency.ts` and is pure.

An administrator chooses one action from a closed set for each emergency mode.

| Mode | When |
|---|---|
| KILL_SWITCH | The platform kill switch is on. It is read from the same runtime safety state that every entry check reads. |
| DAILY_LOSS_HALT | The trader's own daily-loss halt is in force. |
| DRAWDOWN_HALT | The trader's own drawdown halt is in force. |

| Action | What happens to that trader's OPEN paper positions |
|---|---|
| LEAVE_PROTECTION | Each position keeps its own stop, targets and time exits, exactly as before. |
| TIGHTEN_TO_BREAKEVEN | A position in profit has its stop moved to its average entry, checked by the mandatory stop-loss rule. A position that is not in profit is left as it is. |
| CLOSE_ALL | The whole remaining quantity exits at the next fresh price, with reason `EMERGENCY_EXIT`. The exit records the price it meant to get (OL-07). |

**Rules:**
- A partial policy is refused. Every mode must name an action.
- When several modes are in force at once, the most protective configured action applies, in the order CLOSE_ALL, then TIGHTEN_TO_BREAKEVEN, then LEAVE_PROTECTION. Each of these is the owner's own choice.
- A policy never widens a stop, adds quantity or opens anything. New entries are already refused by the kill switch and the halts.

### With no policy (D-035)

An emergency changes nothing:
- the monitor records one `EMERGENCY_POLICY_MISSING` note per position and activation;
- it raises a CRITICAL alert;
- every position keeps its own protection, and the stop still exits it.

If the emergency state cannot be read, nothing is done, and a WARNING says so. An unreadable state is never taken as a reason to close.

### Storage

Migration 0098 adds the table `emergency_position_policies`.
- **Append-only.** Rows cannot be updated, deleted or truncated.
- **Consecutive versions.** A trigger enforces them, so two administrators racing cannot both write version N.
- **Audit.** Each version is written with its `audit_events` row (`emergency_policy.approved`) in one transaction.
- **No overwrite.** A write must name the version the administrator saw (optimistic concurrency).

The open-position contract references the policy version: each action's monitoring note records the mode, the activation, the action and the policy version.

### The monitor

`monitorPositions` reads the kill switch, each trader's halts and the newest policy once per run. For each open position with a fresh price, it applies the policy before the position's normal rules.
- **Once per activation.** A kill switch that is cleared and set again is a new activation, recorded again.
- **After an emergency action.** A position that was closed, or whose stop just moved, is not evaluated again on the same tick.

### API and screen

- `GET /admin/emergency-policy` and `POST /admin/emergency-policy` are ADMIN only.
- The **Emergency policy** screen (Monitoring, id 47) shows:
  - "no policy: nothing is changed" when nothing is configured;
  - what each mode does;
  - the kill switch state;
  - the version history.
- Approving needs an action for every mode, a reason and a confirmation tick.
- A stale write is refused with "the policy changed since this page loaded".

## 2. Proof

| Suite | Result |
|---|---|
| `tests/integration/trading/emergencyPolicy.test.ts` (real PostgreSQL, the real paper pipeline) | **6/6**, re-runnable on a used database. The cases: <ul><li>**No policy:** a kill switch writes POLICY_MISSING once per activation (again for a new activation) with a CRITICAL alert. Nothing closes, the stop stays at 98, and the stop still exits at 97.9.</li><li>**Records:** consecutive versions; a stale write is refused; a skipped version, an action outside the set, an update and a delete are all refused; the audit row is exact.</li><li>**CLOSE_ALL:** exits once at 100.7, with `EMERGENCY_EXIT` on the order, the position and the outcome.</li><li>**TIGHTEN_TO_BREAKEVEN:** on a drawdown halt it leaves a position below entry and moves one in profit to its entry. Another trader is untouched, and the tightened stop then exits.</li><li>**Several modes:** kill switch LEAVE plus drawdown CLOSE_ALL gives CLOSE_ALL.</li><li>**Unreadable state:** no action.</li><li>**Admin routes:** 403 and 401 for others; 422 for a partial policy, an unknown action or mode, a short note or a bad version; 409 for a stale write; 201 for version N+1.</li></ul> |
| `EmergencyPolicyScreen.test.tsx` | 3/3, on the real captured route output and the strict relay schemas. The confirmation must stay after the page re-reads the new version: this caught a real defect, the card being re-created, which was fixed. |
| `e2e/emergencyPolicy.spec.ts` (built app, stub backend on 4070 and web on 3170) | 2/2. |
| Contract pins | <ul><li>Catalogue: admin +2.</li><li>Relay: +1 read and +1 write.</li><li>Screen 47.</li><li>99 migrations (0000–0098): journal, target config, intake outbox, upgrade tests 0057, 0058, 0059, 0063 and 0064.</li></ul> |
