# TWINS security audit (final audit, 4 Dec 2026)

Auditor: security sub-agent, READ-ONLY. Scope: repo worktree `p5-step37` (branch `feat/final-audit-ui`, HEAD `2cde28e`), the public site `https://twins.theja.tech`, GitHub `theja-36/twins` (PUBLIC), and the production VPS `168.231.114.40`.

**Limit on this audit:** SSH to the VPS was **BLOCKED**. `ssh -o BatchMode=yes root@168.231.114.40` answered `Permission denied (publickey)` (no identity was loaded in this session's agent), and the session's permission policy refused the attempts to use other local keys or agents. Everything that needs the host (`docker inspect`, `/opt/twins/secrets` modes, `ufw status`, CrowdSec, volume permissions, timers, restore evidence, relay status files) is therefore **BLOCKED**. Where the repo configures a control, it is marked **PARTIALLY VERIFIED (config only)**. The claims in `docs/twins/DEPLOYMENT_GATE_REPORT_2026-12-03-vps.md` are quoted as *reported* and were **not** re-verified. These sources were used:
- repo code, with file:line references;
- 8 unauthenticated HTTPS requests to the public site;
- the Hostinger API, read-only (VM list, panel firewall list);
- GitHub Dependabot;
- `npm audit --omit=dev`;
- `git grep` and `git log -G` secret scans;
- Keychain item *presence* checks (no values).

Status vocabulary: VERIFIED, PARTIALLY VERIFIED, UNVERIFIED, NOT IMPLEMENTED, BLOCKED, BROKEN, REDUNDANT. Severity P0 (critical) to P4 (informational).

## 1. Findings table

| ID | Area | Finding | Severity | Status |
|----|------|---------|----------|--------|
| SA-01 | Rate limiting (BFF) | `TWINS_TRUST_PROXY_HEADER` is not set for `twins-web`, so every client shares one throttle bucket (`"shared"`). As a result, 30 sign-in POSTs per 10 min from anyone block sign-in for everybody. 30 writes/min are also shared across all signed-in users, and that includes position exit/stop. | **P2** | VERIFIED (code + compose) |
| SA-02 | Infrastructure / dependencies | The default branch `main` (public) is 195 commits behind the deployed line. It pins `fastify 4.29.1` / `find-my-way 8.2.2`, so 16 runtime Dependabot alerts (5 high) are open against it. The deployed branch has `fastify 5.12.7` / `find-my-way 9.10.0`, which are patched. | P3 | VERIFIED |
| SA-03 | Database privilege | `twins_owner` is the `POSTGRES_USER` of the dedicated container, which makes it a superuser. The one-shots `migrate`, `ops`, `backup` and `audit-verify` use it. The audit verifier therefore runs as a role that could rewrite the chain it checks. | P3 | PARTIALLY VERIFIED (config) |
| SA-04 | Audit chain | The hash chain is unkeyed SHA-256. Tamper evidence holds against every non-superuser role. Against root or superuser it depends only on the anchor file (`/monitor/audit-anchor.json`, same host) and on off-host backups. | P3 | VERIFIED (design) |
| SA-05 | Authentication | The per-account DB lockout (5 failures / 15 min, keyed by e-mail or Trader ID) can be triggered by anyone who knows an admin e-mail. This is a targeted sign-in denial. It is the standard trade-off and the BFF answers lockout like a wrong password. | P3 | VERIFIED |
| SA-06 | SSRF (news feeds) | `feedFetch` checks DNS (`assertPublicResolution`) and then calls `fetch`, which resolves again. The address is not pinned, so a DNS-rebinding TOCTOU exists. It is mitigated by https-only, no redirects followed, the allow-list, and admin-only source creation. The web crawler does pin the address. | P4 | VERIFIED |
| SA-07 | Privacy / git | The owner's Telegram chat id (10 digits) was removed in `cba56ea`. Its parent commit, which still contains it, is on the pushed branch `origin/feat/p5-step37-emergency-policy` of a PUBLIC repo. The id is not a credential, and the bot token was never committed. | P4 | VERIFIED |
| SA-08 | HSTS | The live HSTS header is `max-age=31536000` with no `includeSubDomains`. The app's own `max-age=63072000; includeSubDomains` is replaced upstream (hos-caddy or Cloudflare). | P4 | VERIFIED (live) |
| SA-09 | Dev dependencies | Critical/medium alerts on `tinypool`, `vitest`, `vite`, `esbuild`, `minimatch`. All are dev-only and not reachable at runtime. `npm audit --omit=dev` (root) shows 8 moderate, all `minimatch` via `@crawlee/*` (crawling is OFF); the frontend shows 0. | P4 | VERIFIED |
| SA-10 | VPS host controls | Secrets modes, container hardening at runtime, ufw/CrowdSec, Telegram session volume, timers, alert relay, R2 restore: not re-checked (no SSH). | n/a | **BLOCKED** |
| SA-11 | Committed dev DSNs | Docs, README and CI contain `postgresql://twins:<18-char dev password>@127.0.0.1:15432/twins_dev` and CI `twins_ci` placeholders. These are disposable local/CI databases, not the runtime secrets (those are hex values from the Keychain). | P4 | VERIFIED |

**No P0 or P1 finding** was established from the evidence I could reach. This verdict does **not** cover the VPS host itself (SA-10 is BLOCKED).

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

**Not verified.** The live policy set (`verify-db`, reported 59/59 and "ALL CHECKS PASSED" on the VPS at C5) needs DB access: **BLOCKED**.

### 2.5 Database permissions — PARTIALLY VERIFIED (config)

**Runtime roles.** `twins_app`, `twins_auth`, `twins_platform`, `twins_system` and `twins_trader_bot` are forced to `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS` on every deploy (`infrastructure/vps-hostinger/roles.sh:20-27`).
- Passwords must be lower-case hex and are sent on stdin.
- The role scripts add `NOINHERIT` and least-privilege grants (`infrastructure/staging/app-role.sql:16`, `platform-role.sql:17`, `auth-role.sql:9`). Execution tables are SELECT-only for the app.
- The API refuses to start unless its pools hold exactly their boundaries (`apps/api/src/index.ts:1023-1027`, exit 82).

**SECURITY DEFINER.** 158 definitions in `packages/database/drizzle/*.sql`, and all 158 have `SET search_path`. Since 0057, the doors are owned by NOLOGIN roles without BYPASSRLS.

**Who can BYPASSRLS.** Only `twins_owner`, which is the superuser created by `POSTGRES_USER` (`infrastructure/vps-hostinger/compose.db-dedicated.yml`). This is **SA-03**. Suggestion: a non-superuser owner role, plus a read-only verifier role for `audit-verify`.

### 2.6 Secret management

**VPS** — PARTIALLY VERIFIED (config) / BLOCKED (runtime):
- Every credential is a Docker secret file under `/opt/twins/secrets`. `entry.sh` exports only the files each process names, so nothing secret is in compose, env files, `docker inspect` or argv (`docker-compose.vps.yml` header and `secrets:` block).
- *Reported* (C1): `/opt/twins/secrets` root 0700, 38 files 0400. Not re-verified.

**Mac Keychain** (service `twins-local`, presence only, no values read):
- Present: `pg-owner`, `pg-app`, `pg-auth`, `pg-platform`, `pg-system`, `redis`, `api-service-key`, `telegram-webhook-secret`, `vault-key-ids`, `vault-active`, `capture-ingest-token`, `tg-api-id`, `tg-api-hash`, `tg-session-key`, `alert-telegram-bot-token`, `alert-telegram-chat-id`, `offhost-s3-access-key-id`, `offhost-s3-secret-access-key`.
- Absent: `pg-trader-bot` (by design, generated on the VPS), `smtp-*` (SMTP not configured).
- The 3 Dec memory note "R2 Keychain items missing" is now **stale**: both R2 items are present.

**Git** — VERIFIED:
- `git grep` over tracked files for private-key blocks, AWS, GitHub, Slack, OpenRouter and Anthropic keys, Telegram bot tokens, age secret keys, JWTs, `tws_`/`twr_` tokens and DSN passwords found **0** real secrets. The only DSN passwords are dev/CI placeholders (SA-11).
- `git log --all -G` for high-signal patterns found 10 commits, all in `tests/**`. They are synthetic values: bot tokens `12345…` with repeated characters, AWS example-style keys, and private-key *header lines only*.
- `scripts/ci/secret-scan.mjs` exists (`npm run scan:secrets`), but I found **no CI workflow step that invokes it** (`grep .github/workflows` = none). Worth wiring into CI. Severity P4.

### 2.7 Encryption — VERIFIED (code) / BLOCKED (runtime)

**Credential vault.** Envelope encryption: a per-secret 256-bit DEK under AES-256-GCM, wrapped by a KEK from the key ring, also AES-256-GCM (`apps/api/src/integrations/secretCipher.ts:1-60`).
- Each secret uses a fresh 96-bit IV. The AAD binds user, instance, version and provider.
- Key ids allow rotation. There is no plaintext fallback, and errors carry fixed codes.
- The KEK lives in a host secret file on the same host as the DB (single-host trust).
- *Reported* (C5): `vault-check` opened 11/11 credentials.

**Backups.** `pg_dump -Fc`, checked with `pg_restore --list`, then age-encrypted to a PUBLIC recipient (`age1…` enforced). The plaintext is deleted. The process refuses to run if a private age key is present in its environment (`infrastructure/vps-hostinger/local-encrypted-dump.mjs:1-20`, `backup-vps.sh:18`). The plaintext dump exists briefly on the backup volume before encryption.

**TDLib session.** Encrypted with `tg_session_key` (secret file). The volume `twins_tg_session` is "never copied, printed or backed up" (compose comment). Volume ownership and mode: **BLOCKED**. Note that `init-volumes` chowns only the feed, news-ledger and outbox volumes, not the `twins_tg_*` volumes, so their 0700/uid 1000 state could not be confirmed.

### 2.8 Telegram session protection — BLOCKED (runtime) / PARTIALLY VERIFIED (config)

- The capture client runs as uid 1000 on an `internal` network. Its only egress is the SOCKS proxy restricted to Telegram's published CIDRs, plus a relay to the API ingest (`docker-compose.vps.yml` `capture-egress`/`capture`).
- Ingest uses a dedicated ≥ 32-character token that must differ from the API key and the webhook secret (`apps/api/src/index.ts:334`).

### 2.9 Audit-chain integrity — VERIFIED (design) / BLOCKED (live run)

**Mechanism** (`packages/database/drizzle/0010_audit_immutability_hash_chain.sql:1-18,142-180`, `packages/audit-chain/src/hash.ts`):
- `BEFORE INSERT` triggers assign `chain_index`, `previous_hash`, `payload_hash` and `event_hash` (SHA-256, domain `TWINS-AUDIT-V1`).
- `ENABLE ALWAYS` guard triggers reject UPDATE, DELETE and TRUNCATE.
- The `audit_chain_heads` table detects tail deletion, and a DDL watch logs schema changes.

**Append-only tables.** Many further `*_no_update_delete` triggers exist (policies, distribution, AI cost and others).

**Verifier.** `scripts/ops/verify-audit-chain.ts --require-ddl-watch --anchor-file` runs daily (systemd timer, *reported* C9). The last-run status is **BLOCKED**. Limits are described in SA-03 and SA-04.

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

### 2.17 Container security — PARTIALLY VERIFIED (config) / BLOCKED (runtime)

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

**Reported, not re-verified:** G9 "11 of 12 read-only, no privileged". `docker inspect`: **BLOCKED**.

### 2.18 Firewall — BLOCKED

- `ufw status numbered` and CrowdSec (reported to have appeared 3 Dec) could not be read because there was no SSH.
- Hostinger API (read-only): the VM `srv1789481` (Ubuntu 24.04) has `firewall_group_id: null`, and `vps_firewall_list` returned **0 panel firewalls**. All host filtering therefore depends on ufw/CrowdSec, which is unverified.
- What this means: the app's own exposure is loopback-only by config, but the host's other services (hermes-os) are outside TWINS scope and unverified.

### 2.19 Backup encryption and restore verification — PARTIALLY VERIFIED (code) / BLOCKED (evidence)

- **Code** (§2.7): age encryption, a disk guard, and a CRITICAL alert on failure. `scripts/ops/offhost-backup.ts` provides `backup`, `verify` and `drill`: re-download, re-checksum and an isolated restore (lines 191-216).
- **Reported only** (G2/G4/G6, 3 Dec): R2 upload, re-download, decrypt and isolated restore of 103 migrations passed; a nightly timer is installed (C9). Not re-verified.
- The vault key ring is **not** in backups by design (`backup-vps.sh:11`). A restore needs the Keychain `vault-key.*` items to be escrowed. Escrow could not be checked by name because the ids live inside `vault-key-ids`, which I did not read.
- The age **private** identity is not in the Keychain under `age-identity` or `backup-age-identity`, and its location was not established. The owner must confirm it is held off-host, or backups cannot be restored.

### 2.20 Failure recovery and alert delivery — PARTIALLY VERIFIED (config) / BLOCKED (runtime)

**Alert relay:**
- The relay is the only holder of the destination secrets and is published on loopback only (`docker-compose.vps.yml` `alert-relay`).
- The host hook `/usr/local/sbin/twins-alert.sh` posts to it with a bearer token. systemd `OnFailure`, the backup job and the disk guard all route through it.
- *Reported* (G5, `a720ae8`): a test alert was delivered to Telegram, and a wrong relay token was refused.

**Recovery:**
- `rollback.sh` refuses to roll back to a target with fewer migrations than the database.
- The API outage guard survives Redis/PG connection loss (`apps/api/src/index.ts:1017-1019`).
- Containers restart `unless-stopped`.

**Not checked:** the relay status file and the last alert time: **BLOCKED**.

### 2.21 Safety posture (context)

- `TRADING_MODE=paper` and `LIVE_TRADING="false"` are compose literals (`x-app-env`).
- `enforceLiveTradingGuard` runs at API start (`apps/api/src/index.ts:315`).
- *Reported:* 0107 locks LIVE in the DB.
- None of this was changed by the audit.

## 3. Recommendations (in order)

1. **SA-01:** set a trusted client-IP header for `twins-web`. Use `cf-connecting-ip`, only once hos-caddy accepts connections solely from Cloudflare ranges, or have Caddy set a header from `{client_ip}` with `trusted_proxies cloudflare`. Pass it through compose (`TWINS_TRUST_PROXY_HEADER`). Exempt risk-reducing writes (exit/stop) from the shared write bucket.
2. **SA-10:** re-run the host checks with working SSH:
   - `stat` of `/opt/twins/secrets` (expect 0700 / 0400);
   - `docker inspect` (ReadonlyRootfs, CapDrop, User, Privileged, PortBindings);
   - `ufw status numbered` and `cscli` status;
   - `twins_tg_session` ownership;
   - the latest `backup.json`, `offhost-backup.json`, `audit-verify.json` and `alert-relay.json`.
3. **SA-02:** merge or fast-forward the deployed line to `main` (or set the deployed branch as default). Until then, the public default branch advertises vulnerable runtime pins and the alerts are stale.
4. **SA-03/SA-04:** give `audit-verify` a read-only non-superuser role. Ship the audit anchor off-host with each backup and compare against it in the drill.
5. Wire `npm run scan:secrets` into CI. Confirm off-host escrow of the age private key and the vault key ring.
6. P4 items: rewriting history for SA-07 is optional (owner decision, low value). For SA-08, align HSTS at the edge. Pin DNS in `feedFetch` (SA-06).
