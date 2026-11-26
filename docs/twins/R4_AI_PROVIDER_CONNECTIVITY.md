# R4 AI provider connectivity (R4-I)

**Status: OpenAI, Anthropic, OpenRouter: IMPLEMENTED · CREDENTIAL_BLOCKED · completions PAID_CALL_BLOCKED.** No model was called. A connection test never makes a paid call.

## 1. Preserved (inspected, unchanged)

- Admin model approval and task routing.
- User-owned provider connections.
- Fixed tool permissions.
- Closed output schemas (an order, a size or an approval field is refused).
- Worst-case budget reservation (`twins_ai_guard`); at most once for an uncertain paid request (never retried).
- R3 reconciliation of uncertain AI costs.
- Immutable AI-derived evidence: model output is **AI-DERIVED and never verified evidence**.

## 2. Per provider (official pages 2026-11-15)

| Item | OpenAI | Anthropic | OpenRouter |
|---|---|---|---|
| Authentication | Bearer | `x-api-key` + `anthropic-version: 2023-06-01` (the current example shows Bearer and `2026-10-21`: to confirm at the first authorised test) | Bearer |
| Connection test | `GET /v1/models` | `GET /v1/models` (paged with `after_id`, ≤ 5 pages) | **`GET /api/v1/key` (R4 fix)** |
| Model catalogue | id, owner only | id, display name, lifecycle, `max_input_tokens`, `max_tokens`, capabilities | id, name, context length, modalities, prices |
| Pricing | not exposed: ESTIMATED only from an administrator-recorded price | not exposed: ESTIMATED only | catalogue prices (unit not stated on the page read: still ESTIMATED); per-response `usage.cost` is ACTUAL |
| Context / output limits | UNKNOWN (not exposed) | as reported | as reported |
| Usage / token counts | `usage.prompt_tokens` / `completion_tokens` | `usage.input_tokens` / `output_tokens` | `usage.*` + `usage.cost` |
| Request identifiers | response `id` (bounded) | response `id` | response `id` |
| Errors | 401 AUTH_FAILED, 402 PAYMENT_REQUIRED, 403, 404, 408, 413 CONTEXT_TOO_LARGE, 429 (Retry-After), 5xx | same | same |
| Timeouts | abort signal; a timed-out completion is UNCERTAIN, never retried | same | same |

## 3. The defect fixed in R4

OpenRouter documents `/api/v1/models` as a public catalogue (authentication optional). The Stage 10.6 test listed models, so **any string of the right shape could "authenticate"**.

The test now calls `GET /api/v1/key`:
- it requires the key and reports the key's own limit and usage;
- the figures are not stored;
- the call is not a completion.

Pinned by `tests/unit/integrations/r4Adapters.test.ts`: a rejected key fails even though the catalogue would answer. The corrected pin is in `aiProviders.test.ts`. The first full integration run then failed two AI-governance suites because their fake OpenRouter imitated the old behaviour (every GET answered with the model list). Their fakes now also answer the documented `/api/v1/key`; no assertion changed.

## 4. Real verification (Gate B)

| Check | Endpoint | Cost |
|---|---|---|
| `openai.models` | `GET /v1/models` | not a completion (no tokens) |
| `anthropic.models` | `GET /v1/models` | not a message (no tokens) |
| `openrouter.key` | `GET /api/v1/key` | not a completion |

Completions (`openai.completion`, `anthropic.message`, `openrouter.completion`) are **not implemented in the verification tool** and refuse with PAID_CALL_BLOCKED. A paid call goes only through AI governance (approved model and task, reservation, at most once), with separate explicit approval.
