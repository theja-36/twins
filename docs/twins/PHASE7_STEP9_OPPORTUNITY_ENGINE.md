# Phase 7, step 9: the independent opportunity engine (27 November 2026)

*Plan §7 step 9 of the [Phase 4 acceptance audit](PHASE4_ACCEPTANCE_AUDIT.md). Repository work only, in its own worktree `.claude/worktrees/p5-step9` on branch `feat/p5-step9-opportunity`. The branch is cut from f3e3b69 with steps 6–8 applied ([PHASE5_STEP6_PAPER_REALISM.md](PHASE5_STEP6_PAPER_REALISM.md), [PHASE6_DATA_ENGINE.md](PHASE6_DATA_ENGINE.md)), so the new migration stays separable.*
- *Nothing is committed, deployed or restarted.*
- *Migration **0090** is in the repository. It was applied to throwaway test databases only, **never to :3180**.*
- *No call was made to Kite, Yahoo or any other provider. The real 19 Nov 2026 bars were only READ in place, as stale data labelled FIXTURE (§4).*

## 1. What was built

| Item | Status | What | Where | Evidence |
|---|---|---|---|---|
| Strategy-family registry | **TESTED** | Four families (trend breakout, trend pullback, reversal at a swing extreme, momentum continuation) cover all seven setup classes, each class exactly once. A family states its thesis, what voids it, and which factors support or contradict it. None is calibrated or backtested, so none carries a win rate. Every candidate records its family. `TWINS_OPPORTUNITY_FAMILIES` switches families off; a switched-off family's setup is skipped with the reason `FAMILY_DISABLED`. | `packages/opportunity/src/families.ts`, `config.ts`, `scan.ts` | Unit (`step9Engine`) |
| Multi-timeframe evidence | **TESTED** | Every configured higher timeframe is recorded with its own trend and its count of complete bars, not only the combined reading the rank uses. A partial bucket is never a bar. | `evidence.ts` (`multiTimeframe`) | Unit |
| Supporting and contradicting evidence | **TESTED** | Every rank factor is sorted by its sign into supporting, contradicting or neutral, and so is each extra fact: the structure screen, each timeframe (when there are several), targets beyond structure, correlated candidates. The missing evidence is listed. Counts only: there is **no verdict**, no probability and no new score. | `evidence.ts` (`evidenceBalance`) | Unit; component; browser |
| Duplicate and correlated-candidate detection (GR-03) | **TESTED** | Exact duplicates were already caught by the dedupe key. **New:** the Pearson correlation of one-bar log returns, MEASURED on the bars the scan read, on bars present in both series. A proposal on the same side of an instrument correlated at or above the threshold (default 0.8; at least 60 common returns) is one exposure. The weaker proposal is **held**: it is recorded as skipped (`CORRELATED_HELD`, naming the stronger peer and the figure) and never created. The same applies against ACTIVE candidates from earlier scans and administrators' ideas. A correlated proposal on the opposite side is linked as contradicting evidence. Too little history, a flat series or different intervals give no figure, and an unknown correlation never holds anything. | `correlation.ts`; `scan.ts`; `cycle.ts` (active peers) | Unit; real-data replay (§4) |
| Levels only when justified | **TESTED** | A target is kept only when no opposing swing level stands between the entry and it. A target beyond the nearest opposing swing is dropped and named, never stored. With no justified target, there is no candidate (`NO_JUSTIFIED_TARGET`). The stop and the entry carry their basis; the stop stays "not validated". | `evidence.ts` (`justifyLevels`) | Unit; replay: 4 of 87 targets dropped |
| Three origins kept apart (GR-04) | **TESTED** | A third origin, **ADMIN_IDEA**: an administrator's own idea, neither a claim nor a scan, so a Telegram parser never counts as discovery. **The same gates apply:**<br>1. The level rules of a scanner candidate: a protective stop, an invalidation level at or beyond it, targets on the profit side moving away from the entry, and the minimum reward:risk on the worst entry of the range.<br>2. With fresh bars, the same structure screen; an opposing swing in the way refuses the idea.<br>3. The safety state is checked first.<br>4. The idea then starts NEW and goes through the same revalidation, research queue and risk preflight. An integration test proves it is refused by the same risk rule (`REWARD_TO_RISK_TOO_LOW`) as a scanner candidate with the same levels.<br>An idea is not ranked. A correlated active candidate is contradicting evidence, never a silent hold, because the idea is deliberate. Every attempt is audited: the candidate and its audit row in one transaction, or a refusal with its rule codes only. | `idea.ts`, `apps/api/src/adminIdeaApi.ts`, `opportunityStore.ts` (`insertAdminIdea`, `auditRefusedAdminIdea`), migration 0090 | Unit (10); integration on real Postgres (5); component; browser |
| `POST /admin/opportunities/ideas` + the form | **TESTED** | Administrators only (a trader gets 403). When a feed owner is configured, only that owner may submit (D3). Unknown fields, including an identity, are refused. Every refusal names its rule as a code, and the form explains each code in words. The same idea from the same author on the same day is a DUPLICATE, not a second candidate. The form sits in the Opportunities fold "Submit an idea of your own". | `adminIdeaApi.ts`, `frontend/src/components/desk/AdminIdeaForm.tsx`, `frontend/src/api/adminIdeaHooks.ts` | Integration; browser `adminIdea` |
| Origin everywhere it is shown | **TESTED** | The label is "Administrator's idea". It appears as a quick view on Opportunities, as a third part in "Candidates by origin" on Market, and with its own provenance text on the detail page. The relay views of the candidate, signal, quant link and research package accept the third origin. Without that, one admin idea would have broken every list that contains it. | `parts.tsx`, `OpportunitiesScreen.tsx`, `MarketScreen.tsx`, `OpportunityDetail.tsx`, `bff/schemas*.ts` | Contract parity; component; browser |
| Evidence for and against on the detail page | **TESTED** | The recorded balance, the targets kept or not kept with the reason, and the correlated instruments, shown as recorded. | `EvidenceBalancePanel.tsx` | Component; browser |
| Full lifecycle events | **IMPLEMENTED** (partly, see §5) | Creation is a lifecycle event with its reason. An idea's reason is `ADMIN_IDEA_SUBMITTED`. Research, expiry, invalidation and supersession were already events written by the database trigger (0036). A held proposal is never a candidate, but it is in the scan's skip record with its peer. | 0036 trigger; `insertAdminIdea` | Integration |

Pinned contract counts:
- admin routes 89 → 90 (one POST, browser-relayed);
- migration chain 90 → 91 (intakeOutbox, targetConfig, and the 0057/0058/0059/0063/0064 upgrade tests).

## 2. The three origins

| | Telegram claim | Independent discovery | Administrator's idea |
|---|---|---|---|
| `source` | TELEGRAM | INDEPENDENT | **ADMIN_IDEA** (new) |
| Comes from | a stored parsed claim (`claim_id`, never a scan) | a scan (`scan_id`, never a claim) | neither: an administrator, named in the immutable provenance |
| Levels | as the channel stated them, unverified | the setup rules, targets kept only when justified | as the administrator stated them, after the scanner's level rules |
| Structure screen | — | always | when the feed's bars are fresh; otherwise recorded as MISSING |
| Ranked | no | yes (opportunity-rank-v1) | no |
| Correlation | not compared (a claim names an option) | the weaker same-side proposal is held | contradicting evidence |
| Research | same queue | same queue | same queue (signal integrity waived as for INDEPENDENT: there is no message; see §5) |
| Risk preflight | same | same | same: refused by the same rule (integration test) |

## 3. Migration 0090 (`0090_admin_idea_origin.sql`)

ADDITIVE. It widens two CHECK constraints and adds one; no row is rewritten and no column is dropped:
- `opportunity_candidates_source_check` accepts ADMIN_IDEA;
- `opportunity_candidates_origin_check` adds: ADMIN_IDEA has no claim and no scan;
- `opportunity_candidates_admin_idea_check` (new): an idea names its author (a string `authorUserId`), states a thesis of 20 to 1000 characters, a stop-loss, an invalidation and an identity, and is never "at market";
- `outcome_attributions_candidate_source_check` accepts ADMIN_IDEA, so a closed paper trade from an idea is attributed to its own origin.

The existing guards apply unchanged: the lifecycle guard (0036) and the immutable thesis and provenance (0042).
- **Tested:** on fresh throwaway databases (91 of 91 applied), and through the upgrade tests.
- **Not applied to :3180.** It needs the owner's yes and a verified backup, at the next `up`.

## 4. On the real bars of 19 November 2026 (read-only replay, 27 Nov)

The scan was replayed at each of the last 130 bar closes of the owner feed's NIFTY and BANKNIFTY 15-minute bars:
- the data is Kite's, stale since the token expired on 20 Nov, labelled FIXTURE, and read in place;
- the clock was set to each bar's close, so this is a replay, not a live result;
- there was no regime source.

The run was repeated after the reboot with identical results. The script and its output are in the shared notes folder (`phase7-step9-replay.mts`, `phase7-step9-replay-output.txt`).

| Measure | Result |
|---|---|
| NIFTY ~ BANKNIFTY return correlation | **0.82** over 314 common returns (threshold 0.8) |
| Proposals created | 29: trend breakout 13, momentum 9, trend pullback 6, reversal 1 |
| Held as correlated (GR-03) | **9**: the second index's proposal on the same side |
| Targets kept / dropped as beyond structure | 83 / 4 |
| Other skips | no setup 178, below minimum rank 37, reward:risk below minimum 34 |
| Evidence on created candidates | supporting 101, contradicting 0, missing 58 (no regime source; Kite index bars carry no volume) |

**Contradicting 0 is expected here, not a gap.** Without a regime source, the only contradicting factor that can appear is an opposed higher timeframe. That factor costs 25 points, which puts the proposal below the minimum rank, so it is skipped. The correlation of 0.82 sits just above the default threshold: the threshold is an owner-tunable assumption (`TWINS_OPPORTUNITY_CORRELATION_THRESHOLD`).

### 4b. Validation against the history (Phase 9 priority 1, `opportunity-validation-v1`)

`scripts/research/opportunityValidation.ts` replays the scan bar by bar as the cycle runs it:
- a duplicate key is created once;
- a newer setup supersedes the older one;
- the correlation hold sees the active candidates;
- every active candidate is revalidated on the last close.

It then measures with the platform's OWN evaluators:
- the outcome evaluator `outcome-eval-v1`;
- the deterministic risk engine `preflightRisk` + `sizePosition` + `assessRisk`;
- the scan's own fingerprints.

It is READ-ONLY and covered by a unit test on synthetic series (`tests/unit/scripts/opportunityValidation.test.ts`). The real run:

```bash
npx tsx scripts/research/opportunityValidation.ts ~/.twins-local/local/feed/owner-feed.ohlc.json NIFTY,BANKNIFTY NSE 200
```

The input is NIFTY + BANKNIFTY, 329 bars of 15 minutes each (30 Oct – 19 Nov 2026, Kite, stale and labelled FIXTURE), with 130 replayed slots. The full output is in the notes folder (`phase9-opportunity-validation-19nov.json`).

| Measure | Result | Reading |
|---|---|---|
| Candidates created | 22: trend breakout 9, momentum 6, trend pullback 6, reversal 1 | — |
| Candidate quality (outcome-eval-v1, candidate lifetime 240 minutes) | target before stop **2**; stop before target **4**; entry never reached **9**; entered and still open at expiry **7** | Sample far too small for a rate. Gross over the 6 resolved: −2R (mean −0.33R). |
| False positives | 4 stopped out, all trend breakouts | a hint for the breakout family, not a conclusion |
| Lifecycle in the replay | 14 superseded by a newer setup, 3 expired, 2 stop breached, 2 target reached before entry | supersession dominates: the same setup class re-fires on most later bars |
| Duplicate exposure (GR-03) | **16 proposals held**. Their outcomes agree with the holding candidate's in **5 of 16**. 5 held outcomes are unverifiable: 4 have stop and target in the same bar, 1 has no data in its window. | NIFTY and BANKNIFTY correlate at 0.82, yet the stop/target outcomes diverge often. The hold removes doubled exposure, but it also drops the other index's own path. The threshold (default 0.8) is an **owner decision**. |
| Missed candidates (HINDSIGHT) | 1 ex-post 2R move in 520 slot-and-side checks; not captured (the scan's reason: `BELOW_MIN_RANK`) | the stop is the scanner's own (1.5 ATR); one target at 2R |
| Evidence lineage | **22 of 22** on every check: the series fingerprint recomputed from the exact bars read, the config hash, the engine and detector versions, the family, kept levels equal stored targets, and the balance present | — |
| Risk validation (deterministic engine, TEST-ONLY terms) | At the 0.05 tick: **21 of 22 refused `PRICE_OFF_TICK`**. With the tick isolated (0.01): **22 of 22 refused `REWARD_TO_RISK_TOO_LOW`** at a 1.5 minimum, all pass at 1.0. | two engine defects, below |

**Defects found by the validation** (V-1 FIXED on 27 Nov, see below; V-2 waits for the owner):
- **V-1. Levels are not on the instrument's tick.** The setups round to 0.01, while index levels, option premiums and most NSE prices move in 0.05 steps. The risk engine refuses such a level (`PRICE_OFF_TICK`).
  - For an index this does not bite in production: an index has no instrument terms and is traded only through a chosen contract (D22).
  - Any equity universe would be refused outright.
  - Fix: round each level to the tick from the instrument reference, the stop away from the entry and the targets toward it. The tick must come from the instrument reference, never from a guess.
- **V-1 FIXED** (`packages/opportunity/src/ticks.ts`, `tick-alignment-v1`; 6 unit tests).
  - The scan now asks for the instrument's tick, from the SAME instrument terms the risk engine sizes with (the worker passes its spec provider's answer), and puts every level on it before anything is ranked or screened. It never moves a level in the setup's favour: the entry to the nearest tick, the stop away from the entry, targets toward it; a target that lands on or behind the entry is dropped; a setup left with none is recorded `TICK_ALIGNMENT_VOID`.
  - An unknown tick moves nothing and is recorded as missing evidence (`TICK_SIZE_UNKNOWN`). That is the case for an index, which has no instrument terms.
  - **Rerun on the 19 Nov bars with a 0.05 tick:** `PRICE_OFF_TICK` is gone (0 of 22); lineage is still 22/22.
  - **The rerun also sharpens V-2.** Because the alignment moves targets toward the entry, a first target of exactly 1R becomes slightly less, so the candidates are now refused `REWARD_TO_RISK_TOO_LOW` even at a 1.0 minimum (21 of 22).
- **V-2. The first target is always 1.0R, and the risk engine judges the first target only** (`packages/planning/src/risk.ts:158`).
  - The scanner's own screen requires 1.5R open to its reference target (the second).
  - So under any policy minimum above 1, every scanner candidate is refused `REWARD_TO_RISK_TOO_LOW`.
  - The live instance has no user risk policy yet (read-only check), so this has not acted there.
  - **Owner decision:** either the risk rule judges the reference target, or the scanner's first target starts at the policy minimum. It is not changed silently.
  - **Interim in place (27 Nov, OWNER TO CONFIRM; the risk engine's rule is unchanged):**
    - The scanner's first target starts at the policy minimum, as configuration: `TWINS_OPPORTUNITY_FIRST_TARGET_R`, default 1.5. The ladder is [1.5, 2, 3]; with 1 it is the original [1, 2, 3].
    - After the tick alignment the first target is kept at or above that minimum on the stored levels (`ensureFirstTargetR`).
  - **Rerun on 19 Nov with a 0.05 tick:** the risk engine blocks **0 of 22** at either minimum; all are RESTRICTED only because the terms are test-only. Lineage is still 22/22.
  - **The cost, for the owner's decision:** on this small stale sample **no** candidate reached a 1.5R first target before its stop (4 stopped, 9 never entered, 9 still open at expiry). At 1R, 2 had. The sample is far too small to choose between them, so this is evidence, not a verdict.

### 4c. Flaky test, root cause (Phase 9 priority 1)

**`providerStatus` "two reads give identical bodies".**
- **Cause.** The test built the route with a live clock, while the kite runtime file written by the previous test stays in place. Each read therefore carried `runtime.ageSeconds`, rounded to the second.
- **Reproduced.** The same state read 200 ms apart, across a half-second edge, goes 0 s → 1 s, so the bodies differ.
- **Fix.** The test's clock is frozen for the comparison; the assertion is unchanged.
- **Proven both ways.** With a forced 700 ms gap between the reads, the frozen clock passes 12/12, and the old live clock fails every time. Five clean runs on a fresh database.

**Accessibility failures that reduced motion had only hidden** (`riskStress`, `feedAnalytics`, `adminIdea`).
- **Cause.** A fold fades in from opacity 0 over 0.2 s (`desk.css` `fade-in`). Axe measures colours as they are on screen, so axe caught inside the fade reports a contrast that nobody sees once it settles.
- **Reproduced.** All page animations were slowed 10× through the browser's DevTools protocol. Axe immediately after opening the fold reported `color-contrast` in 4 of 6 runs; axe after the animations finished reported nothing, 6 of 6.
- **Fix.** A `settled()` helper in `e2e/fixtures.ts` waits until every finite animation has finished; spinners and skeletons loop forever and are ignored. The three specs now measure the DEFAULT motion setting instead of emulating reduced motion.
- **Result.** 21/21 three times on step 9; 23/23 on steps 6–8.
- **Not changed.** Ten older specs still emulate reduced motion, as the repository's convention ("axe measures settled colours"). That is a possible follow-up, not a defect.

## 5. Not done here, decisions for the owner, and one correction

- **Trader policy origins (owner decision).** The trader policy (0071) still lists only TELEGRAM and INDEPENDENT as origins. A trader whose policy names origins explicitly does not receive administrators' ideas; a policy of "all origins" does. Letting a policy name ADMIN_IDEA needs a migration on `trader_policies`, so I left it for the owner.
- **Signal-integrity waiver (owner to confirm).** An idea, like a scanner candidate, has no parsed message, so the signal-integrity agent is waived for it under the same rule as D17b. Every other agent and gate is unchanged.
- **Admin approval gate (GR-05)** is step 10, not this step.
- **Revalidation history.** A revalidation that changes no state (VALID, UNVERIFIABLE) is still recorded only as `last_validated_at`. Keeping each check needs its own append-only table (a migration). The audit chain is not the right place: it would take one row per active candidate per cycle.
- **Learning funnel.** The outcome funnel counts the TELEGRAM and INDEPENDENT origins; administrators' ideas are in neither, and get their own funnel in Phase 9.
- **Contract choice (D22)** still applies to scanner candidates only.
- **Correction to the steps 6–8 report.** That report gave the browser suite as 1 245/5, with the 5 fixed by adding the stub route. The full rerun on 6–8 (requested for this checkpoint) found **one more failure**: 1 249 passed, 1 failed.
  - The test was `alerts-observability` "Data Sources … no fresh/stale verdict". It predates step 8 and asserted that no "fresh"/"stale" word appears on the page.
  - Step 8's feed panel now shows the SERVER's freshness verdict (freshness-policy-v1), so the assertion counted 4. In the first run the stub served no panel, which is why this did not show.
  - **Fix:** the assertion is scoped, not removed. The observability sections must still carry no verdict, and every verdict on the page must be inside the feed-quality panel, tagged with its server state.
  - On the 6–8 build the spec and `feedAnalytics` then pass 16/16. The patch in the notes folder is refreshed.

## 6. Regression (worktree, steps 6 + 7 + 8 + 9 together), 27 Nov 2026 after the reboot

**Machine conditions.** After the macOS 27.2 update and reboot, the system's `Siri AI` process used about 130% CPU continuously and Spotlight was re-indexing; the load average was 30–60 on 10 cores. Every timeout below was rerun in isolation and its duration measured: none is a defect in the code under test.

| Check | Command | Result |
|---|---|---|
| Backend type check | `npm run typecheck` (`tsc -b`) | 0 errors |
| Backend lint | `npm run lint` | 0 errors (1 848 style warnings, repository-wide) |
| Backend unit | `npx vitest run --maxWorkers=4 --minWorkers=1` | **5 434 passed / 0 failed** (380 files). Includes the secret-scan gate: D-3's six synthetic values are now assembled at runtime and the scanner is unchanged; 3 021 tracked files, no findings. The auth hostile-hash test now has a stated budget: six FULL-cost scrypt derivations by design, measured at 0.6–1.8 s each. |
| Integration, fresh throwaway database (91 migrations) | `npx vitest run --config vitest.integration.config.ts` | **Pass 1**, 46 min under the load above: 1 932 passed / 17 failed, all timeouts; each failing file then passed alone, 41/41. **Pass 2**, 19 min: **1 948 passed / 1 failed / 57 skipped** (the guarded crash and rehearsal suites). The one is `r5EndToEnd` "standing can be LOST", a 20 s timeout; alone the file passes 12/12 in 8.7 s. Its cycles go through every account and candidate in the shared database, the same cause as the `marketFeedScope` budget. Both are root-caused together in Phase 5 stabilisation. |
| Frontend type check / lint | `npx tsc --noEmit`, `npx eslint .` | 0 / 0 errors |
| Frontend unit | `npx vitest run --maxWorkers=4` | **827 passed / 0 failed**. Pass 1 with one worker per core had 2 timeouts under the load. Alone, the slowest of them takes 442 ms against its 5 s limit. |
| Frontend production build | `npx next build` + `prepare:standalone` | OK, `BUILD_ID` `tXYn5Sz-8HGGF6qcIdJZs` |
| Browser suite, spare ports 3170/4070, stub API | `npx playwright test` (all 38 spec files, 1.1 h) | **1 257 passed / 0 failed / 0 flaky**. Then the three specs moved to `settled()`: 21/21, three times. On steps 6–8, the changed specs plus the Data Sources spec: 23/23. |
| Historical validation | `npx tsx scripts/research/opportunityValidation.ts …` | §4b; its unit test passes |
