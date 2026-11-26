# Dependency-ordered roadmap and backlog
These R0–R8 delivery gates supplement, not replace, original specification Phases 1–24. No completion percentage is inferred from phase counts. Durations are preliminary effort ranges for one capable developer with AI assistance, not delivery promises; vendor access, data quality, compliance and observation windows add elapsed time.

| Gate | Deliverable / main tasks | Depends on | Exit criteria | Planning effort |
|---|---|---|---|---|
| R0A | reproduce audit; pool/auth/staleness/evidence fixes; dependency cleanup | repo access | critical regression tests pass and live lock retained | 2–5 developer days |
| R0B | compose/CI, runtime tests, staging smoke, structured trace IDs | R0A + approved infrastructure access | fresh deploy; real PG/Redis test; restore evidence | 3–6 days |
| R1 | options parser, versioning, authorized source access, contract master | R0A | fixture field accuracy report; ambiguous/expired contract blocked | 4–8 days |
| R2 | official read-only broker feed, timestamps/quality, deterministic features | R0B + R1 + data entitlement | feed reconnect and staleness tests; snapshot replay | 5–10 days |
| R3 | independent risk policy/reservations, approval envelopes, Telegram cards | R2 | concurrent approvals cannot exceed limits; callbacks single-use | 5–10 days |
| R4 | shadow/paper lifecycle, protection, reconciliation, outage drills | R3 | no broker submissions in shadow; timeout/partial-fill/cancel races handled | 5–10 days |
| R5 | compact owner dashboard, auth, provider truth and operations | R2; orders views after R4 | end-to-end owner flow and accessible mode/staleness labels | 5–10 days |
| R6 | historical option dataset, replay/costs, calibration; optional AI explanation | R2 + adequate rights-cleared dataset | untouched holdout report; uncertainty and baseline comparisons; no invented p | 10–25 days plus data collection |
| R7 | supervised live readiness and restricted broker write pilot | R0–R6 safety gates; strategy evidence or explicitly approved evidence policy; broker/compliance clearance | independent review, approved risk config, restore/recovery tests, owner authorization | no fixed date |
| R8 | expansion to other indices/brokers or commercial product | accepted R7 + new capability/compliance review | separate launch approval, data licence and tenant isolation evidence | separately estimated |

## Work-package IDs
- CORE-01 bounded DB lifecycle; CORE-02 fail-closed webhook; CORE-03 decision evidence/stale guards.
- DATA-01 versioned instrument master; DATA-02 intraday timestamp/quality; DATA-03 feed reconnect; DATA-04 expired-option archive quality.
- SIG-01 CE/PE/strike/expiry parser; SIG-02 edits/version invalidation; SIG-03 allowed-source intake.
- RISK-01 pure evaluator; RISK-02 account reservations; RISK-03 position/exposure reconciliation; RISK-04 entry pause.
- APR-01 bounded envelope; APR-02 actor auth/replay defense; APR-03 final recheck.
- EXE-01 unique intent; EXE-02 UNKNOWN reconciliation; EXE-03 partial fills/protection; EXE-04 cancel-fill race.
- RES-01 path labels/costs; RES-02 walk-forward/holdout; RES-03 calibration; AI-01 evidence-only explanation and budget.
- UI-01 owner auth; UI-02 signal timeline; UI-03 orders/risk health; OPS-01 CI/build; OPS-02 backup/restore; OPS-03 alert/runbook.

## Original phase crosswalk
Audit reports original phases 1–9 as code-present, with runtime additions. R0 re-verifies them. Original AI/counter-thesis phases 10/11 map to optional AI work in R6, not a prerequisite for risk safety. Original trade/risk/paper/backtest phases 12–15 map to R3/R4/R6. Broker phase 18 maps to read-only R2 and gated writes R7. UI phase 20 maps to incremental R5. Original phases not reproduced in the audit remain unmapped until SPECIFICATION.md is read; do not invent their contents.

## Scheduling rules
Risk tests precede live integration. UI wireframes and read-only screens can proceed in parallel after schemas stabilize. Research can proceed offline after dataset contracts. Data/access failures move affected work to BLOCKED; do not fabricate completion or remove safety requirements to hit dates. The earlier 8–16 week idea is not a validated estimate for the full advanced platform.

## Per-task definition of done
Reviewed scope; backward-compatible implementation/migration; positive/negative tests; actual command results; threat/failure review when relevant; documentation and rollback updated; owner-visible preview for UI; no unknown critical issue; commit only under developer’s authorized workflow. A failing or unavailable dependency is recorded explicitly.
