# TWINS production readiness master report

*2 December 2026. Programme: complete audit, gap closure and verification. Chief Engineering Agent: Claude (coordinator), with 7 read-only audit agents (Phase B), 6 implementation agents (Phase C) with non-overlapping file ownership, 3 support agents (register consolidation, test fixing, step-45 completion). Every number below comes from a run recorded in this report's sources; nothing is estimated as a test result.*

Companion documents: `COMPLETE_GAP_REGISTER.md` (310 gaps), `PRODUCTION_READINESS_SCORECARD.md` (scores and evidence), `ARCHITECTURE_AND_DEPENDENCY_MAP.md`, `SECURITY_READINESS_REPORT.md`, `TRADING_AND_RISK_READINESS_REPORT.md`, `INFRASTRUCTURE_AND_RECOVERY_REPORT.md`, `USER_DECISION_REGISTER.md`, `PRODUCTION_DEPLOYMENT_PLAN.md`, `RUNBOOK_OPERATIONS.md`, the audits in `audit/` and the implementation reports `PHASEC_*.md`, `STEP45_*.md`.

## A. Current project status

| Item | Value |
|---|---|
| Live (deployed) commit | **3a7ebea** on :3180 (step 44, 29 Nov) |
| Latest repository commit | **ba89917** (Phase C), on top of 9282a53 (step 45); branch `feat/p5-step37-emergency-policy`, worktree `p5-step37`; **not pushed** (63+ commits ahead of the remote) |
| Migrations | repository **107** (0000-0106); live **103** (0000-0102); pending on live: 0103-0106 |
| Disk | 12 GiB free of 228 GiB (94% used) on 2 Dec 22:30 UTC; it was 3.4 GiB this morning |
| Docker | healthy (Docker Desktop restarted by force on 1 Dec after a hang) |
| API | ok, `appEnv: staging`, `tradingMode: paper`, `liveTradingEnabled: false` |
| Database | PostgreSQL 16 healthy, 103 of 103 migrations, verify-db all checks passed (2 Dec 06:52 UTC) |
| Redis | healthy |
| Telegram capture | READY, 3 channels; ~126 messages; latest 2 Dec |
| Trading mode | **paper only**; live trading locked in code (four independent locks) |
| Last backup | `twins-local-20261202T064916Z.dump` (same disk) |

## B. Complete gap summary (`COMPLETE_GAP_REGISTER.md`)

345 audit gap IDs, deduplicated to **310 gaps**.

| Status | Before Phase C | After Phase C |
|---|---:|---:|
| VERIFIED (in the repository) | 98 | **140** (36 of the 42 new ones are NOT deployed) |
| IMPLEMENTED_NOT_VERIFIED | 51 | 47 |
| PARTIALLY_IMPLEMENTED | 59 | 39 |
| NOT_IMPLEMENTED | 40 | 19 |
| BLOCKED_USER_DECISION | 36 | 39 |
| BLOCKED_EXTERNAL | 12 | 12 |
| BLOCKED_INFRASTRUCTURE | 2 | 2 |
| DEFERRED_WITH_REASON | 12 | 12 |
| **Open CRITICAL** | 14 | **13** |
| **Open HIGH** | 38 | **31** |

The 13 open CRITICAL gaps are almost all owner, infrastructure or data items: RK-01 (no risk policy), RK-02/MD-18 (no sizing terms), RK-21 (STOP gap ceiling, decision R2), MD-03 (no fresh market data), IN-01, IN-02, IN-03, IN-07, IN-08 (laptop host, no supervision installed, no external alerting), BR-01, BR-02, BR-06, BR-07 (no off-host backup, single vault-key copy, restore never rehearsed).

## C. Production readiness score

| Domain | Weight | Baseline | Now (repository) | Contribution |
|---|---:|---:|---:|---:|
| Trading and execution | 15% | 52% | 66% | 9.90 |
| Risk and capital | 15% | 45% | 55% | 8.25 |
| Market data and instruments | 10% | 38% | 44% | 4.40 |
| Backend and database | 10% | 60% | 70% | 7.00 |
| Security and access control | 12% | 66% | 76% | 9.12 |
| AI, research and learning | 8% | 42% | 46% | 3.68 |
| Frontend and user workflows | 7% | 72% | 78% | 5.46 |
| Infrastructure and availability | 10% | 20% | 28% | 2.80 |
| Backup and recovery | 8% | 30% | 38% | 3.04 |
| Testing, CI/CD and operations | 5% | 55% | 68% | 3.40 |
| **Total** | 100% | **47.8** | | **57.1** |

- **Repository: 57 / 100.**
- **Live: about 48 / 100**, unchanged until deployed.
- **Classification: Advanced development. Confidence: Medium.**
- Evidence per domain: `PRODUCTION_READINESS_SCORECARD.md` section 3.
- Why not higher:
  - no paper trade has ever run on real data;
  - the host is a shared laptop;
  - recovery has never been tested off the machine;
  - the step-45 and Phase C fixes are not on the live instance.

### Hard gates

| Gate | Repository | Live |
|---|---|---|
| Critical security vulnerabilities | PASS | PASS |
| Authentication / authorization | PASS | **FAIL** (fix not deployed) |
| RLS / cross-user leakage | PASS | **FAIL** (admin-to-admin) |
| Trading risk controls verified | **FAIL** (fixed defects verified; no policy, sizing terms or regime input exist; never run on real data) | FAIL |
| Safe order execution | PASS | **FAIL** (TR-08, TR-16 live) |
| Live-trading access controlled | PASS | PASS |
| Recovery of critical data | **FAIL** | FAIL |
| Order / position reconciliation | PASS in tests, never exercised live | not exercised |
| Production deployment and monitoring | **FAIL** | FAIL |
| Critical data integrity | PASS | PASS |

**TWINS is not production-ready.** 3 gates fail in the repository, and 6 fail on the live instance.

## D. Critical blockers to safe production use

1. **No production host.** The instance runs on a shared laptop with no supervision. Measured uptime last week was about 81%, with two disk-full outages; at the worst it was down about 32 of 33 hours.
2. **No tested recovery.**
   - Backups are manual and kept on the same disk.
   - No off-host copy of live data has ever existed.
   - The vault keys exist only in the login Keychain.
   - The restore rehearsal has never been executed.
3. **No external alerting.** Outages went unnoticed.
4. **Nothing to trade with.**
   - 0 risk policies and 0 sizing terms or fee schedules.
   - No market data since 19 Nov (the Kite daily sign-in has not been done in market hours).
5. **The live instance has known defects that are fixed only in the repository:**
   - the admin-to-admin read leak and platform-policy writes by any admin;
   - unbounded MARKET entries;
   - a kill switch that lets entries fill;
   - lost exits;
   - no disk guard.
6. **GitHub repository is public**, and hosted CI has not run on the last 60+ commits.

## E. Completed engineering work

| Commit | Content | Evidence |
|---|---|---|
| 9282a53 | **Step 45:** stop-entry orders (0103, NULL-safe CHECK), options contract master (0104), security fixes (0105), host disk guard, outage guard, provider reconciliation, gap-register refresh | full regression 2 Dec morning |
| ba89917 | **Phase C:** trading/risk guards (TR-08, TR-09, TR-13, TR-16, TR-17, RK-14, TR-11, TR-27, TR-34); security (SE-13 bot role, SE-08/SE-29 guards in 0106, APP_ENV, BFF body bound, owner-only contract-master apply, AI gateway fence); infra (outage-survival test, launchd templates, scheduled backup with status and prune, restore rehearsal, migration guard, readiness endpoint, queue retention, Redis cap, audit-verify, production compose with TLS and secret files, CI matrix, runbook); market data (Upstox ingestion and ticker wiring OFF, source preference, special sessions); intelligence (reparse report, backfill codes, scheduled RSS OFF, India event keywords); frontend (error boundaries, all-screen a11y sweep, step-45 e2e, stub fidelity, 24 px approval tick-boxes); 9 programme documents | see below |

### Verification after Phase C (coordinator runs on 2 Dec)

| Check | Result |
|---|---|
| Typecheck (root and frontend) | clean |
| Lint | 0 errors |
| Unit | 5945 passed |
| Frontend unit | 939 passed |
| Python capture | 135 passed |
| Integration (fresh PostgreSQL 16 + Redis 7, 107 migrations) | **2113 passed, 0 failed**, 58 skipped |
| Crash recovery | 20 passed, 1 skipped |
| Outage survival | 1 passed |
| Playwright e2e (1371 tests) | 1334 passed on the first run; the 37 failures were fixed and re-run green |
| Secret scan | clean |
| `npm audit` (root) | 0 high / critical; 8 moderate, unreachable |
| `npm audit` (frontend) | 0 |

**Real defects the verification itself caught:**
- 0103 accepted stop orders with NULL prices.
- Approval tick-boxes were below the WCAG 2.2 target size.
- Migration 0105 opened a bot door to the API role (SE-13).
- The new fail-closed entry hold needed the crash-test child to carry an explicit safety state.

**Not run:**
- hosted CI;
- a real-backend browser journey;
- the restore rehearsal;
- the launcher end to end;
- a build of the production compose;
- the 34 Docker module-runner tests (image absent).

## F. User decisions (full list with defaults: `USER_DECISION_REGISTER.md`)

Only these need you now:

1. **Make the GitHub repository private** (U1). Recommended: yes. No secrets are committed, but the whole design is readable by anyone.
2. **Paper auto-execution rule for one trader** (U2). Recommended: switch it off until the deploy.
3. **Approve the deploy of step 45 + Phase C to :3180** (U3).
   - Recommended: yes, after a backup and the new restore rehearsal.
   - Effect: closes the live security and execution defects.
   - Behaviour changes:
     - ranged plans size smaller;
     - entries do not fill under the kill switch or after 15:15 IST;
     - MARKET entries never chase beyond the plan.
4. **STOP entry gap ceiling** (R2). Recommended: an implicit limit at the worst planned entry.
5. **Enter the first risk policy and the official lot/tick/fee terms** (R10, B3). Nothing can be sized until you do. Only you have the official documents.
6. **NSE holidays and special sessions** (D3). Without them, after deploy the stale-data alert fires every weekend (fail-closed).
7. **Host, alert destination, off-host backup, second key copy** (I1-I4). Recommended:
   - DigitalOcean Bangalore 4 vCPU / 8 GB, about $48-62 a month;
   - alerts through the Telegram relay;
   - Cloudflare R2 with a new key;
   - an encrypted offline copy of the vault key ring.

## G. External dependencies (never send secrets in chat; each is entered by you in the app or Keychain)

| Need | For | Where it goes |
|---|---|---|
| Kite Connect subscription active, plus daily sign-in in market hours | fresh market data | Integration Hub → Zerodha Kite |
| Upstox app key, secret and daily sign-in (optional) | second provider and reconciliation | Integration Hub |
| SMTP provider with a verified sending domain | Access Codes and resets by e-mail | Integration settings |
| Alert destination (Telegram chat / webhook) | outage alerts | alert relay settings |
| Off-host object storage (R2/B2) bucket and a new key | backups | `offhost.env` + Keychain |
| FRED API key | macro agent, regime | Integration Hub |
| Official NSE holiday and special-session list; index constituents (licence) | calendar; breadth | Platform datasets / settings |
| Licensed historical and expired-options data | backtests, calibration | Platform datasets |
| A dedicated VPS | production host | owner purchase |
| Hosted CI (push to GitHub after making it private) | CI evidence | GitHub |
| PIB / RBI / SEBI / Moneycontrol permissions | news sources (currently refused by robots or terms) | permission e-mails |
| Independent third-party security review | XC-09, live-trading consideration | external reviewer |

## H. Deployment readiness

| Level | Status |
|---|---|
| Not deployable | — |
| **Deployable to a development environment** | **YES** (current state) |
| Ready for staging | **No**. Needs a host and the production compose built and run with TLS and secrets |
| Ready for controlled paper-production | **No**. Needs staging, off-host backups, external alerts, a passed restore drill, a risk policy and sizing terms, daily market data, and the deploy of 0103-0106 |
| Ready for live-trading consideration | **No, and out of scope.** Live trading is locked in code |

## I. Next steps (smallest sequence to the next level)

**To a safe live :3180 (development, hardened); one to two hours with your approvals:**
1. Make the repository private, then decide on the auto-execution rule (U1, U2).
2. Approve the deploy:
   1. `backup`
   2. `restore-rehearsal`
   3. `pending-migrations` (expect 0103-0106)
   4. `build-backend`
   5. `build-frontend`
   6. `up`
   7. `verify-db`
3. Install supervision and the backup and audit timers (`supervise-install --yes services backup audit-verify`).
4. Set the alert destination.

**To staging:**
5. Buy the VPS (I1).
6. Deploy `infrastructure/production/` with TLS and secret files.
7. Restore the latest backup there and run the restore drill.
8. Push and confirm hosted CI green.

**To controlled paper-production:**
9. Enter the risk policy, sizing terms, fee schedule and holiday list.
10. Sign in to Kite daily in market hours.
11. Run the full money path once on the real stack: review → release → approve → paper order → exit.
12. Label the TG-10 sample to measure parser accuracy.
13. Turn on the off-host backups and verify a restore from them.
