# TWINS AI and agent layer audit

Audit date: 4 Dec 2026 (UTC). Worktree `.claude/worktrees/p5-step37`, branch `feat/final-audit-ui` at `2cde28e` (the deployed release `222955dd5cd7` plus docs).
Method: read-only reading of the actual registries and call paths in code. No SQL was run against production (see section 8), nothing was changed, and no tests were executed.
Status vocabulary: VERIFIED, PARTIALLY VERIFIED, UNVERIFIED, NOT IMPLEMENTED, BLOCKED, BROKEN, REDUNDANT.
"VERIFIED" here means **verified in code** unless a row says otherwise. **Nothing about production behaviour is VERIFIED in this audit** (section 8).

---

## 0. Top findings

1. **There are four separate "agent" registries, and they do different things.** (a) 13 deterministic research agents (`PRODUCTION_AGENT_IDS`). (b) 10 LLM "TWINS agents" (`AGENTS`) on top of 15 AI task routes. (c) 12 Integration Experts (`EXPERT_AGENTS`). (d) 13 AI budget names (`AGENT_NAMES`). Only (a) makes decisions-relevant evidence. (b) and (c) are advisory explanation and diagnosis tools only.
2. **No LLM is anywhere in the trading path.** The only model client is `apps/api/src/ai/openrouter.ts`. It is reached only from `aiService.execute()`, and that is called only by three admin-triggered API paths (`/ai/run`, `/admin/ai/agents/run`, `/experts/diagnose`). The worker, scheduler, risk, decision, opportunity and agent packages contain no model call (grep for openrouter, openai and anthropic endpoints: VERIFIED).
3. **In production, every LLM agent is effectively just a name on a dashboard.** The last documented production state is 0 of 15 routes enabled, 0 `ai_task_runs`, 0 `ai_usage_records` and $0 spent (docs/twins/TELEGRAM_RECOVERY_AUDIT_2026-12-03.md, 3 Dec; **UNVERIFIED** today). With a route off, every run ends `BLOCKED TASK_NOT_ENABLED` before any model, budget or key is touched.
4. **Two LLM agents can never run (BLOCKED by design).** `telegram-extraction` and `signal-classification` are Telegram-sourced. `telegramGate.ts` refuses them before routing, and `setRoute`/`applyRecommended` refuse to enable them. News tasks are also refused for any `news_evidence` whose source is `telegram:%`. This check fails closed.
5. **Four AI task categories have no product caller:** EVENT_EXTRACTION, MARKET_COMMENTARY, STRATEGY_EXPLANATION and DECISION_EXPLANATION. They are reachable only through the generic `/ai/run` workspace. They also have no `DIRECTIVE_ASSIGNMENTS`, so "apply recommended" cannot route them. They exist only as names in the routing UI.
6. **Integration Experts:** 2 are NOT IMPLEMENTED (`upstox-expert`, `notification-expert`). 2 are REDUNDANT (`openai-expert`, `anthropic-expert`), because direct OpenAI and Anthropic were retired in D49 and only OpenRouter can be connected. Their `modelRequirements` text is stale: it still says "the user's own enabled AI connection".
7. **Research agents fail safely but depend heavily on the Kite owner feed.** Seven of the 13 read `reload:` owner-feed snapshots: instrument-verification, technical-structure, price-action, liquidity, options-risk, market-context, and options-risk's chain. Five have **no source configured at all on the VPS**: market-calendar, macro-global, index-constituent, historical-pattern and news-sentiment. news-sentiment gets a source only if `SW_LEDGER=agent`. Those five run as "advisory until sourced" (D18) and always return UNAVAILABLE.
8. **What happens with the Kite feed down is derived from code. Production has not confirmed it (BLOCKED).** The independent scanner marks stale bars `STALE`, and the scan ends `FAILED NO_USABLE_DATA`. So **no candidates and no research packages are created at all**, rather than packages full of UNAVAILABLE verdicts. A candidate from another origin (Telegram or ADMIN_IDEA) would get UNAVAILABLE from the feed-backed agents. The challenger would then be SKIPPED (`DEPENDENCY_NOT_COMPLETED`) and the package `RESEARCH_INCOMPLETE`, which is in `haltOn`, so the flow fails closed.
9. **Some components are written but never called:** `debate.ts` (agent-debate-v1), `newsImpact.ts` (used only by the offline channel-news export) and the `exporters/stubs.ts` exporters, which always return `NOT_CONFIGURED`. `packages/analytics` is an empty directory containing only `.gitkeep`.
10. **No test crosses a real external boundary.** All 552 unit and 138 integration cases for the agents, and 47 unit plus 44 integration cases for AI, use synthetic fixtures or a fake `fetch`. The integration suites do use real PostgreSQL. A network guard blocks egress in tests. `provider-verify.ts` can only call OpenRouter `GET /key`; paid completions are refused.

---

## 1. The registries (source of truth)

| # | Registry (constant) | File | Members | Kind |
|---|---|---|---|---|
| R1 | `PRODUCTION_AGENT_IDS`, `createProductionRegistry()` | packages/agents/src/agents/index.ts | 13 | Deterministic rule engines |
| R1b | `DEFAULT_REQUIRED_AGENTS` | packages/agents/src/config.ts | 12 (all except market-context-v1) | Required set when the engine is on |
| R1c | `SPEC_ROLES`, `SPEC_ROLE_MAP`, `EXTRA_SPECIALISTS` | packages/agents/src/research/specMapping.ts | 12 spec roles; RESEARCH_SYNTHESIS is a function, options-risk-v1 is an extra | Spec mapping |
| R2 | `AGENTS` (`AgentService`) | apps/api/src/ai/agents.ts | 10 | LLM, via OpenRouter |
| R2b | `AI_TASKS`, `TASK_SPECS` (table `ai_task_routes`) | apps/api/src/ai/tasks.ts | 15 task routes | LLM prompts with closed shapes |
| R2c | `AGENT_NAMES` (table `ai_agent_budgets`) | apps/api/src/ai/routing.ts | 13 (10 agents + workspace, integration-expert, internal) | Budget identities |
| R2d | `DIRECTIVE_ASSIGNMENTS`, `FAMILIES` | apps/api/src/ai/routing.ts | 11 tasks × families DeepSeek Flash, Qwen Flash, DeepSeek Pro (and Gemini Flash Lite, which nothing assigns) | Routing recommendations |
| R3 | `EXPERT_AGENTS` | apps/api/src/experts/registry.ts | 12 (10 AVAILABLE, 2 NOT_IMPLEMENTED) | LLM diagnosis over read-only tools |
| R3b | `TOOL_NAMES` | apps/api/src/experts/tools.ts | 17 read-only tools | Expert tool allow-list |

DB tables backing them: `agent_definitions`, `agent_engine_state(_events)`, `agent_orchestrator_runs`, `agent_orchestrator_syntheses`, `agent_runs`, `agent_findings`, `agent_evidence_references` (risk-decision path); `research_packages`, `research_agent_runs` (opportunity research path); `ai_task_routes`, `ai_task_runs`, `ai_usage_records`, `ai_models`, `ai_budget_policy(_history)`, `ai_budget_reservations`, `ai_agent_budgets`, `ai_cost_reconciliations`, `ai_gateway_state` (AI); `expert_agent_settings`, `expert_diagnoses` (experts).

---

## 2. Deterministic research agents (R1): per-agent matrix

The following answers apply to **all 13** unless the table says otherwise:

| Q | Answer | Status |
|---|---|---|
| 2 Deterministic or LLM | Deterministic rule engines. There is no model and no randomness, and each agent reads the orchestrator clock (`ctx.now`). | VERIFIED (code) |
| 3 Model or provider | None. Data comes from file or `reload:` snapshot providers (`TWINS_AGENT_*`) and the DB historical reference. | VERIFIED |
| 5 Tools | None. Each agent gets only its declared context inputs as frozen copies, plus injected read-only providers. It never sees raw message text. | VERIFIED (contract.ts, orchestrator.ts) |
| 7 Structured output | Yes. `AgentOutput` = verdict (6-value enum) + confidence 0-100 + findings (code/severity) + evidence + `output` limited to the contract's `outputSchema` (at most 30 typed fields). | VERIFIED |
| 8 Output validated | `validateAgentOutput()` in contract.ts runs on every attempt. A violation is `FAILED` with the contract error code, not retried and not repaired. The registry rejects malformed contracts and duplicate ids. | VERIFIED |
| 9 Execution logged | Research path: `research_packages` + `research_agent_runs`, one row per agent, written in the same transaction (G-44). Risk-decision path: `agent_orchestrator_runs`, `agent_runs`, `agent_findings`, `agent_evidence_references`, `agent_orchestrator_syntheses`, `agent_definitions` (record.ts). Shadow mode: logs, plus `shadow_observations` when persistence is on. Bounded structured logs come from observability.ts. | VERIFIED (code) |
| 10 Cost tracked | Not applicable: no paid calls. | VERIFIED |
| 11 Fails safely | A missing provider, provider error, stale, future-dated or malformed data gives `UNAVAILABLE` (never a pass). Timeouts give `TIMEOUT`; a missing required input gives `SKIPPED`. Synthesis returns `RESEARCH_INCOMPLETE` when a required agent did not complete, and that state is in the default `haltOn`. A bad configuration or provider file throws at worker start-up. `refuseUnlessSafe` (kill switch) runs first. The research probe refuses when `TWINS_AGENT_ENGINE_ENABLED` disagrees with `agent_engine_state`. | VERIFIED (code) |
| 12 Tests | `tests/unit/agents` (41 files, about 552 cases) use fakes and synthetic fixtures. `tests/integration/agents` (10 files, about 138 cases) use real PostgreSQL, synthetic decisions and fake or file providers ("no live API, no LLM, no network"). `tests/unit/kite/acceptance.test.ts` runs the real Kite snapshot format through the agent providers, but on fixtures. **No test uses a real Kite snapshot.** | PARTIALLY VERIFIED (synthetic only) |
| 13 Production | Production evidence: **BLOCKED** (the VPS is unreachable from the audit host; to be verified by the main session). Gates: `TWINS_AGENT_ENGINE_ENABLED` (worker env) AND `agent_engine_state.enabled` AND a feed owner (`agents_flag()` in infrastructure/vps-hostinger/lib.sh). | UNVERIFIED |

Per-agent detail. "VPS source" is what `infrastructure/vps-hostinger/lib.sh` writes to `worker.env` when a feed owner is set; it is repo-derived and has not been checked on the live host.

| Agent id (file) | Data consumed | VPS source (repo-derived) | canBlock / weight / required | UNAVAILABLE triggers (codes) | Unit / integration tests | Q14: what is missing |
|---|---|---|---|---|---|---|
| signal-integrity-v1 (signalIntegrity.ts) | risk_decision, source_intelligence | none needed (DB context) | yes / 60 / required, but waived for INDEPENDENT and ADMIN_IDEA candidates (D17b) | MISSING_CONTEXT | 12 / productionAgents | Nothing to read for scanner candidates, so it is advisory in practice. |
| instrument-verification-v1 (instrumentVerification.ts) | risk_decision, signal_features, instrument reference | `reload:owner-feed.instrument-reference.json` (Kite) | yes / 60 / req | INSTRUMENT_REFERENCE_NOT_CONFIGURED, INSTRUMENT_REFERENCE_NOT_LOADED, stale reference fails closed | 25 / productionAgents + kite acceptance | Depends on the daily Kite export. With a stale reference, every candidate is unverifiable. |
| market-calendar-v1 (marketCalendar.ts) | holiday + economic calendar files | **none** (`holidaySource`/`economicSource`=none) | yes / 50 / advisory (D18) | HOLIDAY_CALENDAR_NOT_CONFIGURED, ECONOMIC_CALENDAR_NOT_CONFIGURED | 23 / calendarMacroAgents | NOT IMPLEMENTED exporter (`exporters/stubs.ts` "calendar"). Permanently UNAVAILABLE. |
| macro-global-v1 (macroGlobal.ts) | macro context file | **none** | yes / 50 / advisory (D18) | MACRO_PROVIDER_NOT_CONFIGURED | 17 / calendarMacroAgents | NOT IMPLEMENTED exporter ("macro"). FRED data is collected but not exported to this agent. |
| news-sentiment-v1 (newsSentiment.ts) | `twins-news-v1` file (+ sentiment file) | only if `SW_LEDGER=agent` (`reload:ledger/news.json`); sentiment none | yes / 50 / advisory unless sourced | NEWS_PROVIDER_NOT_CONFIGURED | 16 / newsConstituentAgents | Sentiment exporter NOT IMPLEMENTED; ledger wiring status on the VPS is UNVERIFIED. |
| index-constituent-impact-v1 (indexConstituent.ts) | constituent + market-data files | **none** | yes / 50 / advisory (D18) | CONSTITUENT_PROVIDER_NOT_CONFIGURED, CONSTITUENT_COVERAGE_INSUFFICIENT | 18 / newsConstituentAgents | NOT IMPLEMENTED exporter ("market-data"). |
| technical-structure-v1 (technicalStructure.ts) | OHLC + last price | `reload:owner-feed.ohlc.json`, `last-price.json` | yes / 50 / req | OHLC_PROVIDER_NOT_CONFIGURED, OHLC_PROVIDER_UNAVAILABLE, too-old or future snapshot | 20 / technicalPriceActionAgents | Kite feed (market hours only). |
| price-action-v1 (priceAction.ts) | OHLC + last price | same | yes / 50 / req | as above + OHLC_DATA_DEGENERATE | 19 / technicalPriceActionAgents | Kite feed. |
| liquidity-v1 (liquidity.ts) | quotes, last price, instrument reference (nearest future of an index) | `reload:owner-feed.quotes.json` | yes / 50 / req | QUOTE_PROVIDER_NOT_CONFIGURED, QUOTE_PROVIDER_UNAVAILABLE, INSTRUMENT_REFERENCE_UNAVAILABLE, old quote | 21 / liquidityOptionsRiskAgents | Kite feed. |
| options-risk-v1 (optionsRisk.ts) | option quotes, option chain, OHLC, last price | `reload:option-quotes.json`, `option-chain.json` | yes / 50 / req (EXTRA role) | OPTION_QUOTE_PROVIDER_NOT_CONFIGURED, UNDERLYING_PRICE_UNAVAILABLE; no risk-free rate means no greeks (INFO) | 35 + 33 mapping / liquidityOptionsRiskAgents | Kite feed; `modelRatePct` not configured, so no IV or greeks. |
| historical-pattern-v1 (historicalPattern.ts) | pattern + outcome files, signal_features | **none** (`patternSource`/`outcomeSource`=none) | yes / 50 / advisory (D18) | PATTERN_PROVIDER_NOT_CONFIGURED, INSUFFICIENT_SAMPLE, HISTORICAL_DATA_TOO_OLD | 17 / historicalChallengerAgents | No pattern or outcome export is wired, so it is permanently UNAVAILABLE on the VPS. |
| market-context-v1 (marketContext.ts + regime/ohlcRegimeProvider.ts) | regime computed from the same OHLC snapshot (`market-regime-v1`) | derived from the OHLC provider | **no** / 40 / optional (soft dependency) | PROVIDER_NOT_CONFIGURED, NO_REGIME, REGIME_UNUSABLE, DIRECTION_UNKNOWN | 6 + 11 + 6 / researchRuns, calendarMacro | Evaluation, decision and management cycles still pass `regime: null` (worker index.ts:1062, 1104, 1152). |
| independent-challenger-v1 (independentChallenger.ts) | the COMPLETED results of every peer | n/a | yes / 30 / req | MISSING_CONTEXT, NO_AGENT_EVIDENCE; SKIPPED if a hard peer did not complete | 18 / historicalChallengerAgents | With the feed down, its hard peers do not complete, so it is SKIPPED. |

Q1 exists: all 13 files exist and are registered (VERIFIED). Q6 dependent services and screens: `services/worker` runs both the risk-decision engine (`agentEngineFor`, `agentShadowFor`) and the opportunity research (`runOpportunityCycle`, `runResearchOnly`). API: `/research/agents`, `/research/*`, `/agents/status`, plus decision-card in agentsApi.ts. Screens: `/research` (ResearchExplorer, AgentRegistry), `/research/[id]`, `/opportunities/[id]` (ResearchSummary hard-codes the 13 ids), and `/insights` and `/performance` (agent analytics from `packages/outcomes/src/agents.ts`). The approval research probe is `packages/risk/src/approval/researchProbe.ts`.

---

## 3. Orchestration and auxiliary components (packages/agents)

| Component | File | Deterministic | Wired in production code? | Status |
|---|---|---|---|---|
| Orchestrator (levels, concurrency, timeouts, retries, isolation) | orchestrator.ts | yes | yes (record.ts, research/run.ts) | VERIFIED (code) |
| Synthesis `research-synthesis-v2` (spec role RESEARCH_SYNTHESIS) | synthesis.ts | yes; `grantsApproval:false` | yes | VERIFIED (code) |
| Research run, package, run records, D17b/D18 waivers | research/*.ts | yes | yes (opportunity cycle) | VERIFIED (code) |
| Shadow mode (HB-06) | record.ts `runAgentEngineShadow` | yes | yes (when `TWINS_AGENT_ENGINE_SHADOW=true`; mutually exclusive with enforcing) | VERIFIED (code) |
| Observability (bounded, redacted logs) | observability.ts | yes | yes | VERIFIED (code) |
| Market regime `market-regime-v1` | regime/market.ts, ohlcRegimeProvider.ts | yes | yes (market-context only) | VERIFIED (code) |
| Decision card `twins-decision-card-v1` | decisionCard.ts | yes, template text | yes (apps/api/src/agentsApi.ts) | VERIFIED (code) |
| Multi-agent debate `agent-debate-v1` | debate.ts | yes | **no caller outside tests** | REDUNDANT (unwired) |
| News impact `news-impact-v1` | newsImpact.ts | yes | only via channelNews (offline export script) | PARTIALLY VERIFIED |
| Telegram channel news (offline, hourly file) | channelNews*.ts | yes, regex and word lists | `scripts/ops/channel-news-export.ts` only; no agent setting reads it | PARTIALLY VERIFIED |
| Ledger news to `twins-news-v1` | ledgerNews.ts | yes | `scripts/ops/ledger-news-export.ts` + webIntelService | PARTIALLY VERIFIED |
| Data exporters (calendar, news, sentiment, macro, market-data) | exporters/stubs.ts | inert; `run()` always returns NOT_CONFIGURED | no | NOT IMPLEMENTED |
| Snapshot generations (reader-enforced consistency) | snapshotGeneration.ts | yes | yes (Kite snapshot readers) | VERIFIED (code) |
| `createDefaultRegistry()` | registry.ts | returns an EMPTY registry (comment: "NO research agent is implemented yet") | used when the engine is off | REDUNDANT (stale comment; harmless) |

---

## 4. LLM "TWINS agents" (R2) and AI task routes (R2b)

The following answers apply to all of them:

| Q | Answer | Status |
|---|---|---|
| 2 | LLM | VERIFIED |
| 3 Model / provider | OpenRouter only (`GATEWAY_PROVIDER`). Model ids are never hard-coded. Each route names a primary, a fallback and an escalation model, which must be APPROVED, LISTED and freshly PRICED (price no older than 72 h). Recommended families: DeepSeek Flash (primary), Qwen Flash (fallback), DeepSeek Pro (escalation). Requests use `temperature: 0`, JSON mode when supported, `provider.data_collection: "deny"` (ZDR optional) and no OpenRouter model fallback. | VERIFIED (code); approved models in production UNVERIFIED |
| 5 Tools | None. No function or tool calling is sent to the model. The evidence is built server-side before the call. | VERIFIED |
| 7 / 8 | Closed JSON shape per task (`TASK_SPECS[*].guard`, own properties only), checked with `parseStructured(untrusted(...))`. Shape violations become `FAILED` and are never repaired. `evaluateQuality()` adds a quality score and a **hard evidence-association rule**: citing an E-id that was not supplied invalidates the answer. One budgeted escalation run is allowed. Output is labelled `_label: AI_DERIVED`, `_advisory: true`, and the DB check enforces `label='AI_DERIVED'`. | VERIFIED (code) |
| 9 Logged | `ai_task_runs` (prompt id, version and sha256; input sha256; evidence refs; attempts; tokens; cost class; error code), `ai_usage_records` (one per provider attempt), `ai_budget_reservations`, and `audit_events` (AI_BUDGET_SETTLED and RELEASED, AI_ROUTE_UPDATED, and others). Idempotent per `(user_id, idempotency_key)`. | VERIFIED (code) |
| 10 Cost | The worst case is reserved atomically in the DB against the monthly hard stop, weekly and daily targets, the agent's allowance, the request ceiling and the in-flight limit (D50). Settled with OpenRouter's reported cost (ACTUAL), else ESTIMATED, with UNCERTAIN kept counted. Reconciled through `GET /generation` (`/admin/ai/reconcile`). | VERIFIED (code) |
| 11 Fails safely | Ordered gates: Telegram gate, then route enabled (`TASK_NOT_ENABLED`), then budget policy, evidence, input-size limits, gateway READY, model eligibility, budget reservation. Failures are classified: a rate limit gets one retry; an outage, timeout or malformed answer goes to the approved fallback; auth, credits or a content filter stop the run. Results can be BLOCKED, FAILED or UNCERTAIN, and nothing reaches orders, risk, sizing or approvals (no imports). Rate limit is 20 requests per minute per user. | VERIFIED (code) |
| 12 Tests | `tests/unit/ai/*` (5 files, 47 cases; fake fetch) and `tests/integration/auth/aiGovernance.test.ts` (44 cases; real PostgreSQL, **fake OpenRouter fetch**). `openRouterPkce.test.ts` covers the login flow. No test calls the real OpenRouter. | PARTIALLY VERIFIED (synthetic) |
| 13 Production | Last documented: 0 of 15 routes enabled, 0 runs, $0 (3 Dec doc). Live state: **BLOCKED** (section 8). | UNVERIFIED |

| TWINS agent (`AGENTS` key) | Task route | Data consumed (Q4) | Entry point and screen (Q6) | Specific status | Q14: what is missing |
|---|---|---|---|---|---|
| telegram-extraction | TELEGRAM_EXTRACTION | admin-pasted Telegram text, plus `deterministicReading()` shown side by side | `/admin/ai/agents/run`, `/admin/ai` "Try agent" | **BLOCKED by design** (telegramGate; the route cannot be enabled) | Owner decision T1 on Telegram's AI terms |
| signal-classification | SIGNAL_CLASSIFICATION | admin-pasted Telegram text | same | **BLOCKED by design** | same |
| news-classification | NEWS_CLASSIFICATION | 1-5 `news_evidence` headlines (not `telegram:%` sources) | same | NOT ENABLED (names only) | Route plus an approved model; no automatic caller |
| news-summary | NEWS_SUMMARY | same | same | NOT ENABLED | same |
| sentiment | SENTIMENT | same | same | NOT ENABLED | The deterministic news-sentiment-v1 has no sentiment source either |
| research-synthesis | RESEARCH_SUMMARY | stored research package `reports` (feed-gated by `marketFeedGate`) | same | NOT ENABLED | Research packages to explain (section 9) |
| challenger | CHALLENGER_EXPLANATION | same | same | NOT ENABLED | same |
| options-explanation | OPTIONS_EXPLANATION | same + `optionsRisk` mapping | same | NOT ENABLED | same |
| learning-explanation | LEARNING_EXPLANATION | one closed PAPER `trade_outcomes` row of the caller | same | NOT ENABLED | Closed paper trades |
| admin-assistant | GENERAL_ASSISTANT | the admin's question only (no evidence) | same | NOT ENABLED | n/a |
| (workspace) | EVENT_EXTRACTION, MARKET_COMMENTARY, STRATEGY_EXPLANATION, DECISION_EXPLANATION, and the tasks above | free text + up to 5 `news_evidence` or `macro_observation` refs | `POST /ai/run` only | **Names only**: no product caller and no directive assignment | Either wire them or remove them |
| (integration-expert) | INTEGRATION_DIAGNOSIS | expert tool evidence (section 6) | `/experts/diagnose` only | NOT ENABLED (per the 3 Dec doc) | Route |
| (internal) | any | n/a | `runInternal` default name; every current caller passes its own name | REDUNDANT budget row | n/a |

AI infrastructure modules: `aiService.ts` (router, budget, settlement, analytics), `gateway.ts` (a single platform-owner OpenRouter connection, sealed key opened per request), `openrouter.ts` (the only model client), `routing.ts`, `quality.ts`, `redact.ts` (credentials, PAN, Aadhaar, cards, e-mails, phones and URL queries are masked; untrusted text is fenced) and `telegramGate.ts`. All VERIFIED in code. The provider adapter `integrations/adapters/aiProviders.ts` and `scripts/ops/provider-verify.ts` (OpenRouter `GET /key` only; paid checks refused) are the only other OpenRouter references.

---

## 5. Gate interaction: the Telegram AI compliance gate

- `isTelegramSourcedTask(task)` is checked **before** the route, budget and model. The result is `BLOCKED TELEGRAM_AI_PROHIBITED` and nothing is sent (VERIFIED, aiService.ts:412).
- `hasTelegramEvidence()` is checked for `news_evidence` refs whose source name matches `telegram:%`. An unreadable check counts as Telegram, so it fails closed (VERIFIED).
- `setRoute` and `applyRecommended` refuse to enable the two Telegram-sourced tasks (VERIFIED). Tests: `tests/unit/ai/telegramGate.test.ts`.
- Gap: the gate keys on the `news_evidence` kind only. Research packages can carry Telegram-originated candidates, and their reports are reduced to codes, verdicts and summaries, so no message text reaches them. That reduction is by construction (`toSpecAgentReport`) and is not enforced by the gate. Risk is low; it is noted for the owner's T1 decision.

---

## 6. Integration Experts (R3)

Shared answers: they are LLM-based (the INTEGRATION_DIAGNOSIS task through the same router; Q2 and Q3 as in section 4). **Tools (Q5)** come from the declared, read-only allow-list (`get_provider_status`, `get_connection_status`, `get_health_history`, `get_recent_errors`, `get_collection_runs`, `get_ingestion_stats`, `get_source_licence_status`, `get_approval_status`, `get_model_catalogue`, `get_model_approval_status`, `get_ai_routing`, `get_usage_budget`, `get_ai_rejections`, `get_webhook_health`, `get_series_freshness`, `get_audit_summary`, `get_provider_capabilities`). They are **executed by TWINS before the model call**, not chosen by the model. There are at most 10 calls and 8,000 evidence characters, each call is audited (`EXPERT_TOOL_CALL`), and results are redacted. **Output (Q7, Q8):** `integration-diagnosis/1`, checked by `diagnosisGuard`, plus service checks: `EVIDENCE_REF_UNKNOWN`, and `CONFIDENCE_UNSUPPORTED` for VERIFIED without evidence or a contradicting insufficient-evidence flag. The result is `OUTPUT_REJECTED`. **Logged (Q9):** `expert_diagnoses`, `ai_task_runs`, `audit_events`. **Cost (Q10)** is charged to the D50 budget under the agent `integration-expert`. **Fail-safe (Q11):** a NOT_IMPLEMENTED or disabled expert, or rate limiting, refuses. A router BLOCKED result is recorded as BLOCKED. A free evidence preview (`/experts/context`) makes no model call. **Tests (Q12):** `tests/unit/integrations/experts.test.ts` (6) and `tests/integration/auth/integrationExperts.test.ts` (9; real PostgreSQL, fake model). **Screens (Q6):** `/admin/experts` (AdminExpertsScreen) and the Integration Hub ExpertCentre.

| Expert id | Provider | Availability | Status / note |
|---|---|---|---|
| kite-expert | kite | AVAILABLE | Diagnosis is BLOCKED while INTEGRATION_DIAGNOSIS is off; the evidence preview works without a model (UNVERIFIED in production) |
| dhan-expert | dhan | AVAILABLE | same |
| apify-expert | apify | AVAILABLE | same |
| news-source-expert | news-feed | AVAILABLE | same |
| fred-expert | fred-macro | AVAILABLE | same |
| telegram-expert | telegram-intake | AVAILABLE | Diagnoses webhook and intake **records**, not message content, so the Telegram gate does not apply. The webhook panel is Bot API only (TDLib capture is not covered). |
| openrouter-expert | openrouter | AVAILABLE | same as kite-expert |
| ai-routing-expert | (platform) | AVAILABLE | same |
| openai-expert | openai | AVAILABLE in the registry | **REDUNDANT**: the provider was retired in D49 and no connection can exist |
| anthropic-expert | anthropic | AVAILABLE in the registry | **REDUNDANT**: same |
| upstox-expert | none | NOT_IMPLEMENTED | NOT IMPLEMENTED (shown as a card with a reason) |
| notification-expert | none | NOT_IMPLEMENTED | NOT IMPLEMENTED (alerts now go to a Telegram alert bot; the reason text is stale) |

Stale text: `MODEL` and `BUDGET` in registry.ts still describe "the user's own enabled AI connection" and "Stage 10.6 per-user budgets", but D49 and D50 now use one platform gateway and one platform budget.

---

## 7. Other deterministic "intelligence" components (not agents, but often presented as such)

| Component | Package / file | Deterministic | Production-wired (code) | Logged in |
|---|---|---|---|---|
| Decision intelligence (`validateSignal`: structural validation, thesis and counter-thesis, source reliability) | packages/decision-intelligence | yes | yes (worker index.ts:77) | `signal_validations` |
| Decision cycle and engine, revalidation, approval | packages/decision | yes | yes (worker `runDecisionCycle`) | decisions, decision_approvals |
| Opportunity scanner, ranking, setups, candidates | packages/opportunity | yes | yes (`TWINS_OPPORTUNITY_ENABLED=true` with a feed owner) | opportunity_scans, opportunity_candidates(_events) |
| Planning (sizing, stress, simulation) | packages/planning | yes | yes | (evaluation records) |
| Risk engine and research probe | packages/risk | yes | yes | risk_decisions |
| Quant (strategy, backtest, validation, regime `quant-regime-v1`, learning `quant-learning-v1`, signal knowledge) | packages/quant | yes; proposes only | yes (strategy gate = annotate on the VPS) | quant_* tables |
| Outcomes analytics (agent analytics 15E, calibration, drift, insights) | packages/outcomes | yes | yes (`TWINS_LEARNING_ENABLED=true`) | analytics_snapshots, insights |
| Alerting (rules to the Telegram alert bot) | packages/alerting | yes | yes | logs and deliveries |
| Web intelligence (Crawlee) | packages/webintel | yes | crawling is behind `SW_WEB_CRAWL` (off per memory; UNVERIFIED) | webintel tables |

---

## 8. Production evidence: BLOCKED

- **What I tried:** `ssh -o BatchMode=yes root@168.231.114.40`, as instructed. The first attempt reached sshd and was rejected (`Permission denied (publickey)`); the SSH agent held no identities at that time. Subsequent attempts timed out on ports 22 **and** 443, and ICMP was lost. Meanwhile `https://twins.theja.tech/login` returned 200 through Cloudflare. The coordinator confirmed that the VPS's CrowdSec banned this Mac's IP after failed SSH attempts from the audit sessions. On the coordinator's instruction, all SSH was stopped. **Every production-evidence item is BLOCKED: the VPS is unreachable from the audit host and is to be verified by the main session.** The block persisted until at least 01:16 UTC 4 Dec. The agent later held the key `claude-code-hostinger`, but port 22 was still unreachable.
- **What I did not do:** no retry loop and no other account or route. An attempt with the `hostinger-agentops` alias was refused by the permission system and not pursued.
- **Prepared, ready-to-run, read-only SQL** (`SET default_transaction_read_only = on`; 60 lines, SELECT only): `/private/tmp/claude-501/-Users-sara-twins/0c2c958d-f6e3-4941-b21d-490386e6fc3b/scratchpad/aiaudit/q.sql`. It covers per-agent counts and max(created_at) in `agent_runs` and `research_agent_runs`, verdict, status and error-code distribution over the last 48 h and 14 days, `research_packages` assessments, `agent_orchestrator_*`, `agent_engine_state`, `ai_task_routes`, `ai_task_runs`, `ai_usage_records`, `ai_agent_budgets`, `ai_models` approvals, `expert_diagnoses`, `opportunity_scans`, `market_regimes` and `signal_validations`. Run it with: `ssh root@168.231.114.40 'docker exec -i twins-postgres psql -U twins_owner -d twins -At' < q.sql`.
- **Last documented production facts** (not re-verified, so UNVERIFIED): 3 Dec, `ai_task_routes` 0 of 15 enabled, `ai_task_runs` 0, `ai_usage_records` 0 ($0), research agents on and deterministic (TELEGRAM_RECOVERY_AUDIT_2026-12-03.md §T1). The VPS became THE live TWINS at 15:06 UTC 3 Dec with "agents running", and Telegram capture was paused until C10 (memory note). Owner feed status (Kite) is not known for 3-4 Dec.

| Q13 table | Expected evidence | Result |
|---|---|---|
| agent_runs / agent_findings per agent_id | count, max(created_at) | BLOCKED |
| research_packages / research_agent_runs per agent_id | count, max(created_at), verdict mix | BLOCKED |
| agent_orchestrator_runs / syntheses | trigger, status, assessment | BLOCKED |
| ai_task_runs / ai_usage_records | task, status, error_code, cost | BLOCKED (doc: 0 / 0 on 3 Dec; to be verified by the main session) |
| expert_diagnoses | status per expert | BLOCKED |

---

## 9. Kite feed down: UNAVAILABLE analysis (code-derived; production unconfirmed)

1. Owner-feed files are written only during market hours (`TWINS_OWNER_FEED_SCHEDULE=on`, 222955d) and need the daily Kite sign-in. Outside those hours, or without a sign-in, the `reload:` snapshots age.
2. **Independent scanner:** a bar older than `maxBarAgeMinutes` is skipped as `STALE`, and when every instrument is skipped the scan is `FAILED NO_USABLE_DATA` (packages/opportunity/src/scan.ts:45,85). Expected effect: **no new candidates, so no new `research_packages` or `research_agent_runs`**. A stale feed therefore usually shows up as an absence of rows, not as UNAVAILABLE verdicts.
3. **Any candidate that is still researched** (Telegram-originated, ADMIN_IDEA, or a risk decision through `runAgentEngine`) gets these results:
   - UNAVAILABLE: technical-structure, price-action, liquidity, options-risk, market-context (old snapshot), and instrument-verification if the reference is stale.
   - UNAVAILABLE in every case, feed or not: market-calendar, macro-global, index-constituent, historical-pattern, and news-sentiment unless ledger-sourced. These are D18-advisory.
   - SKIPPED: independent-challenger (`DEPENDENCY_NOT_COMPLETED`).
   - Outcome: synthesis `RESEARCH_INCOMPLETE`, so the flow halts and fails closed.
4. To confirm in production, run section 8's `research_agent_runs` 48h status/verdict query and the 14-day status-by-day query, plus `opportunity_scans` status. If the expectations above hold, expect UNAVAILABLE to be at least 5 of 13 on every package, with COMPLETED limited to signal-integrity and feed-backed agents during feed hours only.

---

## 10. Owner's named categories mapped to real components

| Category | Real components | LLM? | Status |
|---|---|---|---|
| Strategy | packages/quant (strategy versions, backtest `quant-run`, `quant-validation-v1`, strategy gate `annotate`); AI task STRATEGY_EXPLANATION (no caller) | No (task unused) | PARTIALLY VERIFIED: deterministic only, human approval required |
| Decision | packages/decision, decision-intelligence (`validateSignal`), research synthesis, decision card; AI task DECISION_EXPLANATION (no caller) | No | VERIFIED (code); the AI part is names only |
| Data | instrument-verification-v1, market-calendar-v1, Kite, Dhan and FRED experts, snapshot generations, data quality; exporters for calendar, macro, constituents and sentiment | No | PARTIALLY VERIFIED: 4 exporters NOT IMPLEMENTED |
| Research | 13 research agents + synthesis + opportunity research; AI research-synthesis, challenger and options-explanation | Agents no; AI yes (off) | VERIFIED (code); production UNVERIFIED |
| Audience / source intelligence | Source intelligence (trust tiers, scorecards; `packages/signals` intelligence and channelHealth; decision-intelligence sourceReliability); signal-integrity-v1 | No | Source intelligence PARTIALLY VERIFIED; **"audience" NOT IMPLEMENTED** |
| Content / analysis | news-sentiment-v1, ledger news, channel news export, webintel; AI news-classification, news-summary and sentiment | AI tasks only | PARTIALLY VERIFIED (AI off; sentiment source missing) |
| Creative / AI provider | OpenRouter gateway (single provider), openrouter-expert, ai-routing-expert | yes | AI provider VERIFIED (code); **creative generation NOT IMPLEMENTED** |
| Analytics | packages/outcomes (agent analytics 15E, calibration, funnel, decision quality, drift), `/performance`, `/insights`, AI spend analytics; `packages/analytics` is empty | No | PARTIALLY VERIFIED; `packages/analytics` REDUNDANT |
| Optimization | quant parameter selection on training splits, `quant-learning-v1` proposals (never auto-applied); AI route recommendations | No | PARTIALLY VERIFIED: no autonomous optimiser, by design |
| Risk-related | packages/risk, planning (sizing, stress), options-risk-v1, liquidity-v1, independent-challenger-v1, emergency and management policies | No | VERIFIED (code); no LLM touches risk (VERIFIED) |
| Monitoring | packages/alerting, agent observability logs, security monitor, outcome drift, AI model health, Integration Experts | Experts only | PARTIALLY VERIFIED |
| Relationship / CRM | (D51 trader management is user administration, not CRM) | n/a | **NOT IMPLEMENTED** |

---

## 11. Agents that are only names on a dashboard

| Name | Where shown | Why it is only a name |
|---|---|---|
| All 10 TWINS AI agents + 15 task routes | `/admin/ai` (Routing, Agents budget rows, Try agent) | 0 of 15 routes enabled (3 Dec doc). Every run ends `BLOCKED TASK_NOT_ENABLED`. |
| telegram-extraction, signal-classification | `/admin/ai` | Cannot be enabled (Telegram gate) |
| EVENT_EXTRACTION, MARKET_COMMENTARY, STRATEGY_EXPLANATION, DECISION_EXPLANATION | `/admin/ai` Routing and spend filters | No product caller and no recommended family |
| `internal` budget row | `/admin/ai` Agents | No caller uses it |
| openai-expert, anthropic-expert | `/admin/experts`, ExpertCentre | Retired providers |
| upstox-expert, notification-expert | same | NOT_IMPLEMENTED placeholders (honestly labelled) |
| market-calendar, macro-global, index-constituent, historical-pattern (and news-sentiment unless ledger-sourced) | `/research` registry, ResearchSummary | They run and are recorded, but no source exists on the VPS, so they are always UNAVAILABLE (honestly labelled "advisory until sourced") |
| agent-debate-v1 | not shown | Code only, never called |

---

## 12. What is missing (prioritised; recommendations only, no change made)

1. **The main session should run section 8's SQL** once the CrowdSec ban on the audit host's IP has expired or been lifted (operator action). Without it, nothing in Q13 can be marked VERIFIED.
2. **Make the absence visible:** the research pipeline shows no failure when the feed is stale (the scan is FAILED and no package is made). Surface "last research package age" and "scan FAILED NO_USABLE_DATA streak" on `/research` and in alerting.
3. **Sources for the five D18-advisory agents:** exporters are NOT IMPLEMENTED (calendar, macro, constituents, sentiment, historical patterns). FRED data and the news ledger already exist and could feed macro-global and news-sentiment.
4. **Prune or wire the AI surface:** decide on the four uncalled task categories, the `internal` budget row, the openai and anthropic experts, `debate.ts`, and the empty `packages/analytics`. Fix the stale text in the experts registry and in `createDefaultRegistry()`.
5. **Real-boundary tests:** add a recorded (sanitised) real Kite snapshot fixture through the agents, and an opt-in, budget-capped live OpenRouter smoke test for one task. Today every test is synthetic.
6. **Owner decisions pending:** T1 (Telegram AI terms), enabling any route with approved models and a budget, and wiring `regime` into the evaluation, decision and management cycles (currently `null`).
