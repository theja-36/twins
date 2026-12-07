# Master handoff prompt — Antigravity / Claude Code
Copy the prompt below into the coding agent after placing this planning pack alongside the repository documentation. This prompt authorizes code planning/development in the available development workspace only; it does not authorize spending, remote deployment, destructive data changes or live trading.

---
You are implementing TWINS, a personal-use, risk-first market intelligence platform. Read the existing README, package manifests, docs/SPECIFICATION.md, relevant source/tests and the TWINS planning pack before changes.

First inspect actual workspace root, git branch/HEAD/status, package manager/lockfile and installed scripts. Do not assume /Users/sara/twins exists. Preserve all user changes. Compare audit findings to current code; classify reported/reproduced/fixed/not-applicable/blocked. Treat the audit as static evidence, not current runtime truth.

Architecture rules:
- Preserve the TypeScript/Fastify/Drizzle/PostgreSQL/BullMQ control plane.
- Do not rewrite in Python. Optional Python research is isolated and has no broker write credentials.
- PostgreSQL stores authoritative raw events, versions, evidence, approvals, intents, fills and risk history; Redis is transport.
- AI only explains evidence; deterministic risk controls permission. Never invent live data or probabilities.
- Retain existing live-trading failsafes. Do not enable trading, delete safety checks, place orders, purchase services or change remote infrastructure.
- Follow pinned-version licence/security review before adding dependencies; VectorBT has Commons Clause restrictions, OpenAlgo AGPL, Backtrader GPL. Do not blindly copy their code.

Execute only the first incomplete authorized gate, beginning R0A. Work in dependency order. Reproduce critical webhook/pool/decision/stale bugs with tests, implement minimal correct fixes and inspect config/pool ownership rather than literal string replacement. Include all-failure, concurrency and shutdown behavior. Do not treat a heuristic factor ratio as a calibrated probability.

Use discovered scripts, not invented commands. Run available install/lint/typecheck/build/unit/integration checks in an appropriate isolated environment. If Docker/DB/Redis/network/access is unavailable, mark exact blocked tests; do not replace a real integration test with mocks and call it passed. No secrets in logs or commits. Do not create duplicate schemas/packages where existing ones suffice.

Before database destruction, new paid dependency, remote deployment, production mutation or any broker write, STOP and request explicit owner approval with exact scope. Later live support needs separate reviewed safety architecture and release authorization; this prompt never grants it. Do not commit/push unless separately authorized by the owner’s workflow.

For every completed task update a status/evidence log with:
1. goal and findings;
2. files changed and schema/API compatibility;
3. commands, exit codes and real tests passed/failed/skipped;
4. safety/licence implications;
5. remaining blockers and next dependency;
6. rollback instructions;
7. UI preview/screenshot only if UI work was authorized, with mock labels.

Finish R0A and present evidence. Do not jump directly to AI agents, dashboard polish or broker writes while critical runtime issues remain. Report incomplete work plainly. Never claim the full platform is finished because a scaffold compiles.
---

## Suggested first owner instruction
“Read this pack and current repo. Complete R0A locally with regression tests. Keep LIVE_TRADING=false. No deploy, purchase, commit/push or broker writes. Give actual command results and blockers.”
