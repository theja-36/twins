# Phase 9, step 35: the TG-10 pilot, prepared (28 November 2026)

The owner wrote on 28 November 2026:
- "I will be the primary labeller for the TG-10 pilot. Prepare the pilot for all 97 currently stored messages."
- "If a second authorised administrator is available, have them independently label the first 50 messages to measure inter-labeller agreement."
- "Use the seven message types plus UNSURE. Keep the pilot clearly marked as preliminary and do not treat its results as final accuracy evidence."
- "Do not deploy anything or apply migrations yet."

Branch `feat/p5-step35-pilot-prep`, worktree `.claude/worktrees/p5-step35`, on top of `e0868dd`.

**Status:**
- Repository only. Nothing deployed, and no migration applied outside throwaway test databases.
- `:3180` and the live database (90 migrations) are unchanged.
- **The labelling interface is ready, and becomes usable on `:3180` after the separately approved deployment of 0090–0097.**

## 1. What the pilot is

**Draw:** on Monitoring → Message labels, the **Prepare the TG-10 pilot** button draws:

| Field | Value | Meaning |
|---|---|---|
| `size` | 97 | |
| `seed` | `tg10-pilot-20261128` | |
| `days` | 30 | |
| `kind` | **PILOT** | Preliminary: its figures are never read as accuracy evidence, whatever their size. |
| `asOf` | **2026-11-28T08:54:00Z** | The window ends there, and only messages **stored** by then count. A later draw sees exactly the same messages. |
| `expect` | **97** | The server refuses the draw (409 `population_changed`, nothing stored) unless it finds exactly 97. |
| `agreementSet` | **50** | The first 50 messages in the sample's order. |

**Labellers:**
- **The owner labels all 97** (Label).
- **The second administrator** uses "Second labeller: first 50", which shows only messages 1–50 of the same order, blind and independent.
- The live system has **2 active administrators** (read-only count; no names).

**Labels:** the seven types (NEW_SIGNAL, REVISION, CANCEL, EXIT_UPDATE, TARGET_UPDATE, PERFORMANCE_CLAIM, COMMENTARY) plus UNSURE. UNCLASSIFIED is the rules' own abstention, never a label.

**Evaluation:**
- It carries `preliminary: true` and `enoughToRead: false`, and the screen shows "PILOT · PRELIMINARY … never read as accuracy evidence".
- The samples list marks the pilot the same way.
- Cohen's kappa is measured on the 50 messages both labelled.

## 2. The pin, checked against the live data (read-only, 28 Nov)

The window "30 days before 08:54:00 UTC, stored by then" holds **exactly 97** messages with text. That is every stored message with text, from 3 channels (50 / 27 / 20); the newest was stored at 08:46 UTC.

The committed rules type them as:

| What the rules said | Messages |
|---|---|
| COMMENTARY | 46 |
| UNCLASSIFIED | 23, all follow-up wording that is not a reply |
| NEW_SIGNAL | 18 |
| PERFORMANCE_CLAIM | 6 |
| REVISION | 4 |

The same seed gives the same order whatever the input order.

## 3. Changes

| Layer | Change |
|---|---|
| Migration 0096 (**amended**; it has only ever been applied to throwaway test databases) | `telegram_label_samples` gains: <ul><li>`kind` (PILOT or EVALUATION);</li><li>`as_of` (it must equal the window's end);</li><li>`expected` (it must equal the number drawn);</li><li>`agreement_set` (no more than the number drawn).</li></ul> |
| Store | <ul><li>`labelPopulation({ storedBy })`.</li><li>`createLabelSample({ kind, asOf, expected, agreementSet })`.</li><li>`nextToLabel(…, agreementOnly)`, with `inAgreementSet` on each message.</li></ul> |
| API | <ul><li>POST samples takes `kind`, `asOf` (an ISO time in the last 365 days, not in the future), `expect` and `agreementSet`.</li><li>GET next takes `?set=agreement`.</li><li>The evaluation is preliminary for a PILOT.</li></ul> |
| `labelling.ts` | `evaluateLabels(…, { preliminary })`: never evidence, while the figures themselves stay the same. |
| Screen | <ul><li>The pilot card and button.</li><li>The PILOT badge.</li><li>"Second labeller: first N".</li><li>"Message n of N" while labelling.</li><li>The preliminary banner on the evaluation, in place of the sample-size note.</li></ul> |

## 4. Proof

| Suite | Result |
|---|---|
| `tests/integration/telegram/messageLabels.test.ts` (real PostgreSQL, a fresh database with the amended 0096) | 3/3. The new pilot case: <ul><li>12 messages stored before the pin; one sent before it but stored after; one after it.</li><li>`expect: 13` is refused 409 with "expected: 13, found: 12", and nothing is drawn.</li><li>A bad kind, a future `asOf`, a malformed `asOf` and an oversized agreement set each get 422.</li><li>The draw takes exactly the 12, marked PILOT and pinned. Drawn again, it gives the same ids in the same order.</li><li>The second labeller's `?set=agreement` serves positions 1–5 only and then stops; the full sample continues at 6.</li><li>The evaluation has `preliminary: true`, `enoughToRead: false`, and kappa over the 5.</li></ul> |
| `tests/unit/quant/labelling.test.ts` | 6/6. A 100-label pilot is still not evidence. |
| `MessageLabelsScreen.test.tsx` | 7/7: <ul><li>the button posts exactly the owner's pilot;</li><li>a changed window refuses the draw with the counts;</li><li>once drawn, the pilot is not offered again;</li><li>the agreement-set mode reads `?set=agreement`;</li><li>the preliminary banner shows.</li></ul> |
| Root and frontend suites | Root unit 5 593 / 5 593. Frontend 872 / 872. Telegram and database integration 319 / 319. Browser `messageLabels` and `routeAccess` 6 / 6. Type-check and lint clean. |

## 5. When it can be used

After the owner's explicit yes to the deploy of 0090–0097 and the new code (a verified backup first; delivery report §10), on `:3180`:
1. Open Monitoring → Message labels and press **Prepare the TG-10 pilot**.
2. The owner presses **Label** and labels all 97.
3. The second administrator presses **Second labeller: first 50**.
4. Evaluate (preliminary).

If a message is deleted, or a late-stored message somehow falls inside the pin before then, the draw is refused rather than drawn differently.
