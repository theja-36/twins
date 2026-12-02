# TWINS security readiness report

*2 Dec 2026. Evidence: two independent automated reviews (`STEP45_SECURITY_REVIEW.md`, `audit/AUDIT_SECURITY.md`), fixes in `STEP45_SECURITY_FIXES.md` and `PHASEC_SECURITY.md`, and the coordinator's full regression. This is NOT the independent third-party review required by XC-09.*

## Verdict

- **No CRITICAL or HIGH code vulnerability** found in either review.
- **Live instance (:3180, 3a7ebea) still has MEDIUM authorization defects** that are fixed in the repository but not deployed: any administrator reads every account's e-mail, the whole audit trail, and every trader's notifications at the database level; any administrator can change the platform-wide auto-release, emergency and management policies.
- After deploying the repository (migrations 0103-0106 + code), the admin-to-admin gate is expected to PASS; it is proven by integration tests on real PostgreSQL, not on the live instance.

## What was checked and found sound

Password hashing (scrypt N=2^17), sessions (256-bit, hashed, idle 8 h / absolute 7 d, revoked on change), Access Codes, BFF (origin + Sec-Fetch-Site, double-submit CSRF, SameSite=Strict, `__Host-` cookies in host mode, strict allow-list relay, nonce CSP), identity binding (F5: the API role cannot name a user), RLS on every per-trader table from 0086 onward, parameterised SQL, no unsafe HTML, AI requests carry no tools, crawler SSRF controls, provider callback receiver, vault envelope encryption (AES-256-GCM), the Telegram capture service, the approval bot, the Playwright crawler, the contract-master import, the stop-entry request validation. **Live-trading lock proven at code level**: four independent locks; no environment value can enable it.

## Fixed in the repository (step 45 and Phase C), with tests

| ID | Fix | Evidence |
|---|---|---|
| F1 / SE-08 | platform-wide policies: API requires the platform owner; database guard trigger requires the bound platform owner and `approved_by` = that user | `autoRulesApi`, `emergencyPolicy`, `managementPolicy`, `phaseCSecurityGuards` integration tests |
| F2 / SE-09 | APP_ENV fail-closed (unknown value refused; unset only means development under NODE_ENV development/test) | `tests/unit/config.test.ts` |
| F3 | per-administrator scope for user list, audit trail and trader notifications (D42) | `auditTenancy`, `adminReads`, `adminObservability`, `r2LoginBoundary` |
| F4 + SE-13 | Telegram trader bot binds a trader only through that trader's link, on its OWN role `twins_trader_bot`; the API role holds none of the bot doors (the API exits 82 if it does) | `traderBotRuntimeRole` 7/7, `r2TenancySweep` 25/25 |
| F9 | audit insert: a person-bound transaction may only write rows naming that person | `auditTenancy` |
| F10 | SMTP STARTTLS reply injection refused | `tests/unit/mail/mail.test.ts` |
| F13 / SE-18 | API listens on loopback unless HOST is set | `apiLoopbackDefault.test.ts` |
| SE-29 | guards on `event_blackout_windows`, `agent_definitions`, `news_sources`, `strategy_playbooks`, `learning_versions` (API role unbound or as a trader refused) | `phaseCSecurityGuards` |
| SE-31 | contract-master apply: platform owner only | `contractMasterOwnerGate.test.ts` |
| SE-37 | BFF request body read is bounded even without Content-Length | `frontend/src/bff/bodyLimit.test.ts` |
| SE-24 / SE-27 | canary password via env-file; Redis and egress-proxy containers drop capabilities, no-new-privileges | verified on a throwaway Redis; launcher not executed |
| AI-06 | package AI gateway fenced: no model call can bypass the database budget reservation ($10 hard stop) | `gatewayFence.test.ts` |
| TG-18 | capture refuses to start if Telegram is reachable directly when a proxy is configured | Python tests |

## Still open

| ID | Item | Type | Next step |
|---|---|---|---|
| U1 | **GitHub repository is PUBLIC** | exposure (no secrets committed) | owner: make private |
| SE-16 | an unbound API-role transaction reads every audit row | hardening | needs an inventory of unbound readers and a governed-object rebaseline |
| SE-29b | data-plane tables (`instruments`, `signals`, market observations, `news_events`, `telegram_sources`, ...) writable by the API role unbound | hardening | extend guards after inventory |
| 5-8 | lockout per account (DoS by known e-mail), single shared BFF bucket without the proxy header | hardening, matters once hosted | set `TWINS_TRUST_PROXY_HEADER` in host mode; delay instead of hard lock |
| 11 | RSS feed fetch DNS-rebinding window | hardening | reuse the crawler's pinned egress |
| 14 | CI actions pinned by tag, not SHA | hardening | pin after push |
| 15 | 8 moderate npm advisories (minimatch under @crawlee), not reachable | dependency | `overrides` minimatch >= 11.0.8 when Crawlee allows |
| 16 | runtime images and local Postgres/Redis pinned by tag | hardening | digest pins |
| XC-09 | independent third-party review | external | before any live-trading consideration |
| host | FileVault, firewall, Keychain ACLs on the Mac not checked | unknown | owner |

## Gate assessment

| Gate | Repository | Live (:3180) |
|---|---|---|
| Critical vulnerabilities | PASS | PASS |
| Authentication | PASS | PASS |
| Authorization / admin isolation | PASS (tests) | **FAIL until deployed** |
| RLS / cross-user leakage | PASS between traders; admin-to-admin fixed | **FAIL (admin-to-admin) until deployed** |
| Live-trading access | PASS (locked) | PASS |
