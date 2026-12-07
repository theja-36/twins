# TWINS internal AI budget management (D50): completion report (20 November 2026)

**Owner directive:** "TWINS — INTERNAL AI BUDGET MANAGEMENT". OpenRouter supplies the models; TWINS decides how much is spent, which models are used, which agents may use them and when AI requests must stop.

**Status:**
- Complete and verified locally, against an offline OpenRouter fake: no real OpenRouter call, no spend.
- Migration 0078 was rehearsed twice on a restored copy of the persistent database.
- **Deployed to `localhost:3300` at 23:29 UTC on 20 November** (owner: "Deploy, keep $10"). The deployment matched the rehearsal exactly (section 12).
- **Not committed, not pushed.**

## 1. What was there and what was built

The D49 gateway (migration 0077, deployed 20:39 UTC) already had:
- a database-enforced policy row;
- atomic reservations under one global lock, and settlement to OpenRouter's reported cost;
- weekly and daily budgets, per-task allowances, request ceilings and an in-flight limit;
- owner-only guards, model approval, routing with fallback and escalation, and analytics.

D50 extends these in place; no second budget system was created.

| Directive item | Before (D49) | Now (D50) |
|---|---|---|
| 1. OpenRouter configuration | The policy carried a $9 provider key limit. The page flagged a key without a $9 **monthly** limit, and the sign-in pre-filled a $9 limit. | Removed. The key's limit and reset are shown as optional provider facts and are never an error. The sign-in requests no limit. Connection test, key check, usage reporting and the sealed credential are unchanged. |
| 2. Budget engine | $10 total = $9 hard stop + $1 fee/tax reserve | Monthly budget **$10**, warning **70 %**, critical **90 %**, hard limit **100 %**, plus an optional override for the current month. Calendar month (UTC), USD. All configurable by the platform owner. The fee reserve is removed. |
| 3. Spend tracking | Model, provider, task, tokens, actual / estimated cost, run id, time | Adds cached tokens, OpenRouter's request (generation) id and the requesting agent. One billing row per run, leg, model and attempt; a unique index refuses duplicates. Estimates are reconciled once to OpenRouter's actual cost (GET /generation), which replaces the estimate. |
| 4. Enforcement | Monthly → weekly → daily → task allowance → request ceiling → in flight | **Pause → agent known and enabled → monthly hard limit → weekly → daily → task allowance → agent cap → request ceiling → in flight**, under the global lock. Only a fresh reservation lets a request go out; a refusal never tries another paid model. |
| 5. Balanced routing | Families, approval, fallback, escalation, token limits, per-task models | Adds: from the critical level on, quality escalation to the more capable model is skipped ("only when the budget permits"), and the run records why. |
| 6. Admin AI Control Centre | "AI gateway": Overview, Models, Routing, Spending, Monitoring | Renamed **AI control centre**, with a new **Budget** tab (contents below). Spending adds cost per agent and per task, cached tokens, and "Check with OpenRouter". |
| 7. Safeguards | Backend enforcement, audit | Adds: a door-only trigger on reservation inserts; the Stage 10.6 reservation door retired (always DENIED); the cost ledger and the history accept rows only from their door or trigger; pause and exhaustion touch no trading table. |

The Budget tab holds:
- the AI switch (pause / resume, with a reason);
- the budget form: monthly, daily and weekly budgets, thresholds, hard limit, request ceilings, tokens, concurrency;
- this month's override;
- per-agent switches and caps;
- the budget history, with its accounting rule.

## 2. Defaults, and one change of behaviour on deploy

**The default hard stop moves from $9 to $10.** Your directive sets a $10 monthly budget with a 100 % hard limit. D49 stopped at $9 and kept $1 for purchase fees and tax. To keep $9, set "Hard limit (% of budget)" to 90.

| Setting | Value after 0078 |
|---|---|
| Monthly budget | $10.00 |
| Warning / critical / hard limit | 70 % ($7.00) / 90 % ($9.00) / 100 % ($10.00) |
| Weekly / daily budget | $2.25 / $0.30 (unchanged) |
| Per request / complex request | $0.02 / $0.05 (unchanged) |
| Reset | calendar month, 00:00 UTC on the 1st |
| Currency | USD |
| Paused | no |
| Override | none |
| Agents | 13, all enabled, no separate cap (task allowances still apply) |

## 3. How a request is decided

All of this runs inside PostgreSQL, in one transaction, under one global lock:
1. **Agent and task.** The run names its task and agent. An unknown agent is refused (AGENT_UNKNOWN), and so is a switched-off one (AGENT_DISABLED).
2. **Pause** (PAUSED).
3. **Month.** Committed spend plus this request's worst case must stay within budget × hard % plus this month's override (MONTHLY).
4. **Week, then day** (WEEKLY, DAILY).
5. **Task allowance, then the agent's own cap** (TASK, AGENT).
6. **Request ceiling** (REQUEST), then requests in flight (CONCURRENCY).
7. **Reserve** the worst case of the primary and the approved fallback. A primary that times out may still be billed, so the fallback must fit too.
8. **Call OpenRouter, then settle** at its reported cost.
   - If no cost was reported, an estimate (tokens × verified price) is used and later reconciled to the actual.
   - A failure that may have been billed stays counted as uncertain; one that was not billed is released.

A refusal at any step sends nothing and records the reason. The administrator sees:
- **Stop banners:** paused, budget used up.
- **Warnings:** warning level, critical level, daily or weekly budget reached.
- **Info:** an override in force.

Each threshold crossing is audited once per month.

## 4. Accounting policy at period boundaries

This is the existing behaviour, verified and now documented:
- in the service code (`apps/api/src/ai/aiService.ts`, above `hardLimitUsd`);
- in ADR-024;
- in the text under budget history on the Budget tab.

**A request counts in the period in which its budget was reserved, i.e. when it started** (UTC day, Monday-start UTC week, UTC calendar month).
- Settling, failing, being released or being reconciled later changes the request's **amount** in that period, never its **period**.
- While in flight it counts at its reserved worst case. Once settled: OpenRouter's actual cost (else the estimate) plus anything uncertain. Once released: zero.
- One reservation belongs to exactly one month, so nothing is counted in two months.
- The in-flight limit is a rolling 15 minutes and ignores the reset.
- A week that began last month still counts that week's days (the weekly budget is the week's).
- An override belongs to one calendar month.

| Scenario (your list) | Result, proven on PostgreSQL ("D50: month boundaries") |
|---|---|
| 1. Reserved on the last day, settled in the next month | Reserved 23:59 UTC last month: $0.004 counted in the **old** month while in flight. Settled this month at $0.0011: the old month shows $0.0011; the new month and its enforced total are unchanged. `created_at` = old month, `settled_at` = new month. |
| 2. Started before the rollover, completed after | Same mechanism: the month is fixed by the reservation, whatever the completion time. |
| 3. Outstanding reservations during the reset | A $0.25 reservation still open from last month is ignored by this month's limit. A request still fits a new-month limit of "own spend + $0.01" (MONTHLY never fires). If the current week began last month, the WEEKLY budget binds instead, by design. Released later, the old month gets the $0.25 back; the new month is untouched. |
| 4. Failed requests spanning the boundary | One that may have been billed (timeout) keeps its $0.003 worst case in the old month, as uncertain. One that was not billed is released from the old month. The new month never sees either. |
| 5. History stays with its period | An estimate from last month reconciled this month replaces the estimate in **last** month ($0.0002 → $0.0009). The cost ledger records when it was reconciled; the amount stays in its period. |
| 6. No double counting | The sum of the per-month totals equals the sum over every reservation, exactly. History run counts equal the reservation count. Last month's override never raises this month's limit, and this month's override only raises this month's. |

## 5. Files

**Database**
- `packages/database/drizzle/0078_ai_internal_budget.sql` (new; SHA-256 `3c86c32e…f1ac905c3`) and `meta/_journal.json` (entry 78).
- `packages/database/src/schema/aiUsage.ts`.
- `packages/database/src/stores/aiGovernanceStore.ts`:
  - new: policy type, pause, override, history, monthly history, agent budgets, agent spend, reconcile candidates and actual;
  - removed: the dead Stage 10.6 `reserveAiBudget`.
- `packages/database/src/stores/aiUsageStore.ts`.
- `infrastructure/staging/app-role.sql`: grants for the four new doors; the cost ledger is kept away from the runtime role.

**API**
- `apps/api/src/ai/aiService.ts`:
  - policy, pause, override, agent budgets, history and reconcile;
  - alerts at the policy's levels;
  - only a fresh reservation proceeds;
  - the real attempt number is recorded on success;
  - agent, cached tokens and generation id on every billing row;
  - escalation gated at the critical level;
  - the accounting-policy comment.
- `apps/api/src/ai/openrouter.ts`: cached tokens; `generation()` for GET /generation.
- `apps/api/src/ai/routing.ts`: `AGENT_NAMES`.
- `apps/api/src/aiApi.ts`: 6 routes (`pause`, `override`, `agent-budgets` GET/POST, `history`, `reconcile`).
- `apps/api/src/integrations/adapters/aiProviders.ts`, `apps/api/src/integrations/contract.ts`, `apps/api/src/index.ts`: no key-limit pre-fill.
- `packages/api-contracts/src/catalogue.ts`: 6 entries.

**Frontend**
- `frontend/src/components/admin/AdminAiScreen.tsx`.
- `frontend/src/api/aiHooks.ts` (also removed an unused hook) and `aiTypes.ts`.
- `frontend/src/bff/schemas.ai.ts` and `allowlist.ts`.
- `frontend/src/nav/registry.ts`, `components/integrations/hubModel.ts`, `components/integrations/AiWorkspace.tsx`, `styles/desk.css` (comment only).
- `frontend/e2e/stubBackend.mjs`.

**Tests, new**
- `tests/unit/ai/d50InternalBudget.test.ts` (12).
- `tests/integration/database/migrationUpgrade0078.test.ts` (1, populated database).
- 21 D50 tests in `tests/integration/auth/aiGovernance.test.ts`, including the 5 month-boundary tests.
- 2 new cases in `frontend/src/components/admin/AdminAiScreen.test.tsx` (9 in total).
- The D50 budget journey in `frontend/e2e/aiGovernance.spec.ts`.

**Tests, updated for D50** (none weakened; lists, pins and fakes extended):
- catalogue parity; request rules; hostile-corpus harness (fakes for the new routes);
- D49 unit tests (sign-in without a limit, cached tokens, journal position);
- migration pins 78 → 79 (target config, intake outbox, upgrades 0057, 58, 59, 63, 64);
- the 0063 upgrade (excludes the new `agent` column like the other later columns);
- the 0077 upgrade (now stops at 0077; 0078 has its own test);
- r2 tenancy sweep (the retired door reviewed); integration experts (TASK code);
- allowlist; registry.

**Docs**
- This report.
- `DATABASE_CHANGE_LOG.md` (0078) and `ARCHITECTURE_DECISIONS.md` (ADR-024, with the accounting policy).
- `COMPLETION_MATRIX.md` (section 0g).
- `OPENROUTER_AI_GATEWAY_2026-11-20.md` (superseded-budget note).
- `docs/frontend/permissions-and-navigation.md`.

## 6. Migration 0078 and its upgrade paths

| Path | Evidence | Result |
|---|---|---|
| Fresh install, 0000 → 0078 | `db:migrate` on a fresh PostgreSQL 16 | 79 migrations; recorded hash = file SHA-256 |
| Populated D49 instance, 0077 → 0078 | `migrationUpgrade0078.test.ts` | Every existing row and column identical; spend unchanged; policy keeps version 2 and the owner's values; history starts at that version; 13 agents; doors owned by the door roles; only `ddl.*` audit rows; under the runtime role, refusals and reservations behave as specified |
| **The live data, 78 → 79** (rehearsal ×2 on a restored copy; live only read) | `pg_dump` → throwaway `postgres:16-alpine` with the live role names → `pg_restore --exit-on-error` (exit 0) → the repository's migrator as `twins_owner` (1.3–2.3 s) → the launcher's role scripts (exit 0); container and dump removed | Section 6.1 |
| Earlier heads → head | upgrade tests 0057, 0058, 0059, 0063, 0064, 0075, 0076 (and 0077 up to 0077) | all pass in the full integration run |
| Re-run on a migrated database | `db:migrate` again | no-op (still 79, same last entry) |
| The rehearsed file is the current file | file last changed 21:54, rehearsal 22:15; SHA-256 = the hash the migrator records | identical |

### 6.1 Live data copy, before → after

| Object | Before | After | Accounted for by |
|---|---|---|---|
| Migrations | 78 | 79 | 0078 |
| Tables | 187 | 190 | `ai_budget_policy_history`, `ai_agent_budgets`, `ai_cost_reconciliations` |
| Columns | 2 389 | 2 419 | +30: policy +12 −3, history 4, agent budgets 5, cost ledger 8, reservations 1, usage 3 |
| Indexes | 518 | 525 | 3 primary keys, generation id, reservations by agent, the usage unique index, usage by agent |
| Policies | 113 | 114 | the budget door's SELECT on `ai_usage_records` |
| Functions | 181 | 188 | history guard, policy snapshot, door-only guard, agent spend, monthly history, reconcile candidates, reconcile actual |
| Triggers | 348 | 358 | 10 guard / append-only / door-only / snapshot triggers |
| Table grants / function grants | 2 141 / 400 | 2 176 / 417 | **52 added, 0 removed** |

**Rows:** every table is identical (count and content hash) except:
- `ai_budget_policy`: the same row and **version 1**, every value kept. The D49 provider columns are dropped and the new columns carry their defaults.
- New `ai_agent_budgets` (13) and `ai_budget_policy_history` (1).
- `audit_events` +5, all `ddl.create_trigger` (the database's own DDL watch), and `audit_chain_heads`.

**Live data carried over:**
- 15 routes, 11 assigned, 0 on;
- 3 approved models of 458;
- $0 committed.

**On the copy, under the runtime role:**
- the platform owner's run (agent `workspace`) was **RESERVED**;
- the retired Stage 10.6 door returned **DENIED**;
- the gateway door saw exactly **1** connection (the owner's);
- the other administrator's pause attempt was refused: "only the platform owner changes the AI budget policy".

**Rollback:** 0078 is forward-only, as every migration here. The rollback is the backup the launcher takes immediately before `up`.

## 7. Test evidence (final runs, 20 November 2026)

| Suite | Passed | Failed | Skipped | Notes |
|---|---|---|---|---|
| Integration, full (real PostgreSQL 16, fresh database, 79 migrations; 974.7 s) | **1 814** | **0** | 57 (8 files) | The 57 skips are the same environment-gated suites as before D50 (container runner, crash recovery, BullMQ locks). |
| Root unit, full (348 files; 179 s, 4 workers) | **5 181** | **0** | 0 | See note 1. |
| Frontend unit, full (83 files) | **718** | **0** | 0 | |
| Playwright, full (spare ports 3170 / 4070, stub backend; 42.2 min) | **1 141** | **0** | 0 | Ran on the build before the last change, the one-line history note on the Budget tab. |
| Playwright, AI control centre + experts + integrations, on the final production build | **17** | **0** | 0 | |
| Root lint | 0 errors | — | — | 1 596 repo-wide warnings (pre-existing style), including 8 in the touched AI source files, all on D49-era lines. |
| Frontend lint | clean | — | — | |
| Typecheck: root `tsc -b`, frontend `tsc --noEmit` | clean | — | — | |
| Production build: `next build` + standalone | exit 0 | — | — | API compiled by `tsc -b`. |

**Note 1.** A first full root-unit run at default parallelism, while macOS processes held the load at about 24 on 10 cores, reported 2 failures. Both were the 5-second timeout, not assertion failures:
- "password hashing > malformed or hostile stored hashes" (2.4 s on its own);
- "every session route against the corpus" (0.4 s on its own).

Re-run with 4 workers, the complete suite passed 5 181 / 5 181. No test was changed or weakened.

**D50-specific integration tests (21 of the 42 in `aiGovernance.test.ts`), covering the directive's section 8:**
- **Rules:** defaults; key limit not required; 70 / 90 % alerts and the escalation gate; exhaustion; override; pause / resume; per-agent cap.
- **Accounting:** retry accounting, failed requests and timeout; actual vs estimated.
- **Concurrency:** concurrent requests through the router (8 for 3 → exactly 3).
- **Periods:** monthly reset; the 5 month-boundary scenarios.
- **Isolation and races:** per-agent isolation; racing settlements (one wins) and racing reconciliations (one wins; the ledger is append-only even for the database owner).
- **Permissions:** the owner-only matrix (every write as the other administrator 403, as a trader refused, anonymous 401; administrators read).
- **History and bypass:** history immutability; direct API bypass attempts; the runtime-role door test.

## 8. Security and diff review

**Enforcement and authority**
- **Enforcement is in the database.** Every limit is read from the policy row inside `twins_ai_reserve_policy`; the browser's strict schemas only refuse malformed bodies earlier.
- **Owner-only changes** (policy, pause, override, agent budgets, routing, approvals) are enforced twice, in the route and in the guard. They are proven through the real API for the other administrator, a trader and an anonymous caller. Every change is audited with old and new values and kept as an immutable version.
- **Reconciliation** may be triggered by any administrator. It records OpenRouter's own figures and changes no policy. It is rate-limited and capped at 50 per call; no amount is accepted from the browser.

**No bypass, no double billing**
- **No untracked request.** Every run names a known, enabled agent.
- **Only a fresh reservation calls OpenRouter.** A pre-inserted reservation is refused by the door-only trigger and would no longer be honoured (ALREADY now blocks). The env-limit door of Stage 10.6 is retired.
- **No double billing.** One reservation per run, one billing row per attempt (unique index), and an actual replaces an estimate once (ledger primary key plus guard). Racing settlements and reconciliations are proven to settle once.

**Credentials and data**
- **Keys.** The generation lookup sends the key only in the Authorization header, and validates the id before use. No credential or key-shaped string appears in:
  - the API, worker or frontend logs of `localhost:3300`;
  - the integration, unit or Playwright logs;
  - the test database's audit, integration events, runs, usage, cost ledger or policy history;
  - the credential envelopes (no plaintext).
- **No new SECURITY DEFINER function without `search_path`.** Each new door checks for an active administrator and is owned by a NOLOGIN, NOBYPASSRLS door role.

**Code review**
- **Duplicate functionality reviewed.**
  - The per-task allowance (a task across all agents) and the per-agent cap (one module across tasks) are distinct.
  - The R3 `budget_reconciliations` (an administrator's evidenced decisions on uncertain or unsettled costs, added to the total) and the new `ai_cost_reconciliations` (provider-reported actual **replacing** an estimate) are distinct. Reusing R3 would have double-counted.
- **Unused code removed:** the Stage 10.6 store function that only reached the retired door, an unused frontend hook, and a history key for a dropped column.
- **Deterministic controls.** AI code has no path to signals, decisions, risk, sizing, approvals, paper trading or orders. Exhaustion and pause leave the deterministic Telegram reading working.
- **OpenRouter key limit and monthly reset are no longer required.** The only remaining uses are display, the connection test's informational evidence and the audit record. The gateway's readiness never depends on them.

## 9. `localhost:3300` is unchanged

- **Database:** 78 migrations, no 0078 object.
- **Budget policy:** the D49 version 1 ($10 total, $9 inference).
- **AI data:** 3 approved models, 0 routes on, 0 runs, 0 reservations, 0 usage rows.
- **Audit log:** last entry 21:28:33 UTC (`AI_KEY_CHECKED`, from the owner-session key check before D50 began).
- **Processes:** frontend process since 20:39 (the 0077 deploy); API process since the approved 21:04 restart; database and Redis containers up 2 days.

The only access during D50 was two read-only `pg_dump`s for the rehearsal. The live frontend runs from its own copy under `~/.twins-local`, so the repository builds did not affect it.

## 10. Remaining defects and limitations

1. **Real OpenRouter GET /generation is not exercised.** No real generation exists in TWINS, and producing one costs money. The parser follows OpenRouter's documented shape (`data.total_cost`, `native_tokens_cached`) and is proven against the offline fake. OpenRouter does not document how soon a generation becomes readable; TWINS treats "not yet" as pending and retries on the next check.
2. **Reconciliation is on demand** ("Check with OpenRouter" or the API), not automatic, because the scheduler stays off by your rule. Until it runs, estimated costs count at the estimate.
3. **The AI workspace is one agent** (`workspace`) for every user who uses it, so a cap on it is platform-wide.
4. **Default-parallel unit-test timeouts on a loaded machine** (note 1). Environmental; no code defect found.

## 11. Deployment readiness

**Ready to deploy on your approval.** Nothing is deployed, committed or pushed.

Steps, with the launcher as for 0077:
1. `pending-migrations` must show exactly `0078_ai_internal_budget`.
2. `backup` (the rollback point).
3. `build-frontend`.
4. `up`: migrations, then the role scripts.
5. `verify-db`.
6. Smoke checks: the AI control centre opens, the Budget tab shows $10 / 70 / 90 / 100, and pause → resume works.

Decisions that are yours:
- **(a)** Keep the $10 hard stop (directive) or set 90 % ($9).
- **(b)** Deploy 0078.
- **(c)** Commit and push.
- **(d)** Later: switch agents on (real spend within the budget) and remove ba0c06a5's old OpenRouter connection.

## 12. Deployment (20 November 2026, owner: "Deploy, keep $10")

| Step | Result |
|---|---|
| `pending-migrations` | 78 of 79 applied; none changed; pending exactly `0078_ai_internal_budget` |
| Live data vs the rehearsed copy (read-only fingerprint) | Every AI table and the policy are identical to the copy rehearsed at 22:15. Since then, only the owner's sign-in (ba0c06a5 signed out 23:24:53, platform owner signed in 23:25:25: 2 audit rows, 1 session), worker job runs and heartbeats. |
| Rollback backup | `twins-local-20261120T232802Z.dump`, 1 442 328 bytes, SHA-256 checked |
| `build-frontend`, then `up` | Both exit 0; `up` 23:29:08 → 23:29:22 UTC; 79 of 79 migrations; API, worker and frontend restarted; scheduler not started |
| `verify-db` | ALL CHECKS PASSED |
| Live fingerprint, before → after | Exactly as rehearsed: tables 187 → 190, columns 2 389 → 2 419, indexes 518 → 525, policies 113 → 114, functions 181 → 188, triggers 348 → 358; grants 52 added, 0 removed. Rows changed only in `ai_budget_policy` (same row, version 1), the new tables (13 / 1 / 0), `audit_events` (+5, all `ddl.create_trigger`) and `audit_chain_heads`. As every `up` does: `ops_process_heartbeats`, `twins_txn_identity`, and `user_sessions` (the signed-in owner's last-seen time). Migration 79's recorded hash = the file's SHA-256 `3c86c32e…f1ac905c3`. |
| Live state | Policy v1: $10, warning 70 %, critical 90 %, hard limit 100 %, calendar month, USD, not paused, no override. History starts at v1. 13 agents enabled, none capped. 3 approved models, 11 routes assigned (all off). No run, reservation or spend. |
| Behaviour under the runtime role (rolled back, nothing kept) | The platform owner's run (agent `workspace`) RESERVED. The retired door DENIED. The gateway door sees the owner's connection (ENABLED / AUTHENTICATED). ba0c06a5 refused on pause ("only the platform owner changes the AI budget policy") and on agent budgets ("only the platform owner changes agent budgets"). |
| HTTP smoke | API health ok. Every new route answers 401 without a session (API and BFF). `/admin/ai` redirects to sign-in. |
| Logs since the restart | API 0 warnings / errors. Frontend 0. Worker 1 warning: the standing start-up note that 9 optional data providers are not configured, also logged before. No key-shaped string anywhere. |

**After deployment:**
- AI stays **off**: every route is switched off. TWINS now enforces the $10 budget itself; the OpenRouter key's own limit is optional.
- Next steps are yours: switch agents on (real spend within the budget), and remove ba0c06a5's old OpenRouter connection.
- To return to the pre-0078 state, restore `twins-local-20261120T232802Z.dump`.
