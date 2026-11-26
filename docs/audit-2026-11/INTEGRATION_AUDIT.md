# Integration audit (Stage 10: control plane, providers, AI governance, experts, marketplace)

## 1. Control plane (10.0–10.2, 10.9)

Strengths confirmed in code: per-user instances with five independent lifecycle dimensions (config, auth, connectivity, ingestion, quality) plus admin enable; a credential can be stored only when the key ring is configured; enable requires a passed test; expired credentials disable the connection; every change audited; failure guide (10.9) explains temporary vs blocked vs review and whether retry is safe.

Findings: INT-01 (P2) the SIMULATED test provider is enabled only by `TWINS_INTEGRATIONS_TEST_PROVIDER=true` (demo); confirm it is unset in staging env (it is absent from the example, which is correct). INT-02 (P3) key-ring rotation exists (`key_id` per envelope) but no re-encryption tool exists for rotating an old key out; recommend a `scripts/ops/rewrap-secrets.ts` under the owner role.

## 2. Provider matrix (verification level, 2026-11-14)

| Provider | Adapter | Test endpoint | Fake-provider tests | Real evidence | Level | Blocker |
|---|---|---|---|---|---|---|
| Kite | hub adapter + legacy exporter | `/quote` NIFTY 50 | yes | two bounded exporter runs 2026-11-05 (not the hub adapter) | L2 (hub) | credentials, daily token flow |
| Dhan | hub adapter | `/v2/profile` | yes | none | L2 | credentials |
| Upstox | none | — | — | — | L0 | not implemented (expert says so) |
| Apify | hub adapter + budgets | `/users/me` | yes (budget races, uncertain starts) | none | L2 | token; paid runs need authorisation |
| News/RSS | hub adapter | approved feed fetch | yes (parser, SSRF) | none | L2 | an approved feed |
| GDELT | legacy exporter | — | parser tests | one real article list 2026-11-05; timelines 429 | L2 | provider throttling |
| Telegram bot webhook | hub adapter | `getMe` | yes (secret, replay) | none through hub | L2 | bot token, public base URL |
| Telegram user capture | TDLib client | — | python tests | real channel data on staging (historical) | L2 | F-012/F-020 governance |
| FRED | hub adapter + exporter | series metadata | yes (missing values) | reachability HTTP 400 2026-11-06 | L2 | key |
| OpenAI / Anthropic / OpenRouter | hub adapters | `GET /models` | yes (routing, budgets, uncertain) | none | L2 | keys, billing authorisation |
| Alert relay | service | — | unit | none configured | L2 | destination |

Rule observed everywhere: a fake-provider pass is reported as platform behaviour, never as provider behaviour. This audit found no place where a fixture is promoted to LIVE.

## 3. AI governance (10.6) and experts (10.7)

Confirmed: models must be admin-approved, listed and priced before routing; the worst case of every usable candidate is reserved atomically (advisory lock) before any call; an uncertain call (timeout/network/5xx) stays counted at worst case; outputs are schema-guarded per task and labelled AI_DERIVED; provenance includes prompt id/version/sha; experts have 17 read-only tools, redaction, and reject answers citing unsupplied evidence or overclaiming confidence.

Findings: INT-03 (P2) uncertain AI spend is never reconciled against the provider's invoice (no billing API integration); the budget therefore drifts conservative, which is safe but can block users; recommend a monthly admin reconciliation screen that lets an admin settle UNCERTAIN reservations from the invoice. INT-04 (P3) prompt-injection regression corpus (SEC-07). INT-05 (P3) `twins_ai_platform_breakdown` is callable by any bound user (per-model totals, no per-user rows) — acceptable, document as intended.

## 4. News, Apify, Telegram, FRED (10.4–10.5)

Confirmed: UNKNOWN licence is not approval; paid actor runs need admin-approved frozen input and caps; a run row exists before any external call under an idempotency key; only provable non-starts release a reservation; platform budget sums are computed by the budget door role; feed URLs pass SSRF rules; webhook acknowledges only after durable intake; FRED "." stays MISSING.

Findings: INT-06 (P2) no scheduler for collection (MANUAL trigger only; SCHEDULE reserved) — a product gap, not a defect. INT-07 (P3) GDELT remains on the legacy exporter outside the hub.

## 5. Marketplace (10.8–10.9)

Confirmed on real Docker: digest verification, archive inspection (traversal, links, devices, set-id, native binaries, unexpected executables, manifest equality, pinned deps), staging through a no-network container with per-file re-verification, inspect-before-start policy, hostile behaviours contained (12), lease-based crash recovery with reconciliation (13), runner as the only Docker holder under the system role.

Findings: INT-08 (P2) rootless/gVisor not exercised (SEC-06). INT-09 (P2) one runtime image (alpine sh/awk); Python/Node modules remain BLOCKED until an image is approved and loaded — correct, but the catalogue's real candidates are all BLOCKED/REJECTED, so the marketplace has no third-party value yet. INT-10 (P3) the catalogue is static TypeScript; adding a module is a code change (acceptable for a reviewed marketplace; document it).

## 6. Operational gaps for staging (from the release candidate review)

* R-01: Stage 10 variables (`TWINS_SECRET_KEYS`, budgets, webhook base) and a runner service are absent from staging compose/env.
* R-02: no frontend hosting path.
* The runner needs `REDIS_URL` because of the shared config loader although it does not use Redis (documented in 10.10; a small refactor of `loadConfig` would remove the coupling — P3).

## 7. Recommendations (priority, dependency)

1. (P1, external) Staging enablement in this order: key ring → Kite hub adapter with a token → one RSS feed → FRED → one AI model under budget; each step produces a "real evidence" row in the matrix above.
2. (P2) Collection scheduler for news/FRED with the existing idempotent run keys.
3. (P2) Uncertain-spend reconciliation screen (AI and Apify).
4. (P2) Rootless/runsc evaluation for the runner host.
5. (P3) Key re-wrap tool; config-loader decoupling for the runner; GDELT onto the hub.
