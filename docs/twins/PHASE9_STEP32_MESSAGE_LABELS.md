# Phase 9, step 32: the human-labelled accuracy check (TG-10, 28 November 2026)

The owner asked on 28 November 2026: "For TG-10, prepare a human-labelled accuracy evaluation workflow and tell me exactly what sample and labelling decision you need."

Branch `feat/p5-step32-message-labels`, worktree `.claude/worktrees/p5-step32`, on top of step 31 (0689167).

**Status:**
- Repository only. Migration **0096** was applied only to throwaway test databases.
- The live database is unchanged at 90 migrations, and `:3180` is unchanged.
- **TG-10 is BLOCKED — OWNER DECISION REQUIRED (D-039).** The workflow is built and tested. A measured accuracy needs the owner's sample and labelling decision (section 4), and then a person's labels.

## 1. The workflow (Monitoring → Message labels, `/admin/message-labels`, administrators only)

1. **Draw a sample** (`label-sample-v1`). Choose how many messages (10–2,000), from how many days (1–90), and a seed.
   - The sample is **stratified by the type the rules gave**, with proportional allocation, so it has the window's own mix and its plain accuracy estimates the window's.
   - Inside each type the order is `sha256(seed:messageId)`. The same seed over the same messages draws the same sample in the same order, so nobody picks which messages are labelled.
2. **Label blind.** The screen shows one message at a time: its text, channel, time, and whether it is an edit or a reply. It **never shows what the rules said**. The labeller picks one of:

   | Choice on screen | Label |
   |---|---|
   | A new call | NEW_SIGNAL |
   | Changes a call (entry, stop, or an edit) | REVISION |
   | Cancels a call | CANCEL |
   | Exits or books part of a call | EXIT_UPDATE |
   | Changes the targets | TARGET_UPDATE |
   | Claims a result | PERFORMANCE_CLAIM |
   | Commentary, no call | COMMENTARY |
   | I cannot tell | UNSURE |

   UNCLASSIFIED is the rules' own abstention, never a person's label. A note is optional. One label per person and message; a second is DUPLICATE and the first stands. Labels are never changed: a correction is a new sample.
3. **Evaluate** (`label-evaluation-v1`):

   | Figure | Meaning |
   |---|---|
   | Reference label | One labeller: theirs. Two or more: the majority. A tie is "disagreed" and left out; UNSURE is left out. Both are counted. |
   | Agreement | Rules equal the person, over every referenced message. The rules' UNCLASSIFIED is never right. |
   | Typed accuracy | The same, over the messages the rules did type, shown beside the **abstention** rate (the share the rules sent to a person). |
   | Per type | Support, precision and recall. |
   | Confusion table | Rows: the person. Columns: the rules. |
   | Inter-labeller | Raw agreement and **Cohen's kappa** of the first two labellers. |

   Every rate carries its Wilson 95% interval. Labellers appear as pseudonyms (L1, L2). Below **100** referenced messages the figures are shown, but not read as evidence.

**Storage** (migration 0096, additive, two new tables):
- `telegram_label_samples` and `telegram_message_labels`.
- Append-only: no update, delete or truncate.
- A trigger refuses a label for a message outside its sample, and a unique key allows one label per person and message.
- No row-level security: platform data, like `telegram_messages`.

**API:** five administrator routes under `/admin/message-labels` (catalogue: admin +5). Two of them are browser writes (draw, label), relayed through strict body schemas.

## 2. Proof

| Suite | Result |
|---|---|
| `tests/unit/quant/labelling.test.ts` | 6/6, hand-calculated: <ul><li>proportional allocation (10 messages, 5 drawn: 3 / 2 / 0 by largest remainder);</li><li>seed reproducibility, independent of input order;</li><li>agreement 2 of 4 (interval 0.150–0.850, checked independently);</li><li>typed accuracy 2 of 3, abstention 1 of 4;</li><li>per-type precision and recall, and the confusion table;</li><li>Cohen's kappa (0.5 − 0.25)/0.75 = 0.333333;</li><li>the 100-message minimum.</li></ul> |
| `tests/integration/telegram/messageLabels.test.ts` (real PostgreSQL) | 2/2: <ul><li>A trader gets 403 and no session gets 401; invalid bodies get 422.</li><li>Twenty synthetic messages (12 commentary, 4 cancel replies, 4 edits) give a stratified 10 (6/2/2), and the same seed gives the same ids in the same order.</li><li>The next message carries no rule result, and is served in the sample's own order.</li><li>A second label is DUPLICATE; a message outside the sample, or UNCLASSIFIED as a label, gets 422.</li><li>The evaluation over two labellers works, with pseudonyms only.</li><li>The tables are append-only, and an empty window gets 409 with nothing stored.</li></ul> |
| API contracts, `tests/unit/api`, security | 44 files, 435/435. The routes are in the live route table, and the admin write lists are updated. |
| `MessageLabelsScreen.test.tsx` | 4/4 over the real captured output: <ul><li>blind labelling posts exactly `{messageId, label, note}`;</li><li>drawing posts the owner's size, days and seed;</li><li>an empty window explains itself;</li><li>the evaluation shows its interval and the "not read as evidence" note.</li></ul> |
| Frontend `src/bff`, `src/nav`, `src/components/ops` | Relay and allow-list 304/304. Registry and access 319 together with the relay. Ops 17/17. |
| Browser (Chrome, 3170/4070) | `messageLabels.spec.ts` with `routeAccess` and `operations`: 25/25. <ul><li>An administrator labels blind and reads the evaluation.</li><li>A trader is refused the screen and the relay.</li></ul> |

## 3. What the live system holds today (read-only, 28 Nov 2026)

| Measure | Value |
|---|---|
| Stored live messages with text | 96 in total: 65 in the last 7 days, 96 in the last 30 |
| Date span | 16 to 28 Nov 2026 |
| Channels | 3 |

So a sample above 96 cannot be drawn yet, and 96 is below the 100-message minimum for reading a figure.

## 4. BLOCKED — OWNER DECISION REQUIRED: what I need from you

1. **Sample.**
   - **Recommended:** 300 messages, from the last 30 days, all channels, seed `tg10-<date you draw it>`. At 300, the 95% interval is about ±3.4 points if the rules agree 90% of the time, and about ±5.7 points at 50%. At 100 it is about ±5.9 and ±9.8.
   - The capture holds 96 messages, so either:
     - (a) **wait** until about 300 are stored (at today's rate, roughly four more weeks); or
     - (b) **label all 96 now as a pilot**: the figures are shown but not read as evidence, then draw the 300 later with a new seed.
2. **Labeller.**
   - **Recommended:** you (or one administrator you name) label the whole sample.
   - A **second administrator** labels the first 50 messages of the same sample, for an agreement check (kappa).
   - Labelling is blind; expect about 10–15 seconds per message.
3. **Taxonomy.** Confirm the seven types and UNSURE in section 1 as the labels. A change to the types would be a new version of both the rules and the labels.
4. **Deployment.** Migration 0096, together with 0091–0095, must be applied to the live database (your explicit yes and a verified backup first) before labelling can start on `:3180`.

## 5. Owner decision, 28 Nov 2026 (in this session): "Pilot all 96 now"

**The sample is decided (D-039, part 1):**
- A **pilot of every stored live message with text** from the last 30 days.
- It is drawn on the Message labels screen with **messages 2,000, days 30, seed `tg10-pilot-20261128`**. The size only caps the draw: every stored message is drawn.
- Its figures are **shown, not read as evidence**: the pilot is under the 100-message minimum.
- The 300-message sample follows later, with a new seed, once the capture holds that many.

**Preview of that draw** (read-only, 08:54 UTC; the committed rules and sampler over an exported copy, deleted afterwards; counts only):

| What the rules said | Messages |
|---|---|
| COMMENTARY | 46 |
| UNCLASSIFIED | 23, all `FOLLOW_UP_NOT_A_REPLY` |
| NEW_SIGNAL | 18 |
| PERFORMANCE_CLAIM | 6 |
| REVISION | 4 |
| **Total** | **97** (one more than the morning count), from 3 channels (50 / 27 / 20) |

The draw takes all 97, and the same seed gives the same order whatever the input order. The rules sent about 24% of the messages to a person, which is what the pilot measures against.

**Still needed before labelling can start:**
1. **The deploy.** 0096 needs 0090–0095 first, so the pilot needs the full deploy of 0090–0097 and the new code to `:3180`: your explicit yes, and a verified backup (delivery report §10). Nothing has been deployed.
2. **The labeller.** You, or one administrator you name. Optionally a second administrator on the first 50.
3. **The taxonomy:** confirm the seven types and UNSURE (section 1).
