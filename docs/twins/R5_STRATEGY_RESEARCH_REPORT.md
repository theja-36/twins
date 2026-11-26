# R5 strategy research report

## 1. What was built

**A strategy is a hypothesis that earns its way.** The lab records the hypothesis, fixes each version immutably, tests it, and lets it advance only on evidence.

| Piece | Behaviour |
|---|---|
| Strategy | name, research category, hypothesis, state, current version; private to its owner |
| Version | a rule family plus resolved parameters, universe, timeframe, entry and exit description, sizing and risk statements, required data, invalid conditions; hashed; immutable |
| Change | always a new version; an identical definition is not duplicated; the strategy returns to RESEARCH |
| History | every state change with reason, actor and, where relevant, the validation report |
| Comparison | versions are listed side by side with their parameters; each run and report names its version |

### Rule families (eleven)

| Family | Category | Source |
|---|---|---|
| SETUP_BREAKOUT_LONG, SETUP_BREAKDOWN_SHORT | Breakout | the opportunity engine's detector, unchanged |
| SETUP_PULLBACK_LONG | Pullback | same |
| SETUP_REVERSAL_LONG, SETUP_REVERSAL_SHORT | Price action | same |
| SETUP_MOMENTUM_LONG, SETUP_MOMENTUM_SHORT | Momentum | same |
| SMA_CROSS | Trend following | fast average crossing slow |
| DONCHIAN_BREAKOUT | Breakout | close beyond the previous N-bar channel |
| RSI_REVERSION | Mean reversion | RSI leaving an extreme |
| OPENING_RANGE | Opening range | first close beyond the session's opening range, once per day |

Each family declares its parameters with ranges; unknown, out-of-range or non-integer parameters are refused. A family is a research category, never a claim of profit.

**Why the setup families matter.** The 2026-11 audit recorded the opportunity engine's setups as "unbacktested heuristics". They can now be backtested exactly as they run live, and the Quant Lab shows, per setup, whether the user has done so and with what verdict.

### Market regime (`quant-regime-v1`)

A causal tag per signal bar from that bar and earlier bars only: trend from the close and the 20-bar mean against the 50-bar mean, in ATR units; volatility from ATR as a share of price, ranked in the trailing 100 bars.

Labels: STRONG_UPTREND, STRONG_DOWNTREND, SIDEWAYS, HIGH_VOLATILITY, LOW_VOLATILITY, **UNCERTAIN** (evidence does not agree) and **INSUFFICIENT_DATA** (under 150 bars). Each reading carries its evidence numbers. It is used to break performance down, not to predict.

The existing live regime module (`packages/agents/src/regime`, multi-timeframe with event risk) is unchanged; it serves live context and has a different input shape.

## 2. Not built

| Item | State |
|---|---|
| Support and resistance, volatility expansion and contraction, intraday structure, swing, volume-based families | the categories exist as labels; **no rule family implements them** |
| Options directional and volatility strategies; open-interest strategies | not built: no options history |
| Event-driven strategies | not built: no event history joined to bars |
| Automated strategy discovery (mining patterns from history) | **not built, deliberately.** Without real data and with unlimited trials it manufactures overfitted rules. The trial count and the lifecycle are in place for it |
| Day-of-week and time-of-day effects as discovery inputs | the entry-hour breakdown is reported; nothing is discovered from it |
| Position sizing instructions inside a strategy definition | sizing is a backtest assumption, stated per run |
| Strategy approval feeding the opportunity engine | not built (see the opportunity report) |

## 3. Evidence

- Unit: every family resolves its defaults and refuses bad parameters; SMA cross signals once, on the crossing bar, with levels on the right sides; regime labels a clean trend and says INSUFFICIENT_DATA early; no family can see the future.
- Real PostgreSQL: versions are immutable and hashed; lifecycle gates hold; a new version discards an approval.
- Browser: hypothesis → version → candidate; "Validated" is never offered as a choice.

No strategy has been tested on real data. **No sample size, out-of-sample result or performance figure exists to report.**
