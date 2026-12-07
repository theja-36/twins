# OpenRouter central AI infrastructure (D49, 20 November 2026)

Owner directive "TWINS — OPENROUTER CENTRAL AI INFRASTRUCTURE". Built in the repository and proven with unit, real-PostgreSQL integration and browser tests. **Not committed or pushed. Deployed to `localhost:3300` at 20:39 UTC 20 Nov with the owner's approval** (record: `MIGRATION_0077_REHEARSAL_2026-11-20.md` section 4). Migration 0077 was rehearsed on a restored copy of the instance's data only; `localhost:3300` was not touched (no `up`, no `build-frontend`, no restart, no backup taken from it). **No call was made to openrouter.ai's API and no credit was spent**: every test uses offline fakes (the public documentation pages were read once to confirm field names).

Final objective, as built: ONE OPENROUTER CONNECTION · ONE CENTRAL AI ROUTER · MULTIPLE APPROVED MODELS · LOW-COST DEFAULT EXECUTION · QUALITY-BASED ESCALATION · STRICT SPENDING CONTROL · FULL ADMIN GOVERNANCE · ZERO AI BYPASS OF TRADING SAFETY.

## 1. Audit (phase A): what existed, what was reused

| Existing piece (Stage 10.6/10.7/R3/D31) | Decision |
|---|---|
| `ai_models` catalogue (listed ≠ approved ≠ seen working; provider vs administrator prices) | **Reused** as the dynamic model registry; capabilities now also record JSON mode, structured outputs, tools, reasoning, free variant, creation time, per-request fee, expiry. |
| `ai_task_routes` (primary + fallback, token/time bounds) | **Extended**: six new task categories (one per directive agent that had none), a quality-escalation model kept apart from the technical fallback, per-agent monthly allowance, request-ceiling class, input bound, minimum quality. |
| `ai_task_runs` (idempotent, provenance, AI_DERIVED output) | **Extended**: requesting agent, route role, parent run of an escalation, quality evaluation, upstream provider. |
| `ai_usage_records` (append-only ledger) | **Extended** (nullable columns): failure class, route leg, actual model, upstream provider. |
| `ai_budget_reservations` + `twins_ai_settle` + `twins_ai_committed` + R3 reconciliation | **Reused** for settlement and reconciliation; extended with the task so per-agent allowances are enforced atomically. The per-user env limits (`TWINS_AI_*_USD`) are replaced by a database policy. |
| Direct OpenAI and Anthropic adapters | **Retired** (directive: no direct integrations). No longer offered by the hub, the readiness table or the verification CLI; their catalogue rows can never be approved or routed; an existing connection shows as "a provider this server no longer offers". |
| OpenRouter adapter + D31 OAuth PKCE sign-in (headless) | **Reused as THE credential path**: the platform owner's OpenRouter integration in the Integration Control Plane (envelope-encrypted, versioned, audited, rotatable, revocable). The sign-in now pre-fills the key's credit limit (`limit=9.00`). No second credential store was built. |
| Integration Expert framework (INTEGRATION_DIAGNOSIS via `runInternal`) | **Reused**: it now reasons through THE gateway like every agent. |
| AI workspace in the hub, admin "AI governance" screen | The admin screen became the **AI gateway** page; the workspace stays and links to it. |
| Deterministic research agents, Telegram parser, risk, sizing, approval, paper engine | **Unchanged.** AI only explains or proposes beside them. |

## 2. Architecture

```
AI task ─▶ task spec (closed output shape, versioned prompt) ─▶ route (primary / fallback / escalation, allowance, ceiling class)
        ─▶ evidence (server-built, REDACTED, FENCED) ─▶ gateway READY? (THE OpenRouter connection, owner's, tested, on)
        ─▶ eligibility per model (approved · listed · fresh price · not free · fits context/output · under the request ceiling)
        ─▶ ATOMIC reservation in PostgreSQL (monthly hard stop · weekly · daily · agent · request · in flight) ─▶ OpenRouter
        ─▶ classify failure (retry rate limit once · fallback on outage/timeout/malformed/missing model · STOP on key/credits/input/content)
        ─▶ settle to OpenRouter's reported cost (ACTUAL) · closed-shape validation · quality score · evidence association
        ─▶ optional ESCALATION (own linked, budgeted run) ─▶ AI_DERIVED, advisory result with provenance
```

- **Gateway** `apps/api/src/ai/gateway.ts`: the database door `twins_ai_gateway()` (new least-privilege role `twins_ai_gateway_door`) returns the platform owner's non-disconnected OpenRouter instance and its sealed credential to any active administrator; the key is opened in the API process for one request only. More than one such connection = AMBIGUOUS = nothing is called. The hub's new `connectGuard` refuses OpenRouter to anyone but the platform owner and refuses a second connection (create and reconnect).
- **Client** `apps/api/src/ai/openrouter.ts`: public `GET /models` (no key sent), `GET /key` (limit, reset, remaining, month usage), non-streaming completions with `response_format: json_object` where supported, `provider.data_collection: "deny"` (policy default), optional `zdr`, `require_parameters`; never OpenRouter's model fallback, never a user id. 200-with-error and refusals are detected. Failure classes: RATE_LIMIT, PROVIDER_OUTAGE, TIMEOUT, NETWORK, MALFORMED_RESPONSE, INVALID_INPUT, AUTH, CREDITS, MODEL_UNAVAILABLE, CONTENT_FILTER (+ SCHEMA_INVALID, LOW_QUALITY, BUDGET recorded by the router).
- **Policy and evaluation** `apps/api/src/ai/routing.ts`: families (DeepSeek Flash, Qwen Flash, Gemini Flash Lite "only if approved", DeepSeek Pro) matched on the discovered id/name, the directive's section-4 assignments, eligibility, and an evaluation that is not price-only (compatibility, observed JSON reliability, availability, latency, relative price).
- **Quality** `apps/api/src/ai/quality.ts`; **redaction and fencing** `apps/api/src/ai/redact.ts` (credentials, tokens, access codes, account/bank/PAN/Aadhaar/card numbers with a Luhn check so strike lists survive, e-mail, phone, URL queries; untrusted text is fenced so it cannot close its fence).
- **Router** `apps/api/src/ai/aiService.ts`; **agents** `apps/api/src/ai/agents.ts` (Telegram extraction, signal classification, news classification, news summary + entities, sentiment, research synthesis, independent challenger, options explanation, learning explanation, admin assistant).
- **Routes** `apps/api/src/aiApi.ts` (+13 administrator routes; changes need the platform owner): overview, policy (read/set), catalogue refresh, key check, model health, recommendations (read/apply), analytics (since/until/model/task, ≤ 93 days), request history, own runs, agents (list/run).
- **UI** `/admin/ai` "AI gateway" (`frontend/src/components/admin/AdminAiScreen.tsx`): Overview (spend at a glance, three budget meters, OpenRouter connection with key-limit status, agent spend, "Try an agent"), Models (cards, approve/disable, verified price), Routing (agent cards: model / if it fails / if quality is low, allowance, minimum quality; recommended models and one-click apply), Spending (usage filters, actual vs estimated, a minimal daily chart whose bars come from the server, budget settings), Monitoring (model health, request history, errors only). Reached limits are full-text alerts, never folded.

## 3. Budget (directive sections 2 and 8)

> **Superseded by D50 (20 November 2026, migration 0078, `AI_INTERNAL_BUDGET_2026-11-20.md`):** TWINS owns the budget. The hard stop is the monthly budget x hard limit % ($10 x 100 % by default) plus an optional override for the current month; warning 70 %, critical 90 %; the $1 fee/tax reserve and the OpenRouter key limit below are no longer part of the policy, and the sign-in no longer requests a limit.

Seeded policy (singleton `ai_budget_policy`, changed only by the platform owner, versioned, audited with old and new values): monthly total **$10** = inference ceiling **$9** + fee/tax reserve **$1**; weekly **$2.25**; daily **$0.30**; per request **$0.02**, complex **$0.05**; 6 000 input / 1 200 output tokens; 3 requests at once; OpenRouter key limit **$9**; deny data collection. The nine directive agents' monthly allowances add up to $9 (Telegram extraction 1.50, signal 0.75, news 0.75, sentiment 0.50, research synthesis 2.00, challenger 1.00, options 0.75, learning 0.75, admin assistant 1.00).

`twins_ai_reserve_policy(run, cap, maxSingle)` reads every limit from the policy row and the run's own route **inside the database**, under the existing global advisory lock, in the directive's order: monthly (hard stop) → weekly → daily → agent → request → requests in flight; then reserves the worst case of every candidate. Settlement records OpenRouter's reported cost as ACTUAL, keeps estimates separate, and keeps a possibly-billed failure counted (UNCERTAIN, reconcilable through the R3 Operations Centre). Alerts at 50/75/90/100 % are shown and audited once a month. TWINS never raises the budget or buys credits; the OpenRouter key's own limit is a second, independent stop (its status is read from `GET /key`).

## 4. Security and privacy review (phase I)

| Requirement | How it holds | Proven by |
|---|---|---|
| Key stored encrypted, never shown/logged | Integration Control Plane envelope (AAD-bound); opened only inside `withKey`; never in a response, audit row, event, usage row or log | integration test dumps nine tables; browser test checks page, URLs and storage |
| Admin-only provider management | hub `connectGuard` (owner only, one connection); routes require ADMIN; database guard requires the platform owner for approval, prices, routing and the budget | integration (route + database guard + runtime role), browser |
| Trader refusal | every `/admin/ai/*` 403/404; `/ai/*` 404 (D25) | integration, browser, hostile-input corpus |
| Strict validation, rate limit, timeouts | closed bodies (BFF strict schemas + API body checks), per-user window, per-route AbortController, catalogue 20 s, key 10 s; in-flight limit in the database | unit, integration, BFF tests, hostile corpus |
| Redaction, prompt injection | `redactForAi` + fences + system rule + closed shapes + evidence association | unit, integration (secrets in a Telegram text never reach the request body) |
| Model allowlist, privacy | only APPROVED OpenRouter models; free variants excluded; `data_collection: deny`; optional zero data retention | unit, integration |
| No AI bypass of trading safety | AI modules cannot import execution/decision/risk/planning/paper/kite (static guard); an extraction creates no signal, decision, risk event, order or position (row counts unchanged) | unit static guard, integration |
| Retention | no prompt or response text stored (inputs as sha256 + length; outputs ≤ 16 KB, AI_DERIVED); usage rows are an append-only financial record | migration static test |

Residual risks (stated, not hidden): (1) a second super-admin creating their own OpenRouter connection makes the gateway AMBIGUOUS (fails closed); (2) token counts are bounded conservatively (chars/3), so reservations over-reserve; (3) `X-OpenRouter-Metadata` is not requested, so the upstream provider is recorded only when OpenRouter returns a top-level `provider`; (4) OpenRouter's per-key monthly reset can only be set at openrouter.ai (the API key cannot set its own limit).

## 5. Tests

Final runs (20 November 2026, this working tree): root unit **5 169 / 5 169**; frontend unit **716 / 716**; integration on a fresh PostgreSQL 16 (78 migrations) **1 792 passed / 0 failed / 57 skipped** (the skipped ones are the crash suites, which need the dedicated crash Redis, and module suites gated by their own settings); browser (stub backend, spare ports, installed Chrome) **1 140 passed / 1 failed** on the full run — the one failure was the hub spec still expecting the retired OpenAI and Anthropic cards; after updating it the spec passes 6 / 6. Lint and `tsc -b` clean. New and rewritten suites:
- unit: `tests/unit/ai/d49Router.test.ts` (13), `tests/unit/integrations/aiProviders.test.ts` (OpenRouter client, rewritten), `tests/unit/database/openrouterGatewayMigration.test.ts` (7); updated pins and contract tests.
- integration (real PostgreSQL, real roles): `tests/integration/auth/aiGovernance.test.ts` (rewritten, 21), `tests/integration/database/migrationUpgrade0077.test.ts` (populated 0076 → 0077), `integrationExperts.test.ts` and `r2TenancySweep.test.ts` adapted.
- frontend: `src/components/admin/AdminAiScreen.test.tsx` (7); BFF and hub tests updated.
- browser (stub backend mirroring the rules): `e2e/aiGovernance.spec.ts` (rewritten, 6), `e2e/experts.spec.ts` adapted.

## 6. Migration 0077 and deployment

Rehearsal: `docs/twins/MIGRATION_0077_REHEARSAL_2026-11-20.md`. Deployment needs the owner's explicit approval and, on the day: a fresh backup, the pending-migrations check, `build-frontend` + `up`. Afterwards the owner (platform owner account) connects OpenRouter in Integrations (sign-in or key; set a $9 monthly limit on the key at openrouter.ai), presses Check key and Refresh models on `/admin/ai`, approves the models they accept, and applies the recommended routing. Until then every AI feature answers "OpenRouter is not connected" and nothing else changes.
