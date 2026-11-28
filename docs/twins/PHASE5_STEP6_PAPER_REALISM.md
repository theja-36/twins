# Phase 5, step 6: paper realism (27 November 2026)

*The paper-realism block of the [Phase 4 acceptance audit](PHASE4_ACCEPTANCE_AUDIT.md) plan, §7 step 6: B-12, B-11, B-13 and GR-07.*

*This is repository work only. It lives in its own git worktree, `.claude/worktrees/p5-step6`, on branch `feat/p5-step6-paper-realism`. That branch starts at `f3e3b69`, so the Phase 5 steps 1–5 change set in the main checkout stays separate: its commit and `build-backend` are not held up.*
- *Nothing is committed, deployed or restarted.*
- *No migration was added.*
- *A backup of the diff, new files included, is in the shared notes folder: `phase5-step6-wip.patch`.*

## 1. Results

| Item | What the plan said | What the code shows | Status | Evidence |
|---|---|---|---|---|
| **B-12** gap-through on paper stop exits | "stop exits assume no gap; only the simulator models it" | **Already handled.** `packages/execution/src/position.ts` exits on a stop breach at the OBSERVED price, and the exit is a MARKET order filled at that price less slippage. The plan's gap was false. | **TESTED** (end to end) | New real-PostgreSQL case in `tests/integration/trading/stage07.test.ts`: from 100 the next price is 90, already through the 98 stop. The exit fills at **89.955** (90 less 5 bps), below the stop. The loss is more than 4× the planned stop-out loss and is recorded as it happened. |
| **B-11** portfolio stress | "library exists (BACKEND_ONLY); no route or screen" | `runStress` had no caller. **Built** (builder `packages/planning/src/stress.ts`): a trader-only `GET /risk/stress?accountId` and a "Stress test (what-if)" section on Capital & Risk. It uses the stress library unchanged, on the account's OWN open paper positions at their latest fresh marks. The limit is the trader's own maximum daily loss as a percent of available capital. Never guessed: an unmarked position is listed as left out (NO_FRESH_MARK); an option is left out until a risk-free rate exists for its Greeks (OPTION_NEEDS_RATE, decision D9); beta 1 is a stated assumption because no beta source exists. A what-if: it writes nothing, approves nothing, and says so. | **TESTED** | Unit `tests/unit/planning/portfolioStress.test.ts` 5/5: the result equals `runStress` exactly; stops cap the loss; every left-out reason; every state. API unit 36/36 (the route plus account filtering; it is in the every-route session sweep). Real-API contract test: the output passes the strict relay schema; with no capital profile it is UNAVAILABLE with the reason; another trader and an administrator get 404; a missing account is 422. Component 2/2. Browser `riskStress` (table, breach, left-out option, method fold, no write button, administrator refused; axe at 1280 and 390 px, light and dark). Pinned route counts updated: private 165→166, relayed 164→165. |
| **B-13** volatility and drawdown inputs | "the reduce-only factors are OFF" | Reduce-only sizing is **shadow only**: it is logged and never used for a size, and its inputs are platform-level risk decisions with no account. The real gap was elsewhere: **the ENFORCED drawdown limit could never act**. `paperPortfolioProvider` always passed `equityCurve: null`, so every evaluation recorded DRAWDOWN_UNEVALUATED and a trader's `maxDrawdownPct` was inert. **Built:** the account's **realised equity curve**. It starts at the capital profile's total at its effective time, and each closed paper trade adds its recorded net result (`trade_outcomes.pnl`, the figure the daily-loss limit already sums) in close order. Unrealised results are not included. No capital profile means no curve: drawdown stays unevaluated rather than guessed. The shadow's drawdown and volatility inputs stay null, with the reason written in the code. The volatility ratio comes with historical volatility in step 7. | **TESTED** | Unit 4/4: curve construction, null rules; the default policy reduces size from 5% and halts new entries from 8%, a DRAWDOWN_HALT that only a person clears. Integration `stage07` 25/25: the curve starts at 1 000 000 at the profile time and steps down by exactly the trade's recorded net result after the gap exit (costs included). |
| **GR-07** "two drawdown definitions" | "pre-flight vs an unused governor" | **One definition already**: the planning pre-flight and the halt triggers both call `packages/risk/src/drawdown/governor.ts`. Activating the curve exposed a **latent bug**: a trader limit of 5% or less produced equal reduce and halt thresholds, which the governor refuses (it throws). `drawdownPolicyFor` (planning) now makes the limit the halt threshold and keeps caution < reduce < halt. A limit between 5% and 8% gives exactly the thresholds it gave before. | **TESTED** | Unit: limits 0.5–7.9% all valid; the old formula is shown throwing at 4%; looser, equal or unreadable limits keep the platform thresholds. Planning unit suite 101/101. |

## 2. Behaviour that changes when this ships (needs the owner's yes, like any deploy)

- **The drawdown limit starts to act on paper decisions.** With the platform defaults, sizing is reduced from 3% (×0.75) and 5% (×0.5) below the realised peak. From 8%, or the trader's own tighter limit, new entries are blocked and a DRAWDOWN_HALT control is recorded. Only a person clears that control, with a recorded reason. Today on :3180 there are 0 closed paper trades, so nothing changes until trades close.
- Capital & Risk gains the stress-test section. It is read-only.
- No migration. The worker reads the new curve through the paper portfolio provider, so the change takes effect at the next API and worker restart.

## 3. Regression (worktree)

| Check | Result |
|---|---|
| Backend type check / lint | 0 errors / 0 errors |
| Backend unit | **5 382 passed / 1 failed**: the secret-scan gate (D-3, owner decision A-1). The first run also failed two architecture tests: the new route imported the legacy `@twins/risk` package directly, across the operator-book boundary. Fixed by moving the pure builder into `@twins/planning` (`packages/planning/src/stress.ts`); the boundary itself is unchanged. |
| Frontend type check / lint / unit | 0 / 0 / **822 passed** (+2) |
| Frontend production build | OK |
| Browser suite, spare ports 3170/4070, stub API (36 spec files, 35.1 min) | **1 241 passed / 2 failed**. Both were the new `riskStress` axe cases in the light theme, measured while the method fold was still fading in. With reduced motion, as the `operations` spec already does, the settled colours pass: `riskStress` **7/7** on the same build. |
| Integration, full suite on a FRESH throwaway database (90 migrations) | **1 944 passed / 0 failed / 57 skipped** (the guarded crash and rehearsal suites). Includes `stage07` 25/25 (gap-through, equity curve) and the stress contract tests. |

This branch starts at `f3e3b69`, so its results do not include the Phase 5 steps 1–5 changes, which are verified separately. The two change sets share one file, `frontend/e2e/stubBackend.mjs`, in different sections. The combined suite runs once both are on one branch.

## 4. Next (plan §7)

Step 7 is the options analytics on the existing `bsm-generalised-v1` model: historical volatility (close-to-close and Parkinson), which also feeds the shadow's volatility ratio; OI buildup; IV rank and percentile; Greeks aggregation; spread and liquidity. It continues on the same worktree branch.
