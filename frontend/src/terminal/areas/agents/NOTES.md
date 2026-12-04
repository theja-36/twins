# AI Agents area (terminal) — notes

Export: `AgentsArea({ user, path })`, `PATHS = ["/admin/ai"]` (AgentsArea.tsx). Replaces the classic `src/components/admin/AdminAiScreen.tsx` ("AI control centre") and carries the
uncertain-reservation reconciliation from `src/components/ops/OperationsCentreScreen.tsx` (it was not carried by the Command Centre).

Tabs: **Agents** (default for `/admin/ai`) · **Models & providers** · **Budget** · **Spend & monitoring**.

Financial risk policy impact: NO CHANGE. No new endpoint, no direct `fetch`, no changed request body, no inline `style`. No risk, execution, paper or live behaviour is touched.
No key value is ever rendered: the connection shows "Configured (the key is never shown)" / "Not configured" from `gateway.credentialVersion`.

## Classic capability → terminal

| Classic capability (AdminAiScreen unless stated) | Status | Where / note |
|---|---|---|
| Gateway + budget state badges in the header | EQUIVALENT | Page header meta (`gateway-state`, `budget-state`) |
| STOP/WARN alerts as never-folded banners; INFO alerts as text | EQUIVALENT | Above the tabs, every tab (`ai-alert-<code>`) |
| Overview key figures (month, remaining, today, week, requests) | EQUIVALENT | Budget tab `Metrics` (server figures only) |
| Budget meters + thresholds text + "How spend is counted" | EQUIVALENT (PARTIAL visual) | Budget tab: used-of-limit as text rows instead of bar meters (`@/ui/workstation` Meter is classic-only); thresholds text identical |
| OpenRouter connection facts (state, tested, usage, key limit, models listed) | EQUIVALENT | Models & providers → OpenRouter connection; plus "API key: configured / not configured" |
| Check key / Refresh models | EQUIVALENT | Same `useAiGateway` paths and empty bodies, same messages |
| Manage/View connection link to /integrations | EQUIVALENT | Same link and owner wording |
| Tasks this month (spend per task) | EQUIVALENT | Agents tab → LLM agents "This month" column (runs · committed) |
| Try an agent (telegram-extraction, signal-classification, admin-assistant) | EQUIVALENT | Agents tab → Try an agent; same body `{ agent, idempotencyKey, text }`, same result rendering (AI_DERIVED, parser agreement) |
| AI switch: pause (reason ≥ 3) / resume, owner only | EQUIVALENT | Budget tab; bodies `{version, paused:true, reason}` / `{version, paused:false}` |
| Budget settings form (11 fields, data-collection deny, ZDR), keyed by version, parent-owned mutation (classic steps 25/26) | EQUIVALENT | Budget tab; identical body incl. `version` |
| This month's override (set with reason, remove) | EQUIVALENT | Budget tab; `{version, usd, reason}` / `{version, clear:true}` |
| Per-agent budgets (may use AI, own cap; owner = `canEdit`) | EQUIVALENT | Budget tab → Agent budgets; `{agent, enabled, monthlyBudgetUsd}` |
| Budget history (spend by month, budget changes, note) | EQUIVALENT | Budget tab |
| Models: Approved / Preferred families / All, search, approve / disable, OpenRouter only | EQUIVALENT | Models & providers → Models (table instead of cards; same filters, same bodies) |
| Verified price form (record / clear, https reference required) | EQUIVALENT | Price drawer; same bodies |
| Recommended routing + "Switch the agents on" + Apply recommended (owner only) | EQUIVALENT | Same body `{tasks, enable}`, same result message |
| Route editors (model, fallback, escalation from APPROVED only; allowance; quality; on/off) | EQUIVALENT | Routes table → Edit/View drawer; identical body (allowance/quality omitted when empty) |
| Usage analytics (7/30/90 days, model and task filters, totals, daily bars, cost per model/agent/task) | EQUIVALENT | Spend & monitoring → Usage |
| Estimated costs: Check with OpenRouter | EQUIVALENT | Spend & monitoring; body `{}`, same message |
| Model health (7 days) | EQUIVALENT | Models & providers → Model health |
| Request history with errors-only filter | EQUIVALENT | Spend & monitoring → Recent AI requests |
| Non-owner admin reads everything, changes nothing | EQUIVALENT | Same `canEdit` gating; tested |
| (OperationsCentreScreen) AI & Apify usage + uncertain summary | EQUIVALENT | Spend & monitoring → AI & Apify usage (operations) |
| (OperationsCentreScreen) Uncertain reservations + evidenced reconciliation dialog | EQUIVALENT | Reconcile drawer: same decisions per category, evidence kinds, amount bound, reason ≥ 10, typed RECONCILE, fresh idempotency key per decision; body matches `ReconcileBody` exactly (asserted with `ReconcileBody.parse`), same refusal texts |
| (OperationsCentreScreen) Reconciliation ledger | EQUIVALENT | Spend & monitoring → Reconciliation ledger |

New (read-only, honest inventory; required by docs/final-audit/AI_AGENT_AUDIT.md):
- **Deterministic research agents** from `/research/agents` (kind "Deterministic", role, required / advisory only / optional, can block, weight, inputs). Run state, last run and
  source availability are NOT in this relay, and the page says so instead of guessing.
- **LLM agents** from `/admin/ai/agents` with their real route state (`/admin/ai/routes`), primary model, budget identity, month runs/spend, and last request from the 50 most recent
  requests. Telegram-sourced tasks (TELEGRAM_EXTRACTION, SIGNAL_CLASSIFICATION) are labelled "Blocked: Telegram AI gate" (the server refuses to enable them).
- **AI task routes without a TWINS agent** (e.g. EVENT_EXTRACTION): "AI workspace only"; INTEGRATION_DIAGNOSIS: "Integration Experts".
- **Integration Experts** from `/admin/experts` (availability, not-implemented reason, enabled, diagnoses, diagnosis route on/off). Read-only; enabling/disabling experts stays in
  the Integrations area (/admin/experts) — NOT CARRIED here by design.
- Metric "AI task routes on: X of Y" so 0 of 15 is visible at a glance.

NOT CARRIED: nothing from AdminAiScreen. Expert enable/disable and diagnose (AdminExpertsScreen) belong to the Integrations area.

## Hooks used (existing only)
- `@/api/aiHooks`: useAiOverview, useAiModels(true), useAiRoutes(true), useAiHealth, useAiRecommendations(owner), useAiAnalytics, useAiRequests, useAiAgentBudgets, useAiHistory,
  useAiAgents, useAiGateway, useAdminAi, useAiAgentRun, aiError, AI_CODE.
- `@/api/opsHooks`: useOpsBudgets, useOpsReservations, useOpsReconciliations, useReconcile, RECONCILE_REFUSAL.
- `@/api/expertHooks`: useAdminExperts. `@/api/researchHooks`: useAgentRegistry.

## Writes (all unchanged from classic)
| Control | Route | Body |
|---|---|---|
| Check key | POST /admin/ai/gateway/check-key | `{}` |
| Refresh models | POST /admin/ai/catalogue/refresh | `{}` |
| Approve / Disable model | POST /admin/ai/models/approval | `{provider:"openrouter", model, approval}` |
| Record / clear price | POST /admin/ai/models/price | `{provider, model, inputPerMTok, outputPerMTok, reference}` / `{provider, model, clear:true}` |
| Save route | POST /admin/ai/routes | `{task, enabled, primary, fallback, escalation, [monthlyBudgetUsd], [qualityMin]}` |
| Apply recommended | POST /admin/ai/routes/apply-recommended | `{tasks, enable}` |
| Save budget | POST /admin/ai/policy | `{version, …11 fields, dataCollectionDeny, zeroDataRetention}` |
| Pause / resume | POST /admin/ai/pause | `{version, paused:true, reason}` / `{version, paused:false}` |
| Override / remove | POST /admin/ai/override | `{version, usd, reason}` / `{version, clear:true}` |
| Agent budget | POST /admin/ai/agent-budgets | `{agent, enabled, monthlyBudgetUsd}` |
| Check with OpenRouter | POST /admin/ai/reconcile | `{}` |
| Try an agent | POST /admin/ai/agents/run | `{agent, idempotencyKey, text}` |
| Record reconciliation | POST /admin/operations/reservations/reconcile | `ReconcileBody` (confirm "RECONCILE") |

Confirmations: identical to classic (reasons required for pause and override; typed RECONCILE for the ledger write). No extra confirmation was added to AI spend controls.

## Tests
`Agents.test.tsx` (jsdom, stubbed `fetch`, QueryClientProvider), 12 cases: path → Agents tab and the honest inventory; overview error (retry) and 403 (permission); empty registries and
empty reservations/ledger; never-folded STOP banner; and a request-body assertion for every write above, including a refused write showing the server's reason and the non-owner view.
Verification: `npx tsc --noEmit -p .` (no errors in this folder), `npx eslint src/terminal/areas/agents` clean, `npx vitest run src/terminal/areas/agents` 12/12 passed.

Integrator: register `/admin/ai` → `AgentsArea` in `src/terminal/screens.tsx`. The e2e `e2e/aiGovernance.spec.ts` targets the classic screen (heading "AI control centre", card layout,
`<details>` Try-an-agent); it is unaffected while the classic interface is the default, but would need selectors updated to run against the terminal area.
