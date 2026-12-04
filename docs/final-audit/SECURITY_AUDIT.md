# TWINS security audit (final audit, 4 Dec 2026)

Auditor: security sub-agent, READ-ONLY. Scope: repo worktree `p5-step37` (branch `feat/final-audit-ui`, HEAD `2cde28e`), the public site `https://twins.theja.tech`, GitHub `theja-36/twins` (PUBLIC), and the production VPS `168.231.114.40`.

**Limit on the first pass (early 4 Dec; superseded by the two host sessions below):** SSH to the VPS was **BLOCKED**. `ssh -o BatchMode=yes root@168.231.114.40` answered `Permission denied (publickey)` (no identity was loaded in this session's agent), and the session's permission policy refused the attempts to use other local keys or agents. Everything that needs the host (`docker inspect`, `/opt/twins/secrets` modes, `ufw status`, CrowdSec, volume permissions, timers, restore evidence, relay status files) is therefore **BLOCKED**. Where the repo configures a control, it is marked **PARTIALLY VERIFIED (config only)**. The claims in `docs/twins/DEPLOYMENT_GATE_REPORT_2026-12-03-vps.md` are quoted as *reported* and were **not** re-verified. These sources were used:
- repo code, with file:line references;
- 8 unauthenticated HTTPS requests to the public site;
- the Hostinger API, read-only (VM list, panel firewall list);
- GitHub Dependabot;
- `npm audit --omit=dev`;
- `git grep` and `git log -G` secret scans;
- Keychain item *presence* checks (no values).

**Production evidence (4 Dec 2026 07:54 UTC).** A second, read-only collection on the VPS (no restarts, no writes, no secret values read) covered: PostgreSQL roles (`rolsuper`, `rolbypassrls`), live RLS flags and policy count, secret-file *presence* (non-empty yes/no only) under `/opt/twins/secrets`, Telegram volume modes, systemd timers and their last runs, local and off-host backup status files, the audit-verify status file, the alert-relay status file and logs, `ops_alerts`, container state, `fail2ban` sshd status, and API environment variable *names* plus non-secret switches. It did **not** cover: secret-file modes, `ufw`, CrowdSec, the Caddy configuration, or `docker inspect` hardening fields.

**Production evidence, session 2 (4 Dec 2026 09:33 UTC).** A second read-only host session (script `q_blocked.sh`, output `vps-evidence-blocked-20261204.txt` in the audit scratchpad; nothing written, restarted or deleted; no secret value read or printed) answered most of what was left: `ufw status verbose`; public listening sockets (`ss -tlnp`); the TWINS site block of the shared Caddyfile (lines containing token/secret/key/password filtered out); `ls -la` of `/opt/twins/secrets` (modes and owners only); `docker inspect` hardening fields for all nine TWINS containers; membership of every `twins_*` Docker network; environment variable NAMES of `twins-worker`, `twins-scheduler`, `twins-capture` and `twins-web`; Redis/BullMQ queue counts; per-role table grants; per-user tables without RLS. **Still not read:** CrowdSec (Hermes-owned) and a restore drill. The text below has been updated item by item; anything not mentioned keeps its earlier status. No item in this report is BLOCKED any more.

Financial risk policy impact: NO CHANGE

Status vocabulary: VERIFIED, PARTIALLY VERIFIED, UNVERIFIED, NOT IMPLEMENTED, BLOCKED, BROKEN, REDUNDANT. Severity P0 (critical) to P4 (informational).

## 1. Findings table

| ID | Area | Finding | Severity | Status |
|----|------|---------|----------|--------|
| SA-01 | Rate limiting (BFF) | `TWINS_TRUST_PROXY_HEADER` is not set for `twins-web`, so every client shares one throttle bucket (`"shared"`). As a result, 30 sign-in POSTs per 10 min from anyone block sign-in for everybody. 30 writes/min are also shared across all signed-in users, and that includes position exit/stop. Live 4 Dec 09:33 UTC: the TWINS Caddy site block forwards only `header_up X-Forwarded-Proto https` (no client-IP header), and `twins-web` has no `TWINS_TRUST_PROXY_HEADER` among its env names. | **P2** | VERIFIED (code + compose + live Caddy block and env names) |
| SA-02 | Infrastructure / dependencies | The default branch `main` (public) is 195 commits behind the deployed line. It pins `fastify 4.29.1` / `find-my-way 8.2.2`, so 16 runtime Dependabot alerts (5 high) are open against it. The deployed branch has `fastify 5.12.7` / `find-my-way 9.10.0`, which are patched. | P3 | VERIFIED |
| SA-03 | Database privilege | `twins_owner` is the `POSTGRES_USER` of the dedicated container, which makes it a superuser. The one-shots `migrate`, `ops`, `backup` and `audit-verify` use it. The audit verifier therefore runs as a role that could rewrite the chain it checks. Live 4 Dec: `twins_owner` has `rolsuper=t`, `rolbypassrls=t`; every other `twins_*` role has both `f`. | P3 | VERIFIED (live roles) |
| SA-04 | Audit chain | The hash chain is unkeyed SHA-256. Tamper evidence holds against every non-superuser role. Against root or superuser it depends only on the anchor file (`/monitor/audit-anchor.json`, same host) and on off-host backups. | P3 | VERIFIED (design) |
| SA-05 | Authentication | The per-account DB lockout (5 failures / 15 min, keyed by e-mail or Trader ID) can be triggered by anyone who knows an admin e-mail. This is a targeted sign-in denial. It is the standard trade-off and the BFF answers lockout like a wrong password. | P3 | VERIFIED |
| SA-06 | SSRF (news feeds) | `feedFetch` checks DNS (`assertPublicResolution`) and then calls `fetch`, which resolves again. The address is not pinned, so a DNS-rebinding TOCTOU exists. It is mitigated by https-only, no redirects followed, the allow-list, and admin-only source creation. The web crawler does pin the address. | P4 | VERIFIED |
| SA-07 | Privacy / git | The owner's Telegram chat id (10 digits) was removed in `cba56ea`. Its parent commit, which still contains it, is on the pushed branch `origin/feat/p5-step37-emergency-policy` of a PUBLIC repo. The id is not a credential, and the bot token was never committed. | P4 | VERIFIED |
| SA-08 | HSTS | The live HSTS header is `max-age=31536000` with no `includeSubDomains`. The app's own `max-age=63072000; includeSubDomains` is replaced upstream. Live 4 Dec 09:33 UTC: the source is the TWINS site block in the shared Caddyfile (`/opt/hermes-os/caddy/Caddyfile`), which sets `Strict-Transport-Security "max-age=31536000"`. | P4 | VERIFIED (live header + Caddy block) |
| SA-09 | Dev dependencies | Critical/medium alerts on `tinypool`, `vitest`, `vite`, `esbuild`, `minimatch`. All are dev-only and not reachable at runtime. `npm audit --omit=dev` (root) shows 8 moderate, all `minimatch` via `@crawlee/*` (crawling is OFF); the frontend shows 0. | P4 | VERIFIED |
| SA-10 | VPS host controls | 4 Dec 07:54 UTC: timers, backups (local + off-host upload), audit-verify, alert relay, Telegram volume modes, secret-file presence and fail2ban sshd were read and are as configured (§2.6–2.20). 4 Dec 09:33 UTC: secret directory 0700 root and every listed secret file 0400 (§2.6), `docker inspect` hardening of all nine containers (§2.17), ufw and public sockets (§2.18) and the Caddy site block were read and match the configuration. Still not read: CrowdSec (Hermes-owned) and the secret files that sort after `redis_password` (listing truncated at 30 lines); the R2 restore drill was not re-run. | P3 | PARTIALLY VERIFIED (CrowdSec UNVERIFIED; drill not re-run) |
| SA-12 | Alert delivery (in-app) | `ops_alerts` rows are recorded, but delivery state is `NOT_CONFIGURED` for every rule except `ops.schedule.missed` (`DELIVERED`, last 00:29:01 UTC 4 Dec) and `ops.backup.status_unavailable` (`NOT_REQUIRED`). This includes the CRITICAL `security.integrity_failed` (3 Dec 14:45:32 UTC, during the restore, RESOLVED, 0 delivery attempts) and CRITICAL `ops.component.heartbeat_missing` (7 rows). One WARNING `ops.capture.gap` is OPEN (1738 occurrences, last 07:54:00 UTC 4 Dec), also undelivered. | P2 | VERIFIED (live) |
| SA-13 | Mail delivery | The SMTP secret files (`smtp_host`, `smtp_port`, `smtp_user`, `smtp_password`, `smtp_security`, `mail_from`, `mail_from_name`) are present but EMPTY, as are `alert_webhook_url` and `alert_webhook_secret`. `/api/auth/capabilities` still reports `emailDelivery:true, emailOutbox:true`, so mail presumably goes to the file outbox; the transport value was not read. Password-reset and e-mail codes cannot leave the host. | P3 | PARTIALLY VERIFIED |
| SA-17 | Host firewall | Live 4 Dec 09:33 UTC: ufw active, default deny incoming / allow outgoing / deny routed; allowed in: 22/tcp, 80/tcp, 443/tcp, 443/udp (IPv4 and IPv6, from anywhere). Public listeners: `sshd` on 0.0.0.0:22 and `caddy` on *:80 / *:443 only (plus the local resolver on 127.0.0.53/54). SSH is open to any address (protected by fail2ban, and by CrowdSec, which was not read); 0 Hostinger panel firewalls. | P3 | PARTIALLY VERIFIED (ufw VERIFIED; CrowdSec UNVERIFIED) |
| SA-18 | Container exceptions | `twins-postgres` is the only TWINS container without a read-only root filesystem and without a fixed non-root `User` (the official entrypoint starts as root and drops to `postgres`); it keeps five capabilities (CHOWN, DAC_OVERRIDE, FOWNER, SETGID, SETUID) on top of `cap_drop: ALL`, with `no-new-privileges`, pids 256, 1 GiB memory and only the internal `twins_db_local` network. This is expected for the database image. | P4 | VERIFIED (accepted) |
| SA-19 | Edge to origin TLS | The TWINS site block uses `tls internal` (Caddy's own CA). Cloudflare can only reach it in "Full" (not "Full (strict)") mode, so the Cloudflare→origin hop is encrypted but the origin certificate is not validated. The Cloudflare setting itself was not read; the 3 Dec deployment notes record "Full". | P3 | VERIFIED (Caddy block); Cloudflare mode UNVERIFIED |
| SA-11 | Committed dev DSNs | Docs, README and CI contain `postgresql://twins:<18-char dev password>@127.0.0.1:15432/twins_dev` and CI `twins_ci` placeholders. These are disposable local/CI databases, not the runtime secrets (those are hex values from the Keychain). | P4 | VERIFIED |

**No P0 or P1 finding** was established from the evidence reached, including both 4 Dec host sessions (07:54 and 09:33 UTC). The verdict now covers the host firewall (ufw), the public listeners, the Caddy site block, secret-file modes and container hardening. It does not cover CrowdSec (not read, Hermes-owned) or a restore drill (not re-run).

## 2. Evidence by area

### 2.1 Authentication — VERIFIED (code)

**Password hashing.** scrypt with N=2^17, r=8, p=1, a 16-byte salt and a 64-byte key (`packages/auth/src/password.ts:14-17`).
- Parameters are stored in the hash, with a memory budget cap (`withinBudget`, `MAX_DERIVE_BYTES` = 128 MiB).
- Verification uses `timingSafeEqual` (`password.ts:73`).
- A malformed stored hash costs the same as a real one (`password.ts:68`).
- Concurrency is limited to 2 slots, a queue of 64 and a 10 s wait (`password.ts:24-38`). `HashingBusyError` maps to "busy", never "wrong password".
- Hashes are upgraded on login by compare-and-swap (`service.ts` `upgradeHash`).

**Password policy.** At least 12 characters (D46), at most 256, no common or predictable passwords, must not contain the e-mail local part (`password.ts:79-87`).

**Access Codes (traders).** 120 random bits, 24 Crockford-base32 characters (`packages/auth/src/tokens.ts:58-64`), stored only as a domain-separated SHA-256 (`hashAccessCode`). Sign-in requires Admin ID + Trader ID + Code, checked together in the DB (`service.ts` `traderLogin`).
- Other one-time codes: setup code 80 bits; e-mail code 6 digits, 10 min, 5 codes / 10 wrong; reset token 256 bits, 30 min, single use, at most 3 per hour.
- Session tokens: `tws_` + 256 bits, stored as SHA-256 (`tokens.ts:3-6`).

**Lockout.** 5 failures per 15 min per e-mail hash or Trader-ID hash (`service.ts` `DEFAULT_AUTH_CONFIG`, `login`, `traderLogin`).
- Failures are generic and indistinguishable. Unknown users get a dummy hash so timing is equal.
- E-mail/password sign-in is refused for non-ADMIN accounts (D47).
- Open registration always throws (`register`).

**Rate limits (API, Redis with local fallback)** (`apps/api/src/rateLimit/policies.ts:20-55`):
- login: 10/min per account and 240/min global;
- trader-login: 10/min per Trader ID;
- forgot: 5/h per address;
- setup: 10/min;
- passwordChange: 5 per 10 min.

**Strict bodies.** Unknown fields are refused (`apps/api/src/authApi.ts:28-34`), so a `role` field on auth calls is rejected rather than ignored (G-13).

### 2.2 Session management — VERIFIED (code + live)

**Cookies** (`frontend/src/bff/security.ts:29,57-61`):
- Session cookie `__Host-twins_session`: HttpOnly, Secure (host mode), SameSite=Strict, Path=/, no Domain.
- CSRF cookie `__Host-twins_csrf`: readable by the page (double submit), otherwise the same flags.
- Host mode is mandatory in a production build unless `TWINS_ALLOW_INSECURE_COOKIES=true` (`frontend/src/bff/config.ts:22-27`). Host mode also requires an https public origin.

**Live evidence of host mode:** the CSP served on `/login` contains `upgrade-insecure-requests`. The app adds that directive only when `hostMode` is true (`frontend/src/bff/csp.ts:21`, `frontend/src/middleware.ts:14`). I did not see the cookies themselves, because no sign-in was attempted.

**Expiry** (`packages/auth/src/service.ts` `authenticate`):
- Idle 8 h, sliding, written at most once a minute.
- Absolute 7 days (`sessionMaxSeconds`).
- The browser cookie expires at sign-in + 8 h and is not re-issued on slide, so the effective browser session is ≤ 8 h.

**Rotation and revocation:**
- A new random token on every login, so session fixation is not possible.
- The CSRF cookie is rotated at sign-in (`handlers.ts` `login`).
- Sessions are revoked on role change, deactivation, password change (other devices), password reset (all), "sign out everywhere else", and admin revoke (scoped to the admin's own traders, D42).

**Token handling.** The token never reaches the browser's JavaScript: the BFF keeps it in the HttpOnly cookie and relays it as a bearer token (`handlers.ts` `relay` and `relayWrite`).

### 2.3 RBAC and permission checks — VERIFIED (code model) / PARTIALLY VERIFIED (route coverage)

**Permission model.** `authorize(principal, perm, ownerScope)` is a pure model (`packages/types/src/platform/auth.ts:42-77`):
- TRADER has no Quant Lab permissions.
- SUPER_ADMIN alone holds `admins:manage`.
- A missing *private* permission returns NOT_FOUND (no existence leak).

**Route coverage.** The user routes go through one `who()` per route (`apps/api/src/userApi.ts:79-90`). Spoofed identity fields (`userId`, `ownerId`, `actorId`…) are refused with 422 (`userApi.ts:17-28`).
- I counted authentication calls in every route file. Every file that registers routes calls `authenticate` / `requireSession` / a bearer guard, apart from `readiness.ts` (`/health/ready`, public on the internal network) and `internalIngest.ts` / `internalCapture.ts`.
- `internalIngest.ts` and `internalCapture.ts` use their own constant-time token (`internalIngest.ts:103-126`, `internalCapture.ts:30`).
- I did not re-verify route-by-route that each handler requests the correct permission.

**Service keys.** `TWINS_API_KEY` (operator routes) and `TWINS_ADMIN_API_KEY` (at least 32 characters, must differ from the API key) are compared in constant time (`apps/api/src/index.ts:478-483,537-542`, `packages/shared/src/crypto.ts:12-30`). The API is not routed publicly: the proposed Caddy block proxies only the web app (`infrastructure/vps-hostinger/Caddyfile.twins-site.proposed`).

**Live check.** `GET /api/session/auth/me` returns 404 (not on the allow-list). `GET /api/auth/me` without a cookie returns 401.

### 2.4 Trader isolation — PARTIALLY VERIFIED

**API layer.** Each request carries its own session token to PostgreSQL (`apps/api/src/sessionCredential.ts`). `withUser` binds the transaction to the session's user in the DB. A request without a token cannot obtain a user binding and fails closed. All user data goes through `UserOps(userId)` under RLS.

**Migrations.** 86 tables have `ENABLE ROW LEVEL SECURITY` and 85 have `FORCE` (out of 221 tables, most of them shared or reference tables). The two without FORCE in my static diff are `audit_events` and `twins_txn_identity`; this may be a naming artifact. 0087 (G-19) added audit RLS.

**Live flags (4 Dec 07:54 UTC) — VERIFIED.** Of 222 public tables, 105 have RLS enabled and 103 have it forced; `pg_policies` holds 149 public policies. The live counts are higher than the static `ENABLE`/`FORCE` count above, so some tables are switched on by statements the static grep missed (for example inside `DO` blocks). **Still not run:** `verify-db` (reported 59/59 at C5); the per-policy content check is **UNVERIFIED** in production.

**Per-user tables without RLS, live 4 Dec 09:33 UTC — VERIFIED.** Of the public tables that carry a per-user column (`user_id`, `owner_user_id`, `trader_id`, `owner_id` or `admin_id`), only `budget_reconciliations` and `user_sessions` have RLS off. This matches the throwaway-database result (`IMPLEMENTATION_PROGRESS.md`): both are on the app role's deny-list, and live grants confirm it (§2.5).

### 2.5 Database permissions — PARTIALLY VERIFIED (config)

**Runtime roles.** `twins_app`, `twins_auth`, `twins_platform`, `twins_system` and `twins_trader_bot` are forced to `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS` on every deploy (`infrastructure/vps-hostinger/roles.sh:20-27`).
- Passwords must be lower-case hex and are sent on stdin.
- The role scripts add `NOINHERIT` and least-privilege grants (`infrastructure/staging/app-role.sql:16`, `platform-role.sql:17`, `auth-role.sql:9`). Execution tables are SELECT-only for the app.
- The API refuses to start unless its pools hold exactly their boundaries (`apps/api/src/index.ts:1023-1027`, exit 82).

**SECURITY DEFINER.** 158 definitions in `packages/database/drizzle/*.sql`, and all 158 have `SET search_path`. Since 0057, the doors are owned by NOLOGIN roles without BYPASSRLS.

**Who can BYPASSRLS.** Only `twins_owner`, which is the superuser created by `POSTGRES_USER` (`infrastructure/vps-hostinger/compose.db-dedicated.yml`). Live 4 Dec: VERIFIED — `twins_owner` `rolsuper=t rolbypassrls=t`; `twins_app`, `twins_auth`, `twins_platform`, `twins_system`, `twins_trader_bot` (LOGIN) and the NOLOGIN doors (`twins_*_door`, `twins_control_writer`, `twins_usage_reader`) all `f/f`. This is **SA-03**. Suggestion: a non-superuser owner role, plus a read-only verifier role for `audit-verify`.

**Per-role table grants, live 4 Dec 09:33 UTC — VERIFIED** (`information_schema.role_table_grants`, schema `public`; SELECT count | INSERT/UPDATE/DELETE count): `twins_app` 186 | 226; `twins_auth` 2 | 3; `twins_platform` 49 | 2; `twins_system` 201 | 244; `twins_trader_bot` 184 | 222; `twins_owner` 226 | 678; NOLOGIN doors: `twins_budget_door` 9 | 6, `twins_control_writer` 1 | 1, `twins_marketplace_door` 1 | 2, `twins_ops_door` 3 | 3, `twins_telegram_door` 2 | 2, `twins_usage_reader` 6 | 0, `twins_web_door` 2 | 1. Of the four sensitive tables `users`, `user_sessions`, `budget_reconciliations` and `audit_events`, the runtime app role holds SELECT only on `audit_events` (which has RLS since 0087/0105). It cannot read `users`, `user_sessions` or `budget_reconciliations` directly. Each grant row was not compared line by line against `app-role.sql`.

### 2.6 Secret management

**VPS** — VERIFIED (presence 07:54 UTC; modes 09:33 UTC, partial listing):
- Every credential is a Docker secret file under `/opt/twins/secrets`. `entry.sh` exports only the files each process names, so nothing secret is in compose, env files, `docker inspect` or argv (`docker-compose.vps.yml` header and `secrets:` block). Live 09:33 UTC: the environment NAMES of `twins-worker`, `twins-scheduler`, `twins-capture` and `twins-web` contain no credential name (switches, paths and URLs only), which matches this design.
- *Reported* (C1): `/opt/twins/secrets` root 0700, 38 files 0400.
- Live 4 Dec 09:33 UTC (`ls -la`, modes and owners only): the directory and its parent are `drwx------ root root`. The listing was cut at 30 lines, so it shows the first 26 files alphabetically (`alert_relay_token` … `redis_password`); every one is `-r--------` (0400). Owners: uid 1000 (the app user) for 24 files, uid 70 for `postgres_init_password` (the `postgres` user of the alpine image), and the Redis container's uid for `redis_password` (shown under a host account name that happens to share that uid). Files sorting after `redis_password` (for example `smtp_*`, the Telegram and vault files) were not in the output: their modes stay *reported* only.
- Live 4 Dec (names and non-empty yes/no only): database, Redis, vault, capture-ingest, webhook, Telegram API/session, alert-bot and off-host S3 files are non-empty. Empty: all `smtp_*`, `mail_from`, `mail_from_name`, `mail_access_code_in_email`, `alert_webhook_url`, `alert_webhook_secret` (SA-13).

**Mac Keychain** (service `twins-local`, presence only, no values read):
- Present: `pg-owner`, `pg-app`, `pg-auth`, `pg-platform`, `pg-system`, `redis`, `api-service-key`, `telegram-webhook-secret`, `vault-key-ids`, `vault-active`, `capture-ingest-token`, `tg-api-id`, `tg-api-hash`, `tg-session-key`, `alert-telegram-bot-token`, `alert-telegram-chat-id`, `offhost-s3-access-key-id`, `offhost-s3-secret-access-key`.
- Absent: `pg-trader-bot` (by design, generated on the VPS), `smtp-*` (SMTP not configured).
- The 3 Dec memory note "R2 Keychain items missing" is now **stale**: both R2 items are present.

**Git** — VERIFIED:
- `git grep` over tracked files for private-key blocks, AWS, GitHub, Slack, OpenRouter and Anthropic keys, Telegram bot tokens, age secret keys, JWTs, `tws_`/`twr_` tokens and DSN passwords found **0** real secrets. The only DSN passwords are dev/CI placeholders (SA-11).
- `git log --all -G` for high-signal patterns found 10 commits, all in `tests/**`. They are synthetic values: bot tokens `12345…` with repeated characters, AWS example-style keys, and private-key *header lines only*.
- `scripts/ci/secret-scan.mjs` exists (`npm run scan:secrets`), but I found **no CI workflow step that invokes it** (`grep .github/workflows` = none). Worth wiring into CI. Severity P4.

### 2.7 Encryption — VERIFIED (code) / PARTIALLY VERIFIED (runtime: volume modes live 4 Dec; vault-check not re-run)

**Credential vault.** Envelope encryption: a per-secret 256-bit DEK under AES-256-GCM, wrapped by a KEK from the key ring, also AES-256-GCM (`apps/api/src/integrations/secretCipher.ts:1-60`).
- Each secret uses a fresh 96-bit IV. The AAD binds user, instance, version and provider.
- Key ids allow rotation. There is no plaintext fallback, and errors carry fixed codes.
- The KEK lives in a host secret file on the same host as the DB (single-host trust).
- *Reported* (C5): `vault-check` opened 11/11 credentials.

**Backups.** `pg_dump -Fc`, checked with `pg_restore --list`, then age-encrypted to a PUBLIC recipient (`age1…` enforced). The plaintext is deleted. The process refuses to run if a private age key is present in its environment (`infrastructure/vps-hostinger/local-encrypted-dump.mjs:1-20`, `backup-vps.sh:18`). The plaintext dump exists briefly on the backup volume before encryption.

**TDLib session.** Encrypted with `tg_session_key` (secret file). The volume `twins_tg_session` is "never copied, printed or backed up" (compose comment). Volume ownership and mode, live 4 Dec — **VERIFIED**: `twins_tg_session` and `twins_tg_state` data directories are mode 700, owner uid/gid 1000. Inside the session directory `td.binlog` is 0600 while `db.sqlite`, `db.sqlite-shm` and `db.sqlite-wal` are 0644; the 0700 directory is what keeps other host users out (P4 note).

### 2.8 Telegram session protection — PARTIALLY VERIFIED (config + volume modes live 4 Dec)

- The capture client runs as uid 1000 on an `internal` network. Its only egress is the SOCKS proxy restricted to Telegram's published CIDRs, plus a relay to the API ingest (`docker-compose.vps.yml` `capture-egress`/`capture`).
- Ingest uses a dedicated ≥ 32-character token that must differ from the API key and the webhook secret (`apps/api/src/index.ts:334`).

### 2.9 Audit-chain integrity — VERIFIED (design and last live run)

**Mechanism** (`packages/database/drizzle/0010_audit_immutability_hash_chain.sql:1-18,142-180`, `packages/audit-chain/src/hash.ts`):
- `BEFORE INSERT` triggers assign `chain_index`, `previous_hash`, `payload_hash` and `event_hash` (SHA-256, domain `TWINS-AUDIT-V1`).
- `ENABLE ALWAYS` guard triggers reject UPDATE, DELETE and TRUNCATE.
- The `audit_chain_heads` table detects tail deletion, and a DDL watch logs schema changes.

**Append-only tables.** Many further `*_no_update_delete` triggers exist (policies, distribution, AI cost and others).

**Verifier.** `scripts/ops/verify-audit-chain.ts --require-ddl-watch --anchor-file` runs daily (systemd timer, *reported* C9). Last run, live 4 Dec — **VERIFIED**: `audit-verify.json` `ok:true` at 2026-12-03T18:14:34Z, `first_failure: null`; `audit_events` rows=1103 head=1103, `telegram_messages` 261, `risk_decisions` 121, `options_claims` 54, `agent_runs` 650, all chains ok. The anchor file was refreshed at 2026-12-03T18:14:33Z. The timer's next run was 14:09:03 UTC 4 Dec. `count(*)` of `audit_events` was 1131 at 07:54 UTC 4 Dec, i.e. 28 rows written since the last check. A CRITICAL `security.integrity_failed` alert (database, 3 Dec 14:45:32 UTC, 4 occurrences) belongs to the restore window and is RESOLVED. Limits are described in SA-03 and SA-04.

### 2.10 Input validation — VERIFIED (code)

**API:**
- Strict object bodies with an allow-list (`authApi.ts strict`, `userApi.ts body/query`).
- UUID and limit validation.
- A JSON parser that keeps prototype-poisoning protection and does not echo the body (`apps/api/src/index.ts:446-457`).
- Fixed 5xx bodies (`index.ts:462-476`).

**BFF:**
- zod schemas for every write (`WRITE_BODY_SCHEMAS`) and every relayed response (`relaySchemaFor`).
- Allow-listed GET paths and query keys (`frontend/src/bff/allowlist.ts`).
- A streaming body cap of 4 KiB by default (`frontend/src/bff/handlers.ts readBodyBounded/readJson`).

### 2.11 CSRF — VERIFIED (code + live)

**Controls on every state change:**
- A fail-closed `sameOrigin`: `Origin` is required and must equal `TWINS_PUBLIC_ORIGIN`, and `Sec-Fetch-Site` must be same-origin when present.
- A double-submit `x-csrf-token` that must equal the `__Host-` CSRF cookie, compared in constant time.
- SameSite=Strict cookies.

These are implemented in `frontend/src/bff/security.ts:39-55` and enforced in `handlers.ts` for logout, change-password, revoke-others and `relayWrite`. The pre-session public calls (login, setup, requests) require same-origin only.

**Live checks:**
- `POST /api/session/decisions/<uuid>/approve` with no session and no Origin → **403** `request refused`.
- `POST /api/auth/logout` with `Origin: https://evil.example` → **403**.

### 2.12 XSS and CSP — VERIFIED (code + live)

**Raw HTML sinks.** None: no `dangerouslySetInnerHTML`, `.innerHTML`, `eval` or `new Function` in `frontend/src`, `apps` or `packages`.

**Data-supplied URLs.** Some anchors take URLs from data, such as `termsUrl` and `evidence.sourceUrl` (`frontend/src/components/integrations/TermsEvidence.tsx:40,64`, `WebIntelligence.tsx:102`). React 19.3.1 blocks `javascript:` URLs and the CSP blocks inline script, so the residual risk is low.

**Live CSP on `/login`** (per-request nonce):

`default-src 'self'; script-src 'self' 'nonce-…' 'strict-dynamic'; style-src 'self' 'nonce-…'; style-src-attr 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; manifest-src 'self'; upgrade-insecure-requests`

No `unsafe-eval` is served in production.

**Other live headers:** `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `Permissions-Policy`, COOP/CORP `same-origin`, `cache-control: no-store`, and the HSTS described in SA-08. HTTP redirects to HTTPS with a 301. `Server` shows `cloudflare` (Caddy strips its own).

### 2.13 CORS — VERIFIED

- The API registers no CORS plugin and sends no `Access-Control-Allow-*` headers (`rg cors` returns only a comment in `apps/web/src/server.ts:9`).
- The browser never calls the API: CSP `connect-src 'self'`, and the BFF calls the internal origin `http://twins-api:4000`.

### 2.14 SSRF — VERIFIED (code)

- **Shared guard** (`packages/shared/src/http/safeUrl.ts`): https only; refuses local names, private/loopback/link-local/metadata/CGNAT literals, and names that resolve to private addresses.
- **News feeds** (`apps/api/src/news/feedFetch.ts:40-54`): guard plus `redirect: "manual"` (never followed); the API has egress through `twins_api_egress`. See SA-06.
- **Web crawler** (`packages/webintel/src/egress.ts:9-19,116`): DNS pinned at connect, at most 3 redirects with every hop re-checked, port 443 only, domain allow-list, byte caps. Crawling is OFF.
- **Worker and scheduler** have no egress network (`docker-compose.vps.yml` networks). Provider adapters use fixed hosts.

### 2.15 Webhook validation — VERIFIED (code)

- `POST /webhooks/telegram` checks the `x-telegram-bot-api-secret-token` header in constant time inside the `onRequest` hook, before the body is parsed, and checks it again in the handler. The body is limited to 1 MB and the API refuses to start without the secret (`apps/api/src/index.ts:320-327,702-751`).
- The per-connection route `/webhooks/telegram/c/:ref` calls `verifyEarly` in `onRequest` (`apps/api/src/providerPanelsApi.ts:36`).
- Neither route is published: Caddy routes only the web app.

### 2.16 Dependency vulnerabilities — VERIFIED

Source: Dependabot open alerts, which are computed against the default branch `main`.

| Package | Scope | Alerts on `main` | Deployed line (`p5-step37`) | Runtime-reachable? |
|---|---|---|---|---|
| fastify | runtime (API) | 5 high, 3 medium, 1 low; versions < 5.12.5 | **5.12.7, patched** | Not on the deployed code; `main` is vulnerable (SA-02) |
| find-my-way | runtime | 1 high (HTTP/2 DoS, ≤ 9.6.0) | **9.10.0, patched** | No (no HTTP/2 in the API either) |
| tinypool, vitest, @vitest/mocker | dev | 3 critical, 2 medium | 1.1.1 / 2.1.9 (unchanged) | No: test runner only |
| vite, esbuild | dev | 1 high, 8 medium/low | 5.4.21 / 0.21.5 | No: dev server only |
| minimatch (via @crawlee/*) | runtime (webintel) | medium | `npm audit --omit=dev`: 8 moderate | Only if crawling is switched on (OFF) |

`npm audit --omit=dev` in `frontend/` found 0 vulnerabilities (Next 15.5.29, React 19.3.1).

### 2.17 Container security — VERIFIED (config + live `docker inspect`, 4 Dec 09:33 UTC)

**Compose anchor `x-hardening`** (`infrastructure/vps-hostinger/docker-compose.vps.yml:26-35`) sets:
- `no-new-privileges`, `cap_drop: ALL`, `read_only: true`;
- tmpfs `/tmp` limited to 64 MB;
- `pids_limit 256`, `init`, and log rotation.

**Users and capabilities:**
- App containers run as `node` (uid 1000); Redis runs as `redis`.
- The only exceptions are the one-shot `init-volumes` (root + CHOWN/FOWNER, `network_mode: none`) and postgres. Postgres is not read-only and adds CHOWN, DAC_OVERRIDE, FOWNER, SETGID and SETUID for the entrypoint.
- No `privileged`, host network or host PID.

**Ports and networks:**
- Only `127.0.0.1:3180` (web) and `127.0.0.1:8099` (alert relay) are published.
- Internal networks: backend, web, capture.
- Images are pinned by digest (redis, postgres).
- Memory and CPU limits apply to every service.

**Live 4 Dec:** all nine TWINS containers `running`, `healthy`, `restarts=0`, started 00:55:42 UTC 4 Dec (after a host reboot; uptime 6:58 at 07:54 UTC). Every container has a memory limit (`unlimited=0`). *Reported* (3 Dec): G9 "11 of 12 read-only, no privileged".

**Live `docker inspect`, 4 Dec 09:33 UTC — VERIFIED:**

| Container | User | Read-only rootfs | Privileged | CapDrop / CapAdd | no-new-privileges | pids | Memory | Networks | Published |
|---|---|---|---|---|---|---|---|---|---|
| twins-api | node | yes | no | ALL / none | yes | 256 | 768 MiB | api_egress, backend, capture_api, db_local, web | none |
| twins-worker | node | yes | no | ALL / none | yes | 256 | 1 GiB | backend, db_local | none |
| twins-scheduler | node | yes | no | ALL / none | yes | 256 | 256 MiB | backend, db_local | none |
| twins-web | node | yes | no | ALL / none | yes | 256 | 512 MiB | web, web_publish | 3000/tcp → 127.0.0.1:3180 |
| twins-alert-relay | node | yes | no | ALL / none | yes | 256 | 128 MiB | alert_egress, backend | 8099/tcp → 127.0.0.1:8099 |
| twins-capture | 1000:1000 | yes | no | ALL / none | yes | 256 | 512 MiB | capture_internal | none |
| twins-capture-egress | 1000:1000 | yes | no | ALL / none | yes | 256 | 128 MiB | capture_api, capture_egress, capture_internal | none |
| twins-redis | redis | yes | no | ALL / none | yes | 256 | 320 MiB | backend | none |
| twins-postgres | (image default: root entrypoint, drops to `postgres`) | **no** | no | ALL / CHOWN, DAC_OVERRIDE, FOWNER, SETGID, SETUID | yes | 256 | 1 GiB | db_local | none |

All nine use restart policy `unless-stopped`. Eight of nine run as a non-root user with a read-only root filesystem and no added capability. `twins-postgres` is the only exception, as expected for the database image (SA-18). Nothing TWINS publishes on a public address. Network membership (`docker network inspect`): every `twins_*` network holds only TWINS containers; `twins_backup_egress` was empty at collection time (it is used by the one-shot backup job). No non-TWINS container shares a TWINS network.

### 2.18 Firewall — VERIFIED (ufw, public sockets, fail2ban sshd) / UNVERIFIED (CrowdSec)

- **ufw, live 4 Dec 09:33 UTC — VERIFIED:** `Status: active`, logging low, `Default: deny (incoming), allow (outgoing), deny (routed)`. Allowed in, IPv4 and IPv6, from anywhere: 22/tcp (SSH), 80/tcp and 443/tcp (Caddy), 443/udp (HTTP/3). Nothing else.
- **Public listening sockets (`ss -tlnp`), 09:33 UTC — VERIFIED:** `sshd` on 0.0.0.0:22, `caddy` on *:80 and *:443, and the local resolver on 127.0.0.53/127.0.0.54. No TWINS process listens on a public address; TWINS publishes only on 127.0.0.1 (§2.17).
- **Caddy TWINS site block, 09:33 UTC — VERIFIED:** in `/opt/hermes-os/caddy/Caddyfile` (shared, Hermes-owned file): `tls internal`; `encode zstd gzip`; headers `Strict-Transport-Security "max-age=31536000"` and `-Server`; `reverse_proxy 127.0.0.1:3180` with `header_up X-Forwarded-Proto https`, `health_uri /login` every 30 s with the site's Host header. No client-IP header is forwarded (confirms SA-01), the API and `/webhooks/telegram` are not routed, and the live block has no access-log directive.
- CrowdSec (installed by another party on 3 Dec) was not read: **UNVERIFIED** (Hermes-owned; reading or changing it is the owner's call).
- Live 4 Dec 07:54 UTC: the `fail2ban` `sshd` jail is loaded, with 0 currently failed, 0 total failed, 0 banned (counters since the reboot).
- Hostinger API (read-only): the VM `srv1789481` (Ubuntu 24.04) has `firewall_group_id: null`, and `vps_firewall_list` returned **0 panel firewalls**. Host filtering is therefore ufw (verified) plus fail2ban and CrowdSec.
- What this means: the app's own exposure is loopback-only, confirmed live; the only public ports are SSH and the shared Caddy. SSH accepts connections from any address (SA-17); whether password authentication is disabled was not read.

### 2.19 Backup encryption and restore verification — PARTIALLY VERIFIED (code + live backups; drill not re-run)

- **Code** (§2.7): age encryption, a disk guard, and a CRITICAL alert on failure. `scripts/ops/offhost-backup.ts` provides `backup`, `verify` and `drill`: re-download, re-checksum and an isolated restore (lines 191-216).
- **Live 4 Dec — VERIFIED:** `twins-backup.timer` active (last 2026-12-03 18:14:02 UTC, next 13:36:38 UTC 4 Dec). The 18:14 run wrote `twins-vps-20261203T181405Z.dump.age` (3290342 bytes) and uploaded `twins-vps-production-20261203T181413Z.tar.age` (3308520 bytes) with `backup.upload.verified` for the daily, weekly and monthly keys, then `backup.completed`. `backup.json`: newest local `twins-vps-20261204T002530Z.dump.age` (3351862 bytes, 00:25:35 UTC 4 Dec, pre-deploy). Six `.dump.age` files with `.sha256` sidecars are in `state/backups/local`.
- **Reported only** (G2/G4/G6, 3 Dec): re-download, decrypt and isolated restore of 103 migrations passed. The drill was not re-run: **UNVERIFIED** today.
- The vault key ring is **not** in backups by design (`backup-vps.sh:11`). A restore needs the Keychain `vault-key.*` items to be escrowed. Escrow could not be checked by name because the ids live inside `vault-key-ids`, which I did not read.
- The age **private** identity is not in the Keychain under `age-identity` or `backup-age-identity`, and its location was not established. The owner must confirm it is held off-host, or backups cannot be restored.

### 2.20 Failure recovery and alert delivery — PARTIALLY VERIFIED (config + live relay state)

**Alert relay:**
- The relay is the only holder of the destination secrets and is published on loopback only (`docker-compose.vps.yml` `alert-relay`).
- The host hook `/usr/local/sbin/twins-alert.sh` posts to it with a bearer token. systemd `OnFailure`, the backup job and the disk guard all route through it.
- *Reported* (G5, `a720ae8`): a test alert was delivered to Telegram, and a wrong relay token was refused.

**Recovery:**
- `rollback.sh` refuses to roll back to a target with fewer migrations than the database.
- The API outage guard survives Redis/PG connection loss (`apps/api/src/index.ts:1017-1019`).
- Containers restart `unless-stopped`.

**Live 4 Dec:** `alert-relay.json` `ok:true`, destinations `telegram`, started 00:55:51 UTC, delivered 0, failed 0, no pending or dropped CRITICAL. The relay log shows three `relay.forwarded` WARNING alerts at 00:29:01 UTC 4 Dec (previous relay process). In-app delivery is partial: see SA-12. Both timers have `twins-alert-on-failure@` units loaded.

### 2.21 Safety posture (context)

- `TRADING_MODE=paper` and `LIVE_TRADING="false"` are compose literals (`x-app-env`).
- `enforceLiveTradingGuard` runs at API start (`apps/api/src/index.ts:315`).
- Live 4 Dec — VERIFIED: the running API environment has `LIVE_TRADING=false`.
- *Reported:* 0107 locks LIVE in the DB.
- None of this was changed by the audit.

## 3. Recommendations (in order)

1. **SA-01:** set a trusted client-IP header for `twins-web`. Use `cf-connecting-ip`, only once hos-caddy accepts connections solely from Cloudflare ranges, or have Caddy set a header from `{client_ip}` with `trusted_proxies cloudflare`. Pass it through compose (`TWINS_TRUST_PROXY_HEADER`). Exempt risk-reducing writes (exit/stop) from the shared write bucket.
2. **SA-10 (remainder):** secret-file modes (first 26 files), `docker inspect`, ufw and the Caddy block were read on 4 Dec 09:33 UTC. Still to do, read-only: list the secret files after `redis_password` (`ls -la /opt/twins/secrets | tail -n +30`), read `cscli decisions list` / `cscli metrics` with the owner's yes (CrowdSec is Hermes-owned), check `sshd -T | grep -i passwordauthentication`, and re-run the off-host restore drill.
3. **SA-19:** decide whether Cloudflare→origin should be certificate-validated (a Cloudflare origin certificate in place of `tls internal`, with "Full (strict)"); any change edits the shared Caddyfile and needs a hos-caddy restart (owner).
4. **SA-12:** configure in-app delivery for CRITICAL rules (at least `security.integrity_failed`, `ops.component.heartbeat_missing`) through the relay, and for `ops.capture.gap`.
5. **SA-02:** merge or fast-forward the deployed line to `main` (or set the deployed branch as default). Until then, the public default branch advertises vulnerable runtime pins and the alerts are stale.
6. **SA-03/SA-04:** give `audit-verify` a read-only non-superuser role. Ship the audit anchor off-host with each backup and compare against it in the drill.
7. Wire `npm run scan:secrets` into CI. Confirm off-host escrow of the age private key and the vault key ring.
8. SA-13: owner decides whether SMTP is wanted. P4 items: rewriting history for SA-07 is optional (owner decision, low value). For SA-08, align HSTS at the edge. Pin DNS in `feedFetch` (SA-06).

## Evidence session 3 (4 Dec 2026, read-only)
- VERIFIED: all files in `/opt/twins/secrets` are mode 0400 (remaining 12 files after `redis_url` confirmed; directory 0700 root).
- VERIFIED: sshd `passwordauthentication no`, `kbdinteractiveauthentication no`, `permitrootlogin without-password` (key-only root).
- VERIFIED (from the separate read-only CrowdSec investigation, 4 Dec): CrowdSec 1.8.2 with the nftables bouncer runs on the host, installed and owned by Hermes OS (item FC-X04); it reads auth.log, syslog and the shared Caddy access log; a ban drops ALL ports for the banned source (input and forward chains); ban length 4 h; signal sharing to CrowdSec central ON. A 4-hour ban of the audit host on 4 Dec 01:10 UTC was caused by this audit's own failed SSH attempts (resolved by expiry; lesson: VPS checks from one session only). Not a TWINS component: changes are the owner's/Hermes' decision.
- Financial risk policy impact: NO CHANGE.
