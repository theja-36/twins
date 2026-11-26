# R5 Telegram intelligence report

> **Superseded in part (2026-11-16).** The R5 scope-completion pass built what this report lists as missing. The current status, evidence and remaining blockers are in `R5_FINAL_CLOSURE_REPORT.md`; where the two differ, that report is correct. The description of what existed before R5 is unchanged.

**Status: no new Telegram capability was built in R5.** This is the largest gap against the R5 brief. What exists was built in earlier stages and was not changed; what the brief adds is listed below as not built.

## 1. What exists (earlier stages, unchanged)

| Capability | Where | Scope |
|---|---|---|
| Live capture, webhook intake, durable outbox, edits and duplicate updates | `services/telegram-capture`, `packages/ingestion` | platform |
| Deterministic parser v1–v3 (no language model), options claims | `packages/signals` | platform |
| Idempotent, resumable import of a historical archive | `packages/historical/src/importer.ts`, `scripts/ops/historical-import.ts` | platform, owner-run |
| Outcome labelling against pre-exported bars (`outcome-eval-v1`) | `packages/historical/src/outcomes` | platform, owner-run |
| Source scorecards, trust tiers, pattern training with an embargo | `packages/historical` | platform, owner-run |
| Read API: channel overview, funnel, claims, scorecards, historical cases | `apps/api/src/telegramIntelApi.ts` | shared |

How the existing outcome labels relate to the classes in the brief:

| Brief | Existing label | Note |
|---|---|---|
| TARGET_1/2/3_HIT | WIN_T1 / WIN_T2 / WIN_T3 | the highest target before the stop |
| STOPLOSS_HIT | LOSS_SL | |
| EXPIRED | EXPIRED_NO_ENTRY, NO_ENTRY | |
| TIME_EXIT | EXPIRED_AFTER_ENTRY | entered; neither stop nor target before the validity end |
| UNVERIFIABLE | UNVERIFIABLE (with a reason code) | never counted as a win or a loss |
| AMBIGUOUS | UNVERIFIABLE with an intrabar reason, under the default policy | not a separate class |
| PARTIAL_PROFIT, BREAKEVEN, CANCELLED | **none** | not modelled |

Known limits of the existing pipeline (from the 2026-11 audit, still true):
- parser accuracy has **never been measured on a labelled real set**;
- no archive has been imported from this tree, so there are no real labels, scorecards or patterns;
- labels are price touches: no spread, slippage or charges.

## 2. Not built in R5

| Brief requirement | State |
|---|---|
| Per-user historical import (a user's own channel export, kept private) | not built |
| Reconstruction states (PARSED … OUTCOME_VERIFIED) with a confidence | not built |
| Linking an original signal to its entry, stop, target, partial-booking, exit and cancellation messages | not built (edits of one message are handled; follow-up messages are not linked) |
| Realistic outcome replay (first eligible entry, spread, slippage, liquidity, charges, partial exits) | not built |
| Channel-level and strategy-level performance net of costs | not built |
| Telegram intelligence screen | not built; the existing Research screen shows the shared channel data |

A first version of the tables for this was drafted and then **removed from migration 0066**, so the schema holds only what is implemented.

## 3. Why, and what it needs

The stage's capacity went to the backtesting spine, which had no code and blocks everything quantitative. Telegram reconstruction is the next piece and can now reuse that spine:

1. A private signal-set store (owner-only, immutable), with the import of a Telegram export or a structured file.
2. Reconstruction: reuse the existing parser; add relationship linking and the explicit states; ambiguous signals stay non-executable.
3. Outcome replay as a strategy family in the backtest engine ("signal replay"): each reconstructed signal becomes an order the existing execution model fills, so charges, slippage, gaps and intrabar ambiguity apply exactly as for any strategy, and channel performance gets the same statistics and validation.
4. A labelled sample to measure reconstruction accuracy.

## 4. Data needed

- A historical export from each authorised channel (with the right to use it).
- Intraday bars for the instruments those signals name, for the same period; for option signals, option premium history.
- A hand-labelled sample of a few hundred messages.

**No reconstruction accuracy, outcome accuracy or channel performance is reported, because none was measured.**
