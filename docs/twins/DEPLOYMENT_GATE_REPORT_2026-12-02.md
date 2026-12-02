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
| 5 | Deploy leaves financial risk behaviour unchanged | **FAIL**: 14 policy changes in the candidate; needs your line-by-line approval or a candidate without them |
| 6 | STOP gap-fill policy | **BLOCKED**: your decision (new behaviour, riskier than any live path) |
| 7 | Migrations 0103-0106 compatible and safe | **PASS (conditional)**: procedure conditions listed above |
| 8 | Fresh verified pre-deploy backup | **PENDING** (taken at deploy time; last dump verified OK) |
| 9 | Isolated restore rehearsal | **NOT RUN** (Phase 5) |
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
