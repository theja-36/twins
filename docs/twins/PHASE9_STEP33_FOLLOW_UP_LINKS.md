# Phase 9, step 33: every channel reply linked to its claim (TG-08, 28 November 2026)

Row TG-08 said: "A live follow-up is not yet stored as a linked revision of the claim, and an unlinked follow-up (not a reply) is not matched by guess."

Branch `feat/p5-step33-follow-up-links`, worktree `.claude/worktrees/p5-step33`, on top of step 32 (faac9f9).

**Status:**
- Repository only. Migration **0097** was applied only to throwaway test databases.
- The live database is unchanged at 90 migrations, and `:3180` is unchanged.
- The follow-up cycle stays OFF by default (`TWINS_TELEGRAM_FOLLOWUPS_ENABLED`). Switching it on is the owner's decision.

## 1. What changed

The follow-up cycle (step 19) still withdraws a call TWINS is evaluating when the channel's reply cancels it, exits it, or changes its entry, stop or targets. Now it also records **every reply to a stored claim once**, as a link in `telegram_follow_up_links` (migration 0097, append-only, one per reply and policy version).

| Field | Content |
|---|---|
| Reply and parent | The reply, and the parent message it answers (matched in the same channel by its plain id, so an edited parent still matches). |
| Claim and candidate | The parent's claim, and that claim's newest Telegram candidate (or none). |
| `relation` | The fixed wording's reading: ENTRY_UPDATE, STOP_UPDATE, TARGET_UPDATE, PARTIAL_BOOKING, EXIT, CANCELLATION, OUTCOME_CLAIM, or NONE (a reply with no follow-up wording). |
| `value` | The levels the wording names, as it reads them (for example `{ stop: 110 }` or `{ fraction: 0.5 }`). TWINS never adopts them. |
| `effect` | WITHDREW_CANDIDATE, or NO_CHANGE: a partial booking, a result claim, chatter, a reply to a claim whose candidate is already withdrawn, or a claim with no candidate. |

**Crash safety:** a reply that withdrew its candidate on a run that stopped before the link was written is recognised from the withdrawal's recorded reason, and is linked as WITHDREW_CANDIDATE.

**A message that is not a reply is never linked.** It cannot be tied to a claim without guessing. Step 27 already lists such a message as UNCLASSIFIED (`FOLLOW_UP_NOT_A_REPLY`) for a person, so an unlinkable message stays explicit.

**Store reads:** `listFollowUpLinks` by claim or by candidate, in the order the replies were posted. No screen shows the links yet. They sit on the claim's record for any later view, such as the signal history or the opportunity detail.

## 2. Proof

| Suite | Result |
|---|---|
| `tests/integration/telegram/followUps.test.ts` (real PostgreSQL, the real Telegram candidate cycle) | 11/11. The 8 step 19 cases are unchanged in meaning (`examined` and `withdrawn` as before). The 3 new cases: <ul><li>A stop change (`Trail SL to 110`) withdraws and is linked WITHDREW_CANDIDATE with `{ stop: 110 }`. The later replies "Target 1 hit", "Book half now" and "nice move" are linked NO_CHANGE as OUTCOME_CLAIM, PARTIAL_BOOKING (`{ fraction: 0.5 }`) and NONE, all on one claim and in posting order. They are linked once, and the rows refuse update and delete.</li><li>A cancel message that is not a reply is never linked. A reply to a claim with no candidate is linked with candidate none.</li><li>Crash safety, as above.</li></ul> |
| Migration pins | 98 migrations (0000–0097): journal, upgrade tests 0057, 0058, 0059, 0063 and 0064, target config, intake outbox. |
