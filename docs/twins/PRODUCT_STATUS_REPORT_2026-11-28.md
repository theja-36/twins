# TWINS: the complete status after step 41 (28 November 2026)

This report answers the owner's request of 28 November:
- complete the 21 partial requirements as far as they can be built;
- name the 8 that need the owner;
- build the one that was missing (EX-12);
- report on everything.

**Sources.** The row-by-row evidence is `REQUIREMENTS_REVERIFICATION_GR16.md`. The generator checked every cited file and phrase.

## 1. The answer in one table

| Status | 27 Nov (step 36) | 28 Nov (step 41) | Meaning |
|---|---|---|---|
| VERIFIED | 118 | **125** | Built, and an automated test asserts it. |
| PARTIAL | 21 | **15** | Built, with a named gap. Every remaining gap needs the owner, an outside source or real trading time (section 3). |
| BLOCKED | 8 | **8** | Built or ready; waits on the owner or an outside party (section 4). |
| MISSING | 1 | **0** | EX-12 is now built. |
| SUPERSEDED | 1 | 1 | — |
| **Total** | 149 | 149 | |

**Scope of what changed today:**
- **Done:** 7 rows moved to VERIFIED (EX-12, EX-06, RE-06, OL-06, PL-02, SZ-02, MD-06), on 7 local commits.
- **Not done:** 15 partials remain. I did not mark any of them done. Each one's missing piece cannot honestly be built without the owner's decision, an outside data source, or real paper trades over time. Section 3 says which.

**Still true (unchanged by today's work):**
- The live system has 0 real decisions, 0 paper trades and 0 risk policies.
- The code is far ahead of the real-data operation.

## 2. What was built today (steps 37–41)

Committed locally on `feat/p5-step37-emergency-policy` (worktree `.claude/worktrees/p5-step37`); nothing is pushed. **Deployed to `:3180` at 14:03 UTC** after the owner's "Yes, deploy" (`32cb2dd`, 100 migrations, verify-db 59/59; `DEPLOY_P37_P41_2026-11-28.md`).

| Step | Commit | Rows | What it does | Migration |
|---|---|---|---|---|
| 37 | `c3e620e` | **EX-12** (was MISSING) | **The emergency-position policy.** <ul><li>For the kill switch, a trader's daily-loss halt and drawdown halt, the owner chooses LEAVE_PROTECTION, TIGHTEN_TO_BREAKEVEN or CLOSE_ALL.</li><li>Versioned, append-only and audited; a policy is never overwritten unread.</li><li>**With no policy, an emergency changes nothing.** It is reported as POLICY_MISSING and alerted (D-035).</li><li>Several modes at once: the most protective configured action. An unreadable state: no action.</li><li>Admin screen **Emergency policy**.</li></ul> | 0098 |
| 38 | `4f2dee7` | **EX-06, RE-06, OL-06** | **The management policy.** <ul><li>A position is bound to the version in force when the trader executed it; none means the fixed rules.</li><li>At each checkpoint target, a continuation review (thesis intact, time left) is stored with its checks.</li><li>Only the permitted action follows: a tighter stop (breakeven, or lock in part of the risk) or an exit of what remains. A thesis invalidation can exit what remains, if the policy says so.</li><li>The replay compares **source plan vs fixed TWINS rules vs adaptive TWINS** on identical cases.</li><li>Admin screen **Management policy**; a **Management** column on Trading.</li></ul> | 0099 |
| 39 | `dca69e6` | **PL-02** | **A separate TWINS_PLAN for every case**, shown on the decision page. It never changes the source's levels. It contains:<ul><li>the permitted entry range (no chasing) and the validated stop;</li><li>every target typed (partial exit in whole lots, review checkpoint, final objective);</li><li>lot-feasible partial exits;</li><li>the continuation rule, the thesis rule and the time exits;</li><li>the emergency fallback;</li><li>everything absent, listed.</li></ul> | — |
| 40 | `ac14348` | **SZ-02** | **A real defect fixed.** Funds already held by open paper positions were counted as available again, so two positions could each use the whole capital. <ul><li>Sizing now uses the uncommitted funds.</li><li>A short equity must fit at its full notional.</li><li>A sold derivative stays refused (no margin model).</li></ul> | — |
| 41 | `1be7d05` | **MD-06** | **Proof of a feed outage and reconnect.** <ul><li>On stale data nothing acts: the entry waits, and no exit is taken even below the stop.</li><li>Fresh again: it fills, and the stop acts.</li></ul> | — |

Each step has its own record: `PHASE9_STEP37_EMERGENCY_POLICY.md` to `PHASE9_STEP41_FEED_OUTAGE.md`.

**A defect found by testing and fixed before commit.** On the Emergency policy screen, the "approved" confirmation vanished when the page re-read the new version. The browser test caught it; the screen test now guards it.

## 3. The 15 PARTIAL rows: what exactly is missing, and from whom

| Row | What exists | What is missing | Needed from |
|---|---|---|---|
| TG-02 | A bounded history read (50 messages / 7 days; the registry import up to 500 / 30 days), stopping on a rate limit. Re-running is safe. | A deep backfill with checkpointed resume. | **You.** D-038 deferred it: the depth and rate, and permission to call Telegram on your account. |
| TG-05 | Every deletion Telegram reports while connected is recorded once. | Deletions made while disconnected. | **Telegram (platform limit).** Detecting them would mean re-fetching stored messages from your account: your call. |
| CL-03 | A deterministic parser (v4) that extracts the fields and flags missing or ambiguous ones. | Free-form text outside its grammar is refused, not extracted. | **You.** Model extraction means switching on AI routes (OpenRouter cost). |
| MD-03 | Effective-dated instrument terms and fees, entered on the platform-data screen. | An automatic instrument-master feed. | **You (O5/O6):** the Kite instruments dump, or NSE contract files. |
| MD-05 | Option snapshot import and a live snapshot history (OFF). | Expired-option history; intrabar quotes. | **A licensed data source (you).** |
| RA-03 | The constituents and news agent. | Full sources. | **You (D18):** news and constituent sources. |
| MA-01 | The untrusted-text boundary, the budget hard stop and governance. | The model-assisted components are not running (every model route is OFF). | **You:** which AI routes to switch on. |
| RE-02 | Timestamps and provenance on market and news context. | Full sources. | **You (D18).** |
| RE-05 | Calibration and abstention. | Calibrated real outcomes. | **Time.** At least 20 real paper outcomes per strategy, which needs the system running on real data. |
| RE-13 | The news, sentiment and constituents assessment. | Full sources. | **You (D18).** |
| SZ-01 | Trader-approved risk budgets, enforced; size multipliers already used for regime, volatility, events, liquidity and drawdown. | **Validated quality tiers** that change the budget. | **You:** a tier rule (which evidence makes a tier, and how much each tier's budget is cut). I did not invent one. |
| SZ-14 | Combined exposure is capped; source trust and confidence feed the risk flow in code. | Calibration on real outcomes. | **Time** (as RE-05). |
| XC-03 | Verified local backups. Off-host encrypted backup, verify, restore drill and retention prune are all built. | The off-host destination and the retention values. | **You (O4, GR-13).** |
| XC-04 | Ops health and alerts, plus the alert relay (webhook and Telegram, CRITICALs retried). | An alert destination. | **You (O3).** |
| XC-08 | Pinned builds and the CI workflow, in the repository. | A hosted CI run. | **You:** permission to push (nothing is pushed). |

## 4. The 8 BLOCKED rows: your decisions

| Row | What it waits on | Your decision or action |
|---|---|---|
| **TG-10** | The TG-10 labelling. It is deployed and the pilot is decided (you label all 97; a second administrator labels the first 50). | **Label the 97 messages** on Monitoring → Message labels. Then decide the full evaluation sample (recommended 300 messages once stored). |
| **MD-01** | Real broker entitlements. | **Kite (O5):** a Kite Connect plan, or the daily sign-in. The token expired 25 Nov. |
| **EV-03** | Index constituents and weights. | **Choose a source (D18).** |
| **RA-01** | Macro data. | **Provide a FRED key**, or choose another macro source (D18). |
| **RA-07** | Event scenarios are measured only from real history. | **Supply a `twins-economic-calendar-v1` history** (at least 10 events per kind) and a daily NSE:NIFTY platform dataset (REAL or DELAYED). |
| **RE-12** | Calendar and macro context. | **The NSE holiday list and the macro source (D18).** |
| **XC-07** | Provider terms, permissions and regulatory questions. | **You, with legal review** where needed. |
| **XC-09** | An independent security review of the security-critical code. | **Engage an independent reviewer.** |

**Decisions created by today's builds.** The code exists; the content is yours:
1. **The emergency-position policy (D-021).** What each of kill switch, daily-loss halt and drawdown halt does to open positions. Until you approve one, an emergency changes nothing.
2. **The management policy (D-011).** What a passed and a failed continuation review do, the share of risk to lock in, the minimum minutes left, and what a thesis invalidation does. Until you approve one, the fixed rules alone manage positions.
3. ~~Deploying steps 37–41~~: **done** at 14:03 UTC on your "Yes, deploy" (backup `twins-local-20261128T140115Z.dump`, verified). No policy is approved yet, so nothing behaves differently until you approve one.

## 5. Test evidence

Full regression on FRESH throwaway databases (never the live containers): `1be7d05`, with integration and browser rerun on `ba87404` (a test-only fix):

| Suite | Result |
|---|---|
| Type-check (root) | 0 errors |
| Lint (root) | 0 errors (1 955 warnings, none new in kind) |
| Secret scan | 3 238 tracked files, no findings |
| Unit (root) | **5 625 / 5 625** (406 files) |
| Integration (real PostgreSQL, 100 migrations) | **2 039 passed, 0 failed**, 57 skipped (the opt-in suites). The first full run found 1 failure: a contract test that did not yet declare the new `twinsPlan` key. It was fixed in `ba87404`, and the rerun on a fresh database is clean. |
| Crash recovery (real SIGKILL) | **21 / 21** |
| Frontend type-check / lint / unit | 0 errors / 0 errors / **881 / 881** |
| Browser (built app; stub backend on 4070, web on 3170) | **1 281 / 1 281** (light and dark, both roles) |

**Targeted proofs per step** (each in its step record):
- EX-12: 6 integration and 8 unit tests;
- management: 6 integration, 7 unit and 5 replay tests;
- TWINS_PLAN: 1 integration and 4 unit tests;
- funds: 1 integration and 4 unit tests;
- outage: 1 integration test;
- screens: 3 + 2 + 22 + 16 + 22 tests;
- browser: 38/38 on the affected specs.

## 6. Live system

| | |
|---|---|
| `:3180` | **`32cb2dd` (steps 1–41), 100 migrations, verify-db 59/59**, deployed at 14:03 UTC. The step 36 deploy was c847ee8 at 10:40 UTC. |
| Real activity (10:40 UTC) | 0 decisions, 0 paper trades, 0 outcomes, 2 candidates, 97 Telegram messages, 0 datasets, 0 risk policies. |
| OFF by design | Scheduler, option snapshots, Telegram follow-ups and counterfactuals stay OFF. Live trading is disabled; Kite is read-only. |
| Steps 37–41 | Deployed. Not pushed. No emergency or management policy is approved yet (both tables empty). Sign in once as administrator and as trader to check the new screens: I never sign in as your accounts. |

## 7. The honest picture

| Measure | Estimate | Basis |
|---|---|---|
| Build | **84%** VERIFIED (125 of 149) | Counted. Nothing is unbuilt, and every remaining gap is named above. |
| Real-data operation | about **25–35%** (unchanged today; my judgement) | The live system has no real decision, paper trade or risk policy yet. |

**The next milestone is the first real paper trade.** It needs:
- Kite access (O5);
- a trader with an Access Code, a capital profile and a risk policy;
- your two policies from today (optional: without them the fixed rules apply);
- the scheduler switched on (A-4).
