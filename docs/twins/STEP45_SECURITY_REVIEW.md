# Production-readiness and security review (2 Dec 2026)

*Read-only review of the committed code at HEAD 6166ed9 by an automated reviewer (one pass). Uncommitted step 45 work was excluded. Nothing was run except `npm audit --omit=dev`. This is NOT the independent third-party review that XC-09 asks for.*

## Headline

No CRITICAL and no HIGH finding. The auth, session, BFF, identity-binding, vault and live-trading-lock paths were traced end to end and are sound. The findings are administrator-to-administrator scope, one fail-open configuration default, one feature that cannot work under the deployed database roles, and operations gaps.

## Findings (most severe first)

| # | Severity | Where | Finding | Smallest fix |
|---|---|---|---|---|
| 1 | MEDIUM (authorisation) | `apps/api/src/autoReleaseApi.ts:19`, `emergencyPolicyApi.ts:31`, `managementPolicyApi.ts:25`; tables 0098-0100 | Platform-wide auto-release, emergency and management policies are writable by ANY administrator (`requireAdmin` only; tables have no owner column and no RLS). A second administrator could switch on auto-release for every trader. Paper only, but defeats GR-05 for other administrators' traders. | Require super admin (`twins_is_super_admin`) on the three POST routes and in the database. |
| 2 | MEDIUM (fail-open default) | `packages/config/src/index.ts:16-21`; `apps/api/src/index.ts:957`; worker `:123`; scheduler `:53` | A missing or mistyped `APP_ENV` becomes `development`, which skips the role-separation checks (exit 82) and lets auth use the main pool. A hosted deploy with a typo and an owner `DATABASE_URL` would start with RLS bypassed. Not live today (launcher sets `staging`). | Refuse to start on an unknown `APP_ENV`; run the role checks unless it is literally `development`. |
| 3 | MEDIUM (tenancy between administrators) | `apps/api/src/adminReads.ts:9-11`, `adminObservability.ts` `auditTrail`; policies 0086:85/119, 0087:29-33, 0088:60, 0091:38 | Any administrator reads every account's e-mail and the whole audit trail; DB policies let any active admin read all traders' notifications, deliveries, reassignments and reviews. Contradicts the per-administrator scoping used elsewhere (D42). | Scope `/admin/users` and `/admin/audit` to `owner_admin_id = me` unless super admin; change `*_admin_read` policies to `twins_manages_trader`. |
| 4 | MEDIUM (functional, fails closed) | `apps/api/src/traderBot.ts`, `index.ts` `superviseTraderBot … openToken`, `packages/database/src/withUser.ts:42-44` | The Telegram trader bot runs outside any request, so `withUser` calls `twins_bind_system_user`, which the API role may not call. Under the deployed roles the bot logs `token_unreadable` and never starts. Tests passed only because they use the owner connection. Do NOT fix by granting the system door to the API role. | A narrow definer door that binds only the user linked to the (chat, Telegram user), or a separate role/pool for the bot loop. |
| 5 | MEDIUM (operations) | `tools/local-persistent/twins-local.sh:446-494` | API, worker, scheduler and web run under `nohup … &` with no supervisor; no `unhandledRejection`/`uncaughtException` policy; logs grow unbounded while running. A crash or reboot leaves :3180 down until `up`. | launchd agents with KeepAlive; size-based log rotation. |
| 6 | MEDIUM (operations) | `twins-local.sh:624-631` | Backups are manual and on the same disk as the database; vault keys only in the login Keychain. The off-host pipeline exists only for the staging host. | Schedule `backup` + off-host copy; record a Keychain export procedure. |
| 7 | MEDIUM (hosting gap) | `infrastructure/staging/docker-compose.staging.yml` | The only hosted stack has no frontend/BFF service, routes only `/health`, has no vault key ring, hard-coded hostname. (It does have pinned images, dropped capabilities, read-only FS, four DB roles, healthchecks.) | Add the frontend service, TLS routing, key ring from a secret store. |
| 8 | LOW-MEDIUM (availability) | `packages/auth/src/service.ts:322-337`; `frontend/src/bff/throttle.ts` | Per-account lockout (5 failures / 15 min) lets anyone who knows the owner's e-mail keep them locked out; without `TWINS_TRUST_PROXY_HEADER` all clients share one sign-in bucket. Not exploitable on the loopback-only Mac. | Require the proxy header in host mode; prefer delay over hard lock. |
| 9 | LOW | `0087_audit_events_tenancy.sql:27` | `audit_events_insert WITH CHECK (true)`: attribution not enforced by the database. | Check `actor_id = twins_bound_user_id()` when a user is bound. |
| 10 | LOW (vulnerability, low impact) | `apps/api/src/mail/smtp.ts` `rebind` | STARTTLS reply injection: `rebind` clears `buf` but not `queue`/`lines`; an attacker could make a lost mail read as sent. TLS stays verified. | Empty `queue`/`lines` on upgrade; refuse if anything is buffered. |
| 11 | LOW | `apps/api/src/news/feedFetch.ts:40,47` | DNS-rebinding window: host vetted, then `fetch` resolves again. Admin-supplied URL + https make it impractical. | Use the crawler's pinned egress client. |
| 12 | LOW | `twins-local.sh:651` | Canary passes `POSTGRES_PASSWORD` on the command line (visible in `ps`). Throwaway database. | `--env-file <(printf …)` as at line 109. |
| 13 | LOW | `apps/api/src/index.ts` ~973 | `HOST` defaults to `0.0.0.0`; a hand start exposes the API on the LAN. | Default to loopback. |
| 14 | LOW (CI) | `.github/workflows/*.yml` | Actions pinned by tag, not SHA; `offhost-drill.yml` monthly schedule will fail without its five secrets. Workflows never run. | Pin by SHA; guard the schedule on the secrets. |
| 15 | LOW (dependency) | root `npm audit --omit=dev` | 0 critical, 0 high, 8 moderate: all minimatch (ReDoS) under `@crawlee/*`; no attacker-controlled glob path found. Frontend lockfile not covered. | `overrides: minimatch >= 11.0.8`. |
| 16 | LOW | `infrastructure/staging/Dockerfile:27-28`; `twins-local.sh:110,127` | Runtime image includes devDependencies; local Postgres/Redis images unpinned. | Prune dev deps; pin digests. |
| 17 | INFO | vault / token file | A stored Kite access token can place orders at Zerodha if extracted; protection is the key ring, file mode 0600 and the Keychain. | — |

## Live-trading lock: proven at code level

`packages/config/src/liveGuard.ts` (every process exits 81 unless paper/shadow), `packages/kite/src/allowlist.ts` (only listed GETs and the session token POST), `packages/execution/src/live/*` (locked transport throws; `liveAdapterGate` refuses every non-MOCK adapter; nothing constructs the live engine). Turning live on needs code changes in four places; no environment value does it.

## Checked and found sound

Password hashing (scrypt N=2^17), sessions and Access Codes, BFF origin/CSRF/cookies/allowlist/CSP, identity binding and RLS on every per-trader table from 0086-0102, parameterised SQL, no unsafe HTML rendering, AI requests carry no tools, crawler SSRF controls, provider callback receiver, vault envelope encryption, launcher secret handling (except #12), no committed secrets.

## Not checked

The live database's actual grants; frontend dependency audit; whether CI passes; migrations before 0086 (sampled only); `services/telegram-capture`, `services/approval-bot`, Playwright crawler mode; host posture (FileVault, firewall, Keychain ACLs).

## Fixed in the repository by the coordinator (2 Dec 2026, not deployed, not committed)

- **Finding 1:** `POST /admin/auto-release`, `/admin/emergency-policy`, `/admin/management-policy` now require the platform owner (SUPER_ADMIN); any administrator may still read them. Integration tests `autoRulesApi`, `emergencyPolicy`, `managementPolicy` make their administrator the platform owner and prove a plain administrator gets 403 (unrun: need the test database). On :3180 the owner d7cb7484 is the platform owner; administrator ba0c06a5 is not and would get 403.
- **Finding 2:** `packages/config` refuses an `APP_ENV` that is set but not development/staging/production, and refuses an unset `APP_ENV` under `NODE_ENV=production`. `tests/unit/config.test.ts` 9/9 pass. Every value in the repository's own configs is valid.
- **Finding 10:** `apps/api/src/mail/smtp.ts` `rebind` drops and refuses anything buffered before the TLS upgrade (`starttls_injection`). New test in `tests/unit/mail/mail.test.ts`; mail tests 23/23 pass.
- **Finding 13:** the API listens on 127.0.0.1 unless `HOST` is set (the staging compose sets `HOST: 0.0.0.0` inside its container; the launcher sets 127.0.0.1).

## Status after fixes (findings 3, 4, 9; 2 Dec 2026, not deployed, not committed)

Fixed in the repository with migration `0105_security_review_fixes.sql`; details, tests and what is not verified in `docs/twins/STEP45_SECURITY_FIXES.md`.

- **Finding 3:** FIXED in the repository. `/admin/users` and `/admin/audit` are scoped to the calling administrator (own account and own traders) unless they are the platform owner; the notification, delivery, reassignment and audit read policies follow `twins_manages_trader`. `candidate_admin_reviews_read` deliberately unchanged (owner decision recorded).
- **Finding 4:** FIXED in the repository. The bot binds a trader only through that trader's active Telegram link (`twins_bind_telegram_link`) and reads its token through `twins_trader_bot_credential`; `twins_bind_system_user` is still not granted to the API role.
- **Finding 9:** FIXED in the repository. A session- or link-bound transaction may append only audit rows naming the bound person; unbound and system-role inserts unchanged.
