# Audit remediation — first sprint
Source: owner-uploaded Antigravity audit, pages 4–5 and 11–17. Every item must be rechecked against current HEAD before editing. Line numbers can drift.

| ID | Reported issue | Implementation task | Acceptance evidence |
|---|---|---|---|
| REL-01 | DB pool created per Telegram job | inspect client lifecycle; inject one bounded pool per worker process; drain/close at shutdown | sustained-job test shows bounded pool count; shutdown completes |
| SEC-01 | missing webhook secret bypasses auth | mandatory secret when receiver enabled; fail startup or disable route; reject missing/wrong header | startup + Fastify injection tests, no queue writes on rejection |
| LOG-01 | APPROVE possible with zero supporting evidence | define minimum evidence gate and directional scoring; finite score handling | empty factors and 0/0 cannot approve |
| LOG-02 | stale signal warning does not block | stale executable signal becomes blocking under configurable intraday policy | boundary, future-time, timezone and stale tests |
| PKG-01 | undeclared API/scheduler dependencies | inspect imports and declare correct workspace deps | clean lockfile install and isolated builds |
| SEC-02 | plain string secret equality | validated-length, constant-time byte comparison helper | missing/type/length/unicode tests; no thrown error |
| SEC-03 | no rate limiting/schema validation | body limits, JSON schema, request limits and backpressure | malformed/large/bursty request tests |
| TST-01 | runtime test gaps | API, worker, scheduler and integration suites | actual command output with environment details |
| OPS-01 | no reproducible deployment/CI | Docker build, compose topology, CI, health/readiness and restore drill | fresh staging deployment and recorded smoke test |

## Important audit qualifications
The audit is static, not runtime proof. A narrow history grep is not proof that all secrets are absent; run a proper secret scan of the relevant history and rotate any exposures. Token timing comparisons merit hardening, but exploitability/severity requires threat analysis; do not let this displace the fail-open webhook fix. Fastify may already emit structured logs: inspect configuration before claiming otherwise. Cron's effective timezone depends on configuration/host; explicitly set Asia/Kolkata rather than assuming UTC.

Changing createDb to getDb is not automatically correct: inspect exports, config initialization, pool ownership and test teardown first. Do not increase max_connections to hide a lifecycle leak.

## Decision fix must go beyond the report
A positive factor count is not a calibrated target probability. Dividend/buyback factors are not an adequate intraday index-option strategy. Keep evidence completeness, heuristic score, calibrated probability and risk permission as separate fields. Bearish-underlying evidence can support a long PUT; score direction against contract exposure, not an always-bullish template.

## Sprint order
1. Record HEAD, dirty files, package manager and actual scripts; preserve uncommitted work.
2. Reproduce fail-open configuration and pool lifecycle in isolated tests.
3. Apply fixes with regression tests; keep live lock unchanged.
4. Fix decision/staleness guards and dependency drift.
5. Run clean install, lint/typecheck/build/unit/integration where available; report blocked commands honestly.
6. Deploy staging only after approval; synthetic Telegram → database → authenticated validation smoke test.
7. Publish evidence with commands, exit codes, test counts, changed files, remaining blockers and rollback steps.

Exit: no open critical ingestion/auth lifecycle issue; missing evidence never enables execution; required service tests actually pass. Existing audit phase numbers do not satisfy this gate.
