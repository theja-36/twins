# Phase 9, step 27: every live channel message typed (CL-01; TG-10 in part; 28 November 2026)

Found by the GR-16 re-verification:
- CL-01: "live messages are not typed as new signal, revision or cancel".
- TG-10: "live ambiguous messages are not queued for a person".

Branch `feat/p5-step27-live-message-types`, worktree `.claude/worktrees/p5-step27`, on top of step 26.

**Status:** repository only. No migration. Nothing is decided or changed by a type. Nothing deployed, nothing committed.

## 1. What it does

`packages/quant/src/messageTypes.ts` (`telegram-message-type-v1`) types each message by fixed rules. They use the same follow-up wording as the imported-history reconstruction (`followUpOf`).

| Type | When |
|---|---|
| REVISION | an edit of a stored message, or a reply that moves the entry or the stop of the call it answers |
| CANCEL | a reply that cancels its call |
| EXIT_UPDATE | a reply that exits, or books part of, its call |
| TARGET_UPDATE | a reply that changes its call's targets |
| PERFORMANCE_CLAIM | the channel's own result claim (recorded; it never decides an outcome) |
| NEW_SIGNAL | a complete parsed claim, not a reply with follow-up words |
| COMMENTARY | nothing of the above |
| UNCLASSIFIED, with its reason | <ul><li>an ambiguous parse;</li><li>an unsupported parse (a call on an underlying the parser does not read);</li><li>follow-up words that are not a reply (never linked by guess);</li><li>a claim that also carries follow-up words without being a reply.</li></ul> **Never defaulted to NEW_SIGNAL.** |

| Layer | Change |
|---|---|
| Store (`captureCoverageRows`, `typedPerSource`) | The newest 500 messages per channel in the window: originals AND edits, every capture method. For each, its first 1 000 characters, whether it is an edit, the message it replies to, and its latest stored parse. Read only when asked: the scheduler's alert pass reads no texts. |
| API (`GET /admin/operations/capture`) | Each channel gains `messageTypes`: the version, how many messages were typed, the count per type, and up to 10 UNCLASSIFIED messages with their reason and a 140-character excerpt. These are for a person to look at: read-only, with no action (TG-10 in part). |
| Operations → Providers | "What each channel posted, by type" and "Messages a person should look at", in the capture frame. |

## 2. Proof

| Suite | Result |
|---|---|
| `tests/unit/quant/messageTypes.test.ts` | 3/3. <ul><li>The labelled fixtures, at least 3 per class (30 in all), give a **diagonal confusion table**.</li><li>Every uncertain case is UNCLASSIFIED with its reason, never NEW_SIGNAL.</li><li>A deliberately mislabelled pair shows off the diagonal, so the table is not a tautology.</li></ul> The first run caught a real rule fault: a non-reply claim with cancel wording came out NEW_SIGNAL. It is now UNCLASSIFIED (`CLAIM_WITH_FOLLOW_UP_WORDING`). |
| `tests/integration/ops/captureCoverage.test.ts` (real PostgreSQL) | 5/5. On one channel the store returns these messages, each typed as labelled: <ul><li>a parsed call;</li><li>an ambiguous parse;</li><li>a cancelling reply;</li><li>an edit;</li><li>non-reply follow-up words;</li><li>a result claim;</li><li>commentary.</li></ul> The edit is typed but is not in the id sequence. The read is bounded to the newest messages, and absent unless asked for. |
| `tests/integration/api-contracts/r3OpsShapes.test.ts` | 16/16. The real route's output passes the strict relay schema. The seeded channel's 11 messages: 1 new call, 1 cancel, 1 revision, 1 unclassified (the ambiguous parse, listed for a person), 7 commentary. That output is the new `real.capture` fixture. |
| Frontend | Operations and relay: 41 files / 321 tests. Type-check and lint: clean. `operations.spec.ts` checks both new tables; the Providers tab is already in the axe and no-sideways-scroll test at every width. |

## 3. Still open

- **TG-10 stays PARTIAL.** A measured accuracy needs a HUMAN-labelled sample: the labeller and the sample size are the owner's choice (D-039). The fixtures here are engineering fixtures, not that sample.
- The review list is read-only. Recording a person's resolution of a live message would be a new write path, kept for that decision.
