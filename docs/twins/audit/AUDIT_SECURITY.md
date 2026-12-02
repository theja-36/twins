# Audit: security and access control (domain weight 12%, gap prefix SE-)

*Independent second review, 2 Dec 2026, read-only, of commit 9282a53 (step 45) in the p5-step37 worktree. It verifies `docs/twins/STEP45_SECURITY_REVIEW.md` and `docs/twins/STEP45_SECURITY_FIXES.md` and does not repeat them. Nothing was run against the live instance and the live database was not read. The live instance (:3180 / :4100) runs 3a7ebea, so none of the step-45 fixes (0103-0105, API changes) is live.*

## What I ran

| Check | Result |
|---|---|
| `node scripts/ci/secret-scan.mjs` | 3315 tracked files, **no findings** |
| `npm audit --omit=dev --json` (repo root) | 0 critical, 0 high, **8 moderate**, 0 low. All 8 come from one advisory chain: `minimatch` 7.0.0-11.0.7 (GHSA-g3hv-75wg-m249 ReDoS, GHSA-c859-jr93-m5j4 `escape()`) under `@crawlee/core`, then `basic`, `browser`, `browser-pool`, `cheerio`, `http` and `playwright`. npm's only offered fix is a semver-major downgrade of `@crawlee/*`. No `overrides` entry exists. Reachability: Crawlee globs come from TWINS's own crawl rules, never from attacker text, and crawling is OFF on live. |
| `npm audit --omit=dev --json` (frontend, own lockfile with 363 packages, next 15.5.29) | **0** vulnerabilities of any severity |
| `npx vitest run tests/unit/security tests/unit/auth` | 8 files, **108/108 pass** |
| Step-45 units: `telegramLinkBinding`, `executeStopEntry`, `stopEntryRules`, `instrumentMaster`, `config`, `mail`, `auditReadSurface` | 7 files, **69/69 pass** |
| Frontend BFF: `security`, `allowlist`, `csp`, `config`, `throttle`, `handlers`, `writes.relay` | 7 files, **76/76 pass** |

I did **not** run any integration test, because they need Docker or PostgreSQL. Commit 9282a53's message says "integration 2084 passed, 57 skipped (fresh PostgreSQL 16 + Redis 7, 106 migrations)". I cite that as a recorded claim, not as something I saw.

## 1. Domain summary

**What is real and sound.** I traced each of these in code, and the unit tests I ran pass:

- **Authentication.** scrypt N=2^17. Opaque `tws_` session tokens. The database binds the acting user from the raw token (F5, 0049); the API role cannot name a user.
- **Row-level security.** Every per-trader table from 0086 to 0105 has it, and so do the quant tables, through the dynamic `ENABLE` loops in 0066, 0067 and 0073.
- **BFF.** No generic proxy: there is an exact allow-list, UUID-only path parameters, a strict query-key and value check, strict per-route request and response schemas, a fail-closed `Origin` / `Sec-Fetch-Site` check, a double-submit CSRF token compared in constant time, and `__Host-` HttpOnly SameSite=Strict cookies in host mode. Upstream calls use `redirect: "error"`, a 10 s timeout and a 2 MB cap, and send only a Bearer token.
- **Live-trading lock.** Enforced at code level.
- **Least-privilege roles.** Five roles; `password_hash` is never granted to the runtime role.
- **Telegram capture.** Runs on an `--internal` Docker network behind a CIDR egress proxy. Its ingest and SOCKS5 URLs must be internal hosts, logs are redacted (`safelog`), the TDLib database is encrypted, and the session directory is 0700.
- **Approval bot.** One approver id, private chat only, HMAC-SHA256 callback data (96-bit tag) checked with `timingSafeEqual`, and a nonce per card.
- **Playwright crawler.** An authenticated per-crawl loopback egress proxy with pinned DNS, Chrome resolving nothing itself (`--host-resolver-rules`), `page.route` filtering, service workers and downloads blocked, and the Chrome sandbox left on.
- **AI boundary.** Untrusted text is fenced, no tools are sent, and model output passes only through `parseStructured` with closed guards.

**What is not real yet.**

- The step-45 fixes for findings 1, 2, 3, 4, 9, 10 and 13 are in the repository only. On :3180 any administrator can still change the platform-wide auto-release, emergency and management policies, and read every account's e-mail and the whole audit trail.
- No independent third-party review has been done (XC-09).
- There is no process supervisor and no off-host backup. The hosted stack has no frontend.
- Host posture (FileVault, firewall, Keychain ACLs) cannot be checked read-only.

### Adversarial verification of the claimed fixes

| Claimed fix | Verdict | Detail |
|---|---|---|
| **F1** platform policies: platform owner only | **Correct in the API, incomplete in the database** | `autoReleaseApi.ts:21`, `emergencyPolicyApi.ts:33` and `managementPolicyApi.ts:27` check `roles.includes("SUPER_ADMIN")`. `packages/auth/src/service.ts:126` derives that role from the database flag, so it cannot be forged. The first review also said "and in the database", and that half was not done: `distribution_auto_release_policies`, `emergency_position_policies` and `management_policies` have no RLS and no guard trigger. They fall into `app-role.sql`'s default branch, where an append-only table gets SELECT and INSERT, so any `twins_app` transaction can append a new policy version with any `approved_by`. `twins_ai_guard` (0077) already implements the right pattern for the AI tables. See SE-08. |
| **F2** APP_ENV fail-closed | **Correct, narrow residual** | `parseAppEnv` refuses typos. An unset `APP_ENV` together with an unset `NODE_ENV` still means `development`, which skips the role checks. The first review recommended running the checks unless the value is literally `development`. |
| **F3** per-administrator scoping (API) | **Correct** | `listUsersForAdmin` and `auditTrail` validate the UUID and branch on `twins_is_super_admin`. Values are bound as parameters. They run on the unbound `twins_app` pool, so the database allows every row and the scoping is enforced by the API code. |
| **F3** per-administrator scoping (database, 0105) | **Correct** | The new policies call `twins_manages_trader` and `twins_is_super_admin`. PostgreSQL checks EXECUTE on a policy's functions for every reading role. `twins_app` holds both (`app-role.sql:71/105`), `twins_system` holds both because the launcher runs `app-role.sql` for it too (`twins-local.sh:188`, and `F5_STAGING_RUNBOOK.md:126` does the same), and `twins_auth` holds `twins_is_super_admin` and SELECT on `owner_admin_id`. `twins_platform` has INSERT only on `audit_events` and does not read it. Performance on a large trail is unmeasured. |
| **F4** door `twins_bind_telegram_link` | **Correct as specified, but it weakens F5 (new finding SE-13)** | Good: SECURITY DEFINER, `SET search_path = public, pg_temp` (`pg_catalog` is implicitly first and every object is schema-qualified), `REVOKE ALL FROM PUBLIC`, and a grant only through `app-role.sql`, guarded by `to_regprocedure`. It accepts no user id, binds only an ACTIVE TRADER with an unrevoked link whose chat and Telegram user both match, and refuses a re-bind to another user. **Abuse:** both identifiers are non-secret. In a private chat the chat id equals the user id (the bot requires `chat === from`, `traderBot.ts:113`), and `twins_app` can list every pair through door 2. So any code or SQL running as `twins_app` can bind, read and write as any Telegram-linked trader without that trader's session. Before 0105, F5 guaranteed that `twins_app` could bind nobody without a live session token. Exploiting this needs a compromise of the API; it is not reachable from a browser. |
| **F4** door `twins_telegram_active_link_identities` | Correct | Identifiers only, TRADER accounts only, LIMIT 1000 (anything over 1000 is silently left out of the outbound pass; a functional issue only). It is the enumeration half of SE-13. |
| **F4** door `twins_trader_bot_credential` | **Correct** | It returns only the ACTIVE envelope (ciphertext) of the one connection that `twins_trader_bot_source()` (0102) names. That connection must be `telegram-signals`, enabled, authenticated and owned by a platform owner; the join re-checks instance, user, version and provider. No parameters means no way to reach another credential. The plaintext needs the vault keys, which only the API process holds. |
| **F9** `audit_events_insert` | **Correct** | `actor_id = bound OR NOT EXISTS(an identity row of this xid whose via <> 'SYSTEM')`. It works for every role because `twins_txn_identity` has PUBLIC SELECT limited to the caller's own transaction (0049:29/33), and the runtime roles cannot write that table. Covered under the real runtime role by `auditTenancy.test.ts:77-82` (forged actor refused; recorded as passing in the commit message). **Gaps:** RLS is not FORCED on `audit_events` and most integration suites use the owner connection, so audit-writing paths other than the targeted ones are unexercised under `twins_app`. `entity_id` is unconstrained: a trader can append rows "about" another trader, which that trader's administrator then sees (low impact). |
| **F9 / F3** `audit_events_read` | Correct | Same branches as before plus the administrator's own traders. Residual documented since 0087: an **unbound** `twins_app` transaction reads every audit row (SE-16). |
| **F10** SMTP STARTTLS | Correct | `rebind` detects buffered bytes, lines or replies, clears everything, then pushes `starttls_injection` (`smtp.ts:35`). Unit test passes. |
| **F13** API loopback | Correct | `apps/api/src/index.ts:986` defaults to `127.0.0.1`. |

## 2. Gap table

Status counts: VERIFIED 10, IMPLEMENTED_NOT_VERIFIED 11, PARTIALLY_IMPLEMENTED 4, NOT_IMPLEMENTED 10, BLOCKED_USER_DECISION 2, BLOCKED_EXTERNAL 1, BLOCKED_INFRASTRUCTURE 1, DEFERRED_WITH_REASON 2 (41 rows). **V** = vulnerability, **H** = hardening.

| Gap ID | Feature/requirement | Current implementation | Expected behaviour | Evidence | Severity | Status | Cat | Remaining blocker |
|---|---|---|---|---|---|---|---|---|
| SE-01 | Password hashing, login throttling | `packages/auth/src/service.ts`, `frontend/src/bff/throttle.ts` | Slow hash, bounded tries | `tests/unit/auth/passwordHardening.test.ts` (ran, pass); `r2LoginBoundary.test.ts` (int., recorded) | — | VERIFIED | A | none |
| SE-02 | Database-bound identity (F5) | 0049 doors, `packages/database/src/withUser.ts` | API role binds only from a live session token | `r2TenancySweep.test.ts` (int., recorded R2_TEST_RESULTS); live since 0049 | — | VERIFIED | A | none |
| SE-03 | RLS on per-trader tables (0086-0105, quant) | migrations; `app-role.sql` | Trader A never reads or writes B | `r2TenancySweep.test.ts`, `auditTenancy.test.ts` (int., recorded) | — | VERIFIED | A | none |
| SE-04 | BFF allow-list, origin, CSRF, cookies, upstream | `frontend/src/bff/{allowlist,security,handlers,upstream,config}.ts` | No generic proxy; fail-closed writes | 7 BFF test files 76/76 (ran) | — | VERIFIED | A | none |
| SE-05 | Live-trading lock | `packages/config/src/liveGuard.ts`, `packages/kite/src/allowlist.ts`, `packages/execution/src/live/*` | No order can reach a broker | STEP45 review trace; `tests/unit/security/legacyBoundary.test.ts` (ran) | — | VERIFIED | A | none |
| SE-06 | No committed secrets | `scripts/ci/secret-scan.mjs` | Clean scan | Ran: 3315 files, 0 findings | — | VERIFIED | A | none |
| SE-07 | F1 platform-wide policies, owner only (API) | `autoReleaseApi.ts:21`, `emergencyPolicyApi.ts:33`, `managementPolicyApi.ts:27` | Plain administrator gets 403 | `autoRulesApi`/`emergencyPolicy`/`managementPolicy` int. (recorded in commit only) | MEDIUM (V, live) | IMPLEMENTED_NOT_VERIFIED | B | Not deployed; :3180 still lets admin ba0c06a5 change them |
| SE-08 | F1 in the database | 0098-0100 tables: no RLS, no guard trigger; `app-role.sql` default branch grants INSERT | Database refuses a version unless `approved_by` = bound platform owner | Code read (this audit) | LOW-MEDIUM (H) | PARTIALLY_IMPLEMENTED | A | Add a guard like `twins_ai_guard` |
| SE-09 | F2 APP_ENV fail-closed | `packages/config/src/index.ts:21` | Typo refused; role checks not skipped by accident | `tests/unit/config.test.ts` (ran, pass) | LOW residual (H) | VERIFIED | A | Unset APP_ENV with unset NODE_ENV still means development |
| SE-10 | F3 admin user list and audit scoped (API) | `adminReads.ts`, `adminObservability.ts:47-54`, `index.ts:616` | Non-owner admin sees own account, own traders, own events | `adminReads.test.ts`, `adminObservability.test.ts` (int., recorded) | MEDIUM (V, live) | IMPLEMENTED_NOT_VERIFIED | B | Not deployed (live leaks all e-mails and the audit trail between admins) |
| SE-11 | F3 database policies | 0105 (notifications, deliveries, reassignments, audit read) | Per-admin via `twins_manages_trader` | `auditTenancy.test.ts` (int., recorded); EXECUTE grants checked per role (this audit) | MEDIUM (V, live) | IMPLEMENTED_NOT_VERIFIED | B | Not deployed; performance unmeasured |
| SE-12 | F4 trader bot works under the runtime role | 0105 doors, `withUser.ts` `runWithTelegramLink`, `traderBot.ts` | Bot starts and acts only as the linked trader | `traderBotRuntimeRole.test.ts` (int., recorded); `telegramLinkBinding.test.ts` (ran) | MEDIUM (functional, fails closed) | IMPLEMENTED_NOT_VERIFIED | B | Not deployed; full Approve → paper path under `twins_app` unverified (fixes doc) |
| SE-13 | **NEW: the bot doors let `twins_app` bind any Telegram-linked trader** | `twins_bind_telegram_link` + `twins_telegram_active_link_identities` granted to `twins_app` | Only the bot process can bind through a link; HTTP routes cannot | Code read: identifiers non-secret and enumerable; chat = user in private chats | MEDIUM (H: regression of F5; needs API compromise) | NOT_IMPLEMENTED | A | Run the bot loop on its own pool and role (`twins_trader_bot`) holding the 3 doors; revoke them from `twins_app` |
| SE-14 | Bot credential door | `twins_trader_bot_credential()` | Only THE bot connection's ciphertext | Code read; `traderBotRuntimeRole.test.ts` (recorded) | — | IMPLEMENTED_NOT_VERIFIED | B | Deploy |
| SE-15 | F9 audit attribution | 0105 `audit_events_insert` | Bound person may append only as themselves | `auditTenancy.test.ts:77-82` under the real role (recorded) | LOW (V) | IMPLEMENTED_NOT_VERIFIED | B | Deploy; other writers untested under `twins_app` (RLS not FORCED); `entity_id` unconstrained |
| SE-16 | Unbound API transactions read every audit row | 0087/0105 `audit_events_read` branch 1 | API role reads only through a bound admin | Documented residual in 0087; `auditReadSurface.test.ts` static check (ran) | LOW (H) | PARTIALLY_IMPLEMENTED | A | Give the background readers their own role, or move admin reads into bound transactions |
| SE-17 | F10 STARTTLS injection | `apps/api/src/mail/smtp.ts:35` | Buffered pre-TLS data refused | `tests/unit/mail/mail.test.ts` (ran, pass) | — | VERIFIED | A | none (deploy) |
| SE-18 | F13 API binds loopback by default | `apps/api/src/index.ts:986` | No LAN exposure on a hand start | Code read; launcher also sets `HOST=127.0.0.1` | — | IMPLEMENTED_NOT_VERIFIED | A | No test pins the default |
| SE-19 | F5 process supervision, log growth | `twins-local.sh` (5× `nohup`); `packages/shared/src/ops/outageGuard.ts` (step 45) | Crash or reboot self-heals; logs bounded | Code read | MEDIUM (ops) | PARTIALLY_IMPLEMENTED | D | launchd KeepAlive agents, log rotation |
| SE-20 | F6 scheduled, off-host backups; Keychain export | `twins-local.sh backup` (manual, same disk) | Scheduled + off-host copy | Code read | MEDIUM (ops) | NOT_IMPLEMENTED | B | Owner picks the off-host destination |
| SE-21 | F7 hosted stack | `infrastructure/staging/docker-compose.staging.yml` | Frontend/BFF, TLS, key ring from a secret store | Code read | MEDIUM (hosting) | NOT_IMPLEMENTED | D | Hosting target |
| SE-22 | F8 per-account lockout lets anyone lock the owner out | `packages/auth/src/service.ts` (lockout); BFF shared bucket without a proxy header | Delay rather than hard lock; per-client buckets in host mode | Code read; loopback-only today | LOW-MEDIUM (V, availability) | NOT_IMPLEMENTED | B | Owner chooses lockout policy |
| SE-23 | F11 news feed DNS rebinding | `apps/api/src/news/feedFetch.ts:40-47` (resolve, then `fetch` resolves again) | Pinned egress client | Code read (unchanged) | LOW (V) | NOT_IMPLEMENTED | A | Use webintel `EgressHttpClient` |
| SE-24 | F12 canary password on the command line | `twins-local.sh:708` `-e POSTGRES_PASSWORD="$pw"` | `--env-file <(printf …)` as at line 158 | Code read (unchanged) | LOW (H) | NOT_IMPLEMENTED | A | 1-line change |
| SE-25 | F14 CI actions pinned by tag | `.github/workflows/*.yml` (`checkout@v4`, `setup-node@v4`, `upload-artifact@v4`) | SHA pins; schedule guarded | Code read | LOW (H) | NOT_IMPLEMENTED | A | none |
| SE-26 | F15 dependency advisories | root lockfile: 8 moderate (minimatch via `@crawlee/*`); frontend: 0 | 0 known advisories | npm audit (ran) | LOW (V, unreachable: no attacker glob; crawling OFF) | NOT_IMPLEMENTED | A | `overrides: { minimatch: ">=11.0.8" }`, then run the crawler tests |
| SE-27 | F16 image pinning and container hardening | `twins-local.sh:157,174` `postgres:16-alpine`, `redis:7-alpine` by tag; no `--cap-drop`, `--security-opt no-new-privileges` or `--read-only` on pg/redis/capture/egress; staging Dockerfile ships dev dependencies | Digests pinned; least capabilities | Code read | LOW (H) | NOT_IMPLEMENTED | A | none |
| SE-28 | F17 Kite access token at rest | vault envelope, key ring in Keychain, file 0600 | Extraction needs the key ring | STEP45 review #17 | INFO | DEFERRED_WITH_REASON | C | Inherent to holding a broker token; the token has been expired since 20 Nov |
| SE-29 | Platform tables writable by any `twins_app` transaction (no RLS, no guard) | `event_blackout_windows`, `strategy_playbooks`, `agent_definitions`, `news_sources`, `learning_versions`, plus SE-08's three; `app-role.sql` default branch grants SELECT/INSERT/UPDATE | Admin-only writes enforced in the database, as for `ai_*` (`twins_ai_guard`), `telegram_channels`, `expert_agent_settings`, `marketplace_approvals` | Enumeration below | LOW-MEDIUM (H; `event_blackout_windows` feeds risk gating) | PARTIALLY_IMPLEMENTED | A | Guard triggers |
| SE-30 | `users` / `user_sessions` without RLS | `users`: column grants to `twins_app` (no `password_hash`); `user_sessions`: auth role only | Login lookup behind a door | R2 T-05, decision D-R2-4 | LOW (H) | BLOCKED_USER_DECISION | B | D-R2-4 |
| SE-31 | Contract master import (step 45) | `quantApi.ts:92-110,188-190`; `instrumentMasterImport.ts`; `dhanImport.ts:20` parser | Bounded, strict, parameterised, owner-gated | BFF cap 12 MB, API `bodyLimit` 24 MB, CSV ≤ 20 M chars, linear RFC-4180 parser, closed field set, `expectedDiffSha256` on apply; `instrumentMaster.test.ts` (ran); `contractMaster.test.ts` (int., recorded) | LOW (H: any ADMIN, not only the platform owner, writes this platform-wide store; sizing does not read it) | IMPLEMENTED_NOT_VERIFIED | B | Not deployed; owner: should it be platform owner only? |
| SE-32 | Stop-entry request validation (step 45) | `packages/execution/src/execute.ts` `stopEntryWithinPlan`, `fillPriceFor`; 0103 fill trigger | Strict decimals, within the plan band, slippage room, refused if already triggered | `executeStopEntry.test.ts`, `stopEntryRules.test.ts` (ran, pass); `migrationUpgrade0103.test.ts` (int., recorded) | — | VERIFIED | A | Not deployed (validation logic verified) |
| SE-33 | Telegram capture service (Python) | `services/telegram-capture/twins_capture/*`; launcher `--internal` network + egress proxy | Internal-only egress; no secret in logs | Code read: `config.py:41-75` internal-host checks, `safelog.py`, no `subprocess`/`eval`/`pickle`, encrypted TDLib DB, `session.py:326` 0700; pytest suite present, NOT run | — | IMPLEMENTED_NOT_VERIFIED | A | Run pytest in CI |
| SE-34 | Approval bot | `services/approval-bot/src/{bot,callback,config}.ts`; `approval-bot-role.sql` column grants | Only the configured approver; signed callbacks | Code read: `bot.ts:217-222,238,349`, HMAC + `timingSafeEqual` | — | IMPLEMENTED_NOT_VERIFIED | A | Tests not run here |
| SE-35 | Playwright (browser) crawl mode | `packages/webintel/src/browser.ts` | All traffic through the pinned egress policy | Code read (lines 11-16, 29-47, 64-73) | — | IMPLEMENTED_NOT_VERIFIED | A | Crawling OFF on live |
| SE-36 | AI prompt-injection boundary and log sanitisation | `apps/api/src/ai/redact.ts:35-41`, `openrouter.ts:117-120` (no tools), `parseStructured`; `packages/agents/src/sanitize.ts` | Untrusted text fenced; output schema-guarded | `tests/unit/security/hostileUntrustedInput.test.ts` (ran, pass) | LOW residual (fence strip is ASCII-only; homoglyph fences are not removed, but the impact is bounded by no tools and closed guards) | VERIFIED | A | none |
| SE-37 | BFF body read when Content-Length is absent | `frontend/src/bff/handlers.ts:29-33` (`req.text()` then length check) | Stream with a byte cap | Code read | LOW (H, memory DoS by a signed-in client) | NOT_IMPLEMENTED | A | Bounded reader |
| SE-38 | Independent third-party security review (XC-09) | Two automated passes (STEP45 review and this audit) | External review | — | MEDIUM (gate) | BLOCKED_EXTERNAL | C | Engage a reviewer |
| SE-39 | Step-45 security fixes live | :3180 runs 3a7ebea (103 migrations) | 0105 + API fixes deployed | `DEPLOY_P44_2026-11-29.md`; commit 9282a53 "Not deployed" | MEDIUM (V, live: SE-07/10/11) | BLOCKED_USER_DECISION | B | Owner approves `up`; recommend fixing SE-13 first |
| SE-40 | Live cookie mode `dev` (no `Secure`, `http://localhost`) | `twins-local.sh:544` `TWINS_COOKIE_MODE=dev TWINS_ALLOW_INSECURE_COOKIES=true` | Host mode with https once reachable off-host | Code read; bound to 127.0.0.1 | LOW now (HIGH if exposed) | DEFERRED_WITH_REASON | D | Loopback-only by design |
| SE-41 | Host posture (FileVault, firewall, Keychain ACLs, Docker Desktop) | Owner's Mac | Disk encrypted, firewall on, Keychain items app-scoped | Not checkable read-only | MEDIUM (unknown) | BLOCKED_INFRASTRUCTURE | D | Owner confirms |

### Tables without row-level security (part b)

The naive comparison of `CREATE TABLE` against `ENABLE ROW LEVEL SECURITY` finds 220 tables created and 83 enabled by name; 0066, 0067 and 0073 enable more through `EXECUTE format(...)` loops. I then looked for an owner-like column (`user_id`, `owner_admin_id`, `created_by`, `approved_by`, `decided_by`, …) in each remaining table:

- **Per-user data without RLS:** only `users` (SE-30), `user_sessions` (auth role only), `claim_reviews` and `budget_reconciliations` (both in `none_for_runtime`: no runtime grant). The `quant_*` tables that matched have RLS through the dynamic loops.
- **Platform-shared tables with only attribution columns:** the legacy operator book (`risk_*`, `paper_trades*`, `agent_*`), which `twins_app` cannot read at all (R2 D-R2-1), and the `historical_*` tables.
- **Platform tables writable by the runtime role without a database guard:** SE-08 and SE-29.

## 3. Domain score

**66 / 100. Confidence: Medium.**

- **For the score.** The core controls are well designed and tested: database-bound identity, RLS on every per-trader table, a strict BFF, the live-trading lock and least-privilege roles. Every claimed step-45 fix is correct as far as it goes. No CRITICAL or HIGH vulnerability was found.
- **Against it:**
  - The step-45 fixes are not deployed, so the live instance still has the administrator-to-administrator leak and the unrestricted platform-policy writes.
  - 0105 introduces a defence-in-depth regression (SE-13).
  - Database enforcement is missing on platform-wide rule tables (SE-08, SE-29).
  - There is no independent review, no process supervisor and no off-host backup, and the hosted stack is incomplete.
  - Several components (the Python capture service, the approval bot, the crawler) were verified by code reading only.
- **Row-weighted arithmetic** (VERIFIED 1, IMPLEMENTED_NOT_VERIFIED 0.6, PARTIALLY_IMPLEMENTED 0.4, DEFERRED 0.5, else 0) gives about 49%. I weight severity up because most open rows are LOW hardening items.
- **Missing for production:** deploy the fixes, fix SE-13, add database guards, the independent review, supervision and backups, and a hosted frontend with TLS.

## 4. Category A work list (ordered by value)

1. **SE-13** (M): a dedicated database role `twins_trader_bot` (new `infrastructure/staging/trader-bot-role.sql`, launcher `apply_role_scripts` and a `db_url trader_bot` pool in `apps/api/src/index.ts` used only by `superviseTraderBot`) holding the three 0105 doors plus the minimum table grants. Revoke the doors from `twins_app` in `app-role.sql`. Extend `traderBotRuntimeRole.test.ts` to prove `twins_app` gets 42501 on `twins_bind_telegram_link`. Do this before the 0105 deploy.
2. **SE-08** (S): a migration adding BEFORE INSERT guards on `distribution_auto_release_policies`, `emergency_position_policies` and `management_policies`, requiring `twins_is_super_admin(twins_bound_user_id())` and `approved_by = twins_bound_user_id()`, modelled on `twins_ai_guard`. Add integration cases in `autoRulesApi`, `emergencyPolicy` and `managementPolicy`, and update the r2 sweep REVIEWED list.
3. **SE-29** (M): admin-only guard triggers on `event_blackout_windows`, `strategy_playbooks`, `agent_definitions`, `news_sources` and `learning_versions`, after checking each writer path. Alternatively move them to `read_only` in `app-role.sql` behind definer doors.
4. **SE-09** (S): `packages/config` should run the role-separation checks unless `APP_ENV` is literally `development`, as the first review recommended. Add a test in `tests/unit/config.test.ts`.
5. **SE-24** (S): `twins-local.sh:708` should pass the canary password with `--env-file <(printf 'POSTGRES_PASSWORD=%s\n' "$pw")`.
6. **SE-23** (S): route `feedFetch.ts` through the webintel `EgressHttpClient`, which pins DNS. Add a test with a rebinding resolver stub.
7. **SE-37** (S): give the BFF `readJson` a streaming byte cap. Test with a chunked body and no Content-Length.
8. **SE-26** (S): add a root `overrides` for `minimatch >= 11.0.8`, then re-run `npm audit` and the webintel tests.
9. **SE-27 / SE-25** (S): pin the Postgres and Redis images by digest; add `--cap-drop ALL` (plus the capabilities Postgres needs) and `--security-opt no-new-privileges` to the launcher containers; pin GitHub Actions by SHA.
10. **SE-16** (M): serve admin audit reads in a bound transaction, or open background audit readers on a separate role, so that unbound `twins_app` can read no audit rows. Update `auditReadSurface.test.ts`.
11. **SE-33 / SE-34** (S): run pytest for `services/telegram-capture` and the approval-bot unit tests in CI.
12. **SE-18** (S): a unit test pinning the API's loopback default.

## 5. Owner decisions

| Decision | Options | Recommendation | Consequence |
|---|---|---|---|
| Deploy the step-45 security fixes (SE-39) | (a) deploy 0103-0105 now; (b) first fix SE-13 and SE-08, then deploy | **(b)**, done quickly | (a) closes the live administrator leak sooner but ships the F5 regression. (b) adds roughly a day. Either way, live still has F1 and F3 open until the deploy. |
| Lockout policy (SE-22) | Keep the hard per-account lock; exponential delay; a lock that the owner's own device bypasses | Delay plus per-client buckets | A hard lock lets anyone who knows the owner's e-mail deny them sign-in once the instance is reachable. |
| Off-host backups (SE-20) | Encrypted copy to cloud storage; external disk; none | Encrypted cloud copy, scheduled daily | Without one, a disk failure loses all data and vault keys. |
| Contract master writers (SE-31) | Any administrator; platform owner only | Platform owner only, consistent with F1 | A second administrator can change the platform reference data. |
| `users` login boundary (SE-30, D-R2-4) | Keep `users` readable by the runtime role; move login behind a definer door | Move it when hosting off-host | Today `twins_app` reads every e-mail, but never `password_hash`. |
| Independent review (SE-38, XC-09) | External firm; skip | External, before any non-loopback exposure | This is the production gate. |
| `candidate_admin_reviews` scope (from the fixes doc) | Keep global; per-admin | Keep global (the gate is global) | Any administrator sees every review. |

## 6. Hard-gate findings

1. **Cross-user leak between administrators on LIVE.** On :3180 any administrator reads every account's e-mail (`/admin/users`) and the whole audit trail, and the database lets any active administrator read every trader's notifications, deliveries and reassignments. Fixed in the repository (SE-10, SE-11), not deployed. Fails a multi-administrator production gate. Today there is one second administrator.
2. **Platform-wide rules writable by any administrator on LIVE** (SE-07), and by any runtime-role transaction even after the fix (SE-08). Paper only, but it defeats GR-05 for other administrators' traders.
3. **SE-13 (in the repository, not live):** deploying 0105 as written lets a compromised API act as any Telegram-linked trader without a session. This weakens the F5 guarantee. Fix it before the deploy.
4. **No independent security review** (XC-09), and host posture is unknown (SE-41).
5. **Operations:** no supervisor, and no off-host backup or tested restore of the vault keys (SE-19, SE-20). This is an untested-recovery gate.

There is no CRITICAL or HIGH code vulnerability, no unsafe live-order path, and no trader-to-trader leak. The live-trading lock holds at code level.

### First review's open items: status at 9282a53

| # | Item | Status now |
|---|---|---|
| 5 | Supervisor, logs | PARTIAL: step 45 added an outage guard for connection-class unhandled rejections and disk-guard preflight; still `nohup`, no launchd, no log rotation while running (SE-19) |
| 6 | Backups | OPEN (SE-20) |
| 7 | Hosted stack | OPEN (SE-21) |
| 8 | Lockout DoS | OPEN (SE-22) |
| 11 | Feed DNS rebinding | OPEN, `feedFetch.ts:40-47` unchanged (SE-23) |
| 12 | Canary password in `ps` | OPEN, now at `twins-local.sh:708` (SE-24) |
| 14 | CI pins and schedule | OPEN (SE-25) |
| 15 | npm audit | OPEN: root 8 moderate, unchanged, no override; the frontend lockfile is now audited, with 0 (SE-26) |
| 16 | Images, dev dependencies | OPEN, plus containers lack capability or privilege flags (SE-27) |
| 17 | Kite token | INFO, unchanged (SE-28) |
