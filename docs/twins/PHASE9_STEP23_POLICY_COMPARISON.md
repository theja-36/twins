# Phase 9, step 23: the source's plan against TWINS's own management, on the same cases (SV-07, OL-06; 27 November 2026)

Found by the GR-16 re-verification:
- SV-07: "a side-by-side TWINS-policy evaluation on the same cases is not built".
- OL-06: "source vs fixed-TWINS vs adaptive policies on the same cases is not built".

Branch `feat/p5-step23-policy-comparison`, worktree `.claude/worktrees/p5-step23`, on top of step 22.

**Status:**
- Repository only. No migration.
- No change to paper trading, sizing, management or any policy default. The replay of the source's plan is byte-identical: same outcomes, same checksum.
- Nothing deployed, nothing committed.

## 1. What it does

The signal replay (`signal-replay-v1`) takes a management **policy** (`replay-policy-v1`). Everything else is the same for both policies:
- the entry rules;
- the levels;
- the bars;
- the fee schedule;
- slippage and spread;
- sizing;
- the holding horizon and the session square-off.

| Policy | Management |
|---|---|
| `SOURCE` (the default; the replay exactly as before) | <ul><li>The position is split equally across the stated targets.</li><li>The channel's linked follow-ups are applied.</li></ul> |
| `TWINS_FIXED` | The management TWINS applies to a paper position today: `packages/execution/src/position.ts` `DEFAULT_RULES_BASE`, `position-rules-v1`. The rules are mirrored, and a test fails if the two ever differ. <ul><li>The exit ladder is cumulative on the initial lots: 0.5 at the first target (whole lots, rounded down), and the last target exits the rest.</li><li>After the first rung, the stop moves to the entry fill (breakeven).</li><li>Once a bar closes one initial risk or more in favour, the stop trails one risk behind that close.</li><li>Each move only tightens, and takes effect from the **next** bar.</li><li>Before the entry, a cancellation, exit, or entry, stop or target change withdraws the call (`telegram-follow-up-v1`). After the entry, the channel's instructions are not followed.</li></ul> |

**`comparePolicies`** runs both policies on the same signals:
- Only the cases **both** can score are compared. The rest are excluded, counted with their reasons.
- Ambiguous paths (a stop and a target in one bar) are counted apart for each policy.
- The report shows trades, wins, win rate, mean R, net P&L after costs (exact decimals), the outcome counts, and the outcome transitions ("TARGET_2_HIT->TARGET_1_HIT"). Up to 50 differing cases are listed.
- **No winner is declared.**

| Layer | Change |
|---|---|
| Quant service | Every SIGNAL_REPLAY run also stores `summary.policyComparison`. The run's result and checksum stay the source plan's own. |
| Telegram intelligence → a replay's result | A "the source's plan against TWINS's own management" table. <ul><li>The outcomes that changed are named.</li><li>A replay recorded before step 23 says it has none.</li></ul> |

**Not modelled for `TWINS_FIXED`:**
- the stop-loss validator's refusal of a move (moves are taken as valid);
- the monitor's per-observation timing (bars stand in for price observations).

**OL-06's third policy, adaptive management, is not built** (EX-06: TWINS has no adaptive management).

## 2. Proof

| Suite | Result |
|---|---|
| `tests/unit/quant/policyComparison.test.ts` (hand-made FIXTURE bars) | 9/9: <ul><li>breakeven then the 1R trail against the source's target 2;</li><li>the trail alone gives BREAKEVEN;</li><li>a move counts from the next bar (the triggering bar still stops at 95);</li><li>the cumulative ladder (4 lots, 3 targets: 2 + 2; the target reached is still target 3); one lot is not split;</li><li>follow-ups: a target change before the entry is CANCELLED (withdrawn); a stop change after it is not followed;</li><li>`SOURCE` equals no policy (same checksum), and `TWINS_FIXED` is a labelled, different result;</li><li>the comparison uses identical cases, excludes `STOP_NOT_STATED`, counts the transitions and declares no winner;</li><li>an ambiguous bar is counted for its policy only;</li><li>parity with `position.ts`.</li></ul> **Negative control:** with the trail and the withdrawal switched off, 3 tests fail; the file was restored byte-identical. |
| Quant unit (13 files) | 165/165, including `r5SignalReplay` with its literal prices and charges, unchanged |
| `tests/integration/quant/r5Intelligence.test.ts` (real PostgreSQL, the real worker path) | 28/28. <ul><li>The stored `policyComparison` equals the pure engine's.</li><li>Cases plus excluded equal the replayed signals.</li><li>The stored checksum is still the source plan's.</li></ul> The re-captured browser fixture `r5b.signals.sample.json` shows 18 identical cases (1 excluded, low confidence). On that synthetic history no outcome changes. |
| Frontend | <ul><li>`quantIntel.test.tsx`: 21/21 (the table from the real capture; a changed outcome named; none recorded).</li><li>`src/bff` and `src/components/quant`: 42 files / 327 tests.</li><li>Type-check and lint: clean.</li></ul> |

## 3. For the owner

- **Which policy is better is not decided here.** A comparison on a channel's real history is evidence for a person. Nothing changes TWINS's management by itself.
- An adaptive policy would need the management policy EX-06 describes.

## 4. A fix to step 22, found by step 22's own full regression (carried in this branch)

**What failed.** The step 22 integration run on a fresh database gave 2 003 passed and 1 failed: `r3OpsShapes.test.ts`, "the sections carry the facts…".

**Root cause.**
- `GET /admin/operations/capture` listed the 50 most recently active channels.
- Late in a full suite the shared test database holds more than 50 channels with newer messages, so the seeded channel with its gap was not listed.
- In production the same ordering could hide a channel with a gap behind 50 quiet, busier ones.

**Fix.**
- The route now reads the 200 most recently active channels and lists 50 with **problems first** (`problemsFirst`): GAPS_AND_DELAYED, GAPS, DELAYED, NOTHING_STORED, NOT_CHECKABLE, then OK. Within one state, the most recently active comes first.
- The contract test's seeded channel also carries a message seconds old.

**Reproduced and verified** on the same throwaway database after adding 60 recently active synthetic channels (70 recent in all):
- the step 22 tree fails, 15/16;
- this tree passes, 16/16.

Unit: the order test in `captureCoverage.test.ts` (10/10). The Operations fixture (`real.capture`) was re-captured: 9 live messages. The frontend Operations and relay tests pass, 41 files / 321 tests.
