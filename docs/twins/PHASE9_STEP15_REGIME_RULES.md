# Phase 9, step 15: enforceable strategy regime rules, shared by backtest and live (27 November 2026)

**Owner's instruction** (27 Nov, relayed by the coordinator): "Resolve the strategy regime-filter inconsistency properly. Backtesting and live decision evaluation must share the same canonical regime definitions and enforceable strategy rules. Do not implement a text-only workaround."

Branch `feat/p5-step15-regime-rules`, worktree `.claude/worktrees/p5-step15`, on top of step 14.

**Status:**
- Repository only. Migration 0093 has run on a throwaway test database only.
- Nothing deployed, nothing committed.
- :3180 still runs the restored Phase 4 build.

## 1. The inconsistency, as found in step 14

| | Before step 15 |
|---|---|
| Backtest | Labelled each trade with `quant-regime-v1` (`regimeAt`, packages/quant) for breakdowns only. No rule could act on it. |
| Live decision path | The strategy gate knew nothing of regimes. The only live "regime" was `market-regime-v1` (packages/agents): research evidence with a different vocabulary (TRENDING_UP, RANGE_BOUND…). It is kept `null` on the evaluation, decision and management cycles. |
| Learning engine | Read a live trade's regime from the VALIDATION dataset's bars at the trade's opening time. In production a live trade happens after the dataset ends, so every live trade was NOT_AVAILABLE, and a regime proposal could never arise. |
| Improvement proposal | Said "do not trade in X", but a strategy definition could hold that only as free text (`invalidConditions`), which nothing enforced. |

## 2. What is built

**One definition, one decision.** The canonical regime is `quant-regime-v1` (`packages/quant/src/regime.ts`, unchanged): a causal label of the latest completed bar, from that bar and earlier bars only.

The new module `packages/quant/src/regimeRules.ts` (`quant-regime-rule-v1`, pure) holds:
- **`RegimeRule`** `{ regimeVersion: "quant-regime-v1", timeframeSeconds, exclude[] }`:
  - 1 to 5 distinct labels;
  - a timeframe the version trades;
  - stored in canonical order, so the same rule always hashes the same.
- **`regimeVerdict(rule, regime)`** answers ALLOWED, EXCLUDED or UNKNOWN. It is the one decision both places take.
  - INSUFFICIENT_DATA is never excludable: under a rule it always refuses (UNKNOWN).
- **`liveRegime(bars, …)`**: the same `regimeAt` over live bars, with the same bar layout (stamped at the bar's open).
  - Only COMPLETED bars count.
  - Fail closed, with no label, for: no bars, unusable bars, fewer than 260 bars, a series older than the signal (STALE), or INSUFFICIENT_DATA.
- **`liveBarsFromCandles`**: the live source over the platform's OHLC snapshot, at the rule's own timeframe only, never resampled.

**Where it is enforced:**

| Place | How |
|---|---|
| Strategy definition | `buildStrategyDefinition` accepts `regimeRule`, validated strictly. A definition without one is byte-identical to before, so every existing version keeps its hash and its evidence. |
| Backtest | `createRun` and `executeRun` refuse a run whose interval differs from the rule's timeframe (`REGIME_TIMEFRAME_MISMATCH`). `simulate` skips a refused entry (`REGIME_EXCLUDED` / `REGIME_UNKNOWN`, counted in the run summary). The rule is in the run's summary and checksum. |
| Live strategy gate | `opportunityGate(db, config, now, { bars })`: for an ELIGIBLE version with a rule, it reads the canonical regime at decision time and returns `REGIME_EXCLUDED` or `REGIME_UNKNOWN`. The reading is recorded on the opportunity link and the decision's provenance. With no source configured, a version with a rule is refused; one without is unaffected. |
| Decision engine | `STRATEGY_REGIME_EXCLUDED` (provenance) and `STRATEGY_REGIME_UNKNOWN` (missing), each with its own explanation and corrective action. The cycle's revalidation cancels a pending decision when the regime turns to an excluded one. |
| Learning engine | Attributes each live trade to the regime the gate **recorded at its decision**: same function, same version, and the same timeframe as the baseline. The validation-dataset lookup remains only as the fallback for older links. An IMPROVEMENT proposal now carries `suggestedRegimeRule`, a rule that validates as it stands. |
| Worker | The gate reads the same OHLC snapshot the opportunity scanner reads (`opportunityProviders?.ohlcProvider ?? agentProviders?.ohlcProvider`). |
| Migration 0093 | Widens the `quant_opportunity_links.status` CHECK with `REGIME_EXCLUDED` and `REGIME_UNKNOWN`. Widening only: no row is rewritten. |
| Browser | <ul><li>Relay schemas carry the rule and the two statuses (not stripped).</li><li>The rule shows on each version (Quant Lab and Strategy validation).</li><li>The add-version form has an optional "Regime rule (optional, enforced)" fieldset.</li><li>Opportunity validation shows each reading and verdict in words.</li><li>Degradation alerts show the suggested rule.</li></ul> |

`market-regime-v1` is unchanged and still gates nothing. It is research evidence for the market-context agent. Strategy rules use `quant-regime-v1` only, in both the backtest and live.

## 3. Proof

All on SYNTHETIC fixtures, on throwaway databases.

| Suite | What it proves |
|---|---|
| `tests/unit/quant/regimeRules.test.ts` (15) | <ul><li>**Canonical equality, bar for bar:** over a 3 000-bar series with at least four labels, the live reading at decision time equals the backtest label at the signal bar (more than 300 comparisons). Bars still open at the decision moment do not change it, and neither does the live source's 400-bar window.</li><li>Strict rule parsing.</li><li>The verdict.</li><li>Fail-closed live readings.</li><li>The live source never resamples.</li><li>The backtest refuses exactly the entries the live verdict would refuse, deterministically.</li><li>The proposal's rule is valid as it stands.</li></ul> |
| `tests/integration/acceptance/workflow7.test.ts` (7) | The validation dataset and the live bar source are ONE series. The chain: <ol><li>version 1's decisions record the canonical regime, and it equals the backtest's label of the same bar;</li><li>learning attributes the twenty trades to it and proposes `exclude STRONG_UPTREND on 300 s bars`;</li><li>a person accepts;</li><li>version 2 = version 1 + that rule. Its run on 15-minute bars is refused. Its own backtest made 0 trades in STRONG_UPTREND (version 1's had 47) and refused 69 entries;</li><li>it is validated by the system edge and released by a person;</li><li>live, it is refused in STRONG_UPTREND (`STRATEGY_REGIME_EXCLUDED`, not approvable). It qualifies in SIDEWAYS, still PENDING the trader. That pending decision is cancelled when the regime turns, and refused with no bars (`REGIME_UNKNOWN`);</li><li>the real API output is captured for the browser.</li></ol> |
| Quant, acceptance, decision and contract integration (17 files, 199 tests) | No regression in R5, the gate, the lifecycle or the routes |
| `frontend/src/bff/schemas.regimeRule.test.ts` (10) | The captured real output passes the relay, with the rule, readings and statuses intact; strict version bodies; the wording |
| `frontend/e2e/regimeRules.spec.ts` | The screens with a rule, refused findings and a suggested rule; the form; no horizontal scroll; axe clean at 1440 and 390 px, light and dark |

## 4. Limits and decisions

- **Live bars are needed for a rule to let anything through.** On :3180 the OHLC snapshot is the owner feed. Where it is absent or stale, a version with a rule is refused (REGIME_UNKNOWN). This is the intended fail-closed behaviour; the owner may want to know it before writing rules.
- **The rule language is "exclude labels"** on one timeframe. Allow-lists, several timeframes and the `market-regime-v1` vocabulary are not offered: each would need its own canonical backtest counterpart.
- **Deploying it** needs migration 0093 on the live database (the owner's yes, with the backup rule), together with 0090–0092.
