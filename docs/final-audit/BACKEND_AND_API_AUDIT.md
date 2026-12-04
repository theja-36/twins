# TWINS backend and API audit

Date: 4 Dec 2026. Branch `feat/final-audit-ui` at `2cde28e`, worktree `.claude/worktrees/p5-step37`. Read-only audit; nothing was changed, restarted or deployed.

**Production access: BLOCKED.** From the audit host, SSH to 168.231.114.40 timed out on port 22, ICMP and IPv6 failed, and the coordinator then reported that the attempts had got this host's IP banned by the VPS's CrowdSec. All SSH stopped there. The Hostinger API (read-only `vps_virtual-machines_list`) shows the VM `running`, with no Hostinger firewall group. https://twins.theja.tech/login answered 200 through Cloudflare. **Every production item below (worker/scheduler logs, Redis/BullMQ state, VPS env names) is BLOCKED: VPS unreachable from audit host; to be verified by the main session.**

Status words: VERIFIED, PARTIALLY VERIFIED, UNVERIFIED, NOT IMPLEMENTED, BLOCKED, BROKEN, REDUNDANT.

## 1. Method (how the route inventory was produced)

- **Runtime enumeration (VERIFIED):** a scratch script outside the repo built the real `buildApp()` (`apps/api/src/index.ts:314`) with fake queue/DB endpoints that never connect. The optional route switches were turned on: `TWINS_ADMIN_API_KEY` (40 chars), capture token set, `TWINS_TRADER_BOT=off`. A module resolve hook wrapped `fastify` so that an `onRoute` hook recorded every route and its stack. **Result: 363 routes (213 GET, 150 POST), excluding HEAD and OPTIONS.** The handler `file:line` is the registration call inside each `register*` function.
- **Catalogue join:** `packages/api-contracts/src/catalogue.ts` `BROWSER_ROUTES` has 320 entries, and **all 320 are registered**. 43 registered routes are not in the catalogue.
- **BFF relay:** `frontend/src/bff/allowlist.ts` relays catalogue GETs with scope PRIVATE/SHARED/ADMIN_ROLE (180 routes), plus the POSTs whose ids are in `WRITE_ROUTE_IDS` (124 ids, all matched). PUBLIC and SESSION auth routes go through `frontend/src/app/api/auth/**/route.ts` (14).
- **UI callers:** string and template literals were taken from the 56 frontend files that call `apiFetch`/`getSessionRoute`/`*Post`, with `${…}` expanded and helper bases resolved. They were matched to each route, and all residual non-matches were checked by hand with grep. Script callers came from grep over `scripts/ services/ infrastructure/ tools/`.
- **Guard check (VERIFIED for 198 routes):** for every route whose source line names a permission string, that string was compared with the catalogue permission: **0 mismatches**. ADMIN_ROLE routes use wrapper guards (`requireAdmin(await requireSession(...))`, `admin(p)`, `superAdmin(p)`). A scripted check of all 25 `/admin/*` routes in `traderApi.ts` found an admin guard in every handler (22 `admin(p)`, 3 `superAdmin(p)`). Other admin wrappers were spot-checked only (PARTIALLY VERIFIED).

## 2. Architecture (VERIFIED from source)

| Component | Entry | Size | Role |
|---|---|---|---|
| `apps/api` (Fastify 5) | `src/index.ts` (1044 lines, one `buildApp`) | 128 non-test files, ~14.3k lines | HTTP API, auth/sessions, rate limiting (Redis or in-process), intake outbox, **plus in-process timers**: RSS feed schedule (`TWINS_NEWS_FEED_SCHEDULE`), owner Kite feed schedule (`TWINS_OWNER_FEED_SCHEDULE`), trader Telegram bot supervisor (`TWINS_TRADER_BOT`), broker callback receiver |
| `services/worker` | `src/index.ts` (1369 lines) | 19 files | BullMQ consumers `signal_queue`, `market_queue`, `opportunity_queue`, `web_crawl_queue` + 12 `setInterval` loops (pipeline, management, outcome_learning, option_snapshots, quant_learning, quant_backtests, telegram_follow_ups, counterfactuals, telegram_candidates, security monitor, paper loop, web-crawl reoffer) |
| `services/scheduler` | `src/index.ts` (294 lines), node-cron + durable slots | 5 files | `market_bars_enqueue` (provider job; off when `TWINS_SCHEDULER_PROVIDER_JOBS=off`), `risk_decision_expiry`, `circuit_breaker_evaluation`, `opportunity_cycle_enqueue` (`TWINS_OPPORTUNITY_ENABLED`), `ops_alert_evaluation`, `ops_retention_prune`, heartbeat, 10-min catch-up |
| `services/approval-bot` | `src/index.ts` | 10 files | Telegram approval cards (`TWINS_BOT_*`, own pg pool). **Only in `infrastructure/staging/docker-compose.staging.yml`; absent from the VPS and production compose files.** |
| `services/telegram-capture` | Python `main.py` + `twins_capture/` | TDLib | User-API capture → `POST /internal/ingest/telegram-user`; control channel `GET /internal/capture/tasks`, `POST /internal/capture/results` (`twins_capture/control.py:28-29`); VPS compose profile `capture` |
| `apps/web` | `src/server.ts` | 3 files | Legacy local options viewer (`npm run options:viewer`), superseded by `frontend/` (Next.js, outside the workspaces) |
| `packages/*` (32) + `adapters/*` (5) | | | Domain libraries; `@twins/database` (96 files) is imported by 19 workspaces |

VPS compose (`infrastructure/vps-hostinger/docker-compose.vps.yml`) services: redis, api, worker, web, alert-relay (always on); scheduler (profile `scheduler`); capture + capture-egress (`capture`); backup (`backup`); migrate/roles (`migrate`); audit-verify/ops (`ops`); ledger-export (`ledger-export`); init-volumes (`init`).

Auth model (VERIFIED in source): there are five guard families.
1. **Session + permission:** `requireSession`, then a permission string; 198 routes.
2. **Admin session:** `requireAdmin`/`superAdmin`; 102 catalogue ADMIN_ROLE routes, plus 2 non-catalogue routes.
3. **Shared service bearer key** `TWINS_API_KEY`, `checkBearerToken` (`index.ts:477`); 31 platform routes.
4. **Separate admin bearer** `TWINS_ADMIN_API_KEY`; only `POST /admin/paper/switch`, and only registered when the key is ≥32 characters and differs from the API key (`index.ts:557`).
5. **Machine secrets:** the Telegram webhook secret (verified in `onRequest`); per-connection webhook refs; the capture ingest token (routes only exist when `TWINS_CAPTURE_INGEST_TOKEN` is set, `index.ts:690`).

`/health` and `/health/ready` are unauthenticated.

## 3. API inventory

Legend in the full list: R = relayed by the BFF, A = auth route via the Next `app/api/auth/*` handlers, N = not relayed / not in the catalogue; U = a UI caller was found, `-` = none.

| Module (apps/api/src/) | Routes | Guard (catalogue scope / permission) | BFF relay | UI caller found |
|---|---|---|---|---|
| traderApi.ts | 27 (12 GET / 15 POST) | ADMIN_ROLE x25, PRIVATE:risk-policy:read x1, PRIVATE:decisions:read x1 | relayed GET x12, relayed POST x15 | 27/27 |
| userApi.ts | 53 (32 GET / 21 POST) | PRIVATE:analytics:read x12, PRIVATE:decisions:read x9, PRIVATE:decisions:approve x9, PRIVATE:orders:write x4 ... | relayed GET x32, relayed POST x19, NOT relayed (POST not in WRITE_ROUTE_IDS) x2 | 50/53 |
| intelligenceApi.ts | 5 (4 GET / 1 POST) | non-catalogue x3, SHARED:signals:read x1, SHARED:strategies:read x1 | relayed GET x2, not in catalogue x3 | 2/5 |
| opportunityApi.ts | 3 (3 GET / 0 POST) | SHARED:opportunities:read x3 | relayed GET x3 | 3/3 |
| marketRegime.ts | 4 (4 GET / 0 POST) | PRIVATE:quant:read x4 | relayed GET x4 | 4/4 |
| scanNowApi.ts | 1 (0 GET / 1 POST) | PRIVATE:quant:write x1 | relayed POST x1 | 1/1 |
| contractChoiceApi.ts | 2 (1 GET / 1 POST) | PRIVATE:quant:read x1, PRIVATE:quant:write x1 | relayed GET x1, relayed POST x1 | 2/2 |
| adminIdeaApi.ts | 1 (0 GET / 1 POST) | ADMIN_ROLE x1 | relayed POST x1 | 1/1 |
| adminReviewApi.ts | 2 (1 GET / 1 POST) | ADMIN_ROLE x2 | relayed GET x1, relayed POST x1 | 2/2 |
| researchApi.ts | 3 (3 GET / 0 POST) | SHARED:research:read x3 | relayed GET x3 | 2/3 |
| telegramIntelApi.ts | 9 (9 GET / 0 POST) | SHARED:strategies:read x3, SHARED:channels:read x2, SHARED:signals:read x2, SHARED:opportunities:read x2 | relayed GET x9 | 8/9 |
| riskApi.ts | 6 (4 GET / 2 POST) | non-catalogue x6 | not in catalogue x6 | 0/6 |
| agentsApi.ts | 2 (2 GET / 0 POST) | non-catalogue x2 | not in catalogue x2 | 0/2 |
| notificationsApi.ts | 1 (1 GET / 0 POST) | non-catalogue x1 | not in catalogue x1 | 0/1 |
| systemApi.ts | 1 (1 GET / 0 POST) | non-catalogue x1 | not in catalogue x1 | 0/1 |
| openapi.ts | 1 (1 GET / 0 POST) | non-catalogue x1 | not in catalogue x1 | 0/1 |
| liveApi.ts | 7 (7 GET / 0 POST) | non-catalogue x7 | not in catalogue x7 | 0/7 |
| adminApi.ts | 1 (0 GET / 1 POST) | non-catalogue x1 | not in catalogue x1 | 0/1 |
| paperApi.ts | 6 (6 GET / 0 POST) | non-catalogue x6 | not in catalogue x6 | 0/6 |
| integrationsApi.ts | 21 (7 GET / 14 POST) | PRIVATE:integrations:configure x8, PRIVATE:integrations:read x7, PRIVATE:integrations:credentials x6 | relayed GET x7, relayed POST x14 | 20/21 |
| newsSourcesApi.ts | 15 (9 GET / 6 POST) | PRIVATE:integrations:configure x7, PRIVATE:integrations:read x5, ADMIN_ROLE x3 | relayed GET x9, relayed POST x6 | 15/15 |
| webIntelApi.ts | 19 (9 GET / 10 POST) | PRIVATE:integrations:configure x8, PRIVATE:integrations:read x6, ADMIN_ROLE x5 | relayed GET x9, relayed POST x10 | 19/19 |
| telegramChannelsApi.ts | 7 (3 GET / 4 POST) | PRIVATE:integrations:configure x4, PRIVATE:integrations:read x3 | relayed GET x3, relayed POST x4 | 7/7 |
| providerPanelsApi.ts | 10 (6 GET / 4 POST) | PRIVATE:integrations:read x6, PRIVATE:integrations:configure x3, non-catalogue x1 | relayed GET x6, relayed POST x3, not in catalogue x1 | 9/10 |
| aiApi.ts | 31 (17 GET / 14 POST) | ADMIN_ROLE x25, PRIVATE:integrations:read x4, PRIVATE:integrations:configure x2 | relayed GET x17, relayed POST x14 | 31/31 |
| expertsApi.ts | 6 (4 GET / 2 POST) | PRIVATE:integrations:read x3, ADMIN_ROLE x2, PRIVATE:integrations:configure x1 | relayed GET x4, relayed POST x2 | 6/6 |
| marketplaceApi.ts | 9 (4 GET / 5 POST) | PRIVATE:integrations:configure x4, PRIVATE:integrations:read x3, ADMIN_ROLE x2 | relayed GET x4, relayed POST x5 | 9/9 |
| quantApi.ts | 44 (24 GET / 20 POST) | PRIVATE:quant:read x23, PRIVATE:quant:write x19, ADMIN_ROLE x2 | relayed GET x24, relayed POST x20 | 42/44 |
| providerStatus.ts | 1 (1 GET / 0 POST) | SHARED:market:read x1 | relayed GET x1 | 1/1 |
| index.ts | 6 (5 GET / 1 POST) | non-catalogue x6 | not in catalogue x6 | 0/6 |
| readiness.ts | 1 (1 GET / 0 POST) | non-catalogue x1 | not in catalogue x1 | 0/1 |
| authApi.ts | 26 (9 GET / 17 POST) | PUBLIC x10, ADMIN_ROLE x8, non-catalogue x4, SESSION x4 | not in catalogue x4, auth route (PUBLIC) x10, auth route (SESSION) x4, relayed GET x7, relayed POST x1 | 23/26 |
| opsApi.ts | 16 (15 GET / 1 POST) | ADMIN_ROLE x16 | relayed GET x15, relayed POST x1 | 16/16 |
| messageLabelsApi.ts | 5 (3 GET / 2 POST) | ADMIN_ROLE x5 | relayed GET x3, relayed POST x2 | 5/5 |
| emergencyPolicyApi.ts | 2 (1 GET / 1 POST) | ADMIN_ROLE x2 | relayed GET x1, relayed POST x1 | 2/2 |
| managementPolicyApi.ts | 2 (1 GET / 1 POST) | ADMIN_ROLE x2 | relayed GET x1, relayed POST x1 | 2/2 |
| autoReleaseApi.ts | 2 (1 GET / 1 POST) | ADMIN_ROLE x2 | relayed GET x1, relayed POST x1 | 2/2 |
| tradingModeApi.ts | 2 (1 GET / 1 POST) | PRIVATE:capital:read x1, PRIVATE:settings:write x1 | relayed GET x1, relayed POST x1 | 2/2 |
| internalIngest.ts | 1 (0 GET / 1 POST) | non-catalogue x1 | not in catalogue x1 | 0/1 |
| internalCapture.ts | 2 (1 GET / 1 POST) | non-catalogue x2 | not in catalogue x2 | 0/2 |

### Full route list (method path @line; R=relayed by BFF, A=auth BFF route, N=not relayed/not in catalogue, U=UI caller found)

- **traderApi.ts**: GET /admin/traders @99 [RU]; POST /admin/traders/:id/active @100 [RU]; GET /admin/traders/:id/policy @107 [RU]; POST /admin/traders/:id/policy @108 [RU]; GET /admin/distributions @117 [RU]; POST /admin/distribution/reassign @131 [RU]; GET /admin/distribution/reassignments @143 [RU]; GET /admin/trader-groups @148 [RU]; POST /admin/trader-groups @149 [RU]; POST /admin/trader-groups/:id/members @156 [RU]; POST /admin/trader-groups/:id/policy @163 [RU]; GET /admin/account-requests @188 [RU]; POST /admin/account-requests/:id/approve @189 [RU]; POST /admin/account-requests/:id/reject @197 [RU]; POST /admin/traders/:id/access-code @206 [RU]; POST /admin/traders @222 [RU]; POST /admin/traders/:id/access-code/revoke @245 [RU]; POST /admin/traders/:id/disable @254 [RU]; POST /admin/traders/:id/profile @264 [RU]; GET /admin/traders/:id/activity @272 [RU]; GET /admin/traders/:id/portfolio @278 [RU]; GET /admin/trader-activity @283 [RU]; GET /admin/administrators @300 [RU]; POST /admin/administrators/invitations @301 [RU]; POST /admin/invitations/:id/revoke @309 [RU]; GET /trader/policy @312 [RU]; GET /signals @313 [RU]
- **userApi.ts**: GET /accounts @98 [RU]; POST /accounts @100 [RU]; GET /capital/profile @106 [RU]; GET /risk/policy @112 [RU]; POST /capital/profile @123 [RU]; POST /risk/policy @130 [RU]; GET /portfolio @143 [RU]; GET /risk/controls @153 [RU]; GET /risk/stress @171 [RU]; GET /decisions @185 [RU]; GET /decisions/:id @191 [RU]; GET /approvals @197 [RU]; GET /auto-execution @204 [RU]; POST /auto-execution @209 [RU]; GET /telegram-link @218 [RU]; POST /telegram-link/code @223 [RU]; POST /telegram-link/unlink @229 [RU]; POST /decisions/:id/approve @238 [RU]; POST /decisions/:id/reject @238 [RU]; POST /decisions/:id/cancel @239 [RU]; POST /decisions/:id/execute @247 [RU]; POST /execution/positions/:id/exit @271 [RU]; POST /execution/positions/:id/stop @276 [RU]; POST /execution/orders/:id/cancel @280 [RU]; GET /decisions/:id/execution-preview @284 [RU]; GET /decisions/:id/comparables @290 [RU]; POST /decisions/:id/watch @302 [N-]; POST /decisions/:id/unwatch @302 [N-]; GET /alerts/read-marker @306 [RU]; POST /alerts/read-marker @307 [RU]; GET /inbox @333 [RU]; GET /inbox/:id @338 [R-]; POST /inbox/:id/viewed @344 [RU]; POST /inbox/:id/acknowledged @345 [RU]; POST /inbox/:id/approve @352 [RU]; POST /inbox/:id/reject @353 [RU]; POST /inbox/links/redeem @354 [RU]; GET /execution/orders @363 [RU]; GET /execution/orders/:id/fills @368 [RU]; GET /execution/positions @369 [RU]; GET /execution/positions/:id/events @375 [RU]; GET /analytics/overview @383 [RU]; GET /analytics/strategies @383 [RU]; GET /analytics/channels @383 [RU]; GET /analytics/independent @383 [RU]; GET /analytics/agents @383 [RU]; GET /analytics/decisions @383 [RU]; GET /analytics/drift @383 [RU]; GET /analytics/data-quality @383 [RU]; GET /analytics/calibration @383 [RU]; GET /analytics/outcomes @396 [RU]; GET /analytics/insights @403 [RU]; GET /counterfactuals @411 [RU]
- **intelligenceApi.ts**: GET /intelligence/claims/:id/historical-matches @116 [RU]; GET /intelligence/archive/channels @136 [RU]; GET /intelligence/source @67 [N-]; POST /intelligence/estimate @80 [N-]; GET /risk/decisions/:id/intelligence @92 [N-]
- **opportunityApi.ts**: GET /opportunities/candidates @40 [RU]; GET /opportunities/candidates/:id @47 [RU]; GET /opportunities/scans @56 [RU]
- **marketRegime.ts**: GET /quant/market-regime @54 [RU]; GET /quant/options-chain @57 [RU]; GET /quant/options-analytics @59 [RU]; GET /quant/options-term-structure @63 [RU]
- **scanNowApi.ts**: POST /opportunities/scans @48 [RU]
- **contractChoiceApi.ts**: GET /opportunities/candidates/:id/contracts @55 [RU]; POST /opportunities/candidates/:id/contract @60 [RU]
- **adminIdeaApi.ts**: POST /admin/opportunities/ideas @48 [RU]
- **adminReviewApi.ts**: GET /admin/opportunities/review-queue @43 [RU]; POST /admin/opportunities/:id/review @59 [RU]
- **researchApi.ts**: GET /research/candidates/:id/package @38 [RU]; GET /research/packages/:id @43 [R-]; GET /research/agents @51 [RU]
- **telegramIntelApi.ts**: GET /intelligence/channels @67 [RU]; GET /intelligence/channels/:id @68 [RU]; GET /intelligence/claims @73 [RU]; GET /intelligence/claims/:id @78 [R-]; GET /intelligence/candidates @79 [RU]; GET /intelligence/pipeline @85 [RU]; GET /intelligence/channels/:id/performance @89 [RU]; GET /intelligence/playbooks @102 [RU]; GET /intelligence/playbooks/:id @107 [RU]
- **riskApi.ts**: GET /risk/decisions/:id/approval-eligibility @31 [N-]; GET /risk/decisions/:id/summary @41 [N-]; GET /risk/decisions @52 [N-]; GET /risk/approvals @64 [N-]; POST /risk/decisions/:id/approval-card @76 [N-]; POST /risk/decisions/:id/approval @97 [N-]
- **agentsApi.ts**: GET /risk/decisions/:id/decision-card @17 [N-]; GET /agents/status @32 [N-]
- **notificationsApi.ts**: GET /notifications @41 [N-]
- **systemApi.ts**: GET /system/config @17 [N-]
- **openapi.ts**: GET /openapi.json @64 [N-]
- **liveApi.ts**: GET /intake/status @86 [N-]; GET /telegram/channels @111 [N-]; GET /telegram/claims @142 [N-]; GET /news/telegram @168 [N-]; GET /market/sources @176 [N-]; GET /market/snapshot @178 [N-]; GET /paper/readiness @180 [N-]
- **adminApi.ts**: POST /admin/paper/switch @16 [N-]
- **paperApi.ts**: GET /paper/status @19 [N-]; GET /paper/summary @27 [N-]; GET /paper/positions @28 [N-]; GET /paper/trades/:id/events @34 [N-]; GET /paper/outcomes @40 [N-]; GET /paper/outcomes/stats @46 [N-]
- **integrationsApi.ts**: GET /integrations/catalogue @34 [RU]; GET /integrations/instances @35 [RU]; GET /integrations/instances/:id @36 [R-]; GET /integrations/instances/:id/history @37 [RU]; GET /integrations/instances/:id/broker-account @39 [RU]; GET /integrations/readiness @41 [RU]; POST /integrations/market-feed/refresh @44 [RU]; POST /integrations/option-data/refresh @50 [RU]; GET /integrations/market-data/checks @54 [RU]; POST /integrations/market-data/checks @55 [RU]; POST /integrations/instances @57 [RU]; POST /integrations/instances/:id/config @64 [RU]; POST /integrations/instances/:id/credentials @65 [RU]; POST /integrations/instances/:id/credentials/revoke @69 [RU]; POST /integrations/instances/:id/test @70 [RU]; POST /integrations/instances/:id/login/start @72 [RU]; POST /integrations/instances/:id/login/complete @73 [RU]; POST /integrations/instances/:id/enable @74 [RU]; POST /integrations/instances/:id/disable @75 [RU]; POST /integrations/instances/:id/disconnect @76 [RU]; POST /integrations/instances/:id/reconnect @77 [RU]
- **newsSourcesApi.ts**: GET /news/sources @23 [RU]; GET /news/connections/:id/runs @24 [RU]; GET /news/connections/:id/errors @25 [RU]; GET /news/connections/:id/approvals @26 [RU]; GET /news/connections/:id/actor-store @28 [RU]; GET /news/connections/:id/actor-store/detail @29 [RU]; GET /news/connections/:id/approvals/:approvalId/evidence @31 [RU]; POST /news/connections/:id/collect @33 [RU]; POST /news/connections/:id/runs/:runId/refresh @34 [RU]; POST /news/connections/:id/licence-request @35 [RU]; POST /news/connections/:id/actor-request @36 [RU]; POST /news/connections/:id/approvals/:approvalId/revoke @41 [RU]; GET /admin/news-approvals @44 [RU]; POST /admin/news-approvals/:approvalId/decide @45 [RU]; GET /admin/web-terms/:approvalId/evidence @53 [RU]
- **webIntelApi.ts**: GET /web/sources @26 [RU]; GET /web/sources/:id @27 [RU]; GET /web/sources/:id/versions @28 [RU]; GET /web/sources/:id/jobs @29 [RU]; GET /web/jobs/:id @30 [RU]; GET /web/queue @31 [RU]; POST /web/sources/:id/preview @33 [RU]; POST /web/sources/:id/versions @34 [RU]; POST /web/sources/:id/versions/:versionId/decide @35 [RU]; POST /web/sources/:id/crawl @36 [RU]; POST /web/sources/:id/resume @37 [RU]; POST /web/jobs/:id/retry @38 [RU]; POST /web/jobs/:id/cancel @39 [RU]; POST /web/jobs/:id/replay @40 [RU]; GET /admin/web-governance @44 [RU]; POST /admin/web-governance @45 [RU]; GET /admin/web-rules @46 [RU]; POST /admin/web-rules/:versionId/decide @47 [RU]; GET /admin/web-terms/history @48 [RU]
- **telegramChannelsApi.ts**: GET /integrations/telegram/channels @149 [RU]; GET /integrations/telegram/channels/:id @150 [RU]; POST /integrations/telegram/channels @151 [RU]; POST /integrations/telegram/channels/:id/verify @152 [RU]; POST /integrations/telegram/channels/:id/state @153 [RU]; POST /integrations/telegram/channels/:id/backfill @154 [RU]; GET /integrations/monitoring @155 [RU]
- **providerPanelsApi.ts**: GET /telegram-connections/:id/status @22 [RU]; POST /telegram-connections/:id/webhook/register @23 [RU]; POST /telegram-connections/:id/webhook/remove @24 [RU]; GET /fred-connections/:id/search @26 [RU]; GET /fred-connections/:id/series @27 [RU]; GET /fred-connections/:id/observations @28 [RU]; GET /fred-connections/:id/runs @29 [RU]; GET /fred-connections/:id/errors @30 [RU]; POST /fred-connections/:id/collect @31 [RU]; POST /webhooks/telegram/c/:ref @36 [N-]
- **aiApi.ts**: GET /ai/models @26 [RU]; GET /ai/routes @27 [RU]; GET /ai/usage @28 [RU]; GET /ai/runs @29 [RU]; POST /ai/connections/:id/catalogue/refresh @30 [RU]; POST /ai/run @31 [RU]; GET /admin/ai/models @36 [RU]; GET /admin/ai/routes @37 [RU]; GET /admin/ai/usage @38 [RU]; POST /admin/ai/models/approval @39 [RU]; POST /admin/ai/models/price @40 [RU]; GET /admin/ai/overview @42 [RU]; GET /admin/ai/policy @43 [RU]; POST /admin/ai/policy @44 [RU]; POST /admin/ai/pause @46 [RU]; POST /admin/ai/override @47 [RU]; GET /admin/ai/agent-budgets @48 [RU]; POST /admin/ai/agent-budgets @49 [RU]; GET /admin/ai/history @50 [RU]; POST /admin/ai/reconcile @51 [RU]; POST /admin/ai/catalogue/refresh @52 [RU]; POST /admin/ai/gateway/check-key @53 [RU]; GET /admin/ai/health @54 [RU]; GET /admin/ai/recommendations @55 [RU]; POST /admin/ai/routes/apply-recommended @56 [RU]; GET /admin/ai/analytics @57 [RU]; GET /admin/ai/requests @58 [RU]; GET /admin/ai/runs @59 [RU]; GET /admin/ai/agents @60 [RU]; POST /admin/ai/agents/run @61 [RU]; POST /admin/ai/routes @66 [RU]
- **expertsApi.ts**: GET /experts @20 [RU]; GET /experts/context @21 [RU]; GET /experts/diagnoses @22 [RU]; POST /experts/diagnose @23 [RU]; GET /admin/experts @26 [RU]; POST /admin/experts/settings @27 [RU]
- **marketplaceApi.ts**: GET /marketplace/modules @23 [RU]; GET /marketplace/installations/:id @24 [RU]; GET /marketplace/jobs/:id @25 [RU]; POST /marketplace/installations @26 [RU]; POST /marketplace/installations/:id/state @27 [RU]; POST /marketplace/jobs/:id/cancel @28 [RU]; POST /marketplace/installations/:id/jobs @29 [RU]; GET /admin/marketplace @32 [RU]; POST /admin/marketplace/decisions @33 [RU]
- **quantApi.ts**: GET /quant/overview @133 [RU]; GET /quant/datasets @134 [RU]; GET /quant/datasets/:id @135 [R-]; POST /quant/datasets @137 [RU]; GET /quant/strategies @138 [RU]; GET /quant/strategies/:id @139 [RU]; POST /quant/strategies @140 [RU]; POST /quant/strategies/:id/versions @141 [RU]; POST /quant/strategies/:id/transition @142 [RU]; GET /quant/configs @143 [R-]; GET /quant/runs @144 [RU]; GET /quant/runs/:id @145 [RU]; GET /quant/runs/:id/chart @146 [RU]; GET /quant/runs/:id/trades @147 [RU]; POST /quant/runs @148 [RU]; POST /quant/runs/:id/cancel @149 [RU]; GET /quant/signal-sets @155 [RU]; GET /quant/signal-sets/:id @156 [RU]; GET /quant/signal-sets/:id/signals @157 [RU]; POST /quant/signal-sets @159 [RU]; GET /quant/signal-sets/:id/reviews @161 [RU]; POST /quant/signal-sets/:id/reviews @162 [RU]; POST /quant/signal-sets/:id/replay @163 [RU]; GET /quant/runs/:id/outcomes @164 [RU]; GET /quant/runs/:id/sensitivity @165 [RU]; GET /quant/data-centre @166 [RU]; POST /quant/datasets/csv @167 [RU]; POST /quant/datasets/provider @168 [RU]; POST /quant/instruments @169 [RU]; POST /quant/fees @170 [RU]; POST /quant/options @171 [RU]; GET /quant/options/coverage @172 [RU]; GET /quant/opportunity-links @173 [RU]; GET /quant/learning @174 [RU]; GET /quant/learning/strategies/:id @175 [RU]; POST /quant/learning/findings/:id/review @176 [RU]; POST /quant/strategies/:id/rollback @177 [RU]; GET /quant/knowledge @181 [RU]; GET /quant/knowledge/:id @182 [RU]; POST /quant/knowledge @183 [RU]; POST /quant/knowledge/:id/publish @184 [RU]; POST /quant/knowledge/:id/withdraw @185 [RU]; GET /admin/quant/platform @189 [RU]; POST /admin/quant/platform @193 [RU]
- **providerStatus.ts**: GET /data-providers @75 [RU]
- **index.ts**: GET /health @634 [N-]; GET /health/status @664 [N-]; GET /metrics @680 [N-]; POST /webhooks/telegram @730 [N-]; GET /signals/:id/validation @861 [N-]; GET /options-claims/:messageId @943 [N-]
- **readiness.ts**: GET /health/ready @62 [N-]
- **authApi.ts**: POST /auth/register @43 [N-]; POST /auth/login @48 [AU]; POST /auth/logout @53 [AU]; GET /auth/me @54 [AU]; GET /auth/capabilities @58 [AU]; POST /auth/setup @59 [AU]; POST /auth/trader-login @65 [AU]; POST /auth/account-requests/trader @72 [AU]; POST /auth/account-requests/admin @77 [AU]; POST /auth/account-requests/admin/:id/verify @82 [AU]; POST /auth/account-requests/admin/:id/resend @89 [AU]; POST /auth/password/forgot @95 [AU]; POST /auth/password/reset @100 [AU]; POST /auth/sessions/revoke-others @105 [AU]; POST /auth/change-password @106 [AU]; GET /admin/users @118 [RU]; GET /admin/system @119 [RU]; GET /admin/notifications @121 [RU]; GET /admin/observability @122 [RU]; GET /admin/audit @123 [RU]; GET /admin/data-sources @124 [RU]; GET /admin/data-quality @125 [RU]; POST /admin/users @127 [NU]; POST /admin/users/:id/role @134 [N-]; POST /admin/users/:id/sessions/revoke @142 [RU]; POST /admin/users/:id/active @147 [N-]
- **opsApi.ts**: GET /admin/operations/api @223 [RU]; GET /admin/operations/database @224 [RU]; GET /admin/operations/redis @225 [RU]; GET /admin/operations/workers @226 [RU]; GET /admin/operations/scheduler @227 [RU]; GET /admin/operations/providers @228 [RU]; GET /admin/operations/budgets @234 [RU]; GET /admin/operations/reservations @238 [RU]; GET /admin/operations/reconciliations @239 [RU]; GET /admin/operations/alerts @240 [RU]; GET /admin/operations/backups @241 [RU]; GET /admin/operations/canary @242 [RU]; GET /admin/operations/capture @243 [RU]; GET /admin/operations/audit @244 [RU]; GET /admin/operations/overview @246 [RU]; POST /admin/operations/reservations/reconcile @269 [RU]
- **messageLabelsApi.ts**: GET /admin/message-labels @36 [RU]; POST /admin/message-labels/samples @41 [RU]; GET /admin/message-labels/samples/:id/next @56 [RU]; POST /admin/message-labels/samples/:id/labels @61 [RU]; GET /admin/message-labels/samples/:id/evaluation @70 [RU]
- **emergencyPolicyApi.ts**: GET /admin/emergency-policy @36 [RU]; POST /admin/emergency-policy @47 [RU]
- **managementPolicyApi.ts**: GET /admin/management-policy @30 [RU]; POST /admin/management-policy @39 [RU]
- **autoReleaseApi.ts**: GET /admin/auto-release @23 [RU]; POST /admin/auto-release @33 [RU]
- **tradingModeApi.ts**: GET /trading-mode @55 [RU]; POST /trading-mode @66 [RU]
- **internalIngest.ts**: POST /internal/ingest/telegram-user @116 [N-]
- **internalCapture.ts**: GET /internal/capture/tasks @38 [N-]; POST /internal/capture/results @50 [N-]

### 3.1 Non-catalogue routes (43): guard and caller

| Route(s) | Guard | Caller found | Status |
|---|---|---|---|
| `GET /health`, `GET /health/ready` (`index.ts:634`, `readiness.ts:62`) | none | compose healthchecks (`docker-compose.vps.yml`, `tools/local-persistent/twins-local.sh`) | VERIFIED (source) |
| `GET /health/status` (`index.ts:664`), `GET /metrics` (`index.ts:680`) | `TWINS_API_KEY` bearer | `infrastructure/staging/twins-health-check.sh`; no Prometheus scraper config found for `/metrics` | PARTIALLY VERIFIED |
| riskApi ×6 (`/risk/decisions*`, `/risk/approvals`, `POST …/approval-card`, `POST …/approval`), agentsApi ×2 (`/agents/status`, `/risk/decisions/:id/decision-card`), `/notifications`, `/system/config`, `/openapi.json`, liveApi ×7 (`/intake/status`, `/telegram/channels`, `/telegram/claims`, `/news/telegram`, `/market/sources`, `/market/snapshot`, `/paper/readiness`), paperApi ×6 (`/paper/*`), intelligenceApi ×3 (`/intelligence/source`, `POST /intelligence/estimate`, `/risk/decisions/:id/intelligence`), `/signals/:id/validation` (`index.ts:861`), `/options-claims/:messageId` (`index.ts:943`) | `TWINS_API_KEY` bearer (31 routes) | **No frontend caller.** Scripts: `scripts/ops/export-openapi.ts` (`/openapi.json`), `scripts/options-demo.ts` (`/options-claims`), `apps/web` viewer; the staging compose names some in comments. No script calls the six `riskApi` routes, `/paper/summary|positions|trades|outcomes*`, `/telegram/claims`, `/market/sources` or `/intelligence/*`. | Candidate unused (see B-02) |
| `POST /admin/paper/switch` (`adminApi.ts:16`) | `TWINS_ADMIN_API_KEY` bearer, conditionally registered | none in repo except docs/readiness text | UNVERIFIED use; BLOCKED whether the key is set on the VPS |
| `POST /webhooks/telegram` (`index.ts:730`), `POST /webhooks/telegram/c/:ref` (`providerPanelsApi.ts:36`) | webhook secret header / per-connection secret, checked in `onRequest` | Telegram Bot API (external); Caddy proposals route `/webhooks/telegram` | PARTIALLY VERIFIED |
| `POST /internal/ingest/telegram-user`, `GET /internal/capture/tasks`, `POST /internal/capture/results` | capture token; absent unless `TWINS_CAPTURE_INGEST_TOKEN` is set | `services/telegram-capture` (`control.py:28-29`, `ingest.py`) | VERIFIED caller exists; production use BLOCKED |
| `POST /auth/register` (`authApi.ts:43`) | public; refused unless `TWINS_REGISTRATION_OPEN=true` | none (the UI uses `/auth/account-requests/*`) | Candidate unused |
| `POST /admin/users` (`authApi.ts:127`) | admin session | `scripts/ops/local-persistent/account.ts:86` only; not in catalogue, so the UI cannot reach it | VERIFIED (script-only) |
| `POST /admin/users/:id/role`, `POST /admin/users/:id/active` (`authApi.ts:134,147`) | admin session | none | Candidate unused |

### 3.2 Catalogue routes with no UI caller (hand-verified by grep)

`GET /inbox/:id` (`userApi.ts:338`), `GET /research/packages/:id` (`researchApi.ts:43`), `GET /intelligence/claims/:id` (`telegramIntelApi.ts:78`), `GET /integrations/instances/:id` (`integrationsApi.ts:36`), `GET /quant/datasets/:id` (`quantApi.ts:135`), `GET /quant/configs` (`quantApi.ts:143`). These are relayed by the BFF, but no screen calls them.

`POST /decisions/:id/watch` and `POST /decisions/:id/unwatch` (`userApi.ts:302`; catalogue ids `decisions.watch`/`unwatch`) are in the catalogue but **not** in `WRITE_ROUTE_IDS`, so the BFF refuses them. The frontend's `ApprovalVerb` is `approve|reject|cancel` only (`frontend/src/api/approvalHooks.ts:10`). The feature is therefore unreachable from the browser.


## 4. Findings

| ID | Status | Finding | Evidence | Impact | Recommendation |
|---|---|---|---|---|---|
| B-01 | VERIFIED | The catalogue and the server agree. All 320 `BROWSER_ROUTES` are registered, and the 198 permission strings match the catalogue with no mismatch. The BFF has no generic proxy. | Runtime enumeration (§1); `frontend/src/bff/allowlist.ts:11-27,55-58` | A browser can reach only catalogued routes, and their permissions are consistent. | Keep the contract test, and add the runtime enumeration as a CI check. |
| B-02 | REDUNDANT (candidate) | The 31 shared-bearer "platform" routes (riskApi, paperApi, liveApi, agentsApi, intelligenceApi, notifications, system, openapi, signals validation, options-claims) have no frontend caller. Most have no script caller either. They duplicate session routes, for example `/paper/*` vs the session `/execution/*`/`/analytics/*`, and `/risk/decisions` vs `/decisions`. | §3.1; grep over `frontend/src scripts services tools` | 31 extra endpoints keep a second auth model (one shared secret) alive and open a second read path on `platformDb`. | Decide whether any operator tooling still needs them; if not, retire them behind one flag. Keep `/health*` and `/metrics`. |
| B-03 | BROKEN (feature unreachable) | `decisions.watch`/`unwatch` are implemented and catalogued but not relayed, and no UI calls them. | `userApi.ts:296-302`; `allowlist.ts:51` (ids absent) | Dead write path; the "watch a decision" capability is invisible to users. | Either add the ids to `WRITE_ROUTE_IDS` and build the UI, or remove the routes and catalogue entries. |
| B-04 | REDUNDANT (candidate) | Six relayed GETs have no UI caller: `/inbox/:id`, `/research/packages/:id`, `/intelligence/claims/:id`, `/integrations/instances/:id`, `/quant/datasets/:id`, `/quant/configs`. `POST /auth/register` and `POST /admin/users/:id/role|active` have no caller at all. | §3.2, §3.1 | Small extra attack surface and maintenance. | Mark them as API-only in the catalogue, or remove them. |
| B-05 | NOT IMPLEMENTED in deployment | The approval bot (`services/approval-bot`) appears only in the staging compose file. The VPS compose has no service for it. | `grep -c approval-bot infrastructure/vps-hostinger/docker-compose.vps.yml` = 0 | Telegram approval cards created by `POST /risk/decisions/:id/approval-card` are never delivered in production. | Confirm it is intentionally retired (the trader bot replaced it, `apps/api/src/traderBot.ts`); if so, archive the service. |
| B-06 | REDUNDANT | `@twins/ai` (`packages/ai`, 6 files incl. `gateway/`) is imported only by tests. The live AI gateway is `apps/api/src/ai/{gateway,openrouter,aiService}.ts`. | import scan (§5) | Two AI gateway implementations, which invites confusion and drift. | Delete `packages/ai`, or fold its tests into the API gateway. |
| B-07 | REDUNDANT | `@twins/adapter-broker` (ports + fake, "Phase 5 skeleton") is imported only by tests. | `adapters/broker/src/ports.ts:1-7` | Dead skeleton. | Keep it only if the broker read port is still planned; otherwise archive it. |
| B-08 | REDUNDANT | `apps/web` (Node viewer, `npm run options:viewer`) is superseded by `frontend/`. It forwards an owner bearer token to the platform routes. | `apps/web/src/server.ts:1-6`; root `package.json` scripts | A legacy UI with its own auth flow. | Remove it, together with the bearer routes it reads (B-02). |
| B-09 | VERIFIED | There are no circular dependencies between workspace packages. Every `@twins/*` import is declared. Six declared dependencies are unused: api→decision-intelligence, database→alerting, outcomes→agents, paper→runtime-state, quant→shared, webintel→types. | import scan over non-test `src/**` | Minor package hygiene. | Drop the unused declarations. |
| B-10 | Architectural inconsistency (VERIFIED) | Scheduled work runs in three places with three mechanisms: scheduler (node-cron, durable slots, catch-up), worker (12 bare `setInterval` loops with `workerProgress.tick`), and API (RSS feed schedule, owner Kite feed schedule, trader-bot supervisor, `index.ts:563-610`). | `services/scheduler/src/index.ts:136-269`; `services/worker/src/index.ts:1140-1313`; `apps/api/src/index.ts:567,596` | Only the scheduler's jobs get durable run history and MISSED detection (`ops_schedule_runs`). The API timers stop when the API is scaled or restarted, and running two API replicas would double-fire them. | Move the API timers into the scheduler; the API should serve HTTP only. |
| B-11 | Unnecessary complexity (VERIFIED) | `buildApp` is one 1044-line function, and the worker entry is 1369 lines of top-level side effects. Routes are registered through more than 10 different local helper shapes (`route`, `get/post` with permission, `app.route`, inline `app.get`). | file sizes; registration patterns | Hard to review, and it was impossible to list routes statically: runtime enumeration was needed. | Use one route-helper factory per guard family, and split `buildApp` into composition modules. |
| B-12 | VERIFIED | The BFF write allowlist is a single 124-id literal line. | `allowlist.ts:51` | Review diffs are unreadable, and an omitted id fails silently (B-03). | Derive it from a `relayed: true` flag on catalogue entries. |
| B-13 | BLOCKED | Worker and scheduler jobs actually running in production; event counts from `docker logs --since 24h`. | VPS unreachable from audit host | Unknown | To be verified by the main session (command in the task brief). |
| B-14 | BLOCKED | Redis/BullMQ queue state (`signal_queue`, `market_queue`, `opportunity_queue`, `web_crawl_queue`). | VPS unreachable | Unknown | Main session: `docker exec twins-redis redis-cli` with auth taken from a file inside the container (never printed); `LLEN`/`ZCARD` on `bull:<q>:{wait,active,failed,delayed}`. |
| B-15 | BLOCKED | Which TWINS_* variables are set in `twins-api`, `twins-worker` and `twins-scheduler`. | VPS unreachable | Unknown | Main session: `docker exec twins-api sh -c 'env \| cut -d= -f1 \| grep ^TWINS_ \| sort'` (names only); diff the result against §6. |
| B-16 | PARTIALLY VERIFIED | Queue retention is bounded for intake (`OUTBOX_JOB_RETENTION`), market (`MARKET_JOB_RETENTION` 1000/5000) and opportunity (500/…) jobs, and `OPS_ALERT_QUEUES` watches all four queues. | `services/scheduler/src/index.ts:150,233,251` | Lowers the risk of Redis out-of-memory (Redis runs with noeviction). | Verify the real key counts in production (B-14). |
| B-17 | VERIFIED | Two security-relevant routes are registered conditionally and fail closed: the admin paper switch (key ≥32 characters and ≠ API key) and the internal capture endpoints (only with a valid token). | `index.ts:557-559,690` | Good. | None. |

## 5. Package usage (non-test `src/**` imports; ext = files in scripts/tests/frontend/tools naming the package)

Unused at runtime: `@twins/ai` (tests only), `@twins/adapter-broker` (tests only), `@twins/backup` (used by `scripts/ops/offhost-backup.ts` through a relative path, which is fine), `apps/web` (scripts/tests only). `@twins/api-contracts` is consumed by `frontend/` only (39 files). Most imported: `@twins/database` (19 workspaces), `@twins/types` (16), `@twins/shared` (15), `@twins/runtime-state` (10). Cycle search (DFS, depth ≤6) over the workspace import graph found **none**.

## 6. TWINS_* variables read by code

There are **367 distinct names** quoted in non-test runtime source (`apps/api/src`, `services/{worker,scheduler,approval-bot}/src`, `packages/*/src`, `adapters/*/src`). 141 of them are read directly via `env["…"]`/`readEnv("…")`; the rest go through config helpers. Telegram-capture (Python) reads 11 more: CAPTURE_CONTROL, CAPTURE_INGEST_TOKEN, CAPTURE_INGEST_URL, CAPTURE_STATE_DIR, TDJSON, TELEGRAM_ALLOWED_CHAT_IDS, TELEGRAM_API_HASH, TELEGRAM_API_ID, TELEGRAM_SESSION_DB_KEY, TELEGRAM_SESSION_DIR, TELEGRAM_SOCKS5.

**Switches (on/off behaviour):** AGENT_ENGINE_ENABLED, COUNTERFACTUALS_ENABLED, DECISIONS_ENABLED, EVALUATION_ENABLED, EXECUTION_ENABLED, LEARNING_ENABLED, NEWS_FEED_SCHEDULE, OPPORTUNITY_ENABLED, OPTION_SNAPSHOTS_ENABLED, OWNER_FEED_SCHEDULE, PAPER_TRADING_ENABLED, QUANT_BACKTESTS_ENABLED, QUANT_LEARNING_ENABLED, SCHEDULER_PROVIDER_JOBS, TELEGRAM_CANDIDATES_ENABLED, TELEGRAM_FOLLOWUPS_ENABLED, TRADER_BOT, TRADE_MANAGEMENT_ENABLED, WEB_CRAWL_ENABLED, REGISTRATION_OPEN.

**Set on VPS: BLOCKED** (B-15). The repo's `infrastructure/vps-hostinger/{twins,switches}.env.example` name 22 variables. Of those, these are not read by backend runtime code (they are used by the frontend, deploy scripts or compose): ALLOW_INSECURE_COOKIES, APP_ENV, BACKUP_*, CAPTURE_IMAGE_TAG, CONFIG_DIR, COOKIE_MODE, DB_HOST, DB_MODE, HOSTNAME, PG_CLIENT_IMAGE, PG_MAJOR, SECRETS_DIR, STATE_DIR, WEB_PORT.

Full list by prefix (TWINS_ omitted). Reproduce with: `find apps/api/src services/*/src packages/*/src adapters/*/src -name '*.ts' ! -name '*.test.ts' | xargs grep -hoE "[\"']TWINS_[A-Z0-9_]*[A-Z0-9][\"']" | sort -u`

- **ADAPTIVE** (1): ADAPTIVE
- **ADMIN** (1): ADMIN_API_KEY
- **AGENT** (107): AGENT_CALENDAR_LOOKAHEAD_MINUTES, AGENT_CALENDAR_MAX_AGE_DAYS, AGENT_CALENDAR_SESSIONS, AGENT_CONSTITUENT_CRITICAL_EVENT, AGENT_CONSTITUENT_CRITICAL_WEIGHT, AGENT_CONSTITUENT_EXTREME_MOVE, AGENT_CONSTITUENT_IMPACT_ADVERSE, AGENT_CONSTITUENT_IMPACT_CAUTION, AGENT_CONSTITUENT_INDEX_UNDERLYINGS, AGENT_CONSTITUENT_MIN_COVERED_WEIGHT, AGENT_CONSTITUENT_MIN_RELIABILITY, AGENT_CONSTITUENT_MIN_USABLE_SHARE, AGENT_CONSTITUENT_MIN_WEIGHT, AGENT_CONSTITUENT_MOVE_ADVERSE, AGENT_CONSTITUENT_MOVE_CAUTION, AGENT_CONSTITUENT_NEWS_LOOKBACK_MINUTES, AGENT_CONSTITUENT_NEWS_NEAR_TERM_MINUTES, AGENT_CONSTITUENT_PROVIDER, AGENT_CONSTITUENT_QUOTE_MARKET, AGENT_CONSTITUENT_SECTOR_CONCENTRATION, AGENT_CONSTITUENT_SENTIMENT_THRESHOLD, AGENT_CONSTITUENT_SINGLE_CONTRIBUTION_ADVERSE, AGENT_CONSTITUENT_STALE_CAUTION_MINUTES, AGENT_CONSTITUENT_STALE_UNAVAILABLE_MINUTES, AGENT_CONSTITUENT_TOP_COUNT, AGENT_CRITICAL_BLACKOUT_AFTER_MINUTES, AGENT_CRITICAL_BLACKOUT_BEFORE_MINUTES, AGENT_CRITICAL_EVENT_BLACKOUT, AGENT_ECONOMIC_CALENDAR, AGENT_ENGINE_DISABLED_AGENTS, AGENT_ENGINE_ENABLED, AGENT_ENGINE_HALT_ON, AGENT_ENGINE_MAX_CONCURRENCY, AGENT_ENGINE_REQUIRED, AGENT_ENGINE_SHADOW, AGENT_ENGINE_WEIGHTS, AGENT_EXPIRY_APPROACHING_DAYS, AGENT_EXPIRY_APPROACHING_SEVERITY, AGENT_EXPIRY_BEYOND_HORIZON, AGENT_EXPIRY_DAY_SEVERITY, AGENT_HIGH_EVENT_AFTER_MINUTES, AGENT_HIGH_EVENT_BEFORE_MINUTES, AGENT_HOLIDAY_CALENDAR, AGENT_INSTRUMENT_REFERENCE, AGENT_LAST_PRICE_FILE, AGENT_LAST_PRICE_PROVIDER, AGENT_LOG_LEVEL, AGENT_MACRO_BREADTH_RISK_OFF, AGENT_MACRO_BREADTH_RISK_ON, AGENT_MACRO_CRITICAL_RELEASE, AGENT_MACRO_CURRENCY_CAUTION, AGENT_MACRO_GAP_ADVERSE, AGENT_MACRO_GAP_CAUTION, AGENT_MACRO_GLOBAL_ADVERSE, AGENT_MACRO_GLOBAL_CAUTION, AGENT_MACRO_INDEX_MOVE_ADVERSE, AGENT_MACRO_INDEX_MOVE_BLOCK, AGENT_MACRO_INDEX_MOVE_CAUTION, AGENT_MACRO_PROVIDER, AGENT_MACRO_RELEASE_AFTER_MINUTES, AGENT_MACRO_RELEASE_BEFORE_MINUTES, AGENT_MACRO_STALE_CAUTION_MINUTES, AGENT_MACRO_STALE_UNAVAILABLE_MINUTES, AGENT_MACRO_TREND_ADVERSE_PCT, AGENT_MACRO_TREND_CAUTION_PCT, AGENT_MACRO_TREND_LOOKBACK_SESSIONS, AGENT_MACRO_TREND_SUPPORTIVE_PCT, AGENT_MACRO_VOL_ADVERSE, AGENT_MACRO_VOL_BLOCK, AGENT_MACRO_VOL_CAUTION, AGENT_MACRO_VOL_SPIKE_PCT, AGENT_MARKET_DATA_PROVIDER, AGENT_MAX_EXPIRY_HORIZON_DAYS, AGENT_MISSING_LOT_SIZE, AGENT_NEAR_CLOSE_MINUTES, AGENT_NEWS_CRITICAL_ADVERSE, AGENT_NEWS_FUTURE_TOLERANCE_MINUTES, AGENT_NEWS_LOOKBACK_MINUTES, AGENT_NEWS_MAX_ITEMS, AGENT_NEWS_MIN_RELIABILITY, AGENT_NEWS_NEAR_TERM_MINUTES, AGENT_NEWS_PROVIDER, AGENT_NEWS_SENTIMENT_THRESHOLD, AGENT_NEWS_STALE_CAUTION_MINUTES, AGENT_NEWS_STALE_UNAVAILABLE_MINUTES, AGENT_OHLC_MARKET, AGENT_OHLC_PROVIDER, AGENT_OPTION_QUOTE_PROVIDER, AGENT_REFERENCE_MAX_AGE_DAYS, AGENT_REVISION_AMBIGUOUS, AGENT_SENTIMENT_AGGREGATE_ADVERSE, AGENT_SENTIMENT_AGGREGATE_CAUTION, AGENT_SENTIMENT_MIN_SAMPLE, AGENT_SENTIMENT_PROVIDER, AGENT_SIGNAL_FUTURE_TOLERANCE_MINUTES, AGENT_SIGNAL_OUTSIDE_SESSION, AGENT_SIGNAL_STALE_ADVERSE_MINUTES, AGENT_SIGNAL_STALE_BLOCK_MINUTES, AGENT_SIGNAL_STALE_CAUTION_MINUTES, AGENT_SNAPSHOT_DIR, AGENT_SNAPSHOT_FRESHNESS_HOURS, AGENT_SNAPSHOT_REQUIRED, AGENT_SNAPSHOT_REQUIRE_COMPLETE_GENERATION, AGENT_SNAPSHOT_STRICTNESS, AGENT_TARGET_ORDERING, AGENT_TARGET_ORDER_VIOLATION, AGENT_UNSOURCED_ADVISORY
- **AI** (2): AI_CATALOGUE_REFRESH_HOURS, AI_PRICE_MAX_AGE_HOURS
- **ALERT** (6): ALERT_ALLOW_INSECURE_TEST, ALERT_MIN_SEVERITY, ALERT_RELAY_TOKEN, ALERT_RELAY_URL, ALERT_WEBHOOK_SECRET, ALERT_WEBHOOK_URL
- **API** (1): API_KEY
- **APIFY** (2): APIFY_MAX_MONTHLY_USD, APIFY_MAX_RUN_USD
- **AUTH** (2): AUTH_DATABASE_URL, AUTH_HASH_CONCURRENCY
- **BACKUP** (5): BACKUP_KEEP_DAILY, BACKUP_KEEP_FLOOR, BACKUP_KEEP_MONTHLY, BACKUP_KEEP_WEEKLY, BACKUP_PROTECT_HOURS
- **BOT** (13): BOT_ACTIVE, BOT_APPROVER_ID, BOT_CARD_TTL_SECONDS, BOT_CHANNEL_LABEL, BOT_DATABASE_URL, BOT_HMAC_KEY, BOT_MAX_PER_CYCLE, BOT_MAX_PER_DAY, BOT_MAX_PER_HOUR, BOT_POLL_INTERVAL_SECONDS, BOT_SOURCE_CHANNELS, BOT_TEST_API_BASE, BOT_TOKEN
- **BREAKER** (5): BREAKER_CRON, BREAKER_DAILY_LOSS_PCT, BREAKER_UTC_OFFSET_MINUTES, BREAKER_WARN_PCT, BREAKER_WEEKLY_LOSS_PCT
- **BUILD** (1): BUILD
- **CAPTURE** (4): CAPTURE_INGEST_TOKEN, CAPTURE_MAX_HISTORY_PER_DAY, CAPTURE_MAX_LIVE_PER_HOUR, CAPTURE_MAX_REQUESTS_PER_MINUTE
- **CLASSIFY** (1): CLASSIFY_ON_INTAKE
- **CODE** (1): CODE_COMMIT
- **COUNTERFACTUALS** (1): COUNTERFACTUALS_ENABLED
- **DB** (1): DB_SLOW_QUERY_MS
- **DECISION** (3): DECISION_MIN_COMPLETENESS, DECISION_MIN_STRENGTH, DECISION_TTL_MINUTES
- **DECISIONS** (2): DECISIONS_BATCH, DECISIONS_ENABLED
- **DISK** (4): DISK_CRITICAL_FREE_GB, DISK_CRITICAL_FREE_PERCENT, DISK_WARN_FREE_GB, DISK_WARN_FREE_PERCENT
- **DISTRIBUTION** (2): DISTRIBUTION_ADMIN_APPROVAL, DISTRIBUTION_DEFAULT
- **ENQUEUE** (1): ENQUEUE_TIMEOUT_MS
- **ENV** (1): ENV_NAME
- **EVALUATION** (3): EVALUATION_BATCH, EVALUATION_ENABLED, EVALUATION_REEVALUATE_MINUTES
- **EXCHANGE** (2): EXCHANGE_SPECIAL_SESSIONS, EXCHANGE_SPECIAL_SESSIONS_COMPLETE_YEARS
- **EXEC** (1): EXEC_MAX_PRICE_AGE_SECONDS
- **EXECUTION** (1): EXECUTION_ENABLED
- **EXIT** (1): EXIT_LADDER
- **FIXED** (1): FIXED
- **FRED** (1): FRED_API_KEY
- **HEARTBEAT** (1): HEARTBEAT_INTERVAL_MS
- **HOST** (1): HOST_DISK_PATH
- **IMAGE** (1): IMAGE_TAG
- **INTEGRATIONS** (1): INTEGRATIONS_TEST_PROVIDER
- **KITE** (11): KITE_ACCESS_TOKEN, KITE_API_KEY, KITE_API_SECRET, KITE_CHAIN_STRIKES_EACH_SIDE, KITE_CONNECT_BEFORE_MINUTES, KITE_DISCONNECT_AFTER_MINUTES, KITE_HOLIDAYS, KITE_PLAN, KITE_QUOTE_MAX_AGE_SECONDS, KITE_RUNTIME_FILE, KITE_UNDERLYING_WINDOW_SECONDS
- **LEARNING** (9): LEARNING_BATCH, LEARNING_ENABLED, LEARNING_HOLDOUT_FRACTION, LEARNING_INTERVAL_MS, LEARNING_LEASE_MS, LEARNING_MAX_USERS, LEARNING_MIN_DRIFT_WINDOW, LEARNING_MIN_SAMPLE, LEARNING_SNAPSHOT_MAX_AGE_SECONDS
- **MAIL** (5): MAIL_ACCESS_CODE_IN_EMAIL, MAIL_FROM, MAIL_FROM_NAME, MAIL_OUTBOX_DIR, MAIL_TRANSPORT
- **MALFORMED** (1): MALFORMED_BODY
- **MANAGEMENT** (1): MANAGEMENT_INTERVAL_MS
- **MARKET** (10): MARKET_EXPIRY_DAY_BLOCK, MARKET_EXPIRY_DAY_LIQUIDITY_MULT, MARKET_EXPIRY_DAY_SPREAD_MULT, MARKET_FEED_COHOLDERS, MARKET_FEED_OWNER, MARKET_INGEST_UPSTOX, MARKET_MAX_DATA_AGE_SECONDS, MARKET_MIN_MINUTES_TO_EXPIRY_FUTURE, MARKET_MIN_MINUTES_TO_EXPIRY_OPTION, MARKET_STORE_OWNER_FEED_BARS
- **NEWS** (3): NEWS_FEED_SCHEDULE, NEWS_FEED_SCHEDULE_OWNERS, NEWS_FEED_SCHEDULE_TICK_MS
- **OPPORTUNITY** (21): OPPORTUNITY_CONFLUENCE_SECONDS, OPPORTUNITY_CORRELATION_MIN_OVERLAP, OPPORTUNITY_CORRELATION_THRESHOLD, OPPORTUNITY_CRON, OPPORTUNITY_DATA_SOURCE, OPPORTUNITY_ENABLED, OPPORTUNITY_EVENT_BLOCK_MINUTES, OPPORTUNITY_EXCHANGE, OPPORTUNITY_FAMILIES, OPPORTUNITY_FIRST_TARGET_R, OPPORTUNITY_MAX_BAR_AGE_MINUTES, OPPORTUNITY_MAX_PER_SCAN, OPPORTUNITY_MAX_PRICE_AGE_MINUTES, OPPORTUNITY_MIN_RANK, OPPORTUNITY_MIN_REWARD_RISK, OPPORTUNITY_RESEARCH_ATTEMPTS, OPPORTUNITY_RESEARCH_BATCH, OPPORTUNITY_RESEARCH_LEASE_MINUTES, OPPORTUNITY_STRUCTURE_LOOKBACK, OPPORTUNITY_TTL_MINUTES, OPPORTUNITY_UNIVERSE
- **OPS** (4): OPS_ALERT_CRON, OPS_EXPECTED_COMPONENTS, OPS_PRUNE_CRON, OPS_RETENTION_DAYS
- **OPTION** (3): OPTION_SNAPSHOTS_ENABLED, OPTION_SNAPSHOTS_INTERVAL_MS, OPTION_SNAPSHOT_FILE
- **OPTIONS** (3): OPTIONS_MANUAL_REFERENCE, OPTIONS_PROVIDER_SNAPSHOT, OPTIONS_YEARLESS_EXPIRY_FROM_MASTER
- **OUTBOX** (2): OUTBOX_LEASE_MS, OUTBOX_RECONCILE_INTERVAL_MS
- **OWN** (1): OWN_MANAGEMENT
- **OWNER** (5): OWNER_FEED_BARS_FILE, OWNER_FEED_DIR, OWNER_FEED_OPTION_MINUTES, OWNER_FEED_SCHEDULE, OWNER_FEED_SCHEDULE_MINUTES
- **PAPER** (13): PAPER_BREAKEVEN, PAPER_ENTRY_EXPIRY_MIN, PAPER_EXIT_FRACTIONS, PAPER_FILL_FRACTION, PAPER_MAX_PRICE_AGE_SEC, PAPER_ORDER_TTL_MINUTES, PAPER_SLIPPAGE_BPS, PAPER_SLIPPAGE_ENTRY_BPS, PAPER_SLIPPAGE_EXIT_BPS, PAPER_SQUAREOFF_IST, PAPER_TRADING_ENABLED, PAPER_TRAIL, PAPER_TRAIL_AFTER
- **PIPELINE** (1): PIPELINE_INTERVAL_MS
- **PLATFORM** (1): PLATFORM_DATABASE_URL
- **PORTFOLIO** (11): PORTFOLIO_CORRELATION_GROUPS, PORTFOLIO_MAX_ACTIVE, PORTFOLIO_MAX_ACTIVE_PER_EXPIRY, PORTFOLIO_MAX_ACTIVE_PER_GROUP, PORTFOLIO_MAX_ACTIVE_PER_UNDERLYING, PORTFOLIO_MAX_EXPIRY_RISK_PCT, PORTFOLIO_MAX_GROUP_RISK_PCT, PORTFOLIO_MAX_MARKET_RISK_PCT, PORTFOLIO_MAX_TOTAL_RISK_AMOUNT, PORTFOLIO_MAX_TOTAL_RISK_PCT, PORTFOLIO_MAX_UNDERLYING_RISK_PCT
- **PROVIDER** (1): PROVIDER_CALLBACK_URL
- **PROVIDERS** (1): PROVIDERS_DIR
- **PUBLIC** (1): PUBLIC_ORIGIN
- **QUANT** (19): QUANT_ALPHA, QUANT_BACKTESTS_ENABLED, QUANT_INTERVAL_MS, QUANT_LEARNING_ENABLED, QUANT_LEARNING_INTERVAL_MS, QUANT_LEASE_MS, QUANT_MAX_AMBIGUOUS_SHARE, QUANT_MAX_ATTEMPTS, QUANT_MAX_DRAWDOWN_PCT, QUANT_MAX_REGIME_PROFIT_SHARE, QUANT_MIN_FOLDS, QUANT_MIN_OOS_TO_IS, QUANT_MIN_OOS_TRADES, QUANT_MIN_PROFITABLE_FOLD_SHARE, QUANT_MIN_PROFIT_FACTOR, QUANT_MIN_VERIFIABLE_SHARE, QUANT_OPPORTUNITY_GATE, QUANT_RUNS_PER_CYCLE, QUANT_VALIDATION_MAX_AGE_DAYS
- **RECORDS** (1): RECORDS
- **REDUCE** (1): REDUCE_ONLY_SHADOW
- **REGISTRATION** (1): REGISTRATION_OPEN
- **RESEARCH** (4): RESEARCH_ELIGIBILITY_ENFORCED, RESEARCH_ELIGIBILITY_ON_MISSING, RESEARCH_ELIGIBILITY_REFUSE_ON, RESEARCH_ELIGIBILITY_WHEN_ENGINE_DISABLED
- **RISK** (3): RISK_EXPIRY_APPROVED_MINUTES, RISK_EXPIRY_CRON, RISK_EXPIRY_PENDING_MINUTES
- **SCHEDULER** (2): SCHEDULER_PROVIDER_JOBS, SCHEDULER_TIMEZONE
- **SECRET** (2): SECRET_ACTIVE_KEY, SECRET_KEYS
- **SECURITY** (1): SECURITY_MONITOR_MS
- **SESSION** (1): SESSION_CLOSE_EXIT_MINUTES
- **SHADOW** (1): SHADOW_PERSIST
- **SIGNAL** (1): SIGNAL_MARKET_REFRESH
- **SIZING** (8): SIZING_AVAILABLE_CAPITAL, SIZING_CONFIDENCE_HIGH_MIN, SIZING_CONFIDENCE_MEDIUM_MIN, SIZING_MAX_RISK_AMOUNT, SIZING_MAX_RISK_PCT, SIZING_TIER_PCT_HIGH, SIZING_TIER_PCT_LOW, SIZING_TIER_PCT_MEDIUM
- **SMTP** (5): SMTP_HOST, SMTP_PASSWORD, SMTP_PORT, SMTP_SECURITY, SMTP_USER
- **SOURCE** (1): SOURCE_DEFAULT_LEVEL_BASIS
- **SPECS** (1): SPECS_FILE
- **STATUS** (1): STATUS_DIR
- **STOPLOSS** (3): STOPLOSS_MAX_RISK_PCT_EQUITY, STOPLOSS_MAX_RISK_PCT_FUTURE, STOPLOSS_MAX_RISK_PCT_OPTION
- **TELEGRAM** (12): TELEGRAM_ALLOWED_CHAT_IDS, TELEGRAM_CANDIDATES_ENABLED, TELEGRAM_CANDIDATE_BATCH, TELEGRAM_CANDIDATE_INTERVAL_MS, TELEGRAM_CANDIDATE_LOOKBACK_HOURS, TELEGRAM_CANDIDATE_MAX_DELAY_SECONDS, TELEGRAM_CANDIDATE_TTL_MINUTES, TELEGRAM_FOLLOWUPS_ENABLED, TELEGRAM_FOLLOWUPS_INTERVAL_MS, TELEGRAM_FOLLOWUPS_LOOKBACK_HOURS, TELEGRAM_OPTIONS_ONLY, TELEGRAM_WEBHOOK_BASE
- **TRADE** (1): TRADE_MANAGEMENT_ENABLED
- **TRADER** (2): TRADER_BOT, TRADER_BOT_DATABASE_URL
- **TRAIL** (1): TRAIL_AFTER_R
- **UPSTOX** (1): UPSTOX_TOKEN_FILE
- **WEB** (5): WEB_CRAWL_BROWSER_CHANNEL, WEB_CRAWL_CONCURRENCY, WEB_CRAWL_ENABLED, WEB_CRAWL_INTERVAL_MS, WEB_CRAWL_JOB_TIMEOUT_MS
