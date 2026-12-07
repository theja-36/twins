# Security audit

Method: source inspection, live catalogue queries on a fresh 58-migration database, dependency advisories (`npm audit --omit=dev`), and the existing boundary-crossing tests (non-bypass roles, real Docker). No penetration test was performed and no production system was touched.

## 1. Control inventory (what exists and how it was verified)

| Control | Implementation | Verified by |
|---|---|---|
| Authentication | scrypt per-password salt, parameters stored in the hash, constant-time compare, dummy hash against user enumeration, lockout window, sliding idle + absolute session expiry | `packages/auth/src/*`, `authApi.test.ts` |
| Session binding to the database | `twins_bind_session(token)` binds the transaction to the token's user; the API role can bind nothing else; system role binds named users | `userBinding.test.ts` (0049) |
| Tenancy | 46 forced-RLS tables, owner-only policies using the initplan form; admin-only guards via `users.role` in triggers | `stage02.test.ts`, `integrationDoors.test.ts` |
| Privileged functions | 35 SECURITY DEFINER functions; all with fixed `search_path`; no PUBLIC EXECUTE (0048); Stage 10 doors owned by NOLOGIN, NOBYPASSRLS, member-less door roles (0057) | `definerExecute.test.ts`, catalogue query |
| Browser boundary | BFF-only origin; strict zod relay schemas in both directions; write allow-list; UUID-only path params; CSRF double submit; Origin/Sec-Fetch checks; per-request CSP nonce, `frame-ancestors 'none'`; `__Host-` cookies in host mode | 45 BFF unit files, `security.spec.ts`, `roles.spec.ts` |
| Secrets | envelope cipher with key ring (`TWINS_SECRET_KEYS`), secrets sealed with AAD (user, instance); never in logs, responses, audit rows (asserted in tests); redaction with long-token masking in experts | `secretCipher.test.ts`, Stage 10.4–10.7 suites |
| Egress | https only, no credentials in URL, no non-443, public DNS, host allow-lists, redirects refused, size/time bounds, DOCTYPE/ENTITY refused in feeds; staging host-level allow-lists (ipset) | news/feed tests, `twins-providers-egress.sh` dry-run tests |
| Webhook | 128-bit public reference + constant-time secret check; replay ledger; acknowledged after durable intake | `telegramFredConnections.test.ts` |
| Audit | append-only, hash-chained `audit_events` with ENABLE ALWAYS guards; verifier CLI and timer | `auditChain` tests |
| Trading safety | `LIVE_TRADING` literal guard in every process; no broker order implementation; execution gate refuses live modes; database refuses looser stops | `boundaries.test.ts`, real-stack `/health` |
| AI boundary | evidence passed as data with an explicit "never instructions" preamble; closed output schemas; evidence references validated against supplied ids; confidence rules; router budgets reserved before any call | `integrationExperts.test.ts`, `aiGovernance.test.ts` |
| Marketplace | artifact digest and archive inspection; container policy verified by `docker inspect` before start; no network/root/caps/mounts/env; leases; RECOVERY_REQUIRED on ambiguity | hostile (12), lifecycle (9), recovery (13) on real Docker |

## 2. Findings

### SEC-01 — EOL web framework with open HIGH advisories (P0, CONFIRMED)

`fastify@4.29.1` (EOL 30 June 2025 per the Fastify v5 migration guide and OpenJS announcement). `npm audit --omit=dev --audit-level=high` in the root workspace: 2 HIGH (fastify: unbounded memory allocation DoS; Content-Type tab character body-validation bypass CVE-2026-25223; `request.host` spoofable under trustProxy; `find-my-way@8.2.2`: HTTP/2 DDoS). Frontend workspace: 0.

Exploitability in TWINS: reduced. Request bodies are validated by TWINS's own allow-list (`body()`), not Fastify schemas; `trustProxy` is unset on the API; HTTP/2 is off; the API is reachable only from the BFF on a private network per the staging design. Residual risk: the DoS vectors and the absence of security fixes going forward.

Remediation: migrate to Fastify 5 (migration guide: `fastify.dev/docs/latest/Guides/Migration-Guide-V5/`), add `npm audit --omit=dev --audit-level=high` to `ci.yml`. Verification: contract/parity suites, `npm audit` clean.

### SEC-02 — Password hashing cost below current guidance (P1, CONFIRMED)

`DEFAULT_SCRYPT = { N: 2 ** 15, r: 8, p: 1 }`. The OWASP Password Storage Cheat Sheet recommends Argon2id first, else scrypt with a minimum of N = 2^17, r = 8, p = 1 (about 128 MiB per hash). `maxmem` is already set in the call and `needsRehash` upgrades on login, so the change is low-risk. Verification: unit test asserting the default, login rehash test.

### SEC-03 — Legacy approval and signal data are platform-global (P1, CONFIRMED; same root cause as ARCH-01)

`risk_approvals`, `risk_decisions`, `signals`, `telegram_messages`, `options_claims`, `claim_reviews`, `paper_trades` have no owner and no RLS. The approval bot's door (`twins_record_risk_approval`) validates actor format and eligibility but not tenancy, because none exists. In a single-operator deployment this is acceptable; in the multi-user product it is a data-isolation gap for anything the legacy pipeline produces.

### SEC-04 — Rate limiting is per-process and per-feature (P2, CONFIRMED)

Login lockout is database-backed (`auth_login_failures`). Everything else (BFF `WindowCounter`, integration/AI/expert/marketplace `Window` classes) is in-memory per process: it resets on restart and does not aggregate across replicas. The API has no global limiter. Recommendation: coarse per-IP limit at the reverse proxy (already assumed by the frontend architecture) plus `@fastify/rate-limit` with the Redis store for the API's public and session routes.

### SEC-05 — Dependency audit not in root CI (P2, CONFIRMED)

`.github/workflows/ci.yml` runs secret scan, lint, typecheck, build, unit, DB guard and migration verification; `frontend.yml` runs `npm audit`. The root workspace (API, worker, scheduler, bot) has no audit step, which is how SEC-01 persisted.

### SEC-06 — Marketplace isolation boundary (P2, CONFIRMED limitation)

Verified on Docker Desktop (engine inside a VM, not rootless): no network, read-only root, noexec tmpfs, uid 65534, CapEff 0, no-new-privileges, seccomp builtin, pids/memory/CPU/time/output limits, no socket, no env, pull-never, cleanup verified. Not verified: rootless mode (Docker docs: daemon and containers in a user namespace, mitigating daemon/runtime vulnerabilities), or a user-space kernel such as gVisor `runsc`. Recommendation: on the Linux runner host use rootless Docker and set `TWINS_MARKETPLACE_REQUIRE_ROOTLESS=1`; evaluate `runsc` as the runtime for module containers; re-run `hostileModules.test.ts` there.

### SEC-07 — Prompt-injection posture (P3, CONFIRMED good, improvable)

The AI path follows the OWASP Top 10 for LLM Applications 2025 LLM01 guidance in design: untrusted content is data, outputs are schema-constrained, the model has no tools and no write path, citations are validated. Missing: a maintained adversarial corpus (direct and indirect injection strings in connection names, feed titles, expert evidence) run as a regression test against the renderer and the output validator, and a canary token test that proves evidence text cannot exfiltrate into other fields.

### SEC-08 — Independent review and regulatory review still open (P1 governance, CONFIRMED)

The October 2026 audit's F-007 (independent review of security-critical code before real data) and F-012 (regulatory/terms review) remain open while real channel data is captured on staging (F-020). This audit is a code-level review, not the required independent review of the deployed system, and it does not substitute for legal review of Telegram terms, data-licence terms or SEBI's retail algo framework.

### SEC-09 — `account_portfolio_facts` (P2, SUSPECTED)

The table carries `account_id` and no RLS. If it stores per-account portfolio facts readable by the runtime role, it should be owner-scoped through its account like `orders`/`positions` (which the Stage 02 test covers). Needs a targeted check of its writer and readers before classifying.

### SEC-10 — Good practices to keep

Fail-closed defaults (every feature flag off, every parser strict); no CORS; identity never accepted from request fields (`refuseSpoof`); one-time, per-user idempotency keys; typed numeric strings for money; append-only history with ENABLE ALWAYS triggers; ten crash points reconciled before retry in the runner; secrets generated per test run and never committed (secret scan clean on tracked and untracked text files).

## 3. Verification requirements for remediation

| Finding | Test that must exist before closure |
|---|---|
| SEC-01 | `npm audit` clean in CI; parity and request-rule suites green on Fastify 5 |
| SEC-02 | unit: default N ≥ 2^17; integration: login with an old hash re-hashes |
| SEC-03 | `stage02` invariant extended; two-user browser test on legacy screens |
| SEC-04 | integration: 429 after N requests from one IP across two API processes sharing Redis |
| SEC-06 | hostile suite on a rootless or runsc engine, recorded with `docker info` |
| SEC-07 | corpus-driven test over renderer + validator with zero leaks |

## 4. References (consulted 2026-11-14)

* Fastify V5 migration guide and LTS statement — https://fastify.dev/docs/latest/Guides/Migration-Guide-V5/ ; OpenJS Foundation, "Fastify's growth and success" — https://openjsf.org/blog/fastifys-growth-and-success
* CVE-2026-25223 (Content-Type tab bypass), CVE-2026-25224 — https://nvd.nist.gov/vuln/detail/cve-2026-25224 ; GitLab advisory mirror — https://advisories.gitlab.com/npm/fastify/CVE-2026-25223/
* OWASP Password Storage Cheat Sheet (scrypt N=2^17, r=8, p=1; Argon2id preferred) — https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
* NIST SP 800-63B rev 4, verifier rate limiting (Sec. 3.2.2) — https://pages.nist.gov/800-63-4/sp800-63b/passwords
* PostgreSQL CREATE FUNCTION, "Writing SECURITY DEFINER Functions Safely" — https://www.postgresql.org/docs/current/sql-createfunction.html
* Docker rootless mode — https://docs.docker.com/engine/security/rootless/ ; gVisor — https://gvisor.dev/docs
* OWASP Top 10 for LLM Applications 2025, LLM01 Prompt Injection — https://genai.owasp.org/llmrisk/llm01-prompt-injection/
* SEBI circular of 4 Feb 2025 (retail algo framework) and extension of 30 Sep 2025 (fully mandatory 1 Apr 2026) — https://www.sebi.gov.in/sebi_data/attachdocs/sep-2025/1759232056254.pdf
