# Phase 9, step 31: event scenarios measured from history (RA-07, 28 November 2026)

The owner asked on 28 November 2026: "Assess RA-07 using only measurable historical event data. Do not invent event shock sizes."

Row RA-07 said: "the calendar agent and the portfolio stress what-if exist; event-specific scenario generation is not built".

Branch `feat/p5-step31-event-scenarios`, worktree `.claude/worktrees/p5-step31`, on top of step 30 (033d424).

**Status:**
- Repository only. No migration. `:3180` and the live database are unchanged.
- **RA-07 is BLOCKED — OWNER DATA REQUIRED.** The engine, the wiring and the screen are built and tested. On this system there is no measured event history to compute from (section 1).

## 1. The assessment: what measurable event history exists (read-only, 28 Nov 2026)

| Possible source | On the live system (`:3180`, database `twins_local`, 90 migrations) |
|---|---|
| Economic calendar with past events (`twins-economic-calendar-v1`, `TWINS_AGENT_ECONOMIC_CALENDAR`) | **Not configured.** No `economic-calendar.json` in the feed folder, and the variable is not set. |
| Stored daily price history (`quant_datasets` and `quant_bars`) | **0 datasets, 0 bars.** |
| Historical datasets (`historical_datasets`) | 0 |
| Event blackout windows (`event_blackout_windows`) | 0 |
| News events (`news_events`) | 46, from 22 to 28 Nov 2026: 45 untyped and one `merger_acquisition`. Not a calendar of scheduled events. |
| Owner feed bars (`owner-feed.ohlc.json`) | 329 fifteen-minute bars per index (NIFTY, BANKNIFTY, SENSEX), 30 Oct to 19 Nov 2026: 14 sessions, too short for event statistics. |

**Conclusion:** no event shock size can be measured today. Inventing one is refused by design, so none is shown.

## 2. What is built (`event-scenario-v1`)

`packages/risk/src/stress/eventScenarios.ts` (pure; re-exported through planning for the trader routes).

| Rule | Definition |
|---|---|
| Reaction day | An event before the 15:30 IST close is reacted to on its own date. An event at or after the close is reacted to on the next trading day in the bars. A date with no bar within five days is not measured. Two events of one kind on one day count once. |
| Measured move | Close-to-close from the previous trading day, in percent. The gap is the reaction day's open against the previous close. |
| Group | Events of one kind: the calendar's `category`, or the event's name. |
| Scenario | Only for a kind with **at least 10 measured reaction days** (the learning policy's minimum for a regime). <ul><li>DOWN: the worst measured fall, with the worst measured gap down as the gap-through.</li><li>UP: the largest measured rise, with the largest gap up.</li><li>The volatility shock is 0, because implied volatility on event days is not stored. Options stay out, as in `portfolio-stress-v1`.</li></ul> |
| Baseline | The same moves on every day with no event, for comparison only. |
| Limitations, travelling with every result | <ul><li>A worst past move is a fact of that sample, not a bound on the next event.</li><li>IV is not measured.</li><li>Every position moves with the reference instrument (beta 1).</li></ul> |

**Wiring** (`GET /risk/stress`, which now also returns `events`):

| Input | Source |
|---|---|
| Events | Only the configured calendar file. Past events only; future events are not history. |
| Prices | The daily bars of **NSE:NIFTY**, the reference instrument, from a **platform** dataset. A REAL or DELAYED dataset is chosen first. A FIXTURE or SIMULATED dataset is refused for a shock (`NOT_MARKET_HISTORY`). Another user's private dataset is never used. |
| Measured scenarios | Run through the same `portfolioStress` on the same positions, apart from the standard scenarios. |
| Missing input | The response is `NOT_AVAILABLE` and names each missing input: `NO_EVENT_CALENDAR`, `EVENT_CALENDAR_UNREADABLE`, `NO_PRICE_HISTORY`, `NOT_MARKET_HISTORY`, `NO_EVENTS` or `INSUFFICIENT_HISTORY`. |

**Screen** (Capital & Risk, stress panel):
- An "Event scenarios, measured from past events" block.
- Without the inputs, it shows no figure and says, in words, which inputs are missing.
- With them, it shows its own results table, the kinds of event with their measured days, worst fall and largest rise, and where each shock was measured (calendar source, dataset, provenance, number of days).

## 3. Proof

| Suite | Result |
|---|---|
| `tests/unit/risk/eventScenarios.test.ts` | 5/5, every figure hand-calculated: <ul><li>RBI on three reaction days: D2 −3% (gap −1%), D5 +3% (gap +2%; that event came after the close), D7 +2% (two events on one day, counted once). Worst fall −3, largest rise +3, gap-through 1 and 2, median 3.</li><li>CPI on one day: insufficient.</li><li>An event with no bar: counted, not measured.</li><li>Baseline: 3 days at 0.</li><li>The default minimum of 10 gives no scenario; no events or no bars give none.</li><li>Intraday bars aggregate to local days.</li><li>The measured DOWN scenario stresses a long position of 100 at 100 with a stop at 99: −300 capped at 1 × 100 + 1% × 100 × 100 = **−200**; UP gives +300.</li></ul> |
| `tests/unit/api/userApi.test.ts` | 38/38: <ul><li>Without inputs: `NOT_AVAILABLE` with `NO_EVENT_CALENDAR` and `NO_PRICE_HISTORY`.</li><li>FIXTURE or SIMULATED bars give `NOT_MARKET_HISTORY` with no figure.</li><li>Ten RBI days of −2% (gap −1%) give one DOWN scenario (no rise, so no UP), and the same position loses **−200, −0.22%** of 90,000.</li></ul> |
| `tests/integration/risk/eventHistory.test.ts` (real PostgreSQL) | 2/2: <ul><li>No platform dataset gives null.</li><li>Another user's private REAL dataset is never used.</li><li>A platform FIXTURE dataset is returned with its provenance.</li><li>A platform REAL one is chosen before it, oldest bar first; a limit keeps the newest.</li><li>The calendar file is read; the future event is dropped.</li><li>No calendar gives `NO_EVENT_CALENDAR`; a malformed or absent file gives `EVENT_CALENDAR_UNREADABLE`.</li></ul> One synthetic platform dataset is labelled REAL in this throwaway database only, to test the choice. |
| `StressSection.test.tsx` | 6/6, over the route's own captured output on test inputs (`eventStress.sample.json`): <ul><li>the missing inputs in words;</li><li>synthetic bars refused;</li><li>the measured tables and their source;</li><li>an older service shows no event block.</li></ul> |
| Frontend `src/components/control`, `src/bff` | 341/341. Type-check and lint clean. |
| Browser (Chrome, 3170/4070) | `riskStress.spec.ts` with `whatIf.spec.ts`: 9/9. The panel says which inputs are missing and shows no event table. Axe passes on both themes. |

## 4. BLOCKED — OWNER DATA REQUIRED (the exact dependency)

Both inputs must come from sources the owner chooses and is licensed to use. No provider is called without the owner's permission.

1. **An economic calendar history** in `twins-economic-calendar-v1`:
   - past scheduled events with `id`, `name`, `at` (with offset), `impact`, `markets: ["NSE"]` and a snake_case `category` (for example `rbi_policy`, `union_budget`, `us_fomc`, `india_cpi`);
   - at least 10 past occurrences of each kind that should become a scenario;
   - configured for the API as `TWINS_AGENT_ECONOMIC_CALENDAR=file:<path>`.
2. **A daily price history of NSE:NIFTY** covering those event dates:
   - imported by an administrator as a PLATFORM dataset (Platform Datasets screen, interval 86,400 s);
   - with provenance REAL or DELAYED.

**Owner decision:** which calendar source and which daily history to use, and whether the reference instrument should be NIFTY. BANKNIFTY would be a second reference, a later choice.
