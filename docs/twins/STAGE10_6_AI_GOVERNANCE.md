# Stage 10.6 — AI provider integration and governance

Verification levels are separate. **No real OpenAI, Anthropic or OpenRouter call was made**: no keys exist on this machine and none are in the repository (test keys are generated per run).

## What was built
| Part | Where |
|---|---|
| Adapters (OpenAI, Anthropic, OpenRouter) | `apps/api/src/integrations/adapters/aiProviders.ts`: fixed hosts, write-only key via the control plane, test = list models (no paid call), catalogue parsing, one non-streaming completion per call (never retried; reads retry ≤ 2 honouring Retry-After), fixed error codes (incl. 402 payment required, 413 too large). |
| Task specs | `apps/api/src/ai/tasks.ts`: 8 categories, each with a hashed, versioned prompt and a CLOSED output guard. No output field can express an order, size, risk limit, approval or circuit-breaker change; extra fields are refused, never repaired. |
| Routing, budgets, provenance | `apps/api/src/ai/aiService.ts` |
| Routes | `apps/api/src/aiApi.ts`: 4 trader reads, 2 trader writes, 3 admin reads, 3 admin writes. |
| Persistence | migration `0054_ai_governance.sql`, `stores/aiGovernanceStore.ts`; the existing `ai_usage_records` ledger (0035) is EXTENDED, not replaced. |
| UI | Integration Hub: AI provider panel (catalogue refresh, health) and AI workspace (catalogue search/filter/details, routing view, run a task, results with provenance, usage and budgets); admin screen `/admin/ai` (approve/disable, verified prices, task routing, platform usage). |

## Documentation basis (fetched this stage)
- OpenAI `GET /v1/models`: id, created, owned_by, shutdown_date — **no context window, price or modality** (all shown UNKNOWN). The chat-completions page returned HTTP 403; its request/usage fields (`prompt_tokens`, `completion_tokens`) are the long-documented ones and are covered only by offline tests.
- Anthropic `GET /v1/models` (cursor pagination, `max_input_tokens`, `max_tokens`, `lifecycle`, `capabilities`) and `POST /v1/messages` request fields. The fetched excerpt did not list the auth header or response fields; `x-api-key`, `anthropic-version: 2023-06-01`, `content[].text` and `usage.input_tokens/output_tokens` are the long-documented ones (offline-tested only).
- OpenRouter `GET /api/v1/models` (context_length, modalities, `pricing.prompt/completion` in **USD per token**, stored per million) and chat completions (`usage.cost` reported per request; `{error:{code,message}}`, 402 insufficient credits).
- Streaming is documented by all three but **not used**: TWINS makes bounded, non-streaming calls only.
- Local/self-hosted models: **not implemented**. The architecture has no safe local endpoint allow-list yet; adding one needs an egress decision (Stage 10.8/10.9).

## Catalogue, approval and pricing
- `ai_models` stores what a provider LISTS (and only what it exposes), separately from `approval` (UNREVIEWED / APPROVED / DISABLED, by an ADMIN only — enforced by the route and by a database trigger) and from `last_success_at` (seen working in a real routed call).
- Prices: `PROVIDER_API` (OpenRouter) or `ADMIN_ENTERED` (an administrator, with the official pricing page as a required https reference and a verification time). A refresh never overwrites an administrator price. Unparseable or absent prices are NULL = UNKNOWN, never 0. Models no longer listed are flagged (never deleted) only after a complete listing.

## Routing (deterministic)
Per task: enabled flag, primary, optional fallback (must differ), token and time bounds; only APPROVED models can be routed. At run time each candidate must still be APPROVED, LISTED, PRICED (or the worst case cannot be bounded), fit the context window when known, and the user must have an ENABLED, authenticated connection of their own; otherwise it is SKIPPED with a reason recorded in the run. A user may narrow to one of the task's permitted models, never widen. Fallback happens only after a provider-side failure (not after an invalid answer). Requests send the task prompt, the user's own text and server-fetched PUBLIC evidence (news evidence, macro observations) labelled by source — no user id or other user's data.

## Budgets and cost classes
- Before any call, the worst case of every usable candidate (prompt chars/3 tokens × input price + full output allowance × output price) is reserved atomically under one global advisory lock against **per-user daily/monthly** and **platform daily/monthly** limits (`TWINS_AI_USER_DAILY_USD` 1, `TWINS_AI_USER_MONTHLY_USD` 10, `TWINS_AI_PLATFORM_DAILY_USD` 10, `TWINS_AI_PLATFORM_MONTHLY_USD` 100 by default). Same pattern as the Stage 10.5 Apify ledger.
- Settlement keeps classes apart: **ACTUAL** (provider-reported, OpenRouter only), **ESTIMATED** (reported tokens × verified price), **UNKNOWN**. A timeout, network failure or 5xx on a call is **UNCERTAIN**: its worst case stays counted. Nothing sent → released. Repeats (same idempotency key) never call again.
- Audit: `AI_BUDGET_RESERVED / _SETTLED / _RELEASED / _REJECTED`, model approvals, prices, routes, catalogue refreshes.

## Provenance
`ai_task_runs` (owner-only RLS, immutable once finished): task, provider, model, every attempt with outcome/reason, prompt id/version/sha256, input sha256 and length (not the text), evidence references, request and response times, tokens, cost class, actual and estimated cost, and the output labelled `AI_DERIVED` / advisory. Original evidence is never modified.

## Verification
| Level | Result |
|---|---|
| Unit / contract (offline fakes) | root 4431 / 4431 (285 files); frontend 427 / 427 (46 files) incl. `aiProviders.test.ts` 8, `AiWorkspace.test.tsx` 5, `ai.relay.test.ts` 3 |
| Real PostgreSQL, brand-new database (55 migrations), incl. non-bypass RLS | `aiGovernance` 11 + regression (`stage04Stores` 7, `platformBudget` 12, `newsSourceManager` 18, `telegramFredConnections` 14, `integrationControlPlane` 15, `providerStatus` 12) = 89 / 89 |
| Browser (standalone build, stub backend) | `aiGovernance` 5 + `integrations`, `providerPanels`, `sources` = 21 / 21 (phone + axe) |
| **Real provider connectivity** | **NOT verified (credential-blocked)** |
