# Signal history: import, evaluate, learn, find independent opportunities (5 Dec 2026)

Owner request: "Import 1 year / 2 years of data from the Telegram signal channels, decode those signals, learn how successful trades are generated, find independent opportunities, and send signals to traders."

Financial risk policy impact: NO CHANGE. Nothing here places, sizes, approves or releases a trade. Imported history never becomes a live signal.

## The flow

| Step | Who | What happens | Where |
|---|---|---|---|
| 1. Import | Administrator | `POST /admin/signal-history/imports { channelId, days ≤ 730 }` for a verified SIGNAL channel. Refused when the owner's Telegram account is not signed in to the capture client. | `apps/api/src/signalHistoryApi.ts` |
| | Capture client | Every 30 s it reads up to 10 pages of 50 messages (1 s apart) from TWINS' cursor and posts them to `POST /internal/capture/archive`. A flood-wait parks the job until Telegram's wait ends, then it resumes from the cursor. | `services/telegram-capture/twins_capture/control.py` (`ARCHIVE`), `history.py` (`read_archive_page`) |
| | API | Stores each page in the existing `historical_*` archive tables (hash-chained, append-only). It is never written to `telegram_messages` or the outbox. A message read twice is a duplicate; a changed text becomes a revision. | `packages/historical/src/telegramArchive.ts` |
| 2. Decode and evaluate | Administrator | `POST /admin/signal-history/evaluate`. The existing reconstruction (parser, cancels, exits, claims, duplicates, late edits) decodes the calls. The existing outcome evaluator scores them on stored price bars. A call without data WAITS and names the series it needs. | `packages/quant/src/signalLearning.ts` |
| | Market data | `POST …/market-data/fetch`: only the feed owner, through their ONE read-only Kite connection, for index bars (NIFTY, BANKNIFTY, SENSEX). `POST …/market-data/upload`: a `twins-historical-bars-v1` file (equity bars and expired option premiums). | `signalLearningService.ts` |
| | Results | `GET /admin/signal-history/performance`: win rate (Wilson 95%), expectancy (net of 0.05R per trade), profit factor, fill rate, sample size and reliability, overall and per channel, instrument type, setup, time of day, reward:risk, holding time, direction and underlying. | |
| 3. Learn | Administrator | `POST /admin/signal-history/learning/run` stores a new rule-set version. Its state is PROPOSED. | `learnRules` |
| | Platform owner | `POST …/learning/rule-sets/:id/activate { note }`. Only a set with at least one VALIDATED rule can be activated; the previous active set is retired. | |
| 4. Independent opportunities | Scanner | Each scan reads the ACTIVE set's VALIDATED rules. A setup that matches one gets +15 rank points (factor `LEARNED_RULE`) and carries the rule as `learned_rule` evidence. With `require`, only matched setups are proposed. The candidate is an ordinary INDEPENDENT candidate: research, stop-loss validation, risk, the release gate (auto-release at score ≥ 75) and each trader's own rules all apply unchanged. | `packages/opportunity/src/learnedRules.ts`, `scan.ts`, `cycle.ts` |

## The channel's track record and measured playbook (TR-01, 5 Dec 2026)

Research reads a live channel's trust through `source-intelligence-v1`, keyed by the LIVE channel identifier (`tg_chat_<chat id>`). Before TR-01 the evaluation above never reached it, so a live channel stayed "unknown" whatever history was imported.

| Step | Who | What happens | Where |
|---|---|---|---|
| Track record | Automatic after every `POST …/evaluate`; manual `POST …/track-records/rebuild { channel? }` (administrator) | The existing outcome evaluator labels the channel's archive batches on the stored series (a batch mixed with another channel is skipped and reported). The archive label `telegram:<chat id>` is then linked to the live identifier of the same chat id, as an append-only ALIAS_LINK with its reason. Finally the existing scorecard, trust tier and pattern library are rebuilt as of the start of the UTC day. A live signal reads only a scorecard as of an earlier instant, so only calls resolved before it count. Fewer than 30 evaluable calls stay UNKNOWN (a caution; held at the release gate). Audited: `SIGNAL_HISTORY_TRACK_RECORD_BUILT` / `_FAILED`. | `packages/quant/src/channelTrackRecord.ts`, `apps/api/src/signalHistoryApi.ts` |
| Read | Administrator | `GET …/track-records`: per channel, the tier and sample research resolves now, the last build, the playbook in use, and whether a measured playbook could be activated (and why not). | Signal history page, "Channel track records" |
| Measured playbook | Platform owner only, never automatic | `POST …/track-records/playbook { channel, expectedVersion, idempotencyKey, note }`. The channel's style is described on its oldest 30% of evaluated calls and evaluated out of sample on every later call, net of 0.05R. It then goes through the existing owner activation (`transitionVersion` to ACTIVE: at least 30 resolved calls and no drift; the 0043 guard checks again). A stale `expectedVersion` writes nothing (409 `stale_version`). A repeated key replays the first result. Audited: `SIGNAL_HISTORY_PLAYBOOK_ACTIVATED`. From then on the channel's signal strength includes the strategy component. | same |

Proved by `tests/integration/e2e/pipelineAgents.test.ts` stage 10, on the production path only: a 70-call history reached tier A and, once the owner used its playbook, its next live call scored 77.1 and was released automatically; an 8-call history stayed UNKNOWN, its playbook was refused, and its identical call was held at 73.

## Learning method and its safeguards (`signal-rule-learning-v1`)

- **Features.** Candidate rules combine 1 to 3 features that both the history and the scanner compute the same way (`learned-rule-features-v1`):
  - direction (BULLISH or BEARISH on the underlying)
  - entry style (breakout, pullback, level)
  - IST session bucket
  - reward:risk bucket
  - underlying
- **Data used.** Only traded calls (the entry was reached) are learned from, net of costs.
- **Chronological holdout.** The oldest 70% of calls train the rules; the newest 30% are a holdout the learner never sees. A training call still open when the holdout starts is dropped (embargo).
- **Training gates.** A rule must pass all of these on the training calls:
  - at least 30 training trades
  - expectancy of at least 0.1R
  - a one-sided lower bound above 0 (t = 1.645)
  - a positive expectancy in at least 2 of the 3 walk-forward folds
- **Holdout gates.** A rule must then pass all of these on the holdout:
  - at least 15 trades
  - a positive expectancy
  - at least half of the training expectancy
- **Rejected rules** are kept with their reasons:
  - `TRAIN_EXPECTANCY_BELOW_MINIMUM`
  - `TRAIN_LOWER_BOUND_NOT_POSITIVE`
  - `WALK_FORWARD_INCONSISTENT`
  - `HOLDOUT_SAMPLE_BELOW_MINIMUM`
  - `HOLDOUT_EXPECTANCY_NOT_POSITIVE`
  - `HOLDOUT_DEGRADED`
- **Safeguards cannot be switched off.** The thresholds can be tightened but never loosened below these floors: 20 training trades, 10 holdout trades and a 20% holdout.
- **Versioning.** Rule sets are versioned and hashed, and their rules are append-only. Re-learning unchanged history returns the existing set. Nothing reaches the scanner until the platform owner activates a set.
- **Interpretation.** These figures are a historical association only. They do not forecast future results.

## Switches and schedules

| Switch | Default | Note |
|---|---|---|
| `TWINS_OPPORTUNITY_LEARNED_RULES` (`off` / `boost` / `require`) | `boost` | Provider-free. It has no effect until a rule set is activated. |
| `OPPORTUNITY_SCANNER` in `switches.env` (AI-03) | `on` (since 5 Dec 2026, owner request) | Provider-free: the scan reads only the owner feed's stored bars. It is idle without market data: with no `FEED_OWNER` nothing is enqueued, and until the feed owner signs in to Kite that morning (tokens end at 06:00 IST, `TWINS_OWNER_FEED_SCHEDULE=on`) the bars are stale and every series is skipped. Schedule: `opportunity_cycle_enqueue`, `*/15 3-10 * * 1-5`. |
| `TWINS_CAPTURE_MAX_ARCHIVE_PER_DAY` | 200,000 messages | The archive endpoint's own daily cap, separate from the live and history caps. |

The import, the evaluation, the learning and the activation run when an administrator triggers them. There is no timer.

## What needs the owner

1. **Telegram.** The owner's account must be signed in to the capture client (`main.py login`, once, in their own terminal). Without it, an import is refused with `telegram_not_signed_in`.
2. **Kite.** Index bars come from the feed owner's read-only Kite connection. The owner signs in each morning, and the account needs the paid market-data plan. Kite has no history for EXPIRED option contracts. As wired today, the hub's candle read serves indices only, not NSE equities. Most channel calls are option-premium calls, so they wait until their premium bars are uploaded as a file from a data source the owner licenses.
3. **Activation.** Activating a learned rule set is the platform owner's decision.

## Migration

`packages/database/drizzle/0115_signal_history_learning.sql`, journal entry `idx 115` (contiguous after 0114; the planned 0115–0119 slots of the live-trading track were never used). A fresh chain records 116 of 116. The integration test no longer applies the file itself: it refuses to run unless the migrator has applied it.
