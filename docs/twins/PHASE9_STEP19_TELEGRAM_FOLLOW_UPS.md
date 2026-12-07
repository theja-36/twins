# Phase 9, step 19: channel replies that end a call (TG-06, SC-01; 27 November 2026)

Found by the GR-16 re-verification (rows TG-06, TG-08 and SC-01).

Branch `feat/p5-step19-telegram-follow-ups`, worktree `.claude/worktrees/p5-step19`, on top of step 18.

**Status:**
- Repository only. No migration. The new cycle is **OFF by default**.
- Nothing deployed, nothing committed. The capture client on :3180 is unchanged.

## 1. What it does

| Layer | Change |
|---|---|
| Capture client (`services/telegram-capture/twins_capture/mapping.py`) | A message that replies to another message **of the same chat** now carries `replyTo: { messageId }`, the server id. <ul><li>TDLib's current shape (`reply_to: messageReplyToMessage`) and the older one (`reply_to_message_id`, `reply_in_chat_id`) are both read.</li><li>A reply quoting another chat, a local id or a story is not taken.</li><li>Nothing else of the replied-to message is taken.</li></ul> |
| API ingest validation (`apps/api/src/internalIngestValidation.ts`) | `replyTo` is accepted only as `{ messageId }`: a positive integer, earlier than the message itself. It is stored in the message's raw payload. |
| Store (`listFollowUpReplies`) | Replies whose PARENT, matched by its plain id within the same channel (so an edited parent still matches), has a claim with an ACTIVE Telegram candidate. |
| Worker cycle (`services/worker/src/telegramFollowUps.ts`, `telegram-follow-up-v1`) | Classifies each reply by the fixed wording the signal-history reconstruction uses (`followUpOf`). <ul><li>A CANCELLATION, an EXIT, or an entry, stop or target change WITHDRAWS the candidate. The reason names the reply, and the lifecycle trigger audits it.</li><li>A partial booking, a result claim or chatter changes nothing.</li><li>TWINS never adopts the new levels by itself.</li></ul> `TWINS_TELEGRAM_FOLLOWUPS_ENABLED` = `true` or `false`, strict, default off. |
| With step 18 | Once the candidate is withdrawn, the decision cycle cancels a PENDING decision on it and invalidates an APPROVED, unopened one. An open position is managed by its own stop. |

## 2. Proof

All synthetic, on throwaway databases.

| Suite | Result |
|---|---|
| Capture client (`tests/test_core.py`, Python) | 42/42, with the new reply cases: current and old TDLib shapes kept; another chat, a local id, a story and no reply not kept |
| `tests/unit/telegram/replyTo.test.ts` | Accepts an earlier same-chat id. Refuses 0, negative, fractional, string, the message's own or a later id, extra keys and wrong shapes. |
| `tests/integration/telegram/followUps.test.ts` (real PostgreSQL; the candidate comes from the real Telegram candidate cycle) | 8/8: <ul><li>off: nothing changes;</li><li>a cancellation, an exit, a stop change and a target change each withdraw once, naming the reply;</li><li>a partial booking, a result claim and chatter are ignored;</li><li>a reply in another channel, or to a message without a candidate, touches nothing;</li><li>a reply to an EDITED call still finds it.</li></ul> |
| Capture and data-platform unit suites | 46/46 with the new test |

## 3. For the owner

- **Switching it on** (`TWINS_TELEGRAM_FOLLOWUPS_ENABLED=true`) changes what traders see: a channel's cancel or exit reply withdraws the call. It needs your yes at deploy, together with the capture client change.
- **Not matched by guess:** a follow-up that is NOT a reply (for example a new message saying "cancel the NIFTY call") is not linked. Linking it would need a matching rule you approve.
