# Stage 10.7 — Integration Expert agents

Advisory and diagnostic only. **No real model call was made** (no AI keys on this machine; tests use offline fake providers with generated keys).

## Architecture
| Part | Where |
|---|---|
| Contract + registry (12 specialists) | `apps/api/src/experts/registry.ts` — id, name, version, category, provider, capabilities, tools (ordered plan), permissions, task (`INTEGRATION_DIAGNOSIS`), context requirements, output schema `integration-diagnosis/1`, model and budget policy, limits (≤10 tools, ≤8000 evidence chars, ≤500-char question), availability. `validateAgent` refuses unknown tools, other tasks, unbounded limits, bad versions; validated at load. |
| Tool allow-list (17 read-only tools) | `apps/api/src/experts/tools.ts` — `callTool` refuses unknown tools, tools not on the agent's list and any argument other than a fixed provider id; deep redaction (secret-named keys dropped; key-, token- and long credential-shaped values masked; UUIDs kept; control characters stripped; sizes bounded). No tool writes, reads a credential, runs SQL, fetches a URL, executes code or touches files; tools make no network calls. |
| Diagnostic engine | `apps/api/src/experts/service.ts` — specialist → refuse unknown/disabled/not-implemented → caller's own connection (another user's is 404) → run declared tools (each audited `EXPERT_TOOL_CALL`) → bounded, redacted evidence E1..En with `missing` labels → Stage 10.6 router (`AiService.runInternal`, task `INTEGRATION_DIAGNOSIS`) → shape validation + cited ids must be supplied ids + VERIFIED needs cited evidence + "insufficient" forbids VERIFIED/LIKELY → immutable record. |
| Router change | `ai/aiService.ts` `runInternal` (server-built evidence; everything else identical); `ai/tasks.ts` new task with a closed output shape and an untrusted-data rule in the system prompt. `/ai/run` refuses this task (no user-supplied evidence). |
| Routes | `apps/api/src/expertsApi.ts`: `GET /experts`, `GET /experts/context?agent&connection` (evidence preview, no model), `GET /experts/diagnoses`, `POST /experts/diagnose`; admin `GET /admin/experts`, `POST /admin/experts/settings`. |
| Database | migration `0055_integration_experts`: diagnosis task added to AI routing (disabled route row), `expert_agent_settings` (ADMIN-only guard), `expert_diagnoses` (owner-only FORCE RLS, immutable once finished), `twins_expert_usage()` aggregate for admins. |
| UI | Integration Hub → **Integration Expert Centre** (catalogue, workspace with evidence preview, steps, structured AI-DERIVED diagnosis, provenance, history); admin **Integration experts** screen (enable/disable with note, tool allow-lists, aggregate usage; model routing via AI governance; audit via the audit trail). |

## Specialists
AVAILABLE (working tools + diagnosis): Kite, Dhan, Apify, News Source, FRED, Telegram, OpenAI, Anthropic, OpenRouter, AI Routing and Budget.
NOT_IMPLEMENTED (listed with the reason, no tools, cannot run): Upstox (no adapter), Notification (no external notification provider; alerts are in-app).

## Tools
`get_provider_status`, `get_provider_capabilities`, `get_connection_status`, `get_health_history`, `get_recent_errors`, `get_collection_runs`, `get_ingestion_stats`, `get_source_licence_status`, `get_approval_status`, `get_model_catalogue`, `get_model_approval_status`, `get_ai_routing`, `get_usage_budget`, `get_ai_rejections`, `get_webhook_health` (recorded state; no live Telegram call), `get_series_freshness`, `get_audit_summary` (event types and times only, own connection).

## Limitations
- Context is deterministic (each specialist's fixed tool plan); the model does not choose tools.
- Telegram intake-outbox status is platform-wide and not exposed per user; the expert uses the connection's counters.
- Prompt-injection resistance is structural (untrusted text only inside a JSON data block, fixed system prompt, closed output, no tools for the model), not a semantic filter; a model could still produce misleading prose, which is why every result is advisory and labelled AI-DERIVED.
- Redaction is heuristic: any 24+ character token that is not a UUID is masked.

## Verification
| Level | Result |
|---|---|
| Unit | root 4437 / 4437 (286 files) incl. `experts.test.ts` 6; frontend 433 / 433 (48 files) incl. `ExpertCentre.test.tsx` 4, `experts.relay.test.ts` 2 |
| Real PostgreSQL, brand-new database (56 migrations), incl. non-bypass RLS | `integrationExperts` 9 + regression (aiGovernance 11, stage04Stores 7, platformBudget 12, newsSourceManager 18, telegramFredConnections 14, integrationControlPlane 15, providerStatus 12) = 98 / 98 |
| Browser (standalone build, stub backend) | `experts` 5 + aiGovernance, integrations, providerPanels, sources = 26 / 26 (phone + axe) |
| Real AI provider calls | **NOT made (credential-blocked)** |
