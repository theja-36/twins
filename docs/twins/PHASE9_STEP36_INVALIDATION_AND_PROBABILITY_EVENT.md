# Phase 9, step 36: the invalidation level watched; the probability event defined (EX-06 in part, PB-01; 28 November 2026)

The owner asked: "Continue all remaining safe Phase 5–9 work." These are two of the three internal items the consolidated report listed as not done. The third, PL-02, needs the owner's rule for how TWINS writes its own levels for a channel signal.

Branch `feat/p5-step36-invalidation`, worktree `.claude/worktrees/p5-step36`, on top of step 35 (17dc4eb).

**Status:**
- Repository only. No migration.
- Nothing about a decision, a size, an approval, an order or an exit changes.

## 1. EX-06, in part: the thesis invalidation level, watched on every tick

`monitorPositions` reads each open position's recorded invalidation level (`{ price, breachWhen }`, through the decision's candidate) on every tick it has a fresh price. The check is `invalidationBreach` (`position.ts`, pure, the stop's own comparison: at or beyond the level).

**On a breach:**
- **one** monitoring event (kind ALERT, note `THESIS_INVALIDATED`, with the level, the price and the stop);
- **one** WARNING alert ("… the stop … still applies, and nothing was closed").

It is recorded once per position, however many ticks stay beyond the level. **It never exits:** the stop exits, and adaptive management is the owner's policy.

**Not checked:**
- an **option** position: its price is the premium, while the level is on the underlying, whose price the monitor does not read;
- a tick on which the position exits anyway. When the level is the stop, as in the detectors' own setups, the stop exits and no alert is raised. The alert matters when the level sits above the stop, as an administrator's idea may set it.

**Still open (EX-06 stays PARTIAL):** "T1 → a fresh continuation review → a permitted stop adjustment" is adaptive management, which is the owner's policy (OL-06 and RE-06 depend on it).

## 2. PB-01: each decision's probability event, defined precisely

`probabilityEventOf` (`packages/decision/src/probabilityEvent.ts`, pure, `probability-event-v1`) defines it from the stored decision and its candidate when the decision is read. It is not stored and never used to decide.

| Part | Definition |
|---|---|
| Event | **FIRST_TARGET_BEFORE_STOP**: after a fill inside the decision's entry window, the price reaches the plan's first target before its stop. |
| Price | The option premium for an option plan, the underlying otherwise. |
| Window | `validFrom` to `validUntil`. With no fill inside it, the event did not start. |
| Deadline | The holding deadline of the position it opens (its own rules: the square-off, the maximum hold or the expiry exit; CS-03). |
| Resolution | First touch on completed bars. A bar touching both levels counts as the stop (the counterfactual rules). |
| Probability | **Not estimated**: no recorded outcome of this event has been calibrated yet (RE-05). A plan without a stop or a target is "not a measurable event". |

**Wiring:**
- `GET /decisions/:id` carries `probabilityEvent`, declared in the wire contract.
- The relay schema allows only `probability: null`, so a probability can never reach the browser here.
- The decision page has a section, "What a probability here would mean".

## 3. Proof

| Suite | Result |
|---|---|
| `tests/unit/trading/position.test.ts` | 29/29: <ul><li>a BELOW 99 level is breached at 98.9 and at 99, but not at 99.1;</li><li>an ABOVE 202 level is breached at 202, but not at 201.9;</li><li>8 malformed levels give null.</li></ul> |
| `tests/integration/trading/invalidation.test.ts` (real PostgreSQL, the real paper pipeline) | 2/2: <ul><li>Level 99 above the stop 98: at 99.5 nothing; at 98.9 one alert, the position open, one note; at 98.8 nothing new; at 97.9 the stop exits.</li><li>When the level is the stop, the stop exits at 97.5 and no alert is raised.</li></ul> |
| `tests/unit/decision/probabilityEvent.test.ts` | 2/2: <ul><li>The statement is worked out by hand (10:20 to 13:30 IST for 04:50 to 08:00 UTC).</li><li>An option plan is about its premium.</li><li>No stop gives NO_STOP; no target gives NO_TARGET.</li></ul> |
| `tests/integration/auth/probabilityEvent.test.ts` (real PostgreSQL) | 1/1. The route's event has the candidate's stop 98 and first target 104, the decision's own window, probability null. Another trader's decision is 404. |
| Wire contract, API, decision unit | 476/476 |
| `strategies.test.tsx` (decision page) | 35/35. The section states the event and "not estimated". A response with a probability is refused by the relay. An older service shows no section. |
