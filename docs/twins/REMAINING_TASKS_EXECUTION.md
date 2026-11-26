# TWINS — remaining tasks and premium v7 upgrade: execution tracker

*Owner directive of 25 Nov 2026 ("Complete remaining tasks & premium v7 upgrade"). Started 25 Nov 2026 18:44 UTC on branch `feat/master-build` (HEAD `ef028ec`, large uncommitted working tree from earlier approved work). **Deployed to :3180 on 25 Nov 2026 at 19:53 UTC on the owner's approval ("Yes, deploy it")**; nothing committed or pushed. Statuses: NOT_STARTED, IN_PROGRESS, BLOCKED_EXTERNAL_DEPENDENCY, IMPLEMENTED, TESTED, VERIFIED (VERIFIED only with evidence quoted here).*

## 0. Summary

| # | Workstream | Status | One line |
|---|---|---|---|
| 1 | Admin sign-in diagnosis and verification | **VERIFIED** (software); real sign-in observed, not performed by me | No defect. The owner account signed in successfully on :3180 at 06:22 and 18:19 UTC today; failures were a wrong password, and once the gmail spelling, which matches no account. |
| 2 | Admin e-mail correction | **BLOCKED_EXTERNAL_DEPENDENCY** (needs the owner to type the exact address) | Script ready and rehearsed on a disposable copy; nothing changed on :3180. |
| 3 | PostgreSQL client tools | **VERIFIED** | PostgreSQL 16.16 client tools installed (Homebrew, keg-only), on PATH, launcher `pg-tools` check, read-only connection, host dump → disposable restore → identical. |
| 4 | SMTP e-mail | **TESTED** (mock SMTP) and **deployed** (the live instance still uses the local outbox: no SMTP settings in the Keychain); real delivery **BLOCKED_EXTERNAL_DEPENDENCY** (provider credentials + verified domain) | Delivery layer, HTML templates, new notices, Access Code policy; 22 mail tests pass. |
| 5 | Premium v7 UI | **VERIFIED** live on :3180 since 19:53 UTC (stub harness: browser suite 736/738, the 2 then fixed or explained and re-run 14/14) | One design layer over every route (header band, accents, pills, tables, motion), 6 new artworks, before/after captures of all 69 pages. |

## 1. Baseline (read-only, 25 Nov 18:44 UTC)

| Item | Found |
|---|---|
| Git | branch `feat/master-build`, HEAD `ef028ec`; 839 changed or untracked paths (267 modified, 571 untracked, 1 deleted: `frontend/src/components/ThemeProvider.tsx`, from the earlier light-only work) |
| Deployment | v6 + migration 0085 on the persistent instance since 25 Nov 03:29 UTC; 86 of 86 migrations; BUILD_ID `_h6nip7jMaFxHpTNWqEjA` |
| Ports | web `localhost:3180`, API `127.0.0.1:4100`, Postgres container `twins-pg-local` `127.0.0.1:55470`, Redis `56470`. Nothing on :3300 / :3190 is used. |
| Host | macOS 27.0.1 arm64, Homebrew 7.0.11, Docker 29.6.1, server PostgreSQL 16.15 (container); **no host psql / pg_dump** before this task |
| Accounts | 2 ADMIN (owner `d7cb7484`, domain `gamil.com`; `ba0c06a5`, `gmail.com`), 1 TRADER (`02465d52`); account requests: 1 ADMIN pending verification (proton.me), 1 ADMIN pending approval (gmail.com, a different name from the owner's), 1 approved |
| E-mail | D36 transport (`none` / `outbox` / `smtp`), hand-written SMTP client (TLS, no dependency), fixed plain-text templates, launcher outbox; no retry, no status, no HTML |
| Routes | 42 registry routes + 4 detail routes + 7 public pages; the responsive sweep lists 69 page states (the inventory used below) |
| Known test state (25 Nov morning) | root unit 5270/5270; frontend unit 782/782; stub Playwright 738/738; integration 1887 passed / 1 failed (`pg_dump` ENOENT: no host tools) / 57 skipped |

## 2. Admin sign-in — diagnosis and verification

**Evidence from the persistent instance (read-only; addresses never printed; failure keys compared by hash):**

| UTC (25 Nov unless noted) | Event | Account | What it means |
|---|---|---|---|
| 23 Nov 20:34 | `auth.login` | owner `d7cb7484` | last success before the reports |
| 24 Nov 19:31, 19:32, 20:47; 25 Nov 03:23 | `auth.login_failed` (`inactive: false`) | owner | account found and active → the password did not match |
| **06:22** | **`auth.login`** | **owner** | **successful sign-in after the v6 deploy** |
| 18:17:50 | `auth.login_failed` | owner | wrong password |
| 18:17:57 | `auth.login_failed`, no account | — | the typed address hashes to the **gmail.com spelling** of the owner's address: no account has it (the stored one is `…@gamil.com`) |
| 18:19:31 | `auth.login_failed` | owner | wrong password |
| **18:19:39** | **`auth.login`** | **owner** | **successful sign-in** |

**Cause, by the list in the directive:** incorrect account e-mail — yes, once (the gmail spelling); incorrect password — yes (every other failure); hash mismatch, disabled account, session/cookie, origin mismatch, API or database failure — **no** (the same account signs in successfully with the right password; `inactive: false`; sessions are issued; no API or database error in the logs). **No software defect was found, so nothing in the sign-in path was changed.** The refusal stays generic on purpose (it must not reveal whether an address has an account).

**Tests (no real account, password or address used):**

| Check | Proof |
|---|---|
| Correct sign-in, case-insensitive address, session persists across requests | `tests/unit/auth/adminSignInChecklist.test.ts` (new) |
| Wrong password = unknown address = same refusal, audited without the typed address | new checklist + `auth.test.ts`, `r2LoginBoundary.test.ts` (PostgreSQL) |
| Reset request answers the same for any address; link only to an existing administrator | new checklist + `onboarding.test.ts` (unit and PostgreSQL) |
| **Expired reset link refused** (31 minutes; password unchanged) | new checklist |
| **Reused reset link refused**; first use ends every session and sends "password changed" | new checklist + `onboarding.test.ts` |
| Sign-out ends the session; garbage tokens never authenticate (→ 401) | new checklist + `auth.test.ts` + `authApi.test.ts` |
| Lockout after repeated failures, idle and absolute session expiry | `auth.test.ts` |
| Unauthenticated admin API routes → 401; trader on admin routes → 403 | `r2LoginBoundary`, `roles.spec.ts`, live probes at the 25 Nov deploy (9 routes 401) |

**Manual verification for you (2 minutes):** open `http://localhost:3180/login?as=admin`, choose **Administrator**, type the address **exactly as stored (`…@gamil.com`) until it is corrected**, and your password. If it fails: wait, then use **Forgot password?** with the same stored spelling; read the link with `bash tools/local-persistent/twins-local.sh outbox 1` (no SMTP yet), open it within 30 minutes, choose a new password (every session ends), and sign in. I did not sign in as you and did not trigger a reset.

## 3. Admin e-mail correction — BLOCKED_EXTERNAL_DEPENDENCY

- **Mismatch:** the owner `d7cb7484` is stored at domain `gamil.com`. At 18:17:57 UTC someone typed the same name at `gmail.com` (hash match), which has no account.
- **No collision:** the corrected spelling (same name, `gmail.com`) belongs to no user and to no account request. The pending gmail administrator request is a **different** address. References: `users.email` only (unique index `users_email_unique`); 0 reset challenges with the old spelling; sessions, roles, Admin ID and the password hash are keyed by the user id.
- **Why blocked:** no project instruction or authorized configuration states the exact address, and the rule is not to guess. **Please type the exact address** (or answer "same name at gmail.com").
- **Prepared operation:** `scripts/ops/local-persistent/correct-admin-email.sql`, one transaction. It refuses: anything but exactly one ADMIN for the id prefix; a current domain other than `gamil.com`; a malformed, identical or already-used address; an address with an open request. It changes `users.email` only and writes one hash-chained audit event `auth.email_corrected` with **masked** addresses.
- **Rehearsal on a disposable restored copy (dropped afterwards):** the three refusals fired; the change applied; password hash, role, active state, Admin ID and verification time unchanged; 11 open sessions before and after; audit chain intact; a second run refused. First rehearsal found a real bug (the audit row needs an explicit id): fixed and re-run.
- **After your yes:** backup → run the script with your address → sign in with the new address → "Forgot password?" goes to the new address.

## 4. PostgreSQL client tools — VERIFIED

| Step | Evidence |
|---|---|
| Version choice | server 16.15 → **postgresql@16 16.16** (same major; `libpq` 19 refused: a newer pg_dump writes settings a 16 server rejects) |
| Install | `brew install postgresql@16` (keg-only; no server started, no service registered: `brew services` shows `none`) |
| PATH | guarded line appended to `~/.zprofile` (backup `~/.zprofile.before-twins-pg16-…`); a new login shell finds all six tools |
| Versions | psql, pg_dump, pg_restore, pg_isready, createdb, dropdb: all `16.16 (Homebrew)` |
| Readiness | `pg_isready -h 127.0.0.1 -p 55470`: accepting connections |
| Read-only connection | `default_transaction_read_only=on`: server 16.15, 3 users, 86 migrations; `CREATE TABLE` refused ("read-only transaction") |
| Launcher | new `twins-local.sh pg-tools`: where the tools are, versions against the server, readiness; prints the exact install command when missing (tested with a missing major). `backup` and `restore-check` keep using the container's own tools (always the server's exact version). The password comes from the Keychain into the process environment and is never printed. |
| Backup → disposable restore | host `pg_dump -Fc` → `twins-local-20261125T184711Z.hostpg16.dump` (1 821 495 bytes, 2 491 archive entries, .sha256) → `createdb twins_local_restore_check` → `pg_restore --exit-on-error`: OK |
| Integrity comparison | 202 tables: same row counts; **200 identical content hashes**, the 2 others are live-changing (`ops_process_heartbeats`, `twins_txn_identity`); 222 functions with identical bodies; 1 395 constraints identical after normalising parentheses; 4 functions with NULL vs explicit default EXECUTE lists (a known pg_restore artifact, same meaning) |
| Clean-up | scratch database dropped with `dropdb` (only that name); databases left: `postgres`, `twins_local`. No backup deleted (one empty `.partial` file from my own failed first attempt was removed). |

## 5. SMTP e-mail — TESTED; real delivery BLOCKED_EXTERNAL_DEPENDENCY

Full guide: [EMAIL_DELIVERY.md](EMAIL_DELIVERY.md). One mail system (the D36 transport), now:
- **delivery layer** (`apps/api/src/mail/delivery.ts`): status, bounded exponential retry (5 s × 3, max 5 attempts, ±20 % jitter), permanent failures dead-lettered at once, idempotency (15 min), rate limits (30/min, 6 per recipient per 10 min), dead-letter list, events with ids and SMTP codes only; bodies in memory only while pending;
- **templates** (`templates.ts`): text + responsive HTML, four categories (account, security, password reset, system), escaped values, no remote content;
- **new notices:** account suspended / reactivated (from `AuthService.setActive`, background, only on a real change), system notice;
- **Access Code policy:** over SMTP the code is **not** e-mailed unless the owner turns it on after domain verification; the local outbox keeps it; Trader Management now says which;
- **monitoring:** `mail` in `GET /admin/observability` (no recipient, subject or body);
- **launcher:** optional Keychain items `smtp-security`, `mail-from-name`, `mail-access-code-in-email`; `outbox` decodes the new two-part messages.

Tests: 22/22 (`tests/unit/mail/*`): success over a mock SMTP server, 535 authentication failure, connection failure, 451 retry then delivery, retry schedule bounds, duplicate prevention, 550 invalid recipient, transport (queue) failure → dead letter, status without secrets, templates and escaping, Access Code policy, account notices.
**Dependencies:** an SMTP provider account and credentials (you enter them into the Keychain yourself), a verified sending domain with SPF, DKIM, DMARC and return-path (checklist in the guide). Asynchronous bounce webhooks need the chosen provider. **No real e-mail was sent; no domain is claimed verified.**

## 6. Premium v7 UI — TESTED on the stub harness

**Design system v7** (`frontend/src/styles/v7.css`, loaded after `desk.css`, so it reaches every screen through the shared components):
- white chrome and white cards on a #F8FAFC canvas with a faint blue-indigo glow behind the page title; the brand gradient (#2563EB → #4F46E5) only on the mark, primary buttons, the active navigation bar, the selected tab and the header line;
- **every page opens on one header band**: title, subtitle, status, actions and the page's artwork in a soft white-to-blue card with the brand line on top (indigo tint for administrators); no clipping, so header menus and "About this page" still open fully;
- key figures each carry their own accent (blue, indigo, teal, violet, amber): icon chip, 3 px top rule, tinted corner;
- workflow pills tinted by where the state stands (`stateTone`: wait amber, go blue, done indigo, stop red, idle slate), the words unchanged; profit/loss colours stay with `PnlValue` only;
- uppercase quiet table header band, soft row hover, refined fields and 4 px focus ring, blurred top bar, administrator accents in indigo so an admin session never looks like a trader session;
- motion: card rise (≤ 0.3 s, staggered), dialog pop, drawer slide, button press, all removed under reduced motion;
- new mark (the two slanted bars on a gradient tile), matched in the e-mail template.

**Artwork:** six new Higgsfield line-art pieces (6 credits; sanitised; catalogue in `docs/frontend/ART_LIBRARY.md`): sign-in horizon, Trader Management, Platform overview, Audit Trail, Integration Hub / Data Sources, Portfolio.

**Route coverage:** the shared layer applies to every route; the capture harness (`frontend/playwright.visual.config.ts`, `e2e/visual/`) photographed **all 69 page states before (v6) and after (v7)**, plus 7 phone views.

## 7. Files changed in this task (all uncommitted)

| Area | Files |
|---|---|
| E-mail (API) | `apps/api/src/mail/delivery.ts` (new), `apps/api/src/mail/templates.ts` (new), `apps/api/src/mail/transport.ts`, `apps/api/src/mail/notifier.ts`, `apps/api/src/index.ts` (wiring + `mail` in observability), `apps/api/src/traderOps.ts`, `apps/api/src/traderApi.ts` (`queued`, `codeIncluded`) |
| Auth | `packages/auth/src/service.ts` (optional `accountStatusChanged` notice after `setActive`; no change to sign-in) |
| Launcher and ops | `tools/local-persistent/twins-local.sh` (`pg-tools`, optional SMTP Keychain items, multipart `outbox`), `scripts/ops/local-persistent/correct-admin-email.sql` (new, not run on :3180) |
| Tests | `tests/unit/auth/adminSignInChecklist.test.ts` (new), `tests/unit/mail/delivery.test.ts` (new), `tests/integration/auth/approvalDelivery.test.ts` (multipart body, `codeIncluded`, new SMTP-default case), `frontend/src/ui/v7.test.tsx` (new) |
| v7 frontend | `frontend/src/styles/v7.css` (new), `frontend/src/styles/globals.css`, `frontend/src/styles/desk.css` (6 artwork rules), `frontend/src/ui/badges.tsx` (`stateTone`), `frontend/src/ui/art.tsx` (mark), `frontend/src/ui/artLibrary.tsx`, `frontend/public/art/` (6 new SVGs), `frontend/src/components/auth/AuthShell.tsx`, `frontend/src/components/admin/{TraderManagementScreen,AdminAuditScreen,AdminDataSourcesScreen,AdminSystemScreen}.tsx`, `frontend/src/components/control/PortfolioScreen.tsx`, `frontend/src/components/integrations/IntegrationHubScreen.tsx`, `frontend/src/bff/schemas.traders.ts` |
| Visual harness | `frontend/playwright.visual.config.ts` (new), `frontend/e2e/visual/capture.spec.ts` (new), `frontend/e2e/visual/compare.mjs` (new), `frontend/playwright.config.ts` (ignores `visual/**`) |
| Docs | this file, `EMAIL_DELIVERY.md` (new), `v7-before-after-key-screens.jpg` (new), `docs/frontend/ART_LIBRARY.md`, pointers in `COMPLETE_PRODUCT_AUDIT_AND_REDESIGN.md` and `COMPLETION_MATRIX.md` |
| Host (outside the repo) | Homebrew `postgresql@16` 16.16; one guarded PATH line appended to `~/.zprofile` (backup kept); a new backup `~/.twins-local/local/backups/twins-local-20261125T184711Z.hostpg16.dump` (+ .sha256) |

## 8. Tests (25 Nov 2026, 18:45–19:55 UTC)

| Suite | Result | Notes |
|---|---|---|
| Root unit (vitest, 358 files) | **5 289 / 5 289** | first full run 5 286 passed + 3 timeouts (`auth.test.ts` scrypt, `hostileApi.test.ts`) while a frontend build shared the CPU; both files re-run alone: 39/39 |
| New: admin sign-in checklist | 6/6 | expired and reused reset links, generic refusal, sign-out, session persistence |
| New and existing: e-mail | 22/22 | 13 new delivery tests (mock SMTP on 127.0.0.1, no real e-mail) |
| Integration on a throwaway PostgreSQL 16 + Redis (CI rules: `twins_ci` on 127.0.0.1:55491; containers removed afterwards) | **242 / 242** (23 files: all of `tests/integration/auth`, `backup`, `distribution`) | `offhostBackup` now passes (it failed this morning: no `pg_dump`); `approvalDelivery` updated to the new contract and given a new SMTP-default case. The full 1 945-test integration suite was **not** re-run. |
| Frontend unit (vitest, 92 files) | **785 / 785** | 3 new (pill tones, artwork) |
| Type checks | API, auth, frontend: 0 errors | |
| Lint (frontend ESLint) | 0 problems | |
| Secret scan (`scripts/ci/secret-scan.mjs`) | 2 047 tracked files, no findings | new untracked files checked by pattern: no keys, tokens or personal addresses |
| Browser suite (Playwright, stub backend, synthetic data, installed Chrome) | **736 / 738** on the full run; the 2 failures are explained below and re-run | ① a harness collision (the visual capture ran at the same time and removed the shared trace folder: not a product failure); ② a real regression: v7 had made the admin sidebar white, breaking the owner's rule that the admin console sits on the secondary background. Fixed (admin sidebar back to #F8FAFC) and re-run: see the line below |
| Re-run after the fix (build `BvYdb3dKbEurLaYLChS7k`) | **14 / 14** | the two failed tests + reduced motion + the whole roles spec; final visual capture 69/69 on the same build |
| Visual capture (69 page states + 7 phone views) | v6 76/76, v7 76/76 | before/after sheet: [v7-before-after-key-screens.jpg](v7-before-after-key-screens.jpg); full side-by-side of all 76 kept with the captures (outside the repo) |
| Responsive and accessibility sweep (axe, 6 widths, every page) | passed inside the browser suite | contrast, labels, target size, no sideways scroll, keyboard, reduced motion |

## 8a. Security findings

- No secret, password, Access Code, token or reset link is printed by any new code, log line, event or status view; the shared delivery status omits recipients, subjects and bodies.
- New default: Access Codes are **not** e-mailed over SMTP until the sending domain is verified and the owner turns it on (previously they would have been).
- SMTP stays TLS-only with certificate verification; credentials only after TLS; a broken mail configuration stops the API instead of falling back.
- HTML e-mail: every value escaped, only http(s) links, no remote content (tests prove it).
- Sign-in: no change; refusals stay generic; lockout, session expiry and reset rules unchanged and re-proven.
- Live trading stays disabled (`liveTradingEnabled: false`, paper mode); crawling, ledger export and the scheduler untouched; no rate limit weakened (the mail layer adds limits).
- The persistent database was only read (and backed up); the only writes were to disposable copies, which were dropped.

## 8b. Remaining blockers and what you need to do

1. **Owner e-mail:** type the exact correct address (or reply "same name at gmail.com"). I then take a backup, run the prepared script, and you sign in with the new address.
2. **Deploy:** done 25 Nov 19:53 UTC (section 10).
3. **SMTP:** choose a provider, verify your sending domain (SPF, DKIM, DMARC, return-path) and enter the credentials yourself with the `security add-generic-password` commands in EMAIL_DELIVERY.md; then an approved `up`, and a "Forgot password?" test to your own address.
4. **Commit:** everything is still uncommitted (as before this task).
5. **Not done in this pass:** per-screen restructuring of individual screens beyond the shared v7 layer (the layer changes every screen's look, header, figures, pills, tables and motion, but the content and order of each screen are v6's); asynchronous bounce webhooks (need a chosen provider).

## 9. Database changes

None to the persistent database. No migration was needed: delivery status is in memory on purpose (bodies carry one-time secrets), and the e-mail correction is a one-row data change waiting for your yes.

## 10. Deployment to :3180 (25 Nov 2026, 19:52–19:55 UTC, owner's approval "Yes, deploy it")

| Step | Result |
|---|---|
| Fingerprint before | taken (hashes and counts only) |
| Backup | `~/.twins-local/local/backups/twins-local-20261125T195233Z.dump` (1 822 078 bytes, .sha256, .keys.txt) |
| Rollback copy of the v6 build | `~/.twins-local/frontend.before-v7-20261125T195233Z` (69 MB, BUILD_ID `_h6nip7jMaFxHpTNWqEjA`) |
| Pending migrations | none (86 of 86, none modified): **no database change** |
| `build-frontend` | BUILD_ID `2XAMPbLoXbQp0dtXJM1lR` (v7 styles and all 35 artworks present) |
| `up` | 19:53:28–19:53:39 UTC, exit 0; API, worker and web restarted; owner feed, paper pipeline and research agents as before; scheduler, crawling and ledger export unchanged |
| Health | `tradingMode: paper`, `liveTradingEnabled: false` |
| `verify-db` | 58 PASS, 0 FAIL |
| Access | every admin route without a session → 401 (API and web relay); `/auth/me` → 401; unknown route → 404; an admin page without a session → redirect to sign-in |
| Logs | API, worker, web: 0 error-level lines after the restart |
| Fingerprint after | only expected differences: the build, +2 process heartbeats, the session identity row, and one administrator session renewed by its own use at 19:54:13 UTC; sessions 30 (21 open), 0 revoked; accounts, credentials, connections and paper data unchanged |
| Browser | `/login` shows v7 (new artwork, gradient mark and button, #F8FAFC canvas), no console errors; the six new artworks are served (200, image/svg+xml) |
| E-mail | the API runs the new delivery layer on the local **outbox** (no SMTP settings in the Keychain yet): Access Codes still go to the local outbox file as before |

**Rollback:** web app only: copy `frontend.before-v7-20261125T195233Z` back over `~/.twins-local/frontend` and run `restart-frontend` (the v6 screens work with the new API). API: the previous code is not kept separately (uncommitted working tree); the e-mail changes are additive and need no database change.
