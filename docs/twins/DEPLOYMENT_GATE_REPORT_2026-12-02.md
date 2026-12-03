# TWINS pre-deployment gate report (2 Dec 2026)

*Phase 1 and Phase 2 of the owner's gate programme. Nothing was deployed, pushed, or changed on any server; no financial risk policy was changed. Supporting reviews: `GATE_RISK_BEHAVIOUR_REVIEW.md`, `GATE_MIGRATION_REVIEW.md`, `VPS_HOSTINGER_PLAN.md`, `COMPLETE_GAP_REGISTER.md`.*

## Phase 1: owner decisions recorded

| Decision | Recorded as |
|---|---|
| A. Repository `theja-36/twins` stays PUBLIC | no visibility, collaborator or history change; audit and report only |
| B. Trader paper auto-execution stays ENABLED as configured | verified, not touched |
| C. Deploy only after every mandatory gate passes + final confirmation | this report; no deploy |
| D. Production hosting on the EXISTING Hostinger VPS; no new VPS | audit started; read-only |
| Hard boundary | no financial risk policy or execution behaviour change without separate explicit approval |

## Phase 2: findings

### Release identity

| Item | Value |
|---|---|
| Live on :3180 | **3a7ebea** (pinned backend `~/.twins-local/backend`, BUILD_INFO 29 Nov 06:12 UTC); 103 migrations |
| Deploy candidate | **ee359f7** = 3a7ebea → 6166ed9 (docs) → **9282a53** (step 45) → **ba89917** (Phase C) → ee359f7 (docs); 296 files, +16,360/−473; 107 migrations |
| Working tree | clean (0 uncommitted, 0 untracked besides ignored build output) |
| Remote | 0 behind / **64 ahead** of `origin/feat/master-build`; nothing pushed |
| Build sources | backend: `git archive HEAD` (committed only, refuses dirty runtime code); frontend: working-tree build (clean). The other 27 worktrees are not involved |

### Public repository exposure (decision A)

- Pattern scan of all 473 commits on the public remote, with a custom scanner because gitleaks is not installed. It covered AWS/GitHub/Slack/OpenRouter/OpenAI/Google keys, private keys, Telegram bot tokens, database/Redis URLs with passwords, JWTs, Kite tokens and generic secret assignments.
  - **No real secret found.** Every hit is one of these:
    - a test fixture, e.g. a fake `AKIA…`, a fake PEM header, a fake bot token;
    - a placeholder, e.g. `TWINS_*` env names, `CHANGE_ME`;
    - a CI/loopback development credential (`twins_ci:ci_only_not_a_secret`, `twins:twins_…@127.0.0.1:15432`);
    - a checksum or image digest.
- No sensitive file names (`.env`, `.pem`, `.key`, `.dump`, sessions) were ever added. No personal e-mail domains or phone numbers were found outside test fixtures.
- **Note before any future push:** the 64 local commits are secret-scan clean (3,401 files). They do add operational detail to a public repository: live counts, partial user ids, host layout and this gate report. That is your call when you decide to push.

### Trader paper auto-execution (decision B), verified read-only

| Item | Live value |
|---|---|
| Rule | trader `0a852b9f…` (owner admin `d7cb7484`), version 6, **enabled**, min strength **85**, max **5/day**, mode **PAPER** (created 28 Nov 21:50 UTC) |
| Auto-release policy | **none** (0 versions): every signal waits for an administrator's review, so auto-execution acts only on signals an admin releases by hand |
| Effective today | nothing can execute: **0 risk policies**, 0 sizing terms, no market data since 19 Nov; 0 decisions, 0 paper orders, 0 positions |
| Safety controls on live | TRADING_ENABLED false; KILL_SWITCH off; INTAKE on; pipeline switch `on` (paper stages, 19 Nov) |
| Paper → broker | impossible in both 3a7ebea and HEAD (liveGuard, Kite allowlist, `liveAdapterGate` MOCK-only, `paper_orders` mode PAPER only); unchanged since 3a7ebea |

### Risk / execution behaviour in the deploy candidate (hard boundary)

The deploy candidate **changes execution and risk behaviour**. The Phase C work was done before you set the hard rule. An independent review (`GATE_RISK_BEHAVIOUR_REVIEW.md`, 745 + 97 unit tests passing) counts **17 changes**:

- **14 are financial-policy changes under your rule:**
  - TR-08: no MARKET chase beyond the plan.
  - TR-09: sizing at the worst entry; this also makes the reward-to-risk check stricter.
  - TR-13: kill switch and halts hold all entries.
  - TR-16a/b: exits never expire, and an expired exit is re-raised.
  - TR-17: exit capacity check.
  - RK-14: admin ceilings applied at evaluation.
  - TR-27: no entry fill after 15:15 IST.
  - TR-34: tick grid.
  - Step-45 STOP / STOP_LIMIT rules (5 items).
- **1 is governance:** platform policies can be written by the platform owner only.
- **2 are not policy.**

The reviewer rates **13 safer, 1 riskier, 0 unclear**. The riskier one is the step-45 **STOP without a limit**: it fills at the gap price with no ceiling.

- Example: 97 lots, approved loss 9,942.50. A gap to 106 loses 19,647.35 (1.98×); a gap to 130 loses 77,876 (7.8×).
- It is reachable only through the API (`stopPrice`), not the UI, the bot or auto-execution.
- Smallest fix if you reject it: refuse STOP without a limit (one line).

**Effect on today's live data:** none. There are 0 decisions, orders and positions. After deploy, in-flight ranged decisions would be re-sized smaller or invalidated (D3). Under auto-execution, a TR-08 refusal uses up the approval and one daily slot (D2).

**Other defects found (none can create a live order):**
- D4: TR-08/TR-09 consistency needs the execution entry slippage to equal 5 bps.
- D5: market/source/strategy-scope controls do not hold resting entries.
- D6: exit retry stops after 50 attempts.
- D7: STOP_LIMIT has no trigger memory.
- D8: a repeat request with a different order type is answered silently.
- D9: clock skew can delay a trigger.
- D10: the entry window ignores exchange holidays.
- D11: intake-off now also freezes resting entries.

None was fixed, because each touches execution behaviour.

### Migrations 0103-0106 (`GATE_MIGRATION_REVIEW.md`): CONDITIONAL GO

- All 103 applied hashes and timestamps match the repository. The pending `when` values are strictly greater. The new migration guard will pass.
- The whole batch runs in one transaction, which takes milliseconds at live volumes:
  - `paper_orders` 0, `paper_fills` 0, `audit_events` 1,037, policy tables 0;
  - `agent_definitions` 13, `news_sources` 2, `twins_txn_identity` 1.
- No existing row can fail a new constraint. No business data and **no financial risk value** changes.
- Role changes:
  - `twins_app` and `twins_system` lose the old 0101 bot doors and never get the 0105 doors.
  - New role `twins_trader_bot`.
  - `twins_app` gains read access to the migration ledger.
- Rollback means restoring the pre-deploy backup. **A code-only rollback to 3a7ebea is not safe**: the old code cannot approve platform policies under 0106. `twins_trader_bot` survives a restore and can be set to NOLOGIN.
- Conditions:
  - `build-backend` at ee359f7 first: the pinned copy is still 3a7ebea, so `up` would apply nothing.
  - A fresh backup + `restore-check`.
  - `down` before migrating, to avoid the old-code/new-grant window and the `twins_txn_identity` lock.
  - Pre-flight queries Q1-Q10.

### Backups and recovery

| Check | Result |
|---|---|
| Latest dump `twins-local-20261202T064916Z.dump` | sha256 **OK**; archive readable: 2,715 TOC entries, 219 tables of data, PG 16.15; `.keys.txt` lists the vault key ids |
| Restore of that dump into an isolated database | **NOT RUN** in this phase |
| Off-host encrypted copy of live data | **NONE EXISTS** (no approved destination) |
| Vault key ring | single copy in the Mac login Keychain; no escrow |
| Hostinger VPS weekly backups | exist (VPS-level, Düsseldorf node, latest 26 Nov), but are not TWINS data |

**Off-host backup and vault recovery requirements:**
1. An object store you approve: Cloudflare R2 or Backblaze B2, free tier at this size. The account and bucket are created by you.
2. A dedicated write-only key stored in the Keychain (`offhost.env` names only).
3. Encryption with the repository's envelope (`packages/backup`); the encryption key is kept separately from the store.
4. Retention, to be approved (proposal: 14 daily, 8 weekly, 6 monthly).
5. A weekly restore verification.
6. An encrypted second copy of the vault key ring (`k20261116`) in an offline store you control: password manager or hardware-encrypted drive. Without the key ring, a restored database cannot open its 11 stored credentials.

### The 13 critical gaps (register status today)

| Gap | Item | Status | Closes by |
|---|---|---|---|
| RK-01 | per-trader risk policy | BLOCKED_USER_DECISION (0 live) | trader/owner enters a policy (financial: yours) |
| RK-02 / MD-18 | official sizing terms + NFO fees | BLOCKED_USER_DECISION | owner enters NSE circular data |
| RK-21 | approved max loss holds for every fill | BLOCKED_USER_DECISION | STOP gap-fill decision (R2) + deploy |
| MD-03 | fresh market data in hours | BLOCKED_EXTERNAL | daily Kite sign-in in market hours |
| IN-01 | production host | NOT_IMPLEMENTED | existing Hostinger VPS: **SSH access blocked** |
| IN-02 | availability ≥ 99% | NOT_IMPLEMENTED | host + supervision |
| IN-03 | process supervision | IMPLEMENTED_NOT_VERIFIED | install launchd (Mac) or compose restart policies (VPS) |
| IN-07 | external dead-man alert | NOT_IMPLEMENTED | destination + pinger |
| IN-08 | alert destination | BLOCKED_USER_DECISION | you name a destination |
| BR-01 | scheduled backups | IMPLEMENTED_NOT_VERIFIED | install the timer |
| BR-02 | off-host copy | BLOCKED_USER_DECISION | destination + key |
| BR-06 | full disaster rehearsal | PARTIALLY_IMPLEMENTED | run `restore-rehearsal`; clean-host rehearsal on the VPS |
| BR-07 | vault key escrow | NOT_IMPLEMENTED | you choose an escrow |

**The deploy to :3180 closes none of the 13.** It closes the live security and execution defects (admin isolation, TR-08, TR-16, ...), which are HIGH, not CRITICAL.

### Hostinger VPS (`VPS_HOSTINGER_PLAN.md`)

- **Verified through the Hostinger API:**
  - KVM 4: 4 vCPU, 16 GB, 200 GB, Ubuntu 24.04, **Manchester, UK**, up 46 days.
  - Last 7 days: CPU median 28%, RAM peak 10.6 GB, disk peak 131.5 GB (73 GB now).
  - No Hostinger firewall attached.
  - Ports 22, 80, 443 open, plus 8080 (unidentified). 443 serves "Theja's Kingdom" (Next.js).
- **SSH is refused** for root and agentops, with both local keys, including the key the panel lists. Containers, Coolify, Traefik, databases and the OS firewall are **unknown** until access is restored.
- **Capacity:** TWINS needs about 1.5-2.5 GB of RAM, which leaves ~3-4 GB at the existing peak. That is acceptable only with memory limits and images built elsewhere.

## Gate checklist

| # | Gate | Result |
|---|---|---|
| 1 | Release identity, clean tree, no unrelated worktrees | **PASS** |
| 2 | Public repository: no secrets / private data in history | **PASS** (pattern scan; not a gitleaks-grade audit) |
| 3 | Paper auto-execution enabled exactly as configured | **PASS** (verified, untouched) |
| 4 | Live trading off, broker read-only, paper cannot route live | **PASS** |
| 5 | Deploy leaves financial risk behaviour unchanged | **PASS (owner-approved)**: on 2 Dec the owner approved the 13 safer changes ("Yes, as recommended"); every other risk behaviour is unchanged |
| 6 | STOP gap-fill policy | **PASS (owner decision)**: a STOP entry without a limit is REFUSED (`stop_entry_needs_limit`); STOP_LIMIT available; tests: unit 1,233, integration 12, frontend 940, e2e 49 |
| 7 | Migrations 0103-0106 compatible and safe | **PASS (conditional)**: procedure conditions listed above |
| 8 | Fresh verified pre-deploy backup | **PENDING** (taken at deploy time; last dump verified OK) |
| 9 | Isolated restore rehearsal | **PASS**: `restore-rehearsal` of `twins-local-20261202T064916Z.dump` into a throwaway container: restored in 4-5 s, verify-db all 59 checks PASS on the copy, 218/218 tables, 11/11 credentials opened with the Keychain key ring, container removed (status/restore-rehearsal.json, 23:50 UTC). A first-run bug in the new command (missing previous status file fatal under `set -e`) was fixed |
| 10 | At least one encrypted off-host backup | **BLOCKED**: no approved destination |
| 11 | Test suites | **PASS** as of 2 Dec: integration 2,113/0 failed, unit 5,945, frontend 939, Python 135, crash 20, outage 1, e2e 1,334 + 37 fixed; risk unit re-run 842 by the reviewer |
| 12 | Disk headroom (Mac) | **PASS (thin)**: 12 GiB free (94% used); launcher refuses below 5 GiB |
| 13 | VPS audit | **BLOCKED**: SSH access |

## Go / no-go

**NO-GO for deploying to :3180 now.** Unresolved:
1. **Gate 5:** your approval of the 14 behaviour changes (or an instruction to prepare a candidate without some of them).
2. **Gate 6:** the STOP-without-limit decision.
3. **Gate 10:** an approved encrypted off-host backup destination. Your own gate requires one before deployment.
4. **Gate 9:** the isolated restore rehearsal. I can run it next; it touches only a throwaway container.

After those, the remaining conditions are mechanical: `build-backend` at ee359f7, fresh backup + check, `down`, pre-flight Q1-Q10, `up`, `verify-db`, smoke tests, and your final confirmation.

Financial risk policy impact of this phase: **NO CHANGE.**


## Update after the owner's decision (2 Dec 2026, late)

- Owner: "Yes, as recommended". The 13 safer behaviour changes are approved. A STOP entry without a limit is refused.
- Implementation: one line in `packages/execution/src/execute.ts` (`stopEntryWithinPlan`). Tests and UI were aligned:
  - the UI requires a limit for a stop entry;
  - the API answers `RISK_BLOCKED` / `stop_entry_within_plan`.
- Tests:
  - unit 1,233/1,233 (execution, api, paper, planning, trading, risk, decision);
  - integration `phaseCGuards` + `migrationUpgrade0103` 12/12;
  - frontend 940/940;
  - Playwright `stopEntry`, `control`, `trade-management`, `traderJourney` 49/49;
  - `tsc` and lint clean.
- Remaining behaviour to note:
  - `packages/paper`'s pure manager still accepts a plain STOP (not the request path);
  - a stored plain-STOP row would still fill without a ceiling (live has 0 orders);
  - the API does not pass the specific code `stop_entry_needs_limit` to the browser.
- Restore rehearsal: PASSED (gate 9).

**Go / no-go now: still NO-GO**, for two blockers only:
1. **Gate 10**: there is no encrypted off-host backup. You need to approve a destination (R2 or B2 free tier) and create its key.
2. **Gate 13**: VPS SSH access is refused (production hosting only).

Gate 13 does not block a deploy to :3180 on the Mac. If you relax gate 10 for the local :3180 deploy only (the deploy is fully reversible from the rehearsed local backup), the :3180 deploy is ready for your final confirmation. See the deployment plan below.

### Deployment execution plan for :3180 (for final confirmation; not executed)

| Item | Value |
|---|---|
| Commit | the local HEAD after this update (deploy candidate = 3a7ebea + 9282a53 + ba89917 + the STOP-refusal commit + docs) |
| Migrations | 0103_stop_entry_orders, 0104_options_contract_master, 0105_security_review_fixes, 0106_security_role_and_platform_guards (hashes in GATE_MIGRATION_REVIEW.md section 7) |
| Steps | 1. `backup` (new dump, checksum, readable check) → 2. `restore-rehearsal` of THAT dump → 3. `build-backend` at HEAD → 4. `build-frontend` → 5. `pending-migrations` (expect 0103-0106, 0 changed) → 6. pre-flight Q1-Q10 → 7. `down` → 8. `up` (migrates, role scripts incl. new `twins_trader_bot`, starts API, worker, scheduler, web) → 9. `verify-db` → 10. smoke: `/health`, `/health/ready`, `/login`, paper mode, live off, auto-execution rule unchanged (v6, 85, 5/day, PAPER), logs free of 42501 |
| Services restarted | API, worker, scheduler, web (PostgreSQL, Redis and Telegram capture keep running) |
| Expected downtime | about 2-5 minutes (builds happen before `down`) |
| Rollback | restore the pre-deploy dump into the live database (procedure in GATE_MIGRATION_REVIEW.md section 5), restore the previous pinned backend (`backend.prev`) and frontend copy, `up`; optionally set `twins_trader_bot` NOLOGIN. Code-only rollback is NOT safe |
| Financial risk policy impact | the 13 owner-approved changes + the approved STOP refusal; nothing else |


## Recheck (3 Dec 2026) and gate 10 status

- **Owner decision:** "No, backup first". No deploy until the off-host backup gate passes.
- **Gate 10 preparation:** `OFFHOST_BACKUP_OWNER_SETUP.md`.
  - R2 vs B2 compared from the official pages; both cost $0/month at TWINS size.
  - **Cloudflare R2 recommended**: the account and the private bucket `twins-backups` already exist, and the TWINS pipeline was proven against R2 on 29 Oct.
  - Exact owner steps: bucket locks and lifecycle; a bucket-scoped token; an age key pair kept in your custody; the two secrets entered into the Keychain through non-echoing prompts; vault key escrow.
  - Status: **waiting for the owner**. The two Keychain items are absent and `offhost.env` does not exist.
- **Deploy commit:** `289ecb8` = 3a7ebea + 9282a53 + ba89917 + ee359f7 + 6c6174b + 289ecb8. Docs-only commits follow it. The working tree holds only new docs.
- **Migrations, re-verified against live (read-only):**
  - 103 applied, 0 hash or timestamp mismatches.
  - Pending exactly 0103 (`3cb05703`), 0104 (`bd5c721a`), 0105 (`2ae16942`), 0106 (`cae05fa3`), matching GATE_MIGRATION_REVIEW.md.
- **Tests at 289ecb8 (3 Dec):**

  | Suite | Result |
  |---|---|
  | `tsc -b` | clean |
  | Unit | **5,950/5,950** |
  | Frontend | **940/940** |
  | Python capture | 135 OK |
  | Integration (fresh PostgreSQL 16 + Redis 7, 107 migrations) | **2,113 passed, 0 failed, 58 skipped** (34 module-runner tests: image absent; crash/rehearsal-gated) |

  Crash, outage and full Playwright runs are from 2 Dec (20/20, 1/1, 1,334 + 37 fixed); after the STOP change, the affected e2e specs ran 49/49.
- **Live, read-only:**
  - API ok, paper, live off.
  - Auto-execution rule unchanged (0a852b9f, v6, enabled, 85, 5/day, PAPER).
- **VPS SSH:** diagnosed. The server accepts the registered key; the Mac key has a passphrase and is not loaded in the agent. Owner fix: one `ssh-add` (VPS_HOSTINGER_PLAN.md §2a).

**Go / no-go: NO-GO until gate 10 passes.** When the owner finishes the R2 setup, I will run, in order:
1. a fresh local backup and its checks;
2. an encrypted off-host upload, re-downloaded and re-checksummed;
3. an isolated restore of that off-host copy, with verify-db, row counts and the vault check;
4. an update to this report.

Then I will ask for final deployment confirmation.

## Update 3 Dec 2026 (02:00-02:30 UTC): backup gate evidence and VPS audit

### Gate 10, off-host encrypted backup: still BLOCKED (one owner step left)
| Check | Result | Evidence |
|---|---|---|
| Non-secret settings | DONE | `~/.twins-local/local/offhost.env` mode 0600: R2 endpoint (account host only, no bucket path), bucket `twins-backups`, region `auto`, owner's age recipient `age1yvjz…r63an6`, env `local-3180` |
| Owner's age identity | PRESENT | `~/.config/twins/backup-age-identity.txt` (0600); its public key equals the recipient the owner gave |
| R2 token in Keychain | **MISSING** | `offhost-s3-access-key-id` and `offhost-s3-secret-access-key` (service `twins-local`) do not exist; no upload was attempted |
| Encryption to the owner's key | PASS | local directory-store rehearsal (explicitly NOT off-host) of the live :3180 database: `twins-keyproof-20261203T021105Z.tar.age`, 3,194,312 bytes, sha256 `c26b45dd…cb959a`, file starts with the age header |
| Decrypt + isolated restore | PASS (after a fix) | drill with the owner's identity: encrypted sha256 match, decrypt ok, dump sha256 match, restore into throwaway `postgres:16-alpine` ok, migration level 103, row counts 11/11 tables, chain heads 32/32, audit chain PASS |
| Drill defect found and fixed | FIXED | first drill failed `pg_restore_failed`: RLS policies name 16 TWINS roles absent on a recovery host. `dockerScratch` now creates each referenced `twins_*` role (NOLOGIN) from the dump's schema first (`rolesReferencedBySchema`, unit tests 3/3; backup unit 44/44; backup integration on PG16 1/1) |
| Failure alerts | PASS | unreachable S3 endpoint → exit 1, status `ok:false step plan_classes`; missing config → exit 2; both delivered a CRITICAL `backup.failed` webhook to a loopback receiver. **No real alert destination is configured** (gap: needs the owner's choice, e.g. the TWINS Telegram bot via alert-relay) |
| Scheduled backup | NOT INSTALLED on the Mac (launchd template only); on the VPS: systemd `twins-backup.timer` 19:05 IST in `infrastructure/vps-hostinger/systemd/` (not installed) |

### PostgreSQL 17 compatibility (for reusing the VPS's existing PostgreSQL)
Throwaway `postgres:17-alpine` (17.12): 107/107 migrations applied, `verify-migrations` PASS, integration **2112 passed, 1 failed, 58 skipped**. The one failure is `offhostBackup.test.ts`: the Mac's `pg_dump` 16.16 refuses a 17 server (tool version, not TWINS code). Consequence: on PG17, backups must use PG17 tools and drills must restore into PG17 (`TWINS_BACKUP_DRILL_IMAGE=postgres:17-alpine`, added).

### VPS read-only audit (SSH as root works with `id_ed25519`)
See `VPS_HOSTINGER_PLAN.md` §8. No Coolify, no Traefik, no Redis. One compose project `hermes-os` (Caddy on 80/443 host network, PostgreSQL 17, n8n, Ollama, Hermes agent, arcatic-web). ufw active (22/80/443 only), fail2ban active. Nothing was changed on the VPS.

### Deployment bundle (repository only, not run)
`infrastructure/vps-hostinger/` + `docs/twins/VPS_DEPLOYMENT_RUNBOOK.md`: compose project `twins`, web on 127.0.0.1:3180 only, both database modes (reuse hos-postgres / dedicated PG16), dedicated Redis, secrets streamed from Keychain, on-VPS amd64 build, preflight, approval-gated deploy and rollback, systemd backup/audit timers. Validated: `docker compose config -q` (4 variants) exit 0, `bash -n`/`sh -n` all scripts, role and entrypoint scripts exercised in throwaway containers. 7 defects of the old `infrastructure/production/` compose recorded in the runbook.

Financial risk policy impact: **NO CHANGE**. Live trading OFF, paper auto-execution unchanged, Kite read-only.
